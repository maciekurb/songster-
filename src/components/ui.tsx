import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, Disc3, Layers, Play, Printer, QrCode, Settings, X } from 'lucide-react';
import type { Track } from '../db/schema';
import { useI18n } from '../lib/i18n';
import { decadeColor } from '../lib/year';

export function LangPill() {
  const { lang, setLang } = useI18n();
  return (
    <button
      type="button"
      onClick={() => setLang(lang === 'en' ? 'pl' : 'en')}
      className="inline-flex h-9 items-center gap-1 rounded-xl border border-white/[0.09] bg-white/[0.05] px-2.5 text-xs font-bold tracking-wide text-zinc-200 transition hover:bg-white/[0.1] active:scale-95 cursor-pointer"
      title={lang === 'en' ? 'Zmień język na polski' : 'Switch language to English'}
      aria-label={lang === 'en' ? 'Switch language to Polish' : 'Switch language to English'}
    >
      <span className={lang === 'en' ? 'text-neon-cyan' : 'text-zinc-500'}>EN</span>
      <span className="text-zinc-600">/</span>
      <span className={lang === 'pl' ? 'text-neon-pink' : 'text-zinc-500'}>PL</span>
    </button>
  );
}

export function BrandHeader({ actions, wide = false }: { actions?: ReactNode; wide?: boolean }) {
  const { t } = useI18n();
  return (
    <header className="fixed inset-x-0 top-0 z-40 border-b border-white/[0.08] bg-ink">
      <div className={`mx-auto flex items-center justify-between gap-3 px-4 py-2.5 sm:px-5 ${wide ? 'max-w-5xl' : 'max-w-xl'}`}>
        <Link to="/" className="group flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-white/[0.05] ring-1 ring-white/[0.08]">
            <Disc3 className="h-4 w-4 text-neon-pink transition-transform duration-500 group-hover:rotate-90" />
          </div>
          <span className="font-display text-lg font-extrabold tracking-tight text-white">
            SONG<span className="bg-gradient-to-r from-neon-pink to-neon-purple bg-clip-text text-transparent">STER</span>
          </span>
        </Link>
        <div className="flex items-center gap-2">
          {actions}
          <LangPill />
          <Link to="/settings" aria-label={t('nav.settings')} className="btn-icon h-9 w-9">
            <Settings className="h-4 w-4" />
          </Link>
        </div>
      </div>
    </header>
  );
}

export function BottomNav() {
  const { t } = useI18n();
  const { pathname } = useLocation();
  const items = [
    { to: '/', label: t('nav.play'), icon: Play, active: pathname === '/' || pathname === '/play' },
    { to: '/scan', label: t('nav.scan'), icon: QrCode, active: pathname === '/scan' },
    { to: '/categories', label: t('nav.decks'), icon: Layers, active: pathname.startsWith('/categories') },
    { to: '/print', label: t('nav.print'), icon: Printer, active: pathname === '/print' },
  ];

  return (
    <nav
      aria-label="Primary navigation"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-white/[0.08] bg-ink px-3 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
    >
      <div className="mx-auto grid w-full max-w-md grid-cols-4 gap-1">
        {items.map(({ to, label, icon: Icon, active }) => (
          <NavLink
            key={to}
            to={to}
            className={`relative flex flex-col items-center justify-center gap-0.5 rounded-2xl py-1.5 text-[11px] font-semibold transition-all ${
              active
                ? 'bg-white/[0.08] text-white'
                : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
            }`}
          >
            <Icon className={`h-[18px] w-[18px] transition-transform ${active ? 'scale-105 text-neon-pink' : ''}`} />
            <span>{label}</span>
          </NavLink>
        ))}
      </div>
    </nav>
  );
}

