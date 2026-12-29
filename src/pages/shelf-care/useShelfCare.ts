import {useCallback, useEffect, useRef, useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {toast} from 'sonner';
import {useLibraryData} from '../../hooks/useLibraryData';
import {
  streamBatchDuplicateResolution,
  streamLibraryDuplicates,
} from '../../lib/deduplicationSseClient';
import {
  commitAuthorMergeDelta,
  commitBookDeleteDelta,
  commitBookUpsertDelta,
  commitPlaceholderCoversClearedDelta,
  removeBookFromReadingCaches,
} from '../../lib/reading-status-cache';
import {trpc, trpcVanilla} from '../../lib/trpc';
import type {
  BookMergeFieldOverrides,
  DedupeBatchResolveProgressEvent,
  DedupeCluster,
  DedupeScanProgressEvent,
  ResolveDuplicateItem,
  StoredDeduplicationReportDoc,
} from '../../schemas/deduplication';
import {useAuth} from '../../stores/authStore';
import {
  makeEntityBookKey,
  useEntityCacheStore,
} from '../../stores/entityCacheStore';

export function useShelfCare(libraryId: string | undefined) {
  const {user} = useAuth();
  const navigate = useNavigate();
  const utils = trpc.useUtils();
  const utilsRef = useRef(utils);
  utilsRef.current = utils;

  const {
    books,
    isBooksLoading: rawBooksLoading,
    isPaginating: booksPaginating,
  } = useLibraryData(libraryId, user?.uid, navigate);
  const booksLoading = Boolean(rawBooksLoading || booksPaginating);

  const batchDeleteMutation = trpc.books.batchDelete.useMutation({
    onSuccess: () => {
      if (libraryId) {
        void utilsRef.current.libraries.get?.invalidate({libraryId});
        void utilsRef.current.libraries.list?.invalidate();
      }
    },
  });

  const cachedInitialReport = libraryId
    ? utils.duplicateClusters?.getReport?.getData?.({libraryId})
    : undefined;

  const [clusters, setClusters] = useState<DedupeCluster[]>(
    () => cachedInitialReport?.clusters ?? [],
  );
  const [isCheckingDuplicates, setIsCheckingDuplicates] = useState<boolean>(
    () => Boolean(libraryId && !cachedInitialReport),
  );
  const [scanProgress, setScanProgress] =
    useState<DedupeScanProgressEvent | null>(null);
  const [pendingAiCount, setPendingAiCount] = useState<number>(0);
  const [batchResolveProgress, setBatchResolveProgress] =
    useState<DedupeBatchResolveProgressEvent | null>(null);
  const [resolvingClusterIds, setResolvingClusterIds] = useState<Set<string>>(
    new Set(),
  );
  const [processingIds, setProcessingIds] = useState<Set<string>>(new Set());
  const [isAuditingCovers, setIsAuditingCovers] = useState(false);

  const auditedLibrariesRef = useRef<Set<string>>(new Set());
  const activeScanAbortRef = useRef<AbortController | null>(null);

  const commitReportSnapshot = useCallback(
    (targetLibId: string, report: StoredDeduplicationReportDoc) => {
      setClusters(report.clusters);
      setPendingAiCount(0);
      setScanProgress(null);
      setIsCheckingDuplicates(false);
      utilsRef.current.duplicateClusters?.getReport?.setData?.(
        {libraryId: targetLibId},
        report,
      );
    },
    [],
  );

  const runDeduplicationScan = useCallback(
    (targetLibId: string, forceRefresh = false) => {
      activeScanAbortRef.current?.abort();
      const abortController = new AbortController();
      activeScanAbortRef.current = abortController;

      setIsCheckingDuplicates(true);
      if (forceRefresh) {
        setScanProgress({
          stage: 'loading_catalog',
          percent: 10,
          message: 'Refreshing shelf duplicate analysis...',
        });
      }

      void streamLibraryDuplicates({
        libraryId: targetLibId,
        forceRefresh,
        signal: abortController.signal,
        callbacks: {
          onStage: stageEvent => {
            if (abortController.signal.aborted) {
              return;
            }
            setScanProgress(stageEvent);
          },
          onDeterministicReady: readyEvent => {
            if (abortController.signal.aborted) {
              return;
            }
            setClusters(readyEvent.clusters);
            setPendingAiCount(readyEvent.pendingAiCount);
            if (readyEvent.pendingAiCount > 0) {
              setScanProgress({
                stage: 'verifying_ai',
                percent: readyEvent.percent,
                message: `AI verifying ${readyEvent.pendingAiCount} borderline ${
                  readyEvent.pendingAiCount === 1 ? 'match' : 'matches'
                }...`,
                scannedBooks: readyEvent.scannedBooks,
                uniqueAuthors: readyEvent.uniqueAuthors,
                verifiedCount: 0,
                totalAiCandidates: readyEvent.pendingAiCount,
              });
            }
          },
          onAiProgress: aiEvent => {
            if (abortController.signal.aborted) {
              return;
            }
            if (aiEvent.newlyConfirmedClusters.length > 0) {
              setClusters(prev => {
                const existingIds = new Set(prev.map(c => c.id));
                const fresh = aiEvent.newlyConfirmedClusters.filter(
                  c => !existingIds.has(c.id),
                );
                return [...prev, ...fresh];
              });
            }
            setPendingAiCount(
              Math.max(0, aiEvent.totalAiCandidates - aiEvent.verifiedCount),
            );
            setScanProgress({
              stage: 'verifying_ai',
              percent: aiEvent.percent,
              message: aiEvent.message,
              verifiedCount: aiEvent.verifiedCount,
              totalAiCandidates: aiEvent.totalAiCandidates,
            });
          },
          onComplete: completeEvent => {
            if (abortController.signal.aborted) {
              return;
            }
            commitReportSnapshot(targetLibId, completeEvent.report);
          },
          onError: err => {
            if (abortController.signal.aborted) {
              return;
            }
            console.warn('Server duplicate scan failed:', err);
            setScanProgress(null);
            setPendingAiCount(0);
            setIsCheckingDuplicates(false);
          },
        },
      });
    },
    [commitReportSnapshot],
  );

  useEffect(() => {
    if (!libraryId) {
      setClusters([]);
      setIsCheckingDuplicates(false);
      setScanProgress(null);
      setPendingAiCount(0);
      return;
    }

    const warm = utilsRef.current.duplicateClusters?.getReport?.getData?.({
      libraryId,
    });
    if (warm) {
      setClusters(warm.clusters);
    }

    runDeduplicationScan(libraryId, false);

    return () => {
      activeScanAbortRef.current?.abort();
      activeScanAbortRef.current = null;
    };
  }, [libraryId, runDeduplicationScan]);

  useEffect(() => {
    if (!libraryId || booksLoading || !books || books.length === 0) {
      return;
    }
    if (auditedLibrariesRef.current.has(libraryId)) {
      return;
    }

    const hasAuditableCovers = books.some(book => {
      const urls = [book.coverUrl, book.coverUrlRaw];
      return urls.some(
        u =>
          typeof u === 'string' &&
          (u.includes('books.google.com') ||
            u.includes('books.googleusercontent.com') ||
            u.includes('images.randomhouse.com') ||
            u.includes('covers.openlibrary.org')),
      );
    });

    auditedLibrariesRef.current.add(libraryId);
    if (!hasAuditableCovers) {
      return;
    }

    let cancelled = false;
    setIsAuditingCovers(true);

    void trpcVanilla.enrichmentJobs.auditCovers
      .mutate({libraryId})
      .then(result => {
        if (cancelled || !result || result.clearedCount <= 0) {
          return;
        }
        commitPlaceholderCoversClearedDelta(utilsRef.current, {
          libraryId,
          clearedBookIds: result.clearedBookIds,
        });
        toast.info(
          result.clearedCount === 1
            ? 'Cleared 1 placeholder cover so a real cover can be found.'
            : `Cleared ${result.clearedCount} placeholder covers so real covers can be found.`,
        );
      })
      .catch(err => {
        console.warn('Placeholder cover audit failed:', err);
      })
      .finally(() => {
        if (!cancelled) {
          setIsAuditingCovers(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [libraryId, booksLoading, books]);

  const applyAuthorResolutionToClientCaches = useCallback(
    (
      targetLibId: string,
      params: {
        canonicalAuthor: string;
        updatedBookIds: string[];
        propagatedAuthorBio?: string;
      },
    ) => {
      commitAuthorMergeDelta(utilsRef.current, {
        libraryId: targetLibId,
        canonicalAuthor: params.canonicalAuthor,
        updatedBookIds: params.updatedBookIds,
        propagatedAuthorBio: params.propagatedAuthorBio,
      });
    },
    [],
  );

  const applyBookResolutionToClientCaches = useCallback(
    (
      targetLibId: string,
      params: {
        survivorBookId: string;
        deletedBookIds: string[];
        coalescedCoreFields: Record<string, unknown>;
        coalescedHeavyFields: Record<string, unknown>;
      },
    ) => {
      for (const dupId of params.deletedBookIds) {
        commitBookDeleteDelta(utilsRef.current, {
          libraryId: targetLibId,
          bookId: dupId,
          bookCountDelta: -1,
        });
      }
      const existingSurvivor =
        useEntityCacheStore.getState().booksByKey[
          makeEntityBookKey(targetLibId, params.survivorBookId)
        ] ?? books?.find(b => b.id === params.survivorBookId);
      const nextTitle =
        typeof params.coalescedCoreFields.title === 'string' &&
        params.coalescedCoreFields.title.trim().length > 0
          ? params.coalescedCoreFields.title
          : (existingSurvivor?.title ?? 'Untitled Book');
      const nextAuthor =
        typeof params.coalescedCoreFields.author === 'string' &&
        params.coalescedCoreFields.author.trim().length > 0
          ? params.coalescedCoreFields.author
          : (existingSurvivor?.author ?? 'Unknown Author');

      commitBookUpsertDelta(utilsRef.current, {
        libraryId: targetLibId,
        book: {
          ...(existingSurvivor || {}),
          ...params.coalescedCoreFields,
          ...params.coalescedHeavyFields,
          id: params.survivorBookId,
          title: nextTitle,
          author: nextAuthor,
        },
        bookCountDelta: 0,
      });
    },
    [books],
  );

  const handleRescan = useCallback(() => {
    if (!libraryId) {
      return;
    }
    runDeduplicationScan(libraryId, true);
  }, [libraryId, runDeduplicationScan]);

  const handleResolveAuthor = async (params: {
    clusterId: string;
    canonicalAuthor: string;
    variantAuthors: string[];
    bookIds: string[];
  }) => {
    if (!libraryId) {
      return;
    }
    setResolvingClusterIds(prev => new Set(prev).add(params.clusterId));
    try {
      const res = await trpcVanilla.duplicateClusters.resolve.mutate({
        libraryId,
        items: [
          {
            kind: 'author',
            clusterId: params.clusterId,
            canonicalAuthor: params.canonicalAuthor,
            variantAuthors: params.variantAuthors,
            bookIds: params.bookIds,
          },
        ],
      });

      if (res.failedClusters.length > 0) {
        throw new Error(res.failedClusters[0].error);
      }

      const authorRes = res.authorResolutions[0];
      if (authorRes) {
        applyAuthorResolutionToClientCaches(libraryId, {
          canonicalAuthor: authorRes.canonicalAuthor,
          updatedBookIds: authorRes.updatedBookIds,
          propagatedAuthorBio: authorRes.propagatedAuthorBio,
        });
        const bioNote =
          authorRes.propagatedAuthorBioCount > 0
            ? ` and shared author bio to ${authorRes.propagatedAuthorBioCount} ${
                authorRes.propagatedAuthorBioCount === 1 ? 'book' : 'books'
              }`
            : '';
        toast.success(
          `Standardized to "${authorRes.canonicalAuthor}" across ${authorRes.updatedBookIds.length} ${
            authorRes.updatedBookIds.length === 1 ? 'book' : 'books'
          }${bioNote}`,
        );
      }

      commitReportSnapshot(libraryId, res.report);
      void utilsRef.current.libraries.get?.invalidate({libraryId});
    } catch (error) {
      toast.error('Failed to standardize author name');
      console.error('Failed to standardize author name:', error);
      throw error;
    } finally {
      setResolvingClusterIds(prev => {
        const next = new Set(prev);
        next.delete(params.clusterId);
        return next;
      });
    }
  };

  const handleResolveBook = async (params: {
    clusterId: string;
    survivorBookId: string;
    duplicateBookIds: string[];
    mergedFields?: BookMergeFieldOverrides;
  }) => {
    if (!libraryId) {
      return;
    }
    setResolvingClusterIds(prev => new Set(prev).add(params.clusterId));
    try {
      const res = await trpcVanilla.duplicateClusters.resolve.mutate({
        libraryId,
        items: [
          {
            kind: 'book',
            clusterId: params.clusterId,
            survivorBookId: params.survivorBookId,
            duplicateBookIds: params.duplicateBookIds,
            ...(params.mergedFields ? {mergedFields: params.mergedFields} : {}),
          },
        ],
      });

      if (res.failedClusters.length > 0) {
        throw new Error(res.failedClusters[0].error);
      }

      const bookRes = res.bookResolutions[0];
      if (bookRes) {
        applyBookResolutionToClientCaches(libraryId, {
          survivorBookId: bookRes.survivorBookId,
          deletedBookIds: bookRes.deletedBookIds,
          coalescedCoreFields: bookRes.coalescedCoreFields,
          coalescedHeavyFields: bookRes.coalescedHeavyFields,
        });
      }

      commitReportSnapshot(libraryId, res.report);
      void utilsRef.current.libraries.get?.invalidate({libraryId});
      void utilsRef.current.libraries.list?.invalidate();
      void utilsRef.current.readingStates?.list?.invalidate?.();
      void utilsRef.current.books?.list?.invalidate?.({
        libraryId: '-',
        filter: {status: 'unread'},
      });
      toast.success('Combined duplicate copies into one book');
    } catch (error) {
      toast.error('Failed to merge duplicate books');
      console.error('Failed to merge duplicate books:', error);
      throw error;
    } finally {
      setResolvingClusterIds(prev => {
        const next = new Set(prev);
        next.delete(params.clusterId);
        return next;
      });
    }
  };

  const handleBatchResolveHighConfidence = async (
    targetClusters: readonly DedupeCluster[],
  ) => {
    if (!libraryId || targetClusters.length === 0) {
      return;
    }

    const items: ResolveDuplicateItem[] = targetClusters.map(cluster => {
      if (cluster.kind === 'author') {
        return {
          kind: 'author' as const,
          clusterId: cluster.id,
          canonicalAuthor: cluster.recommendedCanonical,
          variantAuthors: cluster.candidates
            .filter(c => !c.isSynthesized)
            .map(c => c.rawName),
          bookIds: cluster.candidates.flatMap(c => c.bookIds),
        };
      }
      return {
        kind: 'book' as const,
        clusterId: cluster.id,
        survivorBookId: cluster.recommendedWinnerId,
        duplicateBookIds: cluster.candidates
          .map(c => c.id)
          .filter(id => id !== cluster.recommendedWinnerId),
      };
    });

    setBatchResolveProgress({
      completedCount: 0,
      totalCount: items.length,
      percent: 5,
      updatedBooksSoFar: 0,
      propagatedBiosSoFar: 0,
      currentLabel: 'Starting high-confidence batch merge...',
    });

    try {
      const outcome = await streamBatchDuplicateResolution({
        libraryId,
        items,
        onProgress: progress => {
          setBatchResolveProgress(progress);
          if (progress.lastResolvedClusterId) {
            setClusters(prev =>
              prev.filter(c => c.id !== progress.lastResolvedClusterId),
            );
          }
        },
      });

      for (const aRes of outcome.authorResolutions) {
        applyAuthorResolutionToClientCaches(libraryId, aRes);
      }
      for (const bRes of outcome.bookResolutions) {
        applyBookResolutionToClientCaches(libraryId, bRes);
      }

      commitReportSnapshot(libraryId, outcome.report);
      void utilsRef.current.libraries.get?.invalidate({libraryId});
      void utilsRef.current.libraries.list?.invalidate();
      if (outcome.bookResolutions.length > 0) {
        void utilsRef.current.readingStates?.list?.invalidate?.();
        void utilsRef.current.books?.list?.invalidate?.({
          libraryId: '-',
          filter: {status: 'unread'},
        });
      }
      toast.success(
        `Resolved ${outcome.resolvedCount} duplicate ${
          outcome.resolvedCount === 1 ? 'cluster' : 'clusters'
        } (${outcome.totalBooksUpdated} books updated)`,
      );
    } catch (error) {
      toast.error('Batch duplicate resolution failed');
      console.error('Batch duplicate resolution failed:', error);
    } finally {
      setBatchResolveProgress(null);
    }
  };

  const handleDismissCluster = async (cluster: DedupeCluster) => {
    if (!libraryId) {
      return;
    }
    const previousClusters = clusters;
    setClusters(prev => prev.filter(c => c.id !== cluster.id));

    try {
      const res =
        cluster.kind === 'author'
          ? await trpcVanilla.duplicateClusters.dismiss.mutate({
              libraryId,
              kind: 'author',
              authorVariants: cluster.candidates
                .filter(c => !c.isSynthesized)
                .map(c => c.rawName),
            })
          : await trpcVanilla.duplicateClusters.dismiss.mutate({
              libraryId,
              kind: 'book',
              bookIds: cluster.candidates.map(c => c.id),
            });

      commitReportSnapshot(libraryId, res.report);

      toast.success(
        cluster.kind === 'author'
          ? 'Author spellings marked as separate'
          : 'Editions marked to keep separate',
        {
          action: {
            label: 'Undo',
            onClick: () => {
              void trpcVanilla.duplicateClusters.undismiss
                .mutate({
                  libraryId,
                  allowedId: res.allowedId,
                })
                .then(undoRes => {
                  commitReportSnapshot(libraryId, undoRes.report);
                  toast.info('Restored duplicate suggestion');
                })
                .catch(undoErr => {
                  console.error('Failed to undo dismissal:', undoErr);
                  toast.error('Failed to undo dismissal');
                });
            },
          },
        },
      );
    } catch (error) {
      setClusters(previousClusters);
      toast.error('Failed to dismiss suggestion');
      console.error('Failed to dismiss duplicate suggestion:', error);
    }
  };

  const handleDelete = async (id: string) => {
    if (!libraryId) {
      return;
    }
    setProcessingIds(prev => new Set(prev).add(id));
    const rollback = removeBookFromReadingCaches(utilsRef.current, {
      libraryId,
      bookId: id,
    });
    try {
      await batchDeleteMutation.mutateAsync({libraryId, bookIds: [id]});
      commitBookDeleteDelta(utilsRef.current, {
        libraryId,
        bookId: id,
        bookCountDelta: -1,
        alreadyRemovedOptimistically: true,
      });
      // Update visible clusters immediately and trigger a quick background refresh
      setClusters(prev =>
        prev
          .map(cluster => {
            if (cluster.kind === 'book') {
              const remaining = cluster.candidates.filter(c => c.id !== id);
              if (remaining.length < 2) {
                return null;
              }
              return {
                ...cluster,
                recommendedWinnerId: remaining.some(
                  c => c.id === cluster.recommendedWinnerId,
                )
                  ? cluster.recommendedWinnerId
                  : remaining[0].id,
                candidates: remaining,
              };
            }
            return cluster;
          })
          .filter((c): c is DedupeCluster => c !== null),
      );
      runDeduplicationScan(libraryId, false);
      toast.success('Book deleted');
    } catch (error) {
      rollback();
      toast.error('Failed to delete book');
      console.error('Failed to delete book:', error);
    } finally {
      setProcessingIds(prev => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  };

  return {
    loading: booksLoading,
    isCheckingDuplicates,
    isAuditingCovers,
    books,
    clusters,
    scanProgress,
    pendingAiCount,
    batchResolveProgress,
    resolvingClusterIds,
    processingIds,
    handleRescan,
    handleResolveAuthor,
    handleResolveBook,
    handleBatchResolveHighConfidence,
    handleDismissCluster,
    handleDelete,
  };
}
