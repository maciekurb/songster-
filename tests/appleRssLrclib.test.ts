import { describe, expect, it } from 'vitest';
import { appleRssUrl, parseAppleRss, storefrontCode } from '../src/sources/appleRss';
import { pickLyricHint } from '../src/sources/lrclib';

describe('Apple Marketing Tools RSS', () => {
  it('maps country/language to storefront codes and parses chart items', () => {
    expect(storefrontCode('Poland', 'pl')).toBe('pl');
    expect(storefrontCode(undefined, 'pl')).toBe('pl');
    expect(storefrontCode(undefined, 'en')).toBe('us');
    expect(appleRssUrl('pl', 50)).toBe('https://rss.marketingtools.apple.com/api/v2/pl/music/most-played/50/songs.json');

    const parsed = parseAppleRss({
      feed: {
        results: [
          { artistName: 'Sanah', name: 'Szampan', releaseDate: '2020-01-03', url: 'https://music.apple.com/x' },
          { artistName: '', name: 'Broken' },
        ],
      },
    });
    expect(parsed).toEqual([{ artist: 'Sanah', title: 'Szampan', year: 2020, url: 'https://music.apple.com/x' }]);
  });
});

describe('LRCLIB lyric hints', () => {
  it('strips LRC timestamps and avoids lines that spoil the song title or artist', () => {
    const lines = pickLyricHint(
      {
        syncedLyrics: [
          '[00:10.00] [Intro]',
          '[00:15.00] Take On Me is the best song by a-ha',
          '[00:22.00] Talking away, I do not know what I am to say',
          '[00:28.00] I will say it anyway, today is another day to find you',
          '[00:34.00] Shying away, I will be coming for your love okay',
        ].join('\n'),
      },
      'a-ha',
      'Take On Me',
      2,
    );
    expect(lines).toHaveLength(2);
    expect(lines.join(' ').toLowerCase()).not.toContain('take on me');
    expect(lines[0]).toContain('Talking away');
  });

  it('returns empty array when no lyrics exist', () => {
    expect(pickLyricHint(null, 'Artist', 'Title')).toEqual([]);
  });
});
