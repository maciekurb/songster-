import Dexie, { type Table } from 'dexie';

export type YearSource = 'wikidata' | 'musicbrainz' | 'chart' | 'deezer' | 'itunes' | 'work' | 'manual';
export type PreviewSource = 'deezer' | 'itunes';

export interface Track {
  id: string;
  title: string;
  artist: string;
  year: number | null;
  yearSource: YearSource | null;
  /** True when sources disagree by more than 2 years or only weak sources exist. */
  yearUncertain?: boolean;
  /** Work the song comes from (film / game / series), shown on the card. */
  work?: string;
  /** Source album title (used to match soundtracks & re-verify tracks later). */
  album?: string;
  deezerId?: number;
  previewUrl?: string;
  previewSource?: PreviewSource;
  youtubeId?: string;
  coverUrl?: string;
  rank?: number;
}

export interface Category {
  id: string;
  name: string;
  query?: string;
  builtIn: boolean;
  trackIds: string[];
  createdAt: number;
  /** Stats from the last build. */
  stats?: { suggested: number; verified: number };
}

export type AppLang = 'en' | 'pl';

export function detectBrowserLang(): AppLang {
  if (typeof navigator !== 'undefined') {
    const langs = [navigator.language, ...(navigator.languages ?? [])].filter(Boolean);
    if (langs.some((l) => l.toLowerCase().startsWith('pl'))) return 'pl';
  }
  return 'en';
}

export interface Settings {
  id: 'app';
  clipLength: number;
  randomStart: boolean;
  searxngUrl: string;
  youtubeApiKey: string;
  wikiLang: string;
  paper: 'a4' | 'letter';
  cropMarks: boolean;
  lang: AppLang;
}

export const DEFAULT_SETTINGS: Settings = {
  id: 'app',
  clipLength: 20,
  randomStart: true,
  searxngUrl: '',
  youtubeApiKey: '',
  wikiLang: 'en',
  paper: 'a4',
  cropMarks: true,
  lang: 'en',
};

export interface BuildLog {
  id?: number;
  /** Empty when the build failed or was cancelled. */
  categoryId: string;
  categoryName: string;
  prompt: string;
  createdAt: number;
  durationMs: number;
  outcome: 'ok' | 'error' | 'cancelled';
  error?: string;
  options: { target: number | null; builtIn: boolean; source?: 'playlists' | 'topic' };
  stats?: { candidates: number; kept: number; songs: number };
  events: import('../services/trace').TraceEvent[];
  droppedEvents?: number;
}

export interface CacheEntry {
  key: string;
  value: unknown;
  at: number;
}

class SongsterDB extends Dexie {
  tracks!: Table<Track, string>;
  categories!: Table<Category, string>;
  settings!: Table<Settings, string>;
  cache!: Table<CacheEntry, string>;
  buildLogs!: Table<BuildLog, number>;

  constructor() {
    super('songster');
    this.version(1).stores({
      tracks: 'id, artist, year',
      categories: 'id, name, builtIn, createdAt',
      settings: 'id',
      cache: 'key, at',
    });
    this.version(2).stores({
      buildLogs: '++id, categoryId, createdAt',
    });
  }
}

export const db = new SongsterDB();

export function normalizeSettings(stored?: Partial<Settings> | null): Settings {
  return {
    id: 'app',
    clipLength: typeof stored?.clipLength === 'number' ? stored.clipLength : DEFAULT_SETTINGS.clipLength,
    randomStart: typeof stored?.randomStart === 'boolean' ? stored.randomStart : DEFAULT_SETTINGS.randomStart,
    searxngUrl: typeof stored?.searxngUrl === 'string' ? stored.searxngUrl : DEFAULT_SETTINGS.searxngUrl,
    youtubeApiKey: typeof stored?.youtubeApiKey === 'string' ? stored.youtubeApiKey : DEFAULT_SETTINGS.youtubeApiKey,
    wikiLang: typeof stored?.wikiLang === 'string' ? stored.wikiLang : DEFAULT_SETTINGS.wikiLang,
    paper: stored?.paper === 'letter' ? 'letter' : 'a4',
    cropMarks: typeof stored?.cropMarks === 'boolean' ? stored.cropMarks : DEFAULT_SETTINGS.cropMarks,
    lang: stored?.lang === 'pl' || stored?.lang === 'en' ? stored.lang : detectBrowserLang(),
  };
}

export async function getSettings(): Promise<Settings> {
  return normalizeSettings(await db.settings.get('app'));
}

export async function saveSettings(patch: Partial<Settings>) {
  const cur = await getSettings();
  await db.settings.put({ ...cur, ...patch, id: 'app' });
}

/** Simple persistent memo for network lookups. */
export async function cached<T>(key: string, maxAgeMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = await db.cache.get(key).catch(() => undefined);
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.value as T;
  const value = await fn();
  await db.cache.put({ key, value, at: Date.now() }).catch(() => {});
  return value;
}
