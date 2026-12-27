import type React from 'react';
import {Link} from 'react-router-dom';
import {cn, toTitleCase} from '../../lib/utils';
import type {CoverSurfaceId} from '../../stores/coverTransitionStore';
import {ArchivalCoverImage} from '../book/ArchivalCoverImage';
import {SharedCoverFrame} from '../book/SharedCoverFrame';
import {BookEnrichmentIndicator} from '../enrichment';

export interface CompactBookRowProps {
  title: string;
  author?: string | null;
  coverUrl?: string | null;
  publishedYear?: string | null;
  /**
   * When provided, renders a semantic `<Link>` supporting Cmd/Ctrl+Click and context menus.
   * When omitted and `onClick` is provided, renders a semantic `<button type="button">`.
   */
  to?: string;
  onClick?: (event: React.MouseEvent<HTMLElement>) => void;
  /**
   * Optional shared-element cover transition metadata.
   */
  sharedCover?: {
    surface: CoverSurfaceId;
    libraryId?: string;
    bookId?: string;
  };
  coverSize?: 'xs' | 'sm' | 'md';
  leadingIndicator?: React.ReactNode;
  meta?: React.ReactNode;
  excerpt?: React.ReactNode;
  trailing?: React.ReactNode;
  titleHoverClassName?: string;
  className?: string;
  testId?: string;
}

const COVER_SIZE_CLASSES = {
  xs: 'w-9 h-13',
  sm: 'w-12 h-18',
  md: 'w-14 h-20',
} as const;

/**
 * Unified compact book list item with `<ArchivalCoverImage>` error handling,
 * optional `<SharedCoverFrame>` cover flight, and semantic `<Link>` or `<button>` root.
 */
export function CompactBookRow({
  title,
  author,
  coverUrl,
  publishedYear,
  to,
  onClick,
  sharedCover,
  coverSize = 'sm',
  leadingIndicator,
  meta,
  excerpt,
  trailing,
  titleHoverClassName = 'group-hover:text-primary',
  className,
  testId,
}: CompactBookRowProps) {
  const formattedTitle = toTitleCase(title || 'Untitled');
  const formattedAuthor = author ? toTitleCase(author) : 'Unknown Author';
  const coverClassName = cn(
    COVER_SIZE_CLASSES[coverSize],
    'rounded-md book-cover-shadow border border-outline-variant/50 shrink-0',
  );

  const coverNode = (
    <ArchivalCoverImage
      src={coverUrl}
      alt={formattedTitle}
      author={formattedAuthor}
      publishedYear={publishedYear}
      variant={coverSize === 'md' ? 'compact' : 'micro'}
      loading="lazy"
      showSpineHighlight={coverSize !== 'xs'}
      className={coverClassName}
    />
  );

  const innerContent = (
    <>
      <div className="flex gap-3 items-start w-full min-w-0">
        {sharedCover ? (
          <SharedCoverFrame
            surface={sharedCover.surface}
            libraryId={sharedCover.libraryId}
            bookId={sharedCover.bookId}
            className="shrink-0"
          >
            {coverNode}
          </SharedCoverFrame>
        ) : (
          coverNode
        )}

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              {leadingIndicator}
              {sharedCover?.libraryId && sharedCover?.bookId && (
                <BookEnrichmentIndicator
                  libraryId={sharedCover.libraryId}
                  bookId={sharedCover.bookId}
                  variant="cover-pill"
                  className="shrink-0"
                />
              )}
              <h4
                className={cn(
                  'font-display text-sm font-semibold text-on-surface leading-snug line-clamp-1 transition-colors',
                  titleHoverClassName,
                )}
              >
                {formattedTitle}
              </h4>
            </div>
            {trailing && <div className="shrink-0">{trailing}</div>}
          </div>
          <p className="font-sans text-xs text-on-surface-variant truncate mt-0.5">
            {formattedAuthor}
          </p>
          {meta && <div className="mt-1.5">{meta}</div>}
        </div>
      </div>

      {excerpt && (
        <div className="mt-2 pt-2 border-t border-outline-variant/40 font-sans text-xs text-on-surface-variant leading-relaxed">
          {excerpt}
        </div>
      )}
    </>
  );

  const rootClassName = cn(
    'block w-full min-w-0 overflow-hidden text-left rounded-xl p-3 transition-colors group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 cursor-pointer',
    className,
  );

  if (to) {
    return (
      <Link
        to={to}
        onClick={onClick}
        data-testid={testId}
        className={rootClassName}
      >
        {innerContent}
      </Link>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      className={rootClassName}
    >
      {innerContent}
    </button>
  );
}
