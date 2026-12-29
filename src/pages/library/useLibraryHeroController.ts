import {useCallback, useEffect, useRef, useState} from 'react';
import {toast} from 'sonner';
import {getHeroStyleDescriptor} from '../../constants/heroStyles';
import {countPlausibleBookCovers} from '../../lib/heroArt';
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

function formatHeroRenderError(err: unknown, styleLabel: string): string {
  const rawMsg = err instanceof Error ? err.message : String(err);
  if (
    rawMsg.includes('GEMINI_API_KEY') ||
    rawMsg.includes('API_KEY_INVALID') ||
    rawMsg.includes('key not valid') ||
    rawMsg.includes('Secrets')
  ) {
    return 'Gemini API Key is missing or invalid. Configure GEMINI_API_KEY in the server environment.';
  }
  if (
    rawMsg.includes('needs at least') ||
    rawMsg.includes('requires an active AI plan') ||
    rawMsg.includes('already being composed')
  ) {
    return rawMsg;
  }
  return `Unable to compose ${styleLabel} cover art: ${rawMsg}`;
}

/**
 * Coordinates server-side full-bleed hero rendering (`library.renderHero`) for
 * style switching, reshuffling, and one-time lazy rendering on unconfigured
 * libraries, committing updates into `useEntityCacheStore` and React Query.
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
  const autoRenderedLibrariesRef = useRef<Set<string>>(new Set());
  void hasAiPlan;

  const commitHeroConfig = useCallback(
    (heroConfig: LibraryHeroConfig) => {
      if (!libraryId || !library) {
        return;
      }
      const nextLibrary: Library = {
        ...library,
        heroConfig,
      };
      useEntityCacheStore.getState().upsertLibrary(nextLibrary);
      utils.libraries.get.setData({libraryId}, prev =>
        prev ? {...prev, heroConfig} : nextLibrary,
      );
      void utils.libraries.list?.invalidate?.();
    },
    [libraryId, library, utils.libraries.get, utils.libraries.list],
  );

  const runHeroRender = useCallback(
    async (style: LibraryHeroStyle, reshuffle: boolean) => {
      if (!libraryId || !library || !canEdit || !isOnline || isRefreshingHero) {
        return;
      }
      const descriptor = getHeroStyleDescriptor(style);
      const loadingLabel =
        descriptor.kind === 'illustrated'
          ? `Painting ${descriptor.label}…`
          : `Composing ${descriptor.label}…`;

      setIsRefreshingHero(true);
      const toastId = toast.loading(loadingLabel);
      try {
        const res = await trpcVanilla.libraries.renderHero.mutate({
          libraryId,
          style,
          reshuffle,
        });
        if (res?.heroConfig) {
          commitHeroConfig(res.heroConfig);
          toast.success(
            reshuffle
              ? `Refreshed ${descriptor.label}`
              : `Updated cover style to ${descriptor.label}`,
            {id: toastId},
          );
        } else {
          toast.dismiss(toastId);
        }
      } catch (err) {
        console.error('Failed to render library hero:', err);
        toast.error(formatHeroRenderError(err, descriptor.label), {
          id: toastId,
          duration: 5500,
        });
      } finally {
        setIsRefreshingHero(false);
      }
    },
    [libraryId, library, canEdit, isOnline, isRefreshingHero, commitHeroConfig],
  );

  const handleSelectHeroStyle = useCallback(
    async (style: LibraryHeroStyle) => {
      await runHeroRender(style, false);
    },
    [runHeroRender],
  );

  const handleReshuffleHero = useCallback(async () => {
    const activeStyle = library?.heroConfig?.style ?? 'studio_poster';
    await runHeroRender(activeStyle, true);
  }, [library?.heroConfig?.style, runHeroRender]);

  // One-time silent background render for existing libraries that lack a valid heroConfig
  useEffect(() => {
    if (
      !libraryId ||
      !library ||
      libraryId.startsWith('virtual_') ||
      !canEdit ||
      !isOnline ||
      isBooksLoading ||
      library.heroConfig ||
      autoRenderedLibrariesRef.current.has(libraryId)
    ) {
      return;
    }

    const coverCount = countPlausibleBookCovers(books);
    if (
      coverCount < 3 ||
      typeof trpcVanilla.libraries?.renderHero?.mutate !== 'function'
    ) {
      return;
    }
    const initialStyle: LibraryHeroStyle =
      coverCount >= 16 ? 'cover_mosaic' : 'spotlight';

    autoRenderedLibrariesRef.current.add(libraryId);
    void trpcVanilla.libraries.renderHero
      .mutate({
        libraryId,
        style: initialStyle,
        reshuffle: false,
      })
      .then(res => {
        if (res?.heroConfig) {
          commitHeroConfig(res.heroConfig);
        }
      })
      .catch(() => {
        // Silent background upgrade fallback; bundled Studio Poster remains visible
      });
  }, [
    libraryId,
    library,
    canEdit,
    isOnline,
    isBooksLoading,
    books,
    commitHeroConfig,
  ]);

  return {
    isRefreshingHero,
    handleSelectHeroStyle,
    handleReshuffleHero,
  };
}
