import React from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {act, render, screen} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {LibraryCard} from './LibraryCard';
import {useEntityCacheStore} from '../../stores/entityCacheStore';
import type {Book, Library} from '../../types';

vi.mock('../../stores/authStore', () => ({
  useAuth: () => ({
    user: {
      uid: 'user-1',
      email: 'reader@example.com',
      displayName: 'Reader',
    },
  }),
}));

vi.mock('../../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({
      library: {
        get: {
          setData: vi.fn(),
        },
      },
      book: {
        list: {
          prefetch: vi.fn(),
        },
      },
    }),
  },
}));

describe('LibraryCard - Gallery-Proportioned Hero Stage & Warm Fallback Hydration', () => {
  afterEach(() => {
    act(() => {
      useEntityCacheStore.getState().clearAllEntities();
    });
  });

  it('renders expanded 16:10 / 16:9 gallery hero banner proportions and unobstructed sanctuary artwork', () => {
    const queryClient = new QueryClient();
    const lib: Library = {
      id: 'lib-sterling',
      name: 'Sterling Place',
      ownerId: 'user-1',
      ownerName: 'Reader',
      bookCount: 885,
      ownershipType: 'owned',
      createdAt: '2026-11-01T00:00:00.000Z',
      heroImageUrl: 'https://storage.example.com/sterling-sanctuary.png',
      heroConfig: {
        style: 'ai_illustration',
        items: [],
        seed: 12,
      },
    };

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <LibraryCard lib={lib} index={0} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const bannerFrame = screen.getByTestId('library-card-banner-lib-sterling');
    const heroStageWrapper = bannerFrame.parentElement as HTMLElement;
    expect(heroStageWrapper).toHaveClass('aspect-[16/10]');
    expect(heroStageWrapper).toHaveClass('sm:aspect-[16/9]');
    expect(heroStageWrapper).toHaveClass('min-h-[200px]');
    expect(heroStageWrapper).toHaveClass('sm:min-h-[224px]');
    expect(heroStageWrapper).toHaveClass('max-h-[272px]');

    expect(
      screen.getByTestId('hero-style-ai_illustration-card'),
    ).toBeInTheDocument();
    expect(screen.getByText('Sterling Place')).toBeInTheDocument();
    expect(screen.getByText('885 Volumes')).toBeInTheDocument();
  });

  it('supplements sparse persisted hero items from warm useEntityCacheStore books without network calls', () => {
    const queryClient = new QueryClient();
    const warmBooks: Book[] = Array.from({length: 32}, (_, idx) => ({
      id: `warm-book-${idx + 1}`,
      libraryId: 'lib-defcol',
      title: `Collected Edition ${idx + 1}`,
      author: `Author ${idx + 1}`,
      coverUrl: `https://covers.example.com/edition-${idx + 1}.jpg`,
      pageCount: 200 + (idx % 4) * 90,
      readingStatus: 'unset',
      subgenres: [],
      addedAt: '2026-11-01T00:00:00.000Z',
    }));
    act(() => {
      useEntityCacheStore
        .getState()
        .hydrateLibraryBooks('lib-defcol', warmBooks, {replace: true});
    });

    const lib: Library = {
      id: 'lib-defcol',
      name: 'Defcol',
      ownerId: 'user-1',
      ownerName: 'Reader',
      bookCount: 1603,
      ownershipType: 'owned',
      createdAt: '2026-11-01T00:00:00.000Z',
      heroConfig: {
        style: 'collector_spines',
        items: [
          {
            bookId: 'warm-book-1',
            title: 'Collected Edition 1',
            author: 'Author 1',
            coverUrl: 'https://covers.example.com/edition-1.jpg',
            accentHex: '#8C3B2B',
            clusterId: 0,
            pageCount: 320,
          },
        ],
        seed: 55,
      },
    };

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <LibraryCard lib={lib} index={1} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const spineStage = screen.getByTestId('hero-style-collector_spines-card');
    expect(spineStage).toBeInTheDocument();
    const renderedSpines = spineStage.querySelectorAll('[data-spine-mode]');
    expect(renderedSpines.length).toBe(28);
  });
});
