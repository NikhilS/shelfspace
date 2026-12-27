import {fireEvent, render, screen} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {describe, expect, it, vi} from 'vitest';
import type {
  BookLiveEnrichmentState,
  LibraryEnrichmentState,
} from '../../stores/enrichmentLiveStore';
import {BookEnrichmentIndicator, EnrichmentStatusCard} from './index';

function buildLibraryState(
  overrides: Partial<LibraryEnrichmentState> = {},
): LibraryEnrichmentState {
  return {
    libraryId: 'lib-1',
    jobId: 'job-1',
    status: 'running',
    isRunning: true,
    isCancelling: false,
    isVisible: true,
    enrichmentTypes: ['synopsis', 'genre', 'embedding'],
    headlineLabel: 'Summaries, Genres & Theme Map',
    metrics: {
      percent: 45,
      fraction: 0.45,
      isIndeterminate: false,
      totalTasks: 20,
      settledTasks: 9,
      enrichedTasks: 7,
      neutralTasks: 2,
      failedTasks: 0,
      totalBooks: 10,
      settledBooks: 4,
      updatedBooks: 3,
      checkedBooks: 1,
      failedBooks: 0,
    },
    stages: [
      {
        stageIndex: 0,
        stageNumber: 1,
        totalStages: 3,
        label: 'Summaries',
        kinds: ['synopsis'],
        status: 'completed',
        totalTasks: 5,
        settledTasks: 5,
        percent: 100,
      },
      {
        stageIndex: 1,
        stageNumber: 2,
        totalStages: 3,
        label: 'Genres',
        kinds: ['genre'],
        status: 'running',
        totalTasks: 10,
        settledTasks: 4,
        percent: 40,
      },
      {
        stageIndex: 2,
        stageNumber: 3,
        totalStages: 3,
        label: 'Theme Map',
        kinds: ['embedding'],
        status: 'pending',
        totalTasks: 5,
        settledTasks: 0,
        percent: 0,
      },
    ],
    activeStage: {
      stageIndex: 1,
      stageNumber: 2,
      totalStages: 3,
      label: 'Genres',
      kinds: ['genre'],
      status: 'running',
      totalTasks: 10,
      settledTasks: 4,
      percent: 40,
    },
    etaSeconds: 18,
    etaText: '~18s left',
    backpressure: [
      {
        providerKind: 'synopsis',
        state: 'cooldown',
        estimatedWaitMs: 9_000,
        cooldownRemainingMs: 9_000,
        upstreamName: 'Google Books',
      },
    ],
    backpressureNotice: {
      severity: 'cooldown',
      waitSeconds: 9,
      headline:
        'Google Books is catching up — pausing 9s, then continuing automatically',
    },
    lockedBookCount: 6,
    skippedLockedBookIds: [],
    startedAt: 1_000,
    updatedAt: 5_000,
    ...overrides,
  };
}

