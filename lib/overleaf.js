'use strict';
// A thin client for the two channels the Overleaf web editor itself uses:
//  - the real-time Socket.IO connection (project tree, reading and editing documents);
//  - plain HTTP endpoints (folders, uploads, binary files, compile, project settings).
const deps = require('./deps');

class SessionExpired extends Error {
  constructor(status) {
    super(`Overleaf answered ${status}: the session has probably expired. Run "overleaf-agent-sync login" (or log in again with Overleaf Workshop in VS Code), then retry.`);
    this.code = 'SESSION_EXPIRED';
  }
}

class Overleaf {
  constructor({ server, identity, projectId, timeoutMs = 30000 }) {
    this.server = server.replace(/\/$/, '');
    this.id = identity;
    this.projectId = projectId;
    this.timeoutMs = timeoutMs;
    this.socket = null;
    this.project = null;
  }

  // ---------- real-time channel ----------
  // overleaf.com sits behind a load balancer that pins a client to one backend with an
  // affinity cookie (GCLB). Without it, the Socket.IO handshake and the connection can land
  // on different backends ("client not handshaken"). Fetch it fresh, as the web editor does.
  async refreshAffinity() {
    try {
      const r = await fetch(this.server + '/socket.io/socket.io.js',
        { headers: { Cookie: this.id.cookies }, redirect: 'manual', signal: AbortSignal.timeout(15000) });
      const set = (r.headers.getSetCookie ? r.headers.getSetCookie() : []).map(c => c.split(';')[0]).filter(Boolean);
      if (!set.length) return;
      const jar = new Map();
      for (const c of [...this.id.cookies.split(/;\s*/), ...set]) {
        const i = c.indexOf('=');
        if (i > 0) jar.set(c.slice(0, i), c.slice(i + 1));
      }
      this.id = { ...this.id, cookies: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') };
    } catch { /* best effort: self-hosted servers usually have no affinity cookie */ }
  }

  async connect() {
    await this.refreshAffinity();
    const io = deps.io();
    return new Promise((resolve, reject) => {
      const s = io.connect(`${this.server}?projectId=${this.projectId}&t=${Date.now()}`, {
        reconnect: false, 'force new connection': true,
        extraHeaders: { Origin: this.server, Cookie: this.id.cookies },
      });
      const t = setTimeout(() => { s.disconnect(); reject(new Error('Timed out joining the project (expired session or wrong project id?)')); }, 60000);
      s.on('error', e => { clearTimeout(t); reject(new Error('Socket error: ' + String(e))); });
      s.on('connectionRejected', e => {
        clearTimeout(t);
        const msg = String(e && e.message || e);
        reject(/session/i.test(msg) ? new SessionExpired('"' + msg + '"') : new Error('Connection rejected: ' + msg));
      });
      s.on('joinProjectResponse', r => { clearTimeout(t); this.socket = s; this.project = r.project; resolve(r.project); });
    });
  }

  disconnect() { if (this.socket) { this.socket.disconnect(); this.socket = null; } }

  // Listen to events Overleaf sends while connected (edits of joined documents, new or removed files).
  on(ev, fn) { this.socket.on(ev, fn); }

  emit(ev, ...args) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Timed out: ' + ev)), this.timeoutMs);
      this.socket.emit(ev, ...args, (err, ...data) => { clearTimeout(t); err ? reject(new Error(ev + ': ' + (err.message || err))) : resolve(data); });
    });
  }

  root() { const r = this.project.rootFolder; return Array.isArray(r) ? r[0] : r; }

  // Resolve "a/b/c.tex" to { folder, doc, file } (doc/file undefined if missing; null if a parent folder is missing).
  locate(p) {
    const parts = p.split('/').filter(Boolean);
    let f = this.root();
    for (const name of parts.slice(0, -1)) { f = (f.folders || []).find(x => x.name === name); if (!f) return null; }
    const leaf = parts[parts.length - 1];
    return { folder: f, doc: (f.docs || []).find(d => d.name === leaf), file: (f.fileRefs || []).find(d => d.name === leaf),
      sub: (f.folders || []).find(d => d.name === leaf) };
  }

  folderAt(p) {
    if (!p) return this.root();
    const loc = this.locate(p);
    return loc && loc.sub ? loc.sub : null;
  }

  // Opens a document, hands its current text and version to fn, and always closes it again.
  // Reading and writing inside one fn call keeps the version check and the edit atomic.
  async withDoc(docId, fn) {
    const [lines, version] = await this.emit('joinDoc', docId, { encodeRanges: true });
    try {
      // Lines arrive as UTF-8 bytes packed into a latin1 string.
      const text = lines.map(l => Buffer.from(l, 'latin1').toString('utf8')).join('\n');
      return await fn(text, version);
    } finally { await this.emit('leaveDoc', docId).catch(() => {}); }
  }

  readDoc(docId) { return this.withDoc(docId, async (text, version) => ({ text, version })); }

  applyOps(docId, version, op) { return this.emit('applyOtUpdate', docId, { doc: docId, v: version, lastV: version, op }); }

  // ---------- HTTP channel ----------
  async http(method, pathname, { json, form, raw } = {}) {
    const headers = { Cookie: this.id.cookies };
    let body;
    if (method !== 'GET') headers['X-Csrf-Token'] = this.id.csrfToken;
    if (json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
    if (form) body = form;
    const r = await fetch(this.server + pathname, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(240000) });
    if ([301, 302, 303, 401, 403].includes(r.status)) throw new SessionExpired('HTTP ' + r.status);
    if (raw) return r;
    if (r.status >= 300) throw new Error(`${method} ${pathname} failed: HTTP ${r.status}`);
    const txt = await r.text();
    try { return txt ? JSON.parse(txt) : {}; } catch (e) { return {}; }
  }

  async downloadFile(fileId) {
    const r = await this.http('GET', `/project/${this.projectId}/file/${fileId}`, { raw: true });
    if (r.status !== 200) throw new Error(`File download failed: HTTP ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  }

  async createFolder(name, parentId) {
    const j = await this.http('POST', `/project/${this.projectId}/folder`, { json: { name, parent_folder_id: parentId } });
    if (!j._id) throw new Error('Folder creation returned no id');
    return j;
  }

  async upload(folderId, name, buf, mime) {
    const fd = new FormData();
    fd.append('targetFolderId', folderId); fd.append('name', name); fd.append('type', mime);
    fd.append('qqfile', new Blob([buf], { type: mime }), name);
    const j = await this.http('POST', `/project/${this.projectId}/upload?folder_id=${folderId}`, { form: fd });
    if (j.success !== true) throw new Error(`Upload of ${name} was not accepted`);
    return j;
  }

  // type is 'doc', 'file' or 'folder' (a folder is deleted with everything in it).
  async deleteEntity(type, id) { await this.http('DELETE', `/project/${this.projectId}/${type}/${id}`); }

  // Copy the whole project (files, folders); returns the new project's id. Overleaf gives the copy
  // the newest TeX Live, so set it back to this project's (an older paper may not compile on the new one).
  async cloneProject(projectName) {
    const j = await this.http('POST', `/project/${this.projectId}/clone`, { json: { projectName, tags: [] } });
    if (!j.project_id) throw new Error('Copying the project returned no id');
    const keep = {};
    if (this.project.imageName) keep.imageName = this.project.imageName;
    if (this.project.compiler) keep.compiler = this.project.compiler;
    await this.http('POST', `/project/${j.project_id}/settings`, { json: keep });
    return j.project_id;
  }

  // compiler: pdflatex | xelatex | lualatex | latex; imageName: a TeX Live image, e.g. texlive-full:2024.1
  async setSettings(settings) { await this.http('POST', `/project/${this.projectId}/settings`, { json: settings }); }

  async setRootDoc(docId) { await this.setSettings({ rootDocId: docId }); }

  async clearOutput() { await this.http('DELETE', `/project/${this.projectId}/output`); }

  async compile() {
    return this.http('POST', `/project/${this.projectId}/compile?auto_compile=false`,
      { json: { check: 'silent', draft: false, incrementalCompilesEnabled: true, stopOnFirstError: false } });
  }

  async downloadOutput(j, name) {
    const f = (j.outputFiles || []).find(o => o.path === name);
    if (!f) return null;
    const sep = f.url.includes('?') ? '&' : '?';
    const u = f.url + (j.clsiServerId ? `${sep}clsiserverid=${j.clsiServerId}` : '');
    const r = await this.http('GET', u, { raw: true });
    if (r.status !== 200) throw new Error(`Downloading ${name} failed: HTTP ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  }
}

module.exports = { Overleaf, SessionExpired };
