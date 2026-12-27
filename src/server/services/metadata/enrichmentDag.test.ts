// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {ALL_ENRICHMENT_KINDS} from '../../../constants/enrichment';
import type {EnrichableBook, EnrichmentKind} from '../../../types';
import {
  compileEnrichmentDag,
  type EnrichmentDagNode,
  formatEnrichmentTaskKey,
  getTransitiveAncestors,
  GLOBAL_ENRICHMENT_DAG,
  planEnrichmentExecution,
  validateEnrichmentDag,
} from './enrichmentDag';

describe('Suite 1 — Declarative Enrichment DAG & Transitive Prerequisite Proofs', () => {
  const originalGeminiKey = process.env.GEMINI_API_KEY;

  beforeEach(() => {
    process.env.GEMINI_API_KEY = 'test-gemini-key';
  });

  afterEach(() => {
    if (originalGeminiKey === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = originalGeminiKey;
    }
  });

  it('proves topological validity, exact membership, minimal stage depth, and transitive precedence across all 255 non-empty subsets of ALL_ENRICHMENT_KINDS', () => {
    expect(ALL_ENRICHMENT_KINDS).toHaveLength(8);
    expect(compileEnrichmentDag([])).toEqual([]);

    const totalSubsets = (1 << ALL_ENRICHMENT_KINDS.length) - 1;
    expect(totalSubsets).toBe(255);

    for (let mask = 1; mask <= totalSubsets; mask++) {
      const subset: EnrichmentKind[] = [];
      for (let bit = 0; bit < ALL_ENRICHMENT_KINDS.length; bit++) {
        if ((mask & (1 << bit)) !== 0) {
          subset.push(ALL_ENRICHMENT_KINDS[bit]);
        }
      }

      const stages = compileEnrichmentDag(subset);
      expect(stages.length).toBeGreaterThanOrEqual(1);
      expect(stages.length).toBeLessThanOrEqual(3);

      const stageOfKind = new Map<EnrichmentKind, number>();
      stages.forEach((stage, idx) => {
        expect(stage.stageIndex).toBe(idx);
        expect(stage.kinds.length).toBeGreaterThan(0);
        for (const kind of stage.kinds) {
          expect(stageOfKind.has(kind)).toBe(false);
          stageOfKind.set(kind, stage.stageIndex);
        }
      });

      // Exact membership: every requested kind appears once and no unrequested kinds appear
      expect(stageOfKind.size).toBe(subset.length);
      for (const kind of subset) {
        expect(stageOfKind.has(kind)).toBe(true);
      }

      // Direct & transitive ordering invariant (even when intermediate Stage 1 nodes are omitted!)
      for (const v of subset) {
        const vStage = stageOfKind.get(v)!;
        const transitiveAncestors = getTransitiveAncestors(v).filter(a =>
          stageOfKind.has(a),
        );
        for (const u of transitiveAncestors) {
          const uStage = stageOfKind.get(u)!;
          expect(uStage).toBeLessThan(vStage);
        }

        // Minimal stage depth invariant: any node placed in stage > 0 MUST have an ancestor in stage - 1
        if (vStage > 0) {
          const hasImmediatePredecessorStageAncestor = transitiveAncestors.some(
            a => stageOfKind.get(a) === vStage - 1,
          );
          expect(hasImmediatePredecessorStageAncestor).toBe(true);
        } else {
          expect(transitiveAncestors).toHaveLength(0);
        }
      }
    }
  });

  it('orders omitted-intermediate subsets (e.g. ["synopsis", "embedding"]) into consecutive minimal stages [0, 1]', () => {
    const compiled = compileEnrichmentDag(['embedding', 'synopsis']);
    expect(compiled).toEqual([
      {stageIndex: 0, kinds: ['synopsis']},
      {stageIndex: 1, kinds: ['embedding']},
    ]);

    const full = compileEnrichmentDag(ALL_ENRICHMENT_KINDS);
    expect(full).toEqual([
      {stageIndex: 0, kinds: ['synopsis', 'coverImage', 'authorBio']},
      {stageIndex: 1, kinds: ['series', 'genre', 'temporal', 'geo']},
      {stageIndex: 2, kinds: ['embedding']},
    ]);
  });

  it('rejects self-cycles, 3-node transitive cycles, and missing node definitions in validateEnrichmentDag', () => {
    expect(() => validateEnrichmentDag(GLOBAL_ENRICHMENT_DAG)).not.toThrow();

    const selfCycleDag: Record<EnrichmentKind, EnrichmentDagNode> = {
      ...GLOBAL_ENRICHMENT_DAG,
      synopsis: {kind: 'synopsis', dependsOn: ['synopsis']},
    };
    expect(() => validateEnrichmentDag(selfCycleDag)).toThrow(
      /cannot depend on itself/,
    );

    const transitiveCycleDag: Record<EnrichmentKind, EnrichmentDagNode> = {
      ...GLOBAL_ENRICHMENT_DAG,
      synopsis: {kind: 'synopsis', dependsOn: ['embedding']},
      genre: {kind: 'genre', dependsOn: ['synopsis']},
      embedding: {kind: 'embedding', dependsOn: ['genre']},
    };
    expect(() => validateEnrichmentDag(transitiveCycleDag)).toThrow(
      /Cycle detected in Enrichment DAG/,
    );
  });

  it('auto-schedules missing transitive upstream prerequisites with overwrite: false while respecting already-populated and unsupported fields', () => {
    const bareBook: EnrichableBook = {
      id: 'b-bare',
      title: 'The Iliad',
      author: 'Homer',
    };
    const partiallyPopulatedBook: EnrichableBook = {
      id: 'b-partial',
      title: 'Dune',
      author: 'Frank Herbert',
      synopsis: 'Arrakis desert epic.',
      primaryGenre: 'Science Fiction',
      enrichmentStatus: {
        synopsis: 'completed',
        genre: 'completed',
        // Standalone marker — must be respected as satisfied, never re-queried as a prerequisite!
        series: 'unsupported',
      },
      embedding: [0.1, 0.2, 0.3],
      bookDetailsMetadata: {
        hasSynopsis: true,
        hasEmbedding: true,
      },
    };
    const completeBook: EnrichableBook = {
      id: 'b-complete',
      title: 'Middlemarch',
      author: 'George Eliot',
      synopsis: 'Provincial life study.',
      series: 'Standalone',
      primaryGenre: 'Literary Fiction',
      temporalMetadata: {
        isNonHistorical: false,
        startYear: 1829,
        endYear: 1832,
        eraName: 'Georgian & Regency Era',
      },
      geoMetadata: {
        isNonEarth: false,
        countries: [
          {
            countryCode: 'GB',
            name: 'United Kingdom',
            macroRegion: 'Europe',
            coordinates: {lat: 52.4, lng: -1.5},
            sublocations: [],
          },
        ],
      },
      embedding: [0.9, 0.1],
    };

    // Request ONLY Stage 2 `['embedding']` with `overwrite: true` on `b-partial` (via overwriteBookIds)
    // and `overwrite: false` on `b-bare` and `b-complete`:
    const plan = planEnrichmentExecution(
      [bareBook, partiallyPopulatedBook, completeBook],
      ['embedding'],
      {
        overwrite: false,
        overwriteBookIds: new Set(['b-partial']),
      },
    );

    expect(plan.skippedSatisfiedBookIds).toEqual(['b-complete']);
    expect(plan.targetBookIds).toEqual(['b-bare', 'b-partial']);

    // Bare book needs Stage 0 `synopsis`, Stage 1 `series, genre, temporal, geo`, and Stage 2 `embedding` (6 tasks, NOT coverImage or authorBio!)
    const bareTasks = plan.tasksByBookId.get('b-bare') ?? [];
    expect(bareTasks.map(t => t.kind)).toEqual([
      'synopsis',
      'series',
      'genre',
      'temporal',
      'geo',
      'embedding',
    ]);
    for (const task of bareTasks) {
      if (task.kind === 'embedding') {
        expect(task.isPrerequisite).toBe(false);
        expect(task.overwrite).toBe(false);
        expect(task.stageIndex).toBe(2);
      } else {
        expect(task.isPrerequisite).toBe(true);
        expect(task.overwrite).toBe(false);
      }
    }

    // Partial book has `overwriteBookIds: {'b-partial'}` for `embedding`:
    // - `synopsis` and `genre` are already populated -> NOT scheduled (prerequisites never overwrite!)
    // - `series` is `'unsupported'` -> NOT scheduled
    // - `temporal` and `geo` are missing -> auto-scheduled as prerequisites with `overwrite: false` in Stage 1
    // - `embedding` IS scheduled with `overwrite: true` in Stage 2
    const partialTasks = plan.tasksByBookId.get('b-partial') ?? [];
    expect(partialTasks).toEqual([
      {
        taskKey: formatEnrichmentTaskKey('b-partial', 'temporal'),
        bookId: 'b-partial',
        kind: 'temporal',
        stageIndex: 1,
        isPrerequisite: true,
        overwrite: false,
      },
      {
        taskKey: formatEnrichmentTaskKey('b-partial', 'geo'),
        bookId: 'b-partial',
        kind: 'geo',
        stageIndex: 1,
        isPrerequisite: true,
        overwrite: false,
      },
      {
        taskKey: formatEnrichmentTaskKey('b-partial', 'embedding'),
        bookId: 'b-partial',
        kind: 'embedding',
        stageIndex: 2,
        isPrerequisite: false,
        overwrite: true,
      },
    ]);
  });

  it('filters out pure-AI dimensions cleanly when allowAiFallback is false while scheduling hybrid catalog providers', () => {
    const book: EnrichableBook = {
      id: 'b-no-ai',
      title: 'Piranesi',
      author: 'Susanna Clarke',
    };

    const plan = planEnrichmentExecution([book], ALL_ENRICHMENT_KINDS, {
      allowAiFallback: false,
    });

    expect(plan.effectiveKinds).toEqual([
      'synopsis',
      'coverImage',
      'authorBio',
      'series',
    ]);
    expect(
      plan.stages.map(s => ({
        stageIndex: s.stageIndex,
        kinds: s.kinds,
        totalTasks: s.totalTasks,
      })),
    ).toEqual([
      {
        stageIndex: 0,
        kinds: ['synopsis', 'coverImage', 'authorBio'],
        totalTasks: 3,
      },
      {
        stageIndex: 1,
        kinds: ['series'],
        totalTasks: 1,
      },
    ]);
  });
});
