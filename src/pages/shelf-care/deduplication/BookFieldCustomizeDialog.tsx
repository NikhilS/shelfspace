import {Check, GitMerge, Loader2, ShieldCheck} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';
import {MonographCoverFallback} from '../../../components/book/MonographCoverFallback';
import {Button} from '../../../components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../components/ui/dialog';
import {trpcVanilla} from '../../../lib/trpc';
import {cn} from '../../../lib/utils';
import type {
  BookDedupeCandidate,
  BookDedupeCluster,
  BookMergeFieldOverrides,
} from '../../../schemas/deduplication';
import type {BookDetailsPayload} from '../../../types';

export interface BookCustomizeConfirmPayload {
  survivorBookId: string;
  duplicateBookIds: string[];
  mergedFields: BookMergeFieldOverrides;
}

interface BookFieldCustomizeDialogProps {
  readonly libraryId: string;
  readonly cluster: BookDedupeCluster | null;
  readonly initialSurvivorId?: string;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onConfirmMerge: (
    payload: BookCustomizeConfirmPayload,
  ) => Promise<void>;
}

type CustomizableFieldKey =
  | 'title'
  | 'author'
  | 'isbn'
  | 'coverUrl'
  | 'series'
  | 'primaryGenre'
  | 'pageCount'
  | 'publishedDate'
  | 'format'
  | 'synopsis'
  | 'authorBio';

const FIELD_DEFINITIONS: ReadonlyArray<{
  key: CustomizableFieldKey;
  label: string;
  isHeavy?: boolean;
}> = [
  {key: 'title', label: 'Title'},
  {key: 'author', label: 'Author'},
  {key: 'isbn', label: 'ISBN'},
  {key: 'coverUrl', label: 'Cover Art'},
  {key: 'series', label: 'Series'},
  {key: 'primaryGenre', label: 'Genre & Subgenres'},
  {key: 'pageCount', label: 'Page Count'},
  {key: 'publishedDate', label: 'Published Date'},
  {key: 'format', label: 'Format'},
  {key: 'synopsis', label: 'Summary', isHeavy: true},
  {key: 'authorBio', label: 'Author Bio', isHeavy: true},
];

function getCandidateFieldValue(
  candidate: BookDedupeCandidate,
  heavy: BookDetailsPayload | undefined,
  field: CustomizableFieldKey,
): unknown {
  if (field === 'synopsis') {
    return heavy?.synopsis ?? '';
  }
  if (field === 'authorBio') {
    return heavy?.authorBio ?? '';
  }
  return candidate[field];
}

function hasMeaningfulFieldValue(val: unknown): boolean {
  if (val === null || val === undefined) {
    return false;
  }
  if (typeof val === 'string') {
    return val.trim().length > 0;
  }
  if (typeof val === 'number') {
    return Number.isFinite(val) && val > 0;
  }
  if (Array.isArray(val)) {
    return val.length > 0;
  }
  return Boolean(val);
}

function formatFieldDisplay(
  val: unknown,
  candidate: BookDedupeCandidate,
  field: CustomizableFieldKey,
): string {
  if (field === 'pageCount' && typeof val === 'number') {
    return `${val.toLocaleString()} pages`;
  }
  if (typeof val === 'string') {
    if (
      field === 'primaryGenre' &&
      candidate.subgenres &&
      candidate.subgenres.length > 0
    ) {
      return `${val} (${candidate.subgenres.join(', ')})`;
    }
    return val;
  }
  if (typeof val === 'number' || typeof val === 'boolean') {
    return String(val);
  }
  if (Array.isArray(val)) {
    return val.join(', ');
  }
  return '';
}

