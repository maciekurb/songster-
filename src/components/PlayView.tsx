import { useEffect, useRef, useState } from 'react';
import type { Track } from '../db/schema';
import { audio, type PlayerState } from '../services/audio';
import { getLyricHint } from '../sources/lrclib';
import { resolveStreamingLinks, type StreamingLinks } from '../sources/songlink';
import { CardBackFace, FlipCard, NeonRings, ProgressRing } from './ui';

type ViewTrack = Pick<Track, 'artist' | 'title' | 'year' | 'work' | 'coverUrl' | 'yearUncertain' | 'deezerId' | 'previewUrl' | 'previewSource' | 'youtubeId'>;

/** Play a clip, then flip the card to reveal artist / year / title. */
export function PlayView({ track, clipLength, randomStart, trackKey }: { track: ViewTrack; clipLength: number; randomStart: boolean; trackKey: string }) {
  const [flipped, setFlipped] = useState(false);
  const [st, setSt] = useState<PlayerState>({ playing: false, progress: 0, ready: false, mode: 'none' });
  const [hint, setHint] = useState<{ status: 'idle' | 'loading' | 'done'; lines: string[] }>({ status: 'idle', lines: [] });
  const [links, setLinks] = useState<{ status: 'idle' | 'loading' | 'done'; data: StreamingLinks | null }>({ status: 'idle', data: null });
  const ytHost = useRef<HTMLDivElement>(null);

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

  const front = (
    <div className="flex h-full w-full items-center justify-center rounded-3xl bg-gradient-to-b from-[#14141f] to-black shadow-2xl ring-1 ring-line">
      <NeonRings size={280} spinning={st.playing}>
        <div className="text-center">
          <div className="text-4xl font-black tracking-widest text-white/90">?</div>
          <div className="mt-1 text-xs uppercase tracking-[0.3em] text-zinc-500">tap to reveal</div>
        </div>
      </NeonRings>
    </div>
  );

  return (
    <div className="flex flex-col items-center gap-6">
      <FlipCard flipped={flipped} onFlip={() => setFlipped((f) => !f)} front={front} back={<CardBackFace track={track} />} />

      <div className="flex items-center gap-4">
        <button
          className="rounded-full disabled:opacity-40"
          disabled={!st.ready}
          onClick={() => (st.playing ? audio.stop() : audio.play())}
          aria-label={st.playing ? 'Stop' : 'Play clip'}
        >
          <ProgressRing progress={st.progress} size={84}>
            <span className="text-3xl">{!st.ready && !st.error ? '…' : st.playing ? '■' : '▶'}</span>
          </ProgressRing>
        </button>
        <button className="btn-ghost" onClick={() => setFlipped((f) => !f)}>
          {flipped ? 'Hide' : 'Reveal'}
        </button>
        {!flipped && (
          <button className="btn-ghost text-xs" disabled={hint.status === 'loading'} onClick={loadHint}>
            {hint.status === 'loading' ? '…' : 'Lyric hint'}
          </button>
        )}
      </div>
      {!flipped && hint.status === 'done' && (
        <div className="card-panel max-w-[340px] px-4 py-2.5 text-center text-xs italic text-zinc-300">
          {hint.lines.length ? hint.lines.map((l, i) => <div key={i}>“{l}”</div>) : <span className="not-italic text-zinc-500">No lyrics found on LRCLIB.</span>}
        </div>
      )}
      {flipped && track.deezerId && (
        <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
          {links.status === 'idle' ? (
            <button className="rounded-full border border-line px-3 py-1 text-zinc-400 hover:border-neon-cyan hover:text-zinc-200" onClick={loadLinks}>
              Open in Spotify / Apple Music…
            </button>
          ) : links.status === 'loading' ? (
            <span className="text-zinc-500">Finding streaming links…</span>
          ) : (
            <>
              {links.data?.spotify && (
                <a href={links.data.spotify} target="_blank" rel="noreferrer" className="rounded-full border border-line px-3 py-1 text-zinc-300 hover:border-emerald-400">
                  Spotify
                </a>
              )}
              {links.data?.appleMusic && (
                <a href={links.data.appleMusic} target="_blank" rel="noreferrer" className="rounded-full border border-line px-3 py-1 text-zinc-300 hover:border-neon-pink">
                  Apple Music
                </a>
              )}
              {links.data?.youtubeMusic && (
                <a href={links.data.youtubeMusic} target="_blank" rel="noreferrer" className="rounded-full border border-line px-3 py-1 text-zinc-300 hover:border-neon-orange">
                  YouTube Music
                </a>
              )}
              {links.data?.deezer && (
                <a href={links.data.deezer} target="_blank" rel="noreferrer" className="rounded-full border border-line px-3 py-1 text-zinc-300 hover:border-neon-purple">
                  Deezer
                </a>
              )}
            </>
          )}
        </div>
      )}
      {st.error && <p className="max-w-sm text-center text-sm text-neon-orange">{st.error}</p>}
      {st.mode === 'youtube' && <p className="text-xs text-zinc-500">Playing via YouTube</p>}

      {/* YouTube fallback player. YouTube requires embeds of at least 200×200 px. It is covered
          until the card is revealed so the video doesn't give away the answer. */}
      {/* Never display:none (YouTube won't initialise in a hidden box): parked off-screen when unused. */}
      <div
        className="h-[200px] w-[200px] overflow-hidden rounded-xl"
        style={st.mode === 'youtube' ? { position: 'relative' } : { position: 'fixed', left: -10000, top: 0 }}
      >
        <div ref={ytHost} className="absolute inset-0" />
        {!flipped && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1 bg-black/95 text-xs text-zinc-500">
            <span className="text-2xl">▶</span>
            Playing from YouTube
          </div>
        )}
      </div>
    </div>
  );
}
