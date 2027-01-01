'use strict';
// Local server for the reading page.
//   node serve.js [port] [dataDir]
// Serves viewer/ at /, the data folder (default ./data) at /data/, KaTeX at /vendor/katex/, pdf.js at /vendor/pdfjs/.
// GET /events is a Server-Sent Events stream: "update" when data/paper.json changes,
// "decisions" when data/decisions.json changes, "pdf" when output.pdf or zh.pdf (the Chinese PDF) changes.
// POST /api/decision records the reader's decision on a proposed edit in data/decisions.json:
//   { "id": 3, "rev": 1, "decision": "accept" | "reject" | "revise" | "clear", "comment": "..." }
// POST /api/guide adds an instruction for the agent, on a proposal or on a passage the reader selected
// (data/guides.json); POST /api/submit marks a
// finished round (data/submit.json), which an agent waiting with `review.js wait` picks up.
// The agent reads these files; nothing here touches the Overleaf project.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const root = __dirname;
const port = +process.argv[2] || 8770;
const dataDir = path.resolve(process.argv[3] || path.join(root, 'data'));
const decisionsFile = path.join(dataDir, 'decisions.json');
const mounts = [
  ['/data/', dataDir],
  ['/vendor/katex/', path.join(path.dirname(require.resolve('katex/package.json')), 'dist')],
  ['/vendor/pdfjs/', path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'build')],
  // wasm decoders, ICC profiles, standard fonts and CMaps used by pdf.js
  ['/vendor/pdfjs-assets/', path.dirname(require.resolve('pdfjs-dist/package.json'))],
  ['/', path.join(root, 'viewer')],
].map(([p, d]) => [p, path.resolve(d)]);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.pdf': 'application/pdf', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.svg': 'image/svg+xml', '.png': 'image/png' };

const clients = new Set();
const timers = {};
const send = ev => { for (const res of clients) res.write(`event: ${ev}\ndata: {}\n\n`); };
fs.watch(dataDir, (ev, name) => {
  const event = name === 'paper.json' ? 'update' : ['decisions.json', 'guides.json', 'submit.json'].includes(name) ? 'decisions'
    : ['zh.pdf', 'output.pdf'].includes(name) ? 'pdf' : null;
  if (!event) return;
  clearTimeout(timers[event]);
  timers[event] = setTimeout(() => send(event), 300);
});

