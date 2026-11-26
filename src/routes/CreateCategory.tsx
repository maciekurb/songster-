import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Bar, Page } from '../components/ui';
import { BUILTIN_CATEGORIES } from '../data/builtinCategories';
import { getSettings, type Settings } from '../db/schema';
import { Cancelled } from '../lib/net';
import { cleanTrackTitle, extractWorkFromTrack, fuzzyScore } from '../lib/normalize';
import { useWakeLock } from '../lib/useWakeLock';
import { buildCategory, importDeezerPlaylists, type BuildProgress } from '../pipeline';
import { getPlaylist, parsePlaylistId, playlistTracks, searchPlaylistsRich, type DzPlaylist, type DzTrack } from '../sources/deezer';

const PLAYLIST_CHIPS = [
  'Video game soundtracks',
  'Movie soundtracks',
  'Anime openings',
  '90s kids nostalgia',
  'Polskie klasyki',
  '2000s hits',
  '80s hits',
  'Rock classics',
];

const TOPIC_EXAMPLES = [
  'Sci-fi movies',
  'RPG PC games',
  'Anime',
  "80's songs",
  'Polskie przeboje lat 90',
  'Disney animated films',
];

const ERA_PRESETS: { label: string; from: string; to: string }[] = [
  { label: 'Any year', from: '', to: '' },
  { label: '80s', from: '1980', to: '1989' },
  { label: '90s', from: '1990', to: '1999' },
  { label: '00s', from: '2000', to: '2009' },
  { label: '10s', from: '2010', to: '2019' },
  { label: "Born '95 (01–14)", from: '2001', to: '2014' },
];

type PlaylistSort = 'fans' | 'tracks' | 'relevance';

/** Extract 4–6 recognizable works (games/movies/series) or top artists from a playlist's tracks. */
function summarizeInside(tracks?: DzTrack[]): string[] {
  if (!tracks?.length) return [];
  const works: string[] = [];
  const seenW = new Set<string>();
  const artists: string[] = [];
  const seenA = new Set<string>();
  for (const t of tracks) {
    const w = extractWorkFromTrack(t.title, t.album?.title);
    if (w) {
      const k = w.toLowerCase();
      if (!seenW.has(k)) {
        seenW.add(k);
        works.push(w);
      }
    }
    const ak = t.artist.name.toLowerCase();
    if (!seenA.has(ak)) {
      seenA.add(ak);
      artists.push(t.artist.name);
    }
  }
  return (works.length >= 2 ? works : artists).slice(0, 6);
}

/** Build a searchable text blob combining playlist title, curator, and all hydrated tracks/albums/works. */
function playlistHaystack(p: DzPlaylist): string {
  const parts = [p.title, p.user?.name ?? ''];
  if (p.sampleTracks) {
    for (const t of p.sampleTracks) {
      parts.push(t.title, t.artist.name, t.album?.title ?? '');
    }
  }
  return parts.join(' ');
}

/** Match comma-separated OR multi-word fuzzy terms against a playlist and return matched snippets. */
function matchPlaylistFilter(p: DzPlaylist, filter: string): { score: number; matchedItems: string[] } {
  const trimmed = filter.trim();
  if (!trimmed) return { score: 1, matchedItems: [] };
  const terms = trimmed.includes(',')
    ? trimmed
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [trimmed];

  const hay = playlistHaystack(p);
  let bestOrSum = 0;
  let hits = 0;
  for (const term of terms) {
    const s = fuzzyScore(term, hay);
    if (s >= 0.65) {
      hits++;
      bestOrSum += s;
    }
  }
  if (!hits) return { score: 0, matchedItems: [] };

  // Highlight specific matching games/movies/songs found inside this playlist.
  const matchedItems: string[] = [];
  const seen = new Set<string>();
  if (p.sampleTracks) {
    for (const t of p.sampleTracks) {
      const w = extractWorkFromTrack(t.title, t.album?.title);
      const label = w || `${t.artist.name} – ${cleanTrackTitle(t.title_short ?? t.title)}`;
      const blob = `${t.title} ${t.artist.name} ${t.album?.title ?? ''}`;
      if (terms.some((term) => fuzzyScore(term, blob) >= 0.7)) {
        const k = label.toLowerCase();
        if (!seen.has(k)) {
          seen.add(k);
          matchedItems.push(label);
          if (matchedItems.length >= 5) break;
        }
      }
    }
  }
  // Multi-term comma queries ("witcher, diablo, cyberpunk") reward playlists matching MORE of your wishlist.
  const score = hits + bestOrSum / terms.length;
  return { score, matchedItems };
}

