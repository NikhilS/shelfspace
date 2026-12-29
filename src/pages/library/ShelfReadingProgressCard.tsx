import {useMemo} from 'react';
import {useNavigate} from 'react-router-dom';
import {Layers, ArrowRight} from 'lucide-react';
import {Button} from '../../components/ui/button';
import type {Book} from '../../types';
import type {BookStatusFilter} from '../../hooks/useBookFilters';

export interface ShelfReadingProgressCardProps {
  books: Book[];
  libraryId: string;
  onSelectStatus: (status: BookStatusFilter) => void;
}

export function ShelfReadingProgressCard({
  books,
  libraryId,
  onSelectStatus,
}: ShelfReadingProgressCardProps) {
  const navigate = useNavigate();

  const counts = useMemo(() => {
    let finished = 0;
    let reading = 0;
    let wantToRead = 0;
    let abandoned = 0;
    let unread = 0;

    for (const book of books) {
      const status = book.readingStatus || 'unset';
      if (status === 'finished') {
        finished += 1;
      } else if (status === 'reading') {
        reading += 1;
      } else if (status === 'want_to_read') {
        wantToRead += 1;
      } else if (status === 'abandoned') {
        abandoned += 1;
      } else {
        unread += 1;
      }
    }

    const total = books.length;
    const readPct = total > 0 ? Math.round((finished / total) * 100) : 0;
    const finishedWidth = total > 0 ? (finished / total) * 100 : 0;
    const readingWidth = total > 0 ? (reading / total) * 100 : 0;
    const wantWidth = total > 0 ? (wantToRead / total) * 100 : 0;

    return {
      total,
      finished,
      reading,
      wantToRead,
      abandoned,
      unread,
      readPct,
      finishedWidth,
      readingWidth,
      wantWidth,
    };
  }, [books]);

  if (counts.total === 0) {
    return null;
  }

  const pills: Array<{
    status: Exclude<BookStatusFilter, ''>;
    label: string;
    count: number;
    dotClass: string;
  }> = [
    {
      status: 'finished',
      label: 'Read',
      count: counts.finished,
      dotClass: 'bg-primary',
    },
    {
      status: 'reading',
      label: 'Reading',
      count: counts.reading,
      dotClass: 'bg-tertiary',
    },
    {
      status: 'want_to_read',
      label: 'Want to Read',
      count: counts.wantToRead,
      dotClass: 'bg-tertiary/45',
    },
    {
      status: 'unread',
      label: 'Unread',
      count: counts.unread,
      dotClass: 'bg-outline-variant',
    },
  ];

  return (
    <section
      aria-label="Shelf reading progress"
      data-testid="shelf-reading-progress-card"
      className="bento-card p-4 sm:p-5 space-y-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
          <span className="metadata-eyebrow">Shelf Reading Ledger</span>
          <span className="font-mono tabular-nums text-xs text-on-surface-variant">
            <strong className="text-on-surface font-semibold">
              {counts.readPct}%
            </strong>{' '}
            read ({counts.finished} of {counts.total})
          </span>
        </div>

        {counts.unread > 0 && libraryId && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-testid="shelf-progress-swipe-unread"
            title="Quickly flip through unread books on this shelf to mark what you have read"
            onClick={() =>
              void navigate(`/library/${encodeURIComponent(libraryId)}/swipe`)
            }
            className="min-h-[30px] px-2.5 rounded-lg font-sans text-xs font-semibold text-tertiary bg-tertiary/8 hover:text-tertiary hover:bg-tertiary/14 border border-tertiary/20 gap-1.5"
          >
            <Layers className="w-3.5 h-3.5 shrink-0" />
            <span>Have You Read It?</span>
            <ArrowRight className="w-3.5 h-3.5 shrink-0" />
          </Button>
        )}
      </div>

      {/* Segmented Archival Progress Bar */}
      <div
        role="progressbar"
        aria-label="Percentage of shelf read"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={counts.readPct}
        className="w-full h-2 rounded-full bg-surface-container-highest/80 overflow-hidden flex"
      >
        {counts.finishedWidth > 0 && (
          <div
            style={{width: `${counts.finishedWidth}%`}}
            className="h-full bg-primary transition-all duration-300"
          />
        )}
        {counts.readingWidth > 0 && (
          <div
            style={{width: `${counts.readingWidth}%`}}
            className="h-full bg-tertiary transition-all duration-300"
          />
        )}
        {counts.wantWidth > 0 && (
          <div
            style={{width: `${counts.wantWidth}%`}}
            className="h-full bg-tertiary/40 transition-all duration-300"
          />
        )}
      </div>

      {/* Interactive Status Filter Pills */}
      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        {pills.map(pill => (
          <button
            key={pill.status}
            type="button"
            data-testid={`shelf-ledger-pill-${pill.status}`}
            onClick={() => onSelectStatus(pill.status)}
            className="inline-flex items-center gap-1.5 px-3 min-h-[32px] rounded-lg bg-surface-container-low hover:bg-surface-container border border-outline-variant/50 hover:border-outline-variant text-xs font-sans text-on-surface-variant hover:text-on-surface transition-colors cursor-pointer"
          >
            <span
              aria-hidden="true"
              className={`w-2 h-2 rounded-full shrink-0 ${pill.dotClass}`}
            />
            <span>{pill.label}</span>
            <strong className="font-mono tabular-nums text-on-surface font-semibold">
              {pill.count}
            </strong>
          </button>
        ))}
      </div>
    </section>
  );
}
