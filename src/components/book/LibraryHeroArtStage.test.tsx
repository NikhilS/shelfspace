import {describe, it, expect, vi} from 'vitest';
import {fireEvent, render, screen} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {LibraryHeroArtStage} from './LibraryHeroArtStage';
import type {HeroShowcaseItem, Library, LibraryHeroStyle} from '../../types';

function makeShowcaseItems(count: number): HeroShowcaseItem[] {
  return Array.from({length: count}, (_, i) => ({
    bookId: `book-${i + 1}`,
    title: `Monograph Edition ${i + 1}`,
    author: `Curator ${i + 1}`,
    publishedDate: `${2018 + i}`,
    coverUrl: `https://covers.example.com/monograph-${i + 1}.jpg`,
    accentHex: '#8C3B2B',
    clusterId: i % 3,
  }));
}

describe('LibraryHeroArtStage', () => {
  const liveStyles: LibraryHeroStyle[] = [
    'vitsoe_rail',
    'studio_knolling',
    'ideal_stacks',
    'exhibition_plinth',
    'swiss_grid',
  ];

  it.each(liveStyles)(
    'renders %s style across card, header, and lightbox variants with interactive book links scoped to lightbox',
    async style => {
      const onBookNavigate = vi.fn();
      const lib: Library = {
        id: 'lib-art',
        name: 'Design Monograph Shelf',
        ownerId: 'u-1',
        ownerName: 'Dieter',
        createdAt: '2026-11-01T00:00:00.000Z',
        heroConfig: {
          style,
          items: makeShowcaseItems(20),
          totalClusters: 3,
          seed: 101,
        },
      };

      const {container: cardContainer, unmount: unmountCard} = render(
        <MemoryRouter>
          <LibraryHeroArtStage
            variant="card"
            library={lib}
            collectionIndex={0}
          />
        </MemoryRouter>,
      );

      expect(
        await screen.findByTestId(`hero-style-${style}-card`),
      ).toBeInTheDocument();
      // Card variant sits inside LibraryCard's outer <Link>, so it must not render nested <a> tags
      expect(cardContainer.querySelectorAll('a').length).toBe(0);
      unmountCard();

      const {container: headerContainer, unmount: unmountHeader} = render(
        <MemoryRouter>
          <LibraryHeroArtStage variant="header" library={lib} />
        </MemoryRouter>,
      );

      expect(
        await screen.findByTestId(`hero-style-${style}-header`),
      ).toBeInTheDocument();
      // Header variant sits inside LibraryHeader's clickable hero banner button, so covers don't hijack clicks
      expect(headerContainer.querySelectorAll('a').length).toBe(0);
      unmountHeader();

      const {container: lightboxContainer} = render(
        <MemoryRouter>
          <LibraryHeroArtStage
            variant="lightbox"
            library={lib}
            onBookNavigate={onBookNavigate}
          />
        </MemoryRouter>,
      );

      expect(
        await screen.findByTestId(`hero-style-${style}-lightbox`),
      ).toBeInTheDocument();
      const links = lightboxContainer.querySelectorAll('a');
      expect(links.length).toBeGreaterThan(0);
      fireEvent.click(links[0]);
      expect(onBookNavigate).toHaveBeenCalledTimes(1);
    },
  );

  it('renders collector_spines with 28-36 hybrid real-crop and cover-wrapped spines and zero interactive links', async () => {
    const persisted = makeShowcaseItems(6).map((item, idx) =>
      idx === 0
        ? {
            ...item,
            spineImageUrl:
              'data:image/webp;base64,UklGRkAAAABXRUJQVlA4WAoAAAAQ',
            pageCount: 480,
          }
        : {...item, pageCount: 240 + idx * 50},
    );
    const fallbackShelfBooks = Array.from({length: 34}, (_, i) => ({
      id: `shelf-${i + 1}`,
      libraryId: 'lib-spines',
      title: `Collected Spine ${i + 1}`,
      author: `Author ${i + 1}`,
      coverUrl: `https://covers.example.com/spine-fallback-${i + 1}.jpg`,
      pageCount: 180 + (i % 5) * 95,
      readingStatus: 'unset' as const,
      subgenres: [],
      addedAt: '2026-11-01T00:00:00.000Z',
    }));

    const lib: Library = {
      id: 'lib-spines',
      name: 'Archival Spine Wall',
      ownerId: 'u-1',
      ownerName: 'Ada',
      createdAt: '2026-11-01T00:00:00.000Z',
      heroConfig: {
        style: 'collector_spines',
        items: persisted,
        totalClusters: 4,
        seed: 77,
      },
    };

    const {container: headerContainer, unmount} = render(
      <MemoryRouter>
        <LibraryHeroArtStage
          variant="header"
          library={lib}
          books={fallbackShelfBooks}
        />
      </MemoryRouter>,
    );

    const stage = await screen.findByTestId(
      'hero-style-collector_spines-header',
    );
    expect(stage).toBeInTheDocument();
    expect(stage).toHaveClass('pointer-events-none');
    expect(headerContainer.querySelectorAll('a').length).toBe(0);

    const realCrops = stage.querySelectorAll('[data-spine-mode="real-crop"]');
    const coverWraps = stage.querySelectorAll('[data-spine-mode="cover-wrap"]');
    expect(realCrops.length).toBe(1);
    expect(realCrops.length + coverWraps.length).toBe(36);
    unmount();

    const {container: lightboxContainer} = render(
      <MemoryRouter>
        <LibraryHeroArtStage
          variant="lightbox"
          library={lib}
          books={fallbackShelfBooks}
        />
      </MemoryRouter>,
    );
    expect(
      await screen.findByTestId('hero-style-collector_spines-lightbox'),
    ).toBeInTheDocument();
    expect(lightboxContainer.querySelectorAll('a').length).toBe(0);
  });

  it('renders cover_mosaic with dense 27-card / 42-header quilted cover walls and interactive lightbox links', async () => {
    const onBookNavigate = vi.fn();
    const lib: Library = {
      id: 'lib-mosaic',
      name: 'Mosaic Anthology',
      ownerId: 'u-1',
      ownerName: 'Ada',
      createdAt: '2026-11-01T00:00:00.000Z',
      heroConfig: {
        style: 'cover_mosaic',
        items: makeShowcaseItems(42),
        totalClusters: 5,
        seed: 23,
      },
    };

    const {container: cardContainer, unmount: unmountCard} = render(
      <MemoryRouter>
        <LibraryHeroArtStage variant="card" library={lib} collectionIndex={0} />
      </MemoryRouter>,
    );
    const cardStage = await screen.findByTestId('hero-style-cover_mosaic-card');
    expect(cardStage).toBeInTheDocument();
    expect(cardStage.querySelectorAll('img').length).toBe(27);
    expect(
      cardStage.querySelectorAll('[data-mosaic-size="featured"]').length,
    ).toBe(1);
    expect(cardContainer.querySelectorAll('a').length).toBe(0);
    unmountCard();

    const {container: headerContainer, unmount: unmountHeader} = render(
      <MemoryRouter>
        <LibraryHeroArtStage variant="header" library={lib} />
      </MemoryRouter>,
    );
    const headerStage = await screen.findByTestId(
      'hero-style-cover_mosaic-header',
    );
    expect(headerStage).toBeInTheDocument();
    expect(headerStage.querySelectorAll('img').length).toBe(42);
    expect(
      headerStage.querySelectorAll('[data-mosaic-size="featured"]').length,
    ).toBe(3);
    expect(headerContainer.querySelectorAll('a').length).toBe(0);
    unmountHeader();

    const {container: lightboxContainer} = render(
      <MemoryRouter>
        <LibraryHeroArtStage
          variant="lightbox"
          library={lib}
          onBookNavigate={onBookNavigate}
        />
      </MemoryRouter>,
    );
    const lightboxStage = await screen.findByTestId(
      'hero-style-cover_mosaic-lightbox',
    );
    expect(lightboxStage).toBeInTheDocument();
    const links = lightboxContainer.querySelectorAll('a');
    expect(links.length).toBe(42);
    fireEvent.click(links[0]);
    expect(onBookNavigate).toHaveBeenCalledTimes(1);
  });

  it('renders archival_illustration natively even with zero covers and cycles architectural scenes by seed', async () => {
    const emptyLibScene0: Library = {
      id: 'lib-line-art',
      name: 'Quiet Study',
      ownerId: 'u-1',
      ownerName: 'Ada',
      createdAt: '2026-11-01T00:00:00.000Z',
      heroConfig: {
        style: 'archival_illustration',
        items: [],
        seed: 4,
      },
    };

    const {rerender} = render(
      <MemoryRouter>
        <LibraryHeroArtStage variant="header" library={emptyLibScene0} />
      </MemoryRouter>,
    );

    const stageScene0 = await screen.findByTestId(
      'hero-style-archival_illustration-header',
    );
    expect(stageScene0).toBeInTheDocument();
    expect(stageScene0).toHaveAttribute('data-scene-index', '0');
    expect(
      stageScene0.querySelectorAll('pattern').length,
    ).toBeGreaterThanOrEqual(2);

    rerender(
      <MemoryRouter>
        <LibraryHeroArtStage
          variant="header"
          library={{
            ...emptyLibScene0,
            heroConfig: {
              style: 'archival_illustration',
              items: [],
              seed: 5,
            },
          }}
        />
      </MemoryRouter>,
    );
    expect(
      await screen.findByTestId('hero-style-archival_illustration-header'),
    ).toHaveAttribute('data-scene-index', '1');
  });

  it('renders ai_illustration with dark photo scrim in header and unobstructed full view in lightbox', () => {
    const onDarkScrimChange = vi.fn();
    const lib: Library = {
      id: 'lib-sanctuary',
      name: 'Sunlit Sanctuary',
      ownerId: 'u-1',
      ownerName: 'Ada',
      createdAt: '2026-11-01T00:00:00.000Z',
      heroImageUrl: 'https://storage.example.com/sanctuary.png',
      heroConfig: {
        style: 'ai_illustration',
        items: makeShowcaseItems(3),
        seed: 7,
      },
    };

    const {unmount} = render(
      <MemoryRouter>
        <LibraryHeroArtStage
          variant="header"
          library={lib}
          onDarkScrimChange={onDarkScrimChange}
        />
      </MemoryRouter>,
    );

    expect(
      screen.getByTestId('hero-style-ai_illustration-header'),
    ).toBeInTheDocument();
    const headerImg = screen
      .getByTestId('hero-style-ai_illustration-header')
      .querySelector('img');
    expect(headerImg).toHaveAttribute('fetchpriority', 'high');
    expect(headerImg).toHaveAttribute('decoding', 'async');
    expect(onDarkScrimChange).toHaveBeenCalledWith(true);
    unmount();

    const {container: lightboxContainer} = render(
      <MemoryRouter>
        <LibraryHeroArtStage variant="lightbox" library={lib} />
      </MemoryRouter>,
    );

    const lightboxStage = screen.getByTestId(
      'hero-style-ai_illustration-lightbox',
    );
    expect(lightboxStage).toBeInTheDocument();
    // Lightbox view renders full painting with object-contain and zero dark gradient overlay
    expect(lightboxContainer.querySelector('img')).toHaveClass(
      'object-contain',
    );
    expect(lightboxStage.querySelectorAll('[aria-hidden="true"]').length).toBe(
      0,
    );
  });

  it('supplements sparse persisted cover items from warm fallback books so expanded stages fill cleanly', async () => {
    const lib: Library = {
      id: 'lib-stacks',
      name: 'Defcol',
      ownerId: 'u-1',
      ownerName: 'Ada',
      createdAt: '2026-11-01T00:00:00.000Z',
      heroConfig: {
        style: 'ideal_stacks',
        items: makeShowcaseItems(2),
        totalClusters: 2,
        seed: 19,
      },
    };
    const fallbackBooks = Array.from({length: 8}, (_, i) => ({
      id: `warm-${i + 1}`,
      libraryId: 'lib-stacks',
      title: `Warm Volume ${i + 1}`,
      author: `Author ${i + 1}`,
      coverUrl: `https://covers.example.com/warm-${i + 1}.jpg`,
      readingStatus: 'unset' as const,
      subgenres: [],
      addedAt: '2026-11-01T00:00:00.000Z',
    }));

    render(
      <MemoryRouter>
        <LibraryHeroArtStage
          variant="header"
          library={lib}
          books={fallbackBooks}
        />
      </MemoryRouter>,
    );

    const stage = await screen.findByTestId('hero-style-ideal_stacks-header');
    expect(stage).toBeInTheDocument();
    // Renders 5 upright showcase covers plus horizontal cloth-bound spine stack
    expect(stage.querySelectorAll('img').length).toBe(5);
    expect(screen.getByAltText('Monograph Edition 1')).toBeInTheDocument();
    expect(stage).toHaveTextContent('Warm Volume 4');
  });

  it('evicts broken cover URLs on image error, promotes reserve covers, and falls back to ArchivalParchmentBannerArt when all fail', async () => {
    const lib: Library = {
      id: 'lib-resilient',
      name: 'Resilient Shelf',
      ownerId: 'u-1',
      ownerName: 'Ada',
      createdAt: '2026-11-01T00:00:00.000Z',
      heroConfig: {
        style: 'vitsoe_rail',
        items: makeShowcaseItems(2),
        seed: 9,
      },
    };

    render(
      <MemoryRouter>
        <LibraryHeroArtStage variant="card" library={lib} collectionIndex={1} />
      </MemoryRouter>,
    );

    const firstImg = await screen.findByAltText('Monograph Edition 1');
    fireEvent.error(firstImg);

    expect(screen.queryByAltText('Monograph Edition 1')).toBeNull();
    expect(screen.getByAltText('Monograph Edition 2')).toBeInTheDocument();

    const secondImg = screen.getByAltText('Monograph Edition 2');
    fireEvent.error(secondImg);

    expect(
      screen.getByTestId('archival-parchment-banner-card'),
    ).toHaveTextContent('Archival Collection · Vol. 02');
  });
});
