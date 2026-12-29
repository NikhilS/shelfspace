import {describe, it, expect, vi} from 'vitest';
import {render, screen, fireEvent, waitFor} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {SuggestedNextReadsCard} from './SuggestedNextReadsCard';
import type {BookRecommendationItem} from '../../schemas/recommendation';

const sampleRecommendations: BookRecommendationItem[] = [
  {
    id: 'rec-shelf-1',
    title: 'The Dispossessed',
    author: 'Ursula K. Le Guin',
    primaryGenre: 'Science Fiction',
    source: 'shelf',
    reason: 'An ambiguous utopia across twin worlds.',
    matchTag: 'From Your Libraries · Shared Family Library',
    libraryId: 'lib-2',
    libraryName: 'Shared Family Library',
    bookId: 'b-lib2-unread',
    readingStatus: 'unset',
  },
  {
    id: 'rec-ai-1',
    title: 'Hyperion',
    author: 'Dan Simmons',
    isbn: '9780553283686',
    primaryGenre: 'Science Fiction',
    source: 'ai_curator',
    reason: 'Echoes the sweeping ecological and political scale of Dune.',
    matchTag: 'Because you loved Dune',
  },
];

describe('SuggestedNextReadsCard', () => {
  it('renders recommendation slide, non-wrapping stepper, pinned refresh button, and balanced category filter tabs', () => {
    const onFilterChange = vi.fn();
    const onRefresh = vi.fn();
    const twelveRecommendations: BookRecommendationItem[] = Array.from(
      {length: 12},
      (_, index) => ({
        ...sampleRecommendations[index % 2],
        id: `rec-dozen-${index + 1}`,
        title:
          index === 0
            ? 'The Dispossessed'
            : `Curated Volume ${String(index + 1)}`,
      }),
    );

    render(
      <MemoryRouter>
        <SuggestedNextReadsCard
          recommendations={twelveRecommendations}
          activeFilter="all"
          onFilterChange={onFilterChange}
          onRefresh={onRefresh}
        />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('suggested-next-reads-card')).toBeInTheDocument();
    expect(screen.getByText('Suggested Next Reads')).toBeInTheDocument();

    const stepIndicator = screen.getByTestId('suggestions-step-indicator');
    expect(stepIndicator).toHaveTextContent('1 / 12');
    expect(stepIndicator.className).toContain('whitespace-nowrap');

    expect(screen.getAllByText('The Dispossessed').length).toBeGreaterThan(0);
    expect(
      screen.getAllByText('In Your Library · Science Fiction').length,
    ).toBeGreaterThan(0);

    fireEvent.click(
      screen.getByRole('button', {name: 'Refresh book suggestions'}),
    );
    expect(onRefresh).toHaveBeenCalledTimes(1);

    expect(
      screen.getByRole('tab', {name: 'All Suggestions'}),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('tab', {name: 'New Discoveries'}),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('tab', {name: 'Series & Authors'}),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', {name: 'On Your Shelves'}));
    expect(onFilterChange).toHaveBeenCalledWith('from_shelves');
  });

  it('invokes status and want-to-read handlers when action buttons are clicked', async () => {
    const onUpdateShelfBookStatus = vi.fn().mockResolvedValue(undefined);
    const onAddExternalToWantToRead = vi.fn().mockResolvedValue(undefined);

    render(
      <MemoryRouter>
        <SuggestedNextReadsCard
          recommendations={[sampleRecommendations[0]]}
          activeFilter="from_shelves"
          onFilterChange={vi.fn()}
          onRefresh={vi.fn()}
          onUpdateShelfBookStatus={onUpdateShelfBookStatus}
          onAddExternalToWantToRead={onAddExternalToWantToRead}
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', {name: /Start Reading/i}));
    await waitFor(() => {
      expect(onUpdateShelfBookStatus).toHaveBeenCalledWith(
        'lib-2',
        'b-lib2-unread',
        'reading',
      );
    });
    expect(screen.getByText('Reading Now')).toBeInTheDocument();
  });

  it('switches reading mood and invokes dismiss handler when Not for me is clicked', () => {
    const onMoodChange = vi.fn();
    const onDismissRecommendation = vi.fn();

    render(
      <MemoryRouter>
        <SuggestedNextReadsCard
          recommendations={sampleRecommendations}
          activeFilter="all"
          onFilterChange={vi.fn()}
          activeMood="balanced"
          onMoodChange={onMoodChange}
          onRefresh={vi.fn()}
          onDismissRecommendation={onDismissRecommendation}
        />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('suggestions-mood-bar')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Short Read'}));
    expect(onMoodChange).toHaveBeenCalledWith('short_read');

    const dismissButtons = screen.getAllByTestId('dismiss-recommendation-btn');
    fireEvent.click(dismissButtons[0]);
    expect(onDismissRecommendation).toHaveBeenCalledWith(
      sampleRecommendations[0],
    );
  });
});
