import {useEffect, useRef, useState} from 'react';
import {Check, Copy} from 'lucide-react';
import {toast} from 'sonner';
import {formatShortDate} from '../../lib/date';
import {cn} from '../../lib/utils';
import type {Book, FirestoreDate} from '../../types';

export interface EditionColophonProps {
  book: Book;
  libraryId: string;
  libraryName?: string;
  className?: string;
}

const SOURCE_LABELS: Record<string, string> = {
  google_books: 'Google Books',
  googlebooks: 'Google Books',
  open_library: 'Open Library',
  openlibrary: 'Open Library',
  hardcover: 'Hardcover',
  apple_books: 'Apple Books',
  itunes: 'Apple Books',
  gemini: 'Gemini AI',
  ai: 'Gemini AI',
  vision_scan: 'Shelf Scan',
  photo: 'Shelf Scan',
  isbn_scan: 'Barcode Scan',
  manual: 'Manual Entry',
  csv: 'CSV Import',
  goodreads: 'Goodreads Import',
};

function formatCatalogSources(sources: string[] | undefined): string | null {
  if (!Array.isArray(sources) || sources.length === 0) {
    return null;
  }
  const normalized = Array.from(
    new Set(
      sources
        .map(raw => {
          const clean = raw.trim();
          if (!clean) {
            return '';
          }
          const lookup = clean.toLowerCase().replace(/[\s-]+/g, '_');
          return SOURCE_LABELS[lookup] || clean;
        })
        .filter(Boolean),
    ),
  );
  return normalized.length > 0 ? normalized.slice(0, 3).join(' · ') : null;
}

function formatAddedAtDate(addedAt: FirestoreDate | undefined): string | null {
  if (!addedAt) {
    return null;
  }
  if (typeof addedAt === 'string' || typeof addedAt === 'number') {
    const parsed = new Date(addedAt);
    return Number.isNaN(parsed.getTime()) ? null : formatShortDate(parsed);
  }
  if (addedAt instanceof Date) {
    return Number.isNaN(addedAt.getTime()) ? null : formatShortDate(addedAt);
  }
  if (typeof addedAt.toDate === 'function') {
    const parsed = addedAt.toDate();
    return Number.isNaN(parsed.getTime()) ? null : formatShortDate(parsed);
  }
  if (typeof addedAt.seconds === 'number') {
    const parsed = new Date(addedAt.seconds * 1000);
    return Number.isNaN(parsed.getTime()) ? null : formatShortDate(parsed);
  }
  return null;
}

/**
 * Quiet Tier-4 Edition & Catalog Colophon.
 * Renders accurate shelf name, publication, page count, format, copyable ISBN,
 * added date, and catalog provenance while gracefully omitting absent fields.
 */
export function EditionColophon({
  book,
  libraryId,
  libraryName,
  className,
}: EditionColophonProps) {
  const [copiedIsbn, setCopiedIsbn] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setCopiedIsbn(false);
  }, [book.id]);

  const isUnowned =
    libraryId.startsWith('virtual_') || book.ownershipStatus === 'unowned';
  const shelfDisplay = isUnowned
    ? 'Reading List (Un-owned)'
    : libraryName || 'Personal Library';

  const cleanIsbn = book.isbn?.trim() || '';
  const cleanPublished = book.publishedDate?.trim() || '';
  const pageCount =
    typeof book.pageCount === 'number' && book.pageCount > 0
      ? `${book.pageCount.toLocaleString()} pp`
      : null;
  const addedLabel = formatAddedAtDate(book.addedAt);
  const sourcesLabel = formatCatalogSources(book.sources);

  const handleCopyIsbn = async () => {
    if (!cleanIsbn) {
      return;
    }
    try {
      await navigator.clipboard.writeText(cleanIsbn);
      setCopiedIsbn(true);
      toast.success('ISBN copied');
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        setCopiedIsbn(false);
      }, 1800);
    } catch {
      toast.error('Could not copy ISBN');
    }
  };

  return (
    <aside
      data-testid="edition-colophon"
      aria-label="Edition and catalog details"
      className={cn(
        'rounded-xl border border-outline-variant/60 bg-surface-container-low/80 p-4 w-full text-xs font-sans space-y-2.5',
        className,
      )}
    >
      <h3 className="metadata-eyebrow text-[10px]">Edition &amp; Catalog</h3>

      <dl className="divide-y divide-outline-variant/45">
        <div className="py-2 first:pt-0 flex items-center justify-between gap-3">
          <dt className="text-on-surface-variant font-medium">Shelf</dt>
          <dd className="font-semibold text-on-surface text-right truncate max-w-[190px]">
            {shelfDisplay}
          </dd>
        </div>

        {cleanPublished && (
          <div className="py-2 flex items-center justify-between gap-3">
            <dt className="text-on-surface-variant font-medium">Published</dt>
            <dd className="font-mono tabular-nums font-medium text-on-surface text-right">
              {cleanPublished}
            </dd>
          </div>
        )}

        {pageCount && (
          <div className="py-2 flex items-center justify-between gap-3">
            <dt className="text-on-surface-variant font-medium">Length</dt>
            <dd className="font-mono tabular-nums font-medium text-on-surface text-right">
              {pageCount}
            </dd>
          </div>
        )}

        <div className="py-2 flex items-center justify-between gap-3">
          <dt className="text-on-surface-variant font-medium">Format</dt>
          <dd className="capitalize font-medium text-on-surface text-right">
            {book.format || 'Physical'}
          </dd>
        </div>

        {cleanIsbn && (
          <div className="py-2 flex items-center justify-between gap-2">
            <dt className="text-on-surface-variant font-medium">ISBN</dt>
            <dd className="flex items-center gap-1.5 min-w-0">
              <span className="font-mono tabular-nums font-medium text-on-surface truncate max-w-[145px]">
                {cleanIsbn}
              </span>
              <button
                type="button"
                data-no-swipe="true"
                data-testid="copy-isbn-btn"
                onClick={() => void handleCopyIsbn()}
                aria-label={`Copy ISBN ${cleanIsbn}`}
                title="Copy ISBN"
                className="inline-flex items-center justify-center w-6 h-6 rounded-md text-on-surface-variant hover:text-primary hover:bg-surface-container transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                {copiedIsbn ? (
                  <Check className="w-3.5 h-3.5 text-success" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </dd>
          </div>
        )}

        {addedLabel && (
          <div className="py-2 flex items-center justify-between gap-3">
            <dt className="text-on-surface-variant font-medium">Cataloged</dt>
            <dd className="font-mono tabular-nums text-on-surface-variant text-right">
              {addedLabel}
            </dd>
          </div>
        )}

        {sourcesLabel && (
          <div className="py-2 last:pb-0 flex items-center justify-between gap-3">
            <dt className="text-on-surface-variant font-medium shrink-0">
              Source
            </dt>
            <dd className="text-on-surface-variant text-right truncate max-w-[190px]">
              {sourcesLabel}
            </dd>
          </div>
        )}
      </dl>
    </aside>
  );
}
