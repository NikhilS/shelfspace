import {EyeOff, GitMerge, Loader2, Trash2} from 'lucide-react';
import {useState} from 'react';
import {MonographCoverFallback} from '../../components/book/MonographCoverFallback';
import {Badge} from '../../components/ui/badge';
import {Button} from '../../components/ui/button';
import {TidyShelfCheckIllustration} from '../../components/ui/empty-state-illustrations';
import {useCompactViewport} from '../../hooks/useCompactViewport';
import {formatFirestoreDate} from '../../lib/date';
import {type DuplicateGroupMetadata} from '../../lib/duplicateDetection';
import {type Book} from '../../types';
import {
  DuplicateMergeDialog,
  type DuplicateMergePayload,
} from './DuplicateMergeDialog';

interface DuplicateSectionProps {
  libraryId?: string;
  duplicates: Book[][];
  duplicateGroupsWithMeta?: DuplicateGroupMetadata[];
  processingIds: Set<string>;
  isCheckingDuplicates?: boolean;
  handleAllowDuplicateGroup: (group: Book[]) => Promise<void>;
  handleDelete: (id: string) => Promise<void>;
  handleMergeDuplicates?: (payload: DuplicateMergePayload) => Promise<void>;
}

function formatAddedAt(addedAt?: unknown): string {
  return formatFirestoreDate(addedAt);
}

