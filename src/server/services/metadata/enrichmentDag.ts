import {ALL_ENRICHMENT_KINDS} from '../../../constants/enrichment';
import type {EnrichableBook, EnrichmentKind} from '../../../types';
import type {EnrichmentProviderContext} from './abstractEnrichmentProvider';
import {type MetadataRegistry, metadataRegistry} from './registry';

export interface EnrichmentDagNode {
  readonly kind: EnrichmentKind;
  readonly dependsOn: readonly EnrichmentKind[];
}

export interface CompiledDagStage {
  readonly stageIndex: number;
  readonly kinds: readonly EnrichmentKind[];
}

/**
 * Global declarative DAG ordering all 8 metadata enrichment dimensions for
 * maximum upstream signal richness:
 * - Stage 0 (Foundation — parallel): `synopsis`, `coverImage`, `authorBio`
 * - Stage 1 (Semantic — parallel, enriched with Stage 0 `synopsis`): `series`, `genre`, `temporal`, `geo`
 * - Stage 2 (Synthesis — enriched with Title + Author + Series + Genres + Era/Years + Geo + Synopsis): `embedding`
 */
export const GLOBAL_ENRICHMENT_DAG: Readonly<
  Record<EnrichmentKind, EnrichmentDagNode>
> = {
  synopsis: {
    kind: 'synopsis',
    dependsOn: [],
  },
  coverImage: {
    kind: 'coverImage',
    dependsOn: [],
  },
  authorBio: {
    kind: 'authorBio',
    dependsOn: [],
  },
  series: {
    kind: 'series',
    dependsOn: ['synopsis'],
  },
  genre: {
    kind: 'genre',
    dependsOn: ['synopsis'],
  },
  temporal: {
    kind: 'temporal',
    dependsOn: ['synopsis'],
  },
  geo: {
    kind: 'geo',
    dependsOn: ['synopsis'],
  },
  embedding: {
    kind: 'embedding',
    dependsOn: ['synopsis', 'series', 'genre', 'temporal', 'geo'],
  },
};

const CANONICAL_KIND_RANK = new Map<EnrichmentKind, number>(
  ALL_ENRICHMENT_KINDS.map((kind, index) => [kind, index]),
);

function sortKindsCanonically(
  kinds: Iterable<EnrichmentKind>,
): EnrichmentKind[] {
  return Array.from(new Set(kinds)).sort(
    (a, b) =>
      (CANONICAL_KIND_RANK.get(a) ?? 99) - (CANONICAL_KIND_RANK.get(b) ?? 99),
  );
}

/**
 * Validates that an enrichment DAG covers all known kinds, references only valid
 * dependency keys, and contains zero directed cycles.
 */
export function validateEnrichmentDag(
  dag: Readonly<
    Record<EnrichmentKind, EnrichmentDagNode>
  > = GLOBAL_ENRICHMENT_DAG,
): void {
  for (const kind of ALL_ENRICHMENT_KINDS) {
    const node = dag[kind];
    if (!node || node.kind !== kind) {
      throw new Error(
        `Enrichment DAG is missing node definition for '${kind}'.`,
      );
    }
    for (const dep of node.dependsOn) {
      if (!dag[dep]) {
        throw new Error(
          `Enrichment DAG node '${kind}' depends on unknown kind '${dep}'.`,
        );
      }
      if (dep === kind) {
        throw new Error(
          `Enrichment DAG node '${kind}' cannot depend on itself.`,
        );
      }
    }
  }

  const state = new Map<EnrichmentKind, 'visiting' | 'visited'>();
  const visit = (kind: EnrichmentKind, stack: EnrichmentKind[]) => {
    const current = state.get(kind);
    if (current === 'visited') {
      return;
    }
    if (current === 'visiting') {
      throw new Error(
        `Cycle detected in Enrichment DAG: ${[...stack, kind].join(' -> ')}`,
      );
    }
    state.set(kind, 'visiting');
    for (const dep of dag[kind].dependsOn) {
      visit(dep, [...stack, kind]);
    }
    state.set(kind, 'visited');
  };

  for (const kind of ALL_ENRICHMENT_KINDS) {
    visit(kind, []);
  }
}

// Fail fast at module boot if GLOBAL_ENRICHMENT_DAG is malformed.
validateEnrichmentDag(GLOBAL_ENRICHMENT_DAG);

/**
 * Returns all direct and indirect upstream ancestors of `kind` in `dag`,
 * ordered deterministically in canonical topological order.
 */
export function getTransitiveAncestors(
  kind: EnrichmentKind,
  dag: Readonly<
    Record<EnrichmentKind, EnrichmentDagNode>
  > = GLOBAL_ENRICHMENT_DAG,
): readonly EnrichmentKind[] {
  const ancestors = new Set<EnrichmentKind>();
  const walk = (current: EnrichmentKind) => {
    const node = dag[current];
    if (!node) {
      return;
    }
    for (const dep of node.dependsOn) {
      if (!ancestors.has(dep)) {
        ancestors.add(dep);
        walk(dep);
      }
    }
  };
  walk(kind);
  return sortKindsCanonically(ancestors);
}

