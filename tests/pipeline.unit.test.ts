import { describe, expect, it } from 'vitest';
import { mixScores } from '../src/pipeline/stages/popularity';
import { fromPlan, understand } from '../src/pipeline/stages/understand';
import { inYears } from '../src/pipeline/stages/verify';
import { perEntity } from '../src/pipeline/types';
import { pickThemes } from '../src/pipeline/soundtrack';
import { heuristicPlan } from '../src/services/plan';
import { monthRange, pageviewsUrl } from '../src/search/pageviews';
import { imdbShard } from '../src/sources/imdbLocal';
import { steamShard } from '../src/sources/steamLocal';
import { normalizeSettings } from '../src/db/schema';

describe('deterministic planner', () => {
  it('defaults to one song per work / artist and detects Polish prompts', () => {
    const rpg = understand('RPG games').intent;
    expect(rpg).toMatchObject({ mode: 'works', workType: 'video game', genre: 'role-playing', perWork: 1, lang: 'en', decidedBy: 'rules' });

    const pl = understand('Polskie przeboje lat 90').intent;
    expect(pl).toMatchObject({ mode: 'songs', country: 'Poland', yearFrom: 1990, yearTo: 1999, perArtist: 1, lang: 'pl', decidedBy: 'rules' });
  });

  it('leaves the share open for a franchise series and computes perEntity dynamically', () => {
    const i = understand('Gothic video games series').intent;
    expect(i.franchise).toBe('gothic');
    expect(i.perWork).toBeUndefined();
    expect(perEntity(i, 100, 4)).toBe(15);
    expect(perEntity(i, 100, 30)).toBe(4);
  });

  it('fixes reversed and open year ranges', () => {
    expect(fromPlan({ kind: 'songs', yearFrom: 1999, yearTo: 1990, queries: ['q'] }, 'en')).toMatchObject({ yearFrom: 1990, yearTo: 1999 });
    expect(fromPlan({ kind: 'songs', yearFrom: 2010, queries: ['q'] }, 'en').yearTo).toBe(new Date().getFullYear());
  });

  it('year range check', () => {
    expect(inYears(1985, { yearFrom: 1980, yearTo: 1989 })).toBe(true);
    expect(inYears(1978, { yearFrom: 1980, yearTo: 1989 })).toBe(false);
    expect(inYears(null, { yearFrom: 1980, yearTo: 1989 })).toBe(false);
    expect(inYears(null, {})).toBe(true);
  });

  it('normalizes legacy stored settings cleanly', () => {
    const s = normalizeSettings({ clipLength: 15, wikiLang: 'pl', paper: 'letter' });
    expect(s).toMatchObject({ id: 'app', clipLength: 15, wikiLang: 'pl', paper: 'letter', randomStart: true });
    expect(normalizeSettings(undefined).paper).toBe('a4');
  });
});

describe('popularity mix', () => {
  type X = { a?: number; b?: number };
  const sig = [
    { key: 'a', weight: 1, get: (x: X) => x.a },
    { key: 'b', weight: 1, get: (x: X) => x.b },
  ];
  it('ranks by percentiles, so scales do not matter', () => {
    const s = mixScores<X>([{ a: 1, b: 1e6 }, { a: 2, b: 2e6 }, { a: 3, b: 3e6 }], sig);
    expect(s[2]).toBeGreaterThan(s[1]);
    expect(s[1]).toBeGreaterThan(s[0]);
  });
  it('a missing signal does not zero the score', () => {
    const s = mixScores<X>([{ a: 10, b: undefined }, { a: 1, b: 1 }, { a: 2, b: 5 }], sig);
    expect(s[0]).toBeGreaterThan(0);
  });
  it('broad evidence beats one lucky signal', () => {
    const s = mixScores<X>([{ a: 3 }, { a: 3, b: 3 }, { a: 1, b: 1 }], sig);
    expect(s[1]).toBeGreaterThan(s[0]);
  });
  it('nothing known → 0', () => {
    expect(mixScores<X>([{}, { a: 1 }], sig)[0]).toBe(0);
  });
});

describe('helpers', () => {
  it('puts themes first only for small shares', () => {
    const t = ['Combat', 'Main Theme', 'Town'];
    expect(pickThemes(t, (x) => x, 1)).toEqual(['Main Theme', 'Combat', 'Town']);
    expect(pickThemes(t, (x) => x, 5)).toEqual(t);
  });
  it('pageviews ask for the last full months', () => {
    expect(monthRange(12, new Date(Date.UTC(2026, 10, 25)))).toEqual({ start: '2025110100', end: '2026103100' });
    expect(pageviewsUrl('Mass Effect 2', 'en', 12, new Date(Date.UTC(2026, 10, 25)))).toContain('/en.wikipedia/all-access/user/Mass_Effect_2/monthly/');
  });
  it('index shards match the build scripts', () => {
    expect(imdbShard('tt0111161')).toBe('61');
    expect(imdbShard('tt0000005')).toBe('05');
    expect(steamShard(292030)).toBe('30');
    expect(steamShard(7)).toBe('07');
  });
  it('heuristicPlan parses anime as tv series works', () => {
    expect(heuristicPlan('Anime')).toMatchObject({ kind: 'works', workType: 'tv series', genre: 'anime' });
  });
});
