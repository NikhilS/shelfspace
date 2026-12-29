import {
  BookCopy,
  Check,
  EyeOff,
  GitMerge,
  Loader2,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UserCheck,
} from 'lucide-react';
import {useId, useState} from 'react';
import {MonographCoverFallback} from '../../../components/book/MonographCoverFallback';
import {Badge} from '../../../components/ui/badge';
import {Button} from '../../../components/ui/button';
import {formatFirestoreDate} from '../../../lib/date';
import {cn} from '../../../lib/utils';
import type {
  AuthorDedupeCandidate,
  BookDedupeCandidate,
  DedupeCluster,
} from '../../../schemas/deduplication';

export interface DedupeClusterCardProps {
  readonly cluster: DedupeCluster;
  readonly index: number;
  readonly isResolving: boolean;
  readonly processingBookIds: ReadonlySet<string>;
  readonly onResolveAuthor: (params: {
    clusterId: string;
    canonicalAuthor: string;
    variantAuthors: string[];
    bookIds: string[];
  }) => Promise<void>;
  readonly onResolveBook: (params: {
    clusterId: string;
    survivorBookId: string;
    duplicateBookIds: string[];
  }) => Promise<void>;
  readonly onOpenBookCustomize: (
    cluster: Extract<DedupeCluster, {kind: 'book'}>,
    selectedSurvivorId: string,
  ) => void;
  readonly onDismissCluster: (cluster: DedupeCluster) => Promise<void>;
  readonly onDeleteBookCopy?: (bookId: string) => Promise<void>;
}

const STATUS_DISPLAY_LABELS: Record<string, string> = {
  finished: 'Read',
  reading: 'Reading',
  abandoned: 'Abandoned',
  want_to_read: 'Want to Read',
};

function AuthorCandidateOption({
  candidate,
  radioId,
  groupName,
  isSelected,
  onSelect,
}: {
  readonly candidate: AuthorDedupeCandidate;
  readonly radioId: string;
  readonly groupName: string;
  readonly isSelected: boolean;
  readonly onSelect: () => void;
}) {
  return (
    <div className="relative">
      <input
        type="radio"
        id={radioId}
        name={groupName}
        value={candidate.id}
        checked={isSelected}
        onChange={onSelect}
        className="sr-only peer"
      />
      <label
        htmlFor={radioId}
        className={cn(
          'flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4 rounded-xl border px-3.5 py-3 min-h-[56px] cursor-pointer transition-all peer-focus-visible:outline-2 peer-focus-visible:outline-primary peer-focus-visible:outline-offset-2',
          isSelected
            ? 'border-primary bg-primary/8 ring-1 ring-primary/60'
            : 'border-outline-variant/40 bg-surface-container-lowest hover:border-outline-variant/80 hover:bg-surface-container-low/50',
        )}
      >
        <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
          <span
            aria-hidden="true"
            className={cn(
              'mt-0.5 sm:mt-0 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition-colors',
              isSelected
                ? 'border-primary bg-primary text-on-primary'
                : 'border-outline bg-surface',
            )}
          >
            {isSelected && <Check className="w-2.5 h-2.5 stroke-[3]" />}
          </span>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-display font-semibold text-sm sm:text-base text-on-surface">
                {candidate.rawName}
              </span>
              {candidate.isRecommended && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase tracking-wider bg-primary/12 text-primary border border-primary/25">
                  {candidate.isSynthesized ? 'Suggested Format' : 'Recommended'}
                </span>
              )}
              {!candidate.isSynthesized && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-mono tabular-nums bg-surface-container text-on-surface-variant border border-outline-variant/30">
                  {candidate.bookCount}{' '}
                  {candidate.bookCount === 1 ? 'book' : 'books'}
                </span>
              )}
              {candidate.hasAuthorBio && !candidate.isSynthesized && (
                <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-success/12 text-success">
                  Has Bio
                </span>
              )}
            </div>

            {candidate.sampleBooks.length > 0 && (
              <div className="flex items-center gap-2 mt-1.5 min-w-0">
                <div
                  className="flex items-center -space-x-1.5 shrink-0"
                  aria-hidden="true"
                >
                  {candidate.sampleBooks.slice(0, 3).map(sample => (
                    <div
                      key={sample.id}
                      className="w-5 h-7 rounded-xs bg-surface-container border border-outline-variant/40 overflow-hidden shadow-2xs"
                    >
                      {sample.coverUrl ? (
                        <img
                          src={sample.coverUrl}
                          alt=""
                          className="w-full h-full object-cover"
                          loading="lazy"
                        />
                      ) : (
                        <MonographCoverFallback
                          title={sample.title}
                          author={candidate.rawName}
                          variant="micro"
                          className="w-full h-full border-0"
                        />
                      )}
                    </div>
                  ))}
                </div>
                <span className="text-xs text-on-surface-variant truncate">
                  {candidate.isSynthesized
                    ? 'Standard bibliographic initial spacing'
                    : candidate.sampleBooks.map(s => s.title).join(' · ')}
                </span>
              </div>
            )}
          </div>
        </div>
      </label>
    </div>
  );
}

