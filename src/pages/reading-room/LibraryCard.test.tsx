import {describe, expect, it, vi} from 'vitest';
import {render, screen} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {LibraryCard} from './LibraryCard';
import type {Library} from '../../types';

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

describe('LibraryCard - Static Full-Bleed Hero Stage & LCP Priorities', () => {
  it('renders expanded 16:10 / 16:9 gallery hero banner proportions with static rendered WebP artwork', () => {
    const queryClient = new QueryClient();
    const lib: Library = {
      id: 'lib-sterling',
      name: 'Sterling Place',
      ownerId: 'user-1',
      ownerName: 'Reader',
      bookCount: 885,
      ownershipType: 'owned',
      createdAt: '2026-11-01T00:00:00.000Z',
      heroConfig: {
        style: 'ai_illustration',
        seed: 12,
        source: 'rendered',
        renderId: 'r_sterling_1',
        renditions: {
          panorama: 'https://storage.example.com/sterling-panorama.webp',
          standard: 'https://storage.example.com/sterling-standard.webp',
          compact: 'https://storage.example.com/sterling-compact.webp',
        },
        featured: [],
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

    const stage = screen.getByTestId('hero-art-card');
    expect(stage).toHaveAttribute('data-hero-style', 'ai_illustration');
    expect(stage).toHaveAttribute('data-hero-source', 'rendered');
    const img = stage.querySelector('img') as HTMLImageElement;
    expect(img).toHaveAttribute(
      'src',
      'https://storage.example.com/sterling-standard.webp',
    );
    expect(img).toHaveAttribute('fetchpriority', 'high');

    expect(screen.getByText('Sterling Place')).toBeInTheDocument();
    expect(screen.getByText('885 Books')).toBeInTheDocument();
  });

  it('renders zero-cost bundled Studio Poster fallback and lazy-loads below-the-fold cards', () => {
    const queryClient = new QueryClient();
    const lib: Library = {
      id: 'lib-defcol',
      name: 'Defcol',
      ownerId: 'user-1',
      ownerName: 'Reader',
      bookCount: 1603,
      ownershipType: 'owned',
      createdAt: '2026-11-01T00:00:00.000Z',
    };

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <LibraryCard lib={lib} index={4} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const stage = screen.getByTestId('hero-art-card');
    expect(stage).toHaveAttribute('data-hero-style', 'studio_poster');
    expect(stage).toHaveAttribute('data-hero-source', 'bundled');
    const img = stage.querySelector('img') as HTMLImageElement;
    expect(img.getAttribute('src')).toMatch(
      /^\/hero-defaults\/studio-poster-\d-standard\.webp$/,
    );
    expect(img).toHaveAttribute('loading', 'lazy');
  });
});
