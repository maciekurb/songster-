import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Database,
  FileSearch,
  Globe,
  HardDrive,
  Loader2,
  ShieldCheck,
  Shuffle,
  Sliders,
  Trash2,
  WifiOff,
} from 'lucide-react';
import { useFeedback } from '../components/Feedback';
import { Page, Toggle, formatBytes } from '../components/ui';
import { db, getSettings, saveSettings, type Settings as S } from '../db/schema';
import { useI18n } from '../lib/i18n';
import { requestPersistentStorage, usePwaState } from '../lib/pwa';
import { mbIndex, type MbIndexManifest } from '../sources/mbLocal';

export default function Settings() {
  const { lang, setLang, t } = useI18n();
  const { toast } = useFeedback();
  const pwa = usePwaState();
  const [s, setS] = useState<S | null>(null);
  const [storage, setStorage] = useState<{ usage: number; quota: number } | null>(null);
  const [index, setIndex] = useState<MbIndexManifest | null | undefined>(undefined);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const refresh = async () => {
    const [cur, est] = await Promise.all([
      getSettings(),
      navigator.storage?.estimate?.().catch(() => null) ?? Promise.resolve(null),
    ]);
    setS(cur);
    setStorage(est ? { usage: est.usage ?? 0, quota: est.quota ?? 0 } : null);
  };

  useEffect(() => {
    refresh();
    mbIndex().then(setIndex);
  }, []);

  const update = async (patch: Partial<S>) => {
    await saveSettings(patch);
    setS(await getSettings());
  };

  if (!s) return <Page title={t('settings.title')}>{null}</Page>;

  return (
    <Page title={t('settings.title')} back="/">
      <div className="animate-fade-up flex flex-col gap-4">
        {/* Language */}
        <section className="card-panel flex flex-col gap-3 p-4">
          <div className="flex items-center gap-2 font-display text-sm font-bold text-white">
            <Globe className="h-4 w-4 text-neon-cyan" />
            {t('settings.languageSection')}
          </div>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                { id: 'en', label: 'English' },
                { id: 'pl', label: 'Polski' },
              ] as const
            ).map((opt) => {
              const active = lang === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setLang(opt.id)}
                  className={`rounded-xl border px-3 py-2.5 text-sm font-semibold transition cursor-pointer ${
                    active
                      ? 'border-neon-pink/60 bg-neon-pink/15 text-white'
                      : 'border-white/[0.08] bg-white/[0.03] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </section>

        {/* Playback Defaults */}
        <section className="card-panel flex flex-col gap-4 p-4">
          <div className="flex items-center gap-2 font-display text-sm font-bold text-white">
            <Clock className="h-4 w-4 text-neon-pink" />
            {t('settings.playbackSection')}
          </div>

          <label className="flex flex-col gap-2 text-sm">
            <span className="flex items-center justify-between">
              <span className="text-zinc-300">{t('home.clipLength')}</span>
              <span className="rounded-md bg-neon-cyan/15 px-2 py-0.5 font-display text-xs font-bold tabular-nums text-neon-cyan">
                {s.clipLength} s
              </span>
            </span>
            <input
              type="range"
              min={5}
              max={30}
              step={5}
              value={s.clipLength}
              onChange={(e) => update({ clipLength: Number(e.target.value) })}
              style={{ '--slider-accent': '#22d3ee' } as React.CSSProperties}
            />
          </label>

          <div className="flex items-center justify-between gap-3 text-sm">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-zinc-200">
                <Shuffle className="h-3.5 w-3.5 text-neon-purple" />
                {t('home.randomStart')}
              </div>
              <p className="text-xs text-zinc-500">{t('home.randomStartHint')}</p>
            </div>
            <Toggle checked={s.randomStart} onChange={(v) => update({ randomStart: v })} accent="cyan" />
          </div>
        </section>

        {/* Collapsible Sources & Advanced */}
        <section className="card-panel overflow-hidden">
          <button
            type="button"
            onClick={() => setAdvancedOpen((v) => !v)}
            className="flex w-full items-center justify-between gap-3 p-4 text-left transition hover:bg-white/[0.03] cursor-pointer"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Sliders className="h-4 w-4 shrink-0 text-neon-purple" />
              <div className="min-w-0">
                <div className="font-display text-sm font-bold text-white">{t('settings.advancedSection')}</div>
                <div className="truncate text-xs text-zinc-500">{t('settings.advancedSub')}</div>
              </div>
            </div>
            {advancedOpen ? (
              <ChevronUp className="h-4 w-4 shrink-0 text-zinc-400" />
            ) : (
              <ChevronDown className="h-4 w-4 shrink-0 text-zinc-400" />
            )}
          </button>

          {advancedOpen && (
            <div className="flex flex-col gap-4 border-t border-white/[0.07] p-4 text-sm">
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-zinc-300">{t('settings.wikiLang')}</span>
                <select className="input text-sm" value={s.wikiLang} onChange={(e) => update({ wikiLang: e.target.value })}>
                  {['en', 'pl', 'de', 'fr', 'es', 'it', 'sv', 'cs', 'uk'].map((l) => (
                    <option key={l} value={l}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-zinc-300">{t('settings.searxng')}</span>
                <input
                  className="input text-sm"
                  placeholder="https://searx.example.org"
                  value={s.searxngUrl}
                  onChange={(e) => setS({ ...s, searxngUrl: e.target.value })}
                  onBlur={() => update({ searxngUrl: s.searxngUrl.trim() })}
                />
                <span className="text-xs text-zinc-500">{t('settings.searxngHint')}</span>
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-zinc-300">{t('settings.ytKey')}</span>
                <input
                  className="input text-sm"
                  type="password"
                  autoComplete="off"
                  placeholder="AIza…"
                  value={s.youtubeApiKey}
                  onChange={(e) => setS({ ...s, youtubeApiKey: e.target.value })}
                  onBlur={() => update({ youtubeApiKey: s.youtubeApiKey.trim() })}
                />
                <span className="text-xs text-zinc-500">{t('settings.ytHint')}</span>
              </label>

              <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] p-3">
                <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                  <Database className="h-3.5 w-3.5 text-neon-yellow" />
                  {t('settings.mbIndex')}
                </div>
                {index === undefined ? (
                  <p className="text-xs text-zinc-500">{t('settings.mbChecking')}</p>
                ) : index ? (
                  <p className="flex items-start gap-1.5 text-xs leading-relaxed text-emerald-300">
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>
                      {t('settings.mbReady', {
                        date: index.built,
                        songs: index.songs.toLocaleString(),
                        st: index.soundtracks.toLocaleString(),
                        comp: index.composers.toLocaleString(),
                      })}
                    </span>
                  </p>
                ) : (
                  <p className="text-xs leading-relaxed text-zinc-400">{t('settings.mbMissing')}</p>
                )}
              </div>
            </div>
          )}
        </section>

        {/* Storage & Build Logs */}
        <section className="card-panel flex flex-col gap-3 p-4 text-sm">
          <div className="flex items-center gap-2 font-display text-sm font-bold text-white">
            <HardDrive className="h-4 w-4 text-zinc-400" />
            {t('settings.storageSection')}
          </div>

          <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] p-3">
            <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
              <WifiOff className="h-3.5 w-3.5 text-neon-cyan" />
              {t('settings.offlineTitle')}
            </div>

            {pwa.status === 'ready' ? (
              <div className="flex flex-col gap-2">
                <p className="flex items-start gap-1.5 text-xs leading-relaxed text-emerald-300">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{t('settings.offlineReady', { n: pwa.cachedAssets })}</span>
                </p>
                <p className="text-xs leading-relaxed text-zinc-400">{t('settings.offlineReadySub')}</p>
              </div>
            ) : pwa.status === 'checking' ? (
              <p className="flex items-center gap-1.5 text-xs text-zinc-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-neon-cyan" />
                <span>{t('settings.offlineChecking')}</span>
              </p>
            ) : pwa.status === 'dev' ? (
              <p className="text-xs leading-relaxed text-zinc-400">{t('settings.offlineDev')}</p>
            ) : pwa.status === 'unsupported' ? (
              <p className="flex items-start gap-1.5 text-xs leading-relaxed text-neon-orange">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{t('settings.offlineUnsupported')}</span>
              </p>
            ) : (
              <p className="flex items-start gap-1.5 text-xs leading-relaxed text-neon-orange">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{t('settings.offlineError', { err: pwa.error ?? 'unknown' })}</span>
              </p>
            )}

            {pwa.persisted === true ? (
              <p className="mt-2 flex items-start gap-1.5 border-t border-white/[0.06] pt-2 text-xs leading-relaxed text-emerald-300/90">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{t('settings.storagePersisted')}</span>
              </p>
            ) : pwa.persisted === false ? (
              <div className="mt-2 flex flex-col gap-2 border-t border-white/[0.06] pt-2">
                <p className="text-xs leading-relaxed text-zinc-400">{t('settings.storageBestEffort')}</p>
                <button
                  type="button"
                  className="btn-ghost self-start px-3 py-1.5 text-xs"
                  onClick={() => void requestPersistentStorage().then(refresh)}
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-neon-cyan" />
                  {t('settings.storageProtectBtn')}
                </button>
              </div>
            ) : null}
          </div>

          <Link
            to="/logs"
            className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-white/[0.03] p-3 transition hover:border-white/[0.16] hover:bg-white/[0.06]"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <FileSearch className="h-4 w-4 shrink-0 text-neon-cyan" />
              <div className="min-w-0">
                <span className="block text-sm font-semibold text-white">{t('settings.buildLogs')}</span>
                <span className="block truncate text-xs text-zinc-500">{t('settings.buildLogsSub')}</span>
              </div>
            </div>
            <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500" />
          </Link>

          {storage && (
            <p className="text-xs text-zinc-400">
              {t('settings.storageUsage', { used: formatBytes(storage.usage), quota: formatBytes(storage.quota) })}
            </p>
          )}

          <button
            type="button"
            className="btn-ghost py-2.5 text-sm"
            onClick={async () => {
              await db.cache.clear();
              toast.success(t('settings.cacheCleared'));
              refresh();
            }}
          >
            <Trash2 className="h-4 w-4 text-zinc-400" />
            {t('settings.clearCache')}
          </button>
        </section>

        <p className="pt-2 text-center text-xs text-zinc-600">{t('settings.credits')}</p>
      </div>
    </Page>
  );
}
