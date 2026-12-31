'use strict';
// Chinese PDF, compiled on Overleaf with XeLaTeX.
//
// Default: inside the same project, next to the English main file, so it shares the template,
// figures and bibliography, and compiles under the project owner's plan:
//   <folder>/<main>-zh.tex        the Chinese main file
//   <folder>/oas-zh/...           the Chinese text of every file the main file \inputs
// Compiling switches the main document and the compiler for a moment and switches both back.
//
// With --zh-project <id|new>: a separate project instead (a copy of the English one). Overleaf's
// compile time limit follows the project owner's plan, so on a free plan a long paper times out.
//
// Translated blocks are replaced by their Chinese, ctex is loaded, and open proposals are marked
// with oas-zh-review.sty (old and new text, number and reason in the margin).
const fs = require('node:fs');
const path = require('node:path');
const L = require('./builder/latex.js');
const { blockId } = require('./builder/build.js');

const read = (f, d) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')) : d);
const ZH_DIR = 'oas-zh';

// Proposals still open (not written back, not rejected) that say how the Chinese changes.
function openProposals(data) {
  const raw = read(path.join(data, 'proposals.json'), {});
  const props = Array.isArray(raw) ? raw : (raw.proposals || []);
  const dec = read(path.join(data, 'decisions.json'), {});
  return props.filter(p => {
    if (p.applied || p.conflict || !p.zhOld || p.zhNew == null) return false;
    const d = dec[p.id];
    return !(d && d.rev === p.rev && d.decision === 'reject');
  });
}

// the files the main file reads, in order (main first)
function sourceFiles(src, mainRel) {
  const seen = [];
  const visit = rel => {
    let p = path.join(src, rel);
    if (!fs.existsSync(p) && fs.existsSync(p + '.tex')) { p += '.tex'; rel += '.tex'; }
    if (!fs.existsSync(p)) return;
    seen.push(rel.replace(/\\/g, '/'));
    for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*\\(?:input|include)\{([^}]+)\}\s*$/);
      if (m) visit(m[1]);
    }
  };
  visit(mainRel);
  return seen;
}

