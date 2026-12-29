import {useCallback, useEffect, useRef, useState} from 'react';
import {RefreshCw, X} from 'lucide-react';
import {toast} from 'sonner';
import {Button} from '../components/ui/button';
import {
  formatBuildCommitLabel,
  formatBuildTimestamp,
  getClientBuildInfo,
  type ClientBuildInfo,
} from '../lib/buildInfo';
import {
  getIdbDiagnosticsSnapshot,
  subscribeIdbDiagnostics,
  type IdbDiagnosticsSnapshot,
} from '../lib/diagnosticsSink';
import {trpcVanilla} from '../lib/trpc';
import {useDebug} from '../stores/debugStore';
import {useEntityCacheStore} from '../stores/entityCacheStore';
import {
  auditLocalCacheHealth,
  type CacheDriftAuditReport,
} from './cacheDriftAuditor';
import {purgeServiceWorkerAndRebuildCaches} from './hardResetClient';
import {BOOKISH_CONSOLE_HELP_SNIPPET} from './windowToolkit';

type ServerDiagnosticsResult = Awaited<
  ReturnType<typeof trpcVanilla.diagnostics.getTelemetry.query>
>;

type SwPosture = 'active' | 'waiting' | 'none';

function useServiceWorkerPosture(): SwPosture {
  const [posture, setPosture] = useState<SwPosture>('none');

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      return;
    }
    let cancelled = false;
    void navigator.serviceWorker
      .getRegistration()
      .then(reg => {
        if (cancelled || !reg) {
          return;
        }
        if (reg.waiting) {
          setPosture('waiting');
        } else if (reg.active) {
          setPosture('active');
        } else {
          setPosture('none');
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, []);

  return posture;
}

export interface DiagnosticsPillPopoverProps {
  buildInfo?: ClientBuildInfo;
}

export function DiagnosticsPillPopover({
  buildInfo: providedBuildInfo,
}: DiagnosticsPillPopoverProps = {}) {
  const buildInfo = providedBuildInfo ?? getClientBuildInfo();
  const commitLabel = formatBuildCommitLabel(buildInfo);
  const lastChangedLabel = formatBuildTimestamp(buildInfo.lastChangedAtIso);
  const buildTooltipParts = [
    commitLabel
      ? `Commit: ${buildInfo.commitFull || commitLabel}${buildInfo.isDirty ? ' (uncommitted changes)' : ''}`
      : 'Build: Local (no git commit)',
    buildInfo.lastChangedAtIso
      ? `Last change: ${buildInfo.lastChangedAtIso}`
      : null,
    buildInfo.builtAtIso ? `Built: ${buildInfo.builtAtIso}` : null,
  ].filter(Boolean);
  const buildTooltip = buildTooltipParts.join('\n');

  const {
    isDiagnosticsPopoverOpen,
    toggleDiagnosticsPopover,
    setDiagnosticsPopoverOpen,
    isReactQueryDevtoolsEnabled,
    toggleReactQueryDevtools,
  } = useDebug();

  const libraryCount = useEntityCacheStore(
    state => Object.keys(state.librariesById).length,
  );
  const bookCount = useEntityCacheStore(
    state => Object.keys(state.booksByKey).length,
  );
  const readingStateCount = useEntityCacheStore(
    state => Object.keys(state.readingStatesByBookKey).length,
  );

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true,
  );
  const [idbSnap, setIdbSnap] = useState<IdbDiagnosticsSnapshot>(() =>
    getIdbDiagnosticsSnapshot(),
  );
  const swPosture = useServiceWorkerPosture();

  const [auditReport, setAuditReport] = useState<CacheDriftAuditReport | null>(
    null,
  );
  const [isAuditing, setIsAuditing] = useState(false);

  const [serverStats, setServerStats] =
    useState<ServerDiagnosticsResult | null>(null);
  const [isLoadingServer, setIsLoadingServer] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const [confirmPurgeArmed, setConfirmPurgeArmed] = useState(false);
  const [isPurging, setIsPurging] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const abortServerFetchRef = useRef<AbortController | null>(null);
  const confirmResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    return subscribeIdbDiagnostics(() => {
      setIdbSnap(getIdbDiagnosticsSnapshot());
    });
  }, []);

  const fetchServerDiagnostics = useCallback(async () => {
    abortServerFetchRef.current?.abort();
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setServerError('Unavailable while offline');
      setIsLoadingServer(false);
      return;
    }

    const controller = new AbortController();
    abortServerFetchRef.current = controller;
    setIsLoadingServer(true);
    setServerError(null);

    try {
      const result = await trpcVanilla.diagnostics.getTelemetry.query();
      if (controller.signal.aborted) {
        return;
      }
      setServerStats(result);
    } catch (err) {
      if (controller.signal.aborted) {
        return;
      }
      setServerError(
        err instanceof Error ? err.message : 'Unable to load server stats',
      );
    } finally {
      if (!controller.signal.aborted) {
        setIsLoadingServer(false);
      }
    }
  }, []);

  // Fetch server stats ONCE when popover opens — zero background polling
  useEffect(() => {
    if (!isDiagnosticsPopoverOpen) {
      abortServerFetchRef.current?.abort();
      setConfirmPurgeArmed(false);
      return;
    }
    void fetchServerDiagnostics();
    return () => {
      abortServerFetchRef.current?.abort();
    };
  }, [isDiagnosticsPopoverOpen, fetchServerDiagnostics]);

  // Dismiss popover on Escape or outside pointer down
  useEffect(() => {
    if (!isDiagnosticsPopoverOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setDiagnosticsPopoverOpen(false);
      }
    };
    const handlePointerDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        event.target instanceof Node &&
        !containerRef.current.contains(event.target)
      ) {
        setDiagnosticsPopoverOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('mousedown', handlePointerDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('mousedown', handlePointerDown);
    };
  }, [isDiagnosticsPopoverOpen, setDiagnosticsPopoverOpen]);

  useEffect(() => {
    return () => {
      if (confirmResetTimerRef.current) {
        clearTimeout(confirmResetTimerRef.current);
      }
    };
  }, []);

  const handleRunAudit = async () => {
    setIsAuditing(true);
    try {
      const report = await auditLocalCacheHealth();
      setAuditReport(report);
    } finally {
      setIsAuditing(false);
    }
  };

  const handleCopyToolkitHelp = async () => {
    try {
      await navigator.clipboard.writeText(BOOKISH_CONSOLE_HELP_SNIPPET);
      toast.success('Copied __bookish console commands');
    } catch {
      window.__bookish?.help();
      toast.info('Printed __bookish commands to DevTools Console');
    }
  };

  const handleArmOrConfirmPurge = async () => {
    if (!confirmPurgeArmed) {
      setConfirmPurgeArmed(true);
      if (confirmResetTimerRef.current) {
        clearTimeout(confirmResetTimerRef.current);
      }
      confirmResetTimerRef.current = setTimeout(() => {
        setConfirmPurgeArmed(false);
      }, 4000);
      return;
    }

    if (confirmResetTimerRef.current) {
      clearTimeout(confirmResetTimerRef.current);
      confirmResetTimerRef.current = null;
    }
    setIsPurging(true);
    await purgeServiceWorkerAndRebuildCaches({reload: true});
  };

  const shardStatusLabel =
    idbSnap.pendingFlushShardCount > 0
      ? `Syncing (${idbSnap.pendingFlushShardCount})`
      : idbSnap.hydratedShardCount > 0
        ? `Warm (${idbSnap.hydratedShardCount})`
        : 'Cold';

  const networkLabel = !isOnline
    ? 'Offline'
    : swPosture === 'waiting'
      ? 'SW Waiting'
      : 'Online';

  const cooldownProviders =
    serverStats?.providers.filter(
      p => p.status === 'COOLDOWN' || p.cooldownRemainingMs > 0,
    ) ?? [];

  return (
    <div
      ref={containerRef}
      className="fixed bottom-4 right-4 z-40 flex flex-col items-end font-sans"
    >
      {isDiagnosticsPopoverOpen && (
        <section
          id="diagnostics-popover-panel"
          role="dialog"
          aria-label="Diagnostics"
          className="mb-2 w-[22rem] max-w-[calc(100vw-2rem)] rounded-xl border border-outline-variant/80 bg-surface-container-high text-on-surface shadow-elevation-3"
        >
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-outline-variant/60">
            <div className="flex items-baseline gap-2">
              <h2 className="font-display text-sm font-semibold tracking-tight text-on-surface">
                Diagnostics
              </h2>
              <span className="text-[11px] text-on-surface-variant font-mono">
                Ctrl+Shift+D
              </span>
            </div>
            <button
              type="button"
              onClick={() => setDiagnosticsPopoverOpen(false)}
              aria-label="Close diagnostics"
              className="rounded-lg p-1 text-on-surface-variant hover:bg-surface-variant/60 hover:text-on-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Build Commit & Last Change Metadata */}
          <div
            data-testid="diagnostics-build-info"
            title={buildTooltip}
            className="px-4 py-2 border-b border-outline-variant/60 bg-surface-container/60 flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-on-surface-variant"
          >
            <span className="truncate">
              {commitLabel ? (
                <>
                  <span className="text-on-surface font-semibold">
                    {commitLabel}
                  </span>
                  {buildInfo.isDirty && <span> (dirty)</span>}
                </>
              ) : (
                <span className="text-on-surface font-medium">Local build</span>
              )}
            </span>
            <span className="shrink-0 truncate">
              Updated {lastChangedLabel}
            </span>
          </div>

          {/* Section 1: Local-First Cache & PWA */}
          <div className="px-4 py-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-on-surface">
                Local-First Cache
              </span>
              <span className="text-xs text-on-surface-variant font-mono tabular-nums">
                {networkLabel} · SW:{' '}
                {swPosture === 'active'
                  ? 'Active'
                  : swPosture === 'waiting'
                    ? 'Waiting'
                    : 'Idle'}
              </span>
            </div>

            <div className="text-xs text-on-surface-variant font-mono tabular-nums flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <span>Shards: {shardStatusLabel}</span>
              <span aria-hidden="true">·</span>
              <span>Libraries: {libraryCount}</span>
              <span aria-hidden="true">·</span>
              <span>Books: {bookCount}</span>
              <span aria-hidden="true">·</span>
              <span>States: {readingStateCount}</span>
            </div>

            <div className="flex items-center justify-between gap-2 pt-0.5">
              <span className="text-xs text-on-surface-variant truncate">
                {!auditReport
                  ? '3-tier cache consistency'
                  : auditReport.status === 'healthy'
                    ? 'Healthy · 0 drift issues'
                    : auditReport.status === 'syncing'
                      ? 'Syncing optimistic or IDB writes'
                      : `Drifted · ${auditReport.issues.length} issue${auditReport.issues.length === 1 ? '' : 's'}`}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleRunAudit}
                disabled={isAuditing}
                className="h-7 px-2.5 text-xs rounded-lg whitespace-nowrap shrink-0"
              >
                {isAuditing ? 'Auditing…' : 'Run Drift Audit'}
              </Button>
            </div>

            {auditReport && auditReport.issues.length > 0 && (
              <ul className="space-y-1 pt-1 text-[11px] text-error leading-snug">
                {auditReport.issues.slice(0, 3).map(issue => (
                  <li key={`${issue.kind}:${issue.entityKey}`}>
                    {issue.summary}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Section 2: Server Quotas & AI Pools */}
          <div className="px-4 py-3 border-t border-outline-variant/60 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-on-surface">
                Server Pools &amp; Quotas
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={fetchServerDiagnostics}
                disabled={isLoadingServer || !isOnline}
                aria-label="Refresh server diagnostics"
                className="h-7 px-2 text-xs rounded-lg whitespace-nowrap shrink-0 gap-1.5"
              >
                <RefreshCw
                  className={`h-3 w-3 ${isLoadingServer ? 'animate-spin' : ''}`}
                />
                <span>Refresh</span>
              </Button>
            </div>

            {serverError ? (
              <p className="text-xs text-on-surface-variant">{serverError}</p>
            ) : !serverStats ? (
              <div className="space-y-1.5 py-0.5" aria-busy="true">
                <div className="h-3.5 w-3/4 rounded bg-surface-variant/60" />
                <div className="h-3.5 w-1/2 rounded bg-surface-variant/50" />
              </div>
            ) : (
              <div className="space-y-2 text-xs">
                <div className="grid grid-cols-3 gap-2 font-mono tabular-nums">
                  <div>
                    <div className="text-[11px] font-sans text-on-surface-variant">
                      Decisions
                    </div>
                    <div className="text-on-surface font-medium">
                      {serverStats.poolTelemetry.FAST_DECISION
                        .activeInteractive +
                        serverStats.poolTelemetry.FAST_DECISION.activeBatch}
                      /{serverStats.poolTelemetry.FAST_DECISION.maxConcurrent}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-sans text-on-surface-variant">
                      Catalogs
                    </div>
                    <div className="text-on-surface font-medium">
                      {serverStats.poolTelemetry.EXTERNAL_CATALOG
                        .activeInteractive +
                        serverStats.poolTelemetry.EXTERNAL_CATALOG.activeBatch}
                      /
                      {serverStats.poolTelemetry.EXTERNAL_CATALOG.maxConcurrent}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-sans text-on-surface-variant">
                      Gemini AI
                    </div>
                    <div className="text-on-surface font-medium">
                      {serverStats.poolTelemetry.GENERATIVE_AI
                        .activeInteractive +
                        serverStats.poolTelemetry.GENERATIVE_AI.activeBatch}
                      /{serverStats.poolTelemetry.GENERATIVE_AI.maxConcurrent}
                    </div>
                  </div>
                </div>

                <div className="text-on-surface-variant font-mono tabular-nums flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  <span>Calls: {serverStats.totals.totalCalls}</span>
                  <span aria-hidden="true">·</span>
                  <span>429s: {serverStats.totals.totalRateLimits}</span>
                  <span aria-hidden="true">·</span>
                  <span>Errors: {serverStats.totals.totalErrors}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Tokens:{' '}
                    {serverStats.totals.totalGeminiTokens.toLocaleString()}
                  </span>
                </div>

                <div className="text-[11px] text-on-surface-variant font-mono tabular-nums">
                  {cooldownProviders.length > 0 ? (
                    <span className="text-error">
                      Cooldown:{' '}
                      {cooldownProviders
                        .map(
                          p =>
                            `${p.providerId} (${Math.ceil(p.cooldownRemainingMs / 1000)}s)`,
                        )
                        .join(' · ')}
                    </span>
                  ) : (
                    <span>No active 429 cooldowns</span>
                  )}
                  {' · '}
                  <span>Jobs: {serverStats.activeJobLeases.length} active</span>
                </div>
              </div>
            )}
          </div>

          {/* Section 3: Tools & Recovery Footer */}
          <div className="px-4 py-3 border-t border-outline-variant/60 space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-on-surface">
                React Query DevTools
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={isReactQueryDevtoolsEnabled}
                aria-label="React Query DevTools"
                onClick={toggleReactQueryDevtools}
                className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-md border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                  isReactQueryDevtoolsEnabled
                    ? 'bg-primary border-primary'
                    : 'bg-surface-variant border-outline-variant'
                }`}
              >
                <span
                  className={`pointer-events-none block h-3.5 w-3.5 rounded-sm bg-surface transition-transform ${
                    isReactQueryDevtoolsEnabled
                      ? 'translate-x-4'
                      : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 pt-0.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleCopyToolkitHelp}
                className="h-7 px-2.5 text-xs rounded-lg whitespace-nowrap shrink-0"
              >
                Copy __bookish Help
              </Button>

              <div className="flex items-center gap-1.5">
                {confirmPurgeArmed && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setConfirmPurgeArmed(false)}
                    className="h-7 px-2 text-xs rounded-lg whitespace-nowrap shrink-0"
                  >
                    Cancel
                  </Button>
                )}
                <Button
                  type="button"
                  variant={confirmPurgeArmed ? 'destructive' : 'outline'}
                  size="sm"
                  onClick={handleArmOrConfirmPurge}
                  disabled={isPurging}
                  className="h-7 px-2.5 text-xs rounded-lg whitespace-nowrap shrink-0"
                >
                  {isPurging
                    ? 'Purging…'
                    : confirmPurgeArmed
                      ? 'Confirm Purge'
                      : 'Purge SW & Cache'}
                </Button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Compact Corner Diagnostics Pill */}
      <button
        id="diagnostics-pill-trigger"
        type="button"
        title={buildTooltip}
        onClick={toggleDiagnosticsPopover}
        aria-expanded={isDiagnosticsPopoverOpen}
        aria-controls="diagnostics-popover-panel"
        className="h-8 px-3 rounded-lg border border-outline-variant/80 bg-surface-container-high text-on-surface shadow-elevation-2 hover:bg-surface-variant/50 transition-colors text-xs font-mono tabular-nums flex items-center gap-1.5 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
      >
        <span className={!isOnline ? 'text-error font-semibold' : ''}>
          {networkLabel}
        </span>
        <span aria-hidden="true" className="text-on-surface-variant">
          ·
        </span>
        <span className="text-on-surface-variant">
          Shards: {shardStatusLabel}
        </span>
        <span aria-hidden="true" className="text-on-surface-variant">
          ·
        </span>
        <span className="text-on-surface-variant">Books: {bookCount}</span>
        {commitLabel && (
          <>
            <span aria-hidden="true" className="text-on-surface-variant">
              ·
            </span>
            <span
              data-testid="diagnostics-pill-commit"
              className="text-on-surface-variant"
            >
              {commitLabel}
            </span>
          </>
        )}
      </button>
    </div>
  );
}
