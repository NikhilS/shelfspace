import {useState, useEffect, useRef, useMemo, useCallback} from 'react';
import {
  CrossClusterBridge,
  optimalKMeans,
  getOptimalClusterBounds,
  isLegacyIslandLayout,
} from '../lib/clustering';
import {trpc, trpcVanilla} from '../lib/trpc';
import {
  buildEnrichmentLibraryQueue,
  useCollectionScope,
} from './useCollectionScope';
import {useAppPermissions} from './useAppPermissions';
import {
  type EnrichmentTerminalStatus,
  useBulkEnrichment,
} from './useBulkEnrichment';
import {Book, BookDetails, BookDetailsMetadata} from '../types';
import {
  assembleScatterPoints,
  buildFallbackClusterTheme,
  runConstellationWorkerFullTopology,
  runConstellationWorkerGeometryOnly,
  selectRepresentativeClusterSample,
} from './constellationDataHelpers';

export interface BookDoc extends Omit<
  BookDetails,
  'isbn' | 'coverUrl' | 'publishedDate'
> {
  id: string;
  libraryId?: string;
  libraryName?: string;
  canEnrichBook?: boolean;
  isbn?: string;
  coverUrl?: string;
  publishedDate?: string;
  embedding?: number[];
  clusterCoordinates?: {
    x: number;
    y: number;
    clusterId?: number;
    clusterName?: string;
    clusterThesis?: string;
  };
  bookDetailsMetadata?: BookDetailsMetadata;
}

export interface ConstellationNeighbor {
  bookId: string;
  title: string;
  author: string;
  clusterId: number;
  similarity: number;
  coverUrl?: string;
}

export interface ScatterPoint {
  id: string;
  x: number;
  y: number;
  book: BookDoc;
  clusterId: number;
  secondaryClusterId?: number;
  secondaryWeight?: number;
  neighbors: ConstellationNeighbor[];
}

