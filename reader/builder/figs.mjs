// Render each float's crop of the compiled PDF to a PNG once, so the page shows images instantly.
//   node builder/figs.mjs <data dir>
// Reads <data>/paper.json and <data>/output.pdf, writes <data>/figs/*.png and adds crop.img to paper.json.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createCanvas } from '@napi-rs/canvas';

const require = createRequire(import.meta.url);
const dataDir = process.argv[2] || 'data';
const SCALE = 2.5; // about 180 dpi
const pdfBytes = fs.readFileSync(path.join(dataDir, 'output.pdf'));
const pdfHash = crypto.createHash('sha1').update(pdfBytes).digest('hex').slice(0, 10);
const assets = path.dirname(require.resolve('pdfjs-dist/package.json')).replace(/\\/g, '/') + '/';
const paperFile = path.join(dataDir, 'paper.json');
const paper = JSON.parse(fs.readFileSync(paperFile, 'utf8'));
const outDir = path.join(dataDir, 'figs');
fs.mkdirSync(outDir, { recursive: true });

const doc = await getDocument({
  data: new Uint8Array(pdfBytes), verbosity: 0,
  standardFontDataUrl: assets + 'standard_fonts/', wasmUrl: assets + 'wasm/', iccUrl: assets + 'iccs/',
}).promise;

const keep = new Set();
let made = 0;
for (const b of paper.blocks) {
  const c = b.crop;
  if (!c) continue;
  const name = crypto.createHash('sha1').update(`${pdfHash}:${c.page}:${c.x}:${c.y}:${c.w}:${c.h}:${SCALE}`).digest('hex').slice(0, 12) + '.png';
  keep.add(name);
  const file = path.join(outDir, name);
  if (!fs.existsSync(file)) {
    const page = await doc.getPage(c.page);
    const canvas = createCanvas(Math.ceil(c.w * SCALE), Math.ceil(c.h * SCALE));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    const viewport = page.getViewport({ scale: SCALE, offsetX: -c.x * SCALE, offsetY: -c.y * SCALE });
    await page.render({ canvasContext: ctx, viewport, canvas }).promise;
    fs.writeFileSync(file, canvas.toBuffer('image/png'));
    made++;
  }
  c.img = 'figs/' + name;
}
// drop images of crops that no longer exist
for (const f of fs.readdirSync(outDir)) if (f.endsWith('.png') && !keep.has(f)) fs.unlinkSync(path.join(outDir, f));
fs.writeFileSync(paperFile, JSON.stringify(paper, null, 1));
console.log(`figures: ${keep.size} (${made} rendered, ${keep.size - made} reused)`);