export default function CreateCategory() {
  const nav = useNavigate();
  const [params] = useSearchParams();
  const builtin = BUILTIN_CATEGORIES.find((b) => b.id === params.get('builtin'));
  const initialPrompt = builtin?.prompt ?? params.get('prompt') ?? '';
  const [tab, setTab] = useState<'playlists' | 'topic'>(builtin || params.get('prompt') ? 'topic' : 'playlists');

  // Playlist search & merge state
  const [plQuery, setPlQuery] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [plSearching, setPlSearching] = useState(false);
  const [plLoadingMore, setPlLoadingMore] = useState(false);
  const [plHydrateStatus, setPlHydrateStatus] = useState<{ done: number; total: number } | null>(null);
  const [plTotal, setPlTotal] = useState(0);
  const [plNextIndex, setPlNextIndex] = useState(0);
  const [plSearchError, setPlSearchError] = useState<string | null>(null);
  const [plResults, setPlResults] = useState<DzPlaylist[]>([]);
  const [plSort, setPlSort] = useState<PlaylistSort>('fans');
  const [plFilter, setPlFilter] = useState('');
  const [peekId, setPeekId] = useState<number | null>(null);
  const [peekTracks, setPeekTracks] = useState<Record<number, DzTrack[]>>({});
  const [peekLoading, setPeekLoading] = useState<number | null>(null);
  const [selected, setSelected] = useState<DzPlaylist[]>([]);
  const [onePerArtist, setOnePerArtist] = useState(true);
  const [yearFrom, setYearFrom] = useState('');
  const [yearTo, setYearTo] = useState('');
  const searchAbort = useRef<AbortController | null>(null);

  // Shared / topic builder state
  const [prompt, setPrompt] = useState(initialPrompt);
  const [name, setName] = useState(builtin?.name ?? '');
  const [target, setTarget] = useState(100);
  const [settings, setSettings] = useState<Settings | null>(null);

  // Build run state
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<BuildProgress | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [logId, setLogId] = useState<number | null>(null);
  const abort = useRef<AbortController | null>(null);
  const logEnd = useRef<HTMLDivElement>(null);
  const autoStarted = useRef(false);

  useWakeLock(running);

  useEffect(() => {
    getSettings().then(setSettings);
  }, []);
  useEffect(() => {
    logEnd.current?.scrollIntoView({ block: 'end' });
  }, [logs]);
  useEffect(
    () => () => {
      abort.current?.abort();
      searchAbort.current?.abort();
    },
    [],
  );

  const searchForPlaylists = async (qOverride?: string) => {
    const q = (qOverride ?? plQuery).trim();
    if (!q) return;
    if (qOverride !== undefined) setPlQuery(qOverride);
    searchAbort.current?.abort();
    const ctrl = new AbortController();
    searchAbort.current = ctrl;

    setActiveQuery(q);
    setPlSearching(true);
    setPlSearchError(null);
    setPlHydrateStatus(null);
    setPeekId(null);

    try {
      const directId = parsePlaylistId(q);
      if (directId) {
        const pl = (await getPlaylist(directId)) ?? { id: directId, title: `Deezer playlist #${directId}`, nb_tracks: 0 };
        setSelected((cur) => (cur.some((x) => x.id === pl.id) ? cur : [...cur, pl]));
        setPlResults([pl]);
        setPlTotal(1);
        setPlNextIndex(1);
        setPlQuery('');
      } else {
        const { items, total } = await searchPlaylistsRich(q, {
          pages: 2,
          enrichLimit: 40,
          signal: ctrl.signal,
          onUpdate: (updated, meta) => {
            if (ctrl.signal.aborted) return;
            setPlResults(updated);
            setPlTotal(meta.total);
            setPlNextIndex(100);
            setPlSearching(false);
            setPlHydrateStatus(meta.hydratedCount < meta.enrichTotal ? { done: meta.hydratedCount, total: meta.enrichTotal } : null);
          },
        });
        if (!ctrl.signal.aborted && !items.length) {
          setPlSearchError(`No playlists found for “${q}”. Try simpler English or Polish keywords.`);
        }
        if (!ctrl.signal.aborted) setPlTotal(total);
      }
    } catch (e) {
      if (!ctrl.signal.aborted) setPlSearchError(e instanceof Error ? e.message : String(e));
    } finally {
      if (!ctrl.signal.aborted) {
        setPlSearching(false);
        setPlHydrateStatus(null);
      }
    }
  };

  const loadMorePlaylists = async () => {
    if (!activeQuery || plLoadingMore) return;
    setPlLoadingMore(true);
    const ctrl = new AbortController();
    searchAbort.current = ctrl;
    try {
      const { items } = await searchPlaylistsRich(activeQuery, {
        startIndex: plNextIndex,
        pages: 1,
        enrichLimit: 24,
        signal: ctrl.signal,
        onUpdate: (more, meta) => {
          if (ctrl.signal.aborted) return;
          setPlResults((cur) => {
            const byId = new Map(cur.map((x) => [x.id, x]));
            more.forEach((m) => byId.set(m.id, { ...(byId.get(m.id) ?? m), ...m }));
            return [...byId.values()];
          });
          setPlHydrateStatus(meta.hydratedCount < meta.enrichTotal ? { done: meta.hydratedCount, total: meta.enrichTotal } : null);
        },
      });
      if (!ctrl.signal.aborted && items.length) setPlNextIndex((i) => i + 50);
    } finally {
      if (!ctrl.signal.aborted) {
        setPlLoadingMore(false);
        setPlHydrateStatus(null);
      }
    }
  };

  const togglePeek = async (pl: DzPlaylist) => {
    if (peekId === pl.id) {
      setPeekId(null);
      return;
    }
    setPeekId(pl.id);
    if (peekTracks[pl.id]?.length || pl.sampleTracks?.length) return;
    setPeekLoading(pl.id);
    try {
      const detail = await getPlaylist(pl.id);
      if (detail) {
        setPlResults((cur) => cur.map((x) => (x.id === pl.id ? { ...x, ...detail } : x)));
        if (detail.sampleTracks?.length) {
          setPeekTracks((cur) => ({ ...cur, [pl.id]: detail.sampleTracks! }));
          return;
        }
      }
      const list = await playlistTracks(pl.id, 100);
      setPeekTracks((cur) => ({ ...cur, [pl.id]: list }));
    } finally {
      setPeekLoading((cur) => (cur === pl.id ? null : cur));
    }
  };

  const loadAllPeekTracks = async (plId: number) => {
    setPeekLoading(plId);
    try {
      const list = await playlistTracks(plId, 200);
      setPeekTracks((cur) => ({ ...cur, [plId]: list }));
    } finally {
      setPeekLoading((cur) => (cur === plId ? null : cur));
    }
  };

  const togglePlaylist = (pl: DzPlaylist) => {
    setSelected((cur) => (cur.some((x) => x.id === pl.id) ? cur.filter((x) => x.id !== pl.id) : [...cur, pl]));
  };

  // Apply client-side fuzzy filter (matches playlist titles + songs/games/movies inside) and sort by likes/popularity.
  const displayedPlaylists = useMemo(() => {
    const enriched = plResults
      .map((p, idx) => {
        const m = matchPlaylistFilter(p, plFilter);
        const titleRel = activeQuery ? fuzzyScore(activeQuery, p.title) : 1;
        return { p, idx, filterScore: m.score, matchedItems: m.matchedItems, titleRel };
      })
      .filter((x) => !plFilter.trim() || x.filterScore > 0);

    enriched.sort((a, b) => {
      if (plFilter.trim() && b.filterScore !== a.filterScore) return b.filterScore - a.filterScore;
      if (plSort === 'fans') {
        const fanDiff = (b.p.fans ?? -1) - (a.p.fans ?? -1);
        if (fanDiff !== 0) return fanDiff;
        const editorDiff = Number(/deezer/i.test(b.p.user?.name ?? '')) - Number(/deezer/i.test(a.p.user?.name ?? ''));
        if (editorDiff !== 0) return editorDiff;
        return b.p.nb_tracks - a.p.nb_tracks;
      }
      if (plSort === 'tracks') return b.p.nb_tracks - a.p.nb_tracks || (b.p.fans ?? 0) - (a.p.fans ?? 0);
      return b.titleRel - a.titleRel || (b.p.fans ?? 0) - (a.p.fans ?? 0) || a.idx - b.idx;
    });
    return enriched;
  }, [plResults, plFilter, plSort, activeQuery]);

  const suggestedName =
    name.trim() ||
    (selected.length === 1
      ? selected[0].title
      : selected.length > 1
        ? selected
            .slice(0, 2)
            .map((p) => p.title)
            .join(' + ') + (selected.length > 2 ? ` (+${selected.length - 2})` : '')
        : '');

  const runPlaylists = async () => {
    if (!selected.length) return;
    searchAbort.current?.abort();
    setRunning(true);
    setError(null);
    setLogId(null);
    setLogs([]);
    const ctrl = new AbortController();
    abort.current = ctrl;
    const log = (m: string) => setLogs((l) => [...l, m]);
    try {
      const yf = Number(yearFrom) || undefined;
      const yt = Number(yearTo) || undefined;
      const { category } = await importDeezerPlaylists(
        selected.map((p) => ({ id: p.id, title: p.title })),
        suggestedName || 'Merged playlists',
        {
          target,
          yearFrom: yf,
          yearTo: yt,
          onePerArtist,
          signal: ctrl.signal,
          onLog: log,
          onProgress: setProgress,
        },
      );
      nav(`/categories/${category.id}`, { replace: true });
    } catch (e) {
      setError(e instanceof Cancelled ? 'Cancelled' : e instanceof Error ? e.message : String(e));
      setLogId((e as { logId?: number | null })?.logId ?? null);
    } finally {
      setRunning(false);
    }
  };

  const runTopic = async () => {
    const p = prompt.trim();
    if (!p) return;
    setRunning(true);
    setError(null);
    setLogId(null);
    setLogs([]);
    const ctrl = new AbortController();
    abort.current = ctrl;
    const log = (m: string) => setLogs((l) => [...l, m]);
    try {
      const directId = parsePlaylistId(p);
      const cat = directId
        ? (
            await importDeezerPlaylists([{ id: directId }], name.trim() || `Deezer playlist ${directId}`, {
              target,
              signal: ctrl.signal,
              onLog: log,
              onProgress: setProgress,
            })
          ).category
        : (
            await buildCategory({
              name: name.trim() || p,
              prompt: p,
              target,
              plan: builtin?.plan,
              builtIn: !!builtin,
              categoryId: builtin?.id,
              signal: ctrl.signal,
              onLog: log,
              onProgress: setProgress,
            })
          ).category;
      nav(`/categories/${cat.id}`, { replace: true });
    } catch (e) {
      setError(e instanceof Cancelled ? 'Cancelled' : e instanceof Error ? e.message : String(e));
      setLogId((e as { logId?: number | null })?.logId ?? null);
    } finally {
      setRunning(false);
    }
  };

  // Built-in categories start immediately.
  useEffect(() => {
    if (builtin && settings && !autoStarted.current) {
      autoStarted.current = true;
      runTopic();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [builtin, settings]);

  const phaseLabel: Record<string, string> = {
    playlists: 'Fetching playlists from Deezer',
    plan: 'Planning search',
    search: 'Searching catalogs',
    popularity: 'Ranking by popularity',
    validate: 'Checking playable previews',
    years: 'Verifying original release years',
    save: 'Saving category',
    done: 'Done',
  };

  const showBuildView = running || !!error || logs.length > 0;
  const retry = () => (tab === 'playlists' && !builtin ? runPlaylists() : runTopic());

  return (
    <Page title={builtin ? `Building “${builtin.name}”` : 'New category'} back="/categories">
      {!showBuildView && !builtin && (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-2 text-sm">
            <button
              type="button"
              onClick={() => setTab('playlists')}
              className={`rounded-xl border p-3 text-left ${tab === 'playlists' ? 'border-neon-pink bg-neon-pink/15' : 'border-line bg-panel'}`}
            >
              <span className="block font-semibold">🎵 Playlists</span>
              <span className="block text-xs text-zinc-400">Search, peek &amp; merge popular Deezer playlists</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('topic')}
              className={`rounded-xl border p-3 text-left ${tab === 'topic' ? 'border-neon-purple bg-neon-purple/15' : 'border-line bg-panel'}`}
            >
              <span className="block font-semibold">🔎 Topic search</span>
              <span className="block text-xs text-zinc-400">Build from Wikidata, Wikipedia &amp; charts</span>
            </button>
          </div>

          {tab === 'playlists' ? (
            <>
              <div className="flex flex-col gap-2">
                <label className="text-sm text-zinc-400">Search playlists or paste a Deezer link</label>
                <div className="flex gap-2">
                  <input
                    className="input flex-1"
                    autoFocus
                    placeholder="e.g. Video game soundtracks, Anime openings, 90s kids…"
                    value={plQuery}
                    onChange={(e) => setPlQuery(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && searchForPlaylists()}
                  />
                  <button type="button" className="btn-primary px-4" disabled={plSearching || !plQuery.trim()} onClick={() => searchForPlaylists()}>
                    {plSearching ? '…' : 'Search'}
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {PLAYLIST_CHIPS.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      className="rounded-full border border-line bg-panel2 px-3 py-1 text-xs text-zinc-300 hover:border-neon-pink"
                      onClick={() => searchForPlaylists(chip)}
                    >
                      {chip}
                    </button>
                  ))}
                </div>
                {plSearchError && <p className="text-xs text-neon-orange">{plSearchError}</p>}
              </div>

              {selected.length > 0 && (
                <div className="card-panel flex flex-col gap-2 border-neon-pink/40 p-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold uppercase tracking-wider text-neon-pink">
                      Selected to merge ({selected.length})
                    </span>
                    <button type="button" className="text-zinc-400 hover:text-white" onClick={() => setSelected([])}>
                      Clear
                    </button>
                  </div>
                  <p className="text-xs text-zinc-400">
                    Tip: search another topic (e.g. movies, games, anime) and add more playlists to build a balanced mix.
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {selected.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => togglePlaylist(p)}
                        className="flex items-center gap-1.5 rounded-full border border-neon-pink/50 bg-neon-pink/15 px-3 py-1 text-xs text-white"
                        title="Tap to remove"
                      >
                        <span className="max-w-[14rem] truncate">{p.title}</span>
                        {p.nb_tracks > 0 && <span className="text-zinc-300">({p.nb_tracks})</span>}
                        <span className="text-neon-pink">✕</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {plResults.length > 0 && (
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold uppercase tracking-wider text-zinc-400">
                      {displayedPlaylists.length} of {plResults.length} playlists{plTotal > plResults.length ? ` (${plTotal} on Deezer)` : ''}
                    </span>
                    <select
                      className="rounded-lg border border-line bg-panel2 px-2 py-1 text-xs text-zinc-200"
                      value={plSort}
                      onChange={(e) => setPlSort(e.target.value as PlaylistSort)}
                    >
                      <option value="fans">Sort: Most liked (fans)</option>
                      <option value="tracks">Sort: Most tracks</option>
                      <option value="relevance">Sort: Best title match</option>
                    </select>
                  </div>

                  {plHydrateStatus && (
                    <div className="flex items-center gap-2 text-xs text-neon-cyan">
                      <span className="animate-pulse">●</span>
                      <span>
                        Loading likes &amp; track previews ({plHydrateStatus.done}/{plHydrateStatus.total})… sorting by popularity live
                      </span>
                    </div>
                  )}

                  <input
                    className="input text-sm"
                    placeholder="Fuzzy filter by title or inside songs/games (e.g. Witcher, Diablo, Cyberpunk, NFS)…"
                    value={plFilter}
                    onChange={(e) => setPlFilter(e.target.value)}
                  />

                  <div className="flex max-h-[46vh] flex-col gap-2 overflow-y-auto pr-0.5">
                    {displayedPlaylists.map(({ p, matchedItems }) => {
                      const picked = selected.some((x) => x.id === p.id);
                      const isPeeking = peekId === p.id;
                      const inside = summarizeInside(peekTracks[p.id] ?? p.sampleTracks);
                      const tracksToShow = peekTracks[p.id] ?? p.sampleTracks ?? [];
                      return (
                        <div
                          key={p.id}
                          className={`card-panel flex flex-col gap-2 p-2.5 transition ${picked ? 'border-neon-pink bg-neon-pink/10' : ''}`}
                        >
                          <div className="flex items-start gap-3">
                            {p.picture_small || p.picture_medium ? (
                              <img
                                src={p.picture_small || p.picture_medium}
                                alt=""
                                className="h-12 w-12 shrink-0 rounded-lg object-cover"
                                loading="lazy"
                              />
                            ) : (
                              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-panel2 text-xl">🎵</div>
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-sm font-semibold">{p.title}</div>
                              <div className="truncate text-xs text-zinc-400">
                                {p.hydrated ? (
                                  <span className={(p.fans ?? 0) > 0 ? 'font-semibold text-neon-cyan' : 'text-zinc-500'}>
                                    ♥ {(p.fans ?? 0).toLocaleString()}
                                  </span>
                                ) : (
                                  <span className="text-zinc-600">♥ …</span>
                                )}
                                {' · '}
                                {p.nb_tracks} tracks
                                {p.user?.name ? ` · ${p.user.name}` : ''}
                              </div>
                              {matchedItems.length > 0 ? (
                                <div className="mt-1 truncate text-[11px] text-emerald-400">
                                  Matches: {matchedItems.join(' · ')}
                                </div>
                              ) : inside.length > 0 ? (
                                <div className="mt-1 truncate text-[11px] text-zinc-400">
                                  Inside: {inside.join(' · ')}
                                </div>
                              ) : null}
                            </div>
                            <button
                              type="button"
                              onClick={() => togglePlaylist(p)}
                              className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold ${picked ? 'bg-neon-pink text-white' : 'border border-line text-zinc-200 hover:border-neon-pink'}`}
                            >
                              {picked ? '✓ Added' : '+ Add'}
                            </button>
                          </div>

                          <div className="flex items-center gap-3 border-t border-line/60 pt-1.5 text-xs">
                            <button
                              type="button"
                              onClick={() => togglePeek(p)}
                              className="text-neon-cyan hover:underline"
                            >
                              {isPeeking ? '▾ Hide tracks' : `▸ Peek inside (${p.nb_tracks} tracks)`}
                            </button>
                          </div>

                          {isPeeking && (
                            <div className="rounded-lg bg-black/40 p-2 text-xs">
                              {peekLoading === p.id && !tracksToShow.length ? (
                                <p className="text-zinc-400">Loading tracks…</p>
                              ) : tracksToShow.length ? (
                                <>
                                  <ul className="flex max-h-52 flex-col gap-1 overflow-y-auto">
                                    {tracksToShow.map((t) => {
                                      const work = extractWorkFromTrack(t.title, t.album?.title);
                                      const title = work ? cleanTrackTitle(t.title_short ?? t.title) : (t.title_short ?? t.title);
                                      return (
                                        <li key={t.id} className="flex items-baseline justify-between gap-2 border-b border-line/40 pb-1 last:border-0">
                                          <span className="min-w-0 flex-1 truncate text-zinc-200">
                                            <span className="font-medium">{title}</span>
                                            <span className="text-zinc-400"> · {t.artist.name}</span>
                                          </span>
                                          {work && (
                                            <span className="max-w-[10rem] shrink-0 truncate text-[11px] font-semibold text-neon-cyan underline decoration-neon-cyan/60 underline-offset-2">
                                              {work}
                                            </span>
                                          )}
                                        </li>
                                      );
                                    })}
                                  </ul>
                                  {p.nb_tracks > tracksToShow.length && !peekTracks[p.id] && (
                                    <button
                                      type="button"
                                      disabled={peekLoading === p.id}
                                      onClick={() => loadAllPeekTracks(p.id)}
                                      className="mt-2 text-[11px] text-neon-cyan underline"
                                    >
                                      {peekLoading === p.id ? 'Loading more…' : `Load more tracks (showing ${tracksToShow.length} of ${p.nb_tracks})`}
                                    </button>
                                  )}
                                </>
                              ) : (
                                <p className="text-zinc-500">No track preview returned by Deezer.</p>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {displayedPlaylists.length === 0 && plFilter.trim() && (
                      <p className="p-3 text-center text-xs text-zinc-400">
                        No loaded playlists matched “{plFilter}”. Clear the filter or tap <b>Load more playlists</b>.
                      </p>
                    )}

                    {plResults.length < plTotal && (
                      <button
                        type="button"
                        className="btn-ghost text-xs"
                        disabled={plLoadingMore}
                        onClick={loadMorePlaylists}
                      >
                        {plLoadingMore ? 'Loading 50 more…' : `Load 50 more playlists (${plResults.length}/${plTotal})`}
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="card-panel flex flex-col gap-4 p-4">
                <label className="flex flex-col gap-1 text-sm">
                  <span className="text-zinc-400">Category name (optional)</span>
                  <input className="input" placeholder={suggestedName || 'e.g. 90s Kids Mix'} value={name} onChange={(e) => setName(e.target.value)} />
                </label>

                <label className="flex flex-col gap-2 text-sm">
                  <span className="flex justify-between">
                    <span>Max songs</span>
                    <span className="text-zinc-400">{target}</span>
                  </span>
                  <input type="range" min={30} max={250} step={10} value={target} onChange={(e) => setTarget(Number(e.target.value))} className="accent-[#ff2e88]" />
                </label>

                <label className="flex items-center justify-between gap-3 text-sm">
                  <span>
                    <span className="block">Max 1 song per artist</span>
                    <span className="block text-xs text-zinc-500">Keeps mixes varied so one artist doesn't dominate</span>
                  </span>
                  <input type="checkbox" className="h-5 w-5 accent-[#ff2e88]" checked={onePerArtist} onChange={(e) => setOnePerArtist(e.target.checked)} />
                </label>

                <div className="flex flex-col gap-2 text-sm">
                  <div className="flex items-center gap-2">
                    <span className="flex-1">Original release years (optional)</span>
                    <input className="input w-20 text-center" inputMode="numeric" placeholder="from" value={yearFrom} onChange={(e) => setYearFrom(e.target.value)} />
                    <span>–</span>
                    <input className="input w-20 text-center" inputMode="numeric" placeholder="to" value={yearTo} onChange={(e) => setYearTo(e.target.value)} />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {ERA_PRESETS.map((era) => {
                      const active = yearFrom === era.from && yearTo === era.to;
                      return (
                        <button
                          key={era.label}
                          type="button"
                          onClick={() => {
                            setYearFrom(era.from);
                            setYearTo(era.to);
                          }}
                          className={`rounded-full border px-2.5 py-0.5 text-xs ${active ? 'border-neon-cyan bg-neon-cyan/15 text-neon-cyan' : 'border-line text-zinc-400'}`}
                        >
                          {era.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <p className="text-xs text-zinc-500">
                Tracks are balanced across all selected playlists, deduplicated, tagged with their game/movie/series title when from a soundtrack, and checked against MusicBrainz for their true original release year.
              </p>

              <button className="btn-primary text-lg" disabled={!selected.length} onClick={runPlaylists}>
                {selected.length === 0
                  ? 'Select 1+ playlists above'
                  : selected.length === 1
                    ? 'Import playlist & verify years'
                    : `Merge ${selected.length} playlists & verify years`}
              </button>
            </>
          ) : (
            <>
              <label className="flex flex-col gap-1">
                <span className="text-sm text-zinc-400">What topic should it be about?</span>
                <input
                  className="input text-lg"
                  autoFocus
                  placeholder="e.g. Sci-fi movies, RPG PC games, 80's songs"
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && runTopic()}
                />
              </label>
              <div className="flex flex-wrap gap-2">
                {TOPIC_EXAMPLES.map((x) => (
                  <button key={x} type="button" className="rounded-full border border-line bg-panel2 px-3 py-1 text-sm text-zinc-300" onClick={() => setPrompt(x)}>
                    {x}
                  </button>
                ))}
              </div>
              <label className="flex flex-col gap-1">
                <span className="text-sm text-zinc-400">Name (optional)</span>
                <input className="input" placeholder={prompt || 'Category name'} value={name} onChange={(e) => setName(e.target.value)} />
              </label>
              <div className="card-panel flex flex-col gap-4 p-4">
                <label className="flex flex-col gap-2 text-sm">
                  <span className="flex justify-between">
                    <span>Number of songs</span>
                    <span className="text-zinc-400">{target}</span>
                  </span>
                  <input type="range" min={30} max={250} step={10} value={target} onChange={(e) => setTarget(Number(e.target.value))} className="accent-[#a855f7]" />
                </label>
              </div>
              <p className="text-xs text-zinc-500">
                Builds deterministically from Wikidata, Wikipedia, Billboard charts, Apple Top Charts, MusicBrainz and Deezer{settings?.searxngUrl ? ' (+ your SearXNG instance)' : ''}. Only playable songs are kept (Deezer or iTunes preview{settings?.youtubeApiKey ? ', or YouTube' : ''}).
              </p>
              <button className="btn-primary text-lg" disabled={!prompt.trim()} onClick={runTopic}>
                Build category
              </button>
            </>
          )}
        </div>
      )}

      {showBuildView && (
        <div className="flex flex-col gap-4">
          {error && (
            <div className="rounded-xl border border-neon-orange/40 bg-neon-orange/10 p-4 text-sm">
              <p className="font-semibold text-neon-orange">Build stopped: {error}</p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {!builtin && (
                  <button
                    className="btn-primary text-xs"
                    onClick={() => {
                      setError(null);
                      setLogs([]);
                      setProgress(null);
                      setLogId(null);
                    }}
                  >
                    Back to editor
                  </button>
                )}
                <button className="btn-ghost text-xs" onClick={retry}>
                  Try again
                </button>
                {logId && (
                  <Link to={`/logs/${logId}`} className="ml-auto text-xs text-neon-cyan underline">
                    Full build trace
                  </Link>
                )}
              </div>
            </div>
          )}
          {running && progress && (
            <div className="card-panel flex flex-col gap-2 p-4">
              <div className="flex justify-between text-sm">
                <span className="font-semibold">{phaseLabel[progress.phase] ?? progress.phase}</span>
                {progress.total ? (
                  <span className="text-zinc-400">
                    {progress.done ?? 0}/{progress.total}
                  </span>
                ) : null}
              </div>
              {progress.total ? <Bar value={progress.done ?? 0} total={progress.total} /> : <Bar value={1} total={3} />}
              {progress.message && <span className="text-xs text-zinc-400">{progress.message}</span>}
            </div>
          )}
          <div className="card-panel max-h-[50vh] overflow-y-auto p-3 font-mono text-xs leading-relaxed text-zinc-300">
            {logs.length ? logs.map((l, i) => <div key={i}>› {l}</div>) : <div className="text-zinc-500">Starting…</div>}
            <div ref={logEnd} />
          </div>
          {running && (
            <button className="btn-ghost" onClick={() => abort.current?.abort()}>
              Cancel
            </button>
          )}
        </div>
      )}
    </Page>
  );
}
