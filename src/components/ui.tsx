import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { Track } from '../db/schema';
import { decadeColor } from '../lib/year';

export function Page({ title, back = '/', children, actions }: { title: string; back?: string | null; children: ReactNode; actions?: ReactNode }) {
  const nav = useNavigate();
  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col px-4 pb-10">
      <header className="sticky top-0 z-20 -mx-4 mb-4 flex items-center gap-2 bg-ink/90 px-4 py-3 backdrop-blur">
        {back !== null && (
          <button aria-label="Back" className="rounded-full p-2 text-xl text-zinc-300 hover:bg-panel2" onClick={() => (window.history.length > 1 ? nav(-1) : nav(back))}>
            ←
          </button>
        )}
        <h1 className="flex-1 truncate text-lg font-bold">{title}</h1>
        {actions}
      </header>
      {children}
    </div>
  );
}

export function NeonRings({ size = 260, spinning = true, children }: { size?: number; spinning?: boolean; children?: ReactNode }) {
  const rings = [
    { r: 46, c: '#ff2e88', d: '200 90', o: 0, cls: 'spin-a' },
    { r: 41, c: '#22d3ee', d: '150 108', o: 95, cls: 'spin-b' },
    { r: 36, c: '#facc15', d: '120 106', o: 40, cls: 'spin-c' },
    { r: 31, c: '#a855f7', d: '100 95', o: 130, cls: 'spin-a' },
    { r: 26, c: '#fb923c', d: '70 93', o: 60, cls: 'spin-b' },
  ];
  return (
    <div className={`relative ${spinning ? '' : 'paused'}`} style={{ width: size, height: size }}>
      <svg viewBox="0 0 100 100" className="absolute inset-0 h-full w-full" style={{ filter: 'drop-shadow(0 0 3px rgba(255,46,136,.5))' }}>
        {rings.map((g, i) => (
          <circle key={i} className={g.cls} cx="50" cy="50" r={g.r} fill="none" stroke={g.c} strokeWidth="1.6" strokeLinecap="round" strokeDasharray={g.d} strokeDashoffset={g.o} />
        ))}
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">{children}</div>
    </div>
  );
}

export function ProgressRing({ progress, size = 72, children }: { progress: number; size?: number; children?: ReactNode }) {
  const r = 30, c = 2 * Math.PI * r;
  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg viewBox="0 0 72 72" className="absolute inset-0 -rotate-90">
        <circle cx="36" cy="36" r={r} fill="none" stroke="#2a2a3a" strokeWidth="5" />
        <circle cx="36" cy="36" r={r} fill="none" stroke="#22d3ee" strokeWidth="5" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - progress)} />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">{children}</div>
    </div>
  );
}

/** The revealed side of a card: artist / year / title, colored by decade. */
export function CardBackFace({ track }: { track: Pick<Track, 'artist' | 'title' | 'year' | 'work' | 'coverUrl' | 'yearUncertain'> }) {
  return (
    <div className="flex h-full w-full flex-col items-center justify-between rounded-3xl p-6 text-center text-black shadow-2xl" style={{ background: decadeColor(track.year) }}>
      <div className="text-xl font-bold leading-tight line-clamp-2">{track.artist}</div>
      <div className="flex flex-col items-center">
        <div className="text-7xl font-black tracking-tight">{track.year ?? '????'}</div>
        {track.yearUncertain && <div className="mt-1 rounded-full bg-black/15 px-2 py-0.5 text-xs font-semibold">year uncertain</div>}
      </div>
      <div>
        <div className="text-lg italic leading-tight line-clamp-2">{track.title}</div>
        {track.work && (
          <div className="mt-1.5 text-sm font-bold underline decoration-black/70 decoration-2 underline-offset-4 opacity-90">
            {track.work}
          </div>
        )}
      </div>
    </div>
  );
}

export function FlipCard({ flipped, onFlip, front, back }: { flipped: boolean; onFlip: () => void; front: ReactNode; back: ReactNode }) {
  return (
    <div className="flip mx-auto aspect-square w-full max-w-[340px] cursor-pointer select-none" onClick={onFlip} role="button" aria-label={flipped ? 'Hide answer' : 'Reveal answer'}>
      <div className={`flip-inner relative h-full w-full ${flipped ? 'flipped' : ''}`}>
        <div className="flip-face absolute inset-0">{front}</div>
        <div className="flip-face flip-back absolute inset-0">{back}</div>
      </div>
    </div>
  );
}

export function MenuTile({ to, emoji, title, subtitle, accent }: { to: string; emoji: string; title: string; subtitle: string; accent: string }) {
  return (
    <Link to={to} className="card-panel flex items-center gap-4 p-4 transition active:scale-[0.98]" style={{ boxShadow: `inset 3px 0 0 ${accent}` }}>
      <span className="text-3xl">{emoji}</span>
      <span className="flex-1">
        <span className="block font-bold">{title}</span>
        <span className="block text-sm text-zinc-400">{subtitle}</span>
      </span>
      <span className="text-zinc-500">›</span>
    </Link>
  );
}

export function Bar({ value, total }: { value: number; total: number }) {
  const pct = total > 0 ? Math.min(100, (value / total) * 100) : 0;
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-panel2">
      <div className="h-full rounded-full bg-gradient-to-r from-neon-pink via-neon-purple to-neon-cyan transition-all" style={{ width: `${pct}%` }} />
    </div>
  );
}

export function formatBytes(n: number): string {
  if (n > 1e9) return `${(n / 1e9).toFixed(2)} GB`;
  if (n > 1e6) return `${(n / 1e6).toFixed(0)} MB`;
  return `${(n / 1e3).toFixed(0)} kB`;
}
