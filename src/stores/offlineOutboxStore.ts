import {create} from 'zustand';
import {devtools} from 'zustand/middleware';
import type {
  OfflineOutboxEntry,
  ReviewConflictNotice,
} from '../lib/offline-outbox';

export interface OfflineOutboxStoreState {
  activeUid: string | null;
  entries: OfflineOutboxEntry[];
  pendingCount: number;
  failedItems: OfflineOutboxEntry[];
  isSyncing: boolean;
  reviewConflicts: ReviewConflictNotice[];
  hasPendingShareTarget: boolean;
  lastSyncedAtMs: number | null;

  setSnapshot: (uid: string | null, entries: OfflineOutboxEntry[]) => void;
  setIsSyncing: (isSyncing: boolean) => void;
  addReviewConflict: (notice: ReviewConflictNotice) => void;
  dismissReviewConflict: (noticeId: string) => void;
  clearReviewConflicts: (uid?: string) => void;
  setHasPendingShareTarget: (hasPending: boolean) => void;
  markSynced: (timestampMs?: number) => void;
  reset: () => void;
}

const INITIAL_STATE = {
  activeUid: null as string | null,
  entries: [] as OfflineOutboxEntry[],
  pendingCount: 0,
  failedItems: [] as OfflineOutboxEntry[],
  isSyncing: false,
  reviewConflicts: [] as ReviewConflictNotice[],
  hasPendingShareTarget: false,
  lastSyncedAtMs: null as number | null,
};

export const useOfflineOutboxStore = create<OfflineOutboxStoreState>()(
  devtools(set => ({
    ...INITIAL_STATE,

    setSnapshot: (uid, entries) => {
      const pendingCount = entries.filter(
        entry => entry.status === 'pending' || entry.status === 'syncing',
      ).length;
      const failedItems = entries.filter(entry => entry.status === 'failed');
      set({
        activeUid: uid,
        entries,
        pendingCount,
        failedItems,
      });
    },

    setIsSyncing: isSyncing => {
      set({isSyncing});
    },

    addReviewConflict: notice => {
      set(state => {
        const deduped = state.reviewConflicts.filter(
          existing =>
            !(
              existing.uid === notice.uid &&
              existing.libraryId === notice.libraryId &&
              existing.bookId === notice.bookId
            ),
        );
        return {
          reviewConflicts: [notice, ...deduped],
        };
      });
    },

    dismissReviewConflict: noticeId => {
      set(state => ({
        reviewConflicts: state.reviewConflicts.filter(n => n.id !== noticeId),
      }));
    },

    clearReviewConflicts: uid => {
      set(state => ({
        reviewConflicts: uid
          ? state.reviewConflicts.filter(n => n.uid !== uid)
          : [],
      }));
    },

    setHasPendingShareTarget: hasPending => {
      set({hasPendingShareTarget: hasPending});
    },

    markSynced: timestampMs => {
      set({lastSyncedAtMs: timestampMs ?? Date.now()});
    },

    reset: () => {
      set({...INITIAL_STATE});
    },
  })),
);
