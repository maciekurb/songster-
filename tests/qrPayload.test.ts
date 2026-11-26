import { describe, expect, it } from 'vitest';
import { decodePayload, encodePayload, parseCardText } from '../src/lib/qrPayload';

describe('QR payload', () => {
  it('round-trips with unicode', () => {
    const p = { a: 'Lady Pank', t: 'Mniej niż zero', y: 1983, d: 123456 };
    const enc = encodePayload(p);
    expect(enc).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodePayload(enc)).toEqual({ ...p, w: undefined, v: undefined });
  });
  it('parses full card URLs', () => {
    const enc = encodePayload({ a: 'Nirvana', t: 'Smells Like Teen Spirit', y: 1991 });
    expect(parseCardText(`https://songster.example/#/c/${enc}`)?.t).toBe('Smells Like Teen Spirit');
  });
  it('rejects garbage and bad youtube ids', () => {
    expect(decodePayload('not-a-payload')).toBeNull();
    expect(decodePayload(encodePayload({ a: 'x', t: 'y', y: null, v: 'bad' }))?.v).toBeUndefined();
  });
  it('stays short enough for a 6 cm card QR', () => {
    const enc = encodePayload({ a: 'Earth, Wind & Fire', t: "Let's Groove", y: 1981, d: 3135556, w: 'Some Very Long Film Title: Part Two' });
    expect(`https://user.github.io/songster/#/c/${enc}`.length).toBeLessThan(220);
  });
});
