import {useMemo, useState} from 'react';
import {hashHeroSeed} from '../../constants/heroStyles';
import {
  type HeroStageVariant,
  resolveBundledHeroArt,
  resolveLibraryHeroArt,
} from '../../lib/heroArt';
import type {Library} from '../../types';

export type {HeroStageVariant};

export interface LibraryHeroArtStageProps {
  variant: HeroStageVariant;
  library: Pick<Library, 'id' | 'name' | 'heroConfig'>;
  collectionIndex?: number;
}

/**
 * Full-bleed static library hero stage.
 * Paints an inline dominant color + blurred WebP LQIP immediately in 0ms,
 * then cross-fades the responsive pre-rendered `<picture>` rendition
 * (`panorama` 3:1 on desktop headers, `standard` 16:9 on cards/lightbox/tablet,
 * `compact` 4:3 on mobile headers) with LCP-tuned `fetchPriority`.
 */
export function LibraryHeroArtStage({
  variant,
  library,
  collectionIndex,
}: LibraryHeroArtStageProps) {
  const primaryArt = useMemo(() => resolveLibraryHeroArt(library), [library]);
  const [failedArtKey, setFailedArtKey] = useState<string | null>(null);
  const [loadedArtKey, setLoadedArtKey] = useState<string | null>(null);

  const art =
    failedArtKey === primaryArt.artKey
      ? resolveBundledHeroArt(hashHeroSeed(library.id || library.name))
      : primaryArt;

  const isLoaded = loadedArtKey === art.artKey;

  const isHighPriorityLcp =
    variant === 'header' || (variant === 'card' && collectionIndex === 0);
  const isLazyBelowFold =
    variant === 'card' && collectionIndex !== undefined && collectionIndex >= 3;

  const fallbackImgWidth = variant === 'header' ? 1200 : 1920;
  const fallbackImgHeight = variant === 'header' ? 900 : 1080;

  return (
    <div
      data-testid={`hero-art-${variant}`}
      data-hero-style={art.style}
      data-hero-source={art.source}
      className="relative w-full h-full overflow-hidden select-none bg-cover bg-center"
      style={{
        backgroundColor: art.placeholder.color,
        backgroundImage: `url("${art.placeholder.lqip}")`,
      }}
    >
      <picture>
        {variant === 'header' && (
          <source
            media="(min-width: 1024px)"
            srcSet={art.renditions.panorama}
            type="image/webp"
            width={3000}
            height={1000}
          />
        )}
        {variant === 'header' && (
          <source
            media="(min-width: 640px)"
            srcSet={art.renditions.standard}
            type="image/webp"
            width={1920}
            height={1080}
          />
        )}
        <img
          key={art.artKey}
          src={
            variant === 'header'
              ? art.renditions.compact
              : art.renditions.standard
          }
          alt=""
          aria-hidden="true"
          width={fallbackImgWidth}
          height={fallbackImgHeight}
          draggable={false}
          decoding="async"
          loading={isLazyBelowFold ? 'lazy' : undefined}
          fetchPriority={isHighPriorityLcp ? 'high' : undefined}
          onLoad={() => setLoadedArtKey(art.artKey)}
          onError={() => {
            if (art.source === 'rendered') {
              setFailedArtKey(art.artKey);
            }
          }}
          className={`absolute inset-0 w-full h-full object-cover object-center transition-opacity duration-300 ease-out motion-reduce:transition-none ${
            isLoaded ? 'opacity-100' : 'opacity-0'
          }`}
        />
      </picture>
    </div>
  );
}
