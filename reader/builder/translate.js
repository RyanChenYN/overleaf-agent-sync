'use strict';
// Translations made by the agent go into the cache through this script.
//
//   node translate.js list <dataDir> [n]                 show the next n blocks to translate (default 20)
//   node translate.js put  <dataDir> <translations.json>  add translations: { "<block id>": "<Chinese LaTeX>", ... }
//   node translate.js wait <dataDir>                      block until there is something to translate, then list it
//                                                          (run it in the background while `read --watch` runs)
//
// <dataDir> holds pending.json (written by build.js) and zh-cache.json.
// Keep LaTeX commands, math, \cite, \ref and \label exactly as in the English; translate only the prose.
// Rebuild afterwards (`read --build-only`) so the page shows the new text; `read --watch` rebuilds by itself.
const fs = require('node:fs');
const path = require('node:path');

const [cmd, dir, arg] = process.argv.slice(2);
const read = (f, d) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')) : d);
const pendingFile = path.join(dir || '.', 'pending.json');
const cacheFile = path.join(dir || '.', 'zh-cache.json');

if (cmd === 'list') {
  const todo = read(pendingFile, []);
  const n = +arg || 20;
  console.log(`${todo.length} block(s) to translate${todo.length > n ? `, showing ${n}` : ''}`);
  for (const b of todo.slice(0, n)) console.log(`\n### ${b.id}  (${b.kind}${b.file ? `, ${b.file}:${b.lines[0]}` : ''})\n${b.en}`);
} else if (cmd === 'wait') {
  // a local file check every 2 seconds; nothing is sent anywhere
  const tick = () => {
    const todo = read(pendingFile, []);
    if (todo.length) { console.log(`${todo.length} block(s) to translate`); for (const b of todo.slice(0, 20)) console.log(`\n### ${b.id}  (${b.kind}${b.file ? `, ${b.file}:${b.lines[0]}` : ''})\n${b.en}`); return; }
    setTimeout(tick, 2000);
  };
  tick();
} else if (cmd === 'put') {
  const todo = new Map(read(pendingFile, []).map(b => [b.id, b]));
  const cache = read(cacheFile, {});
  const add = read(arg, null);
  if (!add || typeof add !== 'object') throw new Error('translations file must be a JSON object');
  let n = 0;
  for (const [id, zh] of Object.entries(add)) {
    const b = todo.get(id);
    if (!b) { console.log('skip (not pending):', id); continue; }
    if (typeof zh !== 'string' || !zh.trim()) { console.log('skip (empty):', id); continue; }
    cache[id] = { zh, en: b.en, from: 'agent' };
    n++;
  }
  fs.writeFileSync(cacheFile, JSON.stringify(cache, null, 1));
  console.log(`added ${n} translation(s); rebuild to show them`);
} else {
  console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 11).map(l => l.replace(/^\/\/ ?/, '')).join('\n'));
  process.exitCode = 1;
}
