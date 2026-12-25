import {describe, it, expect, vi, afterEach} from 'vitest';
import {render, screen} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {
  VisualizerPerspectiveNav,
  VisualizerWorkspaceLayout,
} from './VisualizerWorkspaceLayout';

describe('VisualizerPerspectiveNav & VisualizerWorkspaceLayout', () => {
  const originalMatchMedia = window.matchMedia;

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it('renders cross-visualizer links preserving library vs reading-room scope and marks active page', () => {
    const {rerender} = render(
      <MemoryRouter>
        <VisualizerPerspectiveNav
          activeVisualizer="worldMap"
          libraryId="lib-42"
        />
      </MemoryRouter>,
    );

    const timelineLink = screen.getByRole('link', {name: /Timeline/i});
    const mapLink = screen.getByRole('link', {name: /World Map/i});
    const constellationLink = screen.getByRole('link', {
      name: /Constellations/i,
    });

    expect(timelineLink).toHaveAttribute('href', '/library/lib-42/timeline');
    expect(mapLink).toHaveAttribute('href', '/library/lib-42/map');
    expect(mapLink).toHaveAttribute('aria-current', 'page');
    expect(constellationLink).toHaveAttribute(
      'href',
      '/library/lib-42/constellation',
    );

    rerender(
      <MemoryRouter>
        <VisualizerPerspectiveNav activeVisualizer="timeline" />
      </MemoryRouter>,
    );

    expect(screen.getByRole('link', {name: /Timeline/i})).toHaveAttribute(
      'href',
      '/reading/timeline',
    );
    expect(screen.getByRole('link', {name: /Timeline/i})).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('link', {name: /World Map/i})).toHaveAttribute(
      'href',
      '/reading/map',
    );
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
  });
});