export function Page({
  title,
  subtitle,
  back = '/',
  children,
  actions,
  wide = false,
  hideNav = false,
  brandHeader = false,
  lockViewport = false,
}: {
  title?: string;
  subtitle?: string;
  back?: string | null;
  children: ReactNode;
  actions?: ReactNode;
  wide?: boolean;
  hideNav?: boolean;
  brandHeader?: boolean;
  lockViewport?: boolean;
}) {
  const nav = useNavigate();
  const { t } = useI18n();

  return (
    <div className={`relative bg-ink ${lockViewport ? 'h-dvh overflow-hidden' : 'min-h-dvh overflow-x-clip'}`}>
      {brandHeader ? (
        <BrandHeader actions={actions} wide={wide} />
      ) : (
        <header className="fixed inset-x-0 top-0 z-40 border-b border-white/[0.08] bg-ink">
          <div className={`mx-auto flex items-center gap-2.5 px-4 py-2.5 sm:px-5 ${wide ? 'max-w-5xl' : 'max-w-xl'}`}>
            {back !== null && (
              <button
                type="button"
                aria-label={t('nav.back')}
                className="btn-icon h-9 w-9 shrink-0"
                onClick={() => (window.history.length > 1 ? nav(-1) : nav(back))}
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <div className="min-w-0 flex-1">
              {title && <h1 className="font-display truncate text-lg font-bold tracking-tight text-white">{title}</h1>}
              {subtitle && <p className="truncate text-xs text-zinc-400">{subtitle}</p>}
            </div>
            {actions}
          </div>
        </header>
      )}

      <div
        className={`relative z-10 mx-auto flex flex-col px-4 ${
          lockViewport
            ? 'h-full pt-[3.85rem] pb-3'
            : hideNav
              ? 'min-h-dvh pt-[4.35rem] pb-10'
              : 'min-h-dvh pt-[4.35rem] pb-24'
        } ${wide ? 'max-w-5xl' : 'max-w-xl'}`}
      >
        <main className={`flex flex-1 flex-col ${lockViewport ? 'min-h-0' : ''}`}>{children}</main>
      </div>

      {!hideNav && <BottomNav />}
    </div>
  );
}

export function NeonRings({
  size = 260,
  fluid = false,
  spinning = true,
  children,
}: {
  size?: number;
  fluid?: boolean;
  spinning?: boolean;
  children?: ReactNode;
}) {
  const rings = [
    { r: 46, c: '#ff2e88', d: '195 94', o: 0, cls: 'spin-a', w: 1.7 },
    { r: 40.5, c: '#22d3ee', d: '145 110', o: 95, cls: 'spin-b', w: 1.5 },
    { r: 35, c: '#facc15', d: '115 105', o: 40, cls: 'spin-c', w: 1.4 },
    { r: 29.5, c: '#a855f7', d: '95 92', o: 130, cls: 'spin-a', w: 1.4 },
    { r: 24, c: '#fb923c', d: '66 85', o: 60, cls: 'spin-b', w: 1.3 },
  ];
  return (
    <div
      className={`relative ${spinning ? '' : 'paused'} ${fluid ? 'h-full w-full' : ''}`}
      style={fluid ? undefined : { width: size, height: size }}
    >
      <svg
        viewBox="0 0 100 100"
        className="absolute inset-0 h-full w-full"
        style={{ filter: 'drop-shadow(0 0 6px rgba(255,46,136,0.45))' }}
      >
        <circle cx="50" cy="50" r="48.5" fill="none" stroke="rgba(255,255,255,0.05)" strokeWidth="0.4" />
        <circle cx="50" cy="50" r="38" fill="none" stroke="rgba(255,255,255,0.04)" strokeWidth="0.35" />
        <circle cx="50" cy="50" r="27" fill="none" stroke="rgba(255,255,255,0.04)" strokeWidth="0.35" />
        {rings.map((g, i) => (
          <circle
            key={i}
            className={g.cls}
            cx="50"
            cy="50"
            r={g.r}
            fill="none"
            stroke={g.c}
            strokeWidth={g.w}
            strokeLinecap="round"
            strokeDasharray={g.d}
            strokeDashoffset={g.o}
          />
        ))}
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">{children}</div>
    </div>
  );
}

export function Equalizer({ playing, size = 'md' }: { playing: boolean; size?: 'sm' | 'md' }) {
  const h = size === 'sm' ? 'h-3.5' : 'h-5';
  const w = size === 'sm' ? 'w-0.5' : 'w-1';
  const colors = ['bg-neon-pink', 'bg-neon-purple', 'bg-neon-cyan', 'bg-neon-yellow', 'bg-neon-pink'];
  return (
    <div className={`inline-flex items-end gap-0.5 ${h}`} aria-hidden="true">
      {colors.map((c, i) => (
        <span
          key={i}
          className={`${w} h-full rounded-full ${c} transition-all duration-300 ${
            playing ? `eq-bar eq-bar-${i + 1}` : 'scale-y-[0.22] opacity-50'
          }`}
        />
      ))}
    </div>
  );
}

export function ProgressRing({
  progress,
  size = 76,
  active = false,
  children,
}: {
  progress: number;
  size?: number;
  active?: boolean;
  children?: ReactNode;
}) {
  const r = 31;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg viewBox="0 0 72 72" className="absolute inset-0 -rotate-90">
        <defs>
          <linearGradient id="ringGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#ff2e88" />
            <stop offset="55%" stopColor="#a855f7" />
            <stop offset="100%" stopColor="#22d3ee" />
          </linearGradient>
        </defs>
        <circle cx="36" cy="36" r={r} fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="4.5" />
        <circle
          cx="36"
          cy="36"
          r={r}
          fill="none"
          stroke={active ? 'url(#ringGrad)' : '#22d3ee'}
          strokeWidth="4.5"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - Math.max(0, Math.min(1, progress)))}
          style={{ transition: 'stroke-dashoffset 120ms linear', filter: active ? 'drop-shadow(0 0 4px rgba(34,211,238,0.6))' : undefined }}
        />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">{children}</div>
    </div>
  );
}