// Write the Chinese files into zhSrc (paths relative to the main file's folder in the project).
// prefix: folder for the Chinese copies of the \input files ('' when they replace the English ones);
// mainOut: name of the Chinese main file.
function generate({ src, zhSrc, mainInFolder, data, notes, prefix = ZH_DIR + '/', mainOut }) {
  mainOut = mainOut || mainInFolder;
  fs.rmSync(zhSrc, { recursive: true, force: true });
  const files = sourceFiles(src, mainInFolder);
  const target = rel => (rel === mainInFolder ? mainOut : prefix + rel);
  const text = new Map(files.map(rel => [rel, fs.readFileSync(path.join(src, rel), 'utf8')]));

  const cache = read(path.join(data, 'zh-cache.json'), {});
  const blocks = L.splitBlocks(L.readLines(src, mainInFolder));
  blocks.forEach(b => { b.id = blockId(b); b.zh = cache[b.id] && cache[b.id].zh; });

  // mark open proposals in the Chinese of their block
  const props = openProposals(data);
  let marked = 0;
  // the reason is plain text in LaTeX: drop braces, brackets and backslashes, escape the rest
  const esc = s => s.replace(/[\\{}\[\]]/g, '').replace(/[#%&_$]/g, c => '\\' + c).replace(/[\^~]/g, ' ');
  for (const p of props) {
    const hits = blocks.filter(b => b.zh && b.zh.split(p.zhOld).length === 2);
    if (hits.length !== 1) continue;
    const note = `\\#${p.id}${p.reason ? ' ' + esc(p.reason) : ''}`;
    hits[0].zh = hits[0].zh.replace(p.zhOld, () => `\\oasreplace[${note}]{${p.zhOld}}{${p.zhNew}}`);
    marked++;
  }

  const edit = (rel, fn) => {
    const raw = text.get(rel);
    const bom = raw.startsWith('\uFEFF') ? '\uFEFF' : '';
    const eol = raw.includes('\r\n') ? '\r\n' : '\n';
    const lines = raw.replace(/^\uFEFF/, '').split(/\r?\n/);
    fn(lines);
    text.set(rel, bom + lines.join(eol));
  };

  // replace each translated block's lines with its Chinese, last block first within a file
  let translated = 0;
  const byFile = new Map();
  for (const b of blocks) {
    if (!b.zh || !b.oneFile || !text.has(b.file)) continue;
    if (!byFile.has(b.file)) byFile.set(b.file, []);
    byFile.get(b.file).push(b);
    translated++;
  }
  for (const [rel, list] of byFile) {
    edit(rel, lines => { for (const b of list.sort((x, y) => y.from - x.from)) lines.splice(b.from - 1, b.to - b.from + 1, ...b.zh.split('\n')); });
  }

  // \input lines point to the Chinese copies
  if (prefix) for (const rel of files) {
    edit(rel, lines => {
      for (let i = 0; i < lines.length; i++) lines[i] = lines[i].replace(/^(\s*\\(?:input|include)\{)([^}]+)(\}\s*)$/, (m, a, f, z) => a + prefix + f + z);
    });
  }

  // main file: Chinese title, ctex, and the review marks
  edit(mainInFolder, lines => {
    let t = lines.join('\n');
    const zhTitle = cache.__title && cache.__title.zh;
    const at = t.search(/\\title\s*(\[|\{)/);
    if (zhTitle && at >= 0) {
      let i = L.skipSpaces(t, at + 6);
      if (t[i] === '[') i = L.skipSpaces(t, L.optional(t, i)[1]);
      const [, end] = L.group(t, i);
      t = t.slice(0, i) + '{' + zhTitle + '}' + t.slice(end);
    }
    const pkgs = ['% Chinese version, generated by overleaf-agent-sync read --zh-pdf; edits here are overwritten',
      '\\usepackage[UTF8,scheme=plain]{ctex}',
      // scheme=plain keeps the template's layout; only the fixed names become Chinese
      '\\AtBeginDocument{\\def\\figurename{图}\\def\\tablename{表}\\def\\abstractname{摘要}\\def\\refname{参考文献}\\def\\bibname{参考文献}\\def\\contentsname{目录}\\def\\appendixname{附录}}'];
    if (marked) pkgs.push(`\\usepackage[notes=${notes || 'margin'}]{${prefix}oas-zh-review}`);
    t = t.replace(/\\begin\{document\}/, m => pkgs.join('\n') + '\n' + m);
    if (marked) {
      t = /\\maketitle/.test(t) ? t.replace(/\\maketitle/, m => m + '\n\\oaslegend') : t.replace(/\\begin\{document\}/, m => m + '\n\\oaslegend');
      t = t.replace(/\\end\{document\}/, m => '\\oaschangelist\n' + m);
    }
    lines.splice(0, lines.length, ...t.split('\n'));
  });

  for (const rel of files) {
    const out = path.join(zhSrc, target(rel));
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, text.get(rel), 'utf8');
  }
  if (marked) fs.copyFileSync(path.join(__dirname, 'pdf', 'oas-zh-review.sty'), path.join(zhSrc, prefix + 'oas-zh-review.sty'));
  return { translated, total: blocks.length, marked, mainOut, files: files.map(target) };
}

function listFiles(dir, rel = '') {
  const out = [];
  if (!fs.existsSync(path.join(dir, rel))) return out;
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) out.push(...listFiles(dir, r)); else out.push(r);
  }
  return out;
}

