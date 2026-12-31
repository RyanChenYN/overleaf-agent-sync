'use strict';
// Build the data file for the reading page.
//
//   node build.js --src <en project dir> --out <compile output dir> --main <main.tex>
//                 --cache <zh-cache.json> --data <paper.json>
//                 [--prev <older en project dir> --prev-label <name>] [--notes <notes.json>]
//                 [--seed-zh <zh project dir>]   (fill the cache from an existing translation)
//                 [--proposals <proposals.json>] (pending edits, shown for review on the page)
//
// The cache maps a block id (hash of the English source) to its Chinese LaTeX:
//   { "<id>": { "zh": "<latex>", "en": "<english latex it was translated from>" } }
// Blocks whose id is missing from the cache are marked "pending" for the agent to translate.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const L = require('./latex.js');
const S = require('./synctex.js');
const R = require('./refs.js');
const { Converter, esc } = require('./convert.js');

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];

const norm = s => s.replace(/\s+/g, ' ').trim();
const blockId = b => crypto.createHash('sha1').update(b.kind + '\n' + norm(b.src)).digest('hex').slice(0, 12);
const readJson = (f, d) => (f && fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : d);

// ---------- alignment of two block lists (by kind, file, cite keys and labels) ----------
function keys(src) {
  const set = new Set();
  for (const m of src.matchAll(/\\(?:cite[tp]?|ref|eqref|cref|Cref|label)\{([^}]+)\}/g)) m[1].split(',').forEach(k => set.add(k.trim()));
  const math = (src.match(/\$/g) || []).length;
  return { set, math };
}
function similarity(a, b) {
  if (a.kind !== b.kind) return -1;
  const ka = keys(a.src), kb = keys(b.src);
  const inter = [...ka.set].filter(k => kb.set.has(k)).length;
  const uni = new Set([...ka.set, ...kb.set]).size;
  const j = uni ? inter / uni : (Math.abs(ka.math - kb.math) <= 2 ? 0.6 : 0.2);
  return (a.file === b.file ? 0.3 : 0) + j;
}
function align(A, B) {
  const n = A.length, m = B.length, GAP = -0.2;
  const dp = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const bt = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1));
  for (let i = 1; i <= n; i++) { dp[i][0] = i * GAP; bt[i][0] = 1; }
  for (let j = 1; j <= m; j++) { dp[0][j] = j * GAP; bt[0][j] = 2; }
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) {
    const s = similarity(A[i - 1], B[j - 1]);
    let best = dp[i - 1][j - 1] + (s < 0 ? -5 : s), dir = 0;
    if (dp[i - 1][j] + GAP > best) { best = dp[i - 1][j] + GAP; dir = 1; }
    if (dp[i][j - 1] + GAP > best) { best = dp[i][j - 1] + GAP; dir = 2; }
    dp[i][j] = best; bt[i][j] = dir;
  }
  const pairs = new Array(n).fill(null);
  let i = n, j = m;
  while (i > 0 || j > 0) {
    const d = bt[i][j];
    if (i > 0 && j > 0 && d === 0) { if (similarity(A[i - 1], B[j - 1]) >= 0.5) pairs[i - 1] = j - 1; i--; j--; }
    else if (i > 0 && (d === 1 || j === 0)) i--;
    else j--;
  }
  // blocks that moved (e.g. a float placed in another file) cannot be matched in order:
  // pair the leftovers that share a label
  const usedB = new Set(pairs.filter(x => x !== null));
  const labelOf = b => (b.src.match(/\\label\{[^}]+\}/g) || []).sort().join(' ');
  pairs.forEach((p, a) => {
    if (p !== null) return;
    const la = labelOf(A[a]);
    if (!la) return;
    const cands = B.map((b, k) => k).filter(k => !usedB.has(k) && B[k].kind === A[a].kind && labelOf(B[k]) === la);
    if (cands.length === 1) { pairs[a] = cands[0]; usedB.add(cands[0]); }
  });
  return pairs;
}