function BookCandidateOption({
  candidate,
  radioId,
  groupName,
  isSelected,
  isDeleting,
  onSelect,
  onDeleteCopy,
}: {
  readonly candidate: BookDedupeCandidate;
  readonly radioId: string;
  readonly groupName: string;
  readonly isSelected: boolean;
  readonly isDeleting: boolean;
  readonly onSelect: () => void;
  readonly onDeleteCopy?: (bookId: string) => Promise<void>;
}) {
  return (
    <div className="relative flex items-stretch gap-2">
      <div className="relative flex-1 min-w-0">
        <input
          type="radio"
          id={radioId}
          name={groupName}
          value={candidate.id}
          checked={isSelected}
          onChange={onSelect}
          className="sr-only peer"
        />
        <label
          htmlFor={radioId}
          className={cn(
            'flex items-start sm:items-center gap-3 rounded-xl border px-3.5 py-3 min-h-[64px] cursor-pointer transition-all peer-focus-visible:outline-2 peer-focus-visible:outline-primary peer-focus-visible:outline-offset-2',
            isSelected
              ? 'border-primary bg-primary/8 ring-1 ring-primary/60'
              : 'border-outline-variant/40 bg-surface-container-lowest hover:border-outline-variant/80 hover:bg-surface-container-low/50',
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              'mt-1 sm:mt-0 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition-colors',
              isSelected
                ? 'border-primary bg-primary text-on-primary'
                : 'border-outline bg-surface',
            )}
          >
            {isSelected && <Check className="w-2.5 h-2.5 stroke-[3]" />}
          </span>

          <div
            className="w-9 h-13 rounded bg-surface-container border border-outline-variant/25 flex items-center justify-center overflow-hidden shrink-0"
            aria-hidden="true"
          >
            {candidate.coverUrl ? (
              <img
                src={candidate.coverUrl}
                alt=""
                className="w-full h-full object-cover"
                loading="lazy"
              />
            ) : (
              <MonographCoverFallback
                title={candidate.title}
                author={candidate.author}
                variant="micro"
                className="w-full h-full border-0"
              />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="font-sans font-semibold text-xs sm:text-sm text-on-surface line-clamp-1">
                {candidate.title}
              </span>
              <Badge variant="format" size="sm">
                {candidate.format === 'digital' ? 'Digital' : 'Physical'}
              </Badge>
              {candidate.isRecommended && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase tracking-wider bg-primary/12 text-primary border border-primary/25">
                  Recommended
                </span>
              )}
              {candidate.readingStatus &&
                STATUS_DISPLAY_LABELS[candidate.readingStatus] && (
                  <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-secondary-container text-on-secondary-container">
                    {STATUS_DISPLAY_LABELS[candidate.readingStatus]}
                  </span>
                )}
            </div>

            <div className="text-xs text-on-surface-variant truncate mt-0.5">
              by {candidate.author || 'Unknown Author'}
              {candidate.series ? ` · ${candidate.series}` : ''}
            </div>

            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 mt-1 text-[11px] text-on-surface-variant font-mono">
              {candidate.isbn && <span>ISBN {candidate.isbn}</span>}
              {candidate.pageCount && <span>{candidate.pageCount}p</span>}
              {candidate.addedAt && (
                <span>Added {formatFirestoreDate(candidate.addedAt)}</span>
              )}
              <span className="font-sans">
                Cover:{' '}
                <strong
                  className={
                    candidate.hasCover
                      ? 'text-success'
                      : 'text-on-surface-variant font-normal'
                  }
                >
                  {candidate.hasCover ? 'Yes' : 'No'}
                </strong>
              </span>
              <span className="font-sans">
                Summary:{' '}
                <strong
                  className={
                    candidate.hasSynopsis
                      ? 'text-success'
                      : 'text-on-surface-variant font-normal'
                  }
                >
                  {candidate.hasSynopsis ? 'Yes' : 'No'}
                </strong>
              </span>
              {candidate.hasGeo && (
                <span className="font-sans text-success font-semibold">
                  Map
                </span>
              )}
            </div>
          </div>
        </label>
      </div>

      {onDeleteCopy && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => void onDeleteCopy(candidate.id)}
          disabled={isDeleting}
          aria-label={`Remove copy of ${candidate.title} (${candidate.isbn || candidate.format})`}
          className="min-w-[44px] min-h-[44px] self-center px-2.5 shrink-0 bg-error/6 text-error hover:bg-error hover:text-on-error border border-error/15 hover:border-error transition-colors cursor-pointer"
        >
          {isDeleting ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          <span className="sr-only">Remove Copy</span>
        </Button>
      )}
    </div>
  );
}