async function run(ctx, opts, api, w) {
  const zhDir = path.join(w.dir, 'zh');
  const zhSrc = path.join(zhDir, 'src'), out = path.join(zhDir, 'out');
  const separate = !!opts['zh-project'];
  const mainOut = separate ? w.mainInFolder : w.mainInFolder.replace(/\.tex$/, '') + '-zh.tex';
  const g = generate({ src: w.src, zhSrc, mainInFolder: w.mainInFolder, data: w.data, notes: opts.notes, prefix: separate ? '' : ZH_DIR + '/', mainOut });
  console.log(`Chinese source: ${g.translated} of ${g.total} blocks translated, ${g.marked} proposal(s) marked`);

  // where it goes: this project, or a separate one (given, remembered, or a new copy)
  let tctx = ctx, base = w.src;
  if (separate) {
    const memo = path.join(w.data, 'zh-project.json');
    let target = opts['zh-project'] !== 'new' ? opts['zh-project'] : read(memo, {}).id;
    if (!target) {
      const ol = await api.open(ctx);
      try {
        const name = `${ol.project.name} (中文)`;
        target = await ol.cloneProject(name);
        console.log(`created the Chinese project "${name}"`);
      } finally { ol.disconnect(); }
    }
    target = /[0-9a-f]{24}/i.exec(target)[0];
    fs.writeFileSync(memo, JSON.stringify({ id: target, url: `${ctx.server}/project/${target}` }, null, 1));
    tctx = { ...ctx, projectId: target };
    base = path.join(zhDir, 'base');
    fs.rmSync(base, { recursive: true, force: true });
    await api.pull(tctx, w.folder ? [w.folder, base] : [base]);
  }

  // push only what differs from the project's copy (the base check stops on someone else's edit)
  const cloud = p => (w.folder ? w.folder + '/' : '') + p;
  const manifest = [];
  for (const rel of listFiles(zhSrc)) {
    const mine = path.join(zhSrc, rel), theirs = path.join(base, rel);
    if (fs.existsSync(theirs) && fs.readFileSync(mine).equals(fs.readFileSync(theirs))) continue;
    manifest.push(fs.existsSync(theirs) ? { path: cloud(rel), local: mine, base: theirs } : { path: cloud(rel), local: mine });
  }
  const dirs = [...new Set(manifest.map(m => path.posix.dirname(m.path)))]
    .filter(d => d !== '.' && d !== w.folder && !fs.existsSync(path.join(base, path.posix.relative(w.folder || '.', d))));
  if (dirs.length) await api.mkdir(tctx, dirs);
  if (manifest.length) {
    const mf = path.join(zhDir, 'manifest.json');
    fs.writeFileSync(mf, JSON.stringify(manifest, null, 1));
    await api.push(tctx, [mf]);
    if (process.exitCode) throw new Error('Updating the Chinese files stopped; see the lines above');
  } else if (fs.existsSync(path.join(w.data, 'zh.pdf'))) {
    console.log('Chinese files unchanged; keeping the Chinese PDF');
    return;
  }

  fs.rmSync(out, { recursive: true, force: true });
  let status = await api.compile(tctx, [out], { main: cloud(mainOut), compiler: 'xelatex' });
  if (status === 'timedout') status = await api.compile(tctx, [out], { main: cloud(mainOut), compiler: 'xelatex' });
  process.exitCode = 0;
  if (status === 'success' && fs.existsSync(path.join(out, 'output.pdf'))) {
    fs.copyFileSync(path.join(out, 'output.pdf'), path.join(w.data, 'zh.pdf'));
    console.log(`Chinese PDF: ${path.join(w.data, 'zh.pdf')}`);
  } else console.log(`Chinese compile ${status}; see ${path.join(out, 'output.log')}${status === 'timedout' ? ' (the time limit follows the project owner\'s Overleaf plan)' : ''}`);
}

// Documents the Chinese version writes; the watcher ignores their edits.
function isChinese(cloudPath, folder) {
  const rel = folder ? cloudPath.slice(folder.length + 1) : cloudPath;
  return rel.startsWith(ZH_DIR + '/') || /-zh\.tex$/.test(rel);
}

module.exports = { run, generate, isChinese, ZH_DIR };
