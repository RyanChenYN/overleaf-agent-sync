'use strict';
// Opens a clean, isolated browser window so the user can log in to Overleaf, then
// reads only Overleaf's cookies (and CSRF token) through the Chrome DevTools Protocol.
// It launches the browser with a throwaway profile, so it never touches the user's
// normal browser profile or any other site's cookies, and it reads nothing until the
// user has logged in themselves. Requires a Chromium-based browser (Chrome, Edge, Brave
// or Chromium) and Node.js 22.5+ (global fetch and WebSocket).
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const sleep = ms => new Promise(r => setTimeout(r, ms));

function findBrowser(explicit) {
  const pf = process.env['ProgramFiles'] || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const local = process.env['LOCALAPPDATA'];
  const candidates = [explicit, process.env.OAS_BROWSER];
  if (process.platform === 'win32') {
    candidates.push(
      path.join(pf, 'Google\\Chrome\\Application\\chrome.exe'),
      path.join(pf86, 'Google\\Chrome\\Application\\chrome.exe'),
      local && path.join(local, 'Google\\Chrome\\Application\\chrome.exe'),
      path.join(pf, 'Microsoft\\Edge\\Application\\msedge.exe'),
      path.join(pf86, 'Microsoft\\Edge\\Application\\msedge.exe'),
      path.join(pf, 'BraveSoftware\\Brave-Browser\\Application\\brave.exe'),
      path.join(pf86, 'BraveSoftware\\Brave-Browser\\Application\\brave.exe'),
    );
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    );
  } else {
    candidates.push(
      '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium', '/usr/bin/chromium-browser',
      '/usr/bin/microsoft-edge', '/snap/bin/chromium',
    );
  }
  const hit = candidates.filter(Boolean).find(p => { try { return fs.existsSync(p); } catch { return false; } });
  if (!hit) throw new Error('No Chromium-based browser found (Chrome, Edge, Brave or Chromium). Set OAS_BROWSER to its path.');
  return hit;
}

async function cdpJson(port, pathname) {
  const r = await fetch(`http://127.0.0.1:${port}${pathname}`, { signal: AbortSignal.timeout(2000) });
  if (!r.ok) throw new Error(`DevTools endpoint ${pathname}: HTTP ${r.status}`);
  return r.json();
}

async function waitForPageTarget(port, deadline) {
  while (Date.now() < deadline) {
    try {
      const list = await cdpJson(port, '/json/list');
      const page = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page;
    } catch { /* the browser is not up yet */ }
    await sleep(250);
  }
  throw new Error('Could not reach the browser DevTools endpoint. Is the browser blocked from starting?');
}

class Cdp {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0; this.pending = new Map();
    this.ws.addEventListener('message', ev => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      if (m.id && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id); this.pending.delete(m.id);
        m.error ? reject(new Error(m.error.message || 'DevTools error')) : resolve(m.result);
      }
    });
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve());
      this.ws.addEventListener('error', () => reject(new Error('Could not open a DevTools WebSocket.')));
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() { try { this.ws.close(); } catch { /* already gone */ } }
}

function evaluate(cdp, expression) {
  return cdp.send('Runtime.evaluate', { expression, returnByValue: true })
    .then(ev => (ev && ev.result && ev.result.value) || '')
    .catch(() => '');
}

// A non-empty user id/email means the user has actually logged in. Overleaf hands an
// anonymous session cookie to guests too, so the cookie alone is not a sign of login.
function readUser(cdp) {
  return evaluate(cdp, "String((document.querySelector('meta[name=ol-user_id]')||{}).content||''" +
    "||(document.querySelector('meta[name=ol-usersEmail]')||{}).content||''" +
    "||(window.user&&(window.user.id||window.user.email))||'')");
}

function readCsrf(cdp) {
  return evaluate(cdp, "document.querySelector('meta[name=ol-csrfToken]')?.content" +
    "||(typeof window!=='undefined'&&window.csrfToken)||''");
}

async function cookieHeader(cdp, server, fallback) {
  const res = await cdp.send('Network.getCookies', { urls: [server] }).catch(() => ({ cookies: fallback || [] }));
  const list = res.cookies || fallback || [];
  return list.map(c => `${c.name}=${c.value}`).join('; ');
}

// Opens the browser, waits for the user to log in, and returns { host, cookies, csrfToken }.
// onPrompt() is called once the window is ready, so the caller can tell the user to log in.
async function login({ server = 'https://www.overleaf.com', browserPath, timeoutMs = 300000, onPrompt } = {}) {
  const host = new URL(server).host;
  const bin = findBrowser(browserPath);
  const port = 9100 + Math.floor(Math.random() * 800);
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oas-login-'));
  const child = spawn(bin, [
    `--user-data-dir=${userDataDir}`,
    `--remote-debugging-port=${port}`,
    '--no-first-run', '--no-default-browser-check', '--new-window',
    `${server}/login`,
  ], { stdio: 'ignore' });
  child.on('error', () => { /* surfaced by the DevTools wait timing out */ });

  const deadline = Date.now() + timeoutMs;
  let cdp;
  try {
    const page = await waitForPageTarget(port, Math.min(deadline, Date.now() + 20000));
    cdp = new Cdp(page.webSocketDebuggerUrl);
    await cdp.ready;
    await cdp.send('Network.enable');
    if (onPrompt) onPrompt();

    let loggedIn = false;
    while (Date.now() < deadline) {
      const user = await readUser(cdp);
      if (user && user !== 'null' && user !== 'undefined') { loggedIn = true; break; }
      await sleep(1000);
    }
    if (!loggedIn) throw new Error('Timed out waiting for login.');

    // The CSRF token lives on an authenticated page; land on one if we are not already.
    let csrfToken = await readCsrf(cdp);
    if (!csrfToken) {
      await cdp.send('Page.enable').catch(() => {});
      await cdp.send('Page.navigate', { url: `${server}/project` }).catch(() => {});
      await sleep(2500);
      csrfToken = await readCsrf(cdp);
    }
    const header = await cookieHeader(cdp, server);
    return { host, cookies: header, csrfToken };
  } finally {
    if (cdp) { await cdp.send('Browser.close').catch(() => {}); cdp.close(); }
    try { child.kill(); } catch { /* already gone */ }
    await sleep(600);
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch { /* temp profile, OS will reclaim it */ }
  }
}

module.exports = { login, findBrowser };
