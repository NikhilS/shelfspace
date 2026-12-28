import {useNavigate} from 'react-router-dom';
import {Edit2, BookMarked} from 'lucide-react';
import {Badge} from '../../components/ui/badge';
import {Button} from '../../components/ui/button';
import {useOnlineStatus} from '../../hooks/useOnlineStatus';
import {toTitleCase} from '../../lib/utils';
import type {Book} from '../../types';

export interface BookHeaderProps {
  book: Book;
  canEdit: boolean;
  onEdit: () => void;
  libraryId?: string;
}

export function BookHeader({
  book,
  canEdit,
  onEdit,
  libraryId,
}: BookHeaderProps) {
  const navigate = useNavigate();
  const isOnline = useOnlineStatus();
  const isVirtualShelf = Boolean(libraryId?.startsWith('virtual_'));

  const handleGenreClick = (genre: string, subgenre?: string) => {
    if (!libraryId) {
      return;
    }
    if (isVirtualShelf) {
      void navigate('/');
      return;
    }
    const params = new URLSearchParams();
    if (genre) {
      params.set('genre', genre);
    }
    if (subgenre) {
      params.set('subgenre', subgenre);
    }
    params.set('filters', 'true');
    void navigate(`/library/${libraryId}/collection?${params.toString()}`);
  };

  const handleAuthorClick = () => {
    if (!libraryId || !book.author || book.author === 'Unknown Author') {
      return;
    }
    if (isVirtualShelf) {
      void navigate(`/?tab=collection&q=${encodeURIComponent(book.author)}`);
      return;
    }
    const params = new URLSearchParams({
      author: book.author,
      filters: 'true',
    });
    void navigate(`/library/${libraryId}/collection?${params.toString()}`);
  };

  const handleSeriesClick = (seriesName: string) => {
    if (!libraryId || !seriesName) {
      return;
    }
    if (isVirtualShelf) {
      void navigate(`/?tab=collection&q=${encodeURIComponent(seriesName)}`);
      return;
    }
    const params = new URLSearchParams({
      q: seriesName,
    });
    void navigate(`/library/${libraryId}/collection?${params.toString()}`);
  };

  const primaryGenre = book.primaryGenre;
  const seriesLabel =
    book.series && book.series !== 'Standalone'
      ? String(book.series).trim()
      : '';
  const hasRealAuthor = Boolean(
    book.author && book.author.trim() && book.author !== 'Unknown Author',
  );

  // Build clean Vital-Stats ribbon strictly from present data (zero "Unknown" clutter)
  const vitalItems: string[] = [];
  if (book.publishedDate && book.publishedDate.trim()) {
    vitalItems.push(book.publishedDate.trim());
  }
  if (typeof book.pageCount === 'number' && book.pageCount > 0) {
    vitalItems.push(`${book.pageCount.toLocaleString()} pages`);
    if (book.pageCount >= 25) {
      const approxHours = Math.max(1, Math.round(book.pageCount / 55));
      vitalItems.push(`~${approxHours} hr read`);
    }
  }
  if (book.format === 'digital') {
    vitalItems.push('Digital edition');
  }

  return (
    <header className="space-y-3 text-center md:text-left">
      {/* Curatorial Taxonomy & Series Kicker */}
      {(primaryGenre ||
        (book.subgenres && book.subgenres.length > 0) ||
        seriesLabel) && (
        <div
          data-no-swipe="true"
          className="flex flex-wrap items-center justify-center md:justify-start gap-1.5 sm:gap-2"
        >
          {primaryGenre && (
            <button
              type="button"
              data-no-swipe="true"
              onClick={() => handleGenreClick(primaryGenre)}
              title={
                isVirtualShelf
                  ? 'Return to Reading Room'
                  : `Filter shelf by ${primaryGenre}`
              }
              className="inline-flex min-h-[28px] items-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Badge
                variant="genre"
                className="uppercase min-h-[28px] px-2.5 py-1"
              >
                {primaryGenre}
              </Badge>
            </button>
          )}
          {book.subgenres?.map((sg, idx) => (
            <button
              key={`${sg}-${idx}`}
              type="button"
              data-no-swipe="true"
              onClick={() => handleGenreClick(book.primaryGenre || '', sg)}
              title={
                isVirtualShelf
                  ? 'Return to Reading Room'
                  : `Filter shelf by ${sg}`
              }
              className="inline-flex min-h-[28px] items-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Badge
                variant="subgenre"
                className="cursor-pointer min-h-[28px] px-2.5 py-1"
              >
                {sg}
              </Badge>
            </button>
          ))}
          {seriesLabel && (
            <button
              type="button"
              data-no-swipe="true"
              data-testid="book-series-filter-chip"
              onClick={() => handleSeriesClick(seriesLabel)}
              title={`Find all books in ${seriesLabel}`}
              className="inline-flex min-h-[28px] items-center gap-1.5 rounded-md border border-tertiary/30 bg-tertiary/10 px-2.5 py-1 font-label-caps text-label-caps uppercase text-tertiary hover:bg-tertiary/18 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <BookMarked className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span>{seriesLabel}</span>
            </button>
          )}
        </div>
      )}

      {/* Monograph Display Title, Interactive Author Byline & Edit Action */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 sm:gap-4">
        <div className="min-w-0 flex-1 break-words space-y-1.5">
          <h1 className="font-display text-2xl sm:text-4xl lg:text-[42px] font-bold tracking-tight text-on-surface leading-[1.12] [text-wrap:balance]">
            {toTitleCase(book.title)}
          </h1>

          <div className="flex flex-col md:flex-row md:flex-wrap items-center md:items-baseline justify-center md:justify-start gap-x-3 gap-y-1">
            <h2 className="font-sans text-base sm:text-xl font-medium text-on-surface-variant">
              by{' '}
              {hasRealAuthor && libraryId ? (
                <button
                  type="button"
                  data-no-swipe="true"
                  data-testid="book-author-filter-link"
                  onClick={handleAuthorClick}
                  title={`View books by ${toTitleCase(book.author)}`}
                  className="text-on-surface font-semibold underline decoration-outline-variant/80 underline-offset-4 hover:text-tertiary hover:decoration-tertiary transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-xs"
                >
                  {toTitleCase(book.author)}
                </button>
              ) : (
                <span className="text-on-surface font-semibold">
                  {toTitleCase(book.author)}
                </span>
              )}
            </h2>

            {vitalItems.length > 0 && (
              <p
                data-testid="book-vitals-ribbon"
                className="font-mono tabular-nums text-xs text-on-surface-variant flex flex-wrap items-center justify-center md:justify-start gap-x-2 gap-y-0.5"
              >
                {vitalItems.map((item, idx) => (
                  <span key={item} className="inline-flex items-center gap-2">
                    {idx > 0 && (
                      <span aria-hidden="true" className="text-outline">
                        ·
                      </span>
                    )}
                    <span>{item}</span>
                  </span>
                ))}
              </p>
            )}
          </div>
        </div>

        {canEdit && (
          <div className="flex justify-center sm:justify-end shrink-0 pt-1 sm:pt-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-no-swipe="true"
              disabled={!isOnline}
              title={!isOnline ? 'Unavailable while offline' : undefined}
              onClick={() => isOnline && onEdit()}
              className="inline-flex items-center justify-center gap-2 h-9 px-3.5 rounded-lg bg-surface/80"
            >
              <Edit2 size={14} aria-hidden="true" />
              <span>Edit Details</span>
            </Button>
          </div>
        )}
      </div>
    </header>
  );
}