export function DecadeBar({ years, showLegend = false }: { years: (number | null)[]; showLegend?: boolean }) {
  const counts = new Map<number, number>();
  for (const y of years) {
    if (!y) continue;
    const d = Math.floor(y / 10) * 10;
    counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  const entries = [...counts.entries()].sort((a, b) => a[0] - b[0]);
  const total = entries.reduce((sum, [, n]) => sum + n, 0);
  if (!total) return null;

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]">
        {entries.map(([dec, count]) => (
          <div
            key={dec}
            title={`${dec}s: ${count}`}
            style={{ width: `${(count / total) * 100}%`, backgroundColor: decadeColor(dec) }}
            className="h-full first:rounded-l-full last:rounded-r-full"
          />
        ))}
      </div>
      {showLegend && (
        <div className="flex flex-wrap gap-x-2.5 gap-y-1 text-[11px] text-zinc-400">
          {entries.map(([dec, count]) => (
            <span key={dec} className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: decadeColor(dec) }} />
              <span className="font-medium text-zinc-300">{String(dec).slice(2)}s</span>
              <span className="text-zinc-500">{count}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** The revealed side of a card: artist / giant year / title + optional cover thumbnail, colored by decade. */
export function CardBackFace({ track }: { track: Pick<Track, 'artist' | 'title' | 'year' | 'work' | 'coverUrl' | 'yearUncertain'> }) {
  const { t } = useI18n();
  const base = decadeColor(track.year);

  return (
    <div
      className="relative flex h-full w-full flex-col items-center justify-between overflow-hidden rounded-[1.75rem] p-5 text-center text-black shadow-[0_20px_50px_-14px_rgba(0,0,0,0.85)] ring-1 ring-white/25"
      style={{
        background: `linear-gradient(155deg, ${base} 0%, ${base}dd 65%, rgba(0,0,0,0.28) 100%), ${base}`,
      }}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{ background: 'radial-gradient(circle at 20% 10%, rgba(255,255,255,0.34), transparent 52%)' }}
      />

      <div className="relative z-10 flex w-full items-center justify-center gap-2">
        {track.coverUrl && (
          <img
            src={track.coverUrl}
            alt=""
            onError={(e) => {
              e.currentTarget.style.display = 'none';
            }}
            className="h-10 w-10 shrink-0 rounded-xl object-cover shadow-md ring-2 ring-black/15"
          />
        )}
        <div className={`min-w-0 font-display text-base font-extrabold leading-tight line-clamp-2 sm:text-lg ${track.coverUrl ? 'text-left' : 'text-center'}`}>
          {track.artist}
        </div>
      </div>

      <div className="relative z-10 flex flex-col items-center">
        <div className="font-display text-[clamp(3.4rem,13vw,4.9rem)] leading-none font-black tracking-tighter drop-shadow-[0_2px_0_rgba(255,255,255,0.22)]">
          {track.year ?? '????'}
        </div>
        {track.yearUncertain && (
          <div className="mt-1 rounded-full bg-black/15 px-2.5 py-0.5 text-[10px] font-bold tracking-wide uppercase">
            {t('play.yearUncertain')}
          </div>
        )}
      </div>

      <div className="relative z-10 w-full">
        <div className="text-sm font-bold italic leading-snug line-clamp-2 sm:text-base">{track.title}</div>
        {track.work && (
          <div className="mt-1 inline-block max-w-full truncate rounded-full bg-black/15 px-2.5 py-0.5 text-[11px] font-semibold">
            {track.work}
          </div>
        )}
      </div>
    </div>
  );
}

export function FlipCard({
  flipped,
  onFlip,
  front,
  back,
}: {
  flipped: boolean;
  onFlip: () => void;
  front: ReactNode;
  back: ReactNode;
}) {
  const { t } = useI18n();
  const trigger = () => {
    navigator.vibrate?.(18);
    onFlip();
  };
  return (
    <div
      className="flip mx-auto aspect-square w-[min(78vw,310px,41dvh)] cursor-pointer select-none"
      onClick={trigger}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          trigger();
        }
      }}
      aria-label={flipped ? t('play.hideAria') : t('play.revealAria')}
    >
      <div className={`flip-inner relative h-full w-full ${flipped ? 'flipped' : ''}`}>
        <div className="flip-face absolute inset-0">{front}</div>
        <div className="flip-face flip-back absolute inset-0">{back}</div>
      </div>
    </div>
  );
}

