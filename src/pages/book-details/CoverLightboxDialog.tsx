import {useEffect, useState} from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog';
import {buildResponsiveCoverUrl} from '../../lib/coverProxy';
import {toTitleCase} from '../../lib/utils';
import type {Book} from '../../types';

export interface CoverLightboxDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  book: Book;
}

export function CoverLightboxDialog({
  open,
  onOpenChange,
  book,
}: CoverLightboxDialogProps) {
  const rawCover = (book.coverUrlRaw || book.coverUrl || '').trim();
  const proxiedCover = rawCover
    ? buildResponsiveCoverUrl(rawCover, 640) || rawCover
    : '';
  const [useRawUrl, setUseRawUrl] = useState(false);

  useEffect(() => {
    setUseRawUrl(false);
  }, [rawCover]);

  const activeUrl = useRawUrl ? rawCover : proxiedCover;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showDragHandle={false}
        overlayClassName="bg-black/80 backdrop-blur-md"
        className="max-w-xl w-[calc(100%-2rem)] rounded-2xl border border-outline-variant/40 bg-surface/95 p-4 sm:p-6 shadow-2xl"
      >
        <DialogHeader className="sr-only">
          <DialogTitle>{toTitleCase(book.title)} — Cover Artwork</DialogTitle>
          <DialogDescription>
            Full-resolution cover inspection for {toTitleCase(book.title)} by{' '}
            {toTitleCase(book.author)}.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col items-center gap-4 pt-2">
          {activeUrl ? (
            <div className="relative max-h-[72dvh] w-full flex items-center justify-center overflow-hidden">
              <img
                src={activeUrl}
                alt={`Cover of ${book.title}`}
                referrerPolicy="no-referrer"
                onError={() => {
                  if (!useRawUrl && proxiedCover !== rawCover) {
                    setUseRawUrl(true);
                  }
                }}
                className="max-h-[70dvh] w-auto max-w-full rounded-xl object-contain book-cover-shadow border border-outline-variant/50"
              />
            </div>
          ) : null}

          <div className="text-center space-y-0.5 max-w-md px-4">
            <p className="font-display text-base sm:text-lg font-semibold text-on-surface leading-snug [text-wrap:balance]">
              {toTitleCase(book.title)}
            </p>
            <p className="font-sans text-xs sm:text-sm text-on-surface-variant">
              {toTitleCase(book.author)}
              {book.publishedDate ? ` · ${book.publishedDate}` : ''}
            </p>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
