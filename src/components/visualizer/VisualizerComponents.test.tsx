import {describe, it, expect, vi} from 'vitest';
import {render, screen, fireEvent} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import type {VisualizerEnrichmentState} from '../../hooks/useVisualizerData';
import {VisualizerControlsSection} from './VisualizerControlsSection';
import {VisualizerEnrichmentCard} from './VisualizerEnrichmentCard';
import {VisualizerFilterDeck} from './VisualizerFilterDeck';
import {VisualizerPageHeader} from './VisualizerPageHeader';

vi.mock('../import/EnrichmentNotifyButton', () => ({
  EnrichmentNotifyButton: () => (
    <button type="button" data-testid="enrichment-notify-btn">
      Notify me
    </button>
  ),
}));

describe('Shared Visualizer Components', () => {
  it('renders VisualizerPageHeader metrics and adapts Filters jump button cue across idle, unmapped, active, and backfilling states', () => {
    const onJumpToFilters = vi.fn();

    const {rerender} = render(
      <MemoryRouter>
        <VisualizerPageHeader
          libraryId="lib-1"
          isReadingMode={false}
          title="Literary World Map"
          metrics={[
            {id: 'books', value: 12, label: 'Mapped Books'},
            {id: 'regions', value: 4, label: 'Regions'},
          ]}
          onJumpToFilters={onJumpToFilters}
          activeFilterCount={0}
          missingCount={0}
          canEditEnrichment={true}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText('Back to Library')).toBeInTheDocument();
    expect(screen.getByText('Literary World Map')).toBeInTheDocument();
    expect(screen.getByText('Mapped Books')).toBeInTheDocument();

    const jumpBtn = screen.getByTestId('visualizer-filters-jump-btn');
    expect(jumpBtn).toHaveTextContent('Filters');
    fireEvent.click(jumpBtn);
    expect(onJumpToFilters).toHaveBeenCalledTimes(1);

    rerender(
      <MemoryRouter>
        <VisualizerPageHeader
          libraryId={undefined}
          isReadingMode={true}
          title="Literary World Map"
          onJumpToFilters={onJumpToFilters}
          activeFilterCount={0}
          missingCount={5}
          canEditEnrichment={true}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText('Back to Reading Room')).toBeInTheDocument();
    expect(screen.getByTestId('visualizer-filters-jump-btn')).toHaveTextContent(
      'Filters · 5 unmapped',
    );

    rerender(
      <MemoryRouter>
        <VisualizerPageHeader
          libraryId="lib-1"
          isReadingMode={false}
          title="Literary World Map"
          onJumpToFilters={onJumpToFilters}
          activeFilterCount={2}
          missingCount={5}
          canEditEnrichment={true}
        />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('visualizer-filters-jump-btn')).toHaveTextContent(
      'Filters · 2',
    );

    rerender(
      <MemoryRouter>
        <VisualizerPageHeader
          libraryId="lib-1"
          isReadingMode={false}
          title="Literary World Map"
          onJumpToFilters={onJumpToFilters}
          activeFilterCount={2}
          isBackfilling={true}
          missingCount={5}
          canEditEnrichment={true}
        />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('visualizer-filters-jump-btn')).toHaveTextContent(
      'Mapping…',
    );
  });

  it('renders VisualizerFilterDeck search, status pills with clean accessible names, display groups, and 1-tap Reset all', () => {
    const onSearchChange = vi.fn();
    const onStatusFilterChange = vi.fn();
    const onResetFilters = vi.fn();

    render(
      <VisualizerFilterDeck
        title="Filters & Map Display"
        subtitle="Narrow your collection."
        searchId="test-search"
        searchQuery="Melville"
        searchPlaceholder="Search books..."
        onSearchChange={onSearchChange}
        statusFilter="finished"
        statusCounts={{
          all: 10,
          reading: 2,
          finished: 4,
          want_to_read: 1,
          unread: 3,
        }}
        onStatusFilterChange={onStatusFilterChange}
        displayGroups={[
          {
            id: 'view',
            label: 'Map View',
            control: <div data-testid="custom-display-control">Pins</div>,
          },
        ]}
        activeFilterCount={2}
        onResetFilters={onResetFilters}
        footer={<div data-testid="deck-footer">Legend</div>}
      />,
    );

    expect(
      screen.getByTestId('visualizer-active-filter-count'),
    ).toHaveTextContent('2 active');
    expect(screen.getByTestId('custom-display-control')).toBeInTheDocument();
    expect(screen.getByTestId('deck-footer')).toBeInTheDocument();

    // Accessible name stays clean ("Finished") even while numeric badge renders visually
    const finishedBtn = screen.getByRole('button', {name: 'Finished'});
    expect(finishedBtn).toHaveAttribute('aria-pressed', 'true');
    expect(finishedBtn).toHaveAttribute('title', 'Finished (4)');

    fireEvent.click(screen.getByRole('button', {name: 'Reading'}));
    expect(onStatusFilterChange).toHaveBeenCalledWith('reading');

    fireEvent.click(screen.getByTestId('visualizer-reset-filters-btn'));
    expect(onResetFilters).toHaveBeenCalledTimes(1);
  });

  it('connects VisualizerEnrichmentCard and VisualizerControlsSection to enrichment state with coverage meter', () => {
    const start = vi.fn();
    const cancel = vi.fn();
    const dismiss = vi.fn();

    const baseLiveState: VisualizerEnrichmentState['liveState'] = {
      libraryId: 'lib-1',
      jobId: null,
      status: 'idle',
      isRunning: false,
      isCancelling: false,
      isVisible: false,
      enrichmentTypes: [],
      headlineLabel: 'Places',
      metrics: {
        percent: 0,
        fraction: 0,
        isIndeterminate: false,
        totalTasks: 0,
        settledTasks: 0,
        enrichedTasks: 0,
        neutralTasks: 0,
        failedTasks: 0,
        totalBooks: 0,
        settledBooks: 0,
        updatedBooks: 0,
        checkedBooks: 0,
        failedBooks: 0,
      },
      stages: [],
      activeStage: null,
      etaSeconds: null,
      etaText: null,
      backpressure: [],
      backpressureNotice: null,
      lockedBookCount: 0,
      skippedLockedBookIds: [],
      startedAt: 0,
      updatedAt: 0,
    };

    const idleEnrichment: VisualizerEnrichmentState = {
      isBackfilling: false,
      progress: {completed: 0, failed: 0, total: 0},
      liveState: baseLiveState,
      missingCount: 3,
      totalBookCount: 10,
      canEdit: true,
      hasAiPlan: true,
      isOnline: true,
      start,
      cancel,
      dismiss,
    };

    const {rerender} = render(
      <VisualizerControlsSection
        id="shared-controls"
        ariaLabel="Shared controls"
      >
        <VisualizerEnrichmentCard
          enrichment={idleEnrichment}
          title="Scanning Settings"
          description="Mapping places..."
          missingLabel="literary settings"
          ctaButtonLabel="Map Missing Settings"
          accent="atlas"
        />
      </VisualizerControlsSection>,
    );

    expect(
      screen.getByRole('region', {name: 'Shared controls'}),
    ).toHaveAttribute('id', 'shared-controls');
    expect(screen.getByTestId('bulk-enrichment-coverage')).toHaveTextContent(
      '7/10 mapped (70%)',
    );
    fireEvent.click(screen.getByTestId('bulk-enrichment-start-btn'));
    expect(start).toHaveBeenCalledTimes(1);

    rerender(
      <VisualizerControlsSection
        id="shared-controls"
        ariaLabel="Shared controls"
      >
        <VisualizerEnrichmentCard
          enrichment={{
            ...idleEnrichment,
            isBackfilling: true,
            progress: {completed: 1, failed: 0, total: 3},
            liveState: {
              ...baseLiveState,
              jobId: 'job-vis-1',
              status: 'running',
              isRunning: true,
              isVisible: true,
              enrichmentTypes: ['geo'],
              metrics: {
                ...baseLiveState.metrics,
                percent: 33,
                fraction: 1 / 3,
                totalTasks: 3,
                settledTasks: 1,
                enrichedTasks: 1,
                totalBooks: 3,
                settledBooks: 1,
                updatedBooks: 1,
              },
            },
          }}
          title="Scanning Settings"
          description="Mapping places..."
          missingLabel="literary settings"
          ctaButtonLabel="Map Missing Settings"
          accent="atlas"
        />
      </VisualizerControlsSection>,
    );

    expect(
      screen.getByTestId('bulk-enrichment-progress-banner'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('bulk-enrichment-stop-btn'));
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});
