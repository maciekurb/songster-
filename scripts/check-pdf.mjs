// Dev check: rasterize a cards PDF and decode every QR on the front pages.
// Usage: node scripts/check-pdf.mjs test-output/cards.pdf [outDir]
import { createCanvas, Path2D, DOMMatrix, ImageData } from '@napi-rs/canvas';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import jsQR from 'jsqr';

// pdf.js draws glyphs with Path2D; give it the canvas implementation's classes.
Object.assign(globalThis, { Path2D, DOMMatrix, ImageData });
const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');

const [file = 'test-output/cards.pdf', outDir = 'test-output'] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const doc = await getDocument({ data: new Uint8Array(readFileSync(file)), disableFontFace: true }).promise;
const scale = 4; // ~288 dpi
const mm = (scale * 72) / 25.4;
const CARD = 60, COLS = 3, ROWS = 4, MX = 15, MY = 28.5;

for (let n = 1; n <= doc.numPages; n++) {
  const page = await doc.getPage(n);
  const vp = page.getViewport({ scale });
  const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
  const ctx = canvas.getContext('2d');
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  const small = createCanvas(Math.ceil(vp.width / 3), Math.ceil(vp.height / 3));
  small.getContext('2d').drawImage(canvas, 0, 0, small.width, small.height);
  writeFileSync(`${outDir}/page-${n}.png`, small.toBuffer('image/png'));
  if (n % 2 === 0) continue;
  const results = [];
  for (let i = 0; i < COLS * ROWS; i++) {
    const x = Math.round((MX + (i % COLS) * CARD) * mm), y = Math.round((MY + Math.floor(i / COLS) * CARD) * mm);
    const s = Math.round(CARD * mm);
    const img = ctx.getImageData(x, y, s, s);
    const qr = jsQR(img.data, s, s);
    if (qr) {
      const m = /#\/c\/([A-Za-z0-9_-]+)/.exec(qr.data);
      const json = m ? JSON.parse(Buffer.from(m[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')) : null;
      results.push(`card ${i + 1}: ${json ? `${json.a} – ${json.t} (${json.y})` : qr.data}`);
    } else results.push(`card ${i + 1}: (no QR)`);
  }
  console.log(`page ${n}:\n  ${results.join('\n  ')}`);
}
