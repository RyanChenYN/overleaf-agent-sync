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

// Returns { mod, dir }: the loaded module and the folder it was loaded from.
function load(name) {
  try { return { mod: require(name), dir: path.dirname(require.resolve(name + '/package.json')) }; }
  catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; }
  for (const dir of workshopDirs()) {
    const p = path.join(dir, 'node_modules', name);
    if (fs.existsSync(p)) return { mod: require(p), dir: p };
  }
  throw new Error(`Cannot load ${name}. Run "npm install" in the overleaf-agent-sync folder.`);
}

// Overleaf's socket.io-client 0.9 fork ignores the `extraHeaders` option, so under Node the
// session cookie would reach neither the handshake request nor the WebSocket, and the server
// would refuse the client. Teach the loaded copy to send extraHeaders on both. Applied once.
function sendExtraHeaders(io, dir) {
  if (io.__oasExtraHeaders) return io;
  io.__oasExtraHeaders = true;

  const handshake = io.Socket.prototype.handshake;
  // The copy bundled with Overleaf Workshop already sends extraHeaders; patching it again
  // would send every header twice (XMLHttpRequest joins repeats), which the server rejects.
  if (String(handshake).includes('extraHeaders')) return io;
  io.Socket.prototype.handshake = function (fn) {
    const headers = this.options && this.options.extraHeaders;
    if (!headers) return handshake.call(this, fn);
    const request = io.util.request;
    io.util.request = function () {
      const xhr = request.apply(this, arguments);
      const open = xhr.open;
      xhr.open = function () {
        open.apply(xhr, arguments);
        if (xhr.setDisableHeaderCheck) xhr.setDisableHeaderCheck(true); // Cookie is a "forbidden" header by default
        for (const k of Object.keys(headers)) xhr.setRequestHeader(k, headers[k]);
      };
      return xhr;
    };
    try { return handshake.call(this, fn); } finally { io.util.request = request; }
  };

  // The `ws` 1.x that this socket.io-client needs still calls util.isArray, which makes Node print
  // a deprecation warning on every connection. Array.isArray is the same check.
  require('node:util').isArray = Array.isArray;

  // socket.io-client's own WS.prototype.open (MIT), with the extra headers passed to `ws`.
  const WebSocketClient = require(require.resolve('ws', { paths: [dir] }));
  io.Transport.websocket.prototype.open = function () {
    const query = io.util.query(this.socket.options.query);
    const self = this;
    this.websocket = new WebSocketClient(this.prepareUrl() + query, { headers: this.socket.options.extraHeaders || {} });
    this.websocket.onopen = function () { self.onOpen(); self.socket.setBuffer(false); };
    this.websocket.onmessage = function (ev) { self.onData(ev.data); };
    this.websocket.onclose = function () { self.onClose(); self.socket.setBuffer(true); };
    this.websocket.onerror = function (e) { self.onError(e); };
    return this;
  };
  return io;
}

module.exports = {
  io: () => { const { mod, dir } = load('socket.io-client'); return sendExtraHeaders(mod, dir); },
  DMP: () => load('diff-match-patch').mod,
};
