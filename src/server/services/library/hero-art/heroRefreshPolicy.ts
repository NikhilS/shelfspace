import {getHeroStyleDescriptor} from '../../../../constants/heroStyles';
import type {LibraryHeroConfig} from '../../../../schemas/library';
import {serverLogger} from '../../../logging/logger';
import {formatFirestoreAdminError} from '../../firebaseAdmin';

export type HeroRefreshTask =
  | {kind: 'added'; libraryId: string; bookIds: string[]}
  | {kind: 'removed'; libraryId: string; bookIds: string[]}
  | {kind: 'curate'; libraryId: string};

export const HERO_GROWTH_RATIO_THRESHOLD = 1.25;
export const HERO_GROWTH_MIN_ADDED_BOOKS = 10;
export const HERO_REFRESH_DEBOUNCE_MS = 120_000;

export type HeroRefreshDecision = 'render' | 'skip';

export interface EvaluateHeroRefreshInput {
  config: LibraryHeroConfig | null | undefined;
  kind: HeroRefreshTask['kind'];
  removedBookIds?: readonly string[];
  currentBookCount: number;
}

/**
 * Pure refresh policy for automatic background re-rendering:
 * - Illustrated styles (`studio_poster`, `ai_illustration`) never auto-regenerate.
 * - Cover styles without rendered renditions yet render once `currentBookCount >= minCovers`.
 * - Rendered cover styles re-render immediately if a featured book was removed/merged
 *   or covers were reset (`curate`), or after >= 25% AND >= 10 books of collection growth.
 */
export function decideHeroRefresh(
  input: EvaluateHeroRefreshInput,
): HeroRefreshDecision {
  const {config, kind, removedBookIds, currentBookCount} = input;
  if (!config) {
    return 'skip';
  }

  const descriptor = getHeroStyleDescriptor(config.style);
  if (descriptor.kind !== 'covers') {
    return 'skip';
  }

  if (config.source !== 'rendered' || !config.renditions) {
    return currentBookCount >= descriptor.minCovers ? 'render' : 'skip';
  }

  if (kind === 'removed') {
    const featuredIds = new Set(config.featured.map(item => item.bookId));
    return (removedBookIds ?? []).some(id => featuredIds.has(id))
      ? 'render'
      : 'skip';
  }

  if (kind === 'curate') {
    return 'render';
  }

  const baseline = config.renderedBookCount ?? 0;
  const meetsGrowthRatio =
    currentBookCount >= baseline * HERO_GROWTH_RATIO_THRESHOLD;
  const meetsMinDelta =
    currentBookCount - baseline >= HERO_GROWTH_MIN_ADDED_BOOKS;
  return meetsGrowthRatio && meetsMinDelta ? 'render' : 'skip';
}

export type BackgroundHeroRefreshExecutor = (
  libraryId: string,
  kinds: ReadonlySet<HeroRefreshTask['kind']>,
  removedBookIds: readonly string[],
) => Promise<HeroRefreshDecision>;

let registeredRefreshExecutor: BackgroundHeroRefreshExecutor | null = null;

export function registerBackgroundHeroRefreshExecutor(
  executor: BackgroundHeroRefreshExecutor,
): void {
  registeredRefreshExecutor = executor;
}

interface PendingLibraryRefresh {
  timer: ReturnType<typeof setTimeout>;
  kinds: Set<HeroRefreshTask['kind']>;
  removedBookIds: Set<string>;
}

const pendingRefreshes = new Map<string, PendingLibraryRefresh>();

export function clearPendingHeroRefreshesForTests(): void {
  for (const entry of pendingRefreshes.values()) {
    clearTimeout(entry.timer);
  }
  pendingRefreshes.clear();
}

/**
 * Schedules a debounced, non-blocking background hero refresh after book writes,
 * batch imports, duplicate merges, or cover resets.
 */
export function scheduleHeroRefresh(
  task: HeroRefreshTask,
  options?: {forceInTests?: boolean; debounceMs?: number},
): void {
  if (process.env.VITEST && !options?.forceInTests) {
    return;
  }
  if (task.libraryId.startsWith('virtual_')) {
    return;
  }

  const existing = pendingRefreshes.get(task.libraryId);
  if (existing) {
    clearTimeout(existing.timer);
  }

  const kinds = existing?.kinds ?? new Set<HeroRefreshTask['kind']>();
  const removedBookIds = existing?.removedBookIds ?? new Set<string>();
  kinds.add(task.kind);
  if (task.kind === 'removed') {
    for (const id of task.bookIds) {
      removedBookIds.add(id);
    }
  }

  const delayMs = options?.debounceMs ?? HERO_REFRESH_DEBOUNCE_MS;
  const timer = setTimeout(() => {
    pendingRefreshes.delete(task.libraryId);
    if (!registeredRefreshExecutor) {
      return;
    }
    void registeredRefreshExecutor(
      task.libraryId,
      kinds,
      Array.from(removedBookIds),
    ).catch(err => {
      serverLogger.warn(
        {err: formatFirestoreAdminError(err), libraryId: task.libraryId},
        '[HeroArt] Background hero refresh skipped:',
      );
    });
  }, delayMs);
  timer.unref?.();

  pendingRefreshes.set(task.libraryId, {timer, kinds, removedBookIds});
}
