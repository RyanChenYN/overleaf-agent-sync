'use strict';
// Loads socket.io-client (Overleaf's 0.9 fork) and diff-match-patch. Uses this package's own
// node_modules first; if they were not installed, falls back to the copies bundled with the
// Overleaf Workshop extension, so the tool also runs without `npm install`.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function workshopDirs() {
  const roots = [path.join(os.homedir(), '.vscode', 'extensions'), path.join(os.homedir(), '.vscode-insiders', 'extensions'),
    path.join(os.homedir(), '.cursor', 'extensions'), path.join(os.homedir(), '.vscode-oss', 'extensions')];
  const out = [];
  for (const r of roots) {
    if (!fs.existsSync(r)) continue;
    for (const d of fs.readdirSync(r)) if (d.startsWith('iamhyc.overleaf-workshop-')) out.push(path.join(r, d));
  }
  return out.sort().reverse(); // newest version first
}

function load(name) {
  try { return require(name); } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; }
  for (const dir of workshopDirs()) {
    const p = path.join(dir, 'node_modules', name);
    if (fs.existsSync(p)) return require(p);
  }
  throw new Error(`Cannot load ${name}. Run "npm install" in the overleaf-agent-sync folder.`);
}

module.exports = { io: () => load('socket.io-client'), DMP: () => load('diff-match-patch') };