// Only the page itself may post decisions: same host, same origin (blocks other sites and DNS rebinding).
const okHosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`]);
function sameOrigin(req) {
  if (!okHosts.has(req.headers.host)) return false;
  const o = req.headers.origin;
  return !o || okHosts.has(o.replace(/^http:\/\//, ''));
}

const guidesFile = path.join(dataDir, 'guides.json');
const submitFile = path.join(dataDir, 'submit.json');
const readJsonFile = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
function writeJsonFile(f, v) {
  const tmp = f + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(v, null, 1));
  fs.renameSync(tmp, f);
}
const readDecisions = () => readJsonFile(decisionsFile, {});
const writeDecisions = d => writeJsonFile(decisionsFile, d);

// Shared checks for the POST endpoints; calls fn(body) with the parsed JSON.
function jsonPost(req, res, fn) {
  const fail = (code, msg) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: msg })); return undefined; };
  if (!sameOrigin(req)) return fail(403, 'forbidden');
  if (!/^application\/json/.test(req.headers['content-type'] || '')) return fail(415, 'json only');
  let body = '';
  req.on('data', c => { body += c; if (body.length > 20000) req.destroy(); });
  req.on('end', () => {
    let b;
    try { b = JSON.parse(body || '{}'); } catch { return fail(400, 'bad json'); }
    const out = fn(b, fail);
    if (out === undefined) return;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(out));
  });
}

// POST /api/guide { id, rev, text } adds an instruction for the agent about proposal #id;
// { block, lang, quote, text } adds one about a passage the reader selected in the text
// (block: the block id from paper.json; lang: "en" or "zh"; quote: the selected text as shown);
// { gid, remove: true } withdraws one that the agent has not handled yet.
function postGuide(req, res) {
  jsonPost(req, res, (b, fail) => {
    const G = readJsonFile(guidesFile, { next: 1, items: [] });
    const text = typeof b.text === 'string' ? b.text.trim().slice(0, 4000) : '';
    if (b.remove) {
      const g = G.items.find(x => x.gid === Number(b.gid));
      if (!g) return fail(404, 'no such guide');
      if (g.done) return fail(409, 'already handled');
      G.items = G.items.filter(x => x !== g);
    } else if (b.block != null) {
      // file and lines come from paper.json, not from the page
      const paper = readJsonFile(path.join(dataDir, 'paper.json'), { blocks: [] });
      const blk = (paper.blocks || []).find(x => x.id === String(b.block));
      if (!blk) return fail(404, 'no such block');
      const quote = typeof b.quote === 'string' ? b.quote.replace(/\s+/g, ' ').trim().slice(0, 2000) : '';
      if (!quote) return fail(400, 'empty selection');
      // an edit: the reader's own new wording for the selected passage (text is then an optional note)
      const edit = typeof b.edit === 'string' ? b.edit.replace(/\s+/g, ' ').trim().slice(0, 4000) : null;
      if (edit != null && (!edit || edit === quote)) return fail(400, 'edit unchanged');
      if (edit == null && !text) return fail(400, 'empty');
      const item = { gid: G.next++, block: blk.id, file: blk.file, lines: blk.lines, lang: b.lang === 'zh' ? 'zh' : 'en', quote, text };
      if (edit != null) item.edit = edit;
      G.items.push({ ...item, at: new Date().toISOString(), done: false });
    } else {
      const id = Number(b.id), rev = Number(b.rev);
      if (!Number.isInteger(id) || id < 1 || !Number.isInteger(rev) || rev < 1) return fail(400, 'bad id or rev');
      if (!text) return fail(400, 'empty');
      G.items.push({ gid: G.next++, id, rev, text, at: new Date().toISOString(), done: false });
    }
    writeJsonFile(guidesFile, G);
    return G;
  });
}

// POST /api/submit tells the agent the reader has finished a round: seq goes up by one.
// The agent sets `handled` to the seq it has processed.
function postSubmit(req, res) {
  jsonPost(req, res, () => {
    const s = readJsonFile(submitFile, { seq: 0, handled: 0 });
    s.seq++; s.at = new Date().toISOString();
    writeJsonFile(submitFile, s);
    return s;
  });
}

function postDecision(req, res) {
  jsonPost(req, res, (b, fail) => {
    const id = Number(b.id), rev = Number(b.rev);
    if (!Number.isInteger(id) || id < 1 || !Number.isInteger(rev) || rev < 1) return fail(400, 'bad id or rev');
    if (!['accept', 'reject', 'revise', 'clear'].includes(b.decision)) return fail(400, 'bad decision');
    const comment = typeof b.comment === 'string' ? b.comment.slice(0, 2000) : '';
    if (b.decision === 'revise' && !comment.trim()) return fail(400, 'a revise decision needs a comment');
    const d = readDecisions();
    if (b.decision === 'clear') delete d[id];
    else d[id] = { rev, decision: b.decision, comment, at: new Date().toISOString() };
    writeDecisions(d);
    return d;
  });
}

http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  if (req.method === 'POST' && url === '/api/decision') return postDecision(req, res);
  if (req.method === 'POST' && url === '/api/guide') return postGuide(req, res);
  if (req.method === 'POST' && url === '/api/submit') return postSubmit(req, res);
  if (url === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write(': connected\n\n');
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
  for (const [prefix, dir] of mounts) {
    if (!url.startsWith(prefix)) continue;
    let file = path.join(dir, url.slice(prefix.length));
    if (!file.startsWith(dir)) break; // no path escapes
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file)) break;
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
    return;
  }
  res.writeHead(404); res.end('not found');
}).listen(port, '127.0.0.1', () => console.log(`reading page at http://localhost:${port}/`));
