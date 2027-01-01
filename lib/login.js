'use strict';
// Opens a browser window so the user can log in to Overleaf, then reads only Overleaf's
// cookies (and CSRF token) through the Chrome DevTools Protocol.
// The window uses a browser profile of this tool's own (~/.overleaf-agent-sync/browser-profile/
// <browser>), separate from the user's normal profile. The profile is kept between runs, so the
// browser can offer the account and password saved there last time. Overleaf's own cookies are
// cleared from it before and after every login, so the user always signs in (or switches
// account) themselves and the saved session file stays the only copy of the session; it reads
// nothing until they have signed in. Requires a Chromium-based browser (Chrome, Edge, Brave or
// Chromium) and Node.js 22.5+ (global fetch and WebSocket).
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { sessionFilePath } = require('./session');

const sleep = ms => new Promise(r => setTimeout(r, ms));

// One profile per browser: Chrome, Edge and Brave encrypt saved passwords with their own keys.
function profileDir(bin) {
  const base = process.env.OAS_PROFILE_DIR || path.join(path.dirname(sessionFilePath()), 'browser-profile');
  const name = path.basename(bin).replace(/\.(exe|app)$/i, '').toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'browser';
  return path.join(base, name);
}

// true for cookies of the Overleaf host (www.overleaf.com, .overleaf.com), never other sites
function isServerCookie(domain, host) {
  const d = String(domain || '').replace(/^\./, '').toLowerCase();
  return !!d && (host === d || host.endsWith('.' + d) || d.endsWith('.' + host));
}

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

async function waitForPageTarget(port, deadline, exited) {
  while (Date.now() < deadline) {
    if (exited()) throw new Error('The browser exited right away. If a login window from an earlier run is still open, close it and run login again.');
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
  // Rejects after 5 s: once the user has closed the window, a request would never be answered.
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`DevTools ${method} timed out`)); }, 5000);
      this.pending.set(id, { resolve: v => { clearTimeout(timer); resolve(v); }, reject: e => { clearTimeout(timer); reject(e); } });
      try { this.ws.send(JSON.stringify({ id, method, params })); } catch (e) { clearTimeout(timer); this.pending.delete(id); reject(e); }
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

// Deletes the Overleaf server's cookies from the profile. Saved passwords and other sites'
// cookies (e.g. a Google account used to sign in) stay.
async function clearServerCookies(cdp, server) {
  const hostname = new URL(server).hostname;
  const all = await cdp.send('Network.getAllCookies').catch(() => ({ cookies: [] }));
  for (const c of (all.cookies || []).filter(c => isServerCookie(c.domain, hostname))) {
    await cdp.send('Network.deleteCookies', { name: c.name, domain: c.domain, path: c.path }).catch(() => {});
  }
}

async function cookieHeader(cdp, server, fallback) {
  const res = await cdp.send('Network.getCookies', { urls: [server] }).catch(() => ({ cookies: fallback || [] }));
  const list = res.cookies || fallback || [];
  return list.map(c => `${c.name}=${c.value}`).join('; ');
}

// Whether the profile's password manager already holds a login for this server. Only the
// number of matching rows is read (from a copy, the browser is not running yet); never a
// username or password.
function hasSavedPassword(userDataDir, hostname) {
  let DatabaseSync; try { ({ DatabaseSync } = require('node:sqlite')); } catch { return false; }
  for (const name of ['Login Data', 'Login Data For Account']) {
    const file = path.join(userDataDir, 'Default', name);
    if (!fs.existsSync(file)) continue;
    const copy = path.join(os.tmpdir(), `oas-ld-${process.pid}-${Date.now()}.db`);
    try {
      fs.copyFileSync(file, copy);
      const db = new DatabaseSync(copy, { readOnly: true });
      const n = db.prepare('SELECT count(*) AS n FROM logins WHERE origin_url LIKE ?').get(`%${hostname}%`).n;
      db.close();
      if (n > 0) return true;
    } catch { /* unreadable: treat as not saved */ } finally { fs.rmSync(copy, { force: true }); }
  }
  return false;
}

