import type React from 'react';
import {useMemo} from 'react';
import {
  SlidersHorizontal,
  LayoutGrid,
  Table as TableIcon,
  ArrowUp,
  ArrowDown,
  Plus,
  X,
} from 'lucide-react';
import {LibraryShelf} from './LibraryShelf';
import {type Book} from '../../types';
import {
  type BookStatusFilter,
  type SortOption,
} from '../../hooks/useBookFilters';
import {toTitleCase} from '../../lib/utils';
import {type User} from 'firebase/auth';
import {type NavigateFunction} from 'react-router-dom';
import {Input} from '../../components/ui/input';
import {SearchInput} from '../../components/ui/search-input';
import {SegmentedControl} from '../../components/ui/segmented-control';
import {Button} from '../../components/ui/button';
import {Badge} from '../../components/ui/badge';
import {
  BookshelfBookendsIllustration,
  MagnifyingBookmarkIllustration,
} from '../../components/ui/empty-state-illustrations';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/ui/select';
import type {TabPanelAriaProps} from '../../lib/tablistA11y';

interface LibraryCollectionProps {
  libraryId: string;
  books: Book[];
  sortedBooks: Book[];
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  sortBy: SortOption;
  setSortBy: (sort: SortOption) => void;
  sortOrder: 'asc' | 'desc';
  setSortOrder: (order: 'asc' | 'desc') => void;
  viewMode: 'standard' | 'table';
  setViewMode: (mode: 'standard' | 'table') => void;
  isFiltersOpen: boolean;
  setIsFiltersOpen: (open: boolean) => void;
  filterStatus?: BookStatusFilter;
  setFilterStatus?: (status: BookStatusFilter) => void;
  statusCounts?: {
    all: number;
    unread: number;
    want_to_read: number;
    reading: number;
    finished: number;
    abandoned: number;
  };
  filterGenre: string;
  setFilterGenre: (genre: string) => void;
  filterSubgenre?: string;
  setFilterSubgenre?: (subgenre: string) => void;
  activeSubgenres?: Array<{name: string; count: number}>;
  filterAuthor: string;
  setFilterAuthor: (author: string) => void;
  filterYearMin: string;
  setFilterYearMin: (yr: string) => void;
  filterYearMax: string;
  setFilterYearMax: (yr: string) => void;
  availableGenres: string[];
  availableAuthors: string[];
  clearFilters: () => void;
  canEdit: boolean;
  selectedBooks: Set<string>;
  toggleBookSelection: (e: React.MouseEvent, bookId: string) => void;
  toggleAllBooks: (books: Book[]) => void;
  handleSort: (option: SortOption) => void;
  user: User | null;
  navigate: NavigateFunction;
  headerSlot?: React.ReactNode;
  resultsPanelProps?: TabPanelAriaProps;
  emptyTitle?: string;
  emptyDescription?: string;
  onEmptyAction?: () => void;
  emptyActionLabel?: string;
  disablePaddingTop?: boolean;
}

