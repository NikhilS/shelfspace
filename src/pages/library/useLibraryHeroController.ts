import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {toast} from 'sonner';
import {uploadBase64Image} from '../../lib/storage';
import {trpc, trpcVanilla} from '../../lib/trpc';
import {useEntityCacheStore} from '../../stores/entityCacheStore';
import type {
  Book,
  Library,
  LibraryHeroConfig,
  LibraryHeroStyle,
} from '../../types';

export interface UseLibraryHeroControllerOptions {
  libraryId: string | undefined;
  library: Library | null | undefined;
  books: Book[];
  isBooksLoading: boolean;
  canEdit: boolean;
  hasAiPlan: boolean;
  isOnline: boolean;
}

export interface LibraryHeroController {
  isRefreshingHero: boolean;
  handleSelectHeroStyle: (style: LibraryHeroStyle) => Promise<void>;
  handleReshuffleHero: () => Promise<void>;
}

/**
 * Coordinates library hero style switching, live showcase reshuffling, lazy one-time
 * curation for unconfigured shelves, and AI sanctuary painting with normalized
 * `useEntityCacheStore` + React Query cache commits.
 */
export function useLibraryHeroController({
  libraryId,
  library,
  books,
  isBooksLoading,
  canEdit,
  hasAiPlan,
  isOnline,
}: UseLibraryHeroControllerOptions): LibraryHeroController {
  const utils = trpc.useUtils();
  const [isRefreshingHero, setIsRefreshingHero] = useState(false);
  const autoCuratedLibrariesRef = useRef<Set<string>>(new Set());
  const generateLibraryHeroImageMutation =
    trpc.gemini.generateLibraryHeroImage.useMutation();

  const commitLibraryHeroPatch = useCallback(
    (patch: {
      heroConfig?: LibraryHeroConfig | null;
      heroImageUrl?: string | null;
    }) => {
      if (!libraryId || !library) {
        return;
      }
      const nextLibrary = {
        ...library,
        ...(patch.heroConfig !== undefined
          ? {heroConfig: patch.heroConfig}
          : {}),
        ...(patch.heroImageUrl !== undefined
          ? {heroImageUrl: patch.heroImageUrl ?? undefined}
          : {}),
      };
      useEntityCacheStore.getState().upsertLibrary(nextLibrary);
      utils.library.get.setData({libraryId}, prev =>
        prev
          ? {
              ...prev,
              ...(patch.heroConfig !== undefined
                ? {heroConfig: patch.heroConfig}
                : {}),
              ...(patch.heroImageUrl !== undefined
                ? {heroImageUrl: patch.heroImageUrl ?? undefined}
                : {}),
            }
          : prev,
      );
      void utils.library.list?.invalidate?.();
    },
    [libraryId, library, utils.library.get, utils.library.list],
  );

  const sampledThemes = useMemo(() => {
    const genreCounts = new Map<string, number>();
    for (const book of books) {
      const g = book.primaryGenre?.trim();
      if (g) {
        genreCounts.set(g, (genreCounts.get(g) ?? 0) + 1);
      }
    }
    return Array.from(genreCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([genre]) => genre);
  }, [books]);

  const generateAndPersistAiHero = useCallback(
    async (styleOverride?: LibraryHeroStyle) => {
      if (!libraryId || !library || !hasAiPlan || !isOnline) {
        return;
      }
      setIsRefreshingHero(true);
      const toastId = toast.loading('Painting library sanctuary...');
      try {
        const url = await generateLibraryHeroImageMutation.mutateAsync({
          libraryName: library.name,
          ...(sampledThemes.length > 0 ? {sampledThemes} : {}),
        });
        if (url) {
          const storagePath = `libraries/${libraryId}/hero.png`;
          const storageUrl = await uploadBase64Image(url, storagePath);
          const nextConfig: LibraryHeroConfig = {
            style: styleOverride ?? 'ai_illustration',
            items: library.heroConfig?.items ?? [],
            ...(library.heroConfig?.totalClusters !== undefined
              ? {totalClusters: library.heroConfig.totalClusters}
              : {}),
            seed: library.heroConfig?.seed ?? 1,
            updatedAt: new Date().toISOString(),
          };
          await trpcVanilla.library.update.mutate({
            libraryId,
            heroImageUrl: storageUrl,
            heroConfig: nextConfig,
          });
          commitLibraryHeroPatch({
            heroImageUrl: storageUrl,
            heroConfig: nextConfig,
          });
          toast.success('Library sanctuary updated!', {id: toastId});
        } else {
          toast.error('Failed to generate a new hero illustration.', {
            id: toastId,
          });
        }
      } catch (error) {
        console.error('Error refreshing hero image:', error);
        const errMsg = error instanceof Error ? error.message : String(error);
        const isKeyErr =
          errMsg.includes('GEMINI_API_KEY') ||
          errMsg.includes('key not valid') ||
          errMsg.includes('API_KEY_INVALID') ||
          errMsg.includes('INVALID_ARGUMENT') ||
          errMsg.includes('API key') ||
          errMsg.includes('Secrets');

        if (isKeyErr) {
          toast.error(
            'Gemini API Key is invalid or pending. Please configure a valid key in Settings > Secrets.',
            {id: toastId, duration: 6000},
          );
        } else {
          toast.error(`Failed to generate hero illustration: ${errMsg}`, {
            id: toastId,
          });
        }
      } finally {
        setIsRefreshingHero(false);
      }
    },
    [
      libraryId,
      library,
      hasAiPlan,
      isOnline,
      sampledThemes,
      generateLibraryHeroImageMutation,
      commitLibraryHeroPatch,
    ],
  );

  const handleSelectHeroStyle = useCallback(
    async (style: LibraryHeroStyle) => {
      if (!libraryId || !library || !canEdit || !isOnline || isRefreshingHero) {
        return;
      }

      if (style === 'ai_illustration' && !library.heroImageUrl) {
        await generateAndPersistAiHero('ai_illustration');
        return;
      }

      const previousHeroConfig = library.heroConfig ?? null;
      commitLibraryHeroPatch({
        heroConfig: {
          ...(previousHeroConfig ?? {
            items: [],
            seed: 1,
          }),
          style,
        },
      });

      setIsRefreshingHero(true);
      try {
        const res = await trpcVanilla.library.curateHero.mutate({
          libraryId,
          style,
          reshuffle: false,
        });
        if (res?.heroConfig) {
          commitLibraryHeroPatch({heroConfig: res.heroConfig});
        }
      } catch (err) {
        console.error('Failed to update hero style:', err);
        commitLibraryHeroPatch({heroConfig: previousHeroConfig});
        toast.error('Unable to update hero art style');
      } finally {
        setIsRefreshingHero(false);
      }
    },
    [
      libraryId,
      library,
      canEdit,
      isOnline,
      isRefreshingHero,
      commitLibraryHeroPatch,
      generateAndPersistAiHero,
    ],
  );

  const handleReshuffleHero = useCallback(async () => {
    if (!libraryId || !library || !canEdit || !isOnline || isRefreshingHero) {
      return;
    }

    const currentStyle: LibraryHeroStyle =
      library.heroConfig?.style ??
      (library.heroImageUrl && books.every(b => !b.coverUrl)
        ? 'ai_illustration'
        : 'vitsoe_rail');

    if (currentStyle === 'ai_illustration') {
      await generateAndPersistAiHero('ai_illustration');
      return;
    }

    setIsRefreshingHero(true);
    try {
      const res = await trpcVanilla.library.curateHero.mutate({
        libraryId,
        style: currentStyle,
        reshuffle: true,
      });
      if (res?.heroConfig) {
        commitLibraryHeroPatch({heroConfig: res.heroConfig});
        toast.success(
          currentStyle === 'archival_illustration'
            ? 'Switched to next illustration scene'
            : 'Shuffled hero showcase',
        );
      }
    } catch (err) {
      console.error('Failed to reshuffle hero showcase:', err);
      toast.error('Unable to reshuffle hero books');
    } finally {
      setIsRefreshingHero(false);
    }
  }, [
    libraryId,
    library,
    books,
    canEdit,
    isOnline,
    isRefreshingHero,
    commitLibraryHeroPatch,
    generateAndPersistAiHero,
  ]);

  // Lazy one-time background curation for existing libraries that have covers but no persisted heroConfig yet
  useEffect(() => {
    if (
      !libraryId ||
      !library ||
      !canEdit ||
      !isOnline ||
      isBooksLoading ||
      library.heroConfig ||
      autoCuratedLibrariesRef.current.has(libraryId)
    ) {
      return;
    }
    const hasAnyCover = books.some(b => Boolean(b.coverUrl));
    if (!hasAnyCover) {
      return;
    }
    autoCuratedLibrariesRef.current.add(libraryId);
    void trpcVanilla.library.curateHero
      .mutate({
        libraryId,
        reshuffle: false,
      })
      .then(res => {
        if (res?.heroConfig) {
          commitLibraryHeroPatch({heroConfig: res.heroConfig});
        }
      })
      .catch(() => {
        // Silent background curation fallback
      });
  }, [
    libraryId,
    library,
    canEdit,
    isOnline,
    isBooksLoading,
    books,
    commitLibraryHeroPatch,
  ]);

  return {
    isRefreshingHero,
    handleSelectHeroStyle,
    handleReshuffleHero,
  };
}
