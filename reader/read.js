'use strict';
// `overleaf-agent-sync read <project>`: pull the project, compile it, build the reading page and serve it.
// Work files go to <dir> (default ./oas-read/<project id>):
//   src/   the pulled source (the folder of the main document)
//   out/   compile output (pdf, aux, bbl, synctex)
//   data/  the page data: paper.json, figs/, zh-cache.json (translations), pending.json (to translate),
//          proposals.json / decisions.json / guides.json / submit.json (review of proposed edits)
//   zh/    the Chinese source and compile output, with --zh-pdf
// --watch keeps a connection to the project open and rebuilds when someone edits it, and rebuilds
// the page when translations or proposals change locally.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync, spawn } = require('node:child_process');

const here = __dirname;
const stamp = () => new Date().toTimeString().slice(0, 8);

function checkDeps() {
  const missing = ['katex', 'pdfjs-dist', '@napi-rs/canvas'].filter(m => {
    try { require.resolve(m + '/package.json', { paths: [here] }); return false; } catch { return true; }
  });
  if (missing.length) {
    const e = new Error(`The reading page needs ${missing.join(', ')}. Install them once with:\n  npm install --prefix "${here}"`);
    e.code = 'READER_DEPS';
    throw e;
  }
}

function node(args) {
  const r = spawnSync(process.execPath, args, { stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`step failed: node ${args.map(a => path.basename(a)).join(' ')}`);
}

async function run(ctx, opts, api) {
  checkDeps();
  const dir = path.resolve(opts.dir || path.join('oas-read', ctx.projectId));
  const w = { dir, src: path.join(dir, 'src'), out: path.join(dir, 'out'), data: path.join(dir, 'data') };
  for (const d of [w.out, w.data]) fs.mkdirSync(d, { recursive: true });

  // the main document decides which folder is pulled and built
  const main = (opts.main || await api.rootDocPath(ctx) || '').replace(/^\/+/, '');
  if (!main) throw new Error('No main document found; pass --main <path.tex>');
  if (require('./zhpdf.js').isChinese(main, '')) throw new Error(`The main document is the Chinese version (${main}); set the English main file in Overleaf or pass --main`);
  w.folder = path.posix.dirname(main) === '.' ? '' : path.posix.dirname(main);
  w.mainInFolder = w.folder ? main.slice(w.folder.length + 1) : main;

  // pull into a fresh folder, so files deleted in the project disappear here too
  const fetch = async () => {
    const tmp = w.src + '.new';
    fs.rmSync(tmp, { recursive: true, force: true });
    await api.pull(ctx, w.folder ? [w.folder, tmp] : [tmp]);
    fs.rmSync(w.src, { recursive: true, force: true });
    fs.renameSync(tmp, w.src);
    // compile into a separate folder and keep the last good output if this compile fails
    // (a co-author's typo, or a time limit), so the page still shows the new text
    const tmpOut = w.out + '.new';
    fs.rmSync(tmpOut, { recursive: true, force: true });
    const status = await api.compile(ctx, [tmpOut], { main: opts.main });
    process.exitCode = 0;
    if (status === 'success' && fs.existsSync(path.join(tmpOut, 'output.aux'))) {
      fs.rmSync(w.out, { recursive: true, force: true });
      fs.renameSync(tmpOut, w.out);
    } else {
      fs.mkdirSync(w.out, { recursive: true });
      if (fs.existsSync(path.join(tmpOut, 'output.log'))) fs.copyFileSync(path.join(tmpOut, 'output.log'), path.join(w.out, 'output.log.failed'));
      if (!fs.existsSync(path.join(w.out, 'output.aux'))) throw new Error(`Compile ${status}; see ${path.join(w.out, 'output.log.failed')}`);
      console.log(`compile ${status}: numbers and figures come from the last successful compile (log: ${path.join(w.out, 'output.log.failed')})`);
    }
    fs.copyFileSync(path.join(w.out, 'output.pdf'), path.join(w.data, 'output.pdf'));
  };
  const build = () => {
    const a = [path.join(here, 'builder', 'build.js'), '--src', w.src, '--out', w.out, '--main', w.mainInFolder,
      '--cache', path.join(w.data, 'zh-cache.json'), '--data', path.join(w.data, 'paper.json'), '--proposals', path.join(w.data, 'proposals.json')];
    if (fs.existsSync(path.join(w.data, 'notes.json'))) a.push('--notes', path.join(w.data, 'notes.json'));
    if (opts.prev) a.push('--prev', path.resolve(opts.prev), '--prev-label', opts['prev-label'] || path.basename(opts.prev));
    node(a);
    node([path.join(here, 'builder', 'figs.mjs'), w.data]);
    const pending = JSON.parse(fs.readFileSync(path.join(w.data, 'pending.json'), 'utf8')).length;
    if (pending) console.log(`${pending} block(s) to translate: node "${path.join(here, 'builder', 'translate.js')}" list "${w.data}"`);
  };
  const zhPdf = () => require('./zhpdf.js').run(ctx, opts, api, w);

  await fetch();
  build();
  if (opts['zh-pdf']) await zhPdf();
  console.log(`\nwork folder: ${dir}`);
  if (opts['build-only']) return;

  const port = String(opts.port || 8770);
  const server = spawn(process.execPath, [path.join(here, 'serve.js'), port, w.data], { stdio: 'inherit' });
  const stopped = new Promise(resolve => server.on('exit', resolve));
  if (opts.watch) watch(ctx, api, w, { fetch, build, zhPdf: opts['zh-pdf'] ? zhPdf : null });
  await stopped; // runs until stopped (Ctrl+C)
}

// ---------------- watch ----------------
function watch(ctx, api, w, steps) {
  const QUIET = 10000;      // wait this long after the last edit before rebuilding
  const MIN_GAP = 30000;    // and at least this long between two pulls and compiles
  let timer = null, busy = false, wantRemote = false, wantLocal = false, lastRemote = 0;

  const schedule = (remote, delay) => {
    if (remote) wantRemote = true; else wantLocal = true;
    clearTimeout(timer);
    const gap = wantRemote ? Math.max(delay, lastRemote + MIN_GAP - Date.now()) : delay;
    timer = setTimeout(work, gap);
  };
  async function work() {
    if (busy) return;
    busy = true;
    const remote = wantRemote;
    wantRemote = wantLocal = false;
    try {
      if (remote) { console.log(`[${stamp()}] project changed: pulling and compiling`); lastRemote = Date.now(); await steps.fetch(); }
      else console.log(`[${stamp()}] translations or proposals changed: rebuilding`);
      steps.build();
      snapshot();
      if (remote && steps.zhPdf) await steps.zhPdf();
      if (remote) await rejoin(); // pick up new or renamed documents
      console.log(`[${stamp()}] page updated`);
    } catch (e) {
      console.log(`[${stamp()}] rebuild failed: ${e.message}`);
    } finally {
      busy = false;
      process.exitCode = 0; // a failed compile is reported above; keep watching
      if (wantRemote || wantLocal) schedule(wantRemote, 1000);
    }
  }

  // local files the agent changes; the build rewrites zh-cache.json itself, so compare contents
  const local = ['zh-cache.json', 'proposals.json', 'notes.json'];
  const hashes = {};
  const hashOf = f => { try { return crypto.createHash('sha1').update(fs.readFileSync(path.join(w.data, f))).digest('hex'); } catch { return null; } };
  const snapshot = () => { for (const f of local) hashes[f] = hashOf(f); };
  snapshot();
  fs.watch(w.data, (ev, name) => {
    if (!local.includes(name) || busy) return;
    const h = hashOf(name);
    if (h && h !== hashes[name]) { hashes[name] = h; schedule(false, 1500); }
  });

  // remote: keep the project's documents joined, so Overleaf sends their edits
  let ol = null, retry = 0;
  async function connect() {
    try {
      const me = ol = await api.open(ctx);
      retry = 0;
      let f = ol.root();
      for (const n of w.folder ? w.folder.split('/') : []) f = (f.folders || []).find(x => x.name === n) || f;
      // the Chinese version's own files (--zh-pdf) are written by this tool; their edits are not news
      const { isChinese } = require('./zhpdf.js');
      const docs = [];
      const walk = (d, rel) => {
        for (const x of d.docs || []) if (!isChinese(rel + x.name, '')) docs.push(x._id);
        for (const s of d.folders || []) walk(s, rel + s.name + '/');
      };
      walk(f, '');
      // Overleaf may also send edits of documents not joined (e.g. the Chinese files this tool writes)
      const watched = new Set(docs);
      for (const id of docs) await ol.emit('joinDoc', id, { encodeRanges: true });
      const debug = process.env.OAS_DEBUG ? (...a) => console.log(`[${stamp()}] event`, ...a) : () => {};
      ol.on('otUpdateApplied', u => { debug('otUpdateApplied', u && u.doc, u && u.op ? 'op' : 'ack'); if (u && u.op && watched.has(u.doc)) schedule(true, QUIET); });
      for (const ev of ['reciveNewDoc', 'reciveNewFile', 'reciveNewFolder', 'removeEntity', 'reciveEntityRename', 'reciveEntityMove'])
        ol.on(ev, (...a) => { debug(ev, JSON.stringify(a).slice(0, 120)); schedule(true, QUIET); });
      // only the current connection reconnects; one closed on purpose is no longer `ol`
      ol.on('disconnect', () => { if (ol === me) reconnect(); });
      ol.on('forceDisconnect', () => { if (ol === me) reconnect(); });
      console.log(`[${stamp()}] watching ${docs.length} documents for edits (Ctrl+C to stop)`);
    } catch (e) {
      if (e.code === 'SESSION_EXPIRED') { console.log(`[${stamp()}] the Overleaf session expired; run overleaf-agent-sync login, then read again`); return; }
      reconnect();
    }
  }
  function reconnect() {
    const old = ol; ol = null;
    try { if (old) old.disconnect(); } catch { /* already closed */ }
    const wait = Math.min(300000, 15000 * 2 ** retry++);
    console.log(`[${stamp()}] connection lost; trying again in ${Math.round(wait / 1000)} s`);
    setTimeout(async () => { await connect(); if (ol) schedule(true, 1000); }, wait); // catch up on missed edits
  }
  async function rejoin() {
    const old = ol; ol = null;
    try { if (old) old.disconnect(); } catch { /* ignore */ }
    await connect();
  }
  connect();
}

module.exports = { run };
