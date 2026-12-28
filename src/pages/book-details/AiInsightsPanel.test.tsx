import {describe, it, expect, vi, beforeEach} from 'vitest';
import {render, screen, fireEvent} from '@testing-library/react';
import {AiInsightsPanel} from './AiInsightsPanel';

const mockUseAppPermissions = vi.fn<() => {hasAiPlan: boolean}>();
const mockUseOnlineStatus = vi.fn<() => boolean>();

vi.mock('../../hooks/useAppPermissions', () => ({
  useAppPermissions: () => mockUseAppPermissions(),
}));

vi.mock('../../hooks/useOnlineStatus', () => ({
  useOnlineStatus: () => mockUseOnlineStatus(),
}));

describe('AiInsightsPanel (Literary Companion)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAppPermissions.mockReturnValue({hasAiPlan: true});
    mockUseOnlineStatus.mockReturnValue(true);
  });

  it('disables insight triggers and shows Requires AI Plan badge when caller lacks AI plan', () => {
    const onGenerate = vi.fn();
    render(
      <AiInsightsPanel
        hasAiPlan={false}
        activeInsight={null}
        insightContent={null}
        isGeneratingInsight={false}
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
        hasAiPlan={true}
        activeInsight={null}
        insightContent={null}
        isGeneratingInsight={false}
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

  it('renders spoiler badge, progressive streaming markdown, and onClearInsight close control', async () => {
    const onGenerate = vi.fn();
    const onClear = vi.fn();
    const {rerender} = render(
      <AiInsightsPanel
        hasAiPlan={true}
        activeInsight="catchup"
        isGeneratingInsight={true}
        insightContent={null}
        handleGenerateInsight={onGenerate}
        onClearInsight={onClear}
      />,
    );

    expect(
      screen.getByText('Putting together literary notes...'),
    ).toBeInTheDocument();
    expect(screen.getByText('Contains Spoilers')).toBeInTheDocument();

    rerender(
      <AiInsightsPanel
        hasAiPlan={true}
        activeInsight="similar"
        isGeneratingInsight={true}
        insightContent={'### Comparable Works\n- **The Starless Sea**'}
        handleGenerateInsight={onGenerate}
        onClearInsight={onClear}
      />,
    );

    expect(screen.getByText('Streaming literary notes...')).toBeInTheDocument();
    expect(await screen.findByText('Comparable Works')).toBeInTheDocument();
    expect(screen.getByText('The Starless Sea')).toBeInTheDocument();

    rerender(
      <AiInsightsPanel
        hasAiPlan={true}
        activeInsight="similar"
        isGeneratingInsight={false}
        insightContent={'### Comparable Works\n- **The Starless Sea**'}
        handleGenerateInsight={onGenerate}
        onClearInsight={onClear}
      />,
    );

    expect(screen.queryByText('Streaming literary notes...')).toBeNull();
    fireEvent.click(screen.getByTestId('close-ai-insight-btn'));
    expect(onClear).toHaveBeenCalledTimes(1);

    fireEvent.click(
      screen.getByRole('button', {name: /Catch Me Up \(Spoilers\)/i}),
    );
    expect(onGenerate).toHaveBeenCalledWith('catchup');
  });
});
