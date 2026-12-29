import {trpcVanilla} from '../lib/trpc';
import {queryClient} from '../lib/queryClient';
import {
  makeEntityBookKey,
  useEntityCacheStore,
} from '../stores/entityCacheStore';
import {auditLocalCacheHealth} from './cacheDriftAuditor';
import {purgeServiceWorkerAndRebuildCaches} from './hardResetClient';

export const BOOKISH_CONSOLE_HELP_SNIPPET = [
  'await __bookish.auditCache()              // Compare EntityStore, QueryCache & IDB shards',
  '__bookish.entity(libraryId, bookId)       // Inspect normalized entity & query projections',
  'await __bookish.governor()                // Fetch server pool quotas, 429s & Gemini tokens',
  'await __bookish.hardReset()               // Unregister SW, purge caches & reload',
].join('\n');

/**
 * Installs `window.__bookish` while Debug Mode is enabled so engineers can inspect
 * normalized entities, audit 3-tier cache drift, or fetch server governor stats
 * directly inside Chrome DevTools Console (`console.table`).
 */
export function installBookishWindowToolkit(): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }

  const toolkit = {
    async auditCache() {
      const report = await auditLocalCacheHealth();
      if (report.issues.length > 0) {
        console.table(report.issues);
      }
      return report;
    },

    entity(libraryId: string, bookId: string) {
      const entityState = useEntityCacheStore.getState();
      const entityKey = makeEntityBookKey(libraryId, bookId);
      const entityBook = entityState.booksByKey[entityKey] ?? null;
      const readingStates = Object.values(
        entityState.readingStatesByBookKey,
      ).filter(
        entry => entry.libraryId === libraryId && entry.bookId === bookId,
      );
      const listQuery = queryClient.getQueryData<{
        books?: Array<{id: string; readingStatus?: string; title?: string}>;
      }>([['books', 'list'], {input: {libraryId}, type: 'query'}]);
      const listProjection =
        listQuery?.books?.find(b => b.id === bookId) ?? null;

      return {
        entityKey,
        entityBook,
        readingStates,
        mutationVersion:
          entityState.mutationVersionByEntityKey[entityKey] ?? null,
        listProjection,
      };
    },

    async governor() {
      const snapshot = await trpcVanilla.diagnostics.getTelemetry.query();
      if (snapshot.providers.length > 0) {
        console.table(
          snapshot.providers.map(p => ({
            provider: p.providerId,
            status: p.status,
            active: p.activeCount,
            interactiveQueue: p.interactiveQueueDepth,
            batchQueue: p.batchQueueDepth,
            cooldownMs: p.cooldownRemainingMs,
          })),
        );
      }
      return snapshot;
    },

    async hardReset() {
      await purgeServiceWorkerAndRebuildCaches({reload: true});
    },

    help() {
      console.info(
        `[book(ish) Console Toolkit]\n${BOOKISH_CONSOLE_HELP_SNIPPET}`,
      );
    },
  };

  window.__bookish = toolkit;

  return () => {
    if (window.__bookish === toolkit) {
      delete window.__bookish;
    }
  };
}
