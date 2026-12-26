import {useState, useCallback, useEffect, useRef} from 'react';
import {type Book, type BookDetailsPayload} from '../../types';
import {toast} from 'sonner';
import {getAuthHeaders, trpc, trpcVanilla} from '../../lib/trpc';
import {commitBookUpsertDelta} from '../../lib/reading-status-cache';
import {useAppPermissions} from '../../hooks/useAppPermissions';

interface BookInsightEntry {
  activeInsight: 'catchup' | 'similar' | null;
  insightContent: string | null;
  isGenerating: boolean;
}

interface BookEnrichingEntry {
  synopsis?: boolean;
  authorBio?: boolean;
}

export function useBookInsights(
  libraryId: string | undefined,
  book:
    (Omit<Book, keyof BookDetailsPayload> & BookDetailsPayload) | Book | null,
  canEdit: boolean,
) {
  const {hasAiPlan} = useAppPermissions();
  // Scope loading spinners and insight state strictly per `bookId` so swipe slides never bleed state
  const [insightsByBookId, setInsightsByBookId] = useState<
    Record<string, BookInsightEntry>
  >({});
  const [enrichingByBookId, setEnrichingByBookId] = useState<
    Record<string, BookEnrichingEntry>
  >({});

  const currentBookId = book?.id ?? '';
  const currentInsight = currentBookId
    ? insightsByBookId[currentBookId]
    : undefined;
  const currentEnriching = currentBookId
    ? enrichingByBookId[currentBookId]
    : undefined;

  const activeInsight = currentInsight?.activeInsight ?? null;
  const insightContent = currentInsight?.insightContent ?? null;
  const isGeneratingInsight = Boolean(currentInsight?.isGenerating);
  const isEnrichingSynopsis = Boolean(currentEnriching?.synopsis);
  const isEnrichingBio = Boolean(currentEnriching?.authorBio);

  const utils = trpc.useUtils();
  const utilsRef = useRef(utils);
  utilsRef.current = utils;
  const insightAbortRef = useRef<AbortController | null>(null);
  const generateBookInsightsMutation =
    trpc.gemini.generateBookInsights.useMutation();

  useEffect(() => {
    return () => {
      insightAbortRef.current?.abort();
      insightAbortRef.current = null;
    };
  }, []);

  const invalidateBookQueries = useCallback(
    async (bookId: string) => {
      if (!libraryId) {
        return;
      }
      const querySingleBook = trpcVanilla.book?.get?.query;
      if (typeof querySingleBook === 'function') {
        try {
          const freshBook = await querySingleBook({libraryId, bookId});
          if (freshBook && typeof freshBook === 'object' && 'id' in freshBook) {
            commitBookUpsertDelta(utilsRef.current, {
              libraryId,
              book: freshBook,
              bookCountDelta: 0,
            });
            return;
          }
        } catch {
          // Fall back to standard query invalidation if single-book fetch fails
        }
      }
      await Promise.allSettled([
        utilsRef.current.book.get.invalidate({libraryId, bookId}),
        utilsRef.current.book.list.invalidate({libraryId}),
      ]);
    },
    [libraryId],
  );

  const setBookEnrichingFlag = useCallback(
    (targetBookId: string, field: 'synopsis' | 'authorBio', value: boolean) => {
      setEnrichingByBookId(prev => ({
        ...prev,
        [targetBookId]: {
          ...prev[targetBookId],
          [field]: value,
        },
      }));
    },
    [],
  );

  const triggerManualEnrichment = useCallback(
    async (type: 'synopsis' | 'authorBio') => {
      if (!book || !libraryId || !canEdit) {
        return;
      }
      const targetBookId = book.id;
      setBookEnrichingFlag(targetBookId, type, true);

      try {
        const res = await trpcVanilla.enrichment.trigger.mutate({
          libraryId,
          enrichmentType: type,
          bookIds: [targetBookId],
        });
        await invalidateBookQueries(targetBookId);
        const processed = res?.processedCount ?? res?.results?.length ?? 1;
        if (processed > 0) {
          toast.success(
            type === 'synopsis'
              ? 'Synopsis updated!'
              : 'Author biography updated!',
          );
        } else {
          const label = type === 'synopsis' ? 'synopsis' : 'author biography';
          toast.info(
            hasAiPlan
              ? `No ${label} found for this title.`
              : `No ${label} found in public catalogs (AI fallback requires an active AI Plan).`,
          );
        }
      } catch (err) {
        console.error(`Manual enrichment failed for ${type}:`, err);
        toast.error(`Could not fetch ${type}. Please try again later.`);
      } finally {
        setBookEnrichingFlag(targetBookId, type, false);
      }
    },
    [
      book,
      libraryId,
      canEdit,
      hasAiPlan,
      invalidateBookQueries,
      setBookEnrichingFlag,
    ],
  );

  const triggerMissingDetails = useCallback(async () => {
    if (!book || !libraryId || !canEdit) {
      return;
    }
    const targetBookId = book.id;
    const needsSynopsis =
      !book.synopsis &&
      !book.bookDetailsMetadata?.hasSynopsis &&
      book.enrichmentStatus?.synopsis !== 'unsupported';
    const needsBio =
      !book.authorBio &&
      !book.bookDetailsMetadata?.hasAuthorBio &&
      Boolean(book.author && book.author !== 'Unknown Author') &&
      book.enrichmentStatus?.authorBio !== 'unsupported';

    if (!needsSynopsis && !needsBio) {
      return;
    }

    if (needsSynopsis) {
      setBookEnrichingFlag(targetBookId, 'synopsis', true);
    }
    if (needsBio) {
      setBookEnrichingFlag(targetBookId, 'authorBio', true);
    }

    let totalProcessed = 0;
    try {
      const tasks: Array<Promise<void>> = [];
      if (needsSynopsis) {
        tasks.push(
          trpcVanilla.enrichment.trigger
            .mutate({
              libraryId,
              enrichmentType: 'synopsis',
              bookIds: [targetBookId],
            })
            .then(res => {
              totalProcessed +=
                res?.processedCount ?? res?.results?.length ?? 0;
            })
            .finally(() => {
              setBookEnrichingFlag(targetBookId, 'synopsis', false);
            }),
        );
      }
      if (needsBio) {
        tasks.push(
          trpcVanilla.enrichment.trigger
            .mutate({
              libraryId,
              enrichmentType: 'authorBio',
              bookIds: [targetBookId],
            })
            .then(res => {
              totalProcessed +=
                res?.processedCount ?? res?.results?.length ?? 0;
            })
            .finally(() => {
              setBookEnrichingFlag(targetBookId, 'authorBio', false);
            }),
        );
      }

      const settled = await Promise.allSettled(tasks);
      const firstRejected = settled.find(
        (r): r is PromiseRejectedResult => r.status === 'rejected',
      );
      if (firstRejected && totalProcessed === 0) {
        throw firstRejected.reason;
      }

      await invalidateBookQueries(targetBookId);

      if (totalProcessed > 0) {
        toast.success('Book details updated!');
      } else {
        toast.info(
          hasAiPlan
            ? 'No additional details found for this title.'
            : 'No details found in public catalogs (AI fallback requires an active AI Plan).',
        );
      }
    } catch (err) {
      console.error('Manual details enrichment failed:', err);
      toast.error('Could not fetch book details. Please try again later.');
    }
  }, [
    book,
    libraryId,
    canEdit,
    hasAiPlan,
    invalidateBookQueries,
    setBookEnrichingFlag,
  ]);

  const setActiveInsight = useCallback(
    (next: 'catchup' | 'similar' | null) => {
      if (!currentBookId) {
        return;
      }
      setInsightsByBookId(prev => ({
        ...prev,
        [currentBookId]: {
          activeInsight: next,
          insightContent: prev[currentBookId]?.insightContent ?? null,
          isGenerating: prev[currentBookId]?.isGenerating ?? false,
        },
      }));
    },
    [currentBookId],
  );

  const handleGenerateInsight = useCallback(
    async (type: 'catchup' | 'similar') => {
      if (!book) {
        return;
      }
      const targetBookId = book.id;

      insightAbortRef.current?.abort();
      const abortController = new AbortController();
      insightAbortRef.current = abortController;

      setInsightsByBookId(prev => ({
        ...prev,
        [targetBookId]: {
          activeInsight: type,
          insightContent: null,
          isGenerating: true,
        },
      }));

      let emittedAnyChunk = false;

      const tryStreamInsights = async (): Promise<string | null> => {
        if (
          typeof getAuthHeaders !== 'function' ||
          typeof fetch !== 'function'
        ) {
          return null;
        }
        const authHeaders = await getAuthHeaders();
        if (!authHeaders?.Authorization) {
          return null;
        }
        const res = await fetch('/api/ai/book-insights/stream', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
            Authorization: authHeaders.Authorization,
          },
          body: JSON.stringify({
            title: book.title,
            author: book.author || 'Unknown Author',
            type,
          }),
          signal: abortController.signal,
        });

        const contentType = (
          res.headers?.get?.('content-type') || ''
        ).toLowerCase();
        if (
          !res.ok ||
          !res.body ||
          !contentType.includes('text/event-stream')
        ) {
          return null;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let accumulated = '';
        let streamError: string | null = null;

        const processFrame = (rawFrame: string) => {
          const lines = rawFrame.split('\n');
          let eventName = 'message';
          const dataLines: string[] = [];
          for (const rawLine of lines) {
            const line = rawLine.trimEnd();
            if (line.startsWith('event:')) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trim());
            }
          }
          if (dataLines.length === 0) {
            return;
          }
          const rawJson = dataLines.join('\n');
          try {
            const parsed = JSON.parse(rawJson) as {
              text?: string;
              error?: string;
            };
            if (eventName === 'chunk' && typeof parsed.text === 'string') {
              emittedAnyChunk = true;
              accumulated += parsed.text;
              const nextContent = accumulated;
              setInsightsByBookId(prev => ({
                ...prev,
                [targetBookId]: {
                  activeInsight: type,
                  insightContent: nextContent,
                  isGenerating: true,
                },
              }));
            } else if (eventName === 'error' && parsed.error) {
              streamError = parsed.error;
            }
          } catch {
            // Ignore malformed SSE comment/keepalive frames
          }
        };

        try {
          while (true) {
            const {done, value} = await reader.read();
            if (done) {
              break;
            }
            buffer += decoder.decode(value, {stream: true});
            const frames = buffer.split('\n\n');
            buffer = frames.pop() ?? '';
            for (const frame of frames) {
              if (frame.trim()) {
                processFrame(frame);
              }
            }
          }
          if (buffer.trim()) {
            processFrame(buffer);
          }
        } finally {
          reader.releaseLock();
        }

        if (streamError) {
          throw new Error(streamError);
        }
        return accumulated.length > 0 ? accumulated : null;
      };

      try {
        let streamedContent: string | null = null;
        try {
          streamedContent = await tryStreamInsights();
        } catch (streamErr) {
          if (abortController.signal.aborted) {
            return;
          }
          if (emittedAnyChunk) {
            throw streamErr;
          }
          streamedContent = null;
        }

        if (abortController.signal.aborted) {
          return;
        }

        const finalContent =
          streamedContent ??
          (await generateBookInsightsMutation.mutateAsync({
            title: book.title,
            author: book.author,
            type,
          }));

        if (abortController.signal.aborted) {
          return;
        }

        setInsightsByBookId(prev => ({
          ...prev,
          [targetBookId]: {
            activeInsight: type,
            insightContent: finalContent,
            isGenerating: false,
          },
        }));
      } catch {
        if (abortController.signal.aborted) {
          return;
        }
        toast.error('Failed to generate insights. Please try again.');
        setInsightsByBookId(prev => ({
          ...prev,
          [targetBookId]: {
            activeInsight: null,
            insightContent: null,
            isGenerating: false,
          },
        }));
      }
    },
    [book, generateBookInsightsMutation],
  );

  return {
    activeInsight,
    insightContent,
    isGeneratingInsight,
    isEnrichingSynopsis,
    isEnrichingBio,
    triggerManualEnrichment,
    triggerMissingDetails,
    setActiveInsight,
    handleGenerateInsight,
  };
}
