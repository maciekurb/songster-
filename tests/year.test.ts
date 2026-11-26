import { describe, expect, it } from 'vitest';
import { resolveYear, yearOf } from '../src/lib/year';

describe('resolveYear', () => {
  it('prefers strong sources over store dates (remasters)', () => {
    expect(resolveYear({ musicbrainz: 1985, deezer: 2017, itunes: 2015 })).toEqual({ year: 1985, source: 'musicbrainz', uncertain: false });
  });
  it('takes the earliest strong year', () => {
    expect(resolveYear({ wikidata: 1984, musicbrainz: 1985 }).year).toBe(1984);
  });
  it('prefers recording release year over work year, even when later, and uses work year as confident fallback', () => {
    expect(resolveYear({ work: 2014, musicbrainz: 2013, deezer: 2014 })).toEqual({ year: 2013, source: 'musicbrainz', uncertain: false });
    expect(resolveYear({ work: 2011, musicbrainz: 2013, deezer: 2013 })).toEqual({ year: 2013, source: 'musicbrainz', uncertain: false });
    expect(resolveYear({ work: 2015, deezer: 2022 })).toEqual({ year: 2015, source: 'work', uncertain: false });
  });
  it('flags disagreement when only one strong source', () => {
    expect(resolveYear({ musicbrainz: 1999, deezer: 1990 }).uncertain).toBe(true);
  });
  it('falls back to weak sources and marks uncertain', () => {
    expect(resolveYear({ deezer: 2003, itunes: 2001 })).toEqual({ year: 2001, source: 'itunes', uncertain: true });
    expect(resolveYear({})).toEqual({ year: null, source: null, uncertain: true });
  });
  it('ignores invalid years', () => {
    expect(resolveYear({ musicbrainz: 1066, deezer: 1990 }).year).toBe(1990);
  });
  it('parses dates', () => {
    expect(yearOf('+1985-01-01T00:00:00Z')).toBe(1985);
    expect(yearOf('1991-09-10')).toBe(1991);
    expect(yearOf(undefined)).toBeNull();
  });
});

import { robustEarliest } from '../src/sources/musicbrainz';
describe('robustEarliest', () => {
  it('ignores a single mis-dated recording', () => {
    expect(robustEarliest([1982, 1982, 1978, 1982, 1987, 2003])).toBe(1982);
  });
  it('accepts a lone or paired result', () => {
    expect(robustEarliest([1975])).toBe(1975);
    expect(robustEarliest([1984, 1991])).toBe(1984);
    expect(robustEarliest([])).toBeNull();
  });
});

describe('chart year', () => {
  it('is used but flagged uncertain when alone', () => {
    expect(resolveYear({ chart: 1984, deezer: 2003 })).toMatchObject({ year: 1984, source: 'chart', uncertain: true });
  });
  it('is confirmed by MusicBrainz', () => {
    expect(resolveYear({ chart: 1983, musicbrainz: 1983 })).toMatchObject({ year: 1983, uncertain: false });
    expect(resolveYear({ chart: 1985, musicbrainz: 1984 })).toMatchObject({ year: 1984, source: 'musicbrainz', uncertain: false });
  });
});

import { queryTitle } from '../src/sources/musicbrainz';
describe('queryTitle', () => {
  it('drops parenthetical and remaster suffixes', () => {
    expect(queryTitle("Power Sector (A Locksmith's Folly)")).toBe('Power Sector');
    expect(queryTitle('Bohemian Rhapsody - Remastered 2011')).toBe('Bohemian Rhapsody');
    expect(queryTitle('(Just Like) Starting Over')).toBe('Starting Over');
    expect(queryTitle('(I Can’t Get No)')).toBe('(I Can’t Get No)');
  });
});
