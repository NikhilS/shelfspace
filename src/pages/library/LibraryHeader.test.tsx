import {describe, it, expect, vi} from 'vitest';
import {fireEvent, render, screen} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {LibraryHeader} from './LibraryHeader';
import {type Library, type Book} from '../../types';

describe('LibraryHeader - Adaptive Density & Curated Hero Controls', () => {
  const mockLibrary: Library = {
    id: 'lib-1',
    name: 'Athenaeum Collection',
    ownerId: 'u1',
    ownerName: 'Alex Reader',
    createdAt: '2024-01-01',
    access: {'alex@reader.com': 'owner'},
  };

  const mockBooks: Book[] = [
    {
      id: 'b1',
      title: 'The Left Hand of Darkness',
      author: 'Ursula K. Le Guin',
      libraryId: 'lib-1',
      primaryGenre: 'Science Fiction',
      subgenres: ['Space Opera'],
      readingStatus: 'reading',
      coverUrl: 'https://covers.example.com/lefthand.jpg',
      addedAt: '2024-01-01',
    },
  ];

  it('renders with tall full-bleed responsive height classes and ambient non-clickable stage', async () => {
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

    expect(
      await screen.findByTestId('hero-style-vitsoe_rail-header'),
    ).toBeInTheDocument();

    const headerRoot = container.firstChild as HTMLElement;
    expect(headerRoot).toHaveClass('min-h-[304px]');
    expect(headerRoot).toHaveClass('sm:min-h-[364px]');
    expect(headerRoot).toHaveClass('md:min-h-[420px]');
    expect(headerRoot).toHaveClass('lg:min-h-[456px]');

    const heroStage = screen.getByTestId('library-header-banner-lib-1');
    expect(heroStage).toHaveClass('pointer-events-none');
    expect(heroStage.querySelector('.hero-stage-dissolve-mask')).not.toBeNull();
  });

  it('displays library title, volume count, and ownership metadata', () => {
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
    expect(screen.getByText(/1 book • Owned by you/i)).toBeInTheDocument();
    expect(screen.getByText('Reading Room')).toBeInTheDocument();
  });

  it('renders read-only badge and hides hero edit controls for viewer role', () => {
    const onSelectHeroStyle = vi.fn();
    const onReshuffleHero = vi.fn();
    render(
      <MemoryRouter>
        <LibraryHeader
          library={mockLibrary}
          books={mockBooks}
          isOwner={false}
          role="viewer"
          canEdit={false}
          onSelectHeroStyle={onSelectHeroStyle}
          onReshuffleHero={onReshuffleHero}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText('Read-Only')).toBeInTheDocument();
    expect(screen.getByText(/Shared by Alex Reader/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Hero Art Style/i)).toBeNull();
    expect(screen.queryByLabelText('Reshuffle Hero Books')).toBeNull();
  });

  it('opens portal-backed HeroStylePickerDialog with all 9 styles unclipped and supports style switching & reshuffling', async () => {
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

    const reshuffleBtn = screen.getByLabelText('Reshuffle Hero Books');
    expect(reshuffleBtn).not.toBeDisabled();
    fireEvent.click(reshuffleBtn);
    expect(onReshuffleHero).toHaveBeenCalledTimes(1);

    const styleBtn = screen.getByLabelText(/Hero Art Style/i);
    fireEvent.click(styleBtn);

    // Dialog renders in document.body portal (outside header container) so all 9 options are visible on mobile
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toBeInTheDocument();
    expect(container.contains(dialog)).toBe(false);

    const radioOptions = screen.getAllByRole('radio');
    expect(radioOptions.length).toBe(9);

    // 3 clear style categories keep the 9 showcase layouts scannable
    expect(screen.getByText('Architectural Shelves')).toBeInTheDocument();
    expect(screen.getByText('Editorial Grids')).toBeInTheDocument();
    expect(screen.getByText('Illustrated')).toBeInTheDocument();

    expect(
      screen.getByRole('radio', {name: /Collector's Spine Row/i}),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('radio', {name: /Dense Cover Mosaic/i}),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('radio', {name: /Studio Line Illustration/i}),
    ).toBeInTheDocument();

    // AI style option is disabled when hasAiPlan is false, while Studio Line Illustration remains enabled
    const aiOption = screen.getByRole('radio', {
      name: /Illustrated Sanctuary/i,
    });
    expect(aiOption).toBeDisabled();
    expect(
      screen.getByRole('radio', {name: /Studio Line Illustration/i}),
    ).not.toBeDisabled();

    // Selecting Collector's Spine Row invokes callback and closes dialog
    const spinesOption = screen.getByRole('radio', {
      name: /Collector's Spine Row/i,
    });
    fireEvent.click(spinesOption);
    expect(onSelectHeroStyle).toHaveBeenCalledWith('collector_spines');
  });

  it('preserves legacy Refresh Banner trigger when only onRefreshHero is supplied', () => {
    const onRefreshHero = vi.fn();
    render(
      <MemoryRouter>
        <LibraryHeader
          library={mockLibrary}
          books={mockBooks}
          isOwner={true}
          canEdit={true}
          onRefreshHero={onRefreshHero}
        />
      </MemoryRouter>,
    );

    const refreshBtn = screen.getByTitle('Refresh Banner');
    expect(refreshBtn).toBeInTheDocument();
    fireEvent.click(refreshBtn);
    expect(onRefreshHero).toHaveBeenCalledTimes(1);
  });

  it('opens expanded LibraryHeroLightboxDialog from the corner Expand Hero Artwork button and supports live reshuffle and Featured Books links', async () => {
    const onReshuffleHero = vi.fn();
    const onSelectHeroStyle = vi.fn();
    render(
      <MemoryRouter>
        <LibraryHeader
          library={mockLibrary}
          books={mockBooks}
          isOwner={true}
          canEdit={true}
          onReshuffleHero={onReshuffleHero}
          onSelectHeroStyle={onSelectHeroStyle}
        />
      </MemoryRouter>,
    );

    const expandBtn = screen.getByLabelText('Expand Hero Artwork');
    fireEvent.click(expandBtn);

    expect(
      await screen.findByTestId('library-hero-lightbox-stage'),
    ).toBeInTheDocument();
    expect(
      await screen.findByTestId('hero-style-vitsoe_rail-lightbox'),
    ).toBeInTheDocument();
    expect(screen.getByText('Featured Books')).toBeInTheDocument();
    expect(screen.getByText('The Left Hand of Darkness')).toBeInTheDocument();

    // Live reshuffle inside expanded view invokes callback
    const reshuffleButtons = screen.getAllByLabelText('Reshuffle Hero Books');
    fireEvent.click(reshuffleButtons[reshuffleButtons.length - 1]);
    expect(onReshuffleHero).toHaveBeenCalledTimes(1);
  });

  it('supports interactive optical zoom and download when expanding an Illustrated Sanctuary hero image (including for viewers)', async () => {
    const illustratedLib: Library = {
      ...mockLibrary,
      heroImageUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',
      heroConfig: {
        style: 'ai_illustration',
        items: [],
        totalClusters: 4,
        seed: 42,
      },
    };

    render(
      <MemoryRouter>
        <LibraryHeader
          library={illustratedLib}
          books={mockBooks}
          isOwner={false}
          role="viewer"
          canEdit={false}
        />
      </MemoryRouter>,
    );

    // Even read-only viewers can expand and appreciate the hero artwork
    const expandBtn = screen.getByLabelText('Expand Hero Artwork');
    fireEvent.click(expandBtn);

    expect(
      await screen.findByTestId('hero-style-ai_illustration-lightbox'),
    ).toBeInTheDocument();
    expect(screen.getByText('4 shelf themes')).toBeInTheDocument();
    expect(
      screen.getByLabelText('Download hero illustration'),
    ).toBeInTheDocument();

    const zoomBtn = screen.getByLabelText('Zoom into artwork');
    fireEvent.click(zoomBtn);
    expect(screen.getByLabelText('Reset artwork zoom')).toBeInTheDocument();
  });
});
