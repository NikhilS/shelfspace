import {describe, expect, it, vi} from 'vitest';
import {fireEvent, render, screen} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import type {Book, Library} from '../../types';
import {LibraryHeader} from './LibraryHeader';

describe('LibraryHeader - Full-Bleed Static Hero Stage & Style Picker', () => {
  const mockLibrary: Library = {
    id: 'lib-1',
    name: 'Athenaeum Collection',
    ownerId: 'u1',
    ownerName: 'Alex Reader',
    createdAt: '2026-12-01T00:00:00.000Z',
    access: {'alex@reader.com': 'owner'},
    heroConfig: {
      style: 'spotlight',
      seed: 42,
      source: 'rendered',
      renderId: 'r_spot_1',
      renditions: {
        panorama: 'https://storage.example.com/spot-panorama.webp',
        standard: 'https://storage.example.com/spot-standard.webp',
        compact: 'https://storage.example.com/spot-compact.webp',
      },
      composition: {
        genres: ['Science Fiction', 'History'],
        regions: ['North America', 'Europe'],
      },
      featured: [
        {
          bookId: 'b1',
          title: 'The Left Hand of Darkness',
          author: 'Ursula K. Le Guin',
          coverUrl: 'https://covers.example.com/lefthand.jpg',
        },
      ],
    },
  };

  const mockBooks: Book[] = Array.from({length: 18}, (_, idx) => ({
    id: `b${idx + 1}`,
    title: idx === 0 ? 'The Left Hand of Darkness' : `Book ${idx + 1}`,
    author: idx === 0 ? 'Ursula K. Le Guin' : `Author ${idx + 1}`,
    libraryId: 'lib-1',
    primaryGenre: 'Science Fiction',
    subgenres: ['Space Opera'],
    readingStatus: 'reading',
    coverUrl: `https://covers.example.com/book-${idx + 1}.jpg`,
    addedAt: '2026-12-01T00:00:00.000Z',
  }));

  it('renders tall full-bleed responsive header with static hero-art-header stage and dissolve mask', () => {
    const {container} = render(
      <MemoryRouter>
        <LibraryHeader
          library={mockLibrary}
          books={mockBooks}
          isOwner={true}
          canEdit={true}
        />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('hero-art-header')).toHaveAttribute(
      'data-hero-style',
      'spotlight',
    );

    const headerRoot = container.firstChild as HTMLElement;
    expect(headerRoot).toHaveClass('min-h-[304px]');
    expect(headerRoot).toHaveClass('sm:min-h-[364px]');
    expect(headerRoot).toHaveClass('md:min-h-[420px]');
    expect(headerRoot).toHaveClass('lg:min-h-[456px]');

    const heroStage = screen.getByTestId('library-header-banner-lib-1');
    expect(heroStage).toHaveClass('pointer-events-none');
    expect(heroStage.querySelector('.hero-stage-dissolve-mask')).not.toBeNull();
  });

  it('displays library title, book count, and dark-glass Reading Room navigation', () => {
    render(
      <MemoryRouter>
        <LibraryHeader
          library={mockLibrary}
          books={mockBooks}
          isOwner={true}
          canEdit={true}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText('Athenaeum Collection')).toBeInTheDocument();
    expect(screen.getByText(/18 books • Owned by you/i)).toBeInTheDocument();
    expect(screen.getByText('Reading Room')).toBeInTheDocument();
  });

  it('renders read-only badge and hides hero edit controls for viewer role', () => {
    render(
      <MemoryRouter>
        <LibraryHeader
          library={mockLibrary}
          books={mockBooks}
          isOwner={false}
          role="viewer"
          canEdit={false}
          onSelectHeroStyle={vi.fn()}
          onReshuffleHero={vi.fn()}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText('Read-Only')).toBeInTheDocument();
    expect(screen.getByText(/Shared by Alex Reader/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Hero Art Style/i)).toBeNull();
    expect(screen.queryByLabelText('Reshuffle Covers')).toBeNull();
  });

  it('opens HeroStylePickerDialog with all 7 styles, enforces AI & cover count availability, and invokes selection', async () => {
    const onSelectHeroStyle = vi.fn();
    const onReshuffleHero = vi.fn();
    const {container} = render(
      <MemoryRouter>
        <LibraryHeader
          library={mockLibrary}
          books={mockBooks}
          isOwner={true}
          canEdit={true}
          hasAiPlan={false}
          onSelectHeroStyle={onSelectHeroStyle}
          onReshuffleHero={onReshuffleHero}
        />
      </MemoryRouter>,
    );

    const reshuffleBtn = screen.getByLabelText('Reshuffle Covers');
    fireEvent.click(reshuffleBtn);
    expect(onReshuffleHero).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByLabelText(/Hero Art Style/i));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toBeInTheDocument();
    expect(container.contains(dialog)).toBe(false);

    const radioOptions = screen.getAllByRole('radio');
    expect(radioOptions).toHaveLength(7);

    // Spectrum needs 24 covers (library has 18) -> disabled
    expect(screen.getByRole('radio', {name: /Spectrum/i})).toBeDisabled();
    // Sanctuary requires AI plan -> disabled when hasAiPlan=false
    expect(
      screen.getByRole('radio', {name: /Illustrated Sanctuary/i}),
    ).toBeDisabled();
    // Studio Poster works without AI plan (bundled fallback) -> enabled
    expect(
      screen.getByRole('radio', {name: /Studio Poster/i}),
    ).not.toBeDisabled();

    // Duotone Press needs 16 covers -> enabled for 18 books
    const duotoneOption = screen.getByRole('radio', {name: /Duotone Press/i});
    expect(duotoneOption).not.toBeDisabled();
    fireEvent.click(duotoneOption);
    expect(onSelectHeroStyle).toHaveBeenCalledWith('duotone_press');
  });

  it('opens LibraryHeroLightboxDialog with zoom, WebP download, composition placard, and Featured Books', async () => {
    const onReshuffleHero = vi.fn();
    render(
      <MemoryRouter>
        <LibraryHeader
          library={mockLibrary}
          books={mockBooks}
          isOwner={true}
          canEdit={true}
          onReshuffleHero={onReshuffleHero}
          onSelectHeroStyle={vi.fn()}
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByLabelText('Expand Hero Artwork'));

    expect(
      await screen.findByTestId('library-hero-lightbox-stage'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('hero-art-lightbox')).toHaveAttribute(
      'data-hero-style',
      'spotlight',
    );
    expect(screen.getByText('Featured Books')).toBeInTheDocument();
    expect(screen.getByText('The Left Hand of Darkness')).toBeInTheDocument();
    expect(
      screen.getByText(/Science Fiction · History — North America · Europe/),
    ).toBeInTheDocument();

    const downloadLink = screen.getByLabelText('Download hero artwork');
    expect(downloadLink).toHaveAttribute(
      'href',
      'https://storage.example.com/spot-panorama.webp',
    );

    fireEvent.click(screen.getByLabelText('Zoom into artwork'));
    expect(screen.getByLabelText('Reset artwork zoom')).toBeInTheDocument();
  });
});
