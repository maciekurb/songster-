import { verifyWorks, workExtras, type Work, type WorkType } from '../../search/wikidata';
import type { Ctx, Entity, Intent } from '../types';

const MAX_VERIFY = 80;

/** Inside the intent's release years. With a range set, an unknown year fails (the user asked for a range). */
export function inYears(year: number | null | undefined, i: Pick<Intent, 'yearFrom' | 'yearTo'>): boolean {
  if (!i.yearFrom && !i.yearTo) return true;
  if (!year) return false;
  return year >= (i.yearFrom ?? 0) && year <= (i.yearTo ?? 9999);
}

/**
 * Step 3: every work must exist on Wikidata as that kind of work and be released inside the years.
 * Then fetch the join keys the popularity step needs (IMDb / Steam ids, article titles).
 */
export async function verify(ctx: Ctx, entities: Entity[]): Promise<Entity[]> {
  const { intent, tracer, log } = ctx;
  let kept = entities;
  if (intent.mode === 'works' || intent.mode === 'single_work') {
    const type = intent.workType as WorkType;
    const unverified = entities.filter((e) => !e.qid).slice(0, MAX_VERIFY);
    const found = unverified.length ? await verifyWorks(unverified.map((e) => e.title), type, 'en').catch(() => new Map<string, Work | null>()) : new Map<string, Work | null>();
    const seen = new Set<string>();
    const dropped: string[] = [];
    kept = [];
    for (const e of entities) {
      let real = e;
      if (!e.qid) {
        const w = found.get(e.title);
        // The one work the user named is kept even if Wikidata doesn't know it.
        if (!w && intent.mode !== 'single_work') {
          dropped.push(`${e.title}: ${found.has(e.title) ? 'not on Wikidata as a ' + type : 'not checked (over the limit)'}`);
          continue;
        }
        if (w) real = { ...e, qid: w.qid, title: w.title, year: w.year, composers: w.composers.length ? w.composers : e.composers, developers: w.developers, sitelinks: w.popularity };
      }
      if (real.qid && seen.has(real.qid)) continue;
      if (real.qid) seen.add(real.qid);
      if (!inYears(real.year, intent) && intent.mode !== 'single_work') {
        dropped.push(`${real.title}: ${real.year ? `released ${real.year}, outside ${intent.yearFrom}–${intent.yearTo}` : 'release year unknown'}`);
        continue;
      }
      kept.push(real);
    }
    tracer.decision('works verified', { source: 'wikidata', output: { kept: kept.length, dropped } });
    if (dropped.length) log(`Dropped ${dropped.length} works (not verified or outside the years)`);
  }
  // Join keys for popularity: Wikipedia titles (pageviews), IMDb and Steam ids.
  const ids = kept.map((e) => e.qid).filter((q): q is string => !!q).slice(0, 300);
  if (ids.length) {
    const extras = await workExtras(ids, ['en', intent.lang]).catch(() => new Map());
    for (const e of kept) {
      const x = e.qid ? extras.get(e.qid) : undefined;
      if (!x) continue;
      e.wiki = x.wiki;
      e.imdb = x.imdb;
      e.steam = x.steam;
    }
  }
  return kept;
}
