import {useState, useEffect, useRef, useMemo, useCallback} from 'react';
import {
  CONSTELLATION_LAYOUT_VERSION,
  type CrossClusterBridge,
  optimalKMeans,
  getOptimalClusterBounds,
  isCrampedLegacyLayout,
  isLegacyIslandLayout,
  normalizeAndRelaxPositions,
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
import {type Book, type BookDetails, type BookDetailsMetadata} from '../types';
import {computeConstellationBookIdsHash} from '../schemas/constellation';
import {
  assembleScatterPoints,
  buildFallbackClusterTheme,
  runConstellationWorkerFullTopology,
  runConstellationWorkerGeometryOnly,
  selectRepresentativeClusterSample,
} from '../lib/constellationDataHelpers';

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
  readingStatus?: Book['readingStatus'];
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
  const libraryBooksRef = useRef(libraryBooks);
  libraryBooksRef.current = libraryBooks;

  const topologyBooksSignature = useMemo(
    () =>
      libraryBooks
        .map(
          b =>
            `${b.libraryId || libraryId || ''}:${b.id}:${b.bookDetailsMetadata?.hasEmbedding ? 1 : 0}:${b.bookDetailsMetadata?.hasClusterCoordinates ? 1 : 0}`,
        )
        .sort()
        .join('|'),
    [libraryBooks, libraryId],
  );

  // Lightweight in-place metadata refresh (e.g. readingStatus/genre/cover changes from warm syncChanges)
  // so Star Color-By lenses and inspector cards stay live without re-fetching bookDetails or restarting UMAP.
  useEffect(() => {
    if (libraryBooks.length === 0) {
      return;
    }
    const latestById = new Map<string, Book>();
    for (const book of libraryBooks) {
      latestById.set(book.id, book);
    }
    setPlotData(prev => {
      if (prev.length === 0) {
        return prev;
      }
      let changed = false;
      const next = prev.map(pt => {
        const latest = latestById.get(pt.id);
        if (!latest) {
          return pt;
        }
        if (
          pt.book.readingStatus === latest.readingStatus &&
          pt.book.title === latest.title &&
          pt.book.author === latest.author &&
          pt.book.coverUrl === latest.coverUrl &&
          pt.book.primaryGenre === latest.primaryGenre &&
          pt.book.publishedDate === latest.publishedDate
        ) {
          return pt;
        }
        changed = true;
        return {
          ...pt,
          book: {
            ...pt.book,
            ...latest,
            id: pt.book.id,
            libraryId: pt.book.libraryId || latest.libraryId,
            embedding: pt.book.embedding,
            clusterCoordinates: pt.book.clusterCoordinates,
          },
        };
      });
      return changed ? next : prev;
    });
  }, [libraryBooks]);
  const utils = trpc.useUtils();
  const utilsRef = useRef(utils);
  utilsRef.current = utils;

  const topologyQueryInput = useMemo(
    () => (libraryId ? {libraryId} : {}),
    [libraryId],
  );
  const topologyQuery = trpc.book.getConstellationTopology.useQuery(
    topologyQueryInput,
    {
      enabled: Boolean(libraryId || isReadingMode),
      staleTime: 1000 * 60 * 10,
      retry: false,
    },
  );
  const cachedTopology = topologyQuery.data;
  const isTopologyLoading = Boolean(
    (libraryId || isReadingMode) && topologyQuery.isLoading,
  );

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
      const currentBooks = libraryBooksRef.current;
      if (!libraryId && !isReadingMode) {
        return;
      }

      if (isBooksLoading || (reclusterTrigger === 0 && isTopologyLoading)) {
        setLoading(true);
        setProgress('Loading books...');
        return;
      }

      if (!currentBooks || currentBooks.length < 3) {
        setHydratedBooks([]);
        setPlotData([]);
        setProgress(
          'Constellations connect books with kindred themes. Track or add at least 3 books to chart your literary sky.',
        );
        setLoading(false);
        return;
      }

      // Fast path: hydrate instantaneously from precomputed 1-doc constellation topology
      // cache (~20-80 KB, IDB-backed for offline viewing) with 0 `getBookDetailsChunk` RPCs.
      if (
        reclusterTrigger === 0 &&
        cachedTopology &&
        Array.isArray(cachedTopology.points) &&
        cachedTopology.points.length >= 3
      ) {
        const readingModeFilterMatches =
          !isReadingMode ||
          cachedTopology.includeWantToRead === undefined ||
          cachedTopology.includeWantToRead === includeWantToRead;

        if (readingModeFilterMatches) {
          const booksById = new Map<string, Book>();
          for (const book of currentBooks) {
            booksById.set(book.id, book);
          }

          const clusterNameById: Record<number, string> = {};
          const clusterThesisById: Record<number, string> = {};
          for (const c of cachedTopology.clusters) {
            clusterNameById[c.id] = c.name;
            clusterThesisById[c.id] = c.thesis;
          }

          const matchedEntries = cachedTopology.points.flatMap(
            (pt, originalIdx) => {
              const matchedBook = booksById.get(pt.bookId);
              if (!matchedBook) {
                return [];
              }
              return [{pt, originalIdx, book: matchedBook}];
            },
          );

          const matchedPointIds = new Set(
            matchedEntries.map(entry => entry.pt.bookId),
          );
          const knownEmbeddedUncovered = currentBooks.some(
            b =>
              b.bookDetailsMetadata?.hasEmbedding === true &&
              !matchedPointIds.has(b.id),
          );
          const isOffline =
            typeof navigator !== 'undefined' && navigator.onLine === false;

          if (
            matchedEntries.length >= 3 &&
            (isOffline || !knownEmbeddedUncovered)
          ) {
            const indexRemap = new Map<number, number>();
            matchedEntries.forEach((entry, newIdx) => {
              indexRemap.set(entry.originalIdx, newIdx);
            });

            const cachedCoords = matchedEntries.map(({pt}) => ({
              x: pt.x,
              y: pt.y,
            }));
            const cachedClusterIds = matchedEntries.map(({pt}) => pt.clusterId);
            const needsOpenSkyUpgrade = isCrampedLegacyLayout(
              cachedCoords,
              cachedTopology.layoutVersion,
            );
            const displayCoords = needsOpenSkyUpgrade
              ? normalizeAndRelaxPositions(cachedCoords, {
                  clusterIds: cachedClusterIds,
                  secondaryClusterIds: matchedEntries.map(
                    ({pt}) => pt.secondaryClusterId ?? -1,
                  ),
                  secondaryWeights: matchedEntries.map(
                    ({pt}) => pt.secondaryWeight ?? 0,
                  ),
                })
              : cachedCoords;

            const hydratedPoints: ScatterPoint[] = matchedEntries.map(
              ({pt, book}, entryIdx) => {
                const pos = displayCoords[entryIdx] ?? {x: pt.x, y: pt.y};
                const targetLibId =
                  pt.libraryId || book.libraryId || libraryId || '';
                const hydratedBook: BookDoc = {
                  ...book,
                  id: book.id,
                  libraryId: targetLibId || book.libraryId,
                  clusterCoordinates: {
                    x: pos.x,
                    y: pos.y,
                    clusterId: pt.clusterId,
                    clusterName: clusterNameById[pt.clusterId],
                    clusterThesis: clusterThesisById[pt.clusterId],
                  },
                };
                const neighbors: ConstellationNeighbor[] = pt.neighbors
                  .map((n): ConstellationNeighbor | null => {
                    const neighborBook = booksById.get(n.bookId);
                    if (!neighborBook) {
                      return null;
                    }
                    return {
                      bookId: neighborBook.id,
                      title: neighborBook.title,
                      author: neighborBook.author || 'Unknown Author',
                      clusterId: n.clusterId,
                      similarity: n.similarity,
                      coverUrl: neighborBook.coverUrl,
                    };
                  })
                  .filter((n): n is ConstellationNeighbor => n !== null);

                return {
                  id: book.id,
                  x: pos.x,
                  y: pos.y,
                  book: hydratedBook,
                  clusterId: pt.clusterId,
                  ...(pt.secondaryClusterId !== undefined
                    ? {secondaryClusterId: pt.secondaryClusterId}
                    : {}),
                  ...(pt.secondaryWeight !== undefined
                    ? {secondaryWeight: pt.secondaryWeight}
                    : {}),
                  neighbors,
                };
              },
            );

            const hydratedBridges: CrossClusterBridge[] = [];
            for (const bridge of cachedTopology.bridges) {
              const mappedSource = indexRemap.get(bridge.sourceIndex);
              const mappedTarget = indexRemap.get(bridge.targetIndex);
              if (mappedSource !== undefined && mappedTarget !== undefined) {
                hydratedBridges.push({
                  sourceIndex: mappedSource,
                  targetIndex: mappedTarget,
                  sourceClusterId: bridge.sourceClusterId,
                  targetClusterId: bridge.targetClusterId,
                  similarity: bridge.similarity,
                });
              }
            }

            if (isMounted) {
              const pointCoordsById = new Map(
                hydratedPoints.map(p => [p.id, p.book.clusterCoordinates]),
              );
              setHydratedBooks(
                currentBooks.map(b => ({
                  ...b,
                  id: b.id,
                  libraryId: b.libraryId || libraryId,
                  ...(pointCoordsById.get(b.id)
                    ? {clusterCoordinates: pointCoordsById.get(b.id)}
                    : {}),
                })),
              );
              setClusterNames(clusterNameById);
              setClusterTheses(clusterThesisById);
              setCrossClusterBridges(hydratedBridges);
              setPlotData(hydratedPoints);
              setLoading(false);
            }
            return;
          }
        }
      }

      try {
        setLoading(true);
        setProgress('Fetching book details...');

        const detailsMap = new Map<string, Record<string, unknown>>();
        const chunkSize = 250;
        const chunks: Array<{targetLibId: string; items: typeof currentBooks}> =
          [];

        const booksByLib = new Map<string, typeof currentBooks>();
        for (const book of currentBooks) {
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
        const isExplicitRecluster = reclusterTrigger > 0;
        const detailFields: Array<
          'embedding' | 'clusterCoordinates' | 'synopsis'
        > =
          isExplicitRecluster && canRunAiEnrichment
            ? ['embedding', 'clusterCoordinates', 'synopsis']
            : ['embedding', 'clusterCoordinates'];

        await Promise.all(
          chunks.map(async ({targetLibId, items: chunk}) => {
            const res = await trpcVanilla.book.getBookDetailsChunk.mutate({
              libraryId: targetLibId,
              bookIds: chunk.map(b => b.id),
              fields: detailFields,
            });

            if (res?.details) {
              for (const [id, data] of Object.entries(res.details)) {
                detailsMap.set(`${targetLibId}:${id}`, data);
              }
            }

            completedCount += chunk.length;
            if (isMounted) {
              setProgress(
                `Fetching book details (${Math.min(completedCount, currentBooks.length)}/${currentBooks.length})...`,
              );
            }
          }),
        );

        const allBooks: BookDoc[] = [];
        currentBooks.forEach(b => {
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
          20,
          Math.max(
            5,
            Math.min(
              embeddedBooks.length - 1,
              Math.round(Math.sqrt(embeddedBooks.length) * 0.9),
            ),
          ),
        );
        const embeddingData = embeddedBooks.map(b => b.embedding as number[]);
        const umapSeed = 42 + reclusterTrigger * 97;

        setProgress('Mapping your reading themes…');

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
        // synthesizes AI themes and persists precomputed topology + `bookDetails.clusterCoordinates`
        // (without touching `books.updatedAt`); initial mount stays 100% read-only.
        const resolvedNames: Record<number, string> = {};
        const resolvedTheses: Record<number, string> = {};

        if (clusterArray.length > 0) {
          if (isExplicitRecluster && canRunAiEnrichment) {
            setProgress('Naming your reading clusters…');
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

        const canPersistTopology =
          isExplicitRecluster &&
          ((Boolean(libraryId) && canEdit && !isReadingMode) || isReadingMode);

        if (
          canPersistTopology &&
          trpcVanilla.book?.saveConstellationTopology?.mutate
        ) {
          try {
            const validPoints = newPlotData
              .filter(
                p =>
                  Boolean(p.book?.id) &&
                  Number.isFinite(p.x) &&
                  Number.isFinite(p.y),
              )
              .map(p => ({
                bookId: p.book.id,
                ...(p.book.libraryId ? {libraryId: p.book.libraryId} : {}),
                x: p.x,
                y: p.y,
                clusterId: p.clusterId,
                ...(p.secondaryClusterId !== undefined
                  ? {secondaryClusterId: p.secondaryClusterId}
                  : {}),
                ...(p.secondaryWeight !== undefined
                  ? {secondaryWeight: p.secondaryWeight}
                  : {}),
                neighbors: p.neighbors.slice(0, 6).map(n => ({
                  bookId: n.bookId,
                  clusterId: n.clusterId,
                  similarity: n.similarity,
                })),
              }));

            const clusterMetaList = Object.entries(resolvedNames).map(
              ([cidStr, name]) => {
                const cid = Number(cidStr);
                return {
                  id: cid,
                  name: String(name).slice(0, 200),
                  thesis: String(resolvedTheses[cid] || '').slice(0, 600),
                };
              },
            );

            const savedTopology =
              await trpcVanilla.book.saveConstellationTopology.mutate({
                ...(libraryId && !isReadingMode ? {libraryId} : {}),
                ...(isReadingMode ? {includeWantToRead} : {}),
                layoutVersion: CONSTELLATION_LAYOUT_VERSION,
                bookCount: currentBooks.length,
                embeddedBookIdsHash: computeConstellationBookIdsHash(
                  embeddedBooks.map(b => b.id),
                ),
                clusters: clusterMetaList,
                points: validPoints,
                bridges: newBridges.slice(0, 100),
                syncBookDetails: Boolean(libraryId && !isReadingMode),
              });
            utilsRef.current.book?.getConstellationTopology?.setData?.(
              topologyQueryInput,
              savedTopology,
            );
          } catch (persistErr) {
            console.warn(
              'Could not persist constellation topology to server:',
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
    includeWantToRead,
    isBooksLoading,
    isTopologyLoading,
    cachedTopology,
    topologyQueryInput,
    topologyBooksSignature,
    reclusterTrigger,
    canEdit,
    canRunAiEnrichment,
  ]);

  const handleRecluster = async () => {
    if ((!libraryId && !isReadingMode) || loading) {
      return;
    }
    setLoading(true);
    setProgress('Refreshing your constellation map…');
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
