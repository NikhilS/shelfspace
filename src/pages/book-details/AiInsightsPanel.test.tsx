import {describe, it, expect, vi, beforeEach} from 'vitest';
import {render, screen, fireEvent} from '@testing-library/react';
import {AiInsightsPanel} from './AiInsightsPanel';
import type {Book} from './useBook';

const mockUseAppPermissions = vi.fn<() => {hasAiPlan: boolean}>();
const mockUseOnlineStatus = vi.fn<() => boolean>();
const mockInternalGenerate = vi.fn<(type: 'catchup' | 'similar') => void>();

vi.mock('../../hooks/useAppPermissions', () => ({
  useAppPermissions: () => mockUseAppPermissions(),
}));

vi.mock('../../hooks/useOnlineStatus', () => ({
  useOnlineStatus: () => mockUseOnlineStatus(),
}));

vi.mock('./useBookInsights', () => ({
  useBookInsights: () => ({
    activeInsight: null,
    insightContent: null,
    isGeneratingInsight: false,
    handleGenerateInsight: mockInternalGenerate,
  }),
}));

const SAMPLE_BOOK: Book = {
  id: 'book-1',
  libraryId: 'lib-1',
  title: 'Piranesi',
  author: 'Susanna Clarke',
  format: 'physical',
  addedAt: '2026-06-01T00:00:00.000Z',
};

describe('AiInsightsPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAppPermissions.mockReturnValue({hasAiPlan: true});
    mockUseOnlineStatus.mockReturnValue(true);
  });

  it('disables insight triggers and shows Requires AI Plan badge when caller lacks AI plan', () => {
    const onGenerate = vi.fn();
    render(
      <AiInsightsPanel
        libraryId="lib-1"
        book={SAMPLE_BOOK}
        canEdit={true}
        hasAiPlan={false}
        handleGenerateInsight={onGenerate}
      />,
    );

    const catchupBtn = screen.getByRole('button', {
      name: /Catch Me Up \(Spoilers\)/i,
    });
    const similarBtn = screen.getByRole('button', {
      name: /Other Books Like This/i,
    });
    expect(catchupBtn).toBeDisabled();
    expect(similarBtn).toBeDisabled();
    expect(
      screen.getByText('Requires AI Plan (Admin-enabled)'),
    ).toBeInTheDocument();

    fireEvent.click(catchupBtn);
    expect(onGenerate).not.toHaveBeenCalled();
  });

  it('disables actions when offline even if caller has AI plan', () => {
    mockUseOnlineStatus.mockReturnValue(false);
    const onGenerate = vi.fn();
    render(
      <AiInsightsPanel
        libraryId="lib-1"
        book={SAMPLE_BOOK}
        canEdit={true}
        hasAiPlan={true}
        handleGenerateInsight={onGenerate}
      />,
    );

    expect(
      screen.getByRole('button', {name: /Catch Me Up \(Spoilers\)/i}),
    ).toBeDisabled();
    expect(
      screen.getByRole('button', {name: /Other Books Like This/i}),
    ).toBeDisabled();
  });

  it('renders loading indicator and markdown insight content in controlled mode', async () => {
    const onGenerate = vi.fn();
    const {rerender} = render(
      <AiInsightsPanel
        libraryId="lib-1"
        book={SAMPLE_BOOK}
        canEdit={true}
        hasAiPlan={true}
        activeInsight="catchup"
        isGeneratingInsight={true}
        insightContent={null}
        handleGenerateInsight={onGenerate}
      />,
    );

    expect(
      screen.getByText('Putting together literary notes...'),
    ).toBeInTheDocument();

    // Progressive streaming: partial chunks render live markdown immediately while still generating
    rerender(
      <AiInsightsPanel
        libraryId="lib-1"
        book={SAMPLE_BOOK}
        canEdit={true}
        hasAiPlan={true}
        activeInsight="similar"
        isGeneratingInsight={true}
        insightContent={'### Comparable Works\n- **The Starless Sea**'}
        handleGenerateInsight={onGenerate}
      />,
    );

    expect(screen.getByText('Streaming literary notes...')).toBeInTheDocument();
    expect(await screen.findByText('Comparable Works')).toBeInTheDocument();
    expect(screen.getByText('The Starless Sea')).toBeInTheDocument();

    rerender(
      <AiInsightsPanel
        libraryId="lib-1"
        book={SAMPLE_BOOK}
        canEdit={true}
        hasAiPlan={true}
        activeInsight="similar"
        isGeneratingInsight={false}
        insightContent={'### Comparable Works\n- **The Starless Sea**'}
        handleGenerateInsight={onGenerate}
      />,
    );

    expect(screen.queryByText('Streaming literary notes...')).toBeNull();
    expect(await screen.findByText('Comparable Works')).toBeInTheDocument();
    expect(screen.getByText('The Starless Sea')).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', {name: /Catch Me Up \(Spoilers\)/i}),
    );
    expect(onGenerate).toHaveBeenCalledWith('catchup');
  });

  it('delegates to internal useBookInsights hook when rendered uncontrolled', () => {
    render(
      <AiInsightsPanel
        libraryId="lib-1"
        book={SAMPLE_BOOK}
        canEdit={true}
        hasAiPlan={true}
      />,
    );

    fireEvent.click(
      screen.getByRole('button', {name: /Other Books Like This/i}),
    );
    expect(mockInternalGenerate).toHaveBeenCalledWith('similar');
  });
});
