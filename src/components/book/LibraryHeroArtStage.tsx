import type React from 'react';
import {Suspense, lazy, useCallback, useEffect, useMemo, useState} from 'react';
import type {Book, Library} from '../../types';
import {ArchivalParchmentBannerArt} from './SharedLibraryBannerFrame';
import {
  type EffectiveHeroAppearance,
  hashClientSeed,
  resolveEffectiveHeroAppearance,
} from './hero-styles/heroAppearance';
import type {HeroStageVariant} from './hero-styles/heroTilePrimitives';

const LazyArchivalIllustrationStage = lazy(() =>
  import('./ArchivalIllustrationStage').then(m => ({
    default: m.ArchivalIllustrationStage,
  })),
);
const LazyCollectorSpinesStage = lazy(() =>
  import('./hero-styles/CollectorAndMosaicStages').then(m => ({
    default: m.CollectorSpinesStage,
  })),
);
const LazyCoverMosaicStage = lazy(() =>
  import('./hero-styles/CollectorAndMosaicStages').then(m => ({
    default: m.CoverMosaicStage,
  })),
);
const LazyExhibitionPlinthStage = lazy(() =>
  import('./hero-styles/ClassicDisplayStages').then(m => ({
    default: m.ExhibitionPlinthStage,
  })),
);
const LazyIdealStacksStage = lazy(() =>
  import('./hero-styles/ClassicDisplayStages').then(m => ({
    default: m.IdealStacksStage,
  })),
);
const LazyStudioKnollingStage = lazy(() =>
  import('./hero-styles/ClassicDisplayStages').then(m => ({
    default: m.StudioKnollingStage,
  })),
);
const LazySwissGridStage = lazy(() =>
  import('./hero-styles/ClassicDisplayStages').then(m => ({
    default: m.SwissGridStage,
  })),
);
const LazyVitsoeRailStage = lazy(() =>
  import('./hero-styles/ClassicDisplayStages').then(m => ({
    default: m.VitsoeRailStage,
  })),
);

function HeroStageLoadingBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="w-full h-full bg-gradient-to-b from-surface-container-low/95 via-background to-background"
    />
  );
}

export interface LibraryHeroArtStageProps {
  variant: HeroStageVariant;
  library: Library;
  books?: Book[];
  collectionIndex?: number;
  onDarkScrimChange?: (usesDarkScrim: boolean) => void;
  onAppearanceChange?: (appearance: EffectiveHeroAppearance) => void;
  onBookNavigate?: (bookId: string) => void;
}

/**
 * Living Curated Library Hero Stage.
 * Renders verified high-quality book covers & real/wrapped spines across 6 respected
 * archival presentation styles (`vitsoe_rail`, `collector_spines`, `studio_knolling`,
 * `ideal_stacks`, `exhibition_plinth`, `swiss_grid`), the `ai_illustration` sanctuary
 * painting, or `<ArchivalParchmentBannerArt />` when a library has no verified covers yet.
 */
