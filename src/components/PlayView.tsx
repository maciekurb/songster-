import { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, Eye, EyeOff, Loader2, MessageSquareQuote, Play, Square, Video } from 'lucide-react';
import type { Track } from '../db/schema';
import { useI18n } from '../lib/i18n';
import { audio, type PlayerState } from '../services/audio';
import { getLyricHint } from '../sources/lrclib';
import { resolveStreamingLinks, type StreamingLinks } from '../sources/songlink';
import { CardBackFace, Equalizer, FlipCard, NeonRings, ProgressRing } from './ui';

type ViewTrack = Pick<
  Track,
  'artist' | 'title' | 'year' | 'work' | 'coverUrl' | 'yearUncertain' | 'deezerId' | 'previewUrl' | 'previewSource' | 'youtubeId'
>;

/** Play a clip, then flip the card to reveal artist / year / title. */
export function PlayView({
  track,
  clipLength,
  randomStart,
  trackKey,
  onFlipChange,
}: {
  track: ViewTrack;
  clipLength: number;
  randomStart: boolean;
  trackKey: string;
  onFlipChange?: (flipped: boolean) => void;
}) {
  const { t } = useI18n();
  const [flipped, setFlippedState] = useState(false);
  const [st, setSt] = useState<PlayerState>({ playing: false, progress: 0, ready: false, mode: 'none' });
  const [hint, setHint] = useState<{ status: 'idle' | 'loading' | 'done'; lines: string[] }>({ status: 'idle', lines: [] });
  const [links, setLinks] = useState<{ status: 'idle' | 'loading' | 'done'; data: StreamingLinks | null }>({ status: 'idle', data: null });
  const ytHost = useRef<HTMLDivElement>(null);

  const setFlipped = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      setFlippedState((prev) => {
        const val = typeof next === 'function' ? next(prev) : next;
        onFlipChange?.(val);
        return val;
      });
    },
    [onFlipChange],
  );

  useEffect(() => audio.subscribe(setSt), []);
  useEffect(() => {
    audio.attachYouTubeHost(ytHost.current);
    return () => {
      audio.stop();
      audio.attachYouTubeHost(null);
    };
  }, []);

  useEffect(() => {
    setFlipped(false);
    setHint({ status: 'idle', lines: [] });
    setLinks({ status: 'idle', data: null });
    audio.prepare(track, { clipLength, randomStart });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackKey]);

  const togglePlay = useCallback(() => {
    if (!st.ready) return;
    navigator.vibrate?.(15);
    if (st.playing) audio.stop();
    else audio.play();
  }, [st.playing, st.ready]);

  // Desktop keyboard shortcuts: Space = Play/Stop, Enter / F = Flip
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'f' || e.key === 'F' || e.key === 'Enter') {
        if ((e.target as HTMLElement | null)?.tagName === 'BUTTON') return;
        e.preventDefault();
        setFlipped((f) => !f);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [togglePlay, setFlipped]);

  const loadHint = async () => {
    if (hint.status !== 'idle') return;
    setHint({ status: 'loading', lines: [] });
    const lines = await getLyricHint(track.artist, track.title);
    setHint({ status: 'done', lines });
  };

  const loadLinks = async () => {
    if (links.status !== 'idle') return;
    setLinks({ status: 'loading', data: null });
    const data = await resolveStreamingLinks(track.deezerId);
    setLinks({ status: 'done', data });
  };

  const statusText = !st.ready && !st.error ? t('play.loadingClip') : st.playing ? t('play.playingNow') : t('play.readyPlay');

  const front = (
    <div className="relative flex h-full w-full flex-col items-center justify-center overflow-hidden rounded-[2rem] bg-gradient-to-b from-[#161626] via-[#0d0d17] to-[#06060b] shadow-[0_24px_60px_-14px_rgba(0,0,0,0.85)] ring-1 ring-white/[0.12]">
      {/* Subtle radial vinyl sheen */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background: st.playing
            ? 'radial-gradient(circle at 50% 45%, rgba(255,46,136,0.16), transparent 62%)'
            : 'radial-gradient(circle at 50% 25%, rgba(255,255,255,0.06), transparent 55%)',
        }}
      />

      <NeonRings size={264} spinning={st.playing}>
        <div className="flex flex-col items-center gap-2 text-center">
          <Equalizer playing={st.playing} />
          <div className="font-display text-4xl font-black tracking-tight text-white/95">?</div>
          <span className="rounded-full border border-white/[0.1] bg-black/40 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-zinc-300 backdrop-blur-xs">
            {statusText}
          </span>
        </div>
      </NeonRings>

      <div className="absolute bottom-4 text-[11px] font-medium tracking-wider text-zinc-500 uppercase">
        {t('play.tapReveal')}
      </div>
    </div>
  );

  const hasAnyLink = !!(links.data?.spotify || links.data?.appleMusic || links.data?.youtubeMusic || links.data?.deezer);

  return (
    <div className="flex flex-col items-center gap-5">
      <FlipCard flipped={flipped} onFlip={() => setFlipped((f) => !f)} front={front} back={<CardBackFace track={track} />} />

      {/* Thumb-zone Control Deck */}
      <div className="grid w-full max-w-[356px] grid-cols-3 items-center gap-2">
        {/* Left action: Lyric hint before reveal, Streaming links after reveal */}
        <div className="flex justify-start">
          {!flipped ? (
            <button
              type="button"
              className="btn-ghost flex-col gap-1 px-3 py-2.5 text-[11px] font-medium text-zinc-300"
              disabled={hint.status === 'loading'}
              onClick={loadHint}
            >
              {hint.status === 'loading' ? (
                <Loader2 className="h-4 w-4 animate-spin text-neon-cyan" />
              ) : (
                <MessageSquareQuote className="h-4 w-4 text-neon-cyan" />
              )}
              <span className="max-w-[84px] truncate">{t('play.lyricHint')}</span>
            </button>
          ) : track.deezerId ? (
            <button
              type="button"
              className="btn-ghost flex-col gap-1 px-3 py-2.5 text-[11px] font-medium text-zinc-300"
              disabled={links.status === 'loading'}
              onClick={loadLinks}
            >
              {links.status === 'loading' ? (
                <Loader2 className="h-4 w-4 animate-spin text-neon-cyan" />
              ) : (
                <ExternalLink className="h-4 w-4 text-neon-cyan" />
              )}
              <span className="max-w-[84px] truncate">{t('play.streamingOpen')}</span>
            </button>
          ) : (
            <div />
          )}
        </div>

        {/* Center Hero Play/Stop Button */}
        <div className="flex justify-center">
          <button
            type="button"
            className="group rounded-full transition active:scale-95 disabled:opacity-40 cursor-pointer"
            disabled={!st.ready}
            onClick={togglePlay}
            aria-label={st.playing ? t('play.stopClipAria') : t('play.playClipAria')}
          >
            <ProgressRing progress={st.progress} size={88} active={st.playing}>
              <div
                className={`flex h-16 w-16 items-center justify-center rounded-full transition-all ${
                  st.playing
                    ? 'bg-white text-ink shadow-[0_0_28px_-4px_rgba(34,211,238,0.9)]'
                    : 'bg-gradient-to-br from-neon-pink to-neon-purple text-white shadow-[0_10px_28px_-6px_rgba(255,46,136,0.75)] group-hover:brightness-110'
                }`}
              >
                {!st.ready && !st.error ? (
                  <Loader2 className="h-6 w-6 animate-spin" />
                ) : st.playing ? (
                  <Square className="h-6 w-6 fill-current" />
                ) : (
                  <Play className="ml-0.5 h-7 w-7 fill-current" />
                )}
              </div>
            </ProgressRing>
          </button>
        </div>

        {/* Right action: Reveal / Hide */}
        <div className="flex justify-end">
          <button
            type="button"
            className="btn-ghost flex-col gap-1 px-3 py-2.5 text-[11px] font-medium text-zinc-300"
            onClick={() => {
              navigator.vibrate?.(18);
              setFlipped((f) => !f);
            }}
          >
            {flipped ? <EyeOff className="h-4 w-4 text-neon-pink" /> : <Eye className="h-4 w-4 text-neon-pink" />}
            <span>{flipped ? t('play.hide') : t('play.reveal')}</span>
          </button>
        </div>
      </div>

      {/* Lyric Hint Drawer */}
      {!flipped && hint.status === 'done' && (
        <div className="card-panel animate-fade-up w-full max-w-[356px] px-4 py-3 text-center text-xs leading-relaxed italic text-zinc-200">
          {hint.lines.length ? (
            hint.lines.map((l, i) => <div key={i}>“{l}”</div>)
          ) : (
            <span className="not-italic text-zinc-500">{t('play.noLyrics')}</span>
          )}
        </div>
      )}

      {/* Streaming Links Row */}
      {flipped && links.status === 'done' && (
        <div className="animate-fade-up flex flex-wrap items-center justify-center gap-2 text-xs">
          {hasAnyLink ? (
            <>
              {links.data?.spotify && (
                <a
                  href={links.data.spotify}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/35 bg-emerald-400/10 px-3 py-1 font-medium text-emerald-300 transition hover:bg-emerald-400/20"
                >
                  Spotify <ExternalLink className="h-3 w-3" />
                </a>
              )}
              {links.data?.appleMusic && (
                <a
                  href={links.data.appleMusic}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-full border border-neon-pink/35 bg-neon-pink/10 px-3 py-1 font-medium text-pink-300 transition hover:bg-neon-pink/20"
                >
                  Apple Music <ExternalLink className="h-3 w-3" />
                </a>
              )}
              {links.data?.youtubeMusic && (
                <a
                  href={links.data.youtubeMusic}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-full border border-neon-orange/35 bg-neon-orange/10 px-3 py-1 font-medium text-orange-300 transition hover:bg-neon-orange/20"
                >
                  YouTube Music <ExternalLink className="h-3 w-3" />
                </a>
              )}
              {links.data?.deezer && (
                <a
                  href={links.data.deezer}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-full border border-neon-purple/35 bg-neon-purple/10 px-3 py-1 font-medium text-purple-300 transition hover:bg-neon-purple/20"
                >
                  Deezer <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </>
          ) : (
            <span className="text-zinc-500">{t('play.streamingNone')}</span>
          )}
        </div>
      )}

      {st.error && (
        <p className="card-panel max-w-sm border-neon-orange/30 bg-neon-orange/10 px-3.5 py-2 text-center text-xs text-neon-orange">
          {st.error}
        </p>
      )}
      {st.mode === 'youtube' && (
        <p className="inline-flex items-center gap-1.5 text-xs text-zinc-400">
          <Video className="h-3.5 w-3.5 text-red-400" />
          {t('play.playViaYt')}
        </p>
      )}

      {/* YouTube fallback player (min 200x200 required by YouTube, parked off-screen when unused). */}
      <div
        className="h-[200px] w-[200px] overflow-hidden rounded-2xl ring-1 ring-white/10"
        style={st.mode === 'youtube' ? { position: 'relative' } : { position: 'fixed', left: -10000, top: 0 }}
      >
        <div ref={ytHost} className="absolute inset-0" />
        {!flipped && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-black/95 text-xs text-zinc-400">
            <Video className="h-6 w-6 text-red-400" />
            {t('play.playViaYt')}
          </div>
        )}
      </div>
    </div>
  );
}
