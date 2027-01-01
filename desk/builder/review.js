'use strict';
// Proposed edits: the agent proposes, the reader decides on the page, the agent writes back.
//
//   node review.js add     <proposals.json> <new.json>            number new proposals (#1, #2, ...)
//   node review.js revise  <proposals.json> <id> <rev.json>        new revision of a returned proposal
//   node review.js status  <proposals.json> <decisions.json>       what the reader decided
//   node review.js decide  <proposals.json> <decisions.json> 1=accept 2=reject "3=revise:comment"
//                                                                  record decisions given in chat
//   node review.js wait    <proposals.json> <decisions.json>       block until the reader clicks 提交给助手,
//                                                                  then print what to do (run it in the background)
//   node review.js handled <decisions.json>                        mark the submitted round as processed
//   node review.js reply   <decisions.json> <gid> "<text>"         answer an instruction (指导) and close it
//   node review.js zhfix   <zh-cache.json> <block> "<zhOld>" "<zhNew>"
//                                                                  correct the Chinese of one block only
//                                                                  (the English stays); rebuild afterwards
//   (guides.json and submit.json live next to decisions.json)
//   node review.js stage   <proposals.json> <decisions.json> --src <dir> --main <main.tex>
//                          --remote <folder in the Overleaf project> --work <dir>
//                                                                  apply accepted edits to the local copy
//                                                                  and write <work>/manifest.json for push
//   node review.js done    <proposals.json> --work <dir> --src <dir> --main <main.tex> --cache <zh-cache.json>
//                                                                  after a successful push: mark applied
//                                                                  and carry the Chinese over
//
// A proposal (in new.json, a list): { "file": "sections/2_intro.tex", "old": "...", "new": "...",
//   "zhOld": "...", "zhNew": "...", "reason": "...", "guide": 5 }. `old` must occur exactly once in the file;
// `zhOld` is the matching text in the Chinese of the same block; `guide` (optional) is the number of
// the instruction (#g5) the proposal answers.
// Instructions (指导) come from the page: on a proposal ({id, rev, text}), or on a passage the reader
// selected ({block, file, lines, lang, quote, text}; quote is the selected text as shown on the page).
// An edit (改写) is a passage instruction with `edit`: the reader's own new wording for the quote.
// Numbers never change and are never reused. A revision keeps its number and raises `rev`.
const fs = require('node:fs');
const path = require('node:path');
const L = require('./latex.js');

const readJson = (f, d) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')) : d);
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(path.resolve(f)), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 1)); };
const opts = {};
const pos = [];
for (let i = 3; i < process.argv.length; i++) {
  if (process.argv[i].startsWith('--')) opts[process.argv[i].slice(2)] = process.argv[++i];
  else pos.push(process.argv[i]);
}
const count = (s, sub) => { let n = 0, i = 0; while ((i = s.indexOf(sub, i)) >= 0) { n++; i += sub.length; } return n; };
const FIELDS = ['file', 'old', 'new', 'zhOld', 'zhNew', 'reason', 'guide'];

