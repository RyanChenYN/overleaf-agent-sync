'use strict';
const fs = require('node:fs');
const path = require('node:path');
const deps = require('./deps');
const { Overleaf } = require('./overleaf');

const BINARY_EXT = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.gif', '.bmp', '.tif', '.tiff', '.eps', '.zip']);
const MIME = { '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.bmp': 'image/bmp', '.tif': 'image/tiff', '.tiff': 'image/tiff', '.eps': 'application/postscript', '.zip': 'application/zip' };
const norm = s => s.replace(/\r\n/g, '\n');
const isBinaryPath = p => BINARY_EXT.has(path.extname(p).toLowerCase());

async function open(ctx) {
  const ol = new Overleaf(ctx);
  await ol.connect();
  return ol;
}

// ---------------- tree ----------------
async function tree(ctx, [folder]) {
  const ol = await open(ctx);
  try {
    const start = folder ? ol.folderAt(folder.replace(/\/$/, '')) : ol.root();
    if (!start) throw new Error(`Folder not found: ${folder}`);
    const prefix = folder ? folder.replace(/\/$/, '') + '/' : '';
    const rootId = ol.project.rootDoc_id;
    const walk = (f, pre) => {
      for (const d of f.folders || []) { console.log('[dir] ', pre + d.name + '/'); walk(d, pre + d.name + '/'); }
      for (const d of f.docs || []) console.log('[doc] ', pre + d.name + (d._id === rootId ? '   (main document)' : ''));
      for (const d of f.fileRefs || []) console.log('[file]', pre + d.name);
    };
    walk(start, prefix);
  } finally { ol.disconnect(); }
}

// ---------------- pull ----------------
async function pull(ctx, [folder, outDir]) {
  if (!outDir) { outDir = folder; folder = ''; }
  if (!outDir) throw new Error('Usage: overleaf-agent-sync pull <project> [cloudFolder] <localDir>');
  const ol = await open(ctx);
  try {
    const start = folder ? ol.folderAt(folder.replace(/\/$/, '')) : ol.root();
    if (!start) throw new Error(`Folder not found: ${folder}`);
    let nd = 0, nf = 0;
    const walk = async (f, rel) => {
      const dir = path.join(outDir, rel); fs.mkdirSync(dir, { recursive: true });
      for (const d of f.docs || []) { const { text } = await ol.readDoc(d._id); fs.writeFileSync(path.join(dir, d.name), text, 'utf8'); nd++; }
      for (const d of f.fileRefs || []) { fs.writeFileSync(path.join(dir, d.name), await ol.downloadFile(d._id)); nf++; }
      for (const sub of f.folders || []) await walk(sub, path.join(rel, sub.name));
    };
    await walk(start, '');
    console.log(`pulled ${nd} documents and ${nf} files into ${outDir}`);
  } finally { ol.disconnect(); }
}

// ---------------- mkdir ----------------
async function mkdir(ctx, paths) {
  if (!paths.length) throw new Error('Usage: overleaf-agent-sync mkdir <project> <folder/path> [...]');
  const ol = await open(ctx);
  try {
    for (const p of paths) {
      let f = ol.root(); let rel = '';
      for (const name of p.split('/').filter(Boolean)) {
        rel += (rel ? '/' : '') + name;
        let sub = (f.folders || []).find(x => x.name === name);
        if (sub) { console.log(rel, 'EXISTS'); }
        else {
          const j = await ol.createFolder(name, f._id);
          sub = { _id: j._id, name, folders: [], docs: [], fileRefs: [] };
          (f.folders = f.folders || []).push(sub);
          console.log(rel, 'CREATED');
        }
        f = sub;
      }
    }
  } finally { ol.disconnect(); }
}