function DuplicateCopyItem({
  book,
  isProcessing,
  onDelete,
}: {
  readonly book: Book;
  readonly isProcessing: boolean;
  readonly onDelete: (id: string) => Promise<void>;
}) {
  const hasSynopsis = Boolean(
    book.bookDetailsMetadata?.hasSynopsis ||
    book.enrichmentStatus?.synopsis === 'completed',
  );

  return (
    <div className="bg-surface-container-lowest border border-outline-variant/35 rounded-xl px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:border-outline-variant/60 transition-colors">
      <div className="flex items-start sm:items-center gap-3 min-w-0">
        <div className="w-9 h-13 sm:w-8 sm:h-11 rounded bg-surface-container border border-outline-variant/20 flex items-center justify-center overflow-hidden shrink-0">
          {book.coverUrl ? (
            <img
              src={book.coverUrl}
              alt=""
              className="w-full h-full object-cover"
              loading="lazy"
            />
          ) : (
            <MonographCoverFallback
              title={book.title}
              author={book.author}
              variant="micro"
              className="w-full h-full border-0"
            />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="font-sans font-semibold text-xs text-on-surface line-clamp-1 sm:max-w-[220px]">
              {book.title}
            </span>
            <Badge variant="format" size="sm">
              {book.format || 'Physical'}
            </Badge>
            {book.series && (
              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-surface-container text-on-surface-variant border border-outline-variant/30 truncate max-w-[140px]">
                {book.series}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 mt-1 text-[11px] text-on-surface-variant font-mono">
            {book.isbn && <span>ISBN: {book.isbn}</span>}
            {book.addedAt && <span>Added: {formatAddedAt(book.addedAt)}</span>}
            <span className="font-sans">
              Cover:{' '}
              <strong
                className={
                  book.coverUrl
                    ? 'text-success'
                    : 'text-on-surface-variant/60 font-normal'
                }
              >
                {book.coverUrl ? 'Yes' : 'No'}
              </strong>
            </span>
            <span className="font-sans">
              Summary:{' '}
              <strong
                className={
                  hasSynopsis
                    ? 'text-success'
                    : 'text-on-surface-variant/60 font-normal'
                }
              >
                {hasSynopsis ? 'Yes' : 'No'}
              </strong>
            </span>
          </div>
        </div>
      </div>

      <Button
        variant="ghost"
        size="sm"
        onClick={() => void onDelete(book.id)}
        disabled={isProcessing}
        className="w-full sm:w-auto min-h-[38px] sm:min-h-[32px] [@media(pointer:coarse)]:min-h-[44px] px-3 shrink-0 flex items-center justify-center gap-1.5 bg-error/5 text-error hover:bg-error hover:text-on-error border border-error/15 hover:border-error text-xs font-semibold transition-colors cursor-pointer"
      >
        {isProcessing ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        ) : (
          <Trash2 className="w-3.5 h-3.5" />
        )}
        <span>Remove Copy</span>
      </Button>
    </div>
  );
}

export function DuplicateSection({
  libraryId = '',
  duplicates,
  duplicateGroupsWithMeta,
  processingIds,
  isCheckingDuplicates = false,
  handleAllowDuplicateGroup,
  handleDelete,
  handleMergeDuplicates,
}: DuplicateSectionProps) {
  const isCompactViewport = useCompactViewport(767);
  const [mergingState, setMergingState] = useState<{
    books: Book[];
    preferredSurvivorId?: string;
  } | null>(null);

  return (
    <section className="bg-surface-container-low border border-outline-variant/30 rounded-2xl overflow-hidden shadow-sm flex flex-col">
      {/* Header */}
      <div className="p-4 sm:p-6 border-b border-outline-variant/30 bg-surface-container-low flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="text-lg sm:text-xl font-display font-semibold text-on-surface text-balance">
              Possible Duplicates
            </h2>
            {isCheckingDuplicates ? (
              <span
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-xs font-medium bg-primary/10 text-primary"
                data-testid="duplicate-scanning-badge"
              >
                <Loader2 className="w-3 h-3 animate-spin" />
                Scanning in background...
              </span>
            ) : (
              <span className="text-on-surface-variant font-sans text-xs font-semibold px-2.5 py-0.5 rounded-md bg-surface-container border border-outline-variant/30 tabular-nums">
                {duplicates.length}{' '}
                {duplicates.length === 1 ? 'group' : 'groups'} found
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-on-surface-variant font-sans mt-1 text-pretty">
            Compare matching books side-by-side to combine their details, remove
            extra copies, or keep both editions.
          </p>
        </div>
      </div>

      {/* Body */}
      {isCheckingDuplicates && duplicates.length === 0 ? (
        <div
          className="p-10 sm:p-12 text-center flex flex-col items-center justify-center gap-3 bg-surface"
          data-testid="duplicate-scanning-state"
        >
          <Loader2 className="w-7 h-7 text-primary animate-spin" />
          <div>
            <h3 className="font-sans text-base font-bold text-on-surface">
              Checking Your Shelves for Duplicates...
            </h3>
            <p className="font-sans text-xs text-on-surface-variant mt-1 max-w-md">
              Comparing titles, authors, and ISBNs in the background while you
              browse.
            </p>
          </div>
        </div>
      ) : duplicates.length === 0 ? (
        <div className="p-10 sm:p-12 text-center flex flex-col items-center justify-center gap-2 bg-surface">
          <TidyShelfCheckIllustration className="mb-1" />
          <h3 className="font-display text-lg font-semibold text-on-surface">
            All Tidy—No Duplicates Found
          </h3>
          <p className="font-sans text-sm text-on-surface-variant">
            Every book in this library looks unique.
          </p>
        </div>
      ) : isCompactViewport ? (
        <div
          data-testid="duplicates-mobile-list"
          className="bg-surface divide-y divide-outline-variant/30"
        >
          {duplicates.map((group, idx) => {
            const meta = duplicateGroupsWithMeta?.[idx];
            const primaryBook = group[0];
            return (
              <div
                key={meta?.groupKey || idx}
                className="p-4 flex flex-col gap-3"
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-mono uppercase tracking-wider text-on-surface-variant font-semibold">
                        Group {idx + 1}
                      </span>
                      <span className="text-xs text-outline">•</span>
                      <span className="text-[11px] font-medium text-on-surface-variant tabular-nums">
                        {group.length} copies
                      </span>
                    </div>
                    {meta && (
                      <span
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-primary/10 text-primary border border-primary/20"
                        data-testid={`duplicate-confidence-badge-${idx}`}
                      >
                        {meta.confidence}% Match • {meta.reason}
                      </span>
                    )}
                  </div>
                  <h3 className="font-display text-base font-semibold text-primary leading-snug">
                    {primaryBook.title}
                  </h3>
                  <p className="text-xs font-medium text-on-surface-variant mt-0.5">
                    by {primaryBook.author || 'Unknown Author'}
                  </p>
                </div>

                <div className="flex flex-col gap-2">
                  {group.map(b => (
                    <DuplicateCopyItem
                      key={b.id}
                      book={b}
                      isProcessing={processingIds.has(b.id)}
                      onDelete={handleDelete}
                    />
                  ))}
                </div>

                <div
                  className={
                    handleMergeDuplicates
                      ? 'grid grid-cols-2 gap-2 pt-1'
                      : 'flex pt-1'
                  }
                >
                  {handleMergeDuplicates && (
                    <Button
                      size="sm"
                      onClick={() =>
                        setMergingState({
                          books: group,
                          preferredSurvivorId: meta?.preferredSurvivorId,
                        })
                      }
                      data-testid={`open-merge-modal-btn-${idx}`}
                      className="w-full min-h-[42px] [@media(pointer:coarse)]:min-h-[44px] flex items-center justify-center gap-1.5 font-bold text-xs cursor-pointer"
                    >
                      <GitMerge className="w-3.5 h-3.5" />
                      Combine Copies
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void handleAllowDuplicateGroup(group)}
                    className="w-full min-h-[42px] [@media(pointer:coarse)]:min-h-[44px] flex items-center justify-center gap-1.5 border-outline-variant/60 text-on-surface hover:bg-surface-container font-bold text-xs cursor-pointer"
                  >
                    <EyeOff className="w-3.5 h-3.5" />
                    Keep Both
                    <span className="sr-only">Ignore</span>
                  </Button>
                </div>
              </div>
            );
          })}

          <div className="px-4 py-2.5 bg-surface-container-lowest text-xs text-on-surface-variant flex items-center justify-between gap-2">
            <span className="font-medium text-on-surface tabular-nums">
              {duplicates.length}{' '}
              {duplicates.length === 1 ? 'duplicate group' : 'duplicate groups'}{' '}
              to review
            </span>
          </div>
        </div>
      ) : (
        <div className="relative bg-surface overflow-hidden">
          <div
            tabIndex={0}
            role="region"
            aria-label="Possible duplicate groups"
            className="max-h-[540px] overflow-y-auto overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
          >
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 z-10 bg-surface-container-low border-b border-outline-variant/30 text-xs uppercase tracking-wider text-on-surface-variant font-semibold">
                <tr>
                  <th className="py-3 px-5 w-[260px] sm:w-[300px]">
                    Matching Book
                  </th>
                  <th className="py-3 px-5">Copies on Your Shelf</th>
                  <th className="py-3 px-5 w-[190px] text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/25 align-top">
                {duplicates.map((group, idx) => {
                  const meta = duplicateGroupsWithMeta?.[idx];
                  const primaryBook = group[0];
                  return (
                    <tr
                      key={meta?.groupKey || idx}
                      className="hover:bg-surface-container-lowest/60 transition-colors"
                    >
                      {/* Column 1: Group Summary & Confidence */}
                      <td className="py-4 px-5">
                        <span className="sr-only">
                          Group {idx + 1}: {primaryBook.title}
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
                          <span
                            className="text-[11px] font-mono uppercase tracking-wider text-on-surface-variant font-semibold"
                            aria-hidden="true"
                          >
                            Group {idx + 1}
                          </span>
                          <span className="text-xs text-outline">•</span>
                          <span className="text-[11px] font-medium text-on-surface-variant">
                            {group.length} editions
                          </span>
                        </div>
                        <h3
                          className="font-sans text-base font-bold text-primary leading-snug line-clamp-2"
                          aria-hidden="true"
                        >
                          {primaryBook.title}
                        </h3>
                        <p className="text-xs font-medium text-on-surface-variant mt-0.5">
                          by {primaryBook.author || 'Unknown Author'}
                        </p>
                        {meta && (
                          <div className="mt-2.5">
                            <span
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-primary/10 text-primary border border-primary/20"
                              data-testid={`duplicate-confidence-badge-${idx}`}
                            >
                              {meta.confidence}% Match • {meta.reason}
                            </span>
                          </div>
                        )}
                      </td>

                      {/* Column 2: Compact Copy Rows */}
                      <td className="py-4 px-5">
                        <div className="flex flex-col gap-2">
                          {group.map(b => (
                            <DuplicateCopyItem
                              key={b.id}
                              book={b}
                              isProcessing={processingIds.has(b.id)}
                              onDelete={handleDelete}
                            />
                          ))}
                        </div>
                      </td>

                      {/* Column 3: Group Resolution Actions */}
                      <td className="py-4 px-5 text-right">
                        <div className="flex flex-col gap-2 items-stretch sm:items-end">
                          {handleMergeDuplicates && (
                            <Button
                              size="sm"
                              onClick={() =>
                                setMergingState({
                                  books: group,
                                  preferredSurvivorId:
                                    meta?.preferredSurvivorId,
                                })
                              }
                              data-testid={`open-merge-modal-btn-${idx}`}
                              className="w-full sm:w-[156px] min-h-[36px] [@media(pointer:coarse)]:min-h-[44px] flex items-center justify-center gap-1.5 font-bold text-xs cursor-pointer"
                            >
                              <GitMerge className="w-3.5 h-3.5" />
                              Combine Copies
                            </Button>
                          )}
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              void handleAllowDuplicateGroup(group)
                            }
                            className="w-full sm:w-[156px] min-h-[36px] [@media(pointer:coarse)]:min-h-[44px] flex items-center justify-center gap-1.5 border-outline-variant/60 text-on-surface hover:bg-surface-container font-bold text-xs cursor-pointer"
                          >
                            <EyeOff className="w-3.5 h-3.5" />
                            Keep Both
                            <span className="sr-only">Ignore</span>
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="px-5 py-2.5 bg-surface-container-lowest border-t border-outline-variant/20 flex items-center justify-between text-xs text-on-surface-variant select-none">
            <span className="font-medium text-on-surface tabular-nums">
              {duplicates.length}{' '}
              {duplicates.length === 1 ? 'duplicate group' : 'duplicate groups'}{' '}
              requiring review
            </span>
            <span className="text-[11px] text-on-surface-variant">
              Use &ldquo;Combine Copies&rdquo; to merge details and reading
              history into one book
            </span>
          </div>
        </div>
      )}

      {handleMergeDuplicates && (
        <DuplicateMergeDialog
          libraryId={libraryId}
          group={mergingState?.books ?? null}
          preferredSurvivorId={mergingState?.preferredSurvivorId}
          open={Boolean(mergingState)}
          onClose={() => setMergingState(null)}
          onConfirmMerge={handleMergeDuplicates}
        />
      )}
    </section>
  );
}