function check(p) {
  if (p.guide != null) p.guide = +String(p.guide).replace(/^#?g/i, '');
  if (!p.file || typeof p.old !== 'string' || typeof p.new !== 'string' || !p.old || p.old === p.new) throw new Error('a proposal needs file, old and a different new');
  if ((p.zhOld == null) !== (p.zhNew == null)) throw new Error('give both zhOld and zhNew, or neither');
}

function add(store, list) {
  const P = readJson(store, { nextId: 1, proposals: [] });
  const ids = [];
  for (const raw of list) {
    check(raw);
    const p = { id: P.nextId++, rev: 1, createdAt: new Date().toISOString() };
    for (const k of FIELDS) if (raw[k] != null) p[k] = raw[k];
    P.proposals.push(p); ids.push(p.id);
  }
  writeJson(store, P);
  console.log('added', ids.map(i => '#' + i).join(' '));
}

function revise(store, id, raw, decisionsFile) {
  const P = readJson(store, null);
  const p = P && P.proposals.find(x => x.id === +id);
  if (!p) throw new Error('no proposal #' + id);
  if (p.applied) throw new Error(`#${id} is already in the project`);
  const d = readJson(decisionsFile || '', {})[id];
  // the reader's words on this revision: open instructions (指导), or a legacy send-back comment
  const G = decisionsFile ? readJson(sibling(decisionsFile, 'guides.json'), { items: [] }) : { items: [] };
  const words = G.items.filter(g => g.id === +id && g.rev === p.rev).map(g => g.text);
  if (d && d.rev === p.rev && d.comment) words.push(d.comment);
  const prev = { rev: p.rev, reason: p.reason || '', comment: words.join('；') };
  for (const k of FIELDS) prev[k] = p[k];
  (p.history = p.history || []).push(prev);
  const merged = { ...p, ...raw };
  check(merged);
  for (const k of FIELDS) if (merged[k] != null) p[k] = merged[k];
  p.rev++; p.conflict = null; p.createdAt = new Date().toISOString();
  writeJson(store, P);
  console.log(`#${id} is now revision ${p.rev}`);
}

function stateOf(p, d) {
  if (p.applied) return 'applied';
  if (p.conflict) return 'conflict';
  if (d && d.rev === p.rev) return d.decision;
  return 'pending';
}

const sibling = (decisionsFile, name) => path.join(path.dirname(path.resolve(decisionsFile)), name);

function status(store, decisionsFile) {
  const P = readJson(store, { proposals: [] });
  const D = readJson(decisionsFile, {});
  const G = readJson(sibling(decisionsFile, 'guides.json'), { items: [] });
  const S = readJson(sibling(decisionsFile, 'submit.json'), { seq: 0, handled: 0 });
  const rows = P.proposals.map(p => ({ id: p.id, rev: p.rev, state: stateOf(p, D[p.id]), comment: (D[p.id] && D[p.id].rev === p.rev && D[p.id].comment) || '' }));
  const n = s => rows.filter(r => r.state === s).length;
  console.log(`pending ${n('pending')}, accept ${n('accept')}, reject ${n('reject')}, revise ${n('revise')}, conflict ${n('conflict')}, applied ${n('applied')}`);
  for (const r of rows) console.log(`#${r.id} r${r.rev} ${r.state}${r.comment ? '  comment: ' + r.comment : ''}`);
  const open = G.items.filter(g => !g.done);
  if (open.length) { console.log(`instructions (指导) ${open.length}:`); for (const g of open) console.log(g.edit != null
    ? `  #g${g.gid} edit in ${g.file}:${(g.lines || []).join('-')} block ${g.block} (${g.lang}) "${g.quote}" -> "${g.edit}"${g.text ? '  note: ' + g.text : ''}`
    : g.block
    ? `  #g${g.gid} on text in ${g.file}:${(g.lines || []).join('-')} (${g.lang}) "${g.quote}": ${g.text}`
    : `  #g${g.gid} on #${g.id} r${g.rev}: ${g.text}`); }
  console.log(`submitted round ${S.seq}, handled ${S.handled}`);
}

function wait(store, decisionsFile) {
  const f = sibling(decisionsFile, 'submit.json');
  const ready = () => { const S = readJson(f, { seq: 0, handled: 0 }); return S.seq > S.handled; };
  if (ready()) return status(store, decisionsFile);
  console.log('waiting for 提交给助手 ...');
  const t = setInterval(() => { if (ready()) { clearInterval(t); status(store, decisionsFile); } }, 1000);
}

function handled(decisionsFile) {
  const f = sibling(decisionsFile, 'submit.json');
  const S = readJson(f, { seq: 0, handled: 0 });
  S.handled = S.seq; S.handledAt = new Date().toISOString();
  writeJson(f, S);
  console.log('handled round', S.seq);
}

function reply(decisionsFile, gid, text) {
  const f = sibling(decisionsFile, 'guides.json');
  const G = readJson(f, { next: 1, items: [] });
  const g = G.items.find(x => x.gid === +String(gid).replace(/^#?g/i, ''));
  if (!g) throw new Error('no instruction ' + gid);
  g.done = true; g.reply = text || ''; g.doneAt = new Date().toISOString();
  writeJson(f, G);
  console.log('closed #g' + g.gid);
}

function zhfix(cacheFile, block, zhOld, zhNew) {
  const cache = readJson(cacheFile, null);
  const e = cache && cache[block];
  if (!e || !e.zh) throw new Error('no Chinese for block ' + block);
  if (!zhOld || zhOld === zhNew) throw new Error('give the old Chinese and a different new one');
  const n = count(e.zh, zhOld);
  if (n !== 1) throw new Error(`the old Chinese occurs ${n} times in block ${block}; give a longer piece`);
  e.zh = e.zh.replace(zhOld, () => zhNew); e.from = 'reader';
  writeJson(cacheFile, cache);
  console.log('corrected the Chinese of block', block);
}

function decide(store, decisionsFile, items) {
  const P = readJson(store, null);
  const D = readJson(decisionsFile, {});
  for (const it of items) {
    const m = /^(\d+)=(accept|reject|revise|clear)(?::([\s\S]*))?$/.exec(it);
    if (!m) throw new Error('bad item: ' + it);
    const p = P.proposals.find(x => x.id === +m[1]);
    if (!p) throw new Error('no proposal #' + m[1]);
    if (m[2] === 'revise' && !(m[3] || '').trim()) throw new Error('#' + m[1] + ': revise needs a comment');
    if (m[2] === 'clear') delete D[p.id];
    else D[p.id] = { rev: p.rev, decision: m[2], comment: m[3] || '', at: new Date().toISOString(), via: 'chat' };
  }
  writeJson(decisionsFile, D);
  status(store, decisionsFile);
}

function stage(store, decisionsFile) {
  const { src, main, remote, work } = opts;
  if (!src || !main || remote == null || !work) throw new Error('stage needs --src --main --remote --work');
  const P = readJson(store, null);
  const D = readJson(decisionsFile, {});
  const todo = P.proposals.filter(p => stateOf(p, D[p.id]) === 'accept');
  if (!todo.length) { console.log('nothing accepted'); return; }
  const before = L.splitBlocks(L.readLines(src, main));
  const files = new Map(); // file -> {raw text with \n, bom, crlf}
  const staged = [], conflicts = [];
  for (const p of todo) {
    let f = files.get(p.file);
    if (!f) {
      const abs = path.join(src, p.file);
      if (!fs.existsSync(abs)) { p.conflict = '源文件已不存在'; conflicts.push(p.id); continue; }
      const raw = fs.readFileSync(abs, 'utf8');
      f = { abs, bom: raw.startsWith('\uFEFF'), crlf: raw.includes('\r\n'), orig: raw };
      f.text = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
      files.set(p.file, f);
    }
    const n = count(f.text, p.old);
    if (n !== 1) { p.conflict = n ? '原文在源文件中出现多处，无法定位' : '原文已不在当前源文件中（可能被合作者改过）'; conflicts.push(p.id); continue; }
    const blk = before.find(b => b.file === p.file && b.src.includes(p.old));
    f.text = f.text.replace(p.old, () => p.new);
    f.changed = true;
    staged.push({ id: p.id, rev: p.rev, file: p.file, oldBlock: blk ? blk.src : null });
  }
  const manifest = [];
  for (const [rel, f] of files) {
    if (!f.changed) continue;
    const base = path.resolve(work, 'base', rel);
    fs.mkdirSync(path.dirname(base), { recursive: true });
    fs.writeFileSync(base, f.orig);
    let out = f.text; if (f.crlf) out = out.replace(/\n/g, '\r\n'); if (f.bom) out = '\uFEFF' + out;
    fs.writeFileSync(f.abs, out);
    manifest.push({ path: (remote ? remote.replace(/\/$/, '') + '/' : '') + rel, local: path.resolve(f.abs), base });
  }
  writeJson(path.join(work, 'manifest.json'), manifest);
  writeJson(path.join(work, 'staged.json'), staged);
  writeJson(store, P);
  console.log(`staged ${staged.map(s => '#' + s.id).join(' ') || 'none'}; conflicts ${conflicts.map(i => '#' + i).join(' ') || 'none'}`);
  console.log('push with: overleaf-agent-sync push <project> ' + path.join(work, 'manifest.json'));
}

function done(store) {
  const { work, src, main, cache: cacheFile } = opts;
  if (!work || !src || !main || !cacheFile) throw new Error('done needs --work --src --main --cache');
  const crypto = require('node:crypto');
  const norm = s => s.replace(/\s+/g, ' ').trim();
  const idOf = b => crypto.createHash('sha1').update(b.kind + '\n' + norm(b.src)).digest('hex').slice(0, 12);
  const P = readJson(store, null);
  const staged = readJson(path.join(work, 'staged.json'), []);
  const cache = readJson(cacheFile, {});
  const blocks = L.splitBlocks(L.readLines(src, main));
  const byNewBlock = new Map();
  const at = new Date().toISOString();
  const pending = [];
  for (const s of staged) {
    const p = P.proposals.find(x => x.id === s.id);
    p.applied = { at, rev: s.rev }; p.conflict = null;
    const nb = blocks.find(b => b.file === p.file && b.src.includes(p.new));
    if (!nb || !s.oldBlock) { pending.push(p.id); continue; }
    const k = idOf(nb);
    if (!byNewBlock.has(k)) byNewBlock.set(k, { nb, oldBlock: s.oldBlock, kind: nb.kind, list: [] });
    byNewBlock.get(k).list.push(p);
  }
  for (const [k, g] of byNewBlock) {
    const oldZh = cache[idOf({ kind: g.kind, src: g.oldBlock })];
    let zh = oldZh && oldZh.zh;
    for (const p of g.list) {
      if (!zh) break;
      if (p.zhOld == null) continue; // the edit does not change the Chinese
      if (zh.includes(p.zhOld)) zh = zh.replace(p.zhOld, () => p.zhNew);
      else zh = null; // the Chinese must be redone by the agent
    }
    if (zh) cache[k] = { zh, en: g.nb.src, from: 'proposal ' + g.list.map(p => '#' + p.id).join(' ') };
    else pending.push(...g.list.map(p => p.id));
  }
  writeJson(store, P);
  writeJson(cacheFile, cache);
  fs.renameSync(path.join(work, 'staged.json'), path.join(work, `applied-${at.replace(/[:.]/g, '-')}.json`));
  console.log(`applied ${staged.map(s => '#' + s.id).join(' ')}` + (pending.length ? `; Chinese to redo for ${pending.map(i => '#' + i).join(' ')}` : ''));
}

const cmd = process.argv[2];
try {
  if (cmd === 'add') add(pos[0], readJson(pos[1], []));
  else if (cmd === 'revise') revise(pos[0], pos[1], readJson(pos[2], {}), opts.decisions);
  else if (cmd === 'status') status(pos[0], pos[1]);
  else if (cmd === 'decide') decide(pos[0], pos[1], pos.slice(2));
  else if (cmd === 'wait') wait(pos[0], pos[1]);
  else if (cmd === 'handled') handled(pos[0]);
  else if (cmd === 'reply') reply(pos[0], pos[1], pos[2]);
  else if (cmd === 'zhfix') zhfix(pos[0], pos[1], pos[2], pos[3]);
  else if (cmd === 'stage') stage(pos[0], pos[1]);
  else if (cmd === 'done') done(pos[0]);
  else { console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 32).map(l => l.replace(/^\/\/ ?/, '')).join('\n')); process.exitCode = 1; }
} catch (e) { console.error(e.message); process.exitCode = 1; }
