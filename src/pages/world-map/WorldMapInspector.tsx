import {MapPin, ChevronRight, BookOpen, X} from 'lucide-react';
import {Badge} from '@/components/ui/badge';
import {CompactBookRow} from '@/components/ui/compact-book-row';
import {CartographyCompassIllustration} from '@/components/ui/empty-state-illustrations';
import {Book} from '../../types';
import {FlattenedLocationPin, MapCluster} from './types';

interface WorldMapInspectorProps {
  libraryId?: string;
  selectedCluster: MapCluster | null;
  selectedSinglePin: FlattenedLocationPin | null;
  nonEarthBooks: Book[];
  isNonEarthExpanded: boolean;
  onToggleNonEarthExpanded: () => void;
  onClearSelection: () => void;
  onNavigateToBook?: (bookId: string, bookLibraryId?: string) => void;
}

export function WorldMapInspector({
  libraryId,
  selectedCluster,
  selectedSinglePin,
  nonEarthBooks,
  isNonEarthExpanded,
  onToggleNonEarthExpanded,
  onClearSelection,
  onNavigateToBook,
}: WorldMapInspectorProps) {
  const uniqueBookCount = selectedCluster
    ? new Set(selectedCluster.pins.map(p => p.book.id)).size
    : 0;

  return (
    <div className="lg:col-span-4 space-y-4">
      {/* Context / Selected Location Inspector Panel */}
      <div
        className="bento-card p-5 min-h-[300px] flex flex-col justify-between"
        id="literary-context-panel"
      >
        {selectedCluster ? (
          <div className="space-y-4 flex-1">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-outline-variant/50">
              <div className="min-w-0">
                <span className="metadata-eyebrow block mb-1">
                  Selected Place
                </span>
                <h3 className="font-display text-lg font-semibold text-on-surface flex items-center gap-2">
                  <MapPin className="text-tertiary w-4 h-4 flex-shrink-0" />
                  <span className="truncate">
                    {selectedSinglePin
                      ? selectedSinglePin.name
                      : 'Geographical Cluster'}
                  </span>
                </h3>
                <p className="text-xs text-on-surface-variant font-sans mt-1">
                  <span className="font-mono tabular-nums font-semibold text-on-surface">
                    {uniqueBookCount}
                  </span>{' '}
                  {uniqueBookCount === 1 ? 'book' : 'books'} &middot;{' '}
                  <span className="font-mono tabular-nums">
                    {selectedCluster.pins.length}
                  </span>{' '}
                  setting{' '}
                  {selectedCluster.pins.length === 1
                    ? 'reference'
                    : 'references'}
                </p>
              </div>
              <button
                type="button"
                aria-label="Clear selected location"
                onClick={onClearSelection}
                className="p-1.5 text-on-surface-variant hover:text-on-surface hover:bg-surface-container rounded-lg transition-colors cursor-pointer shrink-0"
              >
                <X size={16} />
              </button>
            </div>

            {/* List of book settings within this cluster */}
            <div className="space-y-2 max-h-[360px] overflow-y-auto pr-1">
              {selectedCluster.pins.map((pin, i) => {
                const targetLibId = pin.book.libraryId || libraryId;
                const href = targetLibId
                  ? `/library/${targetLibId}/book/${pin.book.id}`
                  : undefined;

                return (
                  <CompactBookRow
                    key={`${pin.book.id}-${pin.name}-${i}`}
                    title={pin.book.title}
                    author={pin.book.author}
                    coverUrl={pin.book.coverUrl}
                    publishedYear={pin.book.publishedDate}
                    to={href}
                    onClick={
                      !href && onNavigateToBook
                        ? () =>
                            onNavigateToBook(pin.book.id, pin.book.libraryId)
                        : undefined
                    }
                    className="bg-surface-container-low/60 hover:bg-surface-container border border-outline-variant/45"
                    meta={
                      <Badge
                        variant="outline"
                        size="sm"
                        className="uppercase tracking-wider text-[10px] font-semibold bg-tertiary/10 text-tertiary border-tertiary/25"
                      >
                        {pin.adminLevel}
                      </Badge>
                    }
                    excerpt={
                      pin.rationale ? (
                        <span>&ldquo;{pin.rationale}&rdquo;</span>
                      ) : undefined
                    }
                  />
                );
              })}
            </div>
          </div>
        ) : (
          <div
            className="text-center py-12 px-4 my-auto space-y-3"
            id="map-selection-placeholder"
          >
            <CartographyCompassIllustration className="mx-auto" />
            <div>
              <h3 className="font-display text-base font-semibold text-on-surface">
                Explore a Place on the Map
              </h3>
              <p className="font-sans text-xs text-on-surface-variant max-w-xs mx-auto leading-relaxed mt-1">
                Select any pin or cluster on the map to see the books set there
                and why that place matters to the story.
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Non-Earth Archive accordion block */}
      <div className="bento-card overflow-hidden" id="non-earth-archive">
        <button
          type="button"
          onClick={onToggleNonEarthExpanded}
          aria-expanded={isNonEarthExpanded}
          className="w-full px-5 py-4 flex items-center justify-between hover:bg-surface-container-low transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2.5">
            <BookOpen className="text-tertiary w-4 h-4 shrink-0" />
            <span className="font-display text-sm font-semibold text-on-surface">
              Non-Earth Archive
            </span>
            <span className="font-mono tabular-nums text-xs text-on-surface-variant">
              ({nonEarthBooks.length})
            </span>
          </div>
          <ChevronRight
            size={16}
            className={`text-on-surface-variant transition-transform duration-200 ${isNonEarthExpanded ? 'rotate-90' : ''}`}
          />
        </button>

        {isNonEarthExpanded && (
          <div className="px-4 pb-4 pt-2 border-t border-outline-variant/50 bg-surface-container-low/40">
            {nonEarthBooks.length === 0 ? (
              <p className="font-sans text-xs text-on-surface-variant py-3 px-1 italic">
                No fictional or otherworldly settings on this shelf yet.
              </p>
            ) : (
              <div className="space-y-1.5 max-h-[240px] overflow-y-auto pr-1">
                {nonEarthBooks.map(b => {
                  const targetLibId = b.libraryId || libraryId;
                  const href = targetLibId
                    ? `/library/${targetLibId}/book/${b.id}`
                    : undefined;
                  return (
                    <CompactBookRow
                      key={b.id}
                      title={b.title}
                      author={b.author}
                      coverUrl={b.coverUrl}
                      publishedYear={b.publishedDate}
                      coverSize="xs"
                      to={href}
                      onClick={
                        !href && onNavigateToBook
                          ? () => onNavigateToBook(b.id, b.libraryId)
                          : undefined
                      }
                      className="p-2 hover:bg-surface-container/80"
                      trailing={
                        <Badge
                          variant="outline"
                          size="sm"
                          className="text-[10px] font-semibold tracking-wider uppercase whitespace-nowrap bg-surface-container text-on-surface-variant border-outline-variant/60"
                        >
                          Fictional
                        </Badge>
                      }
                    />
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