/**
 * Compiles any subset of `EnrichmentKind`s into minimal-depth parallel execution
 * stages while preserving both direct and transitive dependency ordering from `dag`
 * (even when intermediate nodes are omitted from `kinds`).
 */
export function compileEnrichmentDag(
  kinds: readonly EnrichmentKind[],
  dag: Readonly<
    Record<EnrichmentKind, EnrichmentDagNode>
  > = GLOBAL_ENRICHMENT_DAG,
): readonly CompiledDagStage[] {
  const selected = sortKindsCanonically(kinds);
  if (selected.length === 0) {
    return [];
  }
  const selectedSet = new Set<EnrichmentKind>(selected);
  const depthMemo = new Map<EnrichmentKind, number>();
  const visiting = new Set<EnrichmentKind>();

  const computeDepth = (kind: EnrichmentKind): number => {
    const cached = depthMemo.get(kind);
    if (cached !== undefined) {
      return cached;
    }
    if (visiting.has(kind)) {
      throw new Error(`Cycle detected while compiling DAG at '${kind}'.`);
    }
    visiting.add(kind);

    const transitiveSelectedAncestors = getTransitiveAncestors(
      kind,
      dag,
    ).filter(ancestor => selectedSet.has(ancestor));

    let depth = 0;
    for (const ancestor of transitiveSelectedAncestors) {
      depth = Math.max(depth, computeDepth(ancestor) + 1);
    }

    visiting.delete(kind);
    depthMemo.set(kind, depth);
    return depth;
  };

  let maxDepth = 0;
  for (const kind of selected) {
    maxDepth = Math.max(maxDepth, computeDepth(kind));
  }

  const buckets: EnrichmentKind[][] = Array.from(
    {length: maxDepth + 1},
    () => [],
  );
  for (const kind of selected) {
    const depth = depthMemo.get(kind) ?? 0;
    buckets[depth].push(kind);
  }

  return buckets
    .filter(stageKinds => stageKinds.length > 0)
    .map((stageKinds, stageIndex) => ({
      stageIndex,
      kinds: stageKinds,
    }));
}

export function formatEnrichmentTaskKey(
  bookId: string,
  kind: EnrichmentKind,
): string {
  return `${bookId}:${kind}`;
}

export interface PlanEnrichmentOptions {
  readonly overwrite?: boolean;
  readonly overwriteBookIds?: ReadonlySet<string>;
  readonly allowAiFallback?: boolean;
  readonly registry?: MetadataRegistry;
  readonly dag?: Readonly<Record<EnrichmentKind, EnrichmentDagNode>>;
}

export interface PlannedTaskSpec {
  readonly taskKey: string;
  readonly bookId: string;
  readonly kind: EnrichmentKind;
  readonly stageIndex: number;
  readonly isPrerequisite: boolean;
  readonly overwrite: boolean;
}

export interface PlannedProviderStageBucket {
  readonly kind: EnrichmentKind;
  readonly bookIds: readonly string[];
  readonly overwriteBookIds: ReadonlySet<string>;
  readonly prerequisiteBookIds: ReadonlySet<string>;
}

export interface PlannedDagStage {
  readonly stageIndex: number;
  readonly kinds: readonly EnrichmentKind[];
  readonly buckets: readonly PlannedProviderStageBucket[];
  readonly totalTasks: number;
}

export interface EnrichmentExecutionPlan {
  readonly requestedKinds: readonly EnrichmentKind[];
  readonly effectiveKinds: readonly EnrichmentKind[];
  readonly stages: readonly PlannedDagStage[];
  readonly tasksByBookId: ReadonlyMap<string, readonly PlannedTaskSpec[]>;
  readonly totalTasks: number;
  readonly targetBookIds: readonly string[];
  readonly skippedSatisfiedBookIds: readonly string[];
}

interface DraftBookKindAssignment {
  isPrerequisite: boolean;
  overwrite: boolean;
}

/**
 * Computes the exact per-book `(bookId, kind)` DAG execution matrix.
 *
 * Generalized Transitive Prerequisite Rule:
 * Whenever a book requires enrichment for a requested kind `K` in stage `S`,
 * every available, unsatisfied transitive ancestor `A` of `K` in `GLOBAL_ENRICHMENT_DAG`
 * is automatically scheduled in its earlier stage (`overwrite: false`, never clobbering
 * existing user data and respecting `'unsupported'` terminal status markers).
 */
