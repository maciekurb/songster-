import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import interBoldUrl from '@expo-google-fonts/inter/700Bold/Inter_700Bold.ttf?url';
import interBlackUrl from '@expo-google-fonts/inter/900Black/Inter_900Black.ttf?url';
import interItalicUrl from '@expo-google-fonts/inter/400Regular_Italic/Inter_400Regular_Italic.ttf?url';
import type { Track } from '../db/schema';
import { cardUrl } from '../lib/qrPayload';
import { decadeColor } from '../lib/year';
import { cardPos, makeLayout, type PdfLayout } from './pdfLayout';

const RING_COLORS = ['#ff2e88', '#22d3ee', '#facc15', '#a855f7', '#fb923c'];

export interface PdfOptions {
  paper: 'a4' | 'letter';
  cropMarks: boolean;
  baseUrl?: string;
  onProgress?: (done: number, total: number) => void;
  /** Override font loading (tests run in Node without fetch for local files). */
  loadFont?: (url: string) => Promise<string>;
}

async function loadFont(url: string): Promise<string> {
  const buf = new Uint8Array(await (await fetch(url)).arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function registerFonts(doc: jsPDF, load = loadFont) {
  const [bold, black, italic] = await Promise.all([load(interBoldUrl), load(interBlackUrl), load(interItalicUrl)]);
  doc.addFileToVFS('Inter-Bold.ttf', bold);
  doc.addFont('Inter-Bold.ttf', 'Inter', 'bold');
  doc.addFileToVFS('Inter-Black.ttf', black);
  doc.addFont('Inter-Black.ttf', 'InterBlack', 'normal');
  doc.addFileToVFS('Inter-Italic.ttf', italic);
  doc.addFont('Inter-Italic.ttf', 'Inter', 'italic');
}

/** Deterministic pseudo-random so each card's rings look different but stable. */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => ((s = Math.imul(s ^ (s >>> 15), 2246822507) ^ Math.imul(s ^ (s >>> 13), 3266489909)) >>> 0) / 4294967296;
}

function arc(doc: jsPDF, cx: number, cy: number, r: number, a0: number, a1: number) {
  const steps = Math.max(8, Math.ceil(((a1 - a0) * r) / 1.2));
  const pts: [number, number][] = [];
  let px = cx + r * Math.cos(a0), py = cy + r * Math.sin(a0);
  for (let i = 1; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps;
    const x = cx + r * Math.cos(a), y = cy + r * Math.sin(a);
    pts.push([x - px, y - py]);
    px = x;
    py = y;
  }
  doc.lines(pts, cx + r * Math.cos(a0), cy + r * Math.sin(a0), [1, 1], 'S');
}

function drawFront(doc: jsPDF, x: number, y: number, size: number, url: string, seed: number, label: string) {
  doc.setFillColor('#0b0b12');
  doc.rect(x, y, size, size, 'F');
  const cx = x + size / 2, cy = y + size / 2;
  const rand = rng(seed);
  doc.setLineCap('round');
  doc.setLineWidth(0.7);
  for (let i = 0; i < 6; i++) {
    const r = size * (0.24 + i * 0.038);
    doc.setDrawColor(RING_COLORS[(i + Math.floor(rand() * 5)) % RING_COLORS.length]);
    const start = rand() * Math.PI * 2;
    const segs = 1 + Math.floor(rand() * 2);
    for (let s = 0; s < segs; s++) {
      const a0 = start + (s * Math.PI * 2) / segs;
      arc(doc, cx, cy, r, a0, a0 + (Math.PI * 2) / segs - 0.35 - rand() * 0.8);
    }
  }
  // QR as vector modules: dark modules on a white square with a quiet zone.
  const qr = QRCode.create(url, { errorCorrectionLevel: 'M' });
  const n = qr.modules.size;
  const qrSize = size * 0.4;
  const quiet = qrSize * 0.06;
  const m = qrSize / n;
  const qx = cx - qrSize / 2, qy = cy - qrSize / 2;
  doc.setFillColor('#ffffff');
  doc.rect(qx - quiet, qy - quiet, qrSize + quiet * 2, qrSize + quiet * 2, 'F');
  doc.setFillColor('#0b0b12');
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.modules.get(r, c)) doc.rect(qx + c * m, qy + r * m, m + 0.01, m + 0.01, 'F');
    }
  }
  doc.setFont('Inter', 'bold');
  doc.setFontSize(5);
  doc.setTextColor('#6b7280');
  doc.text(label, x + size - 2.5, y + size - 2.5, { align: 'right' });
}

