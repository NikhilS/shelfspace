import {useCallback, useEffect, useRef, useState} from 'react';
import {toast} from 'sonner';
import {useAppPermissions} from '../../hooks/useAppPermissions';
import {useBookDetailsEnrichment} from '../../hooks/useBookEnrichmentState';
import {commitBookUpsertDelta} from '../../lib/reading-status-cache';
import {getAuthHeaders, trpc, trpcVanilla} from '../../lib/trpc';
import {
  type Book,
  type BookDetailsPayload,
  type EnrichmentKind,
} from '../../types';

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
  const bookEnrichment = useBookDetailsEnrichment(libraryId, currentBookId);
  const currentInsight = currentBookId
    ? insightsByBookId[currentBookId]
    : undefined;
  const currentEnriching = currentBookId
    ? enrichingByBookId[currentBookId]
    : undefined;

  const activeInsight = currentInsight?.activeInsight ?? null;
  const insightContent = currentInsight?.insightContent ?? null;
  const isGeneratingInsight = Boolean(currentInsight?.isGenerating);
  const isBookEnrichmentLocked = bookEnrichment.locked;
  const isEnrichingSynopsis =
    Boolean(currentEnriching?.synopsis) ||
    (bookEnrichment.locked &&
      (bookEnrichment.activeKinds.length === 0 ||
        bookEnrichment.activeKinds.includes('synopsis')));
  const isEnrichingBio =
    Boolean(currentEnriching?.authorBio) ||
    (bookEnrichment.locked &&
      (bookEnrichment.activeKinds.length === 0 ||
        bookEnrichment.activeKinds.includes('authorBio')));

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
      if (!book || !libraryId || !canEdit || bookEnrichment.locked) {
        return;
      }
      const targetBookId = book.id;
      setBookEnrichingFlag(targetBookId, type, true);

      try {
        const res = await bookEnrichment.triggerBookEnrichment({
          enrichmentTypes: [type],
        });
        await invalidateBookQueries(targetBookId);
        const label = type === 'synopsis' ? 'summary' : 'author bio';
        if (res?.skippedLockedBookIds?.includes(targetBookId)) {
          toast.info('This book is already updating.');
          return;
        }
        const processed = res?.processedCount ?? res?.results?.length ?? 0;
        if (processed > 0) {
          toast.success(
            type === 'synopsis' ? 'Summary updated!' : 'Author bio updated!',
          );
        } else {
          toast.info(
            hasAiPlan
              ? `No ${label} found for this book.`
              : `No ${label} found in public book catalogs (AI lookup requires an AI Plan).`,
          );
        }
      } catch (err) {
        const label = type === 'synopsis' ? 'summary' : 'author bio';
        console.error(`Manual enrichment failed for ${type}:`, err);
        toast.error(`Could not look up ${label}. Please try again later.`);
      } finally {
        setBookEnrichingFlag(targetBookId, type, false);
      }
    },
    [
      book,
      bookEnrichment,
      libraryId,
      canEdit,
      hasAiPlan,
      invalidateBookQueries,
      setBookEnrichingFlag,
    ],
  );

  const triggerMissingDetails = useCallback(async () => {
    if (!book || !libraryId || !canEdit || bookEnrichment.locked) {
      return;
    }
    const targetBookId = book.id;
    const neededKinds: EnrichmentKind[] = [];
    if (
      !book.synopsis &&
      !book.bookDetailsMetadata?.hasSynopsis &&
      book.enrichmentStatus?.synopsis !== 'unsupported'
    ) {
      neededKinds.push('synopsis');
    }
    if (
      !book.authorBio &&
      !book.bookDetailsMetadata?.hasAuthorBio &&
      Boolean(book.author && book.author !== 'Unknown Author') &&
      book.enrichmentStatus?.authorBio !== 'unsupported'
    ) {
      neededKinds.push('authorBio');
    }

    if (neededKinds.length === 0) {
      return;
    }

    for (const kind of neededKinds) {
      if (kind === 'synopsis' || kind === 'authorBio') {
        setBookEnrichingFlag(targetBookId, kind, true);
      }
    }

    try {
      const res = await bookEnrichment.triggerBookEnrichment({
        enrichmentTypes: neededKinds,
      });
      await invalidateBookQueries(targetBookId);

      if (res?.skippedLockedBookIds?.includes(targetBookId)) {
        toast.info('This book is already updating.');
        return;
      }

      const totalProcessed = res?.processedCount ?? res?.results?.length ?? 0;
      if (totalProcessed > 0) {
        toast.success('Book details updated!');
      } else {
        toast.info(
          hasAiPlan
            ? 'No additional details found for this book.'
            : 'No details found in public book catalogs (AI lookup requires an AI Plan).',
        );
      }
    } catch (err) {
      console.error('Manual details enrichment failed:', err);
      toast.error('Could not look up book details. Please try again later.');
    } finally {
      setBookEnrichingFlag(targetBookId, 'synopsis', false);
      setBookEnrichingFlag(targetBookId, 'authorBio', false);
    }
  }, [
    book,
    bookEnrichment,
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

  const clearInsight = useCallback(() => {
    insightAbortRef.current?.abort();
    insightAbortRef.current = null;
    if (!currentBookId) {
      return;
    }
    setInsightsByBookId(prev => ({
      ...prev,
      [currentBookId]: {
        activeInsight: null,
        insightContent: null,
        isGenerating: false,
      },
    }));
  }, [currentBookId]);

  return {
    activeInsight,
    insightContent,
    isGeneratingInsight,
    isEnrichingSynopsis,
    isEnrichingBio,
    isBookEnrichmentLocked,
    bookEnrichment,
    triggerManualEnrichment,
    triggerMissingDetails,
    setActiveInsight,
    clearInsight,
    handleGenerateInsight,
  };
}
