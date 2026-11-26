import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  Check,
  Download,
  ExternalLink,
  FileSearch,
  Loader2,
  MoreVertical,
  Play,
  Printer,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Video,
  VolumeX,
  X,
} from 'lucide-react';
import { useFeedback } from '../components/Feedback';
import { DecadeBar, Equalizer, Page } from '../components/ui';
import { BUILTIN_CATEGORIES } from '../data/builtinCategories';
import { db, getSettings, type Track } from '../db/schema';
import { useI18n } from '../lib/i18n';
import { Cancelled } from '../lib/net';
import { decadeColor } from '../lib/year';
import { audio } from '../services/audio';
import { reverifyCategory } from '../services/resolve';
import { exportCategoryJson } from '../services/share';
import { parseYouTubeId, youtubeSearchUrl } from '../sources/youtube';
import { useGame } from '../store/game';

export default function CategoryDetail() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const { t, builtinName } = useI18n();
  const { toast, confirm } = useFeedback();
  const start = useGame((s) => s.start);

  const cat = useLiveQuery(() => db.categories.get(id), [id]);
  const tracks = useLiveQuery(
    async () => (cat ? (await db.tracks.bulkGet(cat.trackIds)).filter((tr): tr is Track => !!tr) : []),
    [cat],
  );

  const [editing, setEditing] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState<'list' | 'year'>('list');
  const [onlyUncertain, setOnlyUncertain] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [reverifying, setReverifying] = useState<{ done: number; total: number } | null>(null);
  const reverifyAbort = useRef<AbortController | null>(null);

  const [previewing, setPreviewing] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState<'audio' | 'youtube' | 'none'>('none');
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const ytHost = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const playerState = useRef({ playing: false, ready: false, mode: 'none' as 'audio' | 'youtube' | 'none' });

  useEffect(() => {
    audio.attachYouTubeHost(ytHost.current);
    const unsub = audio.subscribe((st) => {
      playerState.current = { playing: st.playing, ready: st.ready, mode: st.mode };
      setPreviewPlaying(st.playing);
      setPreviewMode(st.mode);
      setPreviewError(st.error ?? null);
    });
    return () => {
      unsub();
      audio.stop();
      audio.attachYouTubeHost(null);
      reverifyAbort.current?.abort();
    };
  }, [cat?.id]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [menuOpen]);

  if (cat === undefined) return <Page title="…">{null}</Page>;
  if (!cat) {
    return (
      <Page title={t('detail.notFound')} back="/categories">
        <div className="card-panel p-6 text-center text-sm text-zinc-400">{t('detail.notFoundBody')}</div>
      </Page>
    );
  }

  const builtin = BUILTIN_CATEGORIES.find((b) => b.id === cat.id);
  const displayTitle = builtin ? builtinName(builtin.id, cat.name) : cat.name;
  const uncertain = tracks?.filter((tr) => tr.yearUncertain || !tr.year).length ?? 0;

  const shown = (tracks ?? [])
    .filter((tr) => !onlyUncertain || tr.yearUncertain || !tr.year)
    .filter(
      (tr) => !filter || `${tr.artist} ${tr.title} ${tr.work ?? ''} ${tr.year ?? ''}`.toLowerCase().includes(filter.toLowerCase()),
    )
    .sort((a, b) => (sort === 'year' ? (a.year ?? 0) - (b.year ?? 0) : 0));

  const play = async () => {
    const playable = (tracks ?? []).filter((tr) => tr.previewUrl || tr.deezerId || tr.youtubeId);
    if (!playable.length) {
      toast.error(t('home.noPlayable'));
      return;
    }
    const s = await getSettings();
    start(playable, { clipLength: s.clipLength, randomStart: s.randomStart });
    nav('/play/game');
  };

  const remove = async (tid: string) => {
    await db.categories.update(cat.id, { trackIds: cat.trackIds.filter((x) => x !== tid) });
    setEditing(null);
    toast.info(t('detail.removedToast'));
  };

  const runReverify = async () => {
    setMenuOpen(false);
    if (reverifying || !tracks?.length) return;
    const ctrl = new AbortController();
    reverifyAbort.current = ctrl;
    setReverifying({ done: 0, total: tracks.length });
    try {
      const summary = await reverifyCategory(cat, {
        signal: ctrl.signal,
        onProgress: (done, total) => setReverifying({ done, total }),
      });
      if (summary.yearsUpdated > 0 || summary.worksDetected > 0) {
        toast.success(t('detail.reverifyDone', { years: summary.yearsUpdated, works: summary.worksDetected }));
      } else {
        toast.info(t('detail.reverifyNoChange'));
      }
    } catch (e) {
      if (!(e instanceof Cancelled)) {
        toast.error(t('detail.reverifyFailed', { err: e instanceof Error ? e.message : String(e) }));
      }
    } finally {
      setReverifying(null);
      if (reverifyAbort.current === ctrl) reverifyAbort.current = null;
    }
  };

  const exportJson = async () => {
    setMenuOpen(false);
    const blob = await exportCategoryJson(cat);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${cat.name.replace(/\W+/g, '-')}.songster.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast.success(t('detail.exportedToast'));
  };

  const deleteCategory = async () => {
    setMenuOpen(false);
    const ok = await confirm({
      title: t('detail.deleteTitle', { name: displayTitle }),
      body: t('detail.deleteBody'),
      confirmLabel: t('detail.delete'),
      tone: 'danger',
    });
    if (!ok) return;
    await db.categories.delete(cat.id);
    toast.info(t('detail.deletedToast', { name: displayTitle }));
    nav('/categories', { replace: true });
  };

  const preview = async (tr: Track) => {
    if (previewing === tr.id) {
      const st = playerState.current;
      if (st.playing) {
        audio.stop();
        setPreviewing(null);
      } else if (st.ready) {
        audio.play();
      }
      return;
    }
    setPreviewing(tr.id);
    await audio.prepare(tr, { clipLength: 15, randomStart: false });
    if (playerState.current.mode === 'youtube') return;
    audio.play();
  };

  return (
    <Page
      title={displayTitle}
      subtitle={t('decks.songs', { n: tracks?.length ?? 0 })}
      back="/categories"
      wide
      actions={
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            className="btn-icon h-9 w-9"
            aria-label={t('detail.more')}
            onClick={() => setMenuOpen((o) => !o)}
          >
            <MoreVertical className="h-4 w-4" />
          </button>
          {menuOpen && (
            <div className="glass-bar animate-fade-up absolute right-0 top-11 z-40 flex w-56 flex-col rounded-2xl p-1.5 text-sm">
              {builtin ? (
                <Link
                  to={`/categories/new?builtin=${builtin.id}`}
                  onClick={() => setMenuOpen(false)}
                  className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-zinc-200 hover:bg-white/[0.08]"
                >
                  <RefreshCw className="h-4 w-4 text-neon-cyan" />
                  {t('detail.rebuild')}
                </Link>
              ) : (
                cat.query &&
                !cat.query.startsWith('deezer:') && (
                  <Link
                    to={`/categories/new?prompt=${encodeURIComponent(cat.query)}`}
                    onClick={() => setMenuOpen(false)}
                    className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-zinc-200 hover:bg-white/[0.08]"
                  >
                    <RefreshCw className="h-4 w-4 text-neon-cyan" />
                    <span className="truncate">{t('detail.buildAgain', { q: cat.query })}</span>
                  </Link>
                )
              )}
              <button
                type="button"
                onClick={runReverify}
                disabled={!!reverifying || !tracks?.length}
                className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-left text-zinc-200 hover:bg-white/[0.08] disabled:opacity-40 cursor-pointer"
              >
                <Sparkles className="h-4 w-4 text-neon-pink" />
                {t('detail.reverify')}
              </button>
              <Link
                to={`/logs?category=${cat.id}`}
                onClick={() => setMenuOpen(false)}
                className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-zinc-200 hover:bg-white/[0.08]"
              >
                <FileSearch className="h-4 w-4 text-neon-purple" />
                {t('detail.buildLogs')}
              </Link>
              <button
                type="button"
                onClick={exportJson}
                className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-left text-zinc-200 hover:bg-white/[0.08] cursor-pointer"
              >
                <Download className="h-4 w-4 text-zinc-400" />
                {t('detail.exportJson')}
              </button>
              <div className="my-1 border-t border-white/[0.08]" />
              <button
                type="button"
                onClick={deleteCategory}
                className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-left text-rose-400 hover:bg-rose-500/15 cursor-pointer"
              >
                <Trash2 className="h-4 w-4" />
                {t('detail.delete')}
              </button>
            </div>
          )}
        </div>
      }
    >
      <div className="animate-fade-up flex flex-col gap-4">
        {/* Hero Summary & Actions */}
        <section className="card-panel flex flex-col gap-4 p-4 sm:p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
              <span className="rounded-full bg-white/[0.07] px-2.5 py-1 font-semibold text-zinc-200">
                {t('decks.songs', { n: tracks?.length ?? 0 })}
              </span>
              {cat.stats && (
                <span>{t('detail.statsKept', { kept: cat.stats.verified, total: cat.stats.suggested })}</span>
              )}
              {uncertain > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-neon-orange/15 px-2.5 py-1 font-semibold text-neon-orange">
                  <AlertTriangle className="h-3 w-3" />
                  {t('detail.uncertainCount', { n: uncertain })}
                </span>
              )}
            </div>

            <div className="flex gap-2">
              <button type="button" className="btn-primary flex-1 py-2.5 text-sm sm:flex-none sm:px-6" onClick={play} disabled={!tracks?.length}>
                <Play className="h-4 w-4 fill-current" />
                {t('detail.play')}
              </button>
              <Link to={`/print?cat=${cat.id}`} className="btn-ghost flex-1 py-2.5 text-sm sm:flex-none sm:px-5">
                <Printer className="h-4 w-4" />
                {t('detail.print')}
              </Link>
            </div>
          </div>

          <DecadeBar years={(tracks ?? []).map((tr) => tr.year)} showLegend />
        </section>

        {reverifying && (
          <div className="card-panel flex items-center justify-between gap-3 border-neon-cyan/30 bg-neon-cyan/10 px-4 py-3 text-xs text-neon-cyan">
            <div className="flex items-center gap-2.5 min-w-0">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
              <span className="truncate font-semibold">
                {t('detail.reverifying', { done: reverifying.done, total: reverifying.total })}
              </span>
            </div>
            <button
              type="button"
              className="btn-ghost shrink-0 px-2.5 py-1 text-xs"
              onClick={() => reverifyAbort.current?.abort()}
            >
              <X className="h-3.5 w-3.5" />
              {t('common.cancel')}
            </button>
          </div>
        )}

        {/* Search, Sort & Uncertain Filter */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
            <input
              className="input pl-10 text-sm"
              placeholder={t('detail.searchPlaceholder')}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>
          <div className="flex items-center gap-2">
            <select
              className="input w-auto min-w-[140px] text-sm"
              value={sort}
              onChange={(e) => setSort(e.target.value as 'list' | 'year')}
            >
              <option value="list">{t('detail.sortDefault')}</option>
              <option value="year">{t('detail.sortYear')}</option>
            </select>
            {uncertain > 0 && (
              <button
                type="button"
                onClick={() => setOnlyUncertain((v) => !v)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-semibold transition cursor-pointer ${
                  onlyUncertain
                    ? 'border-neon-orange bg-neon-orange/20 text-neon-orange'
                    : 'border-white/[0.1] bg-white/[0.04] text-zinc-300 hover:border-neon-orange/50'
                }`}
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                <span>{t('detail.filterUncertain', { n: uncertain })}</span>
              </button>
            )}
          </div>
        </div>

        {previewing && previewError && (
          <p className="card-panel border-neon-orange/30 bg-neon-orange/10 px-3.5 py-2 text-xs text-neon-orange">{previewError}</p>
        )}
        {previewing && !previewError && previewMode === 'youtube' && !previewPlaying && (
          <p className="card-panel flex items-center gap-2 border-neon-cyan/30 bg-neon-cyan/10 px-3.5 py-2 text-xs text-neon-cyan">
            <Video className="h-4 w-4 shrink-0" />
            {t('detail.ytReady')}
          </p>
        )}

        {/* Parked YouTube preview host */}
        <div
          className="fixed z-40 h-[200px] w-[200px] overflow-hidden rounded-2xl shadow-2xl ring-1 ring-white/15"
          style={previewing && previewMode === 'youtube' ? { right: 16, bottom: 92 } : { left: -10000, top: 0 }}
        >
          <div ref={ytHost} className="absolute inset-0" />
        </div>

        {/* Tracks List */}
        {shown.length === 0 ? (
          <div className="card-panel p-8 text-center text-sm text-zinc-500">{t('detail.noMatches')}</div>
        ) : (
          <ul className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {shown.map((tr) => {
              const isPrev = previewing === tr.id;
              const isEdit = editing === tr.id;
              return (
                <li
                  key={tr.id}
                  className={`card-panel p-3 transition ${isEdit ? 'border-neon-cyan/40 md:col-span-2' : 'hover:border-white/[0.14]'}`}
                >
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      className="flex h-11 w-14 shrink-0 items-center justify-center rounded-xl font-display text-sm font-black text-black shadow-sm transition active:scale-95 cursor-pointer"
                      style={{ background: decadeColor(tr.year) }}
                      onClick={() => preview(tr)}
                      title={t('detail.play')}
                    >
                      {isPrev && previewPlaying ? (
                        <div className="rounded-md bg-black/80 px-2 py-1">
                          <Equalizer playing size="sm" />
                        </div>
                      ) : isPrev ? (
                        '■'
                      ) : (
                        tr.year ?? '?'
                      )}
                    </button>
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left cursor-pointer"
                      onClick={() => setEditing(isEdit ? null : tr.id)}
                    >
                      <span className="block truncate text-sm font-semibold text-white">{tr.title}</span>
                      <span className="block truncate text-xs text-zinc-400">
                        {tr.artist}
                        {tr.work ? (
                          <>
                            {' · '}
                            <span className="underline decoration-zinc-500 underline-offset-2">{tr.work}</span>
                          </>
                        ) : null}
                      </span>
                    </button>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {(tr.yearUncertain || !tr.year) && (
                        <span title={t('play.yearUncertain')} className="text-neon-orange">
                          <AlertTriangle className="h-4 w-4" />
                        </span>
                      )}
                      {!tr.previewUrl && !tr.deezerId && !tr.youtubeId && (
                        <span className="text-zinc-500">
                          <VolumeX className="h-4 w-4" />
                        </span>
                      )}
                    </div>
                  </div>
                  {isEdit && (
                    <TrackEditor
                      track={tr}
                      onSaved={() => {
                        setEditing(null);
                        toast.success(t('detail.savedToast'));
                      }}
                      onRemove={() => remove(tr.id)}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Page>
  );
}

function TrackEditor({
  track,
  onSaved,
  onRemove,
}: {
  track: Track;
  onSaved: () => void;
  onRemove: () => void;
}) {
  const { t } = useI18n();
  const [artist, setArtist] = useState(track.artist);
  const [title, setTitle] = useState(track.title);
  const [work, setWork] = useState(track.work ?? '');
  const [year, setYear] = useState(track.year ? String(track.year) : '');
  const [yt, setYt] = useState(track.youtubeId ?? '');
  const ytId = yt ? parseYouTubeId(yt) : null;

  const save = async () => {
    const y = Number(year);
    await db.tracks.update(track.id, {
      artist: artist.trim(),
      title: title.trim(),
      work: work.trim() || undefined,
      ...(y && y !== track.year ? { year: y, yearSource: 'manual' as const, yearUncertain: false } : {}),
      youtubeId: ytId ?? undefined,
    });
    onSaved();
  };

  return (
    <div className="animate-fade-up mt-3 flex flex-col gap-2.5 border-t border-white/[0.08] pt-3 text-sm">
      <div className="flex gap-2">
        <input className="input flex-1 text-sm" value={artist} onChange={(e) => setArtist(e.target.value)} placeholder={t('detail.editArtist')} />
        <input
          className="input w-24 text-center text-sm tabular-nums"
          value={year}
          inputMode="numeric"
          onChange={(e) => setYear(e.target.value)}
          placeholder={t('detail.editYear')}
        />
      </div>
      <input className="input text-sm" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('detail.editTitle')} />
      <input className="input text-sm" value={work} onChange={(e) => setWork(e.target.value)} placeholder={t('detail.editWork')} />
      <div className="flex gap-2">
        <input className="input flex-1 text-sm" value={yt} onChange={(e) => setYt(e.target.value)} placeholder={t('detail.editYt')} />
        <a
          className="btn-ghost shrink-0 px-3 py-2 text-xs"
          href={youtubeSearchUrl(track.artist, track.title)}
          target="_blank"
          rel="noreferrer"
        >
          {t('detail.findYt')} <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>
      {yt && !ytId && <span className="text-xs text-neon-orange">{t('detail.invalidYt')}</span>}
      <p className="text-xs text-zinc-500">
        {t('detail.metaSource', {
          src: track.yearSource ?? 'unknown',
          unc: track.yearUncertain ? ` (${t('play.yearUncertain')})` : '',
          audio: track.previewSource ?? (track.youtubeId ? 'youtube' : 'none'),
        })}
      </p>
      <div className="flex gap-2">
        <button type="button" className="btn-primary flex-1 py-2 text-sm" onClick={save}>
          <Check className="h-4 w-4" />
          {t('detail.save')}
        </button>
        <button type="button" className="btn-ghost py-2 text-sm text-rose-400 hover:border-rose-400/40" onClick={onRemove}>
          <Trash2 className="h-4 w-4" />
          {t('detail.remove')}
        </button>
      </div>
    </div>
  );
}