// ---------------- rm ----------------
// Without --yes this only shows what would be deleted. Every path is checked before anything
// is deleted, and the main document (or a folder holding it) is never deleted.
async function rm(ctx, paths, opts) {
  if (!paths.length) throw new Error('Usage: overleaf-agent-sync rm <project> <path> [...] [--yes]');
  const ol = await open(ctx);
  try {
    const rootId = ol.project.rootDoc_id;
    const count = f => { let n = (f.docs || []).length + (f.fileRefs || []).length; for (const s of f.folders || []) n += count(s); return n; };
    const holdsMain = f => (f.docs || []).some(d => d._id === rootId) || (f.folders || []).some(holdsMain);
    const targets = [];
    for (const raw of paths) {
      const p = raw.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
      if (!p) throw new Error('Refusing to delete the project root');
      const loc = ol.locate(p);
      const t = !loc ? null
        : loc.sub ? { type: 'folder', id: loc.sub._id, path: p + '/', note: `, with ${count(loc.sub)} files inside`, main: holdsMain(loc.sub) }
        : loc.doc ? { type: 'doc', id: loc.doc._id, path: p, note: '', main: loc.doc._id === rootId }
        : loc.file ? { type: 'file', id: loc.file._id, path: p, note: '', main: false }
        : null;
      if (!t) throw new Error(`Not found in the project: ${p} (nothing was deleted)`);
      if (t.main) throw new Error(`Refusing to delete ${t.path}: it is or contains the main document (nothing was deleted)`);
      targets.push(t);
    }
    if (!opts.yes) {
      for (const t of targets) console.log('WOULD DELETE', `[${t.type}]`, t.path + t.note);
      console.log('Nothing was deleted. Run again with --yes once the user has agreed.');
      return;
    }
    for (const t of targets) { await ol.deleteEntity(t.type, t.id); console.log('DELETED', `[${t.type}]`, t.path + t.note); }
  } finally { ol.disconnect(); }
}

// ---------------- push / verify ----------------
function readManifest(file) {
  const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  const list = JSON.parse(raw);
  if (!Array.isArray(list)) throw new Error('Manifest must be a JSON array');
  const dir = path.dirname(path.resolve(file));
  return list.map((m, i) => {
    if (!m.path || !m.local) throw new Error(`Manifest entry ${i} needs "path" and "local"`);
    const abs = p => (p && !path.isAbsolute(p) ? path.join(dir, p) : p);
    return { path: m.path.replace(/\\/g, '/'), local: abs(m.local), base: abs(m.base) };
  });
}

function opsFor(oldT, newT) {
  const dmp = new (deps.DMP())();
  let pos = 0; const op = [];
  for (const [k, txt] of dmp.diff_main(oldT, newT)) {
    if (k === 0) pos += txt.length;
    else if (k === 1) { op.push({ p: pos, i: txt }); pos += txt.length; }
    else op.push({ p: pos, d: txt });
  }
  // Self-check: replaying the ops on the old text must give exactly the new text.
  let chk = oldT;
  for (const o of op) {
    if (o.i !== undefined) chk = chk.slice(0, o.p) + o.i + chk.slice(o.p);
    else if (chk.slice(o.p, o.p + o.d.length) === o.d) chk = chk.slice(0, o.p) + chk.slice(o.p + o.d.length);
    else { chk = null; break; }
  }
  if (chk !== newT) throw new Error('Edit self-check failed; nothing was sent');
  return op;
}

async function push(ctx, [manifestFile], { verifyOnly = false } = {}) {
  if (!manifestFile) throw new Error(`Usage: overleaf-agent-sync ${verifyOnly ? 'verify' : 'push'} <project> <manifest.json>`);
  const manifest = readManifest(manifestFile);
  const ol = await open(ctx);
  const done = []; let failed = 0;
  try {
    for (const m of manifest) {
      const loc = ol.locate(m.path);
      if (!loc) { console.log(m.path, 'STOP: parent folder missing in the project (create it with overleaf-agent-sync mkdir)'); failed++; break; }
      const name = path.basename(m.path);
      const binary = loc.file ? true : loc.doc ? false : isBinaryPath(m.path);

      if (binary) {
        const buf = fs.readFileSync(m.local);
        if (loc.file) {
          const got = await ol.downloadFile(loc.file._id);
          if (got.equals(buf)) { console.log(m.path, `MATCH (${buf.length} bytes)`); done.push(m.path); continue; }
          if (verifyOnly) { console.log(m.path, `DIFF (cloud ${got.length} bytes, local ${buf.length} bytes)`); failed++; continue; }
        } else if (verifyOnly) { console.log(m.path, 'MISSING in the project'); failed++; continue; }
        await ol.upload(loc.folder._id, name, buf, MIME[path.extname(name).toLowerCase()] || 'application/octet-stream');
        console.log(m.path, loc.file ? 'REPLACED' : 'UPLOADED', `${buf.length} bytes`); done.push(m.path); continue;
      }

      const newT = norm(fs.readFileSync(m.local, 'utf8'));
      if (!loc.doc) {
        if (verifyOnly) { console.log(m.path, 'MISSING in the project'); failed++; continue; }
        await ol.upload(loc.folder._id, name, Buffer.from(newT, 'utf8'), 'text/plain');
        console.log(m.path, 'CREATED'); done.push(m.path); continue;
      }
      const result = await ol.withDoc(loc.doc._id, async (oldT, version) => {
        if (oldT === newT) return verifyOnly ? 'MATCH' : 'UNCHANGED';
        if (verifyOnly) return `DIFF (cloud ${oldT.length} chars, local ${newT.length} chars)`;
        if (m.base && norm(fs.readFileSync(m.base, 'utf8')) !== oldT) return 'STOP: the project copy differs from "base" (edited by someone else?)';
        const op = opsFor(oldT, newT);
        await ol.applyOps(loc.doc._id, version, op);
        return `UPDATED (v${version}, ${op.length} ops)`;
      });
      console.log(m.path, result);
      if (result.startsWith('STOP')) { failed++; break; }
      if (result.startsWith('DIFF')) { failed++; continue; }
      done.push(m.path);
    }
  } finally { ol.disconnect(); }
  console.log(`${verifyOnly ? 'verified' : 'done'} ${done.length} / ${manifest.length}`);
  if (failed) process.exitCode = 1;
}