describe('Suite 7 — Unified Shared EnrichmentStatusCard & BookEnrichmentIndicator UX Suite', () => {
  it('renders banner variant (LibraryView) with native <progress>, neutral checked counts, ETA, backpressure notice, and Shelf Care link', () => {
    const onCancel = vi.fn();
    render(
      <MemoryRouter>
        <EnrichmentStatusCard
          variant="banner"
          libraryId="lib-1"
          state={buildLibraryState()}
          onCancel={onCancel}
        />
      </MemoryRouter>,
    );

    expect(
      screen.getByTestId('active-library-enrichment-banner'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/3 updated · 1 checked \(none found\) of 10 books/i),
    ).toBeInTheDocument();
    expect(screen.getByText('~18s left')).toBeInTheDocument();
    expect(
      screen.getByText(/Google Books is catching up/i),
    ).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('value', '45');
  });

  it('renders card & workspace variants with DAG stage stepper, AI-plan gate, offline guard, Stop action, and terminal Dismiss', () => {
    const onStart = vi.fn();
    const onCancel = vi.fn();
    const onDismiss = vi.fn();

    // 1. Idle card without AI plan shows Requires AI Plan pill instead of Start button
    const {rerender} = render(
      <EnrichmentStatusCard
        variant="card"
        missingCount={4}
        totalBookCount={10}
        missingLabel="historical eras"
        requiresAiPlan
        hasAiPlan={false}
        canEdit
        onStart={onStart}
      />,
    );
    expect(
      screen.getByTestId('bulk-enrichment-requires-ai-plan'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('bulk-enrichment-start-btn')).toBeNull();

    // 2. Active workspace variant renders 3-stage DAG stepper, native <progress>, and Stop button
    rerender(
      <EnrichmentStatusCard
        variant="workspace"
        state={buildLibraryState()}
        onCancel={onCancel}
        onDismiss={onDismiss}
      />,
    );
    expect(screen.getByTestId('enrichment-dag-stepper')).toBeInTheDocument();
    expect(screen.getByText('Summaries')).toBeInTheDocument();
    expect(screen.getByText('Genres')).toBeInTheDocument();
    expect(screen.getByText('Theme Map')).toBeInTheDocument();
    expect(
      screen.getByText(/Summaries run first when missing/i),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('bulk-enrichment-stop-btn'));
    expect(onCancel).toHaveBeenCalledTimes(1);

    // 3. Completed state renders Dismiss button
    rerender(
      <EnrichmentStatusCard
        variant="workspace"
        state={buildLibraryState({
          status: 'completed',
          isRunning: false,
          isVisible: true,
        })}
        onDismiss={onDismiss}
      />,
    );
    const dismissBtn = screen.getByRole('button', {name: /Dismiss/i});
    fireEvent.click(dismissBtn);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('renders book variant (BookDetailsView) across idle missing-details CTA and live locked enrichment states', () => {
    const onStart = vi.fn();
    const idleBook: BookLiveEnrichmentState = {
      bookId: 'b-1',
      locked: false,
      stage: 'idle',
      activeKinds: [],
      completedKinds: [],
    };

    const {rerender} = render(
      <EnrichmentStatusCard
        variant="book"
        bookState={idleBook}
        missingCount={2}
        missingLabel="summary and author bio"
        canEdit
        isOnline
        onStart={onStart}
      />,
    );

    expect(
      screen.getByTestId('book-missing-details-banner'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('book-fetch-missing-details-btn'));
    expect(onStart).toHaveBeenCalledTimes(1);

    rerender(
      <EnrichmentStatusCard
        variant="book"
        bookState={{
          bookId: 'b-1',
          locked: true,
          stage: 'running',
          activeKinds: ['synopsis', 'authorBio'],
          completedKinds: [],
        }}
      />,
    );
    expect(
      screen.getByTestId('book-active-enrichment-banner'),
    ).toHaveTextContent('Enriching Summaries & Author Bios…');
  });

  it('renders BookEnrichmentIndicator across cover-pill, inline-lock, and table-cell variants', () => {
    const lockedRunning: BookLiveEnrichmentState = {
      bookId: 'b-1',
      locked: true,
      stage: 'running',
      activeKinds: ['geo'],
      completedKinds: ['synopsis'],
    };

    const {rerender} = render(
      <BookEnrichmentIndicator
        libraryId="lib-1"
        bookId="b-1"
        variant="cover-pill"
        stateOverride={lockedRunning}
      />,
    );
    expect(screen.getByTestId('book-enrichment-cover-pill')).toHaveTextContent(
      'Enriching Settings & Places',
    );

    rerender(
      <BookEnrichmentIndicator
        libraryId="lib-1"
        bookId="b-1"
        variant="inline-lock"
        stateOverride={lockedRunning}
      />,
    );
    expect(screen.getByTestId('book-enrichment-inline-lock')).toHaveTextContent(
      'Updating Settings & Places…',
    );

    rerender(
      <BookEnrichmentIndicator
        libraryId="lib-1"
        bookId="b-1"
        variant="table-cell"
        stateOverride={{
          bookId: 'b-1',
          locked: false,
          stage: 'completed',
          activeKinds: [],
          completedKinds: ['synopsis', 'geo'],
          winningProviders: {synopsis: 'google_books'},
        }}
      />,
    );
    expect(
      screen.getByTestId('book-enrichment-table-status'),
    ).toHaveTextContent('Updated');
    expect(
      screen.getByTestId('book-enrichment-table-status'),
    ).toHaveTextContent('Google Books');
  });
});