export function BottomSheet({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  const { t } = useI18n();
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (!open) return null;
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="glass-bar animate-sheet-up flex max-h-[82dvh] w-full max-w-lg flex-col rounded-t-3xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-3.5">
          <h2 className="font-display text-base font-bold text-white">{title}</h2>
          <button type="button" onClick={onClose} aria-label={t('common.close')} className="btn-icon h-8 w-8">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="overflow-y-auto overscroll-contain p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

export function Toggle({
  checked,
  onChange,
  accent = 'pink',
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  accent?: 'pink' | 'cyan' | 'yellow';
}) {
  const onBg =
    accent === 'cyan'
      ? 'bg-neon-cyan shadow-[0_0_16px_-4px_rgba(34,211,238,0.8)]'
      : accent === 'yellow'
        ? 'bg-neon-yellow shadow-[0_0_16px_-4px_rgba(250,204,21,0.8)]'
        : 'bg-gradient-to-r from-neon-pink to-neon-purple shadow-[0_0_16px_-4px_rgba(255,46,136,0.8)]';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full p-1 transition-colors duration-200 ${
        checked ? onBg : 'bg-white/[0.12]'
      }`}
    >
      <span
        className={`h-5 w-5 rounded-full bg-white shadow transition-transform duration-200 ${
          checked ? 'translate-x-5' : 'translate-x-0'
        }`}
      />
    </button>
  );
}

export function Bar({ value, total }: { value: number; total: number }) {
  const pct = total > 0 ? Math.min(100, Math.max(4, (value / total) * 100)) : 25;
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.08]">
      <div
        className="h-full rounded-full bg-gradient-to-r from-neon-pink via-neon-purple to-neon-cyan transition-all duration-300"
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

export function formatBytes(n: number): string {
  if (n > 1e9) return `${(n / 1e9).toFixed(2)} GB`;
  if (n > 1e6) return `${(n / 1e6).toFixed(0)} MB`;
  return `${(n / 1e3).toFixed(0)} kB`;
}