export function LibraryHeroArtStage({
  variant,
  library,
  books,
  collectionIndex,
  onDarkScrimChange,
  onAppearanceChange,
  onBookNavigate,
}: LibraryHeroArtStageProps) {
  const [brokenCoverUrls, setBrokenCoverUrls] = useState<Set<string>>(
    () => new Set(),
  );
  const [photoFailed, setPhotoFailed] = useState(false);

  useEffect(() => {
    setPhotoFailed(false);
  }, [library.heroImageUrl]);

  useEffect(() => {
    setBrokenCoverUrls(new Set());
  }, [library.id, library.heroConfig?.updatedAt]);

  const handleCoverBroken = useCallback((coverUrl: string) => {
    setBrokenCoverUrls(prev => {
      if (prev.has(coverUrl)) {
        return prev;
      }
      const next = new Set(prev);
      next.add(coverUrl);
      return next;
    });
  }, []);

  const configuredStyle = library.heroConfig?.style;
  const maxVisible =
    configuredStyle === 'cover_mosaic'
      ? variant === 'card'
        ? 9
        : 42
      : configuredStyle === 'collector_spines'
        ? variant === 'card'
          ? 12
          : 36
        : variant === 'card'
          ? 12
          : variant === 'lightbox'
            ? 18
            : 20;

  const appearance = useMemo(
    () =>
      resolveEffectiveHeroAppearance({
        library,
        fallbackBooks: books,
        brokenUrls: brokenCoverUrls,
        photoFailed,
        maxVisible,
      }),
    [library, books, brokenCoverUrls, photoFailed, maxVisible],
  );

  useEffect(() => {
    onDarkScrimChange?.(appearance.usesDarkPhotoScrim);
  }, [appearance.usesDarkPhotoScrim, onDarkScrimChange]);

  useEffect(() => {
    onAppearanceChange?.(appearance);
  }, [appearance, onAppearanceChange]);

  const isAboveFoldCard =
    variant === 'card' &&
    (collectionIndex === undefined || collectionIndex < 2);

  if (appearance.showPhotoBackdrop && library.heroImageUrl) {
    return (
      <div
        data-testid={`hero-style-ai_illustration-${variant}`}
        className="relative w-full h-full overflow-hidden bg-surface-container-low flex items-center justify-center"
      >
        <img
          src={library.heroImageUrl}
          alt={library.name}
          loading={
            variant === 'header' || variant === 'lightbox' || isAboveFoldCard
              ? 'eager'
              : 'lazy'
          }
          fetchPriority={variant === 'header' ? 'high' : undefined}
          decoding="async"
          onError={() => setPhotoFailed(true)}
          referrerPolicy="no-referrer"
          draggable={false}
          className={
            variant === 'lightbox'
              ? 'w-full h-full object-contain select-none'
              : variant === 'card'
                ? 'w-full h-full object-cover object-center select-none'
                : 'w-full h-full object-cover object-[center_36%] absolute inset-0 select-none'
          }
        />
        {variant === 'card' && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-14 bg-gradient-to-b from-black/22 via-black/6 to-transparent"
          />
        )}
        {variant === 'header' && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/38 via-black/12 to-transparent"
          />
        )}
      </div>
    );
  }

  // Studio Line Illustration renders natively without requiring verified covers
  if (appearance.activeStyle === 'archival_illustration') {
    const illustrationSeed =
      library.heroConfig?.seed ?? hashClientSeed(library.id || library.name);
    return (
      <div className="relative w-full h-full overflow-hidden">
        <Suspense fallback={<HeroStageLoadingBackdrop />}>
          <LazyArchivalIllustrationStage
            variant={variant}
            seed={illustrationSeed}
          />
        </Suspense>
        {variant === 'header' && (
          <>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-10 bg-gradient-to-b from-background/75 to-transparent z-20"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 w-3 sm:w-8 lg:w-16 bg-gradient-to-r from-background via-background/45 to-transparent z-20"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 right-0 w-3 sm:w-8 lg:w-16 bg-gradient-to-l from-background via-background/45 to-transparent z-20"
            />
          </>
        )}
      </div>
    );
  }

  if (!appearance.hasLiveShowcase || appearance.visibleItems.length === 0) {
    return (
      <ArchivalParchmentBannerArt
        variant={variant}
        collectionIndex={collectionIndex}
      />
    );
  }

  let stageNode: React.ReactNode;
  switch (appearance.activeStyle) {
    case 'collector_spines':
      stageNode = (
        <LazyCollectorSpinesStage
          items={appearance.visibleItems}
          variant={variant}
          libraryId={library.id}
          collectionIndex={collectionIndex}
          onCoverBroken={handleCoverBroken}
          onBookNavigate={onBookNavigate}
        />
      );
      break;
    case 'cover_mosaic':
      stageNode = (
        <LazyCoverMosaicStage
          items={appearance.visibleItems}
          variant={variant}
          libraryId={library.id}
          collectionIndex={collectionIndex}
          onCoverBroken={handleCoverBroken}
          onBookNavigate={onBookNavigate}
        />
      );
      break;
    case 'studio_knolling':
      stageNode = (
        <LazyStudioKnollingStage
          items={appearance.visibleItems}
          variant={variant}
          libraryId={library.id}
          collectionIndex={collectionIndex}
          onCoverBroken={handleCoverBroken}
          onBookNavigate={onBookNavigate}
        />
      );
      break;
    case 'ideal_stacks':
      stageNode = (
        <LazyIdealStacksStage
          items={appearance.visibleItems}
          variant={variant}
          libraryId={library.id}
          collectionIndex={collectionIndex}
          onCoverBroken={handleCoverBroken}
          onBookNavigate={onBookNavigate}
        />
      );
      break;
    case 'exhibition_plinth':
      stageNode = (
        <LazyExhibitionPlinthStage
          items={appearance.visibleItems}
          variant={variant}
          libraryId={library.id}
          collectionIndex={collectionIndex}
          onCoverBroken={handleCoverBroken}
          onBookNavigate={onBookNavigate}
        />
      );
      break;
    case 'swiss_grid':
      stageNode = (
        <LazySwissGridStage
          items={appearance.visibleItems}
          variant={variant}
          libraryId={library.id}
          collectionIndex={collectionIndex}
          onCoverBroken={handleCoverBroken}
          onBookNavigate={onBookNavigate}
        />
      );
      break;
    case 'ai_illustration':
    case 'vitsoe_rail':
    default:
      stageNode = (
        <LazyVitsoeRailStage
          items={appearance.visibleItems}
          variant={variant}
          libraryId={library.id}
          collectionIndex={collectionIndex}
          onCoverBroken={handleCoverBroken}
          onBookNavigate={onBookNavigate}
        />
      );
      break;
  }

  return (
    <div className="relative w-full h-full overflow-hidden">
      <Suspense fallback={<HeroStageLoadingBackdrop />}>{stageNode}</Suspense>
      {variant === 'header' && (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-10 bg-gradient-to-b from-background/75 to-transparent z-20"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 w-3 sm:w-8 lg:w-16 bg-gradient-to-r from-background via-background/45 to-transparent z-20"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 w-3 sm:w-8 lg:w-16 bg-gradient-to-l from-background via-background/45 to-transparent z-20"
          />
        </>
      )}
    </div>
  );
}
