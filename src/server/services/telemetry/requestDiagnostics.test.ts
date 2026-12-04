import {describe, it, expect, vi} from 'vitest';
import {z} from 'zod';
import {
  validateFirestoreReadPayload,
  validateFirestoreWritePayload,
} from '../../../schemas/common';
import {
  type CompletedProcedureSpan,
  formatServerTimingHeader,
  recordSpanOutboundCall,
  runWithProcedureDiagnostics,
  safeAppendServerTimingHeader,
} from './requestDiagnostics';

const sampleSchema = z.object({title: z.string()}).strict();

describe('requestDiagnostics AsyncLocalStorage & Server-Timing suite', () => {
  it('isolates Firestore read/write and Gemini metrics across concurrent batched procedures', async () => {
    const completedSpans: CompletedProcedureSpan[] = [];

    await Promise.all([
      runWithProcedureDiagnostics(
        {path: 'book.list', opType: 'query', authDurationMs: 2.3},
        async () => {
          validateFirestoreReadPayload(
            sampleSchema,
            {title: 'Book A'},
            {entity: 'StoredBookDoc'},
          );
          await new Promise<void>(resolve => {
            setTimeout(resolve, 5);
          });
          validateFirestoreReadPayload(
            sampleSchema,
            {title: 'Book B'},
            {entity: 'StoredBookDoc'},
          );
        },
        span => completedSpans.push(span),
      ),
      runWithProcedureDiagnostics(
        {path: 'gemini.catchMeUp', opType: 'mutation', authDurationMs: 2.3},
        async () => {
          validateFirestoreWritePayload(
            sampleSchema,
            {title: 'Summary'},
            {entity: 'StoredBookDetailsDoc'},
          );
          recordSpanOutboundCall({
            providerId: 'gemini-structured',
            durationMs: 120.4,
            queueWaitMs: 8.6,
            tokens: 412,
          });
        },
        span => completedSpans.push(span),
      ),
    ]);

    const listSpan = completedSpans.find(s => s.path === 'book.list');
    const aiSpan = completedSpans.find(s => s.path === 'gemini.catchMeUp');

    expect(listSpan).toBeDefined();
    expect(listSpan?.firestoreReads).toBe(2);
    expect(listSpan?.firestoreWrites).toBe(0);
    expect(listSpan?.geminiCallCount).toBe(0);

    expect(aiSpan).toBeDefined();
    expect(aiSpan?.firestoreReads).toBe(0);
    expect(aiSpan?.firestoreWrites).toBe(1);
    expect(aiSpan?.geminiCallCount).toBe(1);
    expect(aiSpan?.geminiTokens).toBe(412);
    expect(aiSpan?.governorWaitMs).toBeCloseTo(8.6, 1);
  });

  it('sanitizes control/quote characters and skips header writes after streaming flushes headers', () => {
    const header = formatServerTimingHeader({
      path: 'book.list\r\nInjected: bad"quote;semi,comma',
      opType: 'query',
      timestampMs: Date.now(),
      totalDurationMs: 18.4,
      authDurationMs: 1.5,
      firestoreReads: 3,
      firestoreWrites: 0,
      governorWaitMs: 0,
      outboundCallCount: 0,
      geminiDurationMs: 0,
      geminiCallCount: 0,
      geminiTokens: 0,
      status: 'ok',
    });

    expect(header).not.toContain('\r');
    expect(header).not.toContain('\n');
    expect(header).toContain('auth;dur=1.5;desc="jwt+allowlist"');
    expect(header).toContain(
      'fs_read;dur=0;desc="book.list Injected: bad quote semi comma (3 reads)"',
    );

    const headers = new Map<string, string>();
    const openRes = {
      headersSent: false,
      writableEnded: false,
      getHeader: vi.fn((name: string) => headers.get(name)),
      setHeader: vi.fn((name: string, val: string) => {
        headers.set(name, val);
      }),
    };

    expect(safeAppendServerTimingHeader(openRes, 'total;dur=5', false)).toBe(
      false,
    );
    expect(safeAppendServerTimingHeader(openRes, 'total;dur=5', true)).toBe(
      true,
    );
    expect(safeAppendServerTimingHeader(openRes, 'total;dur=9', true)).toBe(
      true,
    );
    expect(headers.get('Server-Timing')).toBe('total;dur=5, total;dur=9');

    const flushedRes = {
      headersSent: true,
      writableEnded: false,
      setHeader: vi.fn(),
    };
    expect(safeAppendServerTimingHeader(flushedRes, 'total;dur=12', true)).toBe(
      false,
    );
    expect(flushedRes.setHeader).not.toHaveBeenCalled();
  });
});
