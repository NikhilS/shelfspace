import type React from 'react';
import {useEffect, useState} from 'react';
import {Link} from 'react-router-dom';
import {buildResponsiveCoverUrl} from '../../../lib/coverProxy';
import type {HeroShowcaseItem} from '../../../types';

export type HeroStageVariant = 'card' | 'header' | 'lightbox';

export interface HeroCoverImageCallbacks {
  variant: HeroStageVariant;
  libraryId: string;
  collectionIndex?: number;
  onCoverBroken: (coverUrl: string) => void;
  onBookNavigate?: (bookId: string) => void;
}

export interface HeroStyleStageProps extends HeroCoverImageCallbacks {
  items: HeroShowcaseItem[];
}

export interface CoverTileProps extends HeroCoverImageCallbacks {
  item: HeroShowcaseItem;
  index: number;
  className: string;
  imageClassName?: string;
}

export const PLINTH_ROTATION_CLASSES = [
  '-rotate-3',
  'rotate-2',
  '-rotate-1',
  'rotate-3',
  '-rotate-2',
  'rotate-1',
];

export const SPINE_HEIGHT_CLASSES_HEADER = [
  'h-[188px] sm:h-[244px] md:h-[288px] lg:h-[314px]',
  'h-[168px] sm:h-[218px] md:h-[258px] lg:h-[282px]',
  'h-[198px] sm:h-[256px] md:h-[304px] lg:h-[330px]',
  'h-[178px] sm:h-[232px] md:h-[274px] lg:h-[298px]',
  'h-[162px] sm:h-[210px] md:h-[248px] lg:h-[270px]',
  'h-[194px] sm:h-[250px] md:h-[296px] lg:h-[322px]',
  'h-[174px] sm:h-[226px] md:h-[268px] lg:h-[292px]',
  'h-[184px] sm:h-[238px] md:h-[282px] lg:h-[308px]',
];

export const SPINE_HEIGHT_CLASSES_LIGHTBOX = [
  'h-[140px] sm:h-[204px] md:h-[254px]',
  'h-[126px] sm:h-[184px] md:h-[230px]',
  'h-[148px] sm:h-[216px] md:h-[270px]',
  'h-[134px] sm:h-[196px] md:h-[246px]',
  'h-[122px] sm:h-[178px] md:h-[222px]',
  'h-[144px] sm:h-[210px] md:h-[262px]',
  'h-[130px] sm:h-[190px] md:h-[238px]',
  'h-[138px] sm:h-[200px] md:h-[250px]',
];

export const SPINE_HEIGHT_CLASSES_CARD = [
  'h-[138px] sm:h-[158px]',
  'h-[124px] sm:h-[142px]',
  'h-[148px] sm:h-[168px]',
  'h-[132px] sm:h-[150px]',
  'h-[118px] sm:h-[136px]',
  'h-[142px] sm:h-[162px]',
];

export function extractYearLabel(
  publishedDate?: string,
  fallbackIndex = 0,
): string {
  if (publishedDate) {
    const match = /\b(1[5-9]\d{2}|20\d{2})\b/.exec(publishedDate);
    if (match) {
      return match[1];
    }
  }
  return `V.${String(fallbackIndex + 1).padStart(2, '0')}`;
}

export function extractAuthorSurname(author?: string): string {
  if (!author) {
    return '';
  }
  const cleaned = author.split(/[,&/]/)[0].trim().replace(/\s+/g, ' ');
  if (!cleaned) {
    return '';
  }
  const parts = cleaned.split(' ');
  return parts[parts.length - 1].slice(0, 12);
}

export interface SpineWidthTier {
  widthClass: string;
  showTailLabel: boolean;
}

