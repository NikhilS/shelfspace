import {AsyncLocalStorage} from 'node:async_hooks';
import {attachFirestoreValidationObserver} from '../../../schemas/common';

export interface ProcedureDiagnosticsSpan {
  path: string;
  opType: string;
  startedAtPerfMs: number;
  startedAtEpochMs: number;
  authDurationMs: number;
  firestoreReads: number;
  firestoreWrites: number;
  readEntities: Map<string, number>;
  writeEntities: Map<string, number>;
  governorWaitMs: number;
  outboundCallCount: number;
  geminiDurationMs: number;
  geminiCallCount: number;
  geminiTokens: number;
}

export interface CompletedProcedureSpan {
  path: string;
  opType: string;
  timestampMs: number;
  totalDurationMs: number;
  authDurationMs: number;
  firestoreReads: number;
  firestoreWrites: number;
  governorWaitMs: number;
  outboundCallCount: number;
  geminiDurationMs: number;
  geminiCallCount: number;
  geminiTokens: number;
  status: 'ok' | 'error';
}

const procedureDiagnosticsStorage =
  new AsyncLocalStorage<ProcedureDiagnosticsSpan>();

let observerInstalled = false;

export function ensureFirestoreDiagnosticsObserverInstalled(): void {
  if (observerInstalled) {
    return;
  }
  observerInstalled = true;
  attachFirestoreValidationObserver((operation, entity) => {
    const span = procedureDiagnosticsStorage.getStore();
    if (!span) {
      return;
    }
    if (operation === 'read') {
      span.firestoreReads++;
      span.readEntities.set(entity, (span.readEntities.get(entity) ?? 0) + 1);
    } else {
      span.firestoreWrites++;
      span.writeEntities.set(entity, (span.writeEntities.get(entity) ?? 0) + 1);
    }
  });
}

ensureFirestoreDiagnosticsObserverInstalled();

export function getActiveProcedureDiagnosticsSpan():
  ProcedureDiagnosticsSpan | undefined {
  return procedureDiagnosticsStorage.getStore();
}

export function recordSpanOutboundCall(input: {
  providerId: string;
  durationMs: number;
  queueWaitMs: number;
  tokens?: number;
}): void {
  const span = procedureDiagnosticsStorage.getStore();
  if (!span) {
    return;
  }
  span.outboundCallCount++;
  span.governorWaitMs += Math.max(0, input.queueWaitMs);
  if (input.providerId.toLowerCase().includes('gemini')) {
    span.geminiCallCount++;
    span.geminiDurationMs += Math.max(0, input.durationMs);
    if (typeof input.tokens === 'number' && input.tokens > 0) {
      span.geminiTokens += input.tokens;
    }
  }
}

export async function runWithProcedureDiagnostics<Result>(
  meta: {
    path: string;
    opType: string;
    authDurationMs?: number;
  },
  fn: () => Promise<Result>,
  onComplete?: (completed: CompletedProcedureSpan) => void,
): Promise<Result> {
  ensureFirestoreDiagnosticsObserverInstalled();

  const span: ProcedureDiagnosticsSpan = {
    path: meta.path,
    opType: meta.opType,
    startedAtPerfMs: performance.now(),
    startedAtEpochMs: Date.now(),
    authDurationMs: Math.max(0, meta.authDurationMs ?? 0),
    firestoreReads: 0,
    firestoreWrites: 0,
    readEntities: new Map(),
    writeEntities: new Map(),
    governorWaitMs: 0,
    outboundCallCount: 0,
    geminiDurationMs: 0,
    geminiCallCount: 0,
    geminiTokens: 0,
  };

  return procedureDiagnosticsStorage.run(span, async () => {
    let status: 'ok' | 'error' = 'ok';
    try {
      return await fn();
    } catch (err) {
      status = 'error';
      throw err;
    } finally {
      if (onComplete) {
        const totalDurationMs = Math.max(
          0,
          performance.now() - span.startedAtPerfMs,
        );
        onComplete({
          path: span.path,
          opType: span.opType,
          timestampMs: span.startedAtEpochMs,
          totalDurationMs: roundMetric(totalDurationMs),
          authDurationMs: roundMetric(span.authDurationMs),
          firestoreReads: span.firestoreReads,
          firestoreWrites: span.firestoreWrites,
          governorWaitMs: roundMetric(span.governorWaitMs),
          outboundCallCount: span.outboundCallCount,
          geminiDurationMs: roundMetric(span.geminiDurationMs),
          geminiCallCount: span.geminiCallCount,
          geminiTokens: span.geminiTokens,
          status,
        });
      }
    }
  });
}

