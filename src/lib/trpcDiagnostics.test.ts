import {describe, it, expect, beforeEach} from 'vitest';
import {observable} from '@trpc/server/observable';
import type {Operation, TRPCClientRuntime} from '@trpc/client';
import {createDiagnosticsTrpcLink} from './trpc';
import {
  attachDiagnosticsSink,
  resetIdbDiagnosticsForTesting,
  type DiagnosticsEvent,
} from './diagnosticsSink';

function makeOperation(
  path: string,
  type: 'query' | 'mutation' = 'query',
): Operation {
  return {
    id: 1,
    type,
    path,
    input: undefined,
    context: {},
    signal: undefined,
  };
}

const dummyRuntime: TRPCClientRuntime = {};

describe('createDiagnosticsTrpcLink cross-cutting link suite', () => {
  beforeEach(() => {
    resetIdbDiagnosticsForTesting();
  });

  it('bypasses instrumentation completely when diagnosticsSink is inactive', async () => {
    const link = createDiagnosticsTrpcLink()(dummyRuntime);
    let forwarded = false;

    await new Promise<void>((resolve, reject) => {
      link({
        op: makeOperation('books.list'),
        next: () =>
          observable(observer => {
            forwarded = true;
            observer.next({result: {type: 'data', data: {books: []}}});
            observer.complete();
          }),
      }).subscribe({
        error: reject,
        complete: () => resolve(),
      });
    });

    expect(forwarded).toBe(true);
  });

  it('emits fast, slow, vanilla, and error spans when diagnosticsSink is attached and skips debugTelemetry', async () => {
    const events: DiagnosticsEvent[] = [];
    const detach = attachDiagnosticsSink(ev => events.push(ev));

    const defaultLink = createDiagnosticsTrpcLink()(dummyRuntime);
    const vanillaLink = createDiagnosticsTrpcLink('vanilla')(dummyRuntime);

    await new Promise<void>((resolve, reject) => {
      defaultLink({
        op: makeOperation('books.list', 'query'),
        next: () =>
          observable(observer => {
            observer.next({result: {type: 'data', data: {}}});
            observer.complete();
          }),
      }).subscribe({error: reject, complete: () => resolve()});
    });

    await new Promise<void>((resolve, reject) => {
      defaultLink({
        op: makeOperation('catalog.parseShelfImage', 'mutation'),
        next: () =>
          observable(observer => {
            observer.next({result: {type: 'data', data: {}}});
            observer.complete();
          }),
      }).subscribe({error: reject, complete: () => resolve()});
    });

    await new Promise<void>((resolve, reject) => {
      defaultLink({
        op: makeOperation('diagnostics.getTelemetry', 'query'),
        next: () =>
          observable(observer => {
            observer.next({result: {type: 'data', data: {}}});
            observer.complete();
          }),
      }).subscribe({error: reject, complete: () => resolve()});
    });

    await new Promise<void>(resolve => {
      vanillaLink({
        op: makeOperation('books.batchDelete', 'mutation'),
        next: () =>
          observable(observer => {
            observer.error(new Error('Forbidden') as never);
          }),
      }).subscribe({
        error: () => resolve(),
        complete: () => resolve(),
      });
    });

    detach();

    expect(events).toHaveLength(3);
    expect(events[0]).toMatchObject({
      type: 'trpc:span',
      path: 'books.list',
      opType: 'query',
      lane: 'bulk',
      status: 'ok',
    });
    expect(events[1]).toMatchObject({
      type: 'trpc:span',
      path: 'catalog.parseShelfImage',
      opType: 'mutation',
      lane: 'slow',
      status: 'ok',
    });
    expect(events[2]).toMatchObject({
      type: 'trpc:span',
      path: 'books.batchDelete',
      opType: 'mutation',
      lane: 'vanilla',
      status: 'error',
    });
  });
});
