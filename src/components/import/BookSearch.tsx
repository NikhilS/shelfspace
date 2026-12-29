import type React from 'react';
import {useState, useRef, useEffect, useCallback, useMemo} from 'react';
import {
  Loader2,
  BookPlus,
  Library as LibraryIcon,
  Globe,
  Check,
} from 'lucide-react';
import {
  type BookDetails,
  type TrackedShelfStatus,
  type UnifiedLibrarySearchMatch,
  type UnifiedExternalSearchMatch,
} from '../../types';
import {trpcVanilla} from '../../lib/trpc';
import {toast} from 'sonner';
import {
  toTitleCase,
  findExistingBookMatch,
  normalizeBookDetails,
} from '../../lib/utils';
import {normalizeIsbnForDedupe} from '../../lib/catalogNormalization';
import {Button} from '../ui/button';
import {SearchInput} from '../ui/search-input';
import {Badge} from '../ui/badge';
import {MagnifyingBookmarkIllustration} from '../ui/empty-state-illustrations';
import {MonographCoverFallback} from '../book/MonographCoverFallback';
import type {ExistingBookSummary} from '../../pages/add-book/useExistingBooks';

const STATUS_LABELS: Record<TrackedShelfStatus | 'unset', string> = {
  want_to_read: 'Want to Read',
  reading: 'Currently Reading',
  finished: 'Read',
  abandoned: 'Abandoned',
  unset: 'Library',
};

const CATALOG_SEARCH_DEBOUNCE_MS = 350;
const MIN_LOCAL_MATCH_CHARS = 2;
const MIN_DEBOUNCE_CATALOG_CHARS = 3;
const MAX_LOCAL_SHELF_MATCHES = 5;

export interface BookSearchProps {
  existingBooks: ReadonlyArray<ExistingBookSummary | BookDetails>;
  allowDuplicates?: boolean;
  onAdd: (book: BookDetails) => Promise<void>;
  mode?: 'library' | 'reading';
  destination?: 'shelf' | 'staging';
  targetStatus?: TrackedShelfStatus | 'unset';
  onTrackExisting?: (match: {
    libraryId: string;
    bookId: string;
    title: string;
  }) => Promise<void>;
  onOpenAdvanced?: () => void;
  onOpenManualEntry?: (draftQuery: string) => void;
  onQueryChange?: (query: string) => void;
  autoFocus?: boolean;
  initialQuery?: string;
}

