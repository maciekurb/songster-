import { useState } from 'react';
import { Link } from 'react-router-dom';
import { PlayView } from '../components/PlayView';
import { Page } from '../components/ui';
import { useWakeLock } from '../lib/useWakeLock';
import { useGame } from '../store/game';

export default function Play() {
  const { deck, index, history, next, clipLength, randomStart } = useGame();
  const [showHistory, setShowHistory] = useState(false);
  useWakeLock(true);
  const track = deck[index];

  if (!deck.length) {
    return (
      <Page title="Play" back="/play">
        <p className="text-zinc-400">No game running.</p>
        <Link to="/play" className="btn-primary mt-4">
          Set up a game
        </Link>
      </Page>
    );
  }

  return (
    <Page
      title={track ? `Song ${index + 1} of ${deck.length}` : 'Deck finished'}
      back="/play"
      actions={
        <button className="text-sm text-zinc-400" onClick={() => setShowHistory((s) => !s)}>
          History ({history.length})
        </button>
      }
    >
      {showHistory ? (
        <ul className="flex flex-col gap-2">
          {history.map((t, i) => (
            <li key={i} className="card-panel flex items-center gap-3 p-3">
              <span className="w-12 text-center text-lg font-black">{t.year ?? '?'}</span>
              <span className="flex-1 truncate">
                <span className="block truncate font-semibold">{t.title}</span>
                <span className="block truncate text-sm text-zinc-400">{t.artist}</span>
              </span>
            </li>
          ))}
          {!history.length && <li className="text-zinc-500">Nothing played yet.</li>}
        </ul>
      ) : track ? (
        <>
          <PlayView track={track} trackKey={`${index}:${track.id}`} clipLength={clipLength} randomStart={randomStart} />
          <button className="btn-primary mx-auto mt-8 w-full max-w-[340px] text-lg" onClick={next}>
            Next song →
          </button>
        </>
      ) : (
        <div className="card-panel p-6 text-center">
          <p className="text-lg font-semibold">That was every song in the deck 🎉</p>
          <Link to="/play" className="btn-primary mt-4">
            New game
          </Link>
        </div>
      )}
    </Page>
  );
}
