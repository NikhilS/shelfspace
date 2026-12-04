import React from 'react';
import {describe, it, expect, beforeEach, vi} from 'vitest';
import {render, screen, fireEvent, waitFor} from '@testing-library/react';
import {DiagnosticsRuntime} from './DiagnosticsRuntime';
import {useDebugStore} from '../stores/debugStore';
import {useEntityCacheStore} from '../stores/entityCacheStore';
import {
  isDiagnosticsSinkActive,
  resetIdbDiagnosticsForTesting,
} from '../lib/diagnosticsSink';
import {trpcVanilla} from '../lib/trpc';

vi.mock('../lib/trpc', () => ({
  trpcVanilla: {
    metadata: {
      debugTelemetry: {
        query: vi.fn(),
      },
    },
  },
}));

vi.mock('@tanstack/react-query-devtools', () => ({
  ReactQueryDevtools: function MockReactQueryDevtools() {
    return <div data-testid="rq-devtools-mounted">RQ DevTools</div>;
  },
}));

describe('DiagnosticsRuntime & DiagnosticsPillPopover integration suite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetIdbDiagnosticsForTesting();
    useEntityCacheStore.getState().clearAllEntities();
    useDebugStore.setState({
      isDebugMode: true,
      isDiagnosticsPopoverOpen: false,
      isReactQueryDevtoolsEnabled: false,
    });

    vi.mocked(trpcVanilla.metadata.debugTelemetry.query).mockResolvedValue({
      serverTimeMs: Date.now(),
      entries: [],
      recentProcedures: [],
      providers: [],
      governor: {
        providers: [],
        activeTotal: 0,
        activeInteractive: 0,
        activeBatch: 0,
        maxGlobalConcurrent: 24,
        reservedInteractiveSlots: 4,
      },
      poolTelemetry: {
        FAST_DECISION: {
          activeInteractive: 1,
          activeBatch: 0,
          maxConcurrent: 8,
          reservedInteractiveSlots: 2,
        },
        EXTERNAL_CATALOG: {
          activeInteractive: 0,
          activeBatch: 3,
          maxConcurrent: 24,
          reservedInteractiveSlots: 4,
        },
        GENERATIVE_AI: {
          activeInteractive: 0,
          activeBatch: 0,
          maxConcurrent: 8,
          reservedInteractiveSlots: 2,
        },
      },
      activeJobLeases: [],
      totals: {
        totalCalls: 19,
        totalErrors: 0,
        totalRateLimits: 1,
        totalGeminiTokens: 2400,
      },
    });
  });

  it('attaches sink & window.__bookish on mount, fetches server stats once on open (zero polling), runs drift audit, and cleans up on unmount', async () => {
    expect(isDiagnosticsSinkActive()).toBe(false);
    expect(window.__bookish).toBeUndefined();

    const {unmount} = render(<DiagnosticsRuntime />);

    expect(isDiagnosticsSinkActive()).toBe(true);
    expect(window.__bookish).toBeDefined();
    // Closed pill does NOT query server diagnostics
    expect(trpcVanilla.metadata.debugTelemetry.query).not.toHaveBeenCalled();

    // Open popover
    fireEvent.click(screen.getByRole('button', {name: /Books: 0/i}));

    await waitFor(() => {
      expect(trpcVanilla.metadata.debugTelemetry.query).toHaveBeenCalledTimes(
        1,
      );
    });

    expect(await screen.findByText('1/8')).toBeInTheDocument();
    expect(screen.getByText('3/24')).toBeInTheDocument();
    expect(screen.getByText(/Tokens: 2,400/)).toBeInTheDocument();

    // Run Drift Audit
    fireEvent.click(screen.getByRole('button', {name: /Run Drift Audit/i}));
    expect(
      await screen.findByText(/Healthy · 0 drift issues/i),
    ).toBeInTheDocument();

    // Two-step inline purge confirmation (no window.confirm)
    fireEvent.click(screen.getByRole('button', {name: /Purge SW & Cache/i}));
    expect(
      screen.getByRole('button', {name: /Confirm Purge/i}),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: /Cancel/i}));
    expect(
      screen.getByRole('button', {name: /Purge SW & Cache/i}),
    ).toBeInTheDocument();

    // Toggle React Query DevTools switch
    fireEvent.click(
      screen.getByRole('switch', {name: /React Query DevTools/i}),
    );
    expect(
      await screen.findByTestId('rq-devtools-mounted'),
    ).toBeInTheDocument();

    // Clean teardown on unmount
    unmount();
    expect(isDiagnosticsSinkActive()).toBe(false);
    expect(window.__bookish).toBeUndefined();
  });
});