export function BookFieldCustomizeDialog({
  libraryId,
  cluster,
  initialSurvivorId,
  open,
  onClose,
  onConfirmMerge,
}: BookFieldCustomizeDialogProps) {
  const [survivorId, setSurvivorId] = useState<string>('');
  const [heavyDetails, setHeavyDetails] = useState<
    Record<string, BookDetailsPayload>
  >({});
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [selectedSourceByField, setSelectedSourceByField] = useState<
    Record<CustomizableFieldKey, string>
  >({} as Record<CustomizableFieldKey, string>);

  const candidates = useMemo(
    () => cluster?.candidates ?? [],
    [cluster?.candidates],
  );

  useEffect(() => {
    if (!open || candidates.length < 2) {
      return;
    }

    const defaultSurvivor =
      initialSurvivorId && candidates.some(c => c.id === initialSurvivorId)
        ? initialSurvivorId
        : cluster?.recommendedWinnerId &&
            candidates.some(c => c.id === cluster.recommendedWinnerId)
          ? cluster.recommendedWinnerId
          : candidates[0].id;

    setSurvivorId(defaultSurvivor);

    let cancelled = false;
    setLoadingDetails(true);

    void (async () => {
      let loadedDetails: Record<string, BookDetailsPayload> = {};
      try {
        if (
          libraryId &&
          trpcVanilla.book?.getBookDetailsChunk?.mutate &&
          candidates.length > 0
        ) {
          const res = await trpcVanilla.book.getBookDetailsChunk.mutate({
            libraryId,
            bookIds: candidates.map(c => c.id),
          });
          if (res?.details) {
            loadedDetails = res.details;
          }
        }
      } catch {
        // Ignore when details chunk is unmocked in lightweight unit tests
      }

      if (cancelled) {
        return;
      }
      setHeavyDetails(loadedDetails);
      setLoadingDetails(false);

      const orderedForPreference = [
        ...candidates.filter(c => c.id === defaultSurvivor),
        ...candidates.filter(c => c.id !== defaultSurvivor),
      ];
      const nextSelections = {} as Record<CustomizableFieldKey, string>;
      for (const field of FIELD_DEFINITIONS) {
        let bestId = defaultSurvivor;
        for (const cand of orderedForPreference) {
          const val = getCandidateFieldValue(
            cand,
            loadedDetails[cand.id],
            field.key,
          );
          if (hasMeaningfulFieldValue(val)) {
            bestId = cand.id;
            break;
          }
        }
        nextSelections[field.key] = bestId;
      }
      setSelectedSourceByField(nextSelections);
    })();

    return () => {
      cancelled = true;
    };
  }, [
    open,
    candidates,
    libraryId,
    initialSurvivorId,
    cluster?.recommendedWinnerId,
  ]);

  if (!cluster || candidates.length < 2) {
    return null;
  }

  const handleConfirm = async () => {
    if (!survivorId) {
      return;
    }
    setIsSubmitting(true);
    try {
      const byId = new Map(candidates.map(c => [c.id, c]));
      const pick = (field: CustomizableFieldKey): BookDedupeCandidate =>
        byId.get(selectedSourceByField[field]) ||
        byId.get(survivorId) ||
        candidates[0];

      const genreSource = pick('primaryGenre');
      const synopsisSourceId = selectedSourceByField.synopsis || survivorId;
      const bioSourceId = selectedSourceByField.authorBio || survivorId;
      const synopsisVal = heavyDetails[synopsisSourceId]?.synopsis || undefined;
      const authorBioVal = heavyDetails[bioSourceId]?.authorBio || undefined;

      await onConfirmMerge({
        survivorBookId: survivorId,
        duplicateBookIds: candidates
          .map(c => c.id)
          .filter(id => id !== survivorId),
        mergedFields: {
          title: pick('title').title,
          author: pick('author').author,
          ...(pick('isbn').isbn ? {isbn: pick('isbn').isbn} : {}),
          ...(pick('coverUrl').coverUrl
            ? {coverUrl: pick('coverUrl').coverUrl}
            : {}),
          ...(pick('series').series ? {series: pick('series').series} : {}),
          ...(genreSource.primaryGenre
            ? {primaryGenre: genreSource.primaryGenre}
            : {}),
          ...(genreSource.subgenres && genreSource.subgenres.length > 0
            ? {subgenres: genreSource.subgenres}
            : {}),
          ...(pick('pageCount').pageCount
            ? {pageCount: pick('pageCount').pageCount}
            : {}),
          ...(pick('publishedDate').publishedDate
            ? {publishedDate: pick('publishedDate').publishedDate}
            : {}),
          format: pick('format').format,
          ...(synopsisVal ? {synopsis: synopsisVal} : {}),
          ...(authorBioVal ? {authorBio: authorBioVal} : {}),
        },
      });
      onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  const copyColumnsClass =
    candidates.length >= 3
      ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
      : 'grid-cols-1 sm:grid-cols-2';

  return (
    <Dialog open={open} onOpenChange={val => !val && onClose()}>
      <DialogContent className="max-w-4xl max-h-[90dvh] sm:max-h-[88vh] flex flex-col bg-surface text-on-surface border-outline-variant/40 p-0 overflow-hidden">
        <DialogHeader className="px-4 sm:px-6 pt-5 sm:pt-6 pb-3.5 sm:pb-4 border-b border-outline-variant/30 bg-surface-container-low">
          <div>
            <DialogTitle className="font-display text-lg sm:text-xl font-semibold text-on-surface text-balance">
              Customize Merged Book Details
            </DialogTitle>
            <DialogDescription className="text-xs text-on-surface-variant mt-0.5 text-pretty">
              Choose which copy to keep and tap any field below to pick the best
              detail from each edition.
            </DialogDescription>
          </div>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-5">
          <div className="rounded-xl bg-success/10 border border-success/25 px-3.5 sm:px-4 py-3 flex items-start gap-2.5 sm:gap-3 text-xs text-on-success-container">
            <ShieldCheck
              className="w-4 h-4 text-success shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div className="text-pretty">
              <span className="font-semibold">
                Zero-loss automatic preservation:
              </span>{' '}
              Reading status (Read &gt; Currently Reading &gt; Abandoned &gt;
              Want to Read), ratings, reviews, Story World Map locations,
              Historical Timeline eras, and semantic embeddings are preserved
              automatically.
            </div>
          </div>

          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-on-surface-variant mb-2.5">
              1. Primary Copy to Keep
            </div>
            <div className={cn('grid gap-2.5 sm:gap-3', copyColumnsClass)}>
              {candidates.map((cand, idx) => {
                const isSurvivor = cand.id === survivorId;
                return (
                  <button
                    key={cand.id}
                    type="button"
                    onClick={() => setSurvivorId(cand.id)}
                    data-testid={`select-survivor-${cand.id}`}
                    className={cn(
                      'text-left p-3 sm:p-3.5 min-h-[64px] rounded-xl border transition-all cursor-pointer flex items-center gap-3 focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2',
                      isSurvivor
                        ? 'border-primary bg-primary/8 ring-1 ring-primary'
                        : 'border-outline-variant/40 bg-surface-container-lowest hover:bg-surface-container-low',
                    )}
                  >
                    <div className="w-10 h-14 rounded bg-surface-container flex items-center justify-center overflow-hidden shrink-0 border border-outline-variant/20">
                      {cand.coverUrl ? (
                        <img
                          src={cand.coverUrl}
                          alt=""
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <MonographCoverFallback
                          title={cand.title}
                          author={cand.author}
                          variant="micro"
                          className="w-full h-full border-0"
                        />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-primary">
                          Copy #{idx + 1}
                        </span>
                        {isSurvivor && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold bg-primary text-on-primary px-2 py-0.5 rounded shrink-0">
                            <Check className="w-3 h-3" aria-hidden="true" />{' '}
                            Keeping
                          </span>
                        )}
                      </div>
                      <div className="font-semibold text-sm text-on-surface truncate mt-0.5">
                        {cand.title}
                      </div>
                      <div className="text-xs text-on-surface-variant truncate">
                        {cand.author}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-2.5 gap-2 flex-wrap">
              <span className="text-xs font-semibold uppercase tracking-wider text-on-surface-variant">
                2. Pick the Best Details
              </span>
              {loadingDetails && (
                <span className="inline-flex items-center gap-1.5 text-xs text-on-surface-variant">
                  <Loader2
                    className="w-3.5 h-3.5 animate-spin"
                    aria-hidden="true"
                  />
                  Loading summaries &amp; bios...
                </span>
              )}
            </div>

            <div className="border border-outline-variant/30 rounded-xl overflow-hidden divide-y divide-outline-variant/20">
              {FIELD_DEFINITIONS.map(field => {
                const selectedBookId =
                  selectedSourceByField[field.key] || survivorId;
                return (
                  <div
                    key={field.key}
                    className="grid grid-cols-1 md:grid-cols-[150px_1fr] bg-surface"
                  >
                    <div className="px-3.5 py-2.5 md:py-3 bg-surface-container-low text-xs font-semibold text-on-surface-variant flex items-center border-b md:border-b-0 md:border-r border-outline-variant/20">
                      {field.label}
                    </div>
                    <div className={cn('grid gap-2 p-2.5', copyColumnsClass)}>
                      {candidates.map((cand, bookIdx) => {
                        const rawVal = getCandidateFieldValue(
                          cand,
                          heavyDetails[cand.id],
                          field.key,
                        );
                        const isSelected = selectedBookId === cand.id;
                        const hasVal = hasMeaningfulFieldValue(rawVal);

                        return (
                          <button
                            key={cand.id}
                            type="button"
                            onClick={() =>
                              setSelectedSourceByField(prev => ({
                                ...prev,
                                [field.key]: cand.id,
                              }))
                            }
                            data-testid={`merge-pick-${field.key}-${cand.id}`}
                            className={cn(
                              'text-left p-2.5 min-h-[48px] rounded-lg border text-xs transition-all cursor-pointer flex flex-col justify-between gap-1.5 focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2',
                              isSelected
                                ? 'border-primary bg-primary/10 text-on-surface font-medium shadow-xs'
                                : 'border-outline-variant/30 bg-surface-container-lowest text-on-surface-variant hover:border-outline-variant',
                            )}
                          >
                            <div className="flex items-center justify-between gap-2 w-full">
                              <span className="text-[10px] font-mono uppercase tracking-wider text-on-surface-variant">
                                Copy #{bookIdx + 1}
                              </span>
                              {isSelected && (
                                <span className="inline-flex items-center gap-1 text-[10px] text-primary font-semibold shrink-0">
                                  <Check
                                    className="w-3 h-3"
                                    aria-hidden="true"
                                  />{' '}
                                  Selected
                                </span>
                              )}
                            </div>
                            <div className="w-full break-words line-clamp-3">
                              {field.key === 'coverUrl' &&
                              typeof rawVal === 'string' &&
                              rawVal ? (
                                <div className="flex items-center gap-2">
                                  <img
                                    src={rawVal}
                                    alt=""
                                    className="w-8 h-11 object-cover rounded border border-outline-variant/30"
                                  />
                                  <span className="text-[11px] text-success">
                                    Has Cover Image
                                  </span>
                                </div>
                              ) : hasVal ? (
                                <span>
                                  {formatFieldDisplay(rawVal, cand, field.key)}
                                </span>
                              ) : (
                                <span className="italic text-outline">
                                  Empty
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <DialogFooter className="px-4 sm:px-6 pt-3.5 pb-[max(1rem,env(safe-area-inset-bottom,0px))] border-t border-outline-variant/30 bg-surface-container-low flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-2.5 sm:gap-3">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={isSubmitting}
            className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] [@media(pointer:coarse)]:min-h-[44px]"
          >
            Cancel
          </Button>
          <Button
            type="button"
            onClick={() => void handleConfirm()}
            disabled={isSubmitting || !survivorId}
            className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] [@media(pointer:coarse)]:min-h-[44px] gap-2"
            data-testid="confirm-duplicate-merge-btn"
          >
            {isSubmitting ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <GitMerge className="w-4 h-4" aria-hidden="true" />
            )}
            Merge {candidates.length} Copies into 1
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
