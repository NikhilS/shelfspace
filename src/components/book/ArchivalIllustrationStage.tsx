import {Suspense, lazy, useId} from 'react';
import type {HeroStageVariant} from './hero-styles/heroTilePrimitives';

const LazySunlitReadingRoomScene = lazy(() =>
  import('./archival-illustration/SunlitReadingRoomScene').then(m => ({
    default: m.SunlitReadingRoomScene,
  })),
);
const LazyCartographerStudyScene = lazy(() =>
  import('./archival-illustration/CartographerStudyScene').then(m => ({
    default: m.CartographerStudyScene,
  })),
);
const LazyConservatoryLampScene = lazy(() =>
  import('./archival-illustration/ConservatoryLampScene').then(m => ({
    default: m.ConservatoryLampScene,
  })),
);
const LazyMezzanineGalleryScene = lazy(() =>
  import('./archival-illustration/MezzanineGalleryScene').then(m => ({
    default: m.MezzanineGalleryScene,
  })),
);

export const ARCHIVAL_ILLUSTRATION_SCENE_COUNT = 4;

export interface ArchivalIllustrationStageProps {
  variant: HeroStageVariant;
  seed: number;
}

/**
 * Studio Line Illustration (`archival_illustration`):
 * Theme-reactive panoramic Warm Archival Studio architectural pen-and-ink
 * vector illustrations following the dual-tone ink (`currentColor`, `1.25–1.8px`),
 * archival paper (`fill-surface`), fine engraving crosshatch/stipple textures,
 * and Terracotta Bronze (`--color-tertiary`) focal highlight language from
 * Section 6 of the design system. Default hero style for new libraries; cycles
 * across 4 richly layered reading-room vignettes via `seed`.
 */
export function ArchivalIllustrationStage({
  variant,
  seed,
}: ArchivalIllustrationStageProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const hatchId = `archival-hatch-${uid}`;
  const stippleId = `archival-stipple-${uid}`;

  const sceneIndex =
    ((Math.abs(Math.trunc(seed)) % ARCHIVAL_ILLUSTRATION_SCENE_COUNT) +
      ARCHIVAL_ILLUSTRATION_SCENE_COUNT) %
    ARCHIVAL_ILLUSTRATION_SCENE_COUNT;

  return (
    <div
      data-testid={`hero-style-archival_illustration-${variant}`}
      data-scene-index={sceneIndex}
      className={`relative w-full h-full overflow-hidden select-none pointer-events-none flex items-center justify-center ${
        variant === 'header'
          ? 'bg-gradient-to-b from-surface-container-low/95 via-background to-background'
          : 'bg-gradient-to-br from-surface-container-low via-background to-surface-container'
      }`}
    >
      {/* Soft Radial Paper Warmth */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-12 left-1/2 -translate-x-1/2 w-[78%] h-[82%] rounded-full bg-tertiary/7 dark:bg-tertiary/13 blur-3xl"
      />

      <svg
        viewBox="0 0 960 360"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        preserveAspectRatio={
          variant === 'lightbox' ? 'xMidYMid meet' : 'xMidYMid slice'
        }
        className={`relative z-10 w-full h-full text-on-surface ${
          variant === 'header' ? 'opacity-95' : 'opacity-100'
        }`}
      >
        <defs>
          <pattern
            id={hatchId}
            width="8"
            height="8"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <line
              x1="0"
              y1="0"
              x2="0"
              y2="8"
              stroke="currentColor"
              strokeOpacity="0.16"
              strokeWidth="1"
            />
          </pattern>
          <pattern
            id={stippleId}
            width="10"
            height="10"
            patternUnits="userSpaceOnUse"
          >
            <circle
              cx="2.5"
              cy="2.5"
              r="0.7"
              fill="currentColor"
              fillOpacity="0.1"
            />
            <circle
              cx="7.5"
              cy="7.5"
              r="0.7"
              fill="currentColor"
              fillOpacity="0.08"
            />
          </pattern>
        </defs>
        <Suspense fallback={null}>
          {sceneIndex === 0 && (
            <LazySunlitReadingRoomScene
              hatchId={hatchId}
              stippleId={stippleId}
            />
          )}
          {sceneIndex === 1 && (
            <LazyCartographerStudyScene
              hatchId={hatchId}
              stippleId={stippleId}
            />
          )}
          {sceneIndex === 2 && (
            <LazyConservatoryLampScene
              hatchId={hatchId}
              stippleId={stippleId}
            />
          )}
          {sceneIndex === 3 && (
            <LazyMezzanineGalleryScene
              hatchId={hatchId}
              stippleId={stippleId}
            />
          )}
        </Suspense>
      </svg>
    </div>
  );
}