// Opens the browser, waits for the user to log in, and returns { host, cookies, csrfToken }.
// onPrompt() is called once the window is ready, so the caller can tell the user to log in.
// onSaveWait(seconds) is called when the window stays open so the user can let the browser
// save the password they just typed (first time only).
async function login({ server = 'https://www.overleaf.com', browserPath, timeoutMs = 300000, onPrompt, onSaveWait, saveWaitMs = 20000 } = {}) {
  const host = new URL(server).host;
  const bin = findBrowser(browserPath);
  const port = 9100 + Math.floor(Math.random() * 800);
  const userDataDir = profileDir(bin);
  fs.mkdirSync(userDataDir, { recursive: true, mode: 0o700 });
  const hadSaved = hasSavedPassword(userDataDir, new URL(server).hostname);
  const child = spawn(bin, [
    `--user-data-dir=${userDataDir}`,
    `--remote-debugging-port=${port}`,
    '--no-first-run', '--no-default-browser-check', '--hide-crash-restore-bubble', '--new-window',
    'about:blank',
  ], { stdio: 'ignore' });
  let exited = false;
  const exitedP = new Promise(resolve => child.on('exit', () => { exited = true; resolve(); }));
  child.on('error', () => { exited = true; });

  const deadline = Date.now() + timeoutMs;
  let cdp;
  try {
    const page = await waitForPageTarget(port, Math.min(deadline, Date.now() + 20000), () => exited);
    cdp = new Cdp(page.webSocketDebuggerUrl);
    await cdp.ready;
    await cdp.send('Network.enable');
    // Start signed out of Overleaf, so the user picks the account every time (see also finally).
    await clearServerCookies(cdp, server);
    await cdp.send('Page.enable').catch(() => {});
    await cdp.send('Page.navigate', { url: `${server}/login` });
    if (onPrompt) onPrompt();

    // typed: the user filled in a password field (only whether one is non-empty is checked),
    // as opposed to signing in through Google, ORCID or another SSO
    let loggedIn = false, typed = false;
    while (Date.now() < deadline) {
      const user = await readUser(cdp);
      if (user && user !== 'null' && user !== 'undefined') { loggedIn = true; break; }
      if (!typed) typed = (await evaluate(cdp, "String([...document.querySelectorAll('input[type=password]')].some(i => i.value))")) === 'true';
      await sleep(500);
    }
    if (!loggedIn) throw new Error('Timed out waiting for login.');

    // The CSRF token lives on an authenticated page; land on one if we are not already.
    let csrfToken = await readCsrf(cdp);
    if (!csrfToken) {
      await cdp.send('Page.navigate', { url: `${server}/project` }).catch(() => {});
      await sleep(2500);
      csrfToken = await readCsrf(cdp);
    }
    const header = await cookieHeader(cdp, server);
    await clearServerCookies(cdp, server);
    // The browser offers to save a newly typed password in a bubble; closing at once would
    // dismiss it. Keep the window open for a while, or until the user closes it.
    if (typed && !hadSaved && saveWaitMs > 0) {
      if (onSaveWait) onSaveWait(Math.round(saveWaitMs / 1000));
      await Promise.race([exitedP, sleep(saveWaitMs)]);
    }
    return { host, cookies: header, csrfToken };
  } finally {
    // Leave no Overleaf session in the profile: session.json stays the only copy. Then close the
    // browser cleanly so the profile (and a password the user chose to save) is written.
    if (cdp && !exited) {
      await clearServerCookies(cdp, server);
      await cdp.send('Browser.close').catch(() => {});
    }
    if (cdp) cdp.close();
    await Promise.race([exitedP, sleep(8000)]);
    if (!exited) { try { child.kill(); } catch { /* already gone */ } }
  }
}

module.exports = { login, findBrowser, profileDir, isServerCookie, hasSavedPassword };
