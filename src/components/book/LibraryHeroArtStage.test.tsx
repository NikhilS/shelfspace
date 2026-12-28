import {describe, expect, it} from 'vitest';
import {fireEvent, render, screen} from '@testing-library/react';
import {LIBRARY_HERO_STYLES} from '../../schemas/library';
import type {Library} from '../../types';
import {LibraryHeroArtStage} from './LibraryHeroArtStage';

const SAMPLE_LQIP =
  'data:image/webp;base64,UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoIAAUAAUAmJaQAA3AA/vuUAAA=';

describe('LibraryHeroArtStage', () => {
  it('renders responsive <picture> sources for header and standard rendition for card & lightbox across all 7 styles', () => {
    for (const style of LIBRARY_HERO_STYLES) {
      const lib: Library = {
        id: `lib-${style}`,
        name: `Shelf ${style}`,
        ownerId: 'u1',
        ownerName: 'Reader',
        createdAt: '2026-12-01T00:00:00.000Z',
        heroConfig: {
          style,
          seed: 99,
          source: 'rendered',
          renderId: `r_${style}`,
          renditions: {
            panorama: `https://storage.example.com/${style}-panorama.webp`,
            standard: `https://storage.example.com/${style}-standard.webp`,
            compact: `https://storage.example.com/${style}-compact.webp`,
          },
          placeholder: {
            color: '#3b2e26',
            lqip: SAMPLE_LQIP,
          },
          featured: [],
        },
      };

      const {unmount} = render(
        <>
          <LibraryHeroArtStage variant="header" library={lib} />
          <LibraryHeroArtStage
            variant="card"
            library={lib}
            collectionIndex={0}
          />
          <LibraryHeroArtStage
            variant="card"
            library={lib}
            collectionIndex={4}
          />
          <LibraryHeroArtStage variant="lightbox" library={lib} />
        </>,
      );

      const headerStage = screen.getByTestId('hero-art-header');
      expect(headerStage).toHaveAttribute('data-hero-style', style);
      expect(headerStage).toHaveAttribute('data-hero-source', 'rendered');
      expect(headerStage.style.backgroundColor).toBe('rgb(59, 46, 38)');

      const sources = headerStage.querySelectorAll('source');
      expect(sources).toHaveLength(2);
      expect(sources[0]).toHaveAttribute(
        'srcSet',
        `https://storage.example.com/${style}-panorama.webp`,
      );
      expect(sources[1]).toHaveAttribute(
        'srcSet',
        `https://storage.example.com/${style}-standard.webp`,
      );

      const headerImg = headerStage.querySelector('img') as HTMLImageElement;
      expect(headerImg).toHaveAttribute(
        'src',
        `https://storage.example.com/${style}-compact.webp`,
      );
      expect(headerImg).toHaveAttribute('fetchpriority', 'high');
      expect(headerImg).not.toHaveAttribute('loading');

      const cardStages = screen.getAllByTestId('hero-art-card');
      const firstCardImg = cardStages[0].querySelector(
        'img',
      ) as HTMLImageElement;
      expect(firstCardImg).toHaveAttribute('fetchpriority', 'high');
      expect(firstCardImg).not.toHaveAttribute('loading');

      const belowFoldCardImg = cardStages[1].querySelector(
        'img',
      ) as HTMLImageElement;
      expect(belowFoldCardImg).toHaveAttribute('loading', 'lazy');
      expect(belowFoldCardImg).not.toHaveAttribute('fetchpriority');

      unmount();
    }
  });

  it('fades in on load and falls back cleanly to a bundled Studio Poster if a rendered URL errors', () => {
    const lib: Library = {
      id: 'lib-fallback',
      name: 'Fallback Shelf',
      ownerId: 'u1',
      ownerName: 'Reader',
      createdAt: '2026-12-01T00:00:00.000Z',
      heroConfig: {
        style: 'cover_mosaic',
        seed: 77,
        source: 'rendered',
        renderId: 'r_broken_1',
        renditions: {
          panorama: 'https://storage.example.com/broken-panorama.webp',
          standard: 'https://storage.example.com/broken-standard.webp',
          compact: 'https://storage.example.com/broken-compact.webp',
        },
        featured: [],
      },
    };

    render(<LibraryHeroArtStage variant="card" library={lib} />);
    const stage = screen.getByTestId('hero-art-card');
    const initialImg = stage.querySelector('img') as HTMLImageElement;
    expect(initialImg).toHaveClass('opacity-0');

    fireEvent.error(initialImg);

    const fallbackStage = screen.getByTestId('hero-art-card');
    expect(fallbackStage).toHaveAttribute('data-hero-source', 'bundled');
    const fallbackImg = fallbackStage.querySelector('img') as HTMLImageElement;
    expect(fallbackImg.getAttribute('src')).toMatch(
      /^\/hero-defaults\/studio-poster-\d-standard\.webp$/,
    );

    fireEvent.load(fallbackImg);
    expect(fallbackImg).toHaveClass('opacity-100');
  });
});
