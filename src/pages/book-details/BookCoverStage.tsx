import {useState} from 'react';
import {m} from 'motion/react';
import {Maximize2} from 'lucide-react';
import {ArchivalCoverImage} from '../../components/book/ArchivalCoverImage';
import {ARCHIVAL_COVER_SPRING} from '../../lib/motion';
import {useCoverTransitionStore} from '../../stores/coverTransitionStore';
import type {Book} from '../../types';
import {CoverLightboxDialog} from './CoverLightboxDialog';

export interface BookCoverStageProps {
  book: Book;
  isActive: boolean;
  sharedCoverLayoutId?: string;
}

/**
 * Unobstructed 2:3 Exhibition Cover Stage.
 * Preserves shared-element FLIP transitions (`sharedCoverLayoutId`), elevates
 * active LCP image fetch priority, and supports full-cover lightbox inspection.
 */
export function BookCoverStage({
  book,
  isActive,
  sharedCoverLayoutId,
}: BookCoverStageProps) {
  const [isLightboxOpen, setIsLightboxOpen] = useState(false);
  const hasRealCover = Boolean(
    (book.coverUrl || book.coverUrlRaw || '').trim(),
  );

  const frameClassName =
    'group aspect-[2/3] w-[44%] max-w-[188px] sm:w-[48%] sm:max-w-[216px] md:w-full md:max-w-none mx-auto bg-surface-container rounded-xl overflow-hidden book-cover-shadow border border-outline-variant/65 relative shrink-0';

  const coverBody = (
    <>
      <ArchivalCoverImage
        src={book.coverUrl}
        alt={book.title}
        author={book.author}
        publishedYear={book.publishedDate}
        variant="detail"
        fetchPriority={isActive ? 'high' : 'low'}
        loading={isActive ? 'eager' : 'lazy'}
        draggable={false}
        className="w-full h-full"
        fallbackClassName="w-full h-full p-5 sm:p-6"
      />
      {hasRealCover && isActive && (
        <button
          type="button"
          data-no-swipe="true"
          data-testid="book-cover-zoom-trigger"
          aria-label={`Inspect full cover artwork for ${book.title}`}
          onClick={() => setIsLightboxOpen(true)}
          className="absolute inset-0 z-20 cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
        >
          <span
            aria-hidden="true"
            className="absolute bottom-2.5 right-2.5 inline-flex items-center justify-center w-8 h-8 rounded-full bg-surface/88 text-on-surface border border-outline-variant/60 shadow-sm backdrop-blur-xs opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-150"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </span>
        </button>
      )}
    </>
  );

  return (
    <>
      {sharedCoverLayoutId ? (
        <m.div
          layoutId={sharedCoverLayoutId}
          transition={ARCHIVAL_COVER_SPRING}
          onLayoutAnimationComplete={() => {
            useCoverTransitionStore.getState().markDetailSettled();
          }}
          style={{zIndex: 30}}
          data-testid="book-detail-cover-frame"
          className={frameClassName}
        >
          {coverBody}
        </m.div>
      ) : (
        <div data-testid="book-detail-cover-frame" className={frameClassName}>
          {coverBody}
        </div>
      )}

      {hasRealCover && isActive && (
        <CoverLightboxDialog
          open={isLightboxOpen}
          onOpenChange={setIsLightboxOpen}
          book={book}
        />
      )}
    </>
  );
}
