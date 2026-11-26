import type { Track } from '../db/schema';
import { freshPreview } from '../sources/deezer';
import { findItunes } from '../sources/itunes';
import { createPlayer, type YtPlayer } from '../sources/youtube';

export type PlayableTrack = Pick<Track, 'artist' | 'title' | 'deezerId' | 'previewUrl' | 'previewSource' | 'youtubeId'>;

type Mode = 'audio' | 'youtube' | 'none';
type Listener = (s: PlayerState) => void;

export interface PlayerState {
  playing: boolean;
  progress: number; // 0..1 of the clip
  ready: boolean;
  error?: string;
  mode: Mode;
}

/**
 * One player for store previews (<audio>) and the YouTube fallback.
 * prepare() does the network work ahead of time so play() can run synchronously
 * inside a tap handler (required by iOS Safari).
 */
class AudioEngine {
  private el: HTMLAudioElement;
  private yt: YtPlayer | null = null;
  private ytHost: HTMLElement | null = null;
  private mode: Mode = 'none';
  private clipStart = 0;
  private clipLen = 20;
  private timer: number | null = null;
  private startedAt = 0;
  private listeners = new Set<Listener>();
  private state: PlayerState = { playing: false, progress: 0, ready: false, mode: 'none' };
  private prepareSeq = 0;

  constructor() {
    this.el = new Audio();
    this.el.preload = 'auto';
    this.el.crossOrigin = null;
    this.el.addEventListener('ended', () => this.stop());
    this.el.addEventListener('error', () => {
      if (this.mode === 'audio') this.set({ error: 'Audio failed to load', playing: false });
    });
  }

  subscribe(fn: Listener) {
    this.listeners.add(fn);
    fn(this.state);
    return () => void this.listeners.delete(fn);
  }

  private set(p: Partial<PlayerState>) {
    this.state = { ...this.state, ...p };
    this.listeners.forEach((l) => l(this.state));
  }

  private ytP: Promise<YtPlayer> | null = null;
  private ytVideo: string | null = null;
  private ytWatch: number | null = null;

  attachYouTubeHost(el: HTMLElement | null) {
    if (el === this.ytHost) return;
    // New host (or unmount): drop the old player so a fresh one is created inside the new host.
    this.yt?.destroy();
    this.yt = null;
    this.ytP = null;
    this.ytHost = el;
  }

  /** One player per host, even if prepare() runs twice concurrently (React StrictMode). */
  private getYt(): Promise<YtPlayer> {
    const host = this.ytHost!;
    this.ytP ??= createPlayer(host, (code) => this.onYtError(code)).then((p) => {
      if (this.ytHost !== host) {
        p.destroy();
        throw new Error('stale player');
      }
      this.yt = p;
      return p;
    });
    return this.ytP;
  }

  private onYtError(code: number) {
    const why =
      code === 101 || code === 150
        ? "this video's owner doesn't allow playback in other apps"
        : code === 100
          ? 'the video was removed or is private'
          : `YouTube error ${code}`;
    this.stopTimer();
    this.set({ playing: false, progress: 0, error: `Can't play from YouTube: ${why}. Try another link.` });
  }

  async prepare(t: PlayableTrack, opts: { clipLength: number; randomStart: boolean }): Promise<void> {
    const seq = ++this.prepareSeq;
    this.stop();
    this.clipLen = opts.clipLength;
    this.set({ ready: false, error: undefined, progress: 0, mode: 'none' });

    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    let url: string | null = null;
    if (!offline) {
      if (t.deezerId && (t.previewSource === 'deezer' || !t.previewUrl)) url = await freshPreview(t.deezerId).catch(() => null);
      if (!url && t.previewUrl && t.previewSource === 'itunes') url = t.previewUrl;
      if (!url && !t.youtubeId) {
        const it = await findItunes(t.artist, t.title).catch(() => null);
        url = it?.previewUrl ?? null;
      }
    }
    if (seq !== this.prepareSeq) return;

    if (url) {
      this.mode = 'audio';
      this.el.src = url;
      this.el.load();
      // Previews are 30 s.
      this.clipStart = opts.randomStart ? Math.random() * Math.max(0, 30 - this.clipLen) : 0;
      this.set({ ready: true, mode: 'audio' });
      return;
    }
    if (!offline && t.youtubeId && this.ytHost) {
      this.mode = 'youtube';
      this.set({ mode: 'youtube' });
      let yt: YtPlayer;
      try {
        yt = await this.getYt();
      } catch {
        if (seq === this.prepareSeq) this.set({ error: 'YouTube player failed to load.' });
        return;
      }
      if (seq !== this.prepareSeq) return;
      // Skip intros: start 30–75 s in when random start is on.
      this.clipStart = opts.randomStart ? 30 + Math.random() * 45 : 0;
      this.ytVideo = t.youtubeId;
      yt.cueVideoById({ videoId: t.youtubeId, startSeconds: this.clipStart });
      this.set({ ready: true, mode: 'youtube' });
      return;
    }
    this.mode = 'none';
    this.set({
      ready: false,
      mode: 'none',
      error: offline
        ? 'Device is offline — audio previews require internet access (you can still flip and reveal cards).'
        : 'No playable audio for this song. Add a YouTube link in the category editor.',
    });
  }

  /** Call directly from a click/tap handler. */
  play() {
    if (!this.state.ready) return;
    this.stopTimer();
    if (this.mode === 'audio') {
      try {
        this.el.currentTime = this.clipStart;
      } catch {
        /* metadata not loaded yet; fixed below */
      }
      const p = this.el.play();
      p?.then(() => {
        if (Math.abs(this.el.currentTime - this.clipStart) > 1.5) this.el.currentTime = this.clipStart;
      }).catch((e) => this.set({ error: `Playback blocked: ${e?.message ?? e}`, playing: false }));
    } else if (this.mode === 'youtube' && this.yt) {
      const yt = this.yt;
      // loadVideoById starts at the clip point in one call, whether or not the cued video is ready
      // (seekTo right after cueVideoById can fail with YouTube error 2).
      if (this.ytVideo) yt.loadVideoById({ videoId: this.ytVideo, startSeconds: this.clipStart });
      else yt.playVideo();
      // If YouTube hasn't started within 6 s (blocked, region-locked, no network), say so instead of a silent timer.
      if (this.ytWatch) clearTimeout(this.ytWatch);
      this.ytWatch = window.setTimeout(() => {
        if (this.state.playing && this.mode === 'youtube' && yt.getPlayerState() !== 1) {
          this.stopTimer();
          this.set({ playing: false, progress: 0, error: "YouTube didn't start playing. Tap ▶ again, or try another link." });
        }
      }, 6000);
    }
    this.startedAt = performance.now();
    this.set({ playing: true, progress: 0, error: undefined });
    this.timer = window.setInterval(() => {
      const p = (performance.now() - this.startedAt) / 1000 / this.clipLen;
      if (p >= 1) this.stop();
      else this.set({ progress: p });
    }, 100);
  }

  stop() {
    this.stopTimer();
    if (this.mode === 'audio') this.el.pause();
    if (this.mode === 'youtube') this.yt?.pauseVideo();
    if (this.state.playing) this.set({ playing: false, progress: 0 });
  }

  private stopTimer() {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }
}

export const audio = new AudioEngine();