function roundMetric(value: number): number {
  return Math.round(Math.max(0, value) * 10) / 10;
}

function sanitizeTimingToken(value: string): string {
  const cleaned = value.replace(/[^a-zA-Z0-9_-]/g, '_');
  return cleaned.length > 0 ? cleaned.slice(0, 48) : 'metric';
}

function sanitizeTimingDescription(value: string): string {
  let out = '';
  for (let i = 0; i < value.length && out.length < 80; i++) {
    const code = value.charCodeAt(i);
    const ch = value[i];
    if (
      code < 0x20 ||
      code > 0x7e ||
      ch === '"' ||
      ch === ';' ||
      ch === ',' ||
      ch === '\\'
    ) {
      out += ' ';
    } else {
      out += ch;
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

export function formatServerTimingHeader(span: CompletedProcedureSpan): string {
  const parts: string[] = [];

  if (span.authDurationMs > 0) {
    parts.push(`auth;dur=${span.authDurationMs};desc="jwt+allowlist"`);
  }
  if (span.firestoreReads > 0) {
    const desc = sanitizeTimingDescription(
      `${span.path} (${span.firestoreReads} reads)`,
    );
    parts.push(`fs_read;dur=0;desc="${desc}"`);
  }
  if (span.firestoreWrites > 0) {
    const desc = sanitizeTimingDescription(
      `${span.path} (${span.firestoreWrites} writes)`,
    );
    parts.push(`fs_write;dur=0;desc="${desc}"`);
  }
  if (span.governorWaitMs > 0) {
    const desc = sanitizeTimingDescription(
      `${span.outboundCallCount} outbound`,
    );
    parts.push(`gov_wait;dur=${span.governorWaitMs};desc="${desc}"`);
  }
  if (span.geminiCallCount > 0) {
    const tokenNote = span.geminiTokens > 0 ? ` ${span.geminiTokens} tok` : '';
    const desc = sanitizeTimingDescription(
      `${span.geminiCallCount} calls${tokenNote}`,
    );
    parts.push(`gemini;dur=${span.geminiDurationMs};desc="${desc}"`);
  }

  const totalDesc = sanitizeTimingDescription(span.path);
  parts.push(
    `${sanitizeTimingToken('total')};dur=${span.totalDurationMs};desc="${totalDesc}"`,
  );

  return parts.join(', ');
}

export interface ServerTimingResponseLike {
  headersSent?: boolean;
  writableEnded?: boolean;
  getHeader?: (name: string) => unknown;
  setHeader?: (name: string, value: string) => unknown;
}

export function safeAppendServerTimingHeader(
  res: ServerTimingResponseLike | undefined | null,
  headerValue: string,
  isAllowed: boolean,
): boolean {
  if (
    !isAllowed ||
    !res ||
    !headerValue ||
    res.headersSent ||
    res.writableEnded ||
    typeof res.setHeader !== 'function'
  ) {
    return false;
  }

  try {
    const existing =
      typeof res.getHeader === 'function'
        ? res.getHeader('Server-Timing')
        : undefined;
    if (typeof existing === 'string' && existing.length > 0) {
      res.setHeader('Server-Timing', `${existing}, ${headerValue}`);
    } else if (Array.isArray(existing) && existing.length > 0) {
      const existingStrings = (existing as unknown[]).filter(
        (item): item is string => typeof item === 'string',
      );
      res.setHeader(
        'Server-Timing',
        [...existingStrings, headerValue].join(', '),
      );
    } else {
      res.setHeader('Server-Timing', headerValue);
    }
    return true;
  } catch {
    return false;
  }
}
