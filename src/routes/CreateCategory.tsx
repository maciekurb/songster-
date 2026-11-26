import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  ListMusic,
  Loader2,
  Music2,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  X,
} from 'lucide-react';
import { Bar, BottomSheet, Page, Toggle } from '../components/ui';
import { BUILTIN_CATEGORIES } from '../data/builtinCategories';
import { getSettings, type Settings } from '../db/schema';
import { useI18n, type TranslationKey } from '../lib/i18n';
import { Cancelled } from '../lib/net';
import { useWakeLock } from '../lib/useWakeLock';
import { buildCategory, importDeezerPlaylists, type BuildProgress } from '../pipeline';
import { getPlaylist, parsePlaylistId, searchPlaylists, type DzPlaylist } from '../sources/deezer';

const PLAYLIST_PHASES = ['playlists', 'years', 'save'] as const;
const TOPIC_PHASES = ['plan', 'search', 'popularity', 'validate', 'years', 'save'] as const;

export default function CreateCategory() {
  const nav = useNavigate();
  const [params] = useSearchParams();
  const { t, builtinName, eraPresets, playlistChips, topicExamples } = useI18n();

  const builtin = BUILTIN_CATEGORIES.find((b) => b.id === params.get('builtin'));
  const initialPrompt = builtin?.prompt ?? params.get('prompt') ?? '';
  const [tab, setTab] = useState<'playlists' | 'topic'>(builtin || params.get('prompt') ? 'topic' : 'playlists');

  // Playlist search & merge state
  const [plQuery, setPlQuery] = useState('');
  const [plSearching, setPlSearching] = useState(false);
  const [plSearchError, setPlSearchError] = useState<string | null>(null);
  const [plResults, setPlResults] = useState<DzPlaylist[]>([]);
  const [selected, setSelected] = useState<DzPlaylist[]>([]);
  const [onePerArtist, setOnePerArtist] = useState(true);
  const [yearFrom, setYearFrom] = useState('');
  const [yearTo, setYearTo] = useState('');
  const [configSheetOpen, setConfigSheetOpen] = useState(false);

  // Shared / topic builder state
  const [prompt, setPrompt] = useState(initialPrompt);
  const [name, setName] = useState(builtin ? builtinName(builtin.id, builtin.name) : '');
  const [target, setTarget] = useState(100);
  const [settings, setSettings] = useState<Settings | null>(null);

  // Build run state
  const [running, setRunning] = useState(false);
  const [buildMode, setBuildMode] = useState<'playlists' | 'topic'>('playlists');
  const [progress, setProgress] = useState<BuildProgress | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const [showRawLogs, setShowRawLogs] = useState(false);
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
    if (showRawLogs) logEnd.current?.scrollIntoView({ block: 'end' });
  }, [logs, showRawLogs]);
  useEffect(() => () => abort.current?.abort(), []);

  const searchForPlaylists = async (qOverride?: string) => {
    const q = (qOverride ?? plQuery).trim();
    if (!q) return;
    if (qOverride !== undefined) setPlQuery(qOverride);
    setPlSearching(true);
    setPlSearchError(null);
    try {
      const directId = parsePlaylistId(q);
      if (directId) {
        const pl = (await getPlaylist(directId)) ?? { id: directId, title: `Deezer playlist #${directId}`, nb_tracks: 0 };
        setSelected((cur) => (cur.some((x) => x.id === pl.id) ? cur : [...cur, pl]));
        setPlResults([pl]);
        setPlQuery('');
      } else {
        const hits = (await searchPlaylists(q, 20)).filter((p) => p.nb_tracks > 0);
        setPlResults(hits);
        if (!hits.length) setPlSearchError(t('create.noResults', { q }));
      }
    } catch (e) {
      setPlSearchError(e instanceof Error ? e.message : String(e));
    } finally {
      setPlSearching(false);
    }
  };

  const togglePlaylist = (pl: DzPlaylist) => {
    setSelected((cur) => (cur.some((x) => x.id === pl.id) ? cur.filter((x) => x.id !== pl.id) : [...cur, pl]));
  };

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
    setConfigSheetOpen(false);
    setBuildMode('playlists');
    setRunning(true);
    setError(null);
    setLogId(null);
    setLogs([]);
    setShowRawLogs(false);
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
      setError(e instanceof Cancelled ? t('create.cancelled') : e instanceof Error ? e.message : String(e));
      setLogId((e as { logId?: number | null })?.logId ?? null);
    } finally {
      setRunning(false);
    }
  };

  const runTopic = async () => {
    const p = prompt.trim();
    if (!p) return;
    setBuildMode('topic');
    setRunning(true);
    setError(null);
    setLogId(null);
    setLogs([]);
    setShowRawLogs(false);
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
              name: name.trim() || (builtin ? builtinName(builtin.id, builtin.name) : p),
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
      setError(e instanceof Cancelled ? t('create.cancelled') : e instanceof Error ? e.message : String(e));
      setLogId((e as { logId?: number | null })?.logId ?? null);
    } finally {
      setRunning(false);
    }
  };

  useEffect(() => {
    if (builtin && settings && !autoStarted.current) {
      autoStarted.current = true;
      runTopic();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [builtin, settings]);

  const showBuildView = running || !!error || logs.length > 0;
  const retry = () => (buildMode === 'playlists' && !builtin ? runPlaylists() : runTopic());

  const phaseTitle = (phase: string) => {
    const k = `create.phase.${phase}` as TranslationKey;
    return t(k);
  };

  const steps = buildMode === 'playlists' ? PLAYLIST_PHASES : TOPIC_PHASES;
  const activeStepIdx = progress ? steps.indexOf(progress.phase as never) : 0;

  // Shared merge configuration panel (used inside desktop right rail & mobile BottomSheet)
  const renderMergeConfig = () => (
    <div className="flex flex-col gap-4">
      {/* Selected pills */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between text-xs">
          <span className="font-display font-bold uppercase tracking-wider text-neon-pink">
            {t('create.mergeTray', { n: selected.length })}
          </span>
          {selected.length > 0 && (
            <button type="button" className="text-zinc-400 hover:text-white cursor-pointer" onClick={() => setSelected([])}>
              {t('home.selectClear')}
            </button>
          )}
        </div>
        {selected.length === 0 ? (
          <p className="rounded-xl border border-dashed border-white/[0.1] p-3 text-center text-xs text-zinc-500">
            {t('create.emptyTrayHint')}
          </p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {selected.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => togglePlaylist(p)}
                className="inline-flex items-center gap-1.5 rounded-full border border-neon-pink/45 bg-neon-pink/15 px-2.5 py-1 text-xs font-medium text-white transition hover:bg-neon-pink/25 cursor-pointer"
              >
                <span className="max-w-[12rem] truncate">{p.title}</span>
                {p.nb_tracks > 0 && <span className="text-zinc-300">({p.nb_tracks})</span>}
                <X className="h-3 w-3 text-neon-pink" />
              </button>
            ))}
          </div>
        )}
        {selected.length === 1 && <p className="text-[11px] text-zinc-400">{t('create.mergeTip')}</p>}
      </div>

      {/* Options */}
      <div className="flex flex-col gap-4 border-t border-white/[0.08] pt-4 text-sm">
        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-zinc-400">{t('create.deckName')}</span>
          <input
            className="input text-sm"
            placeholder={suggestedName || t('create.deckNamePh')}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>

        <label className="flex flex-col gap-2">
          <span className="flex items-center justify-between text-xs font-medium text-zinc-300">
            <span>{t('create.maxSongs')}</span>
            <span className="rounded-md bg-neon-pink/15 px-2 py-0.5 font-display font-bold tabular-nums text-neon-pink">
              {target}
            </span>
          </span>
          <input
            type="range"
            min={30}
            max={250}
            step={10}
            value={target}
            onChange={(e) => setTarget(Number(e.target.value))}
            style={{ '--slider-accent': '#ff2e88' } as React.CSSProperties}
          />
        </label>

        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="block text-xs font-medium text-zinc-200">{t('create.onePerArtist')}</span>
            <span className="block text-[11px] text-zinc-500">{t('create.onePerArtistHint')}</span>
          </div>
          <Toggle checked={onePerArtist} onChange={setOnePerArtist} accent="pink" />
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <span className="flex-1 text-xs font-medium text-zinc-300">{t('create.origYears')}</span>
            <input
              className="input w-20 py-1.5 text-center text-xs tabular-nums"
              inputMode="numeric"
              placeholder={t('home.yearFrom')}
              value={yearFrom}
              onChange={(e) => setYearFrom(e.target.value)}
            />
            <span className="text-zinc-500">–</span>
            <input
              className="input w-20 py-1.5 text-center text-xs tabular-nums"
              inputMode="numeric"
              placeholder={t('home.yearTo')}
              value={yearTo}
              onChange={(e) => setYearTo(e.target.value)}
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {eraPresets.map((era) => {
              const active = yearFrom === era.from && yearTo === era.to;
              return (
                <button
                  key={era.label}
                  type="button"
                  onClick={() => {
                    setYearFrom(era.from);
                    setYearTo(era.to);
                  }}
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition cursor-pointer ${
                    active
                      ? 'border-neon-cyan bg-neon-cyan/15 text-neon-cyan'
                      : 'border-white/[0.1] bg-white/[0.03] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {era.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <p className="text-[11px] leading-relaxed text-zinc-500">{t('create.mergeNote')}</p>

      <button type="button" className="btn-primary w-full py-3.5 text-sm sm:text-base" disabled={!selected.length} onClick={runPlaylists}>
        <Sparkles className="h-4 w-4" />
        {selected.length <= 1 ? t('create.importOne') : t('create.mergeMany', { n: selected.length })}
      </button>
    </div>
  );

  return (
    <Page
      title={builtin ? t('create.buildingTitle', { name: builtinName(builtin.id, builtin.name) }) : t('create.title')}
      back="/categories"
      wide={!showBuildView && tab === 'playlists'}
      hideNav={showBuildView}
    >
      {!showBuildView && !builtin && (
        <div className="animate-fade-up flex flex-col gap-5">
          {/* Segmented Mode Selector */}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setTab('playlists')}
              className={`card-panel flex items-start gap-3 p-3.5 text-left transition cursor-pointer ${
                tab === 'playlists'
                  ? 'border-neon-pink/60 bg-gradient-to-br from-neon-pink/15 to-transparent shadow-[0_0_24px_-12px_rgba(255,46,136,0.8)]'
                  : 'hover:border-white/[0.15]'
              }`}
            >
              <div
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                  tab === 'playlists' ? 'bg-neon-pink text-white' : 'bg-white/[0.06] text-zinc-400'
                }`}
              >
                <ListMusic className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <span className="font-display block text-sm font-bold text-white">{t('create.tabPlaylists')}</span>
                <span className="mt-0.5 block text-xs text-zinc-400">{t('create.tabPlaylistsSub')}</span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setTab('topic')}
              className={`card-panel flex items-start gap-3 p-3.5 text-left transition cursor-pointer ${
                tab === 'topic'
                  ? 'border-neon-purple/60 bg-gradient-to-br from-neon-purple/15 to-transparent shadow-[0_0_24px_-12px_rgba(168,85,247,0.8)]'
                  : 'hover:border-white/[0.15]'
              }`}
            >
              <div
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                  tab === 'topic' ? 'bg-neon-purple text-white' : 'bg-white/[0.06] text-zinc-400'
                }`}
              >
                <Search className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <span className="font-display block text-sm font-bold text-white">{t('create.tabTopic')}</span>
                <span className="mt-0.5 block text-xs text-zinc-400">{t('create.tabTopicSub')}</span>
              </div>
            </button>
          </div>

          {tab === 'playlists' ? (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
              {/* Search & Results Column */}
              <div className={`flex flex-col gap-4 lg:col-span-7 ${selected.length > 0 ? 'pb-20 lg:pb-0' : ''}`}>
                <div className="flex flex-col gap-2.5">
                  <label className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                    {t('create.searchLabel')}
                  </label>
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                      <input
                        className="input pl-10 text-sm"
                        autoFocus
                        placeholder={t('create.searchPlaceholder')}
                        value={plQuery}
                        onChange={(e) => setPlQuery(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && searchForPlaylists()}
                      />
                    </div>
                    <button
                      type="button"
                      className="btn-primary shrink-0 px-4 py-2.5 text-sm"
                      disabled={plSearching || !plQuery.trim()}
                      onClick={() => searchForPlaylists()}
                    >
                      {plSearching ? <Loader2 className="h-4 w-4 animate-spin" /> : t('create.searchBtn')}
                    </button>
                  </div>

                  {/* Quick Chips */}
                  <div className="flex flex-wrap gap-1.5">
                    {playlistChips.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        className="rounded-full border border-white/[0.1] bg-white/[0.04] px-3 py-1 text-xs font-medium text-zinc-300 transition hover:border-neon-pink/60 hover:bg-neon-pink/10 hover:text-white cursor-pointer"
                        onClick={() => searchForPlaylists(chip)}
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                  {plSearchError && (
                    <p className="rounded-xl border border-neon-orange/30 bg-neon-orange/10 px-3 py-2 text-xs text-neon-orange">
                      {plSearchError}
                    </p>
                  )}
                </div>

                {/* Search Results */}
                {plResults.length > 0 && (
                  <div className="flex flex-col gap-2.5">
                    <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                      {t('create.resultsHeader', { n: plResults.length })}
                    </span>
                    <div className="flex flex-col gap-2">
                      {plResults.map((p) => {
                        const picked = selected.some((x) => x.id === p.id);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => togglePlaylist(p)}
                            className={`card-panel flex items-center gap-3 p-2.5 text-left transition cursor-pointer ${
                              picked
                                ? 'border-neon-pink/60 bg-neon-pink/12'
                                : 'hover:border-white/[0.16] hover:bg-white/[0.04]'
                            }`}
                          >
                            {p.picture_small || p.picture_medium ? (
                              <img
                                src={p.picture_small || p.picture_medium}
                                alt=""
                                className="h-12 w-12 shrink-0 rounded-xl object-cover shadow"
                                loading="lazy"
                              />
                            ) : (
                              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-white/[0.06] text-zinc-400">
                                <Music2 className="h-5 w-5" />
                              </div>
                            )}
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-semibold text-white">{p.title}</span>
                              <span className="block truncate text-xs text-zinc-400">
                                {t('create.tracksCount', { n: p.nb_tracks })}
                                {p.user?.name ? ` · ${t('create.byUser', { name: p.user.name })}` : ''}
                                {p.fans ? ` · ${t('create.fansCount', { n: p.fans.toLocaleString() })}` : ''}
                              </span>
                            </span>
                            <span
                              className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                                picked
                                  ? 'bg-neon-pink text-white'
                                  : 'border border-white/[0.12] bg-white/[0.04] text-zinc-200'
                              }`}
                            >
                              {picked ? (
                                <>
                                  <Check className="h-3.5 w-3.5" />
                                  {t('create.added')}
                                </>
                              ) : (
                                <>
                                  <Plus className="h-3.5 w-3.5" />
                                  {t('create.add')}
                                </>
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Desktop Sticky Config Sidebar */}
              <aside className="card-panel hidden p-5 lg:sticky lg:top-20 lg:col-span-5 lg:block">
                {renderMergeConfig()}
              </aside>

              {/* Mobile Floating Sticky Merge Dock */}
              {selected.length > 0 && (
                <div className="pointer-events-none fixed inset-x-0 bottom-[5.2rem] z-30 flex justify-center px-4 lg:hidden">
                  <div className="glass-bar animate-sheet-up pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-2xl border-neon-pink/40 p-2.5 pl-3.5">
                    <div className="min-w-0 flex-1">
                      <div className="font-display text-xs font-bold text-neon-pink">
                        {t('create.mergeTray', { n: selected.length })}
                      </div>
                      <div className="truncate text-xs text-zinc-300">
                        {selected.map((p) => p.title).join(' + ')}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn-primary shrink-0 rounded-xl px-3.5 py-2 text-xs"
                      onClick={() => setConfigSheetOpen(true)}
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5" />
                      {t('create.configureBtn')}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {/* Mobile Configure & Build Sheet */}
              <BottomSheet
                open={configSheetOpen}
                onClose={() => setConfigSheetOpen(false)}
                title={t('create.optionsTitle')}
              >
                {renderMergeConfig()}
              </BottomSheet>
            </div>
          ) : (
            /* Topic Search Tab */
            <div className="flex flex-col gap-4">
              <div className="card-panel flex flex-col gap-4 p-4 sm:p-5">
                <label className="flex flex-col gap-1.5">
                  <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                    {t('create.topicLabel')}
                  </span>
                  <input
                    className="input text-base"
                    autoFocus
                    placeholder={t('create.topicPlaceholder')}
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && runTopic()}
                  />
                </label>

                <div className="flex flex-wrap gap-1.5">
                  {topicExamples.map((x) => (
                    <button
                      key={x}
                      type="button"
                      className="rounded-full border border-white/[0.1] bg-white/[0.04] px-3 py-1 text-xs font-medium text-zinc-300 transition hover:border-neon-purple/60 hover:bg-neon-purple/15 hover:text-white cursor-pointer"
                      onClick={() => setPrompt(x)}
                    >
                      {x}
                    </button>
                  ))}
                </div>

                <label className="flex flex-col gap-1.5">
                  <span className="text-xs font-medium text-zinc-400">{t('create.deckName')}</span>
                  <input
                    className="input text-sm"
                    placeholder={prompt || t('create.deckNamePh')}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>

                <label className="flex flex-col gap-2">
                  <span className="flex items-center justify-between text-xs font-medium text-zinc-300">
                    <span>{t('create.maxSongs')}</span>
                    <span className="rounded-md bg-neon-purple/15 px-2 py-0.5 font-display font-bold tabular-nums text-neon-purple">
                      {target}
                    </span>
                  </span>
                  <input
                    type="range"
                    min={30}
                    max={250}
                    step={10}
                    value={target}
                    onChange={(e) => setTarget(Number(e.target.value))}
                    style={{ '--slider-accent': '#a855f7' } as React.CSSProperties}
                  />
                </label>
              </div>

              <p className="text-xs leading-relaxed text-zinc-500">
                {t('create.topicNote', {
                  extra: settings?.searxngUrl ? ' (+ SearXNG)' : '',
                })}
              </p>

              <button type="button" className="btn-primary w-full py-3.5 text-base" disabled={!prompt.trim()} onClick={runTopic}>
                <Sparkles className="h-4 w-4" />
                {t('create.buildTopic')}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Visual Phase Stepper Build View */}
      {showBuildView && (
        <div className="animate-fade-up flex flex-col gap-4">
          {error && (
            <div className="card-panel border-neon-orange/40 bg-neon-orange/10 p-4 text-sm">
              <div className="flex items-start gap-2.5 font-semibold text-neon-orange">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{t('create.stopped', { err: error })}</span>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {!builtin && (
                  <button
                    type="button"
                    className="btn-primary px-3.5 py-2 text-xs"
                    onClick={() => {
                      setError(null);
                      setLogs([]);
                      setProgress(null);
                      setLogId(null);
                    }}
                  >
                    {t('create.backEditor')}
                  </button>
                )}
                <button type="button" className="btn-ghost px-3.5 py-2 text-xs" onClick={retry}>
                  {t('create.tryAgain')}
                </button>
                {logId && (
                  <Link to={`/logs/${logId}`} className="ml-auto text-xs font-medium text-neon-cyan hover:underline">
                    {t('create.fullTrace')} →
                  </Link>
                )}
              </div>
            </div>
          )}

          {running && (
            <div className="card-panel flex flex-col gap-4 p-5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <Loader2 className="h-5 w-5 animate-spin text-neon-pink" />
                  <span className="font-display text-base font-bold text-white">
                    {progress ? phaseTitle(progress.phase) : t('create.buildingHeading')}
                  </span>
                </div>
                {progress?.total ? (
                  <span className="rounded-full bg-white/[0.08] px-2.5 py-0.5 font-display text-xs font-bold tabular-nums text-neon-cyan">
                    {progress.done ?? 0}/{progress.total}
                  </span>
                ) : null}
              </div>

              {progress?.total ? <Bar value={progress.done ?? 0} total={progress.total} /> : <Bar value={1} total={3} />}

              {progress?.message && <p className="text-xs text-zinc-400">{progress.message}</p>}

              {/* Stepper Checklist */}
              <ol className="mt-1 flex flex-col gap-2 border-t border-white/[0.07] pt-4">
                {steps.map((step, i) => {
                  const isDone = activeStepIdx > i || progress?.phase === 'done';
                  const isCurrent = activeStepIdx === i && progress?.phase !== 'done';
                  return (
                    <li key={step} className="flex items-center gap-2.5 text-xs">
                      <span
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
                          isDone
                            ? 'bg-emerald-400/20 text-emerald-300'
                            : isCurrent
                              ? 'bg-neon-pink/20 text-neon-pink'
                              : 'bg-white/[0.06] text-zinc-600'
                        }`}
                      >
                        {isDone ? (
                          <Check className="h-3 w-3 stroke-[3]" />
                        ) : isCurrent ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <span className="h-1.5 w-1.5 rounded-full bg-current" />
                        )}
                      </span>
                      <span className={isCurrent ? 'font-semibold text-white' : isDone ? 'text-zinc-300' : 'text-zinc-500'}>
                        {phaseTitle(step)}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </div>
          )}

          {/* Collapsible Technical Logs */}
          <div className="card-panel overflow-hidden">
            <button
              type="button"
              onClick={() => setShowRawLogs((v) => !v)}
              className="flex w-full items-center justify-between px-4 py-3 text-xs font-medium text-zinc-400 transition hover:bg-white/[0.03] hover:text-zinc-200 cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <Terminal className="h-3.5 w-3.5 text-neon-cyan" />
                {showRawLogs ? t('create.hideLogs') : t('create.showLogs', { n: logs.length })}
              </span>
              {showRawLogs ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>
            {showRawLogs && (
              <div className="max-h-[38vh] overflow-y-auto border-t border-white/[0.07] bg-black/40 p-3 font-mono text-[11px] leading-relaxed text-zinc-300">
                {logs.length ? logs.map((l, i) => <div key={i}>› {l}</div>) : <div className="text-zinc-500">…</div>}
                <div ref={logEnd} />
              </div>
            )}
          </div>

          {running && (
            <button type="button" className="btn-ghost text-sm" onClick={() => abort.current?.abort()}>
              {t('create.cancelBuild')}
            </button>
          )}
        </div>
      )}
    </Page>
  );
}
