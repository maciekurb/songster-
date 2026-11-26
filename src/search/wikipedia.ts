import { traced } from '../services/trace';
import { cached } from '../db/schema';
import { getJson, rateLimiter } from '../lib/net';

const limit = rateLimiter(150, 3);

export interface WikiPage {
  title: string;
  text: string;
  tables: string[][][];
}

function api<T>(lang: string, params: Record<string, string>): Promise<T> {
  const qs = new URLSearchParams({ format: 'json', formatversion: '2', origin: '*', ...params });
  return limit(() => getJson<T>(`https://${lang}.wikipedia.org/w/api.php?${qs}`));
}

async function searchWikiRaw(query: string, lang = 'en', max = 8): Promise<string[]> {
  return cached(`wps:${lang}:${query.toLowerCase()}:${max}`, 7 * 864e5, async () => {
    const r = await api<{ query?: { search?: { title: string }[] } }>(lang, {
      action: 'query',
      list: 'search',
      srsearch: query,
      srlimit: String(max),
      srprop: '',
    });
    return (r.query?.search ?? []).map((s) => s.title);
  });
}

/** Fetch a page as readable text plus its tables (rows of cell text). Needs DOMParser (main thread). */
async function getPageRaw(title: string, lang = 'en'): Promise<WikiPage | null> {
  const html = await cached(`wpp:${lang}:${title}`, 7 * 864e5, async () => {
    const r = await api<{ parse?: { text?: string }; error?: unknown }>(lang, {
      action: 'parse',
      page: title,
      prop: 'text',
      redirects: '1',
      disableeditsection: '1',
      disablelimitreport: '1',
    });
    return r.parse?.text ?? null;
  }).catch(() => null);
  if (!html) return null;
  return htmlToPage(title, html);
}

export function htmlToPage(title: string, html: string): WikiPage {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('sup.reference, .mw-editsection, style, script, .navbox, .reflist, .mw-references-wrap, .hatnote').forEach((n) => n.remove());
  const tables: string[][][] = [];
  doc.querySelectorAll('table.wikitable').forEach((t) => {
    const rows: string[][] = [];
    t.querySelectorAll('tr').forEach((tr) => {
      const cells = [...tr.querySelectorAll('th, td')].map((c) => clean(c.textContent ?? ''));
      if (cells.some(Boolean)) rows.push(cells);
    });
    if (rows.length > 1) tables.push(rows);
  });
  const lines: string[] = [];
  doc.querySelectorAll('h2, h3, p, li, table.wikitable tr').forEach((el) => {
    if (el.tagName === 'TR') {
      const cells = [...el.querySelectorAll('th, td')].map((c) => clean(c.textContent ?? '')).filter(Boolean);
      if (cells.length) lines.push(cells.join(' | '));
    } else if (!el.closest('table')) {
      const t = clean(el.textContent ?? '');
      if (t) lines.push(el.tagName.startsWith('H') ? `## ${t}` : t);
    }
  });
  return { title, text: lines.join('\n'), tables };
}

function clean(s: string) {
  return s.replace(/\[\d+\]|\[[a-z]\]/g, '').replace(/\s+/g, ' ').trim();
}

/** Split text into chunks of ~size chars on line boundaries. */
export function chunkText(text: string, size = 3000): string[] {
  const out: string[] = [];
  let cur = '';
  for (const line of text.split('\n')) {
    if (cur.length + line.length > size && cur) {
      out.push(cur);
      cur = '';
    }
    cur += line.slice(0, size) + '\n';
  }
  if (cur.trim()) out.push(cur);
  return out;
}

const TITLE_COL = /^(title|song|single|track|tytuł|utwór|piosenka|titel|titre|canción)\b/i;
const ARTIST_COL = /^(artist|artist\(s\)|performer|performer\(s\)|wykonawca|band|interpret|artiste|artista)/i;
const YEAR_COL = /^(year|rok|jahr|année|año|released)\b/i;