export function useConstellationData(libraryId: string | undefined) {
  const {
    isReadingMode,
    books: libraryBooks,
    isBooksLoading,
    canEdit,
    includeWantToRead,
    setIncludeWantToRead,
    readAndReadingCount,
    wantToReadCount,
    refetchShelf,
  } = useCollectionScope(libraryId);
  const {hasAiPlan} = useAppPermissions();
  const canRunAiEnrichment = Boolean((canEdit || isReadingMode) && hasAiPlan);

  const [hydratedBooks, setHydratedBooks] = useState<BookDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [progress, setProgress] = useState<string>('Loading books...');
  const [plotData, setPlotData] = useState<ScatterPoint[]>([]);
  const [clusterNames, setClusterNames] = useState<Record<number, string>>({});
  const [clusterTheses, setClusterTheses] = useState<Record<number, string>>(
    {},
  );
  const [crossClusterBridges, setCrossClusterBridges] = useState<
    CrossClusterBridge[]
  >([]);
  const [reclusterTrigger, setReclusterTrigger] = useState(0);
  const [drainQueue, setDrainQueue] = useState<string[]>([]);
  const activeWorkerRef = useRef<Worker | null>(null);

  const generateClusterThemesMutation =
    trpc.gemini.generateClusterThemes.useMutation();
  const generateClusterThemesRef = useRef(generateClusterThemesMutation);
  generateClusterThemesRef.current = generateClusterThemesMutation;

  // Missing-embedding predicate evaluates hydrated `/bookDetails` embeddings when loaded,
  // falling back to lightweight `bookDetailsMetadata.hasEmbedding` before hydration finishes.
  const filterMissingEmbeddingPredicate = useCallback(
    (b: Book) =>
      !b.embedding?.length && b.bookDetailsMetadata?.hasEmbedding !== true,
    [],
  );

  const booksForEnrichmentQueue: Book[] = useMemo(() => {
    if (hydratedBooks.length > 0) {
      return hydratedBooks.map((doc): Book => ({
        ...doc,
        format: doc.format ?? 'physical',
        addedAt: '',
      }));
    }
    return libraryBooks;
  }, [hydratedBooks, libraryBooks]);

  const embeddingQueueSummary = useMemo(
    () =>
      buildEnrichmentLibraryQueue({
        books: booksForEnrichmentQueue,
        isReadingMode,
        libraryId,
        canEdit,
        canonicalType: 'embedding',
        filterPredicate: filterMissingEmbeddingPredicate,
      }),
    [
      booksForEnrichmentQueue,
      isReadingMode,
      libraryId,
      canEdit,
      filterMissingEmbeddingPredicate,
    ],
  );

  const isDrainingQueue = drainQueue.length > 0;
  const targetEnrichmentLibId = libraryId
    ? libraryId
    : drainQueue[0] || embeddingQueueSummary.librariesQueue[0]?.libraryId;

  const enrichmentScopedBooks = useMemo(() => {
    if (libraryId) {
      return booksForEnrichmentQueue;
    }
    if (!targetEnrichmentLibId) {
      return [];
    }
    return booksForEnrichmentQueue.filter(
      b => b.libraryId === targetEnrichmentLibId && b.canEnrichBook === true,
    );
  }, [libraryId, booksForEnrichmentQueue, targetEnrichmentLibId]);

  const effectiveCanEditEnrichment = isReadingMode
    ? embeddingQueueSummary.hasEnrichableBooks
    : canEdit;

  const handleEmbeddingComplete = useCallback(
    (status?: EnrichmentTerminalStatus) => {
      if (isReadingMode) {
        void refetchShelf();
      }
      if (status === 'completed') {
        setDrainQueue(prev => {
          const remaining = prev.length > 1 ? prev.slice(1) : [];
          if (remaining.length === 0) {
            // Re-hydrate `getBookDetailsChunk`, re-run UMAP + AI themes, and persist clusterCoordinates
            setReclusterTrigger(t => t + 1);
          }
          return remaining;
        });
      } else {
        setDrainQueue([]);
      }
    },
    [isReadingMode, refetchShelf],
  );

  const handleEmbeddingCancel = useCallback(() => {
    setDrainQueue([]);
  }, []);

  const {
    isBackfilling: isEmbeddingBackfilling,
    progress: embeddingProgress,
    inFlightCount: embeddingInFlightCount,
    activeWave: embeddingActiveWave,
    triggerBackfill: triggerEmbeddingBackfill,
    cancelEnrichment: cancelEmbeddingEnrichment,
  } = useBulkEnrichment({
    books: enrichmentScopedBooks,
    isBooksLoading: isBooksLoading || loading,
    libraryId: targetEnrichmentLibId,
    providerKey: 'embedding',
    metadataField: 'embedding',
    filterPredicate: filterMissingEmbeddingPredicate,
    autoTrigger: isDrainingQueue,
    autoReattach: true,
    canEdit: Boolean(effectiveCanEditEnrichment && hasAiPlan),
    successToastMessage: 'Semantic embeddings updated for your constellation!',
    errorToastMessage: 'Could not generate semantic embeddings for some books.',
    onComplete: handleEmbeddingComplete,
    onCancel: handleEmbeddingCancel,
  });

  const handleStartEmbeddingEnrichment = useCallback(() => {
    if (!effectiveCanEditEnrichment || !hasAiPlan) {
      return;
    }
    if (!isReadingMode) {
      void triggerEmbeddingBackfill();
      return;
    }
    const libIds = embeddingQueueSummary.librariesQueue.map(
      entry => entry.libraryId,
    );
    if (libIds.length === 0) {
      return;
    }
    if (libIds.length === 1 && libIds[0] === targetEnrichmentLibId) {
      void triggerEmbeddingBackfill();
      return;
    }
    setDrainQueue(libIds);
  }, [
    effectiveCanEditEnrichment,
    hasAiPlan,
    isReadingMode,
    embeddingQueueSummary.librariesQueue,
    targetEnrichmentLibId,
    triggerEmbeddingBackfill,
  ]);

  useEffect(() => {
    let isMounted = true;

    async function processMap() {
      if (!libraryId && !isReadingMode) {
        return;
      }

      if (isBooksLoading) {
        setLoading(true);
        setProgress('Loading books...');
        return;
      }

      if (!libraryBooks || libraryBooks.length < 3) {
        setHydratedBooks([]);
        setPlotData([]);
        setProgress(
          'Constellations connect books with kindred themes. Track or add at least 3 books to chart your literary sky.',
        );
        setLoading(false);
        return;
      }

      try {
        setLoading(true);
        setProgress('Fetching book details...');

        const detailsMap = new Map<string, Record<string, unknown>>();
        const chunkSize = 250;
        const chunks: Array<{targetLibId: string; items: typeof libraryBooks}> =
          [];

        const booksByLib = new Map<string, typeof libraryBooks>();
        for (const book of libraryBooks) {
          const targetLibId = book.libraryId || libraryId;
          if (!targetLibId) {
            continue;
          }
          const list = booksByLib.get(targetLibId) || [];
          list.push(book);
          booksByLib.set(targetLibId, list);
        }

        for (const [targetLibId, items] of booksByLib.entries()) {
          for (let i = 0; i < items.length; i += chunkSize) {
            chunks.push({
              targetLibId,
              items: items.slice(i, i + chunkSize),
            });
          }
        }

        let completedCount = 0;

        await Promise.all(
          chunks.map(async ({targetLibId, items: chunk}) => {
            const res = await trpcVanilla.book.getBookDetailsChunk.mutate({
              libraryId: targetLibId,
              bookIds: chunk.map(b => b.id),
            });

            if (res?.details) {
              for (const [id, data] of Object.entries(res.details)) {
                detailsMap.set(`${targetLibId}:${id}`, data);
              }
            }

            completedCount += chunk.length;
            if (isMounted) {
              setProgress(
                `Fetching book details (${Math.min(completedCount, libraryBooks.length)}/${libraryBooks.length})...`,
              );
            }
          }),
        );

        const allBooks: BookDoc[] = [];
        libraryBooks.forEach(b => {
          const targetLibId = b.libraryId || libraryId || '';
          const detail = detailsMap.get(`${targetLibId}:${b.id}`) || {};
          const merged = {
            ...b,
            ...detail,
            id: b.id,
            libraryId: targetLibId || b.libraryId,
          };
          allBooks.push(merged);
        });

        if (!isMounted) {
          return;
        }
        setHydratedBooks(allBooks);

        // Strictly evaluate saved coordinates over `embeddedBooks` so adding 1 un-embedded book
        // never breaks <50ms cached rendering for the already-embedded collection.
        const embeddedBooks = allBooks.filter(
          b => Array.isArray(b.embedding) && b.embedding.length > 0,
        );

        const savedCoordBooks = allBooks.filter(
          b =>
            b.clusterCoordinates &&
            typeof b.clusterCoordinates.x === 'number' &&
            typeof b.clusterCoordinates.y === 'number' &&
            typeof b.clusterCoordinates.clusterId === 'number',
        );

        const candidateSavedBooks =
          embeddedBooks.length >= 3 ? embeddedBooks : savedCoordBooks;

        if (
          candidateSavedBooks.length >= 3 &&
          !isReadingMode &&
          reclusterTrigger === 0
        ) {
          const candidatesWithCoords = candidateSavedBooks.flatMap(book => {
            const coords = book.clusterCoordinates;
            if (
              coords &&
              typeof coords.x === 'number' &&
              typeof coords.y === 'number' &&
              typeof coords.clusterId === 'number'
            ) {
              return [{book, coords}];
            }
            return [];
          });
          const everyCandidateHasSavedCoords =
            candidatesWithCoords.length === candidateSavedBooks.length;
          const {minK} = getOptimalClusterBounds(candidateSavedBooks.length);
          const savedClusterIds = new Set(
            candidatesWithCoords
              .map(({coords}) => coords.clusterId)
              .filter(
                (cid): cid is number => typeof cid === 'number' && cid >= 0,
              ),
          );
          const savedLayoutHasIslandMoats =
            everyCandidateHasSavedCoords &&
            embeddedBooks.length >= 3 &&
            isLegacyIslandLayout(
              candidatesWithCoords.map(({coords}) => ({
                x: coords.x,
                y: coords.y,
              })),
              candidatesWithCoords.map(({coords}) => coords.clusterId ?? 0),
            );
          const isSavedLayoutUpToDate =
            everyCandidateHasSavedCoords &&
            savedClusterIds.size >= minK &&
            !savedLayoutHasIslandMoats;

          if (isSavedLayoutUpToDate) {
            const cachedNames: Record<number, string> = {};
            const cachedTheses: Record<number, string> = {};
            const groupedByCid: Record<number, BookDoc[]> = {};

            const rawItems = candidatesWithCoords.map(({book, coords}) => {
              const cid = coords.clusterId ?? 0;
              if (coords.clusterName) {
                cachedNames[cid] = coords.clusterName;
              }
              if (coords.clusterThesis) {
                cachedTheses[cid] = coords.clusterThesis;
              }
              if (cid >= 0) {
                if (!groupedByCid[cid]) {
                  groupedByCid[cid] = [];
                }
                groupedByCid[cid].push(book);
              }
              return {
                rawX: coords.x,
                rawY: coords.y,
                book,
                clusterId: cid,
              };
            });

            for (const [cidStr, members] of Object.entries(groupedByCid)) {
              const cid = Number(cidStr);
              if (!cachedNames[cid] || !cachedTheses[cid]) {
                const fallback = buildFallbackClusterTheme(cid, members);
                if (!cachedNames[cid]) {
                  cachedNames[cid] = fallback.name;
                }
                if (!cachedTheses[cid]) {
                  cachedTheses[cid] = fallback.thesis;
                }
              }
            }

            if (Object.keys(cachedNames).length > 0 && isMounted) {
              const {points: cachedPlotData, bridges: cachedBridges} =
                await runConstellationWorkerGeometryOnly(
                  rawItems,
                  activeWorkerRef,
                );
              if (!isMounted) {
                return;
              }
              setClusterNames(cachedNames);
              setClusterTheses(cachedTheses);
              setCrossClusterBridges(cachedBridges);
              setPlotData(cachedPlotData);
              setLoading(false);
              return;
            }
          }
        }

        // Mount is strictly read-only: NEVER trigger `enrichment.trigger` on mount!
        // Missing embeddings are surfaced via the 2-state BulkEnrichmentBanner CTA.
        if (embeddedBooks.length < 3) {
          setPlotData([]);
          setProgress(
            'At least 3 semantically indexed books are needed to chart constellations. Use the banner above to analyze missing books.',
          );
          setLoading(false);
          return;
        }

        const nNeighbors = Math.min(
          40,
          Math.max(
            5,
            Math.min(
              embeddedBooks.length - 1,
              Math.round(Math.sqrt(embeddedBooks.length) * 1.35),
            ),
          ),
        );
        const embeddingData = embeddedBooks.map(b => b.embedding as number[]);
        const umapSeed = 42 + reclusterTrigger * 97;

        setProgress(
          'Projecting semantic space & clustering constellations in background worker...',
        );

        const workerResult = await runConstellationWorkerFullTopology({
          embeddingData,
          nNeighbors,
          umapSeed,
          activeWorkerRef,
        });

        const fittings = workerResult.reduced;
        if (!fittings || fittings.length !== embeddedBooks.length) {
          throw new Error(
            'Constellation worker did not return valid reduced coordinates.',
          );
        }
        const clusters =
          workerResult.labels && workerResult.labels.length === fittings.length
            ? workerResult.labels
            : optimalKMeans(fittings, umapSeed, embeddingData).labels;

        const rawItems = embeddedBooks.map((book, idx) => ({
          rawX: fittings[idx][0],
          rawY: fittings[idx][1],
          book,
          clusterId: clusters[idx],
        }));

        const {points: newPlotData, bridges: newBridges} =
          assembleScatterPoints(rawItems, {
            relaxedCoords: workerResult.relaxedCoords,
            neighborIndexLists: workerResult.neighborIndexLists,
            softMemberships: workerResult.softMemberships,
          });

        const groupedClusters: Record<number, BookDoc[]> = {};
        const groupedPoints: Record<number, ScatterPoint[]> = {};
        newPlotData.forEach(p => {
          if (p.clusterId !== -1) {
            if (!groupedClusters[p.clusterId]) {
              groupedClusters[p.clusterId] = [];
              groupedPoints[p.clusterId] = [];
            }
            groupedClusters[p.clusterId].push(p.book);
            groupedPoints[p.clusterId].push(p);
          }
        });
        const clusterArray = Object.keys(groupedClusters).map(cid => {
          const numericId = parseInt(cid, 10);
          const pts = groupedPoints[numericId] || [];
          return {
            id: numericId,
            totalCount: pts.length,
            books: selectRepresentativeClusterSample(pts, 18),
          };
        });

        // Explicit user action (`reclusterTrigger > 0`, e.g. Refresh Map or post-enrichment completion)
        // synthesizes AI themes and persists `clusterCoordinates`; initial mount stays 100% read-only.
        const isExplicitRecluster = reclusterTrigger > 0;
        const resolvedNames: Record<number, string> = {};
        const resolvedTheses: Record<number, string> = {};

        if (clusterArray.length > 0) {
          if (isExplicitRecluster && canRunAiEnrichment) {
            setProgress('Synthesizing constellation themes with AI...');
            try {
              const aiThemes =
                await generateClusterThemesRef.current.mutateAsync({
                  clusters: clusterArray,
                });
              for (const [idStr, info] of Object.entries(aiThemes)) {
                const cid = Number(idStr);
                if (info?.name) {
                  resolvedNames[cid] = info.name;
                }
                if (info?.thesis) {
                  resolvedTheses[cid] = info.thesis;
                }
              }
            } catch {
              // Fallback to deterministic themes below
            }
          }
          for (const c of clusterArray) {
            if (!resolvedNames[c.id] || !resolvedTheses[c.id]) {
              const members = groupedClusters[c.id] || [];
              const fallback = buildFallbackClusterTheme(c.id, members);
              if (!resolvedNames[c.id]) {
                resolvedNames[c.id] = fallback.name;
              }
              if (!resolvedTheses[c.id]) {
                resolvedTheses[c.id] = fallback.thesis;
              }
            }
          }
          if (isMounted) {
            setClusterNames(resolvedNames);
            setClusterTheses(resolvedTheses);
          }
        }

        if (isExplicitRecluster && canEdit && libraryId && !isReadingMode) {
          try {
            const validOps = newPlotData
              .filter(
                p =>
                  Boolean(p.book?.id) &&
                  Number.isFinite(p.x) &&
                  Number.isFinite(p.y),
              )
              .map(p => ({
                type: 'update' as const,
                bookId: p.book.id,
                data: {
                  bookDetailsMetadata: {
                    ...(typeof p.book.bookDetailsMetadata?.hasSynopsis ===
                    'boolean'
                      ? {hasSynopsis: p.book.bookDetailsMetadata.hasSynopsis}
                      : {}),
                    ...(typeof p.book.bookDetailsMetadata?.hasAuthorBio ===
                    'boolean'
                      ? {hasAuthorBio: p.book.bookDetailsMetadata.hasAuthorBio}
                      : {}),
                    hasEmbedding: true,
                    hasClusterCoordinates: true,
                  },
                  clusterCoordinates: {
                    x: p.x,
                    y: p.y,
                    clusterId: p.clusterId,
                    clusterName: resolvedNames[p.clusterId]
                      ? String(resolvedNames[p.clusterId]).slice(0, 200)
                      : undefined,
                    clusterThesis: resolvedTheses[p.clusterId]
                      ? String(resolvedTheses[p.clusterId]).slice(0, 600)
                      : undefined,
                  },
                },
              }));

            const persistChunkSize = 400;
            for (let i = 0; i < validOps.length; i += persistChunkSize) {
              await trpcVanilla.book.batchUpsert.mutate({
                libraryId,
                operations: validOps.slice(i, i + persistChunkSize),
              });
            }
          } catch (persistErr) {
            console.warn(
              'Could not persist constellation coordinates to server:',
              persistErr,
            );
          }
        }

        if (isMounted) {
          setCrossClusterBridges(newBridges);
          setPlotData(newPlotData);
          setLoading(false);
        }
      } catch (err: unknown) {
        console.error('Map generation error:', err);
        if (isMounted) {
          setProgress(
            err instanceof Error
              ? err.message
              : 'Error building constellation map.',
          );
          setLoading(false);
        }
      }
    }

    void processMap();

    return () => {
      isMounted = false;
      if (activeWorkerRef.current) {
        activeWorkerRef.current.terminate();
        activeWorkerRef.current = null;
      }
    };
  }, [
    libraryId,
    isReadingMode,
    isBooksLoading,
    libraryBooks,
    reclusterTrigger,
    canEdit,
    canRunAiEnrichment,
  ]);

  const handleRecluster = async () => {
    if ((!libraryId && !isReadingMode) || loading) {
      return;
    }
    setLoading(true);
    setProgress('Re-computing constellation topology...');
    setClusterNames({});
    setClusterTheses({});
    setCrossClusterBridges([]);
    setReclusterTrigger(prev => prev + 1);
  };

  return {
    loading,
    progress,
    plotData,
    clusterNames,
    clusterTheses,
    crossClusterBridges,
    handleRecluster,
    isReadingMode,
    includeWantToRead,
    setIncludeWantToRead,
    readAndReadingCount,
    wantToReadCount,
    // Action Banner / Enrichment props
    canEditEnrichment: effectiveCanEditEnrichment,
    hasAiPlan,
    missingEmbeddingsCount:
      isBooksLoading || loading ? 0 : embeddingQueueSummary.totalMissingCount,
    isEmbeddingBackfilling,
    embeddingProgress,
    embeddingInFlightCount,
    embeddingActiveWave,
    handleStartEmbeddingEnrichment,
    cancelEmbeddingEnrichment,
  };
}