// ---------- word / character diff on rendered HTML ----------
function tokens(html) {
  const out = [];
  const re = /<span class="m[d]?"[^>]*><\/span>|<a class="(?:cite|xref)[^>]*>[^<]*<\/a>|<\/?[a-z][^>]*>|[\u3000-\u9fff\uff00-\uffef]|[A-Za-z0-9\u00c0-\u024f]+|&[a-z#0-9]+;|\s+|[^\s<]/g;
  let m;
  while ((m = re.exec(html))) out.push(m[0]);
  return out;
}
const isTag = t => /^<\/?(em|strong|u|code|sup|sub|span|ul|ol|li|blockquote|br)\b/.test(t) && !/class="m/.test(t);
function diffHtml(oldHtml, newHtml) {
  const a = tokens(oldHtml), b = tokens(newHtml);
  const n = a.length, m = b.length;
  // LCS on tokens (paragraph-sized inputs, so O(n*m) is fine)
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const ops = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { ops.push(['=', b[j]]); i++; j++; }
    else if (i < n && (j >= m || dp[i + 1][j] >= dp[i][j + 1])) { ops.push(['-', a[i]]); i++; }
    else { ops.push(['+', b[j]]); j++; }
  }
  // within one changed stretch (changes separated only by unchanged spaces), put all old text
  // first and all new text after, so "is worth exploring" -> "remains unexplored" reads as two runs
  {
    const g = [];
    for (let k = 0; k < ops.length;) {
      const change = o => o[0] !== '=' && !isTag(o[1]);
      if (!change(ops[k])) { g.push(ops[k++]); continue; }
      let end = k;
      while (end + 1 < ops.length && (change(ops[end + 1]) || (ops[end + 1][0] === '=' && /^\s+$/.test(ops[end + 1][1]) && end + 2 < ops.length && change(ops[end + 2])))) end++;
      const del = [], ins = [];
      for (let q = k; q <= end; q++) {
        const [op, t] = ops[q];
        if (op === '-') del.push(t); else if (op === '+') ins.push(t); else { del.push(t); ins.push(t); }
      }
      del.forEach(t => g.push(['-', t])); ins.forEach(t => g.push(['+', t]));
      k = end + 1;
    }
    ops.splice(0, ops.length, ...g);
  }
  // tags from the new version are always kept; tags only in the old version are dropped
  let html = '', open = null;
  const close = () => { if (open) { html += open === '+' ? '</ins>' : '</del>'; open = null; } };
  for (const [op, t] of ops) {
    if (isTag(t)) { if (op !== '-') { close(); html += t; } continue; }
    if (op === '=') { close(); html += t; continue; }
    if (/^\s+$/.test(t) && open !== op) { if (op === '+') { close(); html += t; } continue; }
    if (open !== op) { close(); html += op === '+' ? '<ins>' : '<del>'; open = op; }
    html += t;
  }
  close();
  const changed = ops.some(([op, t]) => op !== '=' && !isTag(t) && !/^\s+$/.test(t));
  // join runs split only by an unchanged space: "<ins>this</ins> <ins>geometry</ins>" -> one run
  html = html.replace(/<\/ins>(\s+)<ins>/g, '$1').replace(/<\/del>(\s+)<del>/g, '$1');
  return changed ? html : null;
}