export function planEnrichmentExecution(
  books: readonly EnrichableBook[],
  requestedKinds: readonly EnrichmentKind[],
  options?: PlanEnrichmentOptions,
): EnrichmentExecutionPlan {
  const dag = options?.dag ?? GLOBAL_ENRICHMENT_DAG;
  const registry = options?.registry ?? metadataRegistry;
  const normalizedRequestedKinds = sortKindsCanonically(requestedKinds);
  const providerCtx: EnrichmentProviderContext = {
    allowAiFallback: options?.allowAiFallback,
  };

  const assignmentsByBook = new Map<
    string,
    Map<EnrichmentKind, DraftBookKindAssignment>
  >();
  const activeKinds = new Set<EnrichmentKind>();
  const skippedSatisfiedBookIds: string[] = [];

  for (const book of books) {
    if (!book.id || !book.title || !book.title.trim()) {
      continue;
    }

    const requestedOverwrite =
      Boolean(options?.overwrite) ||
      Boolean(options?.overwriteBookIds?.has(book.id));

    const bookMap = new Map<EnrichmentKind, DraftBookKindAssignment>();

    for (const reqKind of normalizedRequestedKinds) {
      const reqProvider = registry.getProviderByKind(reqKind);
      if (!reqProvider.isAvailable(providerCtx)) {
        continue;
      }

      const needsRequested =
        requestedOverwrite || !reqProvider.isSatisfied(book);
      if (!needsRequested) {
        continue;
      }

      bookMap.set(reqKind, {
        isPrerequisite: false,
        overwrite: requestedOverwrite,
      });
      activeKinds.add(reqKind);

      const ancestors = getTransitiveAncestors(reqKind, dag);
      for (const ancestorKind of ancestors) {
        const existingAssignment = bookMap.get(ancestorKind);
        if (existingAssignment && !existingAssignment.isPrerequisite) {
          continue;
        }
        const ancestorProvider = registry.getProviderByKind(ancestorKind);
        if (!ancestorProvider.isAvailable(providerCtx)) {
          continue;
        }
        if (ancestorProvider.isSatisfied(book)) {
          continue;
        }
        if (!existingAssignment) {
          bookMap.set(ancestorKind, {
            isPrerequisite: true,
            overwrite: false,
          });
          activeKinds.add(ancestorKind);
        }
      }
    }

    if (bookMap.size > 0) {
      assignmentsByBook.set(book.id, bookMap);
    } else {
      skippedSatisfiedBookIds.push(book.id);
    }
  }

  const effectiveKinds =
    activeKinds.size > 0
      ? sortKindsCanonically(activeKinds)
      : normalizedRequestedKinds.filter(kind =>
          registry.getProviderByKind(kind).isAvailable(providerCtx),
        );

  const compiledStages = compileEnrichmentDag(effectiveKinds, dag);
  const stageIndexByKind = new Map<EnrichmentKind, number>();
  for (const stage of compiledStages) {
    for (const kind of stage.kinds) {
      stageIndexByKind.set(kind, stage.stageIndex);
    }
  }

  const targetBookIds = Array.from(assignmentsByBook.keys());
  const tasksByBookId = new Map<string, PlannedTaskSpec[]>();
  let totalTasks = 0;

  const stages: PlannedDagStage[] = compiledStages.map(compiled => {
    let stageTaskCount = 0;
    const buckets: PlannedProviderStageBucket[] = compiled.kinds.map(kind => {
      const bookIds: string[] = [];
      const overwriteBookIds = new Set<string>();
      const prerequisiteBookIds = new Set<string>();

      for (const bookId of targetBookIds) {
        const assignment = assignmentsByBook.get(bookId)?.get(kind);
        if (!assignment) {
          continue;
        }
        bookIds.push(bookId);
        if (assignment.overwrite) {
          overwriteBookIds.add(bookId);
        }
        if (assignment.isPrerequisite) {
          prerequisiteBookIds.add(bookId);
        }

        const spec: PlannedTaskSpec = {
          taskKey: formatEnrichmentTaskKey(bookId, kind),
          bookId,
          kind,
          stageIndex: compiled.stageIndex,
          isPrerequisite: assignment.isPrerequisite,
          overwrite: assignment.overwrite,
        };
        const list = tasksByBookId.get(bookId) ?? [];
        list.push(spec);
        tasksByBookId.set(bookId, list);
        stageTaskCount++;
        totalTasks++;
      }

      return {
        kind,
        bookIds,
        overwriteBookIds,
        prerequisiteBookIds,
      };
    });

    return {
      stageIndex: compiled.stageIndex,
      kinds: compiled.kinds,
      buckets,
      totalTasks: stageTaskCount,
    };
  });

  return {
    requestedKinds: normalizedRequestedKinds,
    effectiveKinds,
    stages,
    tasksByBookId,
    totalTasks,
    targetBookIds,
    skippedSatisfiedBookIds,
  };
}
