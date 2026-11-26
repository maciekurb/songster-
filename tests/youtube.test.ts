import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseYouTubeId, searchYouTube } from '../src/sources/youtube';

afterEach(() => vi.unstubAllGlobals());

const results = (items: { id: string; title: string }[]) =>
  vi.fn(async () => new Response(JSON.stringify({ items: items.map((i) => ({ id: { videoId: i.id }, snippet: { title: i.title } })) })));

describe('YouTube', () => {
  it('parses links in all common forms', () => {
    expect(parseYouTubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10')).toBe('dQw4w9WgXcQ');
    expect(parseYouTubeId('https://youtu.be/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(parseYouTubeId('https://music.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(parseYouTubeId('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(parseYouTubeId('dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(parseYouTubeId('not a link')).toBeNull();
  });
  it('picks the matching original, skipping covers and lofi versions', async () => {
    const f = results([
      { id: 'aaaaaaaaaaa', title: 'Gothic Main Theme - Piano Cover' },
      { id: 'bbbbbbbbbbb', title: 'Gothic Main Theme (lofi remix)' },
      { id: 'ccccccccccc', title: 'Gothic Soundtrack - Main Theme' },
    ]);
    vi.stubGlobal('fetch', f);
    expect(await searchYouTube('KEY', 'Kai Rosenkranz', 'Main Theme Gothic')).toBe('ccccccccccc');
    const url = new URL(String(f.mock.calls[0][0]));
    expect(url.searchParams.get('key')).toBe('KEY');
    expect(url.searchParams.get('videoEmbeddable')).toBe('true');
  });
  it('returns null without a key, on API errors, or when nothing matches', async () => {
    expect(await searchYouTube('', 'A', 'B')).toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":{"code":403}}', { status: 403 })));
    expect(await searchYouTube('BAD', 'Kai Rosenkranz', 'Main Theme')).toBeNull();
    vi.stubGlobal('fetch', results([{ id: 'ddddddddddd', title: 'Something else entirely' }]));
    expect(await searchYouTube('KEY', 'Kai Rosenkranz', 'Main Theme')).toBeNull();
  });
});