function fitText(doc: jsPDF, text: string, maxW: number, maxLines: number, startSize: number, minSize: number): { lines: string[]; size: number } {
  for (let s = startSize; s >= minSize; s -= 0.5) {
    doc.setFontSize(s);
    const lines = doc.splitTextToSize(text, maxW) as string[];
    if (lines.length <= maxLines) return { lines, size: s };
  }
  doc.setFontSize(minSize);
  const lines = (doc.splitTextToSize(text, maxW) as string[]).slice(0, maxLines);
  return { lines, size: minSize };
}

function drawBack(doc: jsPDF, x: number, y: number, size: number, t: Track, label: string) {
  doc.setFillColor(decadeColor(t.year));
  doc.rect(x, y, size, size, 'F');
  const cx = x + size / 2;
  const pad = 5;
  const w = size - pad * 2;
  doc.setTextColor('#111111');

  doc.setFont('Inter', 'bold');
  const a = fitText(doc, t.artist, w, 2, 11, 7);
  const aLineH = a.size * 0.42;
  a.lines.forEach((line, i) => doc.text(line, cx, y + 10 + i * aLineH, { align: 'center' }));

  doc.setFont('InterBlack', 'normal');
  doc.setFontSize(40);
  doc.text(t.year ? String(t.year) : '????', cx, y + size / 2 + 6, { align: 'center' });

  doc.setFont('Inter', 'italic');
  const title = fitText(doc, t.title, w, 2, 10, 6.5);
  const tLineH = title.size * 0.42;
  const base = y + size - 13 - (title.lines.length - 1) * tLineH + (t.work ? 0 : 3);
  title.lines.forEach((line, i) => doc.text(line, cx, base + i * tLineH, { align: 'center' }));

  if (t.work) {
    doc.setFont('Inter', 'bold');
    const wk = fitText(doc, t.work, w, 1, 7, 5);
    const workY = y + size - 5.2;
    doc.text(wk.lines[0], cx, workY, { align: 'center' });
    const textW = Math.min(w, doc.getTextWidth(wk.lines[0]));
    doc.setDrawColor('#111111');
    doc.setLineWidth(0.28);
    doc.line(cx - textW / 2, workY + 0.9, cx + textW / 2, workY + 0.9);
  }
  doc.setFont('Inter', 'bold');
  doc.setFontSize(5);
  doc.setTextColor('#00000088');
  doc.text(label, x + 2.5, y + size - 2.5);
}

function drawCropMarks(doc: jsPDF, l: PdfLayout) {
  doc.setDrawColor('#999999');
  doc.setLineWidth(0.15);
  const len = 3;
  for (let c = 0; c <= l.cols; c++) {
    const x = l.marginX + c * l.card;
    doc.line(x, l.marginY - len - 1, x, l.marginY - 1);
    doc.line(x, l.marginY + l.rows * l.card + 1, x, l.marginY + l.rows * l.card + len + 1);
  }
  for (let r = 0; r <= l.rows; r++) {
    const y = l.marginY + r * l.card;
    doc.line(l.marginX - len - 1, y, l.marginX - 1, y);
    doc.line(l.marginX + l.cols * l.card + 1, y, l.marginX + l.cols * l.card + len + 1, y);
  }
}

/**
 * Build a duplex PDF: odd pages = QR fronts, even pages = mirrored backs.
 * Print double-sided, flip on long edge.
 */
export async function generateCardsPdf(tracks: Track[], o: PdfOptions): Promise<Blob> {
  const l = makeLayout(o.paper);
  const doc = new jsPDF({ unit: 'mm', format: o.paper, compress: true });
  await registerFonts(doc, o.loadFont);
  const perPage = l.cols * l.rows;
  const pages = Math.ceil(tracks.length / perPage);
  for (let p = 0; p < pages; p++) {
    const slice = tracks.slice(p * perPage, (p + 1) * perPage);
    if (p > 0) doc.addPage();
    slice.forEach((t, i) => {
      const { x, y } = cardPos(l, i, 'front');
      drawFront(doc, x, y, l.card, cardUrl(t, o.baseUrl), parseInt(t.id, 36), String(p * perPage + i + 1));
    });
    if (o.cropMarks) drawCropMarks(doc, l);
    doc.addPage();
    slice.forEach((t, i) => {
      const { x, y } = cardPos(l, i, 'back');
      drawBack(doc, x, y, l.card, t, String(p * perPage + i + 1));
    });
    if (o.cropMarks) drawCropMarks(doc, l);
    o.onProgress?.(p + 1, pages);
    await new Promise((r) => setTimeout(r, 0));
  }
  return doc.output('blob');
}
