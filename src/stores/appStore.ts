import {create} from 'zustand';
import {persist} from 'zustand/middleware';
import type {Book} from '../types';

export type ThemeMode = 'light' | 'dark' | 'system';

interface AppUIState {
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
  readingRoomFilteredBooks: Book[] | null;
  setReadingRoomFilteredBooks: (books: Book[] | null) => void;
}

export const useAppStore = create<AppUIState>()(
  persist(
    set => ({
      theme: 'system',
      setTheme: theme => set({theme}),
      readingRoomFilteredBooks: null,
      setReadingRoomFilteredBooks: books =>
        set({readingRoomFilteredBooks: books}),
    }),
    {
      name: 'app-ui-state',
      partialize: state => ({theme: state.theme}),
    },
  ),
);
