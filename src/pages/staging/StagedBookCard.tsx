import React, {useState} from 'react';
import {Link} from 'react-router-dom';
import {
  AlertTriangle,
  Check,
  ExternalLink,
  Pencil,
  RotateCcw,
  X,
} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Checkbox} from '@/components/ui/checkbox';
import {MonographCoverFallback} from '../../components/book/MonographCoverFallback';
import {cn, toTitleCase} from '../../lib/utils';
import type {StoredStagedBookDoc} from '../../types';

const READING_STATUS_DISPLAY: Record<string, string> = {
  want_to_read: 'Want to Read',
  reading: 'Currently Reading',
  finished: 'Read',
  abandoned: 'Abandoned',
};

const DUPLICATE_REASON_DISPLAY: Record<string, string> = {
  isbn: 'Exact ISBN match',
  title_author: 'Matching title & author',
  fuzzy_title: 'Similar title & author',
};

function extractYear(rawDate?: string | null): string | null {
  if (!rawDate) {
    return null;
  }
  const match = rawDate.trim().match(/\b(\d{4})\b/);
  return match ? match[1] : null;
}

function formatShortDate(iso?: string): string | null {
  if (!iso) {
    return null;
  }
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return parsed.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export interface StagedBookCardProps {
  libraryId: string;
  item: StoredStagedBookDoc;
  isSelected: boolean;
  isBusy: boolean;
  isOnline: boolean;
  onToggleSelect: (id: string, nextSelected: boolean) => void;
  onEdit: (item: StoredStagedBookDoc) => void;
  onApprove: (id: string) => void;
  onReject: (id: string) => void;
  onRestore: (id: string) => void;
}

export function StagedBookCard({
  libraryId,
  item,
  isSelected,
  isBusy,
  isOnline,
  onToggleSelect,
  onEdit,
  onApprove,
  onReject,
  onRestore,
}: StagedBookCardProps) {
  const [coverFailed, setCoverFailed] = useState(false);

  const isPending = item.status === 'pending';
  const isApproved = item.status === 'approved';
  const isRejected = item.status === 'rejected';
  const year = extractYear(item.publishedDate);
  const stagedDate = formatShortDate(item.createdAt);
  const resolvedDate = formatShortDate(item.resolvedAt || item.updatedAt);

  const metadataSegments: Array<{key: string; text: string; isMono?: boolean}> =
    [];

  if (year) {
    metadataSegments.push({key: 'year', text: year, isMono: true});
  }
  if (item.primaryGenre) {
    metadataSegments.push({key: 'genre', text: item.primaryGenre});
  }
  if (typeof item.pageCount === 'number' && item.pageCount > 0) {
    metadataSegments.push({
      key: 'pages',
      text: `${item.pageCount} pp.`,
      isMono: true,
    });
  }
  if (item.format) {
    metadataSegments.push({
      key: 'format',
      text: item.format === 'digital' ? 'Digital edition' : 'Physical edition',
    });
  }
  if (item.isbn) {
    metadataSegments.push({
      key: 'isbn',
      text: `ISBN ${item.isbn}`,
      isMono: true,
    });
  }
  if (
    item.targetReadingStatus &&
    item.targetReadingStatus !== 'unset' &&
    READING_STATUS_DISPLAY[item.targetReadingStatus]
  ) {
    metadataSegments.push({
      key: 'readingStatus',
      text: `Shelf: ${READING_STATUS_DISPLAY[item.targetReadingStatus]}`,
    });
  }
  if (item.enrichmentStatus === 'minimal') {
    metadataSegments.push({
      key: 'enrichment',
      text: 'Limited catalog details',
    });
  }

  const provenanceSegments: Array<{
    key: string;
    text: string;
    isMono?: boolean;
  }> = [];
  if (item.source === 'api') {
    provenanceSegments.push({key: 'source', text: 'Suggested via workflow'});
  } else if (item.stagedByName) {
    provenanceSegments.push({
      key: 'source',
      text: `Staged by ${item.stagedByName}`,
    });
  } else {
    provenanceSegments.push({key: 'source', text: 'Staged for review'});
  }

  if (stagedDate) {
    provenanceSegments.push({key: 'date', text: stagedDate, isMono: true});
  }
  if (item.sourceLabel) {
    provenanceSegments.push({
      key: 'note',
      text: item.sourceLabel,
    });
  }

  const showCoverImage = Boolean(item.coverUrl && !coverFailed);
  const duplicate = item.duplicateMatch;

  return (
    <article
      data-testid={`staged-book-card-${item.id}`}
      className={cn(
        'bg-surface rounded-xl border transition-colors p-4 sm:p-5 flex flex-col gap-3.5',
        isSelected
          ? 'border-primary/60 bg-primary/[0.02]'
          : 'border-outline-variant/60 hover:border-outline-variant',
      )}
    >
      <div className="flex items-start gap-3.5 sm:gap-4">
        {isPending && (
          <div className="pt-1 shrink-0">
            <Checkbox
              checked={isSelected}
              disabled={!isOnline || isBusy}
              onCheckedChange={checked =>
                onToggleSelect(item.id, checked === true)
              }
              aria-label={`Select ${item.title}`}
              data-testid={`select-staged-${item.id}`}
            />
          </div>
        )}

        {/* 2:3 Edition Cover */}
        <div className="w-16 h-24 sm:w-20 sm:h-[120px] rounded-md overflow-hidden shrink-0 bg-surface-container border border-outline-variant/50">
          {showCoverImage ? (
            <img
              src={item.coverUrl}
              alt={`Cover of ${item.title}`}
              referrerPolicy="no-referrer"
              loading="lazy"
              onError={() => setCoverFailed(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <MonographCoverFallback
              title={item.title}
              author={item.author}
              publishedYear={year}
              variant="compact"
              showTitleText={false}
              className="w-full h-full"
            />
          )}
        </div>

        {/* Core Bibliographic Details & Actions */}
        <div className="flex-1 min-w-0 flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3.5">
          <div className="min-w-0 space-y-1.5">
            {item.series && (
              <p className="font-sans text-xs font-medium text-primary truncate">
                {item.series}
              </p>
            )}

            <h3 className="font-serif text-base sm:text-lg font-semibold text-on-surface leading-snug break-words">
              {toTitleCase(item.title)}
            </h3>

            <p className="font-sans text-sm text-on-surface-variant">
              {item.author}
            </p>

            {/* Unboxed metadata row with typographic middle dots */}
            {metadataSegments.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 text-xs text-on-surface-variant/90 font-sans">
                {metadataSegments.map((seg, index) => (
                  <React.Fragment key={seg.key}>
                    {index > 0 && (
                      <span
                        aria-hidden="true"
                        className="text-on-surface-variant/50"
                      >
                        ·
                      </span>
                    )}
                    <span
                      className={cn(
                        seg.isMono && 'font-mono tabular-nums text-[11.5px]',
                      )}
                    >
                      {seg.text}
                    </span>
                  </React.Fragment>
                ))}
              </div>
            )}

            {/* Provenance & Staging Note row */}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-on-surface-variant/75 font-sans">
              {provenanceSegments.map((seg, index) => (
                <React.Fragment key={seg.key}>
                  {index > 0 && (
                    <span
                      aria-hidden="true"
                      className="text-on-surface-variant/45"
                    >
                      ·
                    </span>
                  )}
                  <span
                    className={cn(
                      seg.isMono && 'font-mono tabular-nums text-[11.5px]',
                      seg.key === 'note' && 'text-on-surface font-medium',
                    )}
                  >
                    {seg.text}
                  </span>
                </React.Fragment>
              ))}
            </div>

            {item.synopsis && (
              <p className="pt-1 font-sans text-xs text-on-surface-variant/85 leading-relaxed line-clamp-2 max-w-3xl">
                {item.synopsis}
              </p>
            )}
          </div>

          {/* Right Action Controls */}
          <div className="flex flex-wrap items-center gap-2 shrink-0 lg:pt-0.5">
            {isPending && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!isOnline || isBusy}
                  onClick={() => onEdit(item)}
                  data-testid={`edit-staged-${item.id}`}
                  className="h-9 px-3 rounded-lg text-xs font-sans font-semibold whitespace-nowrap shrink-0"
                >
                  <Pencil className="w-3.5 h-3.5 mr-1.5" />
                  <span>Edit</span>
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!isOnline || isBusy}
                  onClick={() => onReject(item.id)}
                  data-testid={`reject-staged-${item.id}`}
                  className="h-9 px-3 rounded-lg text-xs font-sans font-semibold text-on-surface-variant hover:text-error hover:border-error/40 whitespace-nowrap shrink-0"
                >
                  <X className="w-3.5 h-3.5 mr-1" />
                  <span>Reject</span>
                </Button>

                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  disabled={!isOnline || isBusy}
                  onClick={() => onApprove(item.id)}
                  data-testid={`approve-staged-${item.id}`}
                  className="h-9 px-3.5 rounded-lg text-xs font-sans font-semibold whitespace-nowrap shrink-0"
                >
                  <Check className="w-3.5 h-3.5 mr-1.5" />
                  <span>{duplicate ? 'Approve Anyway' : 'Approve'}</span>
                </Button>
              </>
            )}

            {isApproved && (
              <div className="flex items-center gap-3 text-xs font-sans">
                <span className="text-emerald-700 dark:text-emerald-400 font-semibold whitespace-nowrap">
                  Approved to shelf
                  {resolvedDate ? ` · ${resolvedDate}` : ''}
                </span>
                {item.promotedBookId && (
                  <Link
                    to={`/library/${libraryId}/book/${item.promotedBookId}`}
                    className="inline-flex items-center gap-1 font-semibold text-primary hover:underline whitespace-nowrap shrink-0"
                  >
                    <span>View on Shelf</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </Link>
                )}
              </div>
            )}

            {isRejected && (
              <div className="flex items-center gap-3 text-xs font-sans">
                <span className="text-on-surface-variant whitespace-nowrap">
                  Dismissed{resolvedDate ? ` · ${resolvedDate}` : ''}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!isOnline || isBusy}
                  onClick={() => onRestore(item.id)}
                  data-testid={`restore-staged-${item.id}`}
                  className="h-8 px-3 rounded-lg text-xs font-sans font-semibold whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5 mr-1.5" />
                  <span>Restore</span>
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Inline Possible Duplicate Comparison Panel (hairline all-around border, no thick left bar) */}
      {isPending && duplicate && (
        <div
          data-testid={`duplicate-warning-${item.id}`}
          className="rounded-lg border border-amber-600/25 bg-amber-500/[0.07] dark:bg-amber-500/[0.1] px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs font-sans"
        >
          <div className="flex items-start sm:items-center gap-2.5 min-w-0">
            <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
            <div className="min-w-0 text-on-surface">
              <span className="font-semibold text-amber-900 dark:text-amber-300">
                {duplicate.matchedEntityType === 'live_book'
                  ? 'Possible duplicate already on shelf'
                  : 'Matches another draft in queue'}
              </span>
              <span
                aria-hidden="true"
                className="mx-1.5 text-on-surface-variant/60"
              >
                ·
              </span>
              <span className="text-on-surface-variant">
                {DUPLICATE_REASON_DISPLAY[duplicate.matchReason] ||
                  'Similar edition'}{' '}
                with{' '}
                <span className="font-medium text-on-surface">
                  {toTitleCase(duplicate.matchedTitle)}
                </span>{' '}
                by {duplicate.matchedAuthor}
              </span>
            </div>
          </div>

          {duplicate.matchedEntityType === 'live_book' && (
            <Link
              to={`/library/${libraryId}/book/${duplicate.matchedBookId}`}
              className="inline-flex items-center gap-1 font-semibold text-amber-900 dark:text-amber-300 hover:underline whitespace-nowrap shrink-0 self-end sm:self-auto"
            >
              <span>Inspect Shelf Copy</span>
              <ExternalLink className="w-3 h-3" />
            </Link>
          )}
        </div>
      )}
    </article>
  );
}
