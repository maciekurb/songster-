import type { Settings } from '../db/schema';
import type { WorkType } from '../search/wikidata';
import type { DzTrack } from '../sources/deezer';
import type { Tracer } from '../services/trace';

export type Lang = 'en' | 'pl';

/**
 * What the category is, parsed deterministically from the prompt or built-in plan.
 * - songs: songs in general (genre / country / years), one entity per artist
 * - artist: songs of one artist or band
 * - works: soundtracks of many films / games / series
 * - single_work: soundtrack of one film / game / series only
 */
export type Mode = 'songs' | 'artist' | 'works' | 'single_work';

export interface Intent {
  lang: Lang;
  mode: Mode;
  workType?: WorkType;
  /** The one work (single_work) or artist (artist mode). */
  name?: string;
  franchise?: string;
  developer?: string;
  genre?: string;
  country?: string;
  yearFrom?: number;
  yearTo?: number;
  pcOnly?: boolean;
  /** Songs per work. Undefined = as many as fit (single work). */
  perWork?: number;
  /** Songs per artist in songs mode. */
  perArtist?: number;
  /** Wikipedia searches, in `lang`. */
  queries: string[];
  decidedBy: 'rules' | 'builtin';
}

/** A song option, before it is proven playable. */
export interface Candidate {
  artist: string;
  altArtists?: string[];
  title: string;
  /** Year from a strong source (Wikidata single / the work's year). */
  strongYear?: number | null;
  strongSource?: 'wikidata' | 'work';
  chartYear?: number;
  work?: string;
  dz?: DzTrack;
  source: string;
  /** How many independent sources named this song. */
  hits: number;
}

/** A work or an artist: the unit that is scored, judged and capped. */
export interface Entity {
  kind: 'work' | 'artist';
  key: string;
  title: string;
  qid?: string;
  year: number | null;
  composers: string[];
  developers?: string[];
  sitelinks: number;
  /** Wikipedia article title per language ("en", "pl"). */
  wiki?: Record<string, string>;
  imdb?: string;
  steam?: number;
  mbid?: string;
  dzArtistId?: number;
  fans?: number;
  /** Songs already known for this entity (artists: from charts / Wikidata / tables). */
  songs: Candidate[];
  origin: string;
  score?: number;
  signals?: Record<string, number | null | undefined>;
}

export interface Accepted {
  c: Candidate;
  entity: string;
  dz?: DzTrack;
  itPreview?: string;
  itYear?: number | null;
  cover?: string;
  ytId?: string;
}

export interface Ctx {
  prompt: string;
  target: number;
  intent: Intent;
  settings: Settings;
  tracer: Tracer;
  signal?: AbortSignal;
  log: (m: string) => void;
  progress: (p: { phase: string; done?: number; total?: number; message?: string }) => void;
  /** Songs kept per work / artist; set once the entities are known (see perEntity). */
  perEntity: number;
  /** Network budgets shared by the stages. */
  quota: { itunes: number; youtube: number };
}

export const WORK_MODES: Mode[] = ['works', 'single_work'];
export const isWorks = (i: Intent) => i.mode === 'works' || i.mode === 'single_work';

/**
 * Songs a mode keeps per entity. A series / studio without a stated number shares the target over
 * its works (2–15 each); before the works are known that counts as 1.
 */
export function perEntity(i: Intent, target: number, entities?: number): number {
  if (i.mode === 'single_work' || i.mode === 'artist') return target;
  if (i.mode === 'works') return i.perWork ?? (entities ? Math.max(2, Math.min(15, Math.ceil((target * 1.2) / entities))) : 1);
  return i.perArtist ?? 1;
}
