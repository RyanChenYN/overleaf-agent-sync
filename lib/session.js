'use strict';
// Finds the login session to use. It prefers a session this tool saved itself (from
// `overleaf-agent-sync login`), and otherwise reuses the one the Overleaf Workshop VS Code
// extension has saved. The cookie and CSRF token are never printed or sent anywhere except
// the Overleaf server they belong to; the only copy this tool writes is the saved session
// file below, in the user's home directory with owner-only permissions.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// ---- session this tool saved itself (overleaf-agent-sync login) ----

function sessionFilePath() {
  return process.env.OAS_SESSION_FILE || path.join(os.homedir(), '.overleaf-agent-sync', 'session.json');
}

function saveIdentity(host, identity) {
  const file = sessionFilePath();
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  let store = {};
  try { store = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* new or unreadable: start fresh */ }
  store[host] = { cookies: identity.cookies, csrfToken: identity.csrfToken };
  fs.writeFileSync(file, JSON.stringify(store, null, 2), { mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch { /* best effort on platforms without POSIX modes */ }
  return file;
}

function loadSaved(host) {
  try {
    const store = JSON.parse(fs.readFileSync(sessionFilePath(), 'utf8'));
    const id = store[host];
    if (id && id.cookies) return { cookies: id.cookies, csrfToken: id.csrfToken };
  } catch { /* no saved session: fall back to the extension */ }
  return null;
}

// ---- session saved by the Overleaf Workshop VS Code extension ----

function defaultVscdbCandidates() {
  const home = os.homedir();
  const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
  const bases = process.platform === 'win32' ? [appData]
    : process.platform === 'darwin' ? [path.join(home, 'Library', 'Application Support')]
    : [process.env.XDG_CONFIG_HOME || path.join(home, '.config')];
  const flavours = ['Code', 'Code - Insiders', 'VSCodium', 'Cursor'];
  const out = [];
  for (const b of bases) for (const f of flavours) out.push(path.join(b, f, 'User', 'globalStorage', 'state.vscdb'));
  return out;
}

function findVscdb(explicit) {
  if (explicit) {
    if (!fs.existsSync(explicit)) throw new Error(`VS Code state database not found: ${explicit}`);
    return explicit;
  }
  const hit = defaultVscdbCandidates().find(p => fs.existsSync(p));
  if (!hit) throw new Error('No saved session yet. Run "overleaf-agent-sync login" to log in (or install the Overleaf Workshop VS Code extension, then pass --vscdb <path> if needed).');
  return hit;
}

function loadFromExtension({ host, vscdb }) {
  let DatabaseSync;
  try { ({ DatabaseSync } = require('node:sqlite')); } catch (e) {
    throw new Error('node:sqlite is unavailable; use Node.js 22.5 or newer');
  }
  const db = new DatabaseSync(findVscdb(vscdb), { readOnly: true });
  let identity;
  try {
    const row = db.prepare('SELECT value FROM ItemTable WHERE key=?').get('iamhyc.overleaf-workshop');
    const state = row ? JSON.parse(row.value) : {};
    identity = state?.['overleaf-servers']?.[host]?.login?.identity;
  } finally { db.close(); }
  if (!identity?.cookies) {
    throw new Error(`No login for ${host}. Run "overleaf-agent-sync login", or log in with the Overleaf Workshop extension in VS Code.`);
  }
  return { cookies: identity.cookies, csrfToken: identity.csrfToken };
}

function loadIdentity({ server, vscdb }) {
  const host = new URL(server).host;
  return loadSaved(host) || loadFromExtension({ host, vscdb });
}

module.exports = { loadIdentity, saveIdentity, sessionFilePath };
