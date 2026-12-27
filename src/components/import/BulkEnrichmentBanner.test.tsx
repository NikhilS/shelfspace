import {describe, it, expect, vi} from 'vitest';
import {render, screen, fireEvent} from '@testing-library/react';
import {BulkEnrichmentBanner} from './BulkEnrichmentBanner';

vi.mock('./EnrichmentNotifyButton', () => ({
  EnrichmentNotifyButton: () => (
    <button type="button" data-testid="enrichment-notify-btn">
      Notify me
    </button>
  ),
}));

describe('BulkEnrichmentBanner (2-state CTA / Progress)', () => {
  it('renders null when idle with 0 missing books or when viewer lacks edit permission', () => {
    const onStart = vi.fn();

    const {container: c1} = render(
      <BulkEnrichmentBanner
        isBackfilling={false}
        completed={0}
        total={0}
        title="Scanning"
        description="Working..."
        missingCount={0}
        canEdit={true}
        onStartEnrichment={onStart}
      />,
    );
    expect(c1.firstChild).toBeNull();

    // Viewer (`canEdit: false`) sees NO CTA banner when idle even if books are missing metadata
    const {container: c2} = render(
      <BulkEnrichmentBanner
        isBackfilling={false}
        completed={0}
        total={0}
        title="Scanning"
        description="Working..."
        missingCount={5}
        canEdit={false}
        onStartEnrichment={onStart}
      />,
    );
    expect(c2.firstChild).toBeNull();
  });

  it('renders idle action CTA for editors with AI Plan and invokes onStartEnrichment on click', () => {
    const onStart = vi.fn();

    render(
      <BulkEnrichmentBanner
        isBackfilling={false}
        completed={0}
        total={0}
        title="Scanning Literary Geographies"
        description="Resolving coordinates..."
        missingCount={4}
        missingLabel="literary settings"
        ctaButtonLabel="Map Missing Settings"
        canEdit={true}
        hasAiPlan={true}
        requiresAiPlan={true}
        onStartEnrichment={onStart}
      />,
    );

    expect(
      screen.getByTestId('bulk-enrichment-cta-banner'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('4 books are missing literary settings'),
    ).toBeInTheDocument();

    const startBtn = screen.getByTestId('bulk-enrichment-start-btn');
    fireEvent.click(startBtn);
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it('shows Requires AI Plan badge instead of start button when requiresAiPlan=true and hasAiPlan=false', () => {
    render(
      <BulkEnrichmentBanner
        isBackfilling={false}
        completed={0}
        total={0}
        title="Scanning"
        description="Working..."
        missingCount={3}
        missingLabel="historical eras"
        canEdit={true}
        hasAiPlan={false}
        requiresAiPlan={true}
        onStartEnrichment={vi.fn()}
      />,
    );

    expect(
      screen.getByTestId('bulk-enrichment-requires-ai-plan'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('bulk-enrichment-start-btn')).toBeNull();
  });

  it('shows live progress state to both editors and viewers, gating Stop button strictly on canEdit', () => {
    const onCancel = vi.fn();

    const {rerender} = render(
      <BulkEnrichmentBanner
        isBackfilling={true}
        completed={6}
        failed={1}
        total={10}
        inFlightCount={3}
        activeWave={{
          waveNumber: 2,
          totalWaves: 3,
          tier: 'catalog',
          remainingInWave: 4,
        }}
        title="Scanning Literary Geographies"
        description="Resolving coordinates..."
        canEdit={false}
        onCancel={onCancel}
      />,
    );

    // Viewer sees progress + wave label + Notify button, but NO Stop button
    expect(
      screen.getByTestId('bulk-enrichment-progress-banner'),
    ).toBeInTheDocument();
    expect(screen.getByText(/Pass 2 of 3: Catalog lookup/)).toBeInTheDocument();
    expect(screen.getByTestId('enrichment-notify-btn')).toBeInTheDocument();
    expect(screen.queryByTestId('bulk-enrichment-stop-btn')).toBeNull();

    // Editor sees Stop button and can cancel
    rerender(
      <BulkEnrichmentBanner
        isBackfilling={true}
        completed={6}
        failed={1}
        total={10}
        title="Scanning Literary Geographies"
        description="Resolving coordinates..."
        canEdit={true}
        onCancel={onCancel}
      />,
    );
    const stopBtn = screen.getByTestId('bulk-enrichment-stop-btn');
    fireEvent.click(stopBtn);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('displays archival coverage meter when totalBookCount is provided and omits it when absent', () => {
    const {rerender} = render(
      <BulkEnrichmentBanner
        isBackfilling={false}
        completed={0}
        total={0}
        title="Scanning Literary Geographies"
        description="Resolving coordinates..."
        missingCount={4}
        totalBookCount={10}
        missingLabel="literary settings"
        ctaButtonLabel="Map Missing Settings"
        canEdit={true}
        hasAiPlan={true}
        onStartEnrichment={vi.fn()}
      />,
    );

    expect(screen.getByTestId('bulk-enrichment-coverage')).toHaveTextContent(
      '6/10 mapped (60%)',
    );

    rerender(
      <BulkEnrichmentBanner
        isBackfilling={false}
        completed={0}
        total={0}
        title="Scanning Literary Geographies"
        description="Resolving coordinates..."
        missingCount={4}
        missingLabel="literary settings"
        ctaButtonLabel="Map Missing Settings"
        canEdit={true}
        hasAiPlan={true}
        onStartEnrichment={vi.fn()}
      />,
    );

    expect(screen.queryByTestId('bulk-enrichment-coverage')).toBeNull();
  });
});
