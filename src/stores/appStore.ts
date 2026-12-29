import {create} from 'zustand';
import {persist} from 'zustand/middleware';
import type {Book} from '../types';

export type ThemeMode = 'light' | 'dark' | 'system';

interface AppUiState {
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
  readingRoomFilteredBooks: Book[] | null;
  setReadingRoomFilteredBooks: (books: Book[] | null) => void;
  claimedUsername: string | null;
  setClaimedUsername: (username: string | null) => void;
}

export const useAppStore = create<AppUiState>()(
  persist(
    set => ({
      theme: 'system',
      setTheme: theme => set({theme}),
      readingRoomFilteredBooks: null,
      setReadingRoomFilteredBooks: books =>
        set({readingRoomFilteredBooks: books}),
      claimedUsername: null,
      setClaimedUsername: claimedUsername => set({claimedUsername}),
    }),
    {
      name: 'app-ui-state',
      partialize: state => ({theme: state.theme}),
    },
  ),
);
