import {describe, it, expect, vi, beforeEach} from 'vitest';
import {render, screen, fireEvent, waitFor} from '@testing-library/react';
import {useDebugStore} from '../stores/debugStore';
import {useEntityCacheStore} from '../stores/entityCacheStore';

const mockDebugTelemetryQuery = vi.fn<(...args: unknown[]) => unknown>();
const mockAuditLocalCacheHealth = vi.fn<(...args: unknown[]) => unknown>();
const mockPurgeServiceWorker = vi.fn<(...args: unknown[]) => unknown>();
const mockToastSuccess = vi.fn<(...args: unknown[]) => unknown>();
const mockToastInfo = vi.fn<(...args: unknown[]) => unknown>();

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    info: (...args: unknown[]) => mockToastInfo(...args),
  },
}));

vi.mock('../lib/trpc', () => ({
  trpcVanilla: {
    diagnostics: {
      getTelemetry: {
        query: (...args: unknown[]) => mockDebugTelemetryQuery(...args),
      },
    },
  },
}));

vi.mock('./cacheDriftAuditor', () => ({
  auditLocalCacheHealth: (...args: unknown[]) =>
    mockAuditLocalCacheHealth(...args),
}));

vi.mock('./hardResetClient', () => ({
  purgeServiceWorkerAndRebuildCaches: (...args: unknown[]) =>
    mockPurgeServiceWorker(...args),
}));

import {DiagnosticsPillPopover} from './DiagnosticsPillPopover';

const SAMPLE_SERVER_STATS = {
  generatedAt: '2026-11-28T12:00:00.000Z',
  poolTelemetry: {
    FAST_DECISION: {
      activeInteractive: 0,
      activeBatch: 0,
      maxConcurrent: 4,
    },
    EXTERNAL_CATALOG: {
      activeInteractive: 1,
      activeBatch: 1,
      maxConcurrent: 6,
    },
    GENERATIVE_AI: {
      activeInteractive: 0,
      activeBatch: 0,
      maxConcurrent: 2,
    },
  },
  totals: {
    totalCalls: 42,
    totalRateLimits: 1,
    totalErrors: 0,
    totalGeminiTokens: 12500,
  },
  providers: [
    {
      providerId: 'google-books',
      status: 'COOLDOWN',
      cooldownRemainingMs: 12_000,
      availableTokens: 0,
      activeCount: 0,
      interactiveQueueDepth: 0,
      batchQueueDepth: 0,
      estimatedWaitMs: 12_000,
    },
  ],
  activeJobLeases: [],
};

