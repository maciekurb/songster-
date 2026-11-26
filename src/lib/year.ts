import type { YearSource } from '../db/schema';

export interface YearCandidates {
  wikidata?: number | null;
  musicbrainz?: number | null;
  work?: number | null;
  /** Year-end chart year (never earlier than the release). */
  chart?: number | null;
  itunes?: number | null;
  deezer?: number | null;
}

const MIN_YEAR = 1900;

function valid(y: number | null | undefined): y is number {
  return typeof y === 'number' && Number.isFinite(y) && y >= MIN_YEAR && y <= new Date().getFullYear() + 1;
}

/**
 * Pick the original release year.
 * Strong recording sources (Wikidata song date, MusicBrainz first release, chart) always win when found.
 * A game/movie/TV work's release year is used as a confident fallback when no recording year exists.
 * Store dates (iTunes, Deezer) are the last fallback and marked uncertain.
 */
export function resolveYear(c: YearCandidates): { year: number | null; source: YearSource | null; uncertain: boolean } {
  const strong: [YearSource, number][] = [];
  if (valid(c.wikidata)) strong.push(['wikidata', c.wikidata]);
  if (valid(c.musicbrainz)) strong.push(['musicbrainz', c.musicbrainz]);
  if (valid(c.chart)) strong.push(['chart', c.chart]);
  const weak: [YearSource, number][] = [];
  if (valid(c.itunes)) weak.push(['itunes', c.itunes]);
  if (valid(c.deezer)) weak.push(['deezer', c.deezer]);

  if (strong.length) {
    const pick = strong.reduce((a, b) => (b[1] < a[1] ? b : a));
    const others = [...strong, ...weak].map(([, y]) => y);
    const minOther = Math.min(...others);
    // A chart year alone can lag the release by a year.
    const chartOnly = pick[0] === 'chart' && !strong.some(([src, y]) => src !== 'chart' && Math.abs(y - pick[1]) <= 1);
    const uncertain = chartOnly || (strong.length === 1 && weak.length > 0 && Math.abs(pick[1] - minOther) > 2);
    return { year: pick[1], source: pick[0], uncertain };
  }
  if (valid(c.work)) {
    return { year: c.work, source: 'work', uncertain: false };
  }
  if (weak.length) {
    const pick = weak.reduce((a, b) => (b[1] < a[1] ? b : a));
    return { year: pick[1], source: pick[0], uncertain: true };
  }
  return { year: null, source: null, uncertain: true };
}

export function yearOf(date: string | undefined | null): number | null {
  if (!date) return null;
  const m = /^[+-]?(\d{4})/.exec(date);
  return m ? Number(m[1]) : null;
}

export function decadeColor(year: number | null): string {
  if (!year) return '#64748b';
  const d = Math.floor(year / 10) * 10;
  const map: Record<number, string> = {
    1950: '#f97316',
    1960: '#eab308',
    1970: '#84cc16',
    1980: '#ec4899',
    1990: '#8b5cf6',
    2000: '#3b82f6',
    2010: '#06b6d4',
    2020: '#10b981',
  };
  return map[d] ?? (d < 1950 ? '#b45309' : '#14b8a6');
}
