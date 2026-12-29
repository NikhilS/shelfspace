import {describe, it, expect, beforeEach} from 'vitest';
import {auditLocalCacheHealth} from './cacheDriftAuditor';
import {queryClient, setActivePersistenceUid} from '../lib/queryClient';
import {useEntityCacheStore} from '../stores/entityCacheStore';
import {
  recordPendingShardFlushCount,
  resetIdbDiagnosticsForTesting,
} from '../lib/diagnosticsSink';
import type {Book} from '../types';

function makeBook(
  overrides: Partial<Book> & {id: string; title: string},
): Book {
  return {
    author: 'Ursula K. Le Guin',
    libraryId: 'lib_1',
    format: 'physical',
    addedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('auditLocalCacheHealth 3-tier cache drift auditor', () => {
  beforeEach(() => {
    resetIdbDiagnosticsForTesting();
    setActivePersistenceUid('anon');
    queryClient.clear();
    useEntityCacheStore.getState().clearAllEntities();
  });

  it('reports healthy when EntityCacheStore and book.list query projections match', async () => {
    const book = makeBook({
      id: 'b_1',
      title: 'The Left Hand of Darkness',
      readingStatus: 'finished',
    });
    useEntityCacheStore.getState().hydrateLibraryBooks('lib_1', [book]);
    queryClient.setQueryData(
      [['books', 'list'], {input: {libraryId: 'lib_1'}, type: 'query'}],
      {books: [book]},
    );

    const report = await auditLocalCacheHealth();
    expect(report.status).toBe('healthy');
    expect(report.issues).toHaveLength(0);
    expect(report.entityBookCount).toBe(1);
  });

  it('reports syncing rather than a false-positive drift during optimistic updates or pending IDB flushes', async () => {
    const book = makeBook({
      id: 'b_2',
      title: 'The Dispossessed',
      readingStatus: 'want_to_read',
    });
    useEntityCacheStore.getState().hydrateLibraryBooks('lib_1', [book]);
    // Optimistically flip entity reading state before query projection settles
    useEntityCacheStore.getState().patchReadingState({
      libraryId: 'lib_1',
      bookId: 'b_2',
      status: 'reading',
      isOptimistic: true,
    });
    queryClient.setQueryData(
      [['books', 'list'], {input: {libraryId: 'lib_1'}, type: 'query'}],
      {books: [book]},
    );
    recordPendingShardFlushCount(1);

    const report = await auditLocalCacheHealth();
    expect(report.status).toBe('syncing');
    expect(report.issues).toHaveLength(0);
    expect(report.activeOptimisticCount).toBe(1);
  });

  it('detects settled readingStatus divergence between EntityCacheStore and book.list', async () => {
    const staleQueryBook = makeBook({
      id: 'b_3',
      title: 'Earthsea',
      readingStatus: 'want_to_read',
    });

    queryClient.setQueryData(
      [['books', 'list'], {input: {libraryId: 'lib_1'}, type: 'query'}],
      {books: [staleQueryBook]},
    );
    // Simulate a settled local reading-state mutation that was not applied to book.list
    useEntityCacheStore.getState().patchReadingState({
      libraryId: 'lib_1',
      bookId: 'b_3',
      status: 'finished',
      isOptimistic: false,
    });

    const report = await auditLocalCacheHealth();
    expect(report.status).toBe('drifted');
    expect(report.issues).toHaveLength(1);
    expect(report.issues[0].kind).toBe('entity-vs-query-status');
  });
});
