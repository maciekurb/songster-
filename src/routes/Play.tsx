import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, History, PartyPopper, RotateCcw, SkipForward } from 'lucide-react';
import { PlayView } from '../components/PlayView';
import { BottomSheet, Page } from '../components/ui';
import { useI18n } from '../lib/i18n';
import { useWakeLock } from '../lib/useWakeLock';
import { decadeColor } from '../lib/year';
import { useGame } from '../store/game';

export default function Play() {
  const { t } = useI18n();
  const { deck, index, history, next, clipLength, randomStart } = useGame();
  const [showHistory, setShowHistory] = useState(false);
  const [flipped, setFlipped] = useState(false);
  useWakeLock(true);
  const track = deck[index];

  // Desktop ArrowRight shortcut to advance to next song
  useEffect(() => {
    if (!track || showHistory) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        next();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [track, showHistory, next]);

  if (!deck.length) {
    return (
      <Page title={t('nav.play')} back="/" hideNav>
        <div className="card-panel my-auto flex flex-col items-center p-7 text-center">
          <h2 className="font-display text-lg font-bold text-white">{t('play.noGame')}</h2>
          <p className="mt-1.5 text-sm text-zinc-400">{t('play.noGameHint')}</p>
          <Link to="/" className="btn-primary mt-5">
            {t('play.setupGame')}
          </Link>
        </div>
      </Page>
    );
  }

  const ambientColor = flipped && track ? decadeColor(track.year) : '#ff2e88';
  const progressPct = deck.length > 0 ? Math.min(100, ((index + (track ? 1 : 0)) / deck.length) * 100) : 0;

  return (
    <Page
      title={track ? t('play.songOf', { cur: index + 1, total: deck.length }) : t('play.deckFinished')}
      back="/"
      hideNav
      ambientColor={ambientColor}
      actions={
        <button
          type="button"
          className="btn-ghost h-9 gap-1.5 rounded-xl px-3 py-0 text-xs"
          onClick={() => setShowHistory(true)}
        >
          <History className="h-3.5 w-3.5 text-neon-cyan" />
          <span>{t('play.history')}</span>
          {history.length > 0 && (
            <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-zinc-200">
              {history.length}
            </span>
          )}
        </button>
      }
    >
      {/* Thin deck progress strip */}
      <div className="-mt-2 mb-5 h-1 w-full overflow-hidden rounded-full bg-white/[0.08]">
        <div
          className="h-full rounded-full bg-gradient-to-r from-neon-pink via-neon-purple to-neon-cyan transition-all duration-500"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      {track ? (
        <div className="flex flex-1 flex-col items-center justify-between gap-6">
          <div className="w-full">
            <PlayView
              track={track}
              trackKey={`${index}:${track.id}`}
              clipLength={clipLength}
              randomStart={randomStart}
              onFlipChange={setFlipped}
            />
          </div>

          <div className="flex w-full max-w-[356px] flex-col items-center gap-2 pb-2">
            <button
              type="button"
              className={`w-full py-3.5 text-base ${flipped ? 'btn-primary' : 'btn-ghost text-zinc-300'}`}
              onClick={() => {
                navigator.vibrate?.(15);
                next();
              }}
            >
              {flipped ? (
                <>
                  <span>{t('play.nextSong')}</span>
                  <ArrowRight className="h-5 w-5" />
                </>
              ) : (
                <>
                  <SkipForward className="h-4 w-4 text-zinc-400" />
                  <span>{t('play.skipSong')}</span>
                </>
              )}
            </button>
            <span className="hidden text-[11px] text-zinc-500 sm:inline">{t('play.shortcutsHint')}</span>
          </div>
        </div>
      ) : (
        <div className="card-panel animate-fade-up my-auto flex flex-col items-center p-8 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-neon-pink/25 to-neon-purple/25 text-neon-pink ring-1 ring-neon-pink/30">
            <PartyPopper className="h-7 w-7" />
          </div>
          <h2 className="font-display mt-4 text-xl font-extrabold text-white">{t('play.allPlayedTitle')}</h2>
          <p className="mt-1.5 text-sm text-zinc-400">{t('play.allPlayedBody')}</p>
          <Link to="/" className="btn-primary mt-6 w-full max-w-xs">
            <RotateCcw className="h-4 w-4" />
            {t('play.newGame')}
          </Link>
        </div>
      )}

      {/* Slide-up History Sheet (keeps PlayView mounted underneath!) */}
      <BottomSheet
        open={showHistory}
        onClose={() => setShowHistory(false)}
        title={t('play.historyTitle', { n: history.length })}
      >
        {history.length === 0 ? (
          <p className="py-8 text-center text-sm text-zinc-500">{t('play.historyEmpty')}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {history.map((item, i) => (
              <li key={`${item.id}-${i}`} className="card-panel flex items-center gap-3 p-2.5">
                <span
                  className="flex h-10 w-14 shrink-0 items-center justify-center rounded-xl font-display text-sm font-black text-black"
                  style={{ background: decadeColor(item.year) }}
                >
                  {item.year ?? '?'}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-white">{item.title}</span>
                  <span className="block truncate text-xs text-zinc-400">{item.artist}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </BottomSheet>
    </Page>
  );
}