/**
 * Pull {artist,title} rows from tables that have Title and Artist columns
 * (e.g. Billboard Year-End lists). No model needed.
 */
export function songsFromTables(tables: string[][][], defaultYear?: number): { artist: string; title: string; year?: number }[] {
  const out: { artist: string; title: string; year?: number }[] = [];
  for (const rows of tables) {
    const header = rows[0];
    const ti = header.findIndex((h) => TITLE_COL.test(h));
    const ai = header.findIndex((h) => ARTIST_COL.test(h));
    const yi = header.findIndex((h) => YEAR_COL.test(h));
    if (ti < 0 || ai < 0) continue;
    // Rowspans shift cells; only use rows with the full header width.
    for (const r of rows.slice(1)) {
      if (r.length !== header.length) continue;
      const title = r[ti].replace(/^["“”„']+|["“”„']+$/g, '').trim();
      const artist = r[ai].replace(/\s+featuring\s+.*$/i, '').trim();
      if (!title || !artist || title.length > 80 || artist.length > 80) continue;
      const y = yi >= 0 ? Number(/\d{4}/.exec(r[yi])?.[0]) : defaultYear;
      out.push({ artist, title, year: y || undefined });
    }
  }
  return out;
}

/** Billboard Year-End Hot 100 for a year (English Wikipedia), parsed from the table. */
async function billboardYearEndRaw(year: number): Promise<{ artist: string; title: string; year?: number }[]> {
  const page = await getPage(`Billboard Year-End Hot 100 singles of ${year}`, 'en');
  return page ? songsFromTables(page.tables) : [];
}

export interface WikiExtract {
  title: string;
  url: string;
  text: string;
}

/** Plain-text article (lighter than getPage; works without DOMParser). */
async function getExtractRaw(title: string, lang = 'en'): Promise<WikiExtract | null> {
  return cached(`wpx:${lang}:${title}`, 7 * 864e5, async () => {
    const r = await api<{ query?: { pages?: { title: string; extract?: string; missing?: boolean }[] } }>(lang, {
      action: 'query',
      prop: 'extracts',
      explaintext: '1',
      redirects: '1',
      titles: title,
    });
    const p = r.query?.pages?.[0];
    if (!p || p.missing || !p.extract) return null;
    return { title: p.title, url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(p.title.replace(/ /g, '_'))}`, text: p.extract };
  }).catch(() => null);
}

// ---- traced exports (build log) ----
export const searchWiki = (...args: Parameters<typeof searchWikiRaw>): ReturnType<typeof searchWikiRaw> =>
  traced('wikipedia', 'search', { query: args[0], lang: args[1], max: args[2] }, () => searchWikiRaw(...args)) as ReturnType<typeof searchWikiRaw>;

export const getPage = (...args: Parameters<typeof getPageRaw>): ReturnType<typeof getPageRaw> =>
  traced('wikipedia', 'read page (HTML + tables)', { title: args[0], lang: args[1] }, () => getPageRaw(...args), { summarize: (r) => (r ? { title: r.title, chars: r.text.length, tables: r.tables.length } : null) }) as ReturnType<typeof getPageRaw>;

export const getExtract = (...args: Parameters<typeof getExtractRaw>): ReturnType<typeof getExtractRaw> =>
  traced('wikipedia', 'read page (text)', { title: args[0], lang: args[1] }, () => getExtractRaw(...args), { summarize: (r) => (r ? { title: r.title, chars: r.text.length, start: r.text.slice(0, 240) } : null) }) as ReturnType<typeof getExtractRaw>;

export const billboardYearEnd = (...args: Parameters<typeof billboardYearEndRaw>): ReturnType<typeof billboardYearEndRaw> =>
  traced('wikipedia', 'Billboard Year-End table', { year: args[0] }, () => billboardYearEndRaw(...args), { summarize: (r) => ({ count: r.length, songs: r.slice(0, 15).map((s) => `${s.artist} – ${s.title}`) }) }) as ReturnType<typeof billboardYearEndRaw>;
