'use strict';
// Find where a range of source lines landed in the compiled PDF, using SyncTeX.
// Returns {page, x, y, w, h} in PDF points (origin top-left of the page).
const fs = require('node:fs');
const zlib = require('node:zlib');

function load(file) {
  const raw = fs.readFileSync(file);
  const text = (file.endsWith('.gz') ? zlib.gunzipSync(raw) : raw).toString('utf8');
  const inputs = {};            // tag -> path
  const boxes = [];             // {tag, line, page, x, y, w, h, d}
  let unit = 1, xoff = 0, yoff = 0, mag = 1000, page = 0;
  for (const ln of text.split('\n')) {
    const c = ln[0];
    if (c === 'I' && ln.startsWith('Input:')) {
      const m = /^Input:(\d+):(.*)$/.exec(ln); if (m) inputs[m[1]] = m[2];
    } else if (ln.startsWith('Unit:')) unit = +ln.slice(5);
    else if (ln.startsWith('X Offset:')) xoff = +ln.slice(9);
    else if (ln.startsWith('Y Offset:')) yoff = +ln.slice(9);
    else if (ln.startsWith('Magnification:')) mag = +ln.slice(14);
    else if (c === '{') page = parseInt(ln.slice(1), 10);
    else if (c === '[' || c === '(' || c === 'h' || c === 'v' || c === 'x' || c === 'k' || c === 'g' || c === '$') {
      const m = /^.(\d+),(\d+)(?:,\d+)?:(-?\d+),(-?\d+)(?::(-?\d+),(-?\d+),(-?\d+))?/.exec(ln);
      if (!m) continue;
      boxes.push({ tag: m[1], line: +m[2], page, x: +m[3], y: +m[4], w: m[5] ? +m[5] : 0, h: m[6] ? +m[6] : 0, d: m[7] ? +m[7] : 0, kind: c });
    }
  }
  // scaled points -> PDF big points
  const k = unit * (mag / 1000) / 65781.76;
  return { inputs, boxes, k, xoff, yoff };
}

// file: path relative to the project root (e.g. "secs/3_method.tex"); lines inclusive.
function locate(st, file, from, to, pageW = Infinity, pageH = Infinity) {
  const tags = Object.entries(st.inputs).filter(([, p]) => p.replace(/\\/g, '/').replace(/\/\.\//g, '/').endsWith('/' + file)).map(([t]) => t);
  if (!tags.length) return null;
  const k = st.k;
  // keep boxes inside the page: TikZ internals can report boxes far outside it
  const inside = b => b.x * k >= -1 && (b.x + b.w) * k <= pageW + 1 && (b.y - b.h) * k >= -1 && (b.y + b.d) * k <= pageH + 1;
  const hits = st.boxes.filter(b => tags.includes(b.tag) && b.line >= from && b.line <= to && b.w > 0 && inside(b));
  if (!hits.length) return null;
  // the page holding most hits
  const count = {};
  hits.forEach(b => { count[b.page] = (count[b.page] || 0) + 1; });
  const page = +Object.entries(count).sort((a, b) => b[1] - a[1])[0][0];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const b of hits) {
    if (b.page !== page) continue;
    const bx0 = b.x, bx1 = b.x + Math.max(b.w, 0);
    const by0 = b.y - Math.max(b.h, 0), by1 = b.y + Math.max(b.d, 0);
    x0 = Math.min(x0, bx0); x1 = Math.max(x1, bx1); y0 = Math.min(y0, by0); y1 = Math.max(y1, by1);
  }
  return { page, x: x0 * k + st.xoff, y: y0 * k + st.yoff, w: (x1 - x0) * k, h: (y1 - y0) * k };
}

// Crop rectangles for floats. SyncTeX boxes inside floats are unreliable (images and TikZ
// often report nothing useful), so each float is bounded by the body text around it:
// it spans from the last body line above it to the first body line below it, across the text width.
// floats: [{file, from, to}], bodyFiles: files whose lines outside floats are body text.
function locateFloats(st, floats, bodyFiles, pageW, pageH) {
  const k = st.k;
  const tagOf = {};
  for (const [t, p] of Object.entries(st.inputs)) {
    const norm = p.replace(/\\/g, '/').replace(/\/\.\//g, '/');
    for (const f of bodyFiles) if (norm.endsWith('/' + f)) tagOf[t] = f;
  }
  const inFloat = (f, line) => floats.some(x => x.file === f && line >= x.from && line <= x.to);
  const toPt = b => ({ page: b.page, x0: b.x * k, x1: (b.x + b.w) * k, y0: (b.y - b.h) * k, y1: (b.y + b.d) * k });
  const okBox = r => r.x0 >= -1 && r.x1 <= pageW + 1 && r.y0 >= -1 && r.y1 <= pageH + 1 && r.x1 > r.x0;
  const body = [];
  for (const b of st.boxes) {
    if (b.kind !== '(' || !tagOf[b.tag] || inFloat(tagOf[b.tag], b.line)) continue;
    const r = toPt(b); if (okBox(r) && r.y1 - r.y0 < 30 && r.x1 - r.x0 > 60) body.push(r);
  }
  const pct = (arr, p) => { const s = [...arr].sort((a, b) => a - b); return s[Math.floor((s.length - 1) * p)]; };
  const textTop = pct(body.map(r => r.y0), 0.01), textBottom = pct(body.map(r => r.y1), 0.99);
  const textLeft = pct(body.map(r => r.x0), 0.01), textRight = pct(body.map(r => r.x1), 0.99);
  const raw = floats.map(f => locate(st, f.file, f.from, f.to, pageW, pageH));
  return raw.map((u, i) => {
    if (!u) return null;
    const mid = u.y + u.h / 2;
    const others = raw.filter((o, j) => o && j !== i && o.page === u.page);
    let top = textTop - 4, bottom = textBottom + 4;
    for (const r of body) if (r.page === u.page) {
      if (r.y1 <= mid && r.y1 > top) top = r.y1;
      if (r.y0 >= mid && r.y0 < bottom) bottom = r.y0;
    }
    for (const o of others) {
      const om = o.y + o.h / 2;
      if (om < mid) top = Math.max(top, o.y + o.h); else bottom = Math.min(bottom, o.y);
    }
    bottom = Math.min(bottom, u.y + u.h + 6); // captions and table rows are recorded reliably
    const x0 = Math.max(0, Math.min(textLeft, u.x) - 4), x1 = Math.min(pageW, Math.max(textRight, u.x + u.w) + 4);
    return { page: u.page, x: x0, y: top + 1, w: x1 - x0, h: bottom - top - 2 };
  });
}

module.exports = { load, locate, locateFloats };
