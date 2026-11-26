export interface PdfLayout {
  pageW: number;
  pageH: number;
  card: number;
  cols: number;
  rows: number;
  marginX: number;
  marginY: number;
}

export const PAPER = {
  a4: { w: 210, h: 297 },
  letter: { w: 215.9, h: 279.4 },
} as const;

export function makeLayout(paper: keyof typeof PAPER, card = 60): PdfLayout {
  const { w, h } = PAPER[paper];
  const cols = Math.floor((w - 10) / card);
  const rows = Math.floor((h - 10) / card);
  return { pageW: w, pageH: h, card, cols, rows, marginX: (w - cols * card) / 2, marginY: (h - rows * card) / 2 };
}

/**
 * Card position on the page (mm). Backs are mirrored horizontally so that after
 * long-edge duplex printing each back lands behind its own front.
 */
export function cardPos(l: PdfLayout, index: number, side: 'front' | 'back'): { x: number; y: number } {
  const perPage = l.cols * l.rows;
  const i = index % perPage;
  const row = Math.floor(i / l.cols);
  let col = i % l.cols;
  if (side === 'back') col = l.cols - 1 - col;
  return { x: l.marginX + col * l.card, y: l.marginY + row * l.card };
}
