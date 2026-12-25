// @vitest-environment node
import {FieldValue} from 'firebase-admin/firestore';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {z} from 'zod';
import {
  MetadataKey,
  type CoreBookData,
  type EnrichmentPipelineStage,
} from '../../../types/metadata';
import {
  createFakeFirestore,
  type FakeFirestore,
} from '../../testing/fakeFirestore';
import {
  executePluginStagesHorizontally,
  runPluginStagesToRecord,
} from './stageRunner';
import {
  commitPendingEnrichmentWrites,
  createEnrichmentWriteCollector,
  isNonEmptyMetadataValue,
} from './enrichmentWriteBuilder';
import {getBuiltInMetadataPluginSpec} from './pluginSpecs';

describe('Metadata Stage Runner, Plugin Specs & Enrichment Write Builder', () => {
  describe('stageRunner', () => {
    it('executes stages horizontally, passing only escalated books + enrichedBook patches to later stages, and applies fallbackValue if unresolved', async () => {
      const stage0Seen: string[] = [];
      const stage1Seen: Array<{id: string; synopsis?: string}> = [];

      const stage0: EnrichmentPipelineStage<string> = {
        id: 'catalog',
        tier: 'catalog',
        async execute({books}) {
          const map = new Map();
          for (const b of books) {
            stage0Seen.push(b.id);
            if (b.id === 'b-resolved') {
              map.set(b.id, {
                status: 'resolved',
                value: 'Direct Match',
                winningProvider: 'Google Books',
              });
            } else if (b.id === 'b-escalate') {
              map.set(b.id, {
                status: 'escalate',
                enrichedBook: {synopsis: 'Hydrated catalog synopsis'},
                bonusCatalog: {primaryGenre: 'Fantasy'},
              });
            } else if (b.id === 'b-fallback') {
              map.set(b.id, {
                status: 'escalate',
                fallbackValue: 'Fallback Label',
              });
            } else if (b.id === 'b-pruned') {
              map.set(b.id, {status: 'pruned'});
            }
          }
          return map;
        },
      };

      const stage1: EnrichmentPipelineStage<string> = {
        id: 'ai',
        tier: 'generative',
        async execute({books}) {
          const map = new Map();
          for (const b of books) {
            stage1Seen.push({id: b.id, synopsis: b.synopsis});
            if (b.id === 'b-escalate') {
              map.set(b.id, {
                status: 'resolved',
                value: 'AI Match',
                winningProvider: 'Gemini',
              });
            }
            // Intentionally return nothing for b-fallback to verify prior fallbackValue promotion
          }
          return map;
        },
      };

      const books: CoreBookData[] = [
        {id: 'b-resolved', title: 'Book A', author: 'Author A'},
        {id: 'b-escalate', title: 'Book B', author: 'Author B'},
        {id: 'b-fallback', title: 'Book C', author: 'Author C'},
        {id: 'b-pruned', title: 'Book D', author: 'Author D'},
      ];

      const result = await executePluginStagesHorizontally(
        [stage0, stage1],
        books,
      );

      expect(stage0Seen).toEqual([
        'b-resolved',
        'b-escalate',
        'b-fallback',
        'b-pruned',
      ]);
      expect(stage1Seen).toEqual([
        {id: 'b-escalate', synopsis: 'Hydrated catalog synopsis'},
        {id: 'b-fallback', synopsis: undefined},
      ]);

      expect(result.outcomes.get('b-resolved')).toMatchObject({
        status: 'resolved',
        value: 'Direct Match',
      });
      expect(result.outcomes.get('b-escalate')).toMatchObject({
        status: 'resolved',
        value: 'AI Match',
        bonusCatalog: {primaryGenre: 'Fantasy'},
      });
      expect(result.outcomes.get('b-fallback')).toMatchObject({
        status: 'resolved',
        value: 'Fallback Label',
      });
      expect(result.outcomes.get('b-pruned')).toMatchObject({
        status: 'pruned',
      });
    });

    it('short-circuits cleanly when AbortSignal is already aborted and supports defaultUnresolvedValue', async () => {
      const controller = new AbortController();
      controller.abort();
      const stageExecute = vi.fn();

      const record = await runPluginStagesToRecord<string | null>(
        [{id: 'never', tier: 'catalog', execute: stageExecute}],
        [{id: 'b-1', title: 'Book 1', author: 'Author 1'}],
        {signal: controller.signal},
        {hasDefaultUnresolvedValue: true, defaultUnresolvedValue: null},
      );

      expect(stageExecute).not.toHaveBeenCalled();
      expect(record).toEqual({'b-1': null});
    });
  });

  describe('pluginSpecs', () => {
    it('generates persistence patches for geo, temporal, genre, series, and heavy detail keys', () => {
      const book: CoreBookData = {
        id: 'book-1',
        title: 'Dune',
        author: 'Frank Herbert',
        isbn: '9780441172719',
      };
      const nowIso = '2026-11-28T12:00:00.000Z';

      const geoSpec = getBuiltInMetadataPluginSpec(MetadataKey.GEO)!;
      const nonEarthGeo = geoSpec.toPersistencePatch({
        book,
        value: {isNonEarth: true, locations: []},
        existingStatus: {},
        existingDetailsMeta: {},
        nowIso,
      });
      expect(nonEarthGeo.bookUpdate.enrichmentStatus).toEqual({
        geo: 'unsupported',
      });

      const temporalSpec = getBuiltInMetadataPluginSpec(MetadataKey.TEMPORAL)!;
      const nonHist = temporalSpec.toPersistencePatch({
        book,
        value: {isNonHistorical: true},
        existingStatus: {},
        existingDetailsMeta: {},
        nowIso,
      });
      expect(nonHist.bookUpdate.enrichmentStatus).toEqual({
        temporal: 'unsupported',
      });

      const seriesSpec = getBuiltInMetadataPluginSpec(MetadataKey.SERIES)!;
      const seriesPatch = seriesSpec.toPersistencePatch({
        book,
        value: 'Dune Chronicles #1',
        existingStatus: {},
        existingDetailsMeta: {},
        nowIso,
      });
      expect(seriesPatch.bookUpdate.series).toBe('Dune Chronicles #1');
      expect(Array.isArray(seriesPatch.bookUpdate.searchTokens)).toBe(true);

      const synopsisSpec = getBuiltInMetadataPluginSpec(MetadataKey.SYNOPSIS)!;
      const synopsisPatch = synopsisSpec.toPersistencePatch({
        book,
        value: 'Desert spice saga.',
        existingStatus: {},
        existingDetailsMeta: {hasAuthorBio: false},
        nowIso,
      });
      expect(synopsisPatch.bookUpdate.bookDetailsMetadata).toEqual({
        hasAuthorBio: false,
        hasSynopsis: true,
      });
      expect(synopsisPatch.detailsUpdate).toEqual({
        synopsis: 'Desert spice saga.',
        updatedAt: FieldValue.serverTimestamp(),
      });
    });
  });

  describe('enrichmentWriteBuilder', () => {
    let fake: FakeFirestore;
    let db: FirebaseFirestore.Firestore;

    beforeEach(() => {
      const created = createFakeFirestore();
      fake = created.fake;
      db = created.db;
      fake.seedDoc('libraries/lib-1/books/book-1', {
        id: 'book-1',
        title: 'Dune',
        author: 'Frank Herbert',
      });
      fake.seedDoc('libraries/lib-1/books/book-2', {
        id: 'book-2',
        title: 'Unknown Essay',
        author: 'Author Two',
      });
      fake.seedDoc('libraries/lib-1/books/book-3', {
        id: 'book-3',
        title: 'Pending AI Book',
        author: 'Author Three',
      });
    });

    it('detects non-empty metadata values accurately', () => {
      expect(isNonEmptyMetadataValue('hello')).toBe(true);
      expect(isNonEmptyMetadataValue('   ')).toBe(false);
      expect(isNonEmptyMetadataValue([])).toBe(false);
      expect(isNonEmptyMetadataValue([1])).toBe(true);
      expect(isNonEmptyMetadataValue(null)).toBe(false);
    });

    it('collects resolved, pruned, schema-failed, and unresolved writes and commits validated batches to FakeFirestore', async () => {
      const libRef = db.collection('libraries').doc('lib-1');
      const seriesSpec = getBuiltInMetadataPluginSpec(MetadataKey.SERIES)!;
      const collector = createEnrichmentWriteCollector({
        libraryId: 'lib-1',
        statusKey: 'series',
        providerLabel: 'Catalog',
        allowAiFallback: false,
        pluginSpec: {
          ...seriesSpec,
          outputSchema: z.string().min(2),
        },
        booksCollection: libRef.collection('books'),
        detailsCollection: libRef.collection('bookDetails'),
        nowIso: '2026-11-28T12:00:00.000Z',
      });

      // 1. Resolved with bonus catalog synopsis
      collector.commitResolvedBook({
        bookData: {id: 'book-1', title: 'Dune', author: 'Frank Herbert'},
        rawDoc: {id: 'book-1', title: 'Dune', author: 'Frank Herbert'},
        value: 'Dune Chronicles #1',
        winningProvider: 'Hardcover',
        bonusCatalog: {
          synopsis: 'Paul Atreides navigates desert politics on Arrakis.',
        },
      });

      // 2. Output schema failure -> records failed progress without queuing write
      collector.commitResolvedBook({
        bookData: {id: 'book-bad', title: 'Bad', author: 'Author'},
        rawDoc: {},
        value: '',
      });

      // 3. Pruned -> marks unsupported
      collector.commitPrunedBook({
        bookData: {id: 'book-2', title: 'Unknown Essay', author: 'Author Two'},
        rawDoc: {id: 'book-2', title: 'Unknown Essay', author: 'Author Two'},
      });

      // 4. Unresolved with supportsHybridAiFallback=true & allowAiFallback=false -> does NOT mark unsupported
      collector.commitUnresolvedBook({
        bookData: {
          id: 'book-3',
          title: 'Pending AI Book',
          author: 'Author Three',
        },
        rawDoc: {
          id: 'book-3',
          title: 'Pending AI Book',
          author: 'Author Three',
        },
      });

      expect(collector.getProcessedCount()).toBe(1);
      expect(collector.getPrunedCount()).toBe(1);
      expect(collector.pendingProgressUpdates).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            bookId: 'book-1',
            stage: 'completed',
            winningProviders: {series: 'Hardcover'},
          }),
          expect.objectContaining({bookId: 'book-bad', stage: 'failed'}),
          expect.objectContaining({bookId: 'book-2', stage: 'skipped'}),
          expect.objectContaining({bookId: 'book-3', stage: 'skipped'}),
        ]),
      );

      await commitPendingEnrichmentWrites(db, collector.pendingWrites);

      expect(fake.inspectDoc('libraries/lib-1/books/book-1')).toMatchObject({
        series: 'Dune Chronicles #1',
        enrichmentStatus: {series: 'completed', synopsis: 'completed'},
        bookDetailsMetadata: {hasSynopsis: true},
      });
      expect(
        fake.inspectDoc('libraries/lib-1/bookDetails/book-1'),
      ).toMatchObject({
        synopsis: 'Paul Atreides navigates desert politics on Arrakis.',
      });
      expect(fake.inspectDoc('libraries/lib-1/books/book-2')).toMatchObject({
        enrichmentStatus: {series: 'unsupported'},
      });
      // book-3 was NOT marked unsupported because AI fallback was skipped by plan
      expect(
        fake.inspectDoc('libraries/lib-1/books/book-3')?.enrichmentStatus,
      ).toBeUndefined();
    });
  });
});
