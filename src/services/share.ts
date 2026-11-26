import { db, type Category, type Track } from '../db/schema';
import { trackId } from '../lib/normalize';

interface ExportFile {
  songster: 1;
  name: string;
  query?: string;
  tracks: Omit<Track, 'id' | 'previewUrl'>[];
}

export async function exportCategoryJson(cat: Category): Promise<Blob> {
  const tracks = (await db.tracks.bulkGet(cat.trackIds)).filter((t): t is Track => !!t);
  const file: ExportFile = {
    songster: 1,
    name: cat.name,
    query: cat.query,
    // Deezer preview URLs expire; they are refreshed from deezerId when playing.
    tracks: tracks.map(({ id: _id, previewUrl: _p, ...rest }) => (rest.previewSource === 'itunes' ? { ...rest, previewUrl: _p } : rest)),
  };
  return new Blob([JSON.stringify(file, null, 1)], { type: 'application/json' });
}

export async function importCategoryJson(text: string): Promise<Category> {
  const data = JSON.parse(text) as Partial<ExportFile>;
  if (data.songster !== 1 || !Array.isArray(data.tracks) || typeof data.name !== 'string') throw new Error('Not a Songster category file');
  const tracks: Track[] = data.tracks
    .filter((t) => typeof t?.artist === 'string' && typeof t?.title === 'string')
    .map((t) => ({
      ...t,
      id: trackId(t.artist, t.title),
      year: typeof t.year === 'number' ? t.year : null,
      yearSource: t.yearSource ?? null,
    }));
  await db.tracks.bulkPut(tracks);
  const cat: Category = {
    id: crypto.randomUUID(),
    name: data.name.slice(0, 80),
    query: data.query,
    builtIn: false,
    trackIds: tracks.map((t) => t.id),
    createdAt: Date.now(),
  };
  await db.categories.put(cat);
  return cat;
}
