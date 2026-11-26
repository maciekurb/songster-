import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CheckCircle2, ChevronRight, ListMusic, Play, Plus, Sparkles, Upload } from 'lucide-react';
import { useFeedback } from '../components/Feedback';
import { DecadeBar, Page } from '../components/ui';
import { BUILTIN_CATEGORIES } from '../data/builtinCategories';
import { db, getSettings, type Category, type Track } from '../db/schema';
import { useI18n } from '../lib/i18n';
import { importCategoryJson } from '../services/share';
import { useGame } from '../store/game';

const PACK_ACCENTS = [
  'from-orange-500/20 to-amber-500/5 border-orange-400/25',
  'from-yellow-500/20 to-lime-500/5 border-yellow-400/25',
  'from-pink-500/20 to-rose-500/5 border-pink-400/25',
  'from-purple-500/20 to-indigo-500/5 border-purple-400/25',
  'from-blue-500/20 to-cyan-500/5 border-blue-400/25',
  'from-cyan-500/20 to-teal-500/5 border-cyan-400/25',
];

export default function Categories() {
  const nav = useNavigate();
  const { t, builtinName } = useI18n();
  const { toast } = useFeedback();
  const start = useGame((s) => s.start);

  const categories = useLiveQuery(() => db.categories.orderBy('createdAt').reverse().toArray(), []);
  const allTrackIds = useMemo(() => {
    const s = new Set<string>();
    categories?.forEach((c) => c.trackIds.forEach((id) => s.add(id)));
    return [...s];
  }, [categories]);

  const tracksMap = useLiveQuery(async () => {
    if (!allTrackIds.length) return new Map<string, Track>();
    const rows = await db.tracks.bulkGet(allTrackIds);
    const map = new Map<string, Track>();
    for (const r of rows) if (r) map.set(r.id, r);
    return map;
  }, [allTrackIds]);

  const file = useRef<HTMLInputElement>(null);
  const builtMap = useMemo(() => new Map(categories?.map((c) => [c.id, c]) ?? []), [categories]);
  const mine = useMemo(() => categories?.filter((c) => !c.builtIn) ?? [], [categories]);

  const onImport = async (f: File | undefined) => {
    if (!f) return;
    try {
      const cat = await importCategoryJson(await f.text());
      toast.success(t('decks.importOk', { name: cat.name }));
      nav(`/categories/${cat.id}`);
    } catch (e) {
      toast.error(t('decks.importFail', { err: e instanceof Error ? e.message : String(e) }));
    } finally {
      if (file.current) file.current.value = '';
    }
  };

  const quickPlay = async (e: React.MouseEvent, cat: Category) => {
    e.preventDefault();
    e.stopPropagation();
    const list = (await db.tracks.bulkGet(cat.trackIds)).filter(
      (tr): tr is Track => !!tr && !!(tr.previewUrl || tr.deezerId || tr.youtubeId),
    );
    if (!list.length) {
      toast.error(t('home.noPlayable'));
      return;
    }
    const s = await getSettings();
    start(list, { clipLength: s.clipLength, randomStart: s.randomStart });
    nav('/play/game');
  };

  return (
    <Page
      brandHeader
      wide
      actions={
        <Link to="/categories/new" className="btn-primary h-9 rounded-xl px-3 py-0 text-xs">
          <Plus className="h-4 w-4" />
          <span className="hidden sm:inline">{t('decks.new')}</span>
        </Link>
      }
    >
      <div className="animate-fade-up flex flex-col gap-6">
        {/* Primary Search & Merge CTA — right at the top of Decks */}
        <section>
          <Link
            to="/categories/new"
            className="btn-primary flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left"
          >
            <span className="flex min-w-0 items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-black/20">
                <ListMusic className="h-5 w-5" />
              </span>
              <span className="min-w-0">
                <span className="font-display block truncate text-sm font-extrabold sm:text-base">
                  {t('decks.createTile')}
                </span>
                <span className="block truncate text-xs font-normal text-white/80">
                  {t('create.tabPlaylistsSub')}
                </span>
              </span>
            </span>
            <ChevronRight className="h-5 w-5 shrink-0" />
          </Link>
        </section>

        {/* Built-in Starter Packs */}
        <section>
          <h2 className="font-display mb-3 text-sm font-bold uppercase tracking-wider text-zinc-400">
            {t('decks.builtin')}
          </h2>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
            {BUILTIN_CATEGORIES.map((b, idx) => {
              const builtCat = builtMap.get(b.id);
              const accent = PACK_ACCENTS[idx % PACK_ACCENTS.length];
              const years = builtCat ? builtCat.trackIds.map((id) => tracksMap?.get(id)?.year ?? null) : [];
              return (
                <Link
                  key={b.id}
                  to={builtCat ? `/categories/${b.id}` : `/categories/new?builtin=${b.id}`}
                  className={`group relative flex flex-col justify-between gap-2.5 overflow-hidden rounded-2xl border bg-gradient-to-br p-3 transition hover:brightness-110 ${accent}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-2xl">{b.emoji}</span>
                    {builtCat ? (
                      <button
                        type="button"
                        onClick={(e) => quickPlay(e, builtCat)}
                        aria-label={t('decks.quickPlay')}
                        className="flex h-8 w-8 items-center justify-center rounded-xl bg-black/40 text-white transition hover:bg-neon-pink cursor-pointer"
                      >
                        <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
                      </button>
                    ) : (
                      <ChevronRight className="h-4 w-4 text-white/40 transition group-hover:translate-x-0.5 group-hover:text-white/80" />
                    )}
                  </div>

                  <div className="flex flex-col gap-1">
                    <span className="font-display text-sm font-bold leading-snug text-white">
                      {builtinName(b.id, b.name)}
                    </span>
                    {builtCat ? (
                      <>
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-300">
                          <CheckCircle2 className="h-3 w-3" />
                          {t('decks.songs', { n: builtCat.trackIds.length })}
                        </span>
                        <DecadeBar years={years} />
                      </>
                    ) : (
                      <span className="text-[11px] text-zinc-300/75">{t('decks.tapBuild')}</span>
                    )}
                  </div>
                </Link>
              );
            })}
          </div>
        </section>

        {/* Your Custom Decks */}
        <section>
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-bold uppercase tracking-wider text-zinc-400">
              {t('decks.yours')}
            </h2>
            <button
              type="button"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 transition hover:text-neon-cyan cursor-pointer"
              onClick={() => file.current?.click()}
            >
              <Upload className="h-3.5 w-3.5" />
              {t('decks.importJson')}
            </button>
            <input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => onImport(e.target.files?.[0])} />
          </div>

          {mine.length === 0 ? (
            <div className="card-panel flex flex-col items-center gap-3 p-6 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-neon-pink/15 text-neon-pink ring-1 ring-neon-pink/30">
                <ListMusic className="h-6 w-6" />
              </div>
              <div>
                <h3 className="font-display text-base font-bold text-white">{t('decks.emptyTitle')}</h3>
                <p className="mt-1 max-w-md text-xs leading-relaxed text-zinc-400">{t('decks.emptyBody')}</p>
              </div>
              <Link to="/categories/new" className="btn-primary mt-1 px-5 py-2.5 text-sm">
                <Plus className="h-4 w-4" />
                {t('decks.createTile')}
              </Link>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {mine.map((c) => {
                const years = c.trackIds.map((id) => tracksMap?.get(id)?.year ?? null);
                const isPlaylists = c.query?.startsWith('deezer:');
                return (
                  <Link
                    key={c.id}
                    to={`/categories/${c.id}`}
                    className="card-panel group flex flex-col gap-3 p-4 transition hover:border-neon-pink/40"
                  >
                    <div className="flex items-start gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-neon-pink/25 to-neon-purple/25 text-neon-pink ring-1 ring-white/10">
                        {isPlaylists ? <ListMusic className="h-5 w-5" /> : <Sparkles className="h-5 w-5 text-neon-purple" />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="font-display truncate text-base font-bold text-white group-hover:text-neon-pink transition-colors">
                          {c.name}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-zinc-400">
                          <span className="tabular-nums">{t('decks.songs', { n: c.trackIds.length })}</span>
                          {isPlaylists && (
                            <span className="rounded-full bg-neon-pink/15 px-2 py-0.5 text-[10px] font-semibold text-pink-300">
                              {t('decks.playlistsTag')}
                            </span>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => quickPlay(e, c)}
                        aria-label={t('decks.quickPlay')}
                        title={t('decks.quickPlay')}
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-neon-pink to-neon-purple text-white shadow-md transition hover:scale-105 active:scale-95 cursor-pointer"
                      >
                        <Play className="ml-0.5 h-4 w-4 fill-current" />
                      </button>
                    </div>
                    <DecadeBar years={years} />
                  </Link>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </Page>
  );
}
