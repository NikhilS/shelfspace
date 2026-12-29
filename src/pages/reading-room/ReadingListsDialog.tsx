import {useState, useMemo, useEffect} from 'react';
import {X, Plus} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '../../components/ui/dialog';
import {SearchInput} from '../../components/ui/search-input';
import {SegmentedControl} from '../../components/ui/segmented-control';
import {Button} from '../../components/ui/button';
import {Badge} from '../../components/ui/badge';
import {MagnifyingBookmarkIllustration} from '../../components/ui/empty-state-illustrations';
import {ReadingShelfCard} from './ReadingShelfCard';
import {sortFinishedBooksByRecency} from '../../lib/readingRecency';
import {getTabPanelAriaProps} from '../../lib/tablistA11y';
import type {ShelfFilterTab} from './useReadingShelf';
import type {
  TrackedBookItem,
  TrackedShelfStatus,
  ReadingShelfSummary,
} from '../../types';

interface ReadingListsDialogProps {
  isOpen: boolean;
  onClose: () => void;
  allItems: TrackedBookItem[];
  counts: ReadingShelfSummary['counts'];
  initialTab?: ShelfFilterTab;
  initialGenre?: string | null;
  onStatusChange: (
    libraryId: string,
    bookId: string,
    status: TrackedShelfStatus | 'unset',
  ) => Promise<void>;
  onOpenTrackBook: () => void;
}

const SHELF_TABS: Array<{id: ShelfFilterTab; label: string}> = [
  {id: 'all', label: 'All Tracked'},
  {id: 'reading', label: 'Currently Reading'},
  {id: 'want_to_read', label: 'Want to Read'},
  {id: 'finished', label: 'Books I’ve Read'},
  {id: 'abandoned', label: 'Abandoned'},
];
const READING_LISTS_TAB_PREFIX = 'reading-lists-shelf';

export function ReadingListsDialog({
  isOpen,
  onClose,
  allItems,
  counts,
  initialTab = 'all',
  initialGenre = null,
  onStatusChange,
  onOpenTrackBook,
}: ReadingListsDialogProps) {
  const [activeTab, setActiveTab] = useState<ShelfFilterTab>(initialTab);
  const [selectedGenre, setSelectedGenre] = useState<string | null>(
    initialGenre,
  );
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setSelectedGenre(initialGenre);
      setSearchQuery('');
    }
  }, [isOpen, initialTab, initialGenre]);

  const filteredItems = useMemo(() => {
    const matches = allItems.filter(item => {
      if (activeTab !== 'all' && item.readingStatus !== activeTab) {
        return false;
      }
      if (selectedGenre && item.primaryGenre !== selectedGenre) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const titleMatch = (item.title || '').toLowerCase().includes(q);
        const authorMatch = (item.author || '').toLowerCase().includes(q);
        const genreMatch = (item.primaryGenre || '').toLowerCase().includes(q);
        if (!titleMatch && !authorMatch && !genreMatch) {
          return false;
        }
      }
      return true;
    });
    return activeTab === 'finished'
      ? sortFinishedBooksByRecency(matches)
      : matches;
  }, [allItems, activeTab, selectedGenre, searchQuery]);

  return (
    <Dialog
      open={isOpen}
      onOpenChange={open => {
        if (!open) {
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-4xl max-h-[88vh] flex flex-col overflow-hidden">
        <DialogHeader>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pr-6">
            <div>
              <DialogTitle className="font-display text-2xl text-on-surface">
                Your Reading Lists
              </DialogTitle>
              <DialogDescription className="font-sans text-sm text-on-surface-variant">
                Browse and manage all tracked books across your personal shelves
                and libraries.
              </DialogDescription>
            </div>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                onClose();
                onOpenTrackBook();
              }}
              className="gap-1.5 self-start sm:self-auto shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Find a Book</span>
            </Button>
          </div>
        </DialogHeader>

        {/* Controls Bar: Shelf Tabs + Search + Genre Filter */}
        <div className="space-y-3 pt-2">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <SegmentedControl<ShelfFilterTab>
              ariaLabel="Reading list shelves"
              tabPrefix={READING_LISTS_TAB_PREFIX}
              layoutId="reading-lists-dialog-pill"
              value={activeTab}
              onChange={setActiveTab}
              options={SHELF_TABS.map(tab => {
                const isActive = activeTab === tab.id;
                const count = counts[tab.id] ?? 0;
                return {
                  value: tab.id,
                  label: tab.label,
                  badge: (
                    <span
                      className={`font-mono tabular-nums text-[11px] ${
                        isActive ? 'text-tertiary' : 'text-on-surface-variant'
                      }`}
                    >
                      {count}
                    </span>
                  ),
                };
              })}
            />

            <SearchInput
              containerClassName="w-full md:w-60 shrink-0"
              inputClassName="h-9 text-xs bg-surface-container-low"
              value={searchQuery}
              onValueChange={setSearchQuery}
              placeholder="Filter by title or author..."
            />
          </div>

          {selectedGenre && (
            <div className="flex items-center gap-2">
              <span className="metadata-eyebrow">Filtered by Genre:</span>
              <Badge
                variant="outline"
                className="gap-1.5 pl-2.5 pr-1.5 py-0.5 text-xs font-medium bg-surface-container"
              >
                <span>{selectedGenre}</span>
                <button
                  type="button"
                  onClick={() => setSelectedGenre(null)}
                  className="hover:text-primary cursor-pointer"
                  aria-label="Clear genre filter"
                >
                  <X className="w-3 h-3" />
                </button>
              </Badge>
            </div>
          )}
        </div>

        {/* Scrollable Shelf Grid */}
        <div
          {...getTabPanelAriaProps(READING_LISTS_TAB_PREFIX, activeTab)}
          className="flex-1 overflow-y-auto pr-1 pt-2 min-h-[280px]"
        >
          {filteredItems.length === 0 ? (
            <div className="py-16 text-center bg-surface-container-low rounded-xl border border-outline-variant/40">
              <MagnifyingBookmarkIllustration className="mx-auto mb-2.5" />
              <p className="font-display text-base font-semibold text-on-surface">
                No Matching Books
              </p>
              <p className="font-sans text-xs text-on-surface-variant mt-1">
                Try another shelf tab or clear your search to see more books.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pb-2">
              {filteredItems.map(item => (
                <ReadingShelfCard
                  key={`${item.libraryId}-${item.id}`}
                  item={item}
                  onStatusChange={onStatusChange}
                />
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