describe('DiagnosticsPillPopover', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useDebugStore.setState({
      isDebugMode: true,
      isDiagnosticsPopoverOpen: false,
      isReactQueryDevtoolsEnabled: false,
    });
    useEntityCacheStore.getState().clearAllEntities();
    mockDebugTelemetryQuery.mockResolvedValue(SAMPLE_SERVER_STATS);
    mockAuditLocalCacheHealth.mockResolvedValue({
      status: 'healthy',
      issues: [],
      checkedAt: '2026-11-28T12:00:00.000Z',
    });
    mockPurgeServiceWorker.mockResolvedValue({
      unregisteredSwCount: 1,
      deletedCacheCount: 2,
    });
  });

  it('does not fetch server telemetry while closed, fetches once on open, and supports manual refresh', async () => {
    render(<DiagnosticsPillPopover />);

    expect(mockDebugTelemetryQuery).not.toHaveBeenCalled();

    // Open popover via pill trigger
    fireEvent.click(screen.getByRole('button', {expanded: false}));

    await waitFor(() => {
      expect(mockDebugTelemetryQuery).toHaveBeenCalledTimes(1);
      expect(screen.getByText('Calls: 42')).toBeInTheDocument();
      expect(screen.getByText(/google-books \(12s\)/)).toBeInTheDocument();
    });

    // Click manual refresh
    fireEvent.click(
      screen.getByRole('button', {name: 'Refresh server diagnostics'}),
    );
    await waitFor(() => {
      expect(mockDebugTelemetryQuery).toHaveBeenCalledTimes(2);
    });
  });

  it('runs cache drift audit, toggles React Query DevTools switch, and requires two-step confirmation before purging', async () => {
    useDebugStore.setState({
      isDebugMode: true,
      isDiagnosticsPopoverOpen: true,
      isReactQueryDevtoolsEnabled: false,
    });

    render(<DiagnosticsPillPopover />);

    await waitFor(() => {
      expect(screen.getByText('Calls: 42')).toBeInTheDocument();
    });

    // Trigger Drift Audit
    fireEvent.click(screen.getByRole('button', {name: 'Run Drift Audit'}));
    await waitFor(() => {
      expect(mockAuditLocalCacheHealth).toHaveBeenCalledTimes(1);
      expect(screen.getByText('Healthy · 0 drift issues')).toBeInTheDocument();
    });

    // Toggle React Query DevTools switch
    const devtoolsSwitch = screen.getByRole('switch', {
      name: 'React Query DevTools',
    });
    expect(devtoolsSwitch).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(devtoolsSwitch);
    expect(useDebugStore.getState().isReactQueryDevtoolsEnabled).toBe(true);

    // Two-step purge confirmation
    fireEvent.click(screen.getByRole('button', {name: 'Purge SW & Cache'}));
    expect(mockPurgeServiceWorker).not.toHaveBeenCalled();
    expect(
      screen.getByRole('button', {name: 'Confirm Purge'}),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', {name: 'Confirm Purge'}));
    await waitFor(() => {
      expect(mockPurgeServiceWorker).toHaveBeenCalledWith({reload: true});
    });
  });

  it('dismisses popover on Escape key', async () => {
    useDebugStore.setState({
      isDebugMode: true,
      isDiagnosticsPopoverOpen: true,
    });

    render(<DiagnosticsPillPopover />);
    await waitFor(() => {
      expect(
        screen.getByRole('dialog', {name: 'Diagnostics'}),
      ).toBeInTheDocument();
    });

    fireEvent.keyDown(window, {key: 'Escape'});
    expect(useDebugStore.getState().isDiagnosticsPopoverOpen).toBe(false);
  });

  it('renders git commit and last-change timestamp in both the corner pill and diagnostics popover', async () => {
    useDebugStore.setState({
      isDebugMode: true,
      isDiagnosticsPopoverOpen: true,
    });

    render(
      <DiagnosticsPillPopover
        buildInfo={{
          commitShort: 'f3393d2',
          commitFull: 'f3393d22f53da6cbfadc5036eea99eb5e87cd299',
          isDirty: true,
          lastChangedAtIso: '2026-12-25T19:14:00.000Z',
          builtAtIso: '2026-12-25T19:20:00.000Z',
          source: 'git',
        }}
      />,
    );

    expect(screen.getByTestId('diagnostics-pill-commit')).toHaveTextContent(
      'f3393d2*',
    );
    const buildStrip = screen.getByTestId('diagnostics-build-info');
    expect(buildStrip).toHaveTextContent('f3393d2*');
    expect(buildStrip).toHaveTextContent('(dirty)');
    expect(buildStrip).toHaveTextContent(/Updated /);
    expect(buildStrip).toHaveAttribute(
      'title',
      expect.stringContaining('f3393d22f53da6cbfadc5036eea99eb5e87cd299'),
    );

    await waitFor(() => {
      expect(mockDebugTelemetryQuery).toHaveBeenCalledTimes(1);
    });
  });

  it('omits commit badge and shows Local build when not built from git', async () => {
    useDebugStore.setState({
      isDebugMode: true,
      isDiagnosticsPopoverOpen: true,
    });

    render(
      <DiagnosticsPillPopover
        buildInfo={{
          commitShort: null,
          commitFull: null,
          isDirty: false,
          lastChangedAtIso: '2026-12-25T19:14:00.000Z',
          builtAtIso: '2026-12-25T19:20:00.000Z',
          source: 'filesystem',
        }}
      />,
    );

    expect(
      screen.queryByTestId('diagnostics-pill-commit'),
    ).not.toBeInTheDocument();
    const buildStrip = screen.getByTestId('diagnostics-build-info');
    expect(buildStrip).toHaveTextContent('Local build');
    expect(buildStrip).toHaveTextContent(/Updated /);

    await waitFor(() => {
      expect(mockDebugTelemetryQuery).toHaveBeenCalledTimes(1);
    });
  });
});
