import {describe, it, expect, vi, afterEach} from 'vitest';
import {render, screen} from '@testing-library/react';
import {VisualizerWorkspaceLayout} from './VisualizerWorkspaceLayout';

describe('VisualizerWorkspaceLayout', () => {
  const originalMatchMedia = window.matchMedia;

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it('supports placing toolbar controls below the primary stage when toolbarPosition="bottom"', () => {
    render(
      <VisualizerWorkspaceLayout
        toolbarPosition="bottom"
        desktopRailMode="persistent-rail"
        inspectorOpen={false}
        toolbar={<div data-testid="controls-deck">Controls Deck</div>}
        stage={<div data-testid="primary-stage">Primary Stage</div>}
        inspector={<div>Inspector Rail</div>}
      />,
    );

    const stageEl = screen.getByTestId('primary-stage');
    const controlsEl = screen.getByTestId('controls-deck');
    expect(
      stageEl.compareDocumentPosition(controlsEl) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('keeps persistent desktop rail mounted when unselected and renders mobile sheet dialog on narrow screens', () => {
    render(
      <VisualizerWorkspaceLayout
        desktopRailMode="persistent-rail"
        inspectorOpen={false}
        mobileSheet={true}
        mobileSheetTitle="Inspector Sheet"
        stage={<div>Primary Stage</div>}
        inspector={<div>Inspector Rail Content</div>}
      />,
    );

    expect(screen.getByText('Primary Stage')).toBeInTheDocument();
    expect(screen.getByText('Inspector Rail Content')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Narrow mobile viewport switches inspector to accessible Dialog when open
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(max-width: 1023px)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    render(
      <VisualizerWorkspaceLayout
        desktopRailMode="persistent-rail"
        inspectorOpen={true}
        mobileSheet={true}
        mobileSheetTitle="Selected Epoch"
        stage={<div>Mobile Stage</div>}
        inspector={<div>Mobile Inspector Body</div>}
      />,
    );

    expect(
      screen.getByRole('dialog', {name: /Selected Epoch/i}),
    ).toBeInTheDocument();
    expect(screen.getByText('Mobile Inspector Body')).toBeInTheDocument();

    const sheetBody = screen.getByTestId('visualizer-mobile-sheet-body');
    expect(sheetBody.className).toContain('overflow-y-auto');
    expect(sheetBody.className).toContain('overflow-x-hidden');
    expect(sheetBody.className).toContain('overscroll-contain');
    expect(sheetBody.className).toContain('min-w-0');
  });
});
