import {useState, useEffect, useCallback} from 'react';
import {
  buildResponsiveCoverSrcSet,
  buildResponsiveCoverUrl,
  getCoverVariantSizing,
} from '../../lib/coverProxy';
import {MonographCoverFallback} from './MonographCoverFallback';

export interface ArchivalCoverImageProps {
  src?: string | null;
  alt: string;
  author?: string;
  publishedYear?: string | null;
  variant?: 'card' | 'compact' | 'detail' | 'micro';
  loading?: 'eager' | 'lazy';
  fetchPriority?: 'high' | 'low' | 'auto';
  draggable?: boolean;
  className?: string;
  imgClassName?: string;
  fallbackClassName?: string;
  showSpineHighlight?: boolean;
}

export function ArchivalCoverImage({
  src,
  alt,
  author = '',
  publishedYear,
  variant = 'card',
  loading = 'lazy',
  fetchPriority,
  draggable = true,
  className = '',
  imgClassName = '',
  fallbackClassName = 'w-full h-full',
  showSpineHighlight = true,
}: ArchivalCoverImageProps) {
  const [hasError, setHasError] = useState(false);
  const [useRawFallback, setUseRawFallback] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    setHasError(false);
    setUseRawFallback(false);
    setIsLoaded(false);
  }, [src]);

  const handleImgRef = useCallback((node: HTMLImageElement | null) => {
    if (node && node.complete && node.naturalWidth > 0) {
      setIsLoaded(true);
    }
  }, []);

  const sizing = getCoverVariantSizing(variant);
  const trimmedSrc = src?.trim() || undefined;
  const proxiedSrc = trimmedSrc
    ? buildResponsiveCoverUrl(trimmedSrc, sizing.defaultWidth)
    : undefined;
  const isProxied = Boolean(
    !useRawFallback && proxiedSrc && proxiedSrc !== trimmedSrc,
  );
  const activeSrc = isProxied ? proxiedSrc : trimmedSrc;
  const activeSrcSet = isProxied
    ? buildResponsiveCoverSrcSet(trimmedSrc, sizing.widths)
    : undefined;
  const effectiveFetchPriority =
    fetchPriority === 'high' || fetchPriority === 'low'
      ? fetchPriority
      : undefined;
  const effectiveLoading =
    effectiveFetchPriority === 'high' ? 'eager' : loading;

  const fallbackVariant = variant === 'detail' ? 'card' : variant;

  return (
    <div
      className={`relative overflow-hidden bg-surface-container ${className}`}
    >
      {showSpineHighlight && (
        <div
          className="pointer-events-none absolute inset-y-0 left-0 w-2 bg-gradient-to-r from-black/15 via-white/20 to-transparent z-10"
          aria-hidden="true"
        />
      )}

      {activeSrc && !hasError ? (
        <img
          ref={handleImgRef}
          src={activeSrc}
          srcSet={activeSrcSet}
          sizes={activeSrcSet ? sizing.sizes : undefined}
          alt={alt}
          draggable={draggable}
          loading={effectiveLoading}
          fetchPriority={effectiveFetchPriority}
          decoding="async"
          referrerPolicy="no-referrer"
          onLoad={() => setIsLoaded(true)}
          onError={() => {
            if (isProxied) {
              setUseRawFallback(true);
              return;
            }
            setHasError(true);
          }}
          className={`w-full h-full object-cover transition-[opacity,transform] duration-200 ease-out ${
            isLoaded ? 'opacity-100 scale-100' : 'opacity-95 scale-[0.995]'
          } ${imgClassName}`}
        />
      ) : (
        <MonographCoverFallback
          title={alt}
          author={author}
          publishedYear={publishedYear}
          variant={fallbackVariant}
          className={fallbackClassName}
        />
      )}
    </div>
  );
}