export function LibraryCollection({
  libraryId,
  books,
  sortedBooks,
  searchQuery,
  setSearchQuery,
  sortBy,
  sortOrder,
  setSortOrder,
  viewMode,
  setViewMode,
  isFiltersOpen,
  setIsFiltersOpen,
  filterStatus = '',
  setFilterStatus,
  statusCounts,
  filterGenre,
  setFilterGenre,
  filterSubgenre,
  setFilterSubgenre,
  activeSubgenres,
  filterAuthor,
  setFilterAuthor,
  filterYearMin,
  setFilterYearMin,
  filterYearMax,
  setFilterYearMax,
  availableGenres,
  availableAuthors,
  clearFilters,
  canEdit,
  selectedBooks,
  toggleBookSelection,
  toggleAllBooks,
  handleSort,
  user,
  navigate,
  headerSlot,
  resultsPanelProps,
  emptyTitle,
  emptyDescription,
  onEmptyAction,
  emptyActionLabel,
  disablePaddingTop = false,
}: LibraryCollectionProps) {
  const hasActiveFilters = Boolean(
    filterStatus ||
    filterGenre ||
    filterSubgenre ||
    filterAuthor ||
    filterYearMin ||
    filterYearMax,
  );

  const activeFilterCount =
    (filterStatus ? 1 : 0) +
    (filterGenre ? 1 : 0) +
    (filterSubgenre ? 1 : 0) +
    (filterAuthor ? 1 : 0) +
    (filterYearMin || filterYearMax ? 1 : 0);

  const statusFilterOptions = useMemo(() => {
    const base: Array<{
      value: BookStatusFilter;
      label: string;
      count?: number;
    }> = [
      {value: '', label: 'All Books', count: statusCounts?.all},
      {value: 'unread', label: 'Unread', count: statusCounts?.unread},
      {
        value: 'want_to_read',
        label: 'Want to Read',
        count: statusCounts?.want_to_read,
      },
      {value: 'reading', label: 'Reading', count: statusCounts?.reading},
      {value: 'finished', label: 'Read', count: statusCounts?.finished},
    ];
    if ((statusCounts?.abandoned ?? 0) > 0 || filterStatus === 'abandoned') {
      base.push({
        value: 'abandoned',
        label: 'Abandoned',
        count: statusCounts?.abandoned,
      });
    }
    return base;
  }, [statusCounts, filterStatus]);

  const statusFilterLabelMap: Record<Exclude<BookStatusFilter, ''>, string> = {
    unread: 'Unread',
    want_to_read: 'Want to Read',
    reading: 'Currently Reading',
    finished: 'Read',
    abandoned: 'Abandoned',
  };

  const quickGenres = useMemo(() => {
    return availableGenres.slice(0, 8);
  }, [availableGenres]);

  return (
    <>
      <div
        className={
          disablePaddingTop
            ? 'w-full'
            : 'w-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 pt-2'
        }
      >
        <div className="bento-card p-3 sm:p-4 flex flex-col gap-3">
          {headerSlot}

          {/* Library-level Reading Status Filter Pills (when not using ReadingRoomView's custom headerSlot) */}
          {!headerSlot && setFilterStatus && user && books.length > 0 && (
            <div
              data-testid="collection-status-filter-row"
              role="group"
              aria-label="Filter shelf by reading status"
              className="pb-2.5 border-b border-outline-variant/50 flex items-center gap-1.5 overflow-x-auto hide-scrollbar"
            >
              {statusFilterOptions.map(option => {
                const isSelected = filterStatus === option.value;
                return (
                  <button
                    key={option.value || 'all'}
                    type="button"
                    data-testid={`collection-status-pill-${option.value || 'all'}`}
                    aria-pressed={isSelected}
                    onClick={() =>
                      setFilterStatus(
                        isSelected && option.value !== '' ? '' : option.value,
                      )
                    }
                    className={`inline-flex items-center gap-1.5 px-3 min-h-[30px] rounded-lg text-xs font-sans whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                      isSelected
                        ? 'bg-primary text-on-primary font-semibold shadow-2xs'
                        : 'bg-surface-container-low text-on-surface-variant hover:bg-surface-container hover:text-on-surface border border-outline-variant/50'
                    }`}
                  >
                    <span>{option.label}</span>
                    {typeof option.count === 'number' && (
                      <span
                        className={`font-mono tabular-nums text-[11px] ${
                          isSelected
                            ? 'text-on-primary'
                            : 'text-on-surface-variant'
                        }`}
                      >
                        {option.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* Main Controls Row: Unified Search, Filter/Sort Drawer, and View Mode */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
            {/* Search Input with clear button */}
            <SearchInput
              containerClassName="flex-1 max-w-lg"
              inputClassName="h-9 text-sm rounded-lg bg-surface-container-low border-outline-variant/70 focus:bg-surface"
              placeholder="Search title, author, isbn..."
              value={searchQuery}
              onValueChange={setSearchQuery}
            />

            {/* Action buttons: Book counter, Filter & Sort Drawer trigger, Grid/Table view */}
            <div className="flex items-center justify-between sm:justify-end gap-2 flex-shrink-0">
              <span className="font-mono tabular-nums text-xs text-on-surface-variant mr-1 hidden md:inline-block">
                {sortedBooks.length}{' '}
                {sortedBooks.length === 1 ? 'book' : 'books'}
              </span>

              {/* Filter & Sort Button */}
              <Button
                variant={hasActiveFilters ? 'default' : 'outline'}
                size="sm"
                onClick={() => setIsFiltersOpen(true)}
                className={`h-9 px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                  hasActiveFilters
                    ? 'bg-primary text-on-primary'
                    : 'bg-surface hover:bg-surface-container-low text-on-surface border-outline-variant/80'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Filter & Sort</span>
                <span className="sm:hidden">Filters</span>
                {activeFilterCount > 0 && (
                  <Badge
                    variant="default"
                    size="sm"
                    className="ml-0.5 px-1.5 py-0 font-mono tabular-nums text-[10px] font-bold bg-on-primary text-primary rounded-sm"
                  >
                    {activeFilterCount}
                  </Badge>
                )}
              </Button>

              {/* View Mode Toggle: Bento Grid vs Editorial Table */}
              <SegmentedControl<'standard' | 'table'>
                role="radiogroup"
                ariaLabel="Collection layout view"
                layoutId="library-collection-view-pill"
                value={viewMode}
                onChange={setViewMode}
                className="p-0.5 flex-shrink-0"
                itemClassName="h-8 px-2.5 py-0"
                options={[
                  {
                    value: 'standard',
                    label: <span className="hidden sm:inline">Grid</span>,
                    icon: <LayoutGrid className="w-3.5 h-3.5" />,
                    title: 'Grid View',
                    ariaLabel: 'Grid View',
                  },
                  {
                    value: 'table',
                    label: <span className="hidden sm:inline">Table</span>,
                    icon: <TableIcon className="w-3.5 h-3.5" />,
                    title: 'Table View',
                    ariaLabel: 'Table View',
                  },
                ]}
              />
            </div>
          </div>

          {/* Quick Genre Filter Row (1-tap curatorial filtering with rounded-md buttons) */}
          {quickGenres.length > 0 && (
            <div className="pt-2 border-t border-outline-variant/50 flex items-center gap-1.5 overflow-x-auto hide-scrollbar scroll-smooth">
              <Button
                type="button"
                variant={!filterGenre ? 'default' : 'outline'}
                size="sm"
                onClick={() => setFilterGenre('')}
                className={`text-xs px-3 h-7 rounded-md whitespace-nowrap font-medium transition-colors flex-shrink-0 ${
                  !filterGenre
                    ? 'bg-primary text-on-primary font-semibold shadow-2xs'
                    : 'bg-surface-container-low text-on-surface-variant hover:bg-surface-container hover:text-on-surface border-outline-variant/50'
                }`}
              >
                All Genres
              </Button>
              {quickGenres.map(genre => {
                const isSelected =
                  filterGenre.toLowerCase() === genre.toLowerCase();
                return (
                  <Button
                    key={genre}
                    type="button"
                    variant={isSelected ? 'default' : 'outline'}
                    size="sm"
                    onClick={() => setFilterGenre(isSelected ? '' : genre)}
                    className={`text-xs px-3 h-7 rounded-md whitespace-nowrap font-medium transition-colors flex-shrink-0 ${
                      isSelected
                        ? 'bg-primary text-on-primary font-semibold shadow-2xs'
                        : 'bg-surface-container-low text-on-surface-variant hover:bg-surface-container hover:text-on-surface border-outline-variant/50'
                    }`}
                  >
                    {genre}
                  </Button>
                );
              })}
            </div>
          )}

          {/* Drill-down Subgenre Row for Selected Primary Genre */}
          {filterGenre && activeSubgenres && activeSubgenres.length > 0 && (
            <div className="pt-2 border-t border-outline-variant/40 flex items-center gap-1.5 overflow-x-auto hide-scrollbar scroll-smooth">
              <span className="font-label-caps-xs text-label-caps-xs font-sans text-on-surface-variant font-semibold mr-1 flex-shrink-0">
                Subgenres:
              </span>
              <Button
                type="button"
                variant={!filterSubgenre ? 'default' : 'outline'}
                size="sm"
                onClick={() => setFilterSubgenre?.('')}
                className={`font-label-caps-xs text-label-caps-xs px-2.5 h-6 rounded-md whitespace-nowrap font-medium transition-colors flex-shrink-0 ${
                  !filterSubgenre
                    ? 'bg-primary text-on-primary font-semibold shadow-2xs'
                    : 'bg-surface-container-low text-on-surface-variant hover:bg-surface-container hover:text-on-surface border-outline-variant/50'
                }`}
              >
                All {filterGenre}
              </Button>
              {activeSubgenres.map(({name, count}) => {
                const isSelected =
                  filterSubgenre?.toLowerCase() === name.toLowerCase();
                return (
                  <Button
                    key={name}
                    type="button"
                    variant={isSelected ? 'default' : 'outline'}
                    size="sm"
                    onClick={() => setFilterSubgenre?.(isSelected ? '' : name)}
                    className={`font-label-caps-xs text-label-caps-xs px-2.5 h-6 rounded-md whitespace-nowrap font-medium transition-colors flex-shrink-0 ${
                      isSelected
                        ? 'bg-primary text-on-primary font-semibold shadow-2xs'
                        : 'bg-surface-container-low text-on-surface-variant hover:bg-surface-container hover:text-on-surface border-outline-variant/50'
                    }`}
                  >
                    {name} ({count})
                  </Button>
                );
              })}
            </div>
          )}

          {/* Inline Active Filter Chips Bar (transparent, 1-tap dismissible without opening modal) */}
          {hasActiveFilters && (
            <div
              data-testid="active-filter-chips"
              className="pt-2 border-t border-outline-variant/45 flex flex-wrap items-center gap-1.5"
            >
              <span className="font-mono text-[10px] uppercase tracking-wider text-on-surface-variant mr-1">
                Active:
              </span>

              {filterStatus && setFilterStatus && (
                <button
                  type="button"
                  data-testid="active-chip-status"
                  onClick={() => setFilterStatus('')}
                  className="inline-flex items-center gap-1 px-2.5 min-h-[26px] rounded-md bg-tertiary/12 text-tertiary border border-tertiary/25 text-xs font-sans font-medium hover:bg-tertiary/18 transition-colors cursor-pointer"
                >
                  <span>Status: {statusFilterLabelMap[filterStatus]}</span>
                  <X className="w-3 h-3" />
                </button>
              )}

              {filterGenre && (
                <button
                  type="button"
                  data-testid="active-chip-genre"
                  onClick={() => setFilterGenre('')}
                  className="inline-flex items-center gap-1 px-2.5 min-h-[26px] rounded-md bg-tertiary/12 text-tertiary border border-tertiary/25 text-xs font-sans font-medium hover:bg-tertiary/18 transition-colors cursor-pointer"
                >
                  <span>Genre: {filterGenre}</span>
                  <X className="w-3 h-3" />
                </button>
              )}

              {filterSubgenre && setFilterSubgenre && (
                <button
                  type="button"
                  data-testid="active-chip-subgenre"
                  onClick={() => setFilterSubgenre('')}
                  className="inline-flex items-center gap-1 px-2.5 min-h-[26px] rounded-md bg-tertiary/12 text-tertiary border border-tertiary/25 text-xs font-sans font-medium hover:bg-tertiary/18 transition-colors cursor-pointer"
                >
                  <span>Subgenre: {filterSubgenre}</span>
                  <X className="w-3 h-3" />
                </button>
              )}

              {filterAuthor && (
                <button
                  type="button"
                  data-testid="active-chip-author"
                  onClick={() => setFilterAuthor('')}
                  className="inline-flex items-center gap-1 px-2.5 min-h-[26px] rounded-md bg-tertiary/12 text-tertiary border border-tertiary/25 text-xs font-sans font-medium hover:bg-tertiary/18 transition-colors cursor-pointer"
                >
                  <span>Author: {toTitleCase(filterAuthor)}</span>
                  <X className="w-3 h-3" />
                </button>
              )}

              {(filterYearMin || filterYearMax) && (
                <button
                  type="button"
                  data-testid="active-chip-year"
                  onClick={() => {
                    setFilterYearMin('');
                    setFilterYearMax('');
                  }}
                  className="inline-flex items-center gap-1 px-2.5 min-h-[26px] rounded-md bg-tertiary/12 text-tertiary border border-tertiary/25 text-xs font-sans font-medium hover:bg-tertiary/18 transition-colors cursor-pointer"
                >
                  <span className="font-mono tabular-nums">
                    Year: {filterYearMin || '…'}–{filterYearMax || '…'}
                  </span>
                  <X className="w-3 h-3" />
                </button>
              )}

              <button
                type="button"
                data-testid="active-chips-clear-all"
                onClick={clearFilters}
                className="px-2 min-h-[26px] rounded-md text-xs font-sans font-semibold text-on-surface-variant hover:text-primary transition-colors cursor-pointer ml-1"
              >
                Clear all
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Filter & Sort Dialog / Mobile Bottom Sheet */}
      <Dialog open={isFiltersOpen} onOpenChange={setIsFiltersOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Filter & Sort Collection</DialogTitle>
          </DialogHeader>

          <div className="space-y-4 py-2">
            {/* Sort Options */}
            <div className="space-y-1.5">
              <label className="metadata-eyebrow block">Sort Order</label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  {id: 'added', label: 'Recently Added'},
                  {id: 'title', label: 'Title (A-Z)'},
                  {id: 'author', label: 'Author (A-Z)'},
                ].map(opt => (
                  <Button
                    key={opt.id}
                    type="button"
                    variant={sortBy === opt.id ? 'default' : 'outline'}
                    onClick={() => handleSort(opt.id as SortOption)}
                    className={`px-2.5 py-2 h-auto text-xs font-medium rounded-xl border text-center transition-all ${
                      sortBy === opt.id
                        ? 'border-primary bg-primary/10 text-primary font-semibold hover:bg-primary/15'
                        : 'border-outline-variant/40 bg-surface-container-low text-on-surface hover:bg-surface-container'
                    }`}
                  >
                    {opt.label}
                  </Button>
                ))}
              </div>
              {sortBy !== 'added' && (
                <div className="flex items-center justify-between pt-1 text-xs text-on-surface-variant">
                  <span>Direction:</span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc')
                    }
                    className="h-8 px-3 rounded-lg text-xs gap-1.5"
                  >
                    {sortOrder === 'asc' ? (
                      <>
                        <ArrowUp className="w-3.5 h-3.5" /> Ascending
                      </>
                    ) : (
                      <>
                        <ArrowDown className="w-3.5 h-3.5" /> Descending
                      </>
                    )}
                  </Button>
                </div>
              )}
            </div>

            {/* Genre Select */}
            <div className="space-y-1.5">
              <label className="metadata-eyebrow block">Genre</label>
              <Select
                value={filterGenre || 'all'}
                onValueChange={val => setFilterGenre(val === 'all' ? '' : val)}
              >
                <SelectTrigger className="w-full bg-surface">
                  <SelectValue placeholder="All Genres" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Genres</SelectItem>
                  {availableGenres.map(genre => (
                    <SelectItem key={genre} value={genre}>
                      {genre}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Author Select */}
            <div className="space-y-1.5">
              <label className="metadata-eyebrow block">Author</label>
              <Select
                value={filterAuthor || 'all'}
                onValueChange={val => setFilterAuthor(val === 'all' ? '' : val)}
              >
                <SelectTrigger className="w-full bg-surface">
                  <SelectValue placeholder="All Authors" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Authors</SelectItem>
                  {availableAuthors.map(author => (
                    <SelectItem key={author} value={author}>
                      {author}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Publication Year Range */}
            <div className="space-y-1.5">
              <label className="metadata-eyebrow block">
                Publication Year Range
              </label>
              <div className="grid grid-cols-2 gap-3 items-center">
                <Input
                  type="number"
                  placeholder="Min Year (e.g. 1920)"
                  value={filterYearMin}
                  onChange={e => setFilterYearMin(e.target.value)}
                  className="bg-surface text-sm"
                />
                <Input
                  type="number"
                  placeholder="Max Year (e.g. 2024)"
                  value={filterYearMax}
                  onChange={e => setFilterYearMax(e.target.value)}
                  className="bg-surface text-sm"
                />
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between pt-3 border-t border-outline-variant/30 gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                clearFilters();
              }}
              disabled={!hasActiveFilters}
              className="text-xs text-on-surface-variant hover:text-primary min-h-[36px]"
            >
              Reset All
            </Button>
            <Button
              size="sm"
              onClick={() => setIsFiltersOpen(false)}
              className="px-5 text-xs font-semibold min-h-[40px] rounded-xl"
            >
              Done ({sortedBooks.length}{' '}
              {sortedBooks.length === 1 ? 'book' : 'books'})
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <div
        {...resultsPanelProps}
        className={
          disablePaddingTop
            ? 'w-full flex flex-col lg:flex-row gap-6 sm:gap-8 pt-5'
            : 'layout-page-content flex flex-col lg:flex-row gap-6 sm:gap-8 pt-6 sm:pt-8'
        }
      >
        <div className="flex-1 min-w-0">
          {sortedBooks.length === 0 ? (
            <div className="text-center py-20 px-6 bg-surface-container-low rounded-lg border border-outline-variant/30 architectural-shadow">
              {books.length === 0 ? (
                <BookshelfBookendsIllustration className="mx-auto mb-5" />
              ) : (
                <MagnifyingBookmarkIllustration className="mx-auto mb-5" />
              )}
              <h3 className="empty-state-title">
                {books.length === 0
                  ? emptyTitle || 'This Shelf Is Empty'
                  : 'No Matching Books'}
              </h3>
              <p className="empty-state-description">
                {books.length === 0
                  ? emptyDescription ||
                    'Add your first book to start building this collection.'
                  : 'No books match your current search or filters.'}
              </p>
              {books.length === 0 && (onEmptyAction || canEdit) ? (
                <Button
                  onClick={() =>
                    onEmptyAction
                      ? onEmptyAction()
                      : navigate(`/library/${libraryId}/add`)
                  }
                  className="mt-7 flex items-center gap-2 mx-auto"
                >
                  <Plus size={18} strokeWidth={2.5} />
                  {emptyActionLabel || 'Add Your First Book'}
                </Button>
              ) : books.length > 0 && (searchQuery || hasActiveFilters) ? (
                <Button
                  variant="outline"
                  onClick={() => {
                    setSearchQuery('');
                    clearFilters();
                  }}
                  className="mt-6 flex items-center gap-2 mx-auto"
                >
                  <X size={16} />
                  Clear Search &amp; Filters
                </Button>
              ) : null}
            </div>
          ) : (
            <div className="mb-10 sm:mb-12 last:mb-0">
              <LibraryShelf
                books={sortedBooks}
                viewMode={viewMode}
                canEdit={canEdit}
                libraryId={libraryId}
                sortBy={sortBy}
                sortOrder={sortOrder}
                handleSort={handleSort}
                selectedBooks={selectedBooks}
                toggleBookSelection={toggleBookSelection}
                toggleAllBooks={toggleAllBooks}
                user={user}
                emptyMessage={
                  books.length === 0
                    ? 'Empty Collection'
                    : 'No results for these filters'
                }
              />
            </div>
          )}
        </div>
      </div>
    </>
  );
}
