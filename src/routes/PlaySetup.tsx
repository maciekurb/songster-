import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Check, Clock, ListMusic, Play, Plus, QrCode, Shuffle, SlidersHorizontal, Sparkles } from 'lucide-react';
import { useFeedback } from '../components/Feedback';
import { BottomSheet, NeonRings, Page, Toggle } from '../components/ui';
import { BUILTIN_CATEGORIES } from '../data/builtinCategories';
import { db, getSettings, saveSettings, type Track } from '../db/schema';
import { useI18n } from '../lib/i18n';
import { useGame } from '../store/game';

export default function PlaySetup() {
  const nav = useNavigate();
  const { lang, t, builtinName, eraPresets } = useI18n();
  const { toast } = useFeedback();
  const start = useGame((s) => s.start);

  const categories = useLiveQuery(() => db.categories.orderBy('createdAt').reverse().toArray(), []);
  const allTrackIds = useMemo(() => {
    const s = new Set<string>();
    categories?.forEach((c) => c.trackIds.forEach((id) => s.add(id)));
    return [...s];
  }, [categories]);
  const allTracksMap = useLiveQuery(async () => {
    if (!allTrackIds.length) return new Map<string, Track>();
    const list = await db.tracks.bulkGet(allTrackIds);
    const map = new Map<string, Track>();
    for (const tr of list) if (tr) map.set(tr.id, tr);
    return map;
  }, [allTrackIds]);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [clip, setClip] = useState(20);
  const [randomStart, setRandomStart] = useState(true);
  const [yearFrom, setYearFrom] = useState('');
  const [yearTo, setYearTo] = useState('');
  const [optionsOpen, setOptionsOpen] = useState(false);

  useEffect(() => {
    getSettings().then((s) => {
      setClip(s.clipLength);
      setRandomStart(s.randomStart);
    });
  }, []);

  useEffect(() => {
    if (categories?.length && selected.size === 0) {
      setSelected(new Set([categories[0].id]));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categories]);

  const selectedTrackIds = useMemo(() => {
    const ids = new Set<string>();
    categories?.filter((c) => selected.has(c.id)).forEach((c) => c.trackIds.forEach((id) => ids.add(id)));
    return [...ids];
  }, [categories, selected]);

  const playablePool = useMemo(() => {
    if (!allTracksMap) return [];
    const yf = Number(yearFrom) || 0;
    const yt = Number(yearTo) || 9999;
    const hasYearFilter = !!(yearFrom.trim() || yearTo.trim());
    const out: Track[] = [];
    for (const id of selectedTrackIds) {
      const tr = allTracksMap.get(id);
      if (!tr) continue;
      if (!(tr.previewUrl || tr.deezerId || tr.youtubeId)) continue;
      if (hasYearFilter && (tr.year === null || tr.year < yf || tr.year > yt)) continue;
      out.push(tr);
    }
    return out;
  }, [allTracksMap, selectedTrackIds, yearFrom, yearTo]);

  const go = async () => {
    if (!playablePool.length) {
      toast.error(t('home.noPlayable'));
      return;
    }
    await saveSettings({ clipLength: clip, randomStart });
    start(playablePool, { clipLength: clip, randomStart });
    nav('/play/game');
  };

  const toggleCat = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };

  const featuredStarterIds =
    lang === 'pl'
      ? ['builtin-pl', 'builtin-90s', 'builtin-80s', 'builtin-movies']
      : ['builtin-mix', 'builtin-90s', 'builtin-80s', 'builtin-movies'];
  const featuredStarters = featuredStarterIds
    .map((id) => BUILTIN_CATEGORIES.find((b) => b.id === id))
    .filter((b): b is NonNullable<typeof b> => !!b);

  const isEmpty = categories !== undefined && categories.length === 0;
  const yearSummary = yearFrom || yearTo ? `${yearFrom || '…'}–${yearTo || '…'}` : eraPresets[0].label;

  return (
    <Page brandHeader>
      {/* First-run empty state */}
      {isEmpty && (
        <div className="animate-fade-up flex flex-col items-center gap-5 py-1">
          <div className="flex flex-col items-center text-center">
            <NeonRings size={148} spinning>
              <span className="font-display text-xl font-black tracking-tight text-white">
                SONG<span className="text-neon-pink">STER</span>
              </span>
            </NeonRings>
            <h1 className="font-display mt-2 text-2xl font-extrabold tracking-tight text-white">
              {t('home.welcomeTitle')}
            </h1>
            <p className="mt-1.5 max-w-sm text-sm text-zinc-400">{t('home.welcomeBody')}</p>
          </div>

          <div className="flex w-full flex-col gap-3">
            <Link to="/categories/new" className="btn-primary w-full py-3.5 text-base">
              <ListMusic className="h-5 w-5" />
              {t('home.ctaPlaylists')}
            </Link>

            <div className="grid grid-cols-2 gap-2">
              {featuredStarters.map((b) => (
                <Link
                  key={b.id}
                  to={`/categories/new?builtin=${b.id}`}
                  className="card-panel flex items-center gap-2.5 p-3 transition hover:border-neon-pink/40"
                >
                  <span className="text-xl">{b.emoji}</span>
                  <span className="min-w-0 flex-1 truncate font-display text-sm font-bold text-white">
                    {builtinName(b.id, b.name)}
                  </span>
                </Link>
              ))}
            </div>

            <Link
              to="/scan"
              className="flex items-center justify-center gap-2 rounded-2xl border border-dashed border-white/[0.12] py-2.5 text-sm text-zinc-400 transition hover:border-neon-cyan/40 hover:text-zinc-200"
            >
              <QrCode className="h-4 w-4 text-neon-cyan" />
              {t('home.ctaScan')}
            </Link>
          </div>
        </div>
      )}

      {/* Clean, focused Home / Play view when decks exist */}
      {!!categories?.length && (
        <div className="animate-fade-up flex flex-col gap-5">
          {/* Spinning NeonRings Hero + Instant Start & Options above the fold */}
          <section className="flex flex-col items-center gap-4 pt-1">
            <NeonRings size={136} spinning>
              <div className="flex flex-col items-center text-center">
                <span className="font-display text-xl font-black tracking-tight text-white">
                  SONG<span className="text-neon-pink">STER</span>
                </span>
                <span className="mt-0.5 text-[10px] font-semibold tracking-wider text-zinc-400 uppercase">
                  {t('home.playableCount', { n: playablePool.length })}
                </span>
              </div>
            </NeonRings>

            <div className="flex w-full items-center gap-2">
              <button
                type="button"
                className="btn-primary flex-1 py-3.5 text-base"
                disabled={playablePool.length === 0}
                onClick={go}
              >
                <Play className="h-5 w-5 fill-current" />
                <span>{t('home.startGame')}</span>
              </button>
              <button
                type="button"
                className="btn-ghost shrink-0 flex-col gap-0.5 px-3.5 py-2 text-xs"
                onClick={() => setOptionsOpen(true)}
                aria-label={t('home.playbackOpts')}
              >
                <span className="inline-flex items-center gap-1.5 font-semibold text-white">
                  <SlidersHorizontal className="h-4 w-4 text-neon-cyan" />
                  {t('home.playbackOpts')}
                </span>
                <span className="text-[10px] text-zinc-400">
                  {clip}s · {yearSummary}
                </span>
              </button>
            </div>
          </section>

          {/* Compact Deck Selector */}
          <section className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xs font-bold uppercase tracking-wider text-zinc-400">
                {t('home.mixDecks')}
              </h2>
              <div className="flex items-center gap-2 text-xs font-medium">
                <button
                  type="button"
                  className="text-neon-cyan hover:underline cursor-pointer"
                  onClick={() => setSelected(new Set(categories.map((c) => c.id)))}
                >
                  {t('home.selectAll')}
                </button>
                <span className="text-zinc-600">·</span>
                <button
                  type="button"
                  className="text-zinc-400 hover:text-zinc-200 cursor-pointer"
                  onClick={() => setSelected(new Set())}
                >
                  {t('home.selectClear')}
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              {categories.map((c) => {
                const isSel = selected.has(c.id);
                const b = BUILTIN_CATEGORIES.find((x) => x.id === c.id);
                const displayName = b ? builtinName(b.id, c.name) : c.name;

                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => toggleCat(c.id)}
                    className={`card-panel flex items-center gap-3 px-3.5 py-2.5 text-left transition cursor-pointer ${
                      isSel
                        ? 'border-neon-pink/60 bg-neon-pink/10'
                        : 'hover:border-white/[0.16]'
                    }`}
                  >
                    <span
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition ${
                        isSel
                          ? 'border-neon-pink bg-neon-pink text-white'
                          : 'border-white/[0.18] bg-white/[0.04] text-transparent'
                      }`}
                    >
                      <Check className="h-3.5 w-3.5 stroke-[3]" />
                    </span>
                    <span className="flex min-w-0 flex-1 items-center gap-1.5 text-sm font-semibold text-white">
                      {b ? <span>{b.emoji}</span> : <Sparkles className="h-3.5 w-3.5 shrink-0 text-neon-purple" />}
                      <span className="truncate">{displayName}</span>
                    </span>
                    <span className="shrink-0 text-xs font-medium tabular-nums text-zinc-400">
                      {c.trackIds.length}
                    </span>
                  </button>
                );
              })}

              <Link
                to="/categories/new"
                className="mt-1 flex items-center justify-center gap-1.5 rounded-2xl border border-dashed border-white/[0.12] py-2.5 text-xs font-medium text-zinc-400 transition hover:border-neon-pink/40 hover:text-zinc-200"
              >
                <Plus className="h-3.5 w-3.5 text-neon-pink" />
                {t('home.createMore')}
              </Link>
            </div>
          </section>

          {/* Game Options Sheet (keeps Home ultra clean & uncluttered) */}
          <BottomSheet open={optionsOpen} onClose={() => setOptionsOpen(false)} title={t('home.playbackOpts')}>
            <div className="flex flex-col gap-5">
              <label className="flex flex-col gap-2.5">
                <span className="flex items-center justify-between text-sm">
                  <span className="flex items-center gap-2 font-medium text-zinc-200">
                    <Clock className="h-4 w-4 text-neon-cyan" />
                    {t('home.clipLength')}
                  </span>
                  <span className="rounded-lg bg-neon-cyan/15 px-2 py-0.5 font-display text-xs font-bold tabular-nums text-neon-cyan">
                    {clip} s
                  </span>
                </span>
                <input
                  type="range"
                  min={5}
                  max={30}
                  step={5}
                  value={clip}
                  onChange={(e) => setClip(Number(e.target.value))}
                  style={{ '--slider-accent': '#22d3ee' } as React.CSSProperties}
                />
              </label>

              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-sm font-medium text-zinc-200">
                    <Shuffle className="h-4 w-4 text-neon-purple" />
                    {t('home.randomStart')}
                  </div>
                  <p className="mt-0.5 text-xs text-zinc-500">{t('home.randomStartHint')}</p>
                </div>
                <Toggle checked={randomStart} onChange={setRandomStart} accent="cyan" />
              </div>

              <div className="flex flex-col gap-2.5 border-t border-white/[0.06] pt-4 text-sm">
                <div className="flex items-center gap-2">
                  <span className="flex-1 font-medium text-zinc-200">{t('home.yearRange')}</span>
                  <input
                    className="input w-20 py-1.5 text-center tabular-nums"
                    inputMode="numeric"
                    placeholder={t('home.yearFrom')}
                    value={yearFrom}
                    onChange={(e) => setYearFrom(e.target.value)}
                  />
                  <span className="text-zinc-500">–</span>
                  <input
                    className="input w-20 py-1.5 text-center tabular-nums"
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
                        className={`rounded-full border px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                          active
                            ? 'border-neon-cyan bg-neon-cyan/15 text-neon-cyan'
                            : 'border-white/[0.09] bg-white/[0.03] text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {era.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </BottomSheet>
        </div>
      )}
    </Page>
  );
}
