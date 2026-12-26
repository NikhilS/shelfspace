import {describe, it, expect, vi, beforeEach} from 'vitest';
import {render, screen, fireEvent} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {ActiveLibraryEnrichmentBanner} from './ActiveLibraryEnrichmentBanner';
import type {Book} from '../../types';

const mockUseBulkEnrichment = vi.fn<(opts: unknown) => unknown>();

vi.mock('../../hooks/useBulkEnrichment', () => ({
  useBulkEnrichment: (opts: unknown) => mockUseBulkEnrichment(opts),
}));

vi.mock('../../components/import/EnrichmentNotifyButton', () => ({
  EnrichmentNotifyButton: () => (
    <button type="button" data-testid="notify-btn">
      Notify
    </button>
  ),
}));

const sampleBooks: Book[] = [
  {
    id: 'b1',
    title: 'Dune',
    author: 'Frank Herbert',
    addedAt: '2026-01-01T00:00:00.000Z',
  },
];

describe('ActiveLibraryEnrichmentBanner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('always configures autoTrigger=false and autoReattach=true and renders null when idle', () => {
    mockUseBulkEnrichment.mockReturnValue({
      isBackfilling: false,
      progress: {completed: 0, failed: 0, total: 0},
      activeEnrichmentType: 'geo',
      activeWave: null,
      cancelEnrichment: vi.fn(),
    });

    const {container} = render(
      <MemoryRouter>
        <ActiveLibraryEnrichmentBanner
          libraryId="lib-1"
          books={sampleBooks}
          canEdit={true}
        />
      </MemoryRouter>,
    );

    expect(container.firstChild).toBeNull();
    expect(mockUseBulkEnrichment).toHaveBeenCalledWith(
      expect.objectContaining({
        libraryId: 'lib-1',
        autoTrigger: false,
        autoReattach: true,
        reattachAnyType: true,
      }),
    );
  });

  it('shows live progress with View in Shelf Care and Stop for editors, and read-only progress for viewers', () => {
    const cancelEnrichment = vi.fn();
    mockUseBulkEnrichment.mockReturnValue({
      isBackfilling: true,
      progress: {completed: 4, failed: 1, total: 10},
      activeEnrichmentType: 'coverImage',
      activeWave: {
        waveNumber: 1,
        totalWaves: 2,
        tier: 'catalog',
        remainingInWave: 5,
      },
      cancelEnrichment,
    });

    const {rerender} = render(
      <MemoryRouter>
        <ActiveLibraryEnrichmentBanner
          libraryId="lib-1"
          books={sampleBooks}
          canEdit={false}
        />
      </MemoryRouter>,
    );

    expect(
      screen.getByTestId('active-library-enrichment-banner'),
    ).toBeInTheDocument();
    expect(screen.getByText(/Pass 1 of 2: Catalog lookup/)).toBeInTheDocument();
    expect(screen.queryByText('View in Shelf Care')).toBeNull();
    expect(screen.queryByRole('button', {name: /Stop/i})).toBeNull();

    rerender(
      <MemoryRouter>
        <ActiveLibraryEnrichmentBanner
          libraryId="lib-1"
          books={sampleBooks}
          canEdit={true}
        />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('link', {name: /View in Shelf Care/i}),
    ).toHaveAttribute('href', '/library/lib-1/shelf-care');
    fireEvent.click(screen.getByRole('button', {name: /Stop/i}));
    expect(cancelEnrichment).toHaveBeenCalledTimes(1);
  });
});