// ---------------- compile ----------------
async function compile(ctx, [outDir], opts) {
  if (!outDir) throw new Error('Usage: overleaf-agent-sync compile <project> <outDir> [--main <path.tex>] [--clear]');
  const ol = await open(ctx);
  const original = ol.project.rootDoc_id;
  const originalCompiler = ol.project.compiler;
  let swapped = false, swappedCompiler = false;
  try {
    // opts.compiler (used for the Chinese version) is switched like --main and restored afterwards
    if (opts.compiler && opts.compiler !== originalCompiler) {
      await ol.setSettings({ compiler: opts.compiler }); swappedCompiler = true;
      console.log(`compiler temporarily set to ${opts.compiler}`);
    }
    if (opts.main) {
      const loc = ol.locate(opts.main);
      if (!loc || !loc.doc) throw new Error(`Main document not found: ${opts.main}`);
      if (loc.doc._id !== original) {
        if (!original) throw new Error('The project has no main document to restore afterwards');
        await ol.setRootDoc(loc.doc._id); swapped = true;
        console.log(`main document temporarily set to ${opts.main}`);
      }
    }
    if (opts.clear) await ol.clearOutput();
    const j = await ol.compile();
    console.log('compile status:', j.status);
    fs.mkdirSync(outDir, { recursive: true });
    for (const name of ['output.pdf', 'output.log', 'output.blg', 'output.aux', 'output.bbl', 'output.synctex.gz']) {
      const buf = await ol.downloadOutput(j, name);
      if (buf) { fs.writeFileSync(path.join(outDir, name), buf); console.log(`saved ${name} (${buf.length} bytes)`); }
    }
    if (j.status !== 'success') process.exitCode = 1;
    return j.status;
  } finally {
    if (swapped || swappedCompiler) {
      if (swapped) await ol.setRootDoc(original);
      if (swappedCompiler) await ol.setSettings({ compiler: originalCompiler });
      ol.disconnect();
      const check = await open(ctx);
      const okMain = check.project.rootDoc_id === original, okComp = check.project.compiler === originalCompiler;
      check.disconnect();
      if (swapped) console.log('main document restored:', okMain ? 'yes' : 'NO, check the project settings');
      if (swappedCompiler) console.log('compiler restored:', okComp ? 'yes' : 'NO, check the project settings');
      if (!okMain || !okComp) throw new Error('The project settings were not restored; check the main document and compiler in Overleaf');
    } else ol.disconnect();
  }
}

// ---------------- copy ----------------
async function copy(ctx, args, opts) {
  const ol = await open(ctx);
  try {
    const name = opts.name || `${ol.project.name} (copy)`;
    const id = await ol.cloneProject(name);
    console.log(`copied to "${name}": ${ctx.server}/project/${id}`);
    return id;
  } finally { ol.disconnect(); }
}

// ---------------- read (reading page) ----------------
async function rootDocPath(ctx) {
  const ol = await open(ctx);
  try {
    const id = ol.project.rootDoc_id;
    let found = null;
    const walk = (f, pre) => {
      for (const d of f.docs || []) if (d._id === id) found = pre + d.name;
      for (const sub of f.folders || []) walk(sub, pre + sub.name + '/');
    };
    walk(ol.root(), '');
    return found;
  } finally { ol.disconnect(); }
}

async function read(ctx, args, opts) {
  return require('../reader/read.js').run(ctx, opts, { pull, compile, rootDocPath, push, mkdir, open });
}

module.exports = {
  tree, pull, mkdir, rm, compile, copy, read,
  push: (ctx, args) => push(ctx, args),
  verify: (ctx, args) => push(ctx, args, { verifyOnly: true }),
};
