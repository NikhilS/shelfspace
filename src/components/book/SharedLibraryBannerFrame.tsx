import type React from 'react';
import {Book} from 'lucide-react';

export interface SharedLibraryBannerFrameProps extends React.HTMLAttributes<HTMLDivElement> {
  libraryId?: string;
  children?: React.ReactNode;
}

/**
 * Grounded banner frame wrapper for Reading Room library cards.
 * Keeps card media anchored in place without aspect-ratio FLIP stretching.
 */
export function SharedLibraryBannerFrame({
  libraryId,
  className,
  children,
  ...rest
}: SharedLibraryBannerFrameProps) {
  void libraryId;
  return (
    <div className={className} {...rest}>
      {children}
    </div>
  );
}

export interface ArchivalParchmentBannerArtProps {
  variant: 'card' | 'header' | 'lightbox';
  collectionIndex?: number;
}

/**
 * Unified Warm Parchment Tonal Banner Motif rendered on `LibraryCard`,
 * `LibraryHeader`, and `LibraryHeroLightboxDialog` whenever a library has no
 * verified cover artwork yet.
 */
export function ArchivalParchmentBannerArt({
  variant,
  collectionIndex,
}: ArchivalParchmentBannerArtProps) {
  return (
    <div
      data-testid={`archival-parchment-banner-${variant}`}
      className="w-full h-full relative overflow-hidden bg-gradient-to-br from-surface-container-low via-surface-container to-surface-container-high select-none"
    >
      {/* Subtle Architectural Monograph Ruled Endpaper Geometry */}
      <svg
        aria-hidden="true"
        className="absolute inset-0 w-full h-full pointer-events-none text-outline-variant/55 dark:text-outline-variant/45"
        preserveAspectRatio="none"
        viewBox="0 0 800 240"
      >
        <line
          x1="0"
          y1="44"
          x2="800"
          y2="44"
          stroke="currentColor"
          strokeWidth="1"
          strokeDasharray="3 5"
        />
        <line
          x1="0"
          y1="196"
          x2="800"
          y2="196"
          stroke="currentColor"
          strokeWidth="1"
        />
        <line
          x1="640"
          y1="0"
          x2="640"
          y2="240"
          stroke="currentColor"
          strokeWidth="1"
        />
        <circle
          cx="640"
          cy="120"
          r="64"
          fill="none"
          stroke="currentColor"
          strokeWidth="1"
        />
        <circle
          cx="640"
          cy="120"
          r="34"
          fill="var(--color-tertiary)"
          fillOpacity="0.09"
          stroke="var(--color-tertiary)"
          strokeOpacity="0.28"
          strokeWidth="1"
        />
      </svg>

      {/* Soft Warm Terracotta Corner Wash */}
      <div
        aria-hidden="true"
        className="absolute -right-12 -top-12 w-56 h-56 rounded-full bg-tertiary/8 dark:bg-tertiary/12 blur-2xl pointer-events-none"
      />

      {variant === 'card' || variant === 'lightbox' ? (
        <div className="relative z-10 w-full h-full flex flex-col items-center justify-center p-6 text-center">
          <div
            className={`${
              variant === 'lightbox' ? 'w-14 h-14 mb-3' : 'w-9 h-9 mb-1.5'
            } rounded-xl bg-surface/85 border border-outline-variant/70 flex items-center justify-center shadow-2xs`}
          >
            <Book
              className={`${
                variant === 'lightbox' ? 'w-6 h-6' : 'w-4 h-4'
              } text-tertiary`}
            />
          </div>
          <span className="font-mono tabular-nums text-[10px] sm:text-xs uppercase tracking-widest text-on-surface-variant/85">
            {typeof collectionIndex === 'number'
              ? `Archival Collection · Vol. ${String(collectionIndex + 1).padStart(2, '0')}`
              : 'Archival Endpaper Motif'}
          </span>
        </div>
      ) : (
        <div
          aria-hidden="true"
          className="hidden sm:flex items-center justify-center absolute right-8 lg:right-16 top-1/2 -translate-y-1/2 w-14 h-14 rounded-xl bg-surface/65 border border-outline-variant/65 shadow-2xs pointer-events-none"
        >
          <Book className="w-6 h-6 text-tertiary/85" />
        </div>
      )}
    </div>
  );
}
