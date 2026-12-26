import type http from 'node:http';

export type ServerReadinessState = 'booting' | 'ready' | 'draining';

export interface ActiveSseStreamHandle {
  notifyDraining: (reason: string) => void;
  close: () => void;
}

export interface BeginDrainOptions {
  reason?: string;
  server?: http.Server | null;
  releaseLeases?: () => Promise<unknown>;
  onDrainExtra?: () => Promise<unknown> | void;
  timeoutMs?: number;
  exitProcess?: (code: number) => void;
}

export interface DrainSummary {
  reason: string;
  sseStreamsClosed: number;
  leaseReleaseOk: boolean;
  serverClosedOk: boolean;
  durationMs: number;
}

export interface RuntimeLifecycle {
  getState: () => ServerReadinessState;
  isReady: () => boolean;
  isDraining: () => boolean;
  markReady: () => void;
  registerSseStream: (handle: ActiveSseStreamHandle) => () => void;
  getActiveSseStreamCount: () => number;
  beginDrain: (options?: BeginDrainOptions) => Promise<DrainSummary>;
}

const DEFAULT_DRAIN_TIMEOUT_MS = 7_500;

/**
 * Manages Cloud Run / Node server lifecycle readiness (`booting` -> `ready` -> `draining`),
 * tracks active SSE streams so `SIGTERM` emits `server:draining` and closes them immediately,
 * and coordinates transactional lease release + HTTP socket shutdown within Cloud Run's <10s budget.
 */
export function createRuntimeLifecycle(options?: {
  initialState?: ServerReadinessState;
}): RuntimeLifecycle {
  let state: ServerReadinessState = options?.initialState ?? 'ready';
  const activeSseStreams = new Set<ActiveSseStreamHandle>();
  let drainPromise: Promise<DrainSummary> | null = null;

  return {
    getState(): ServerReadinessState {
      return state;
    },

    isReady(): boolean {
      return state === 'ready';
    },

    isDraining(): boolean {
      return state === 'draining';
    },

    markReady(): void {
      if (state === 'booting') {
        state = 'ready';
      }
    },

    registerSseStream(handle: ActiveSseStreamHandle): () => void {
      activeSseStreams.add(handle);
      let unregistered = false;
      return () => {
        if (unregistered) {
          return;
        }
        unregistered = true;
        activeSseStreams.delete(handle);
      };
    },

    getActiveSseStreamCount(): number {
      return activeSseStreams.size;
    },

    beginDrain(drainOptions: BeginDrainOptions = {}): Promise<DrainSummary> {
      if (drainPromise) {
        return drainPromise;
      }
      state = 'draining';
      const startedAt = Date.now();
      const reason = drainOptions.reason ?? 'sigterm';
      const timeoutMs = drainOptions.timeoutMs ?? DEFAULT_DRAIN_TIMEOUT_MS;

      drainPromise = (async () => {
        let failsafeTimer: ReturnType<typeof setTimeout> | null = null;
        if (drainOptions.exitProcess) {
          const exitFn = drainOptions.exitProcess;
          failsafeTimer = setTimeout(() => {
            exitFn(0);
          }, timeoutMs);
          failsafeTimer.unref?.();
        }

        // 1. Immediately emit `server:draining` and close every live SSE stream
        const streamsSnapshot = Array.from(activeSseStreams);
        let sseStreamsClosed = 0;
        for (const stream of streamsSnapshot) {
          try {
            stream.notifyDraining(reason);
          } catch {
            // Ignore write errors on already-closing sockets
          }
          try {
            stream.close();
            sseStreamsClosed++;
          } catch {
            // Ignore close errors
          }
        }
        activeSseStreams.clear();

        // 2. Release Firestore job leases and run any extra shutdown cleanup in parallel with server.close()
        let leaseReleaseOk = true;
        const leasePromise = drainOptions.releaseLeases
          ? Promise.race([
              drainOptions.releaseLeases().catch(() => {
                leaseReleaseOk = false;
              }),
              new Promise<void>(resolve => {
                const t = setTimeout(
                  () => {
                    leaseReleaseOk = false;
                    resolve();
                  },
                  Math.max(500, timeoutMs - 1_500),
                );
                t.unref?.();
              }),
            ])
          : Promise.resolve();

        const extraPromise = drainOptions.onDrainExtra
          ? Promise.resolve(drainOptions.onDrainExtra()).catch(() => undefined)
          : Promise.resolve();

        let serverClosedOk = true;
        const serverClosePromise = drainOptions.server
          ? new Promise<void>(resolve => {
              const srv = drainOptions.server;
              if (!srv) {
                resolve();
                return;
              }
              const closeGuard = setTimeout(
                () => {
                  serverClosedOk = false;
                  if (typeof srv.closeAllConnections === 'function') {
                    srv.closeAllConnections();
                  }
                  resolve();
                },
                Math.max(500, timeoutMs - 500),
              );
              closeGuard.unref?.();

              srv.close(err => {
                clearTimeout(closeGuard);
                if (err) {
                  serverClosedOk = false;
                }
                resolve();
              });
              if (typeof srv.closeIdleConnections === 'function') {
                srv.closeIdleConnections();
              }
            })
          : Promise.resolve();

        await Promise.all([leasePromise, extraPromise, serverClosePromise]);

        if (failsafeTimer !== null) {
          clearTimeout(failsafeTimer);
        }

        const summary: DrainSummary = {
          reason,
          sseStreamsClosed,
          leaseReleaseOk,
          serverClosedOk,
          durationMs: Date.now() - startedAt,
        };

        if (drainOptions.exitProcess) {
          drainOptions.exitProcess(0);
        }

        return summary;
      })();

      return drainPromise;
    },
  };
}
