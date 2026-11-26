import { describe, expect, it } from 'vitest';
import { cardPos, makeLayout } from '../src/services/pdfLayout';

describe('PDF layout', () => {
  it('fits a 3x4 grid of 6 cm cards on A4, centred', () => {
    const l = makeLayout('a4');
    expect([l.cols, l.rows]).toEqual([3, 4]);
    expect(l.marginX).toBeCloseTo(15);
    expect(l.marginY).toBeCloseTo(28.5);
  });
  it('mirrors backs horizontally for long-edge duplex', () => {
    const l = makeLayout('a4');
    for (let i = 0; i < 12; i++) {
      const f = cardPos(l, i, 'front');
      const b = cardPos(l, i, 'back');
      expect(b.y).toBe(f.y);
      expect(b.x + l.card).toBeCloseTo(l.pageW - f.x);
    }
  });
  it('wraps indices per page', () => {
    const l = makeLayout('a4');
    expect(cardPos(l, 12, 'front')).toEqual(cardPos(l, 0, 'front'));
  });
});
