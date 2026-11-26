import { create } from 'zustand';
import type { Track } from '../db/schema';
import { shuffle } from '../lib/normalize';

interface GameState {
  deck: Track[];
  index: number;
  history: Track[];
  clipLength: number;
  randomStart: boolean;
  start: (tracks: Track[], opts: { clipLength: number; randomStart: boolean }) => void;
  next: () => void;
  current: () => Track | null;
}

export const useGame = create<GameState>((set, get) => ({
  deck: [],
  index: 0,
  history: [],
  clipLength: 20,
  randomStart: true,
  start: (tracks, opts) => set({ deck: shuffle(tracks), index: 0, history: [], ...opts }),
  next: () => {
    const { deck, index, history } = get();
    const cur = deck[index];
    set({ index: index + 1, history: cur ? [cur, ...history] : history });
  },
  current: () => get().deck[get().index] ?? null,
}));