function SearchResultCover({
  title,
  author,
  publishedYear,
  coverUrl,
  size = 'md',
}: {
  title: string;
  author?: string;
  publishedYear?: string;
  coverUrl?: string;
  size?: 'sm' | 'md';
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const sizeClass =
    size === 'sm' ? 'w-12 h-18 sm:w-14 sm:h-20' : 'w-14 h-21 sm:w-16 sm:h-24';

  if (coverUrl && failedUrl !== coverUrl) {
    return (
      <img
        src={coverUrl}
        alt={title}
        className={`${sizeClass} object-cover rounded-md shadow-2xs border border-outline-variant/40 shrink-0 bg-surface-container`}
        referrerPolicy="no-referrer"
        loading="lazy"
        onError={() => setFailedUrl(coverUrl)}
      />
    );
  }

  return (
    <MonographCoverFallback
      title={title}
      author={author}
      publishedYear={publishedYear}
      variant="compact"
      className={`${sizeClass} rounded-md shrink-0`}
    />
  );
}

function matchesLocalQuery(
  book: ExistingBookSummary | BookDetails,
  normalizedQuery: string,
  cleanQueryIsbn: string,
): boolean {
  if (cleanQueryIsbn.length >= 4) {
    const bookIsbn = normalizeIsbnForDedupe(book.isbn || '');
    if (bookIsbn.includes(cleanQueryIsbn)) {
      return true;
    }
  }
  const haystack = [book.title, book.author, book.series, book.isbn]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  const tokens = normalizedQuery.split(/\s+/).filter(Boolean);
  return tokens.length > 0 && tokens.every(token => haystack.includes(token));
}

export function BookSearch({
  existingBooks,
  allowDuplicates = false,
  onAdd,
  mode = 'library',
  destination = 'shelf',
  targetStatus = mode === 'reading' ? 'want_to_read' : 'unset',
  onTrackExisting,
  onOpenAdvanced,
  onOpenManualEntry,
  onQueryChange,
  autoFocus = false,
  initialQuery = '',
}: BookSearchProps) {
  const [searchQuery, setSearchQuery] = useState(() => initialQuery.trim());
  const [lastSearchedQuery, setLastSearchedQuery] = useState('');
  const [searchResults, setSearchResults] = useState<
    UnifiedExternalSearchMatch[]
  >([]);
  const [libraryMatches, setLibraryMatches] = useState<
    UnifiedLibrarySearchMatch[]
  >([]);
  const [isSearching, setIsSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [isAdding, setIsAdding] = useState<string | null>(null);
  const [trackedIds, setTrackedIds] = useState<Set<string>>(new Set());

  const searchAbortControllerRef = useRef<AbortController | null>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const autoSearchedQueryRef = useRef<string>('');
  const lastExecutedQueryRef = useRef<string>('');

  const clearDebounceTimer = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearDebounceTimer();
      searchAbortControllerRef.current?.abort();
    };
  }, [clearDebounceTimer]);

  const executeSearch = useCallback(
    async (rawQuery: string) => {
      const cleanQuery = rawQuery.trim();
      if (!cleanQuery) {
        return;
      }

      clearDebounceTimer();
      if (searchAbortControllerRef.current) {
        searchAbortControllerRef.current.abort();
      }
      const abortController = new AbortController();
      searchAbortControllerRef.current = abortController;

      lastExecutedQueryRef.current = cleanQuery;
      setIsSearching(true);
      setHasSearched(false);
      setLastSearchedQuery(cleanQuery);
      try {
        if (mode === 'reading') {
          const res = await trpcVanilla.catalog.search.query({
            query: cleanQuery,
            includeLibraries: true,
          });
          if (abortController.signal.aborted) {
            return;
          }
          setLibraryMatches(
            Array.isArray(res?.libraryMatches) ? res.libraryMatches : [],
          );
          setSearchResults(Array.isArray(res?.books) ? res.books : []);
        } else {
          const isIsbn = /^\d{9}[\dXx]$|^\d{13}$/.test(
            cleanQuery.replace(/[- ]/g, ''),
          );
          let books: BookDetails[] = [];
          if (isIsbn) {
            const isbnRes = await trpcVanilla.catalog.search.query({
              isbn: cleanQuery.replace(/[- ]/g, '').toUpperCase(),
              priority: 'INTERACTIVE',
            });
            const match = isbnRes?.books?.[0];
            if (match && match.title) {
              books = [match];
            }
          }
          if (books.length === 0) {
            const byTitleRes = await trpcVanilla.catalog.search.query({
              query: cleanQuery,
              pageSize: 15,
            });
            books = Array.isArray(byTitleRes?.books) ? byTitleRes.books : [];
          }
          if (abortController.signal.aborted) {
            return;
          }
          setLibraryMatches([]);
          setSearchResults(books);
        }
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
          return;
        }
        if (!abortController.signal.aborted) {
          toast.error('Failed to search books. Please try again.');
          setLibraryMatches([]);
          setSearchResults([]);
        }
      } finally {
        if (!abortController.signal.aborted) {
          setIsSearching(false);
          setHasSearched(true);
        }
      }
    },
    [clearDebounceTimer, mode],
  );

  useEffect(() => {
    const trimmedInitial = initialQuery.trim();
    if (!trimmedInitial || autoSearchedQueryRef.current === trimmedInitial) {
      return;
    }
    autoSearchedQueryRef.current = trimmedInitial;
    setSearchQuery(trimmedInitial);
    onQueryChange?.(trimmedInitial);
    void executeSearch(trimmedInitial);
  }, [initialQuery, executeSearch, onQueryChange]);

  // Debounced live catalog search as the user types (>= 3 chars)
  useEffect(() => {
    clearDebounceTimer();
    const trimmed = searchQuery.trim();
    if (
      trimmed.length < MIN_DEBOUNCE_CATALOG_CHARS ||
      trimmed === lastExecutedQueryRef.current
    ) {
      return undefined;
    }
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      void executeSearch(trimmed);
    }, CATALOG_SEARCH_DEBOUNCE_MS);

    return () => {
      clearDebounceTimer();
    };
  }, [searchQuery, clearDebounceTimer, executeSearch]);

  const handleQueryValueChange = (nextValue: string) => {
    setSearchQuery(nextValue);
    onQueryChange?.(nextValue);
    if (!nextValue.trim()) {
      clearDebounceTimer();
      searchAbortControllerRef.current?.abort();
      lastExecutedQueryRef.current = '';
      setLastSearchedQuery('');
      setIsSearching(false);
      setHasSearched(false);
      setLibraryMatches([]);
      setSearchResults([]);
    }
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeSearch(searchQuery);
  };

  const handleClearSearch = () => {
    handleQueryValueChange('');
  };

  // Instant 0ms local matches against hydrated `existingBooks`
  const instantLocalLibraryMatches = useMemo(() => {
    const trimmed = searchQuery.trim().toLowerCase();
    if (trimmed.length < MIN_LOCAL_MATCH_CHARS || existingBooks.length === 0) {
      return [];
    }
    const cleanQueryIsbn = normalizeIsbnForDedupe(searchQuery);
    const hits: Array<ExistingBookSummary | BookDetails> = [];
    for (const book of existingBooks) {
      if (matchesLocalQuery(book, trimmed, cleanQueryIsbn)) {
        hits.push(book);
        if (hits.length >= MAX_LOCAL_SHELF_MATCHES) {
          break;
        }
      }
    }
    return hits;
  }, [existingBooks, searchQuery]);

  // In Reading mode, show instant local matches before/until server `libraryMatches` arrive
  const displayedReadingMatches = useMemo<UnifiedLibrarySearchMatch[]>(() => {
    if (mode !== 'reading') {
      return [];
    }
    if (
      libraryMatches.length > 0 &&
      lastSearchedQuery.toLowerCase() === searchQuery.trim().toLowerCase()
    ) {
      return libraryMatches;
    }
    const converted: UnifiedLibrarySearchMatch[] = [];
    for (const item of instantLocalLibraryMatches) {
      const summary = item as ExistingBookSummary;
      if (!summary.id || !summary.libraryId) {
        continue;
      }
      converted.push({
        bookId: summary.id,
        libraryId: summary.libraryId,
        libraryName: summary.libraryName || 'Library',
        isVirtual: summary.libraryId.startsWith('virtual_'),
        ownershipStatus:
          summary.ownershipStatus ||
          (summary.libraryId.startsWith('virtual_') ? 'unowned' : 'owned'),
        title: summary.title,
        author: summary.author,
        isbn: summary.isbn || undefined,
        coverUrl: summary.coverUrl || undefined,
        publishedDate: summary.publishedDate || undefined,
        readingStatus: summary.readingStatus ?? 'unset',
      });
    }
    return converted;
  }, [
    instantLocalLibraryMatches,
    lastSearchedQuery,
    libraryMatches,
    mode,
    searchQuery,
  ]);

  const handleTrackLibraryMatch = async (match: {
    libraryId: string;
    bookId: string;
    title: string;
  }) => {
    if (!onTrackExisting) {
      return;
    }
    const key = `${match.libraryId}:${match.bookId}`;
    setIsAdding(key);
    try {
      await onTrackExisting(match);
      setTrackedIds(prev => new Set(prev).add(key));
    } finally {
      setIsAdding(null);
    }
  };

  const handleAddClick = async (book: UnifiedExternalSearchMatch) => {
    if (mode === 'reading' && book.existingMatch && onTrackExisting) {
      await handleTrackLibraryMatch({
        libraryId: book.existingMatch.libraryId,
        bookId: book.existingMatch.bookId,
        title: book.title,
      });
      return;
    }

    const bookToAdd = normalizeBookDetails(book);

    if (
      destination !== 'staging' &&
      !allowDuplicates &&
      findExistingBookMatch(bookToAdd, existingBooks)
    ) {
      toast.info(`"${bookToAdd.title}" is already in this library.`);
      return;
    }

    const itemKey = book.isbn || `${book.title}::${book.author}`;
    setIsAdding(itemKey);
    try {
      await onAdd(bookToAdd);
      setTrackedIds(prev => new Set(prev).add(itemKey));
    } finally {
      setIsAdding(null);
    }
  };

  const effectiveReadingLabel =
    STATUS_LABELS[targetStatus === 'unset' ? 'want_to_read' : targetStatus];

  const primaryAddLabel =
    mode === 'reading'
      ? `Add to ${effectiveReadingLabel}`
      : destination === 'staging'
        ? 'Stage'
        : 'Add';

  const mobilePrimaryAddLabel =
    mode === 'reading'
      ? `Add to ${effectiveReadingLabel}`
      : destination === 'staging'
        ? 'Stage for Review'
        : 'Add to Library';

  const hasAnyResults =
    (mode === 'reading'
      ? displayedReadingMatches.length
      : instantLocalLibraryMatches.length) +
      searchResults.length >
    0;

  return (
    <div className="space-y-4">
      <search aria-label="Search books">
        <form
          onSubmit={e => void handleSearch(e)}
          className="flex flex-row items-center gap-2"
        >
          <SearchInput
            value={searchQuery}
            onValueChange={handleQueryValueChange}
            placeholder="Search by title, author, or ISBN…"
            aria-label="Search by title, author, or ISBN"
            clearLabel="Clear search query"
            autoFocus={autoFocus}
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            enterKeyHint="search"
            onKeyDown={event => {
              if (
                event.key === 'Enter' &&
                (event.nativeEvent.isComposing || event.keyCode === 229)
              ) {
                event.preventDefault();
              }
            }}
            containerClassName="flex-1"
            inputClassName="h-10 sm:h-11 bg-surface-container-low border-outline-variant/70 text-sm font-medium"
          />
          <Button
            type="submit"
            disabled={isSearching || !searchQuery.trim()}
            className="rounded-lg h-10 sm:h-11 px-4 font-sans font-semibold shrink-0 whitespace-nowrap"
          >
            {isSearching ? (
              <>
                <Loader2 className="animate-spin w-4 h-4 mr-1.5" />
                <span className="hidden sm:inline">Searching</span>
              </>
            ) : (
              <span>Search</span>
            )}
          </Button>
        </form>
      </search>

      <div className="space-y-4">
        {/* Library Mode Section 1: Instant 0ms Local Matches on This Shelf */}
        {mode === 'library' && instantLocalLibraryMatches.length > 0 && (
          <div
            className="space-y-2"
            data-testid="book-search-local-library-matches"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="metadata-eyebrow flex items-center gap-1.5">
                <LibraryIcon className="w-3.5 h-3.5 text-primary" />
                Already on This Shelf ({instantLocalLibraryMatches.length})
              </span>
              <span className="text-xs text-on-surface-variant font-sans">
                Instant match
              </span>
            </div>

            <div className="space-y-2">
              {instantLocalLibraryMatches.map((match, idx) => {
                const summary = match as ExistingBookSummary;
                const localKey =
                  summary.id ||
                  match.isbn ||
                  `${match.title}::${match.author}::${idx}`;
                const canAddDuplicate =
                  destination === 'staging' || allowDuplicates;
                const isBusy = isAdding === `local:${localKey}`;
                const isAdded = trackedIds.has(`local:${localKey}`);

                return (
                  <div
                    key={localKey}
                    className="bg-surface-container-low p-3 rounded-xl border border-outline-variant/50 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <SearchResultCover
                        title={match.title}
                        author={match.author}
                        publishedYear={match.publishedDate}
                        coverUrl={match.coverUrl}
                        size="sm"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h3 className="font-display font-semibold text-sm sm:text-base text-on-surface truncate">
                            {toTitleCase(match.title)}
                          </h3>
                          <Badge
                            variant="outline"
                            size="sm"
                            className="text-[11px]"
                          >
                            In This Library
                          </Badge>
                        </div>
                        <p className="text-xs text-on-surface-variant truncate mt-0.5">
                          {toTitleCase(match.author)}
                          {match.publishedDate
                            ? ` · ${match.publishedDate}`
                            : ''}
                        </p>
                      </div>
                    </div>

                    {canAddDuplicate ? (
                      <Button
                        type="button"
                        size="sm"
                        variant={isAdded ? 'outline' : 'default'}
                        disabled={isBusy || isAdded}
                        onClick={() => {
                          const itemKey = `local:${localKey}`;
                          setIsAdding(itemKey);
                          void onAdd(normalizeBookDetails(match))
                            .then(() => {
                              setTrackedIds(prev => new Set(prev).add(itemKey));
                            })
                            .finally(() => {
                              setIsAdding(null);
                            });
                        }}
                        className="rounded-lg font-semibold shrink-0 whitespace-nowrap"
                      >
                        {isBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : isAdded ? (
                          <>
                            <Check className="w-3.5 h-3.5 mr-1" />
                            <span>
                              {destination === 'staging' ? 'Staged' : 'Added'}
                            </span>
                          </>
                        ) : (
                          <>
                            <BookPlus className="w-3.5 h-3.5 mr-1" />
                            <span>
                              {destination === 'staging'
                                ? 'Stage Copy'
                                : 'Add Copy'}
                            </span>
                          </>
                        )}
                      </Button>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-surface-container text-xs font-sans font-semibold text-on-surface-variant border border-outline-variant/40 shrink-0">
                        <Check className="w-3.5 h-3.5 text-primary" />
                        <span>On Shelf</span>
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Reading Mode Section 1: Existing Matches in Accessible Libraries */}
        {mode === 'reading' && displayedReadingMatches.length > 0 && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="metadata-eyebrow flex items-center gap-1.5">
                <LibraryIcon className="w-3.5 h-3.5 text-primary" />
                In Your Libraries ({displayedReadingMatches.length})
              </span>
              <span className="text-xs text-on-surface-variant font-sans hidden sm:inline">
                Tracks in place without duplicating
              </span>
            </div>

            <div className="space-y-2">
              {displayedReadingMatches.map(match => {
                const matchKey = `${match.libraryId}:${match.bookId}`;
                const isTrackedNow =
                  trackedIds.has(matchKey) ||
                  (match.readingStatus !== 'unset' &&
                    match.readingStatus === targetStatus);
                const isBusy = isAdding === matchKey;

                return (
                  <div
                    key={matchKey}
                    className="bg-surface-container-low p-3 sm:p-3.5 rounded-xl border border-outline-variant/50 flex flex-col sm:flex-row gap-3 items-start sm:items-center justify-between transition-colors hover:border-outline-variant/80"
                  >
                    <div className="flex items-center gap-3 min-w-0 w-full sm:w-auto">
                      <SearchResultCover
                        title={match.title}
                        author={match.author}
                        publishedYear={match.publishedDate}
                        coverUrl={match.coverUrl}
                        size="sm"
                      />
                      <div className="min-w-0 flex-1">
                        <h3 className="font-display font-semibold text-sm sm:text-base text-on-surface truncate">
                          {toTitleCase(match.title)}
                        </h3>
                        <p className="text-xs text-on-surface-variant truncate mt-0.5">
                          {toTitleCase(match.author)}
                          {' · '}
                          {match.ownershipStatus === 'unowned'
                            ? 'Personal Reading Shelf'
                            : `In ${toTitleCase(match.libraryName)}`}
                        </p>
                        {match.readingStatus !== 'unset' && (
                          <div className="mt-1">
                            <Badge
                              variant="outline"
                              size="sm"
                              className="text-[11px]"
                            >
                              Current:{' '}
                              {STATUS_LABELS[match.readingStatus] ||
                                match.readingStatus}
                            </Badge>
                          </div>
                        )}
                      </div>
                    </div>

                    <Button
                      type="button"
                      variant={isTrackedNow ? 'outline' : 'default'}
                      onClick={() => void handleTrackLibraryMatch(match)}
                      disabled={isBusy || isTrackedNow}
                      className="w-full sm:w-auto rounded-lg flex items-center justify-center gap-1.5 font-semibold h-9 sm:h-10 px-3.5 whitespace-nowrap shrink-0 text-xs sm:text-sm"
                    >
                      {isBusy ? (
                        <Loader2 size={15} className="animate-spin" />
                      ) : isTrackedNow ? (
                        <>
                          <Check size={15} />
                          <span>Tracked · {effectiveReadingLabel}</span>
                        </>
                      ) : (
                        <>
                          <BookPlus size={15} />
                          <span>Track as {effectiveReadingLabel}</span>
                        </>
                      )}
                    </Button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Loading Skeletons or Empty State or Global Catalog Results */}
        {isSearching && searchResults.length === 0 ? (
          <div className="space-y-2.5 animate-pulse" aria-busy="true">
            {[1, 2, 3].map(i => (
              <div
                key={i}
                className="bg-surface-container-low p-3.5 rounded-xl flex gap-3.5 items-center border border-outline-variant/30"
              >
                <div className="w-14 h-21 sm:w-16 sm:h-24 bg-surface-container-high rounded-md shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="h-4 bg-surface-container-high rounded w-3/4" />
                  <div className="h-3.5 bg-surface-container-high rounded w-1/2" />
                </div>
                <div className="w-24 h-9 bg-surface-container-high rounded-lg shrink-0 hidden sm:block" />
              </div>
            ))}
          </div>
        ) : hasSearched && !isSearching && !hasAnyResults ? (
          <div
            className="text-center py-9 px-4 bg-surface-container-low rounded-xl border border-outline-variant/40"
            data-testid="book-search-empty-state"
          >
            <MagnifyingBookmarkIllustration className="mx-auto mb-2.5" />
            <p className="font-display text-base font-semibold text-on-surface">
              {lastSearchedQuery
                ? `No Books Found for "${lastSearchedQuery}"`
                : 'No Books Found for That Search'}
            </p>
            <p className="font-sans text-xs text-on-surface-variant mt-1 max-w-sm mx-auto">
              Check the spelling, search by 10- or 13-digit ISBN, or enter the
              book details manually.
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleClearSearch}
                className="rounded-lg"
              >
                Clear Search
              </Button>
              {(onOpenManualEntry || onOpenAdvanced) && (
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  onClick={() => {
                    if (onOpenManualEntry) {
                      onOpenManualEntry(searchQuery.trim());
                    } else {
                      onOpenAdvanced?.();
                    }
                  }}
                  data-testid="book-search-empty-manual-btn"
                  className="rounded-lg"
                >
                  Enter Book Manually
                </Button>
              )}
            </div>
          </div>
        ) : (
          searchResults.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="metadata-eyebrow flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5 text-primary" />
                  Catalog Results ({searchResults.length})
                </span>
                {mode === 'reading' && (
                  <span className="text-xs text-on-surface-variant font-sans hidden sm:inline">
                    Adds to your Personal Reading Shelf
                  </span>
                )}
              </div>

              <div className="space-y-2.5">
                {searchResults.map((book, idx) => {
                  const existingMatch = book.existingMatch;
                  const localLibraryMatch =
                    mode === 'library'
                      ? findExistingBookMatch(book, existingBooks)
                      : undefined;
                  const isAlreadyInTargetLibrary =
                    mode === 'library' &&
                    destination !== 'staging' &&
                    Boolean(localLibraryMatch);
                  const isBlockedDuplicate =
                    isAlreadyInTargetLibrary && !allowDuplicates;

                  const itemKey = existingMatch
                    ? `${existingMatch.libraryId}:${existingMatch.bookId}`
                    : book.isbn || `${book.title}::${book.author}`;
                  const isBusy = isAdding === itemKey;
                  const isAdded = trackedIds.has(itemKey);

                  const addedLabel =
                    destination === 'staging' ? 'Staged' : 'Added';

                  return (
                    <div
                      key={`${itemKey}-${idx}`}
                      className="bg-surface-container-low/70 p-3 sm:p-4 rounded-xl border border-outline-variant/45 flex flex-row gap-3.5 sm:gap-4 hover:border-outline-variant/80 transition-colors items-start sm:items-center"
                    >
                      <SearchResultCover
                        title={book.title}
                        author={book.author}
                        publishedYear={book.publishedDate}
                        coverUrl={book.coverUrl}
                        size="md"
                      />

                      <div className="flex-1 min-w-0">
                        <h3 className="font-display font-semibold text-sm sm:text-lg text-on-surface truncate tracking-tight">
                          {toTitleCase(book.title)}
                        </h3>
                        {book.author && (
                          <p className="text-on-surface-variant text-xs sm:text-sm mt-0.5 font-medium truncate">
                            {toTitleCase(book.author)}
                          </p>
                        )}
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-outline font-mono tabular-nums">
                          {book.publishedDate && (
                            <span>{book.publishedDate}</span>
                          )}
                          {book.isbn && (
                            <span className="hidden sm:inline">
                              {book.publishedDate ? '· ' : ''}ISBN {book.isbn}
                            </span>
                          )}
                          {existingMatch && (
                            <Badge
                              variant="outline"
                              size="sm"
                              className="font-sans text-[11px]"
                            >
                              {existingMatch.ownershipStatus === 'unowned'
                                ? 'On Reading Shelf'
                                : `In ${toTitleCase(existingMatch.libraryName)}`}
                            </Badge>
                          )}
                          {!existingMatch && localLibraryMatch && (
                            <Badge
                              variant="outline"
                              size="sm"
                              className="font-sans text-[11px]"
                              data-testid="book-search-in-library-badge"
                            >
                              In This Library
                            </Badge>
                          )}
                        </div>

                        <div className="mt-2.5 flex sm:hidden w-full">
                          <Button
                            type="button"
                            variant={
                              isAdded || isBlockedDuplicate
                                ? 'outline'
                                : 'default'
                            }
                            onClick={() => void handleAddClick(book)}
                            disabled={isBusy || isAdded || isBlockedDuplicate}
                            className="w-full rounded-lg flex items-center justify-center gap-1.5 font-semibold h-9 text-xs whitespace-nowrap"
                          >
                            {isBusy ? (
                              <Loader2 size={15} className="animate-spin" />
                            ) : isAdded ? (
                              <>
                                <Check size={15} />
                                <span>{addedLabel}</span>
                              </>
                            ) : isBlockedDuplicate ? (
                              <>
                                <Check size={15} />
                                <span>In Library</span>
                              </>
                            ) : (
                              <>
                                <BookPlus size={15} strokeWidth={2.25} />
                                <span>{mobilePrimaryAddLabel}</span>
                              </>
                            )}
                          </Button>
                        </div>
                      </div>

                      <div className="hidden sm:flex items-center shrink-0">
                        <Button
                          type="button"
                          variant={
                            isAdded || isBlockedDuplicate
                              ? 'outline'
                              : 'default'
                          }
                          onClick={() => void handleAddClick(book)}
                          disabled={isBusy || isAdded || isBlockedDuplicate}
                          className="rounded-lg flex items-center gap-1.5 font-semibold px-3.5 h-9 text-xs sm:text-sm whitespace-nowrap"
                          title={
                            isBlockedDuplicate
                              ? 'Already in this library'
                              : mobilePrimaryAddLabel
                          }
                        >
                          {isBusy ? (
                            <Loader2 size={16} className="animate-spin" />
                          ) : isAdded ? (
                            <>
                              <Check size={16} />
                              <span>{addedLabel}</span>
                            </>
                          ) : isBlockedDuplicate ? (
                            <>
                              <Check size={16} />
                              <span>In Library</span>
                            </>
                          ) : (
                            <>
                              <BookPlus size={16} strokeWidth={2.25} />
                              <span>{primaryAddLabel}</span>
                            </>
                          )}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )
        )}
      </div>
    </div>
  );
}
