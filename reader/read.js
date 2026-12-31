'use strict';
// `overleaf-agent-sync read <project>`: pull the project, compile it, build the reading page and serve it.
// Work files go to <dir> (default ./oas-read/<project id>):
//   src/   the pulled source (the folder of the main document)
//   out/   compile output (pdf, aux, bbl, synctex)
//   data/  the page data: paper.json, figs/, zh-cache.json (translations), pending.json (to translate),
//          proposals.json / decisions.json / guides.json / submit.json (review of proposed edits)
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync, spawn } = require('node:child_process');

const here = __dirname;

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

async function run(ctx, opts, { pull, compile, rootDocPath }) {
  checkDeps();
  const dir = path.resolve(opts.dir || path.join('oas-read', ctx.projectId));
  const src = path.join(dir, 'src'), out = path.join(dir, 'out'), data = path.join(dir, 'data');
  for (const d of [src, out, data]) fs.mkdirSync(d, { recursive: true });

  // the main document decides which folder is pulled and built
  const main = (opts.main || await rootDocPath(ctx) || '').replace(/^\/+/, '');
  if (!main) throw new Error('No main document found; pass --main <path.tex>');
  const folder = path.posix.dirname(main) === '.' ? '' : path.posix.dirname(main);
  const mainInFolder = folder ? main.slice(folder.length + 1) : main;

  await pull(ctx, folder ? [folder, src] : [src]);
  await compile(ctx, [out], { main: opts.main });
  if (!fs.existsSync(path.join(out, 'output.aux'))) throw new Error('Compile produced no output.aux; check output.log in ' + out);
  fs.copyFileSync(path.join(out, 'output.pdf'), path.join(data, 'output.pdf'));

  const build = [path.join(here, 'builder', 'build.js'), '--src', src, '--out', out, '--main', mainInFolder,
    '--cache', path.join(data, 'zh-cache.json'), '--data', path.join(data, 'paper.json'), '--proposals', path.join(data, 'proposals.json')];
  if (fs.existsSync(path.join(data, 'notes.json'))) build.push('--notes', path.join(data, 'notes.json'));
  if (opts.prev) build.push('--prev', path.resolve(opts.prev), '--prev-label', opts['prev-label'] || path.basename(opts.prev));
  node(build);
  node([path.join(here, 'builder', 'figs.mjs'), data]);

  const pending = JSON.parse(fs.readFileSync(path.join(data, 'pending.json'), 'utf8')).length;
  console.log(`\nwork folder: ${dir}`);
  if (pending) console.log(`${pending} block(s) to translate: node "${path.join(here, 'builder', 'translate.js')}" list "${data}"`);
  if (opts['build-only']) return;

  const port = String(opts.port || 8770);
  const server = spawn(process.execPath, [path.join(here, 'serve.js'), port, data], { stdio: 'inherit' });
  await new Promise(resolve => server.on('exit', resolve)); // runs until stopped (Ctrl+C)
}

module.exports = { run };