export function DedupeClusterCard({
  cluster,
  index,
  isResolving,
  processingBookIds,
  onResolveAuthor,
  onResolveBook,
  onOpenBookCustomize,
  onDismissCluster,
  onDeleteBookCopy,
}: DedupeClusterCardProps) {
  const baseId = useId();
  const [selectedWinnerId, setSelectedWinnerId] = useState<string>(
    cluster.recommendedWinnerId,
  );
  const [isCustomizingAuthor, setIsCustomizingAuthor] = useState(false);
  const [customAuthorValue, setCustomAuthorValue] = useState<string>(
    cluster.kind === 'author' ? cluster.recommendedCanonical : '',
  );

  // Keep selected winner valid if cluster candidates update
  const activeWinnerId = cluster.candidates.some(c => c.id === selectedWinnerId)
    ? selectedWinnerId
    : cluster.recommendedWinnerId;

  const isAuthor = cluster.kind === 'author';
  const headingTitle = isAuthor
    ? cluster.recommendedCanonical
    : cluster.candidates[0]?.title || 'Duplicate Book';

  const effectiveCanonicalAuthor = isAuthor
    ? isCustomizingAuthor && customAuthorValue.trim().length > 0
      ? customAuthorValue.trim()
      : activeWinnerId
    : '';

  const authorBooksToUpdateCount = isAuthor
    ? cluster.totalBooks -
      (cluster.candidates.find(
        c => !c.isSynthesized && c.rawName === effectiveCanonicalAuthor,
      )?.bookCount ?? 0)
    : 0;

  const handlePrimaryMerge = async () => {
    if (cluster.kind === 'author') {
      const targetName = effectiveCanonicalAuthor.trim();
      if (!targetName) {
        return;
      }
      const realVariants = cluster.candidates
        .filter(c => !c.isSynthesized)
        .map(c => c.rawName);
      const allBookIds = cluster.candidates.flatMap(c => c.bookIds);
      await onResolveAuthor({
        clusterId: cluster.id,
        canonicalAuthor: targetName,
        variantAuthors: realVariants,
        bookIds: allBookIds,
      });
      return;
    }

    const survivorId = activeWinnerId || cluster.recommendedWinnerId;
    const duplicateBookIds = cluster.candidates
      .map(c => c.id)
      .filter(id => id !== survivorId);
    await onResolveBook({
      clusterId: cluster.id,
      survivorBookId: survivorId,
      duplicateBookIds,
    });
  };

  const customInputId = `${baseId}-custom-author`;
  const radioGroupName = `${baseId}-winner`;

  return (
    <article
      data-testid={`dedupe-cluster-card-${cluster.kind}-${index}`}
      className="bg-surface border border-outline-variant/35 rounded-2xl p-4 sm:p-5 shadow-2xs flex flex-col gap-3.5 transition-colors hover:border-outline-variant/60"
    >
      {/* Unified Card Meta Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <span
            className={cn(
              'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[11px] font-semibold uppercase tracking-wider border',
              isAuthor
                ? 'bg-tertiary-container/45 text-on-tertiary-container border-tertiary/25'
                : 'bg-secondary-container/60 text-on-secondary-container border-outline-variant/40',
            )}
          >
            {isAuthor ? (
              <UserCheck className="w-3 h-3" aria-hidden="true" />
            ) : (
              <BookCopy className="w-3 h-3" aria-hidden="true" />
            )}
            {isAuthor ? 'Author Variants' : 'Duplicate Editions'}
          </span>

          <span className="text-xs font-mono text-on-surface-variant tabular-nums">
            {isAuthor
              ? `${cluster.candidates.filter(c => !c.isSynthesized).length} spellings · ${cluster.totalBooks} books`
              : `${cluster.candidates.length} copies`}
          </span>

          {cluster.kind === 'book' && cluster.isCrossFormat && (
            <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-warning/15 text-warning border border-warning/25">
              Physical + Digital
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {cluster.rescueSummary.map(bonus => (
            <span
              key={bonus}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-success/10 text-success border border-success/20"
            >
              <Sparkles className="w-3 h-3 shrink-0" aria-hidden="true" />
              {bonus}
            </span>
          ))}
          <span
            data-testid={`duplicate-confidence-badge-${index}`}
            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-semibold bg-primary/10 text-primary border border-primary/20 tabular-nums"
          >
            {cluster.confidence}% Match • {cluster.reason}
          </span>
        </div>
      </div>

      {/* Interactive Candidate Selection Radio Group */}
      <fieldset className="border-0 p-0 m-0 min-w-0">
        <legend className="sr-only">
          Choose winning canonical record for {headingTitle}
        </legend>
        <div className="flex flex-col gap-2">
          {cluster.kind === 'author'
            ? cluster.candidates.map((cand, cIdx) => (
                <AuthorCandidateOption
                  key={cand.id}
                  candidate={cand}
                  radioId={`${baseId}-opt-${cIdx}`}
                  groupName={radioGroupName}
                  isSelected={
                    !isCustomizingAuthor && activeWinnerId === cand.id
                  }
                  onSelect={() => {
                    setSelectedWinnerId(cand.id);
                    setCustomAuthorValue(cand.rawName);
                    setIsCustomizingAuthor(false);
                  }}
                />
              ))
            : cluster.candidates.map((cand, cIdx) => (
                <BookCandidateOption
                  key={cand.id}
                  candidate={cand}
                  radioId={`${baseId}-opt-${cIdx}`}
                  groupName={radioGroupName}
                  isSelected={activeWinnerId === cand.id}
                  isDeleting={processingBookIds.has(cand.id)}
                  onSelect={() => setSelectedWinnerId(cand.id)}
                  onDeleteCopy={onDeleteBookCopy}
                />
              ))}
        </div>
      </fieldset>

      {/* Progressive Disclosure: Inline Custom Author Spelling Input */}
      {cluster.kind === 'author' && isCustomizingAuthor && (
        <div className="rounded-xl bg-surface-container-low border border-outline-variant/40 p-3 flex flex-col gap-1.5">
          <label
            htmlFor={customInputId}
            className="text-xs font-semibold text-on-surface"
          >
            Custom canonical author spelling
          </label>
          <input
            id={customInputId}
            type="text"
            name="customCanonicalAuthor"
            value={customAuthorValue}
            maxLength={300}
            enterKeyHint="done"
            onChange={e => setCustomAuthorValue(e.target.value)}
            onKeyDown={e => {
              if (
                e.key === 'Enter' &&
                !e.nativeEvent.isComposing &&
                customAuthorValue.trim()
              ) {
                e.preventDefault();
                void handlePrimaryMerge();
              }
            }}
            data-testid={`custom-author-input-${index}`}
            className="w-full min-h-[48px] px-3.5 py-2 rounded-lg bg-surface border border-outline-variant text-base sm:text-sm font-sans text-on-surface focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-1"
          />
        </div>
      )}

      {/* Unified Footer Action Bar */}
      <div className="pt-1 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <Button
            type="button"
            size="sm"
            disabled={
              isResolving ||
              (cluster.kind === 'author' && !effectiveCanonicalAuthor.trim())
            }
            onClick={() => void handlePrimaryMerge()}
            data-testid={`primary-merge-btn-${index}`}
            className="min-h-[44px] sm:min-h-[38px] [@media(pointer:coarse)]:min-h-[44px] px-4 font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
          >
            {isResolving ? (
              <Loader2
                className="w-3.5 h-3.5 animate-spin"
                aria-hidden="true"
              />
            ) : (
              <GitMerge className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>
              {cluster.kind === 'author'
                ? `Merge into "${effectiveCanonicalAuthor}"${
                    authorBooksToUpdateCount > 0
                      ? ` (${authorBooksToUpdateCount} ${
                          authorBooksToUpdateCount === 1 ? 'book' : 'books'
                        })`
                      : ''
                  }`
                : `Merge ${cluster.candidates.length} Copies`}
            </span>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isResolving}
            aria-expanded={
              cluster.kind === 'author' ? isCustomizingAuthor : undefined
            }
            onClick={() => {
              if (cluster.kind === 'author') {
                setIsCustomizingAuthor(prev => {
                  const next = !prev;
                  if (next && !customAuthorValue.trim()) {
                    setCustomAuthorValue(activeWinnerId);
                  }
                  return next;
                });
              } else {
                onOpenBookCustomize(cluster, activeWinnerId);
              }
            }}
            data-testid={`customize-cluster-btn-${index}`}
            className="min-h-[44px] sm:min-h-[38px] [@media(pointer:coarse)]:min-h-[44px] px-3.5 border-outline-variant/60 text-on-surface hover:bg-surface-container font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {cluster.kind === 'author'
                ? isCustomizingAuthor
                  ? 'Hide Custom Spelling'
                  : 'Customize...'
                : 'Customize...'}
            </span>
          </Button>
        </div>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={isResolving}
          onClick={() => void onDismissCluster(cluster)}
          data-testid={`keep-separate-btn-${index}`}
          className="min-h-[44px] sm:min-h-[38px] [@media(pointer:coarse)]:min-h-[44px] px-3.5 text-on-surface-variant hover:text-on-surface hover:bg-surface-container font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Keep Separate</span>
        </Button>
      </div>
    </article>
  );
}