// ---------- page size from the PDF ----------
function pageSize(pdfFile) {
  const buf = fs.readFileSync(pdfFile).toString('latin1');
  const m = /\/MediaBox\s*\[\s*([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s*\]/.exec(buf);
  return m ? { w: +m[3] - +m[1], h: +m[4] - +m[2] } : { w: 612, h: 792 };
}

// ---------- rendering one block ----------
function renderBlock(kind, s, c) {
  if (kind === 'heading') {
    const m = /\\(section|subsection|subsubsection|paragraph)\*?\s*/.exec(s);
    return c.inline(L.firstArg(s, m[1]) || '');
  }
  if (kind === 'figure' || kind === 'table') return c.inline((L.firstArg(s, 'caption') || '').replace(/\n/g, ' '));
  if (kind === 'abstract') return c.block(s.replace(/\\(begin|end)\{abstract\}/g, ''));
  return c.block(s);
}

// ---------- marking open proposals inside a block ----------
// Each open proposal's `old` is replaced by \oasprop{id}{...} holding \oasdel / \oasins runs, so one
// rendering of the block shows every proposal in it and the page knows which marks belong to which.
const safeText = s => !/[\\{}$%]/.test(s);
function wordRuns(a, b) {
  const tok = s => s.match(/[A-Za-z0-9\u00c0-\u024f'-]+|\s+|[\u3000-\u9fff\uff00-\uffef]|[^\sA-Za-z0-9]/g) || [];
  const x = tok(a), y = tok(b), n = x.length, m = y.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = x[i] === y[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const runs = [];
  const push = (op, t) => { const r = runs[runs.length - 1]; if (r && r[0] === op) r[1] += t; else runs.push([op, t]); };
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && x[i] === y[j]) { push('=', x[i]); i++; j++; }
    else if (i < n && (j >= m || dp[i + 1][j] >= dp[i][j + 1])) { push('-', x[i]); i++; }
    else { push('+', y[j]); j++; }
  }
  // a lone unchanged space between two changes reads better inside the change
  for (let k = 1; k < runs.length - 1; k++) if (runs[k][0] === '=' && /^\s+$/.test(runs[k][1]) && runs[k - 1][0] !== '=' && runs[k + 1][0] !== '=') {
    runs.splice(k, 1, ['-', runs[k][1]], ['+', runs[k][1]]);
  }
  // within one changed stretch, show all of the old text first, then all of the new
  const merged = [];
  for (let k = 0; k < runs.length;) {
    if (runs[k][0] === '=') { merged.push(runs[k++]); continue; }
    let del = '', ins = '';
    for (; k < runs.length && runs[k][0] !== '='; k++) if (runs[k][0] === '-') del += runs[k][1]; else ins += runs[k][1];
    if (del) merged.push(['-', del]);
    if (ins) merged.push(['+', ins]);
  }
  return merged;
}
function markProposals(src, list) {
  // list: [{id, old, new}] whose `old` occurs once in src; non-overlapping
  const spots = list.map(p => ({ p, at: src.indexOf(p.old) })).filter(s => s.at >= 0).sort((a, b) => b.at - a.at);
  let out = src;
  for (const { p, at } of spots) {
    let body;
    if (safeText(p.old) && safeText(p.new)) {
      body = wordRuns(p.old, p.new).map(([op, t]) => op === '=' ? t : op === '-' ? `\\oasdel{${t}}` : `\\oasins{${t}}`).join('');
    } else body = `\\oasdel{${p.old}}\\oasins{${p.new}}`;
    out = out.slice(0, at) + `\\oasprop{${p.id}}{${body}}` + out.slice(at + p.old.length);
  }
  return out;
}

// ---------- proposed edits (see review.js) ----------
// A proposal replaces the text `old` by `new` in one source file, and `zhOld` by `zhNew` in the
// Chinese of the same block. Before it is applied, `old` is looked up in the current blocks; after,
// `new` is. The page gets the diff of the whole block, so the change is shown in context.
function proposalViews(proposals, blocks, cache, aux) {
  const conv = { en: new Converter({ labels: aux.labels, cites: aux.cites, lang: 'en' }), zh: new Converter({ labels: aux.labels, cites: aux.cites, lang: 'zh' }) };
  const out = [];
  for (const p of proposals) {
    const applied = !!p.applied;
    const needle = applied ? p.new : p.old;
    const hits = blocks.filter(b => b.file === p.file && b.src.includes(needle));
    const v = { id: p.id, rev: p.rev, file: p.file, reason: p.reason || '', createdAt: p.createdAt || null,
      applied: p.applied || null, conflict: p.conflict || null, history: (p.history || []).map(h => ({ rev: h.rev, reason: h.reason || '', comment: h.comment || '' })) };
    if (hits.length !== 1) {
      v.blockId = null;
      if (!applied && !v.conflict) v.conflict = hits.length ? '原文在源文件中出现多处，无法定位' : '原文已不在当前源文件中（可能被合作者改过）';
      out.push(v); continue;
    }
    const b = hits[0];
    v.blockId = b.id; v.line = b.from;
    const before = applied ? b.src.replace(p.new, () => p.old) : b.src;
    const after = applied ? b.src : b.src.replace(p.old, () => p.new);
    v.enDiff = diffHtml(renderBlock(b.kind, before, conv.en), renderBlock(b.kind, after, conv.en));
    const zh = cache[b.id] && cache[b.id].zh;
    if (zh && p.zhOld != null && p.zhNew != null) {
      const zNeedle = applied ? p.zhNew : p.zhOld;
      if (zh.includes(zNeedle)) {
        const zBefore = applied ? zh.replace(p.zhNew, () => p.zhOld) : zh;
        const zAfter = applied ? zh : zh.replace(p.zhOld, () => p.zhNew);
        v.zhDiff = diffHtml(renderBlock(b.kind, zBefore, conv.zh), renderBlock(b.kind, zAfter, conv.zh));
      }
    }
    out.push(v);
  }
  return out;
}

// ---------- main ----------
function main() {
  const src = args.src, main = args.main || 'main.tex', outDir = args.out;
  let preamble = L.readPreamble(src, main);
  // local packages (e.g. a project's own macro file) also define macros
  for (const m of preamble.matchAll(/\\usepackage(?:\[[^\]]*\])?\{([^}]+)\}/g)) {
    for (const name of m[1].split(',')) {
      const f = path.join(src, name.trim() + '.sty');
      if (fs.existsSync(f)) preamble += '\n' + fs.readFileSync(f, 'utf8').split(/\r?\n/).map(l => l.replace(/(^|[^\\])%.*$/, '$1')).join('\n');
    }
  }
  const blocks = L.splitBlocks(L.readLines(src, main));
  blocks.forEach(b => { b.id = blockId(b); });
  const aux = R.parseAux(fs.readFileSync(path.join(outDir, 'output.aux'), 'utf8'));
  const cache = readJson(args.cache, {});
  const notes = readJson(args.notes, {});

  // seed the cache from an existing translation of the same project
  if (args['seed-zh']) {
    const zh = L.splitBlocks(L.readLines(args['seed-zh'], main));
    const pairs = align(blocks, zh);
    let added = 0;
    pairs.forEach((j, i) => { if (j !== null && !cache[blocks[i].id]) { cache[blocks[i].id] = { zh: zh[j].src, en: blocks[i].src, from: 'seed' }; added++; } });
    console.log(`seeded ${added} of ${blocks.length} blocks from ${args['seed-zh']}`);
  }

  // previous version (for change marks)
  let prevPairs = null, prevBlocks = null;
  if (args.prev) {
    prevBlocks = L.splitBlocks(L.readLines(args.prev, main));
    prevBlocks.forEach(b => { b.id = blockId(b); });
    prevPairs = align(blocks, prevBlocks);
  }

  const conv = { en: new Converter({ labels: aux.labels, cites: aux.cites, lang: 'en' }), zh: new Converter({ labels: aux.labels, cites: aux.cites, lang: 'zh' }) };
  const prevConv = { en: new Converter({ labels: aux.labels, cites: aux.cites, lang: 'en' }), zh: new Converter({ labels: aux.labels, cites: aux.cites, lang: 'zh' }) };

  // float crops
  const size = pageSize(path.join(outDir, 'output.pdf'));
  const floats = blocks.filter(b => b.kind === 'figure' || b.kind === 'table');
  const st = S.load(path.join(outDir, 'output.synctex.gz'));
  const crops = S.locateFloats(st, floats, [...new Set(blocks.map(b => b.file))], size.w, size.h);
  floats.forEach((b, i) => { b.crop = crops[i]; });

  // heading numbers
  const ctr = [0, 0, 0];
  const levelOf = { section: 1, subsection: 2, subsubsection: 3, paragraph: 4 };
  let appendixStarted = false;

  const out = [];
  let pending = 0;
  for (let bi = 0; bi < blocks.length; bi++) {
    const b = blocks[bi];
    const entry = { id: b.id, kind: b.kind, file: b.file, lines: [b.from, b.to] };
    const zhSrc = cache[b.id] && cache[b.id].zh;
    const render = (lang, s, c) => renderBlock(b.kind, s, c);
    if (b.kind === 'heading') {
      const m = /\\(section|subsection|subsubsection|paragraph)(\*?)/.exec(b.src);
      const level = levelOf[m[1]];
      entry.level = level;
      if (b.appendix && !appendixStarted) { appendixStarted = true; ctr[0] = 0; }
      if (!m[2] && level <= 3) {
        ctr[level - 1]++; for (let k = level; k < 3; k++) ctr[k] = 0;
        const first = appendixStarted ? String.fromCharCode(64 + ctr[0]) : String(ctr[0]);
        entry.num = [first, ...ctr.slice(1, level)].join('.');
      }
      const lab = /\\label\{([^}]+)\}/.exec(b.src);
      if (lab) { entry.label = lab[1]; if (aux.labels[lab[1]]) entry.num = aux.labels[lab[1]].num; }
    }
    if (b.kind === 'figure' || b.kind === 'table') {
      // the float's own label follows \caption; earlier labels belong to subfigures
      const cap = b.src.indexOf('\\caption');
      const lab = /\\label\{([^}]+)\}/.exec(cap >= 0 ? b.src.slice(cap) : b.src) || /\\label\{([^}]+)\}/.exec(b.src);
      if (lab) { entry.label = lab[1]; entry.num = aux.labels[lab[1]] ? aux.labels[lab[1]].num : null; }
      entry.crop = b.crop;
    }
    entry.en = render('en', b.src, conv.en);
    if (zhSrc) entry.zh = render('zh', zhSrc, conv.zh);
    else { entry.zh = null; pending++; }
    entry.status = zhSrc ? 'translated' : 'pending';

    if (prevPairs) {
      const j = prevPairs[bi];
      if (j === null) entry.change = { type: 'added' };
      else if (prevBlocks[j].id !== b.id) {
        const oldEn = render('en', prevBlocks[j].src, prevConv.en);
        const d = diffHtml(oldEn, entry.en);
        if (d) {
          entry.change = { type: 'modified', enDiff: d };
          const oldZh = cache[prevBlocks[j].id] && cache[prevBlocks[j].id].zh;
          if (oldZh && zhSrc) { const dz = diffHtml(render('zh', oldZh, prevConv.zh), entry.zh); if (dz) entry.change.zhDiff = dz; }
        }
      }
    }
    if (notes[b.id]) entry.note = notes[b.id];
    out.push(entry);
  }
  if (prevPairs) {
    const used = new Set(prevPairs.filter(j => j !== null));
    prevBlocks.forEach((p, j) => { if (!used.has(j) && p.kind !== 'heading') console.log('removed block from previous version:', p.file, p.from); });
  }

  const refs = R.parseBbl(fs.readFileSync(path.join(outDir, 'output.bbl'), 'utf8'), new Converter({ labels: aux.labels, cites: aux.cites, lang: 'en' }))
    .map(r => ({ ...r, num: aux.cites[r.key] || null })).sort((a, b) => (a.num || 1e9) - (b.num || 1e9));

  const rawProposals = readJson(args.proposals, { proposals: [] }).proposals;
  const proposals = proposalViews(rawProposals, blocks, cache, aux);
  const pconv = { en: new Converter({ labels: aux.labels, cites: aux.cites, lang: 'en' }), zh: new Converter({ labels: aux.labels, cites: aux.cites, lang: 'zh' }) };
  for (const v of proposals) {
    const e = v.blockId && out.find(x => x.id === v.blockId);
    if (e) (e.proposals = e.proposals || []).push(v.id);
  }
  // one marked rendering per block, covering all open proposals in it
  for (const e of out) {
    const open = (e.proposals || []).map(id => rawProposals.find(p => p.id === id)).filter(p => !p.applied && !p.conflict);
    if (!open.length) continue;
    const b = blocks.find(x => x.id === e.id);
    e.enProp = renderBlock(b.kind, markProposals(b.src, open), pconv.en);
    const zh = cache[b.id] && cache[b.id].zh;
    const zOpen = open.filter(p => p.zhOld != null && zh && zh.includes(p.zhOld)).map(p => ({ id: p.id, old: p.zhOld, new: p.zhNew }));
    if (zh && zOpen.length) e.zhProp = renderBlock(b.kind, markProposals(zh, zOpen), pconv.zh);
    // edits that leave the Chinese as it is (no zhOld) need no Chinese marks
    else if (zh && open.every(p => p.zhOld == null)) e.zhProp = renderBlock(b.kind, zh, pconv.zh);
  }

  const title = L.firstArg(preamble, 'title') || '';
  const data = {
    title: conv.en.inline(title),
    titleZh: cache.__title ? cache.__title.zh : null,
    builtAt: new Date().toISOString(),
    prevLabel: args['prev-label'] || null,
    page: size,
    pdf: 'output.pdf',
    macros: macros(preamble),
    blocks: out,
    references: refs,
    proposals,
  };
  fs.mkdirSync(path.dirname(args.data), { recursive: true });
  fs.writeFileSync(args.data, JSON.stringify(data, null, 1));
  if (args.cache) fs.writeFileSync(args.cache, JSON.stringify(cache, null, 1));
  // blocks still to translate, for the agent (see translate.js)
  const todo = blocks.filter(b => !(cache[b.id] && cache[b.id].zh)).map(b => ({ id: b.id, kind: b.kind, file: b.file, lines: [b.from, b.to], en: b.src }));
  if (!cache.__title) todo.unshift({ id: '__title', kind: 'title', en: title });
  fs.writeFileSync(path.join(path.dirname(args.data), 'pending.json'), JSON.stringify(todo, null, 1));
  const missing = new Set([...conv.en.missing, ...conv.zh.missing]);
  console.log(`blocks ${out.length}, translated ${out.length - pending}, pending ${pending}, changes ${out.filter(b => b.change).length}, refs ${refs.length}`);
  if (missing.size) console.log('unresolved:', [...missing].slice(0, 20).join(' '));
}

// KaTeX macros from \def, \newcommand and \DeclareMathOperator in the preamble.
function macros(pre) {
  const m = {};
  for (const x of pre.matchAll(/\\def\\([a-zA-Z]+)\{((?:[^{}]|\{[^{}]*\})*)\}/g)) m['\\' + x[1]] = x[2];
  for (const x of pre.matchAll(/\\DeclareMathOperator(\*?)\{\\([a-zA-Z]+)\}\{((?:[^{}]|\{[^{}]*\})*)\}/g)) m['\\' + x[2]] = `\\operatorname${x[1]}{${x[3]}}`;
  for (const x of pre.matchAll(/\\(?:re)?newcommand\{?\\([a-zA-Z]+)\}?(?:\[(\d)\])?\{((?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*)\}/g)) {
    if (/textcolor|color|ding|noindent|textbf|sffamily|makeatletter/.test(x[3])) continue;
    m['\\' + x[1]] = x[3];
  }
  return m;
}

if (require.main === module) main();
module.exports = { align, diffHtml, blockId };
