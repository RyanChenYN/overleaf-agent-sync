'use strict';
// Reads the login session that the Overleaf Workshop VS Code extension has already saved.
// The cookie and CSRF token stay in memory: never print them, write them to disk, or send
// them anywhere except the Overleaf server they belong to.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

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
  if (!hit) throw new Error('VS Code state database (state.vscdb) not found; pass --vscdb <path>');
  return hit;
}

function loadIdentity({ server, vscdb }) {
  let DatabaseSync;
  try { ({ DatabaseSync } = require('node:sqlite')); } catch (e) {
    throw new Error('node:sqlite is unavailable; use Node.js 22.5 or newer');
  }
  const host = new URL(server).host;
  const db = new DatabaseSync(findVscdb(vscdb), { readOnly: true });
  let identity;
  try {
    const row = db.prepare('SELECT value FROM ItemTable WHERE key=?').get('iamhyc.overleaf-workshop');
    const state = row ? JSON.parse(row.value) : {};
    identity = state?.['overleaf-servers']?.[host]?.login?.identity;
  } finally { db.close(); }
  if (!identity?.cookies) {
    throw new Error(`No Overleaf Workshop login for ${host}. Log in with the extension in VS Code first.`);
  }
  return { cookies: identity.cookies, csrfToken: identity.csrfToken };
}

module.exports = { loadIdentity };