export function deriveSpineWidthTier(
  item: HeroShowcaseItem,
  seed: number,
  variant: HeroStageVariant,
): SpineWidthTier {
  let bucket: 0 | 1 | 2 | 3;
  if (typeof item.pageCount === 'number' && item.pageCount > 0) {
    if (item.pageCount < 210) {
      bucket = 0;
    } else if (item.pageCount <= 360) {
      bucket = 1;
    } else if (item.pageCount <= 540) {
      bucket = 2;
    } else {
      bucket = 3;
    }
  } else {
    const mod = seed % 10;
    if (mod < 2) {
      bucket = 0;
    } else if (mod < 6) {
      bucket = 1;
    } else if (mod < 9) {
      bucket = 2;
    } else {
      bucket = 3;
    }
  }

  if (variant === 'card') {
    const cardWidths = [
      'w-[22px] sm:w-[26px]',
      'w-[26px] sm:w-[30px]',
      'w-[30px] sm:w-[35px]',
      'w-[34px] sm:w-[40px]',
    ] as const;
    return {widthClass: cardWidths[bucket], showTailLabel: bucket >= 1};
  }

  if (variant === 'lightbox') {
    const lightboxWidths = [
      'w-[16px] sm:w-[20px] md:w-[24px]',
      'w-[20px] sm:w-[25px] md:w-[29px]',
      'w-[24px] sm:w-[29px] md:w-[34px]',
      'w-[28px] sm:w-[34px] md:w-[40px]',
    ] as const;
    return {widthClass: lightboxWidths[bucket], showTailLabel: bucket >= 1};
  }

  const headerWidths = [
    'w-[17px] sm:w-[21px] md:w-[25px]',
    'w-[21px] sm:w-[26px] md:w-[30px]',
    'w-[25px] sm:w-[31px] md:w-[36px]',
    'w-[29px] sm:w-[36px] md:w-[42px]',
  ] as const;
  return {widthClass: headerWidths[bucket], showTailLabel: bucket >= 1};
}

export function CoverTile({
  item,
  index,
  variant,
  libraryId,
  collectionIndex,
  onCoverBroken,
  onBookNavigate,
  className,
  imageClassName = 'w-full h-full object-cover',
}: CoverTileProps) {
  const caption = item.author ? `${item.title} — ${item.author}` : item.title;
  const [useRawFallback, setUseRawFallback] = useState(false);

  useEffect(() => {
    setUseRawFallback(false);
  }, [item.coverUrl]);

  const targetWidth = variant === 'card' ? 160 : 320;
  const proxiedSrc = buildResponsiveCoverUrl(item.coverUrl, targetWidth);
  const isProxied = Boolean(
    !useRawFallback && proxiedSrc && proxiedSrc !== item.coverUrl,
  );
  const activeSrc = isProxied && proxiedSrc ? proxiedSrc : item.coverUrl;

  const handleLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    const minWidth = targetWidth === 160 ? 80 : 100;
    const minHeight = targetWidth === 160 ? 100 : 140;
    if (
      img.naturalWidth > 0 &&
      (img.naturalWidth < minWidth || img.naturalHeight < minHeight)
    ) {
      onCoverBroken(item.coverUrl);
    }
  };

  const shouldLoadEager =
    ((variant === 'header' || variant === 'lightbox') && index < 4) ||
    (variant === 'card' && collectionIndex === 0 && index < 2);

  const inner = (
    <>
      <img
        src={activeSrc}
        alt={item.title}
        loading={shouldLoadEager ? 'eager' : 'lazy'}
        fetchPriority={variant === 'header' && index === 0 ? 'high' : undefined}
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => {
          if (isProxied) {
            setUseRawFallback(true);
            return;
          }
          onCoverBroken(item.coverUrl);
        }}
        onLoad={handleLoad}
        className={imageClassName}
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 w-1 bg-gradient-to-r from-white/30 via-black/10 to-transparent"
      />
    </>
  );

  if (variant === 'lightbox' && libraryId) {
    return (
      <Link
        to={`/library/${encodeURIComponent(libraryId)}/book/${encodeURIComponent(item.bookId)}`}
        onClick={() => onBookNavigate?.(item.bookId)}
        title={caption}
        aria-label={`Open ${item.title}`}
        className={`${className} transition-transform duration-150 hover:-translate-y-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50`}
      >
        {inner}
      </Link>
    );
  }

  return (
    <div className={className} title={caption}>
      {inner}
    </div>
  );
}
