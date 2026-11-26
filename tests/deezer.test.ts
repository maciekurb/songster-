import { beforeEach, describe, expect, it, vi } from 'vitest';

const jsonpCalls: string[] = [];
const pagesByIndex: Record<number, { data: unknown[]; total?: number; next?: string }> = {};

vi.mock('../src/lib/net', async (orig) => {
  const real = await orig<typeof import('../src/lib/net')>();
  return {
    ...real,
    rateLimiter: () => <T>(fn: () => Promise<T>) => fn(),
    jsonp: async (url: string) => {
      jsonpCalls.push(url);
      const u = new URL(url);
      const idx = Number(u.searchParams.get('index') ?? '0');
      const limit = Number(u.searchParams.get('limit') ?? '200');
      const page = pagesByIndex[idx];
      if (!page) return { data: [], total: 0 };
      return { ...page, data: page.data.slice(0, limit) };
    },
  };
});

const { playlistTracks } = await import('../src/sources/deezer');

const mkTrack = (id: number) => ({
  id,
  title: `Track ${id}`,
  preview: `https://cdn/${id}`,
  artist: { id: id * 10, name: `Artist ${id}` },
});

beforeEach(() => {
  jsonpCalls.length = 0;
  for (const k of Object.keys(pagesByIndex)) delete pagesByIndex[Number(k)];
});

describe('Deezer playlistTracks pagination', () => {
  it('paginates across multiple pages to fetch all tracks (>250) when max is Infinity', async () => {
    pagesByIndex[0] = {
      data: Array.from({ length: 200 }, (_, i) => mkTrack(i + 1)),
      total: 450,
      next: 'https://api.deezer.com/playlist/99/tracks?index=200',
    };
    pagesByIndex[200] = {
      data: Array.from({ length: 200 }, (_, i) => mkTrack(201 + i)),
      total: 450,
      next: 'https://api.deezer.com/playlist/99/tracks?index=400',
    };
    pagesByIndex[400] = {
      data: Array.from({ length: 50 }, (_, i) => mkTrack(401 + i)),
      total: 450,
    };

    const progress: [number, number | undefined][] = [];
    const tracks = await playlistTracks(99, Infinity, {
      onPage: (loaded, total) => progress.push([loaded, total]),
    });

    expect(tracks).toHaveLength(450);
    expect(tracks[0].id).toBe(1);
    expect(tracks[449].id).toBe(450);
    expect(jsonpCalls).toHaveLength(3);
    expect(progress).toEqual([
      [200, 450],
      [400, 450],
      [450, 450],
    ]);
  });

  it('respects an explicit finite max limit and stops early', async () => {
    pagesByIndex[0] = {
      data: Array.from({ length: 200 }, (_, i) => mkTrack(i + 1)),
      total: 450,
      next: 'https://api.deezer.com/playlist/99/tracks?index=200',
    };
    pagesByIndex[200] = {
      data: Array.from({ length: 200 }, (_, i) => mkTrack(201 + i)),
      total: 450,
      next: 'https://api.deezer.com/playlist/99/tracks?index=400',
    };

    const tracks = await playlistTracks(99, 260);
    expect(tracks).toHaveLength(260);
    expect(jsonpCalls).toHaveLength(2);
  });
});
