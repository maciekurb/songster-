import type { Track } from '../db/schema';

/** Compact track data embedded in a card's QR URL, so printed cards work on any phone. */
export interface CardPayload {
  a: string; // artist
  t: string; // title
  y: number | null; // year
  d?: number; // deezer id
  w?: string; // work
  v?: string; // youtube id
}

export function toPayload(t: Track): CardPayload {
  const p: CardPayload = { a: t.artist, t: t.title, y: t.year };
  if (t.deezerId) p.d = t.deezerId;
  if (t.work) p.w = t.work;
  if (t.youtubeId) p.v = t.youtubeId;
  return p;
}

function b64urlEncode(bytes: Uint8Array): string {
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(s: string): Uint8Array {
  const pad = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export function encodePayload(p: CardPayload): string {
  return b64urlEncode(new TextEncoder().encode(JSON.stringify(p)));
}

export function decodePayload(s: string): CardPayload | null {
  try {
    const p = JSON.parse(new TextDecoder().decode(b64urlDecode(s)));
    if (typeof p?.a !== 'string' || typeof p?.t !== 'string') return null;
    return {
      a: p.a,
      t: p.t,
      y: typeof p.y === 'number' ? p.y : null,
      d: typeof p.d === 'number' ? p.d : undefined,
      w: typeof p.w === 'string' ? p.w : undefined,
      v: typeof p.v === 'string' && /^[\w-]{11}$/.test(p.v) ? p.v : undefined,
    };
  } catch {
    return null;
  }
}

export function appBaseUrl(): string {
  const { origin, pathname } = window.location;
  return origin + pathname.replace(/index\.html$/, '');
}

export function cardUrl(t: Track, base = appBaseUrl()): string {
  return `${base}#/c/${encodePayload(toPayload(t))}`;
}

/** Accepts a full card URL or a bare payload; returns the payload. */
export function parseCardText(text: string): CardPayload | null {
  const m = /#\/c\/([A-Za-z0-9_-]+)/.exec(text);
  return decodePayload(m ? m[1] : text.trim());
}
