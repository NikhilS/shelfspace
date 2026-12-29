import type React from 'react';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {
  BookOpen,
  Clock,
  Compass,
  CornerDownLeft,
  Download,
  Globe,
  Layers,
  Library as LibraryIcon,
  Loader2,
  Moon,
  Plus,
  Search,
  Sparkles,
  Sun,
  User,
  WifiOff,
  X,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import {
  selectBookWithOverlay,
  useEntityCacheStore,
} from '../../stores/entityCacheStore';
import {useAppStore} from '../../stores/appStore';
import {useOnlineStatus} from '../../hooks/useOnlineStatus';
import {trpcVanilla} from '../../lib/trpc';
import {cn, toTitleCase} from '../../lib/utils';
import {navigateWithViewTransition} from '../../lib/viewTransitions';
import {preloadRouteByPathname} from '../../lib/routePreload';
import {
  getBookDetailPath,
  getLibraryPath,
  getReadingRoomPath,
  getReadingVisualizerPath,
} from '../../lib/routes';
import {buildResponsiveCoverUrl} from '../../lib/coverProxy';
import type {Book, Library} from '../../types';

export interface CommandPaletteDialogProps {
  isOpen: boolean;
  onClose: () => void;
  currentLibraryId?: string;
  onOpenExport: () => void;
  onOpenProfile: () => void;
}

type CommandGroup = 'books' | 'shelves' | 'actions' | 'catalog';

interface CommandItem {
  id: string;
  group: CommandGroup;
  title: string;
  subtitle?: string;
  badge?: string;
  coverUrl?: string;
  icon:
    | 'book'
    | 'library'
    | 'reading'
    | 'constellation'
    | 'timeline'
    | 'map'
    | 'swipe'
    | 'add'
    | 'export'
    | 'theme'
    | 'profile'
    | 'catalog';
  routeToPreload?: string;
  onSelect: () => void;
}

interface RemoteSearchResult {
  id: string;
  title: string;
  author?: string;
  libraryId?: string;
  libraryName?: string;
  coverUrl?: string;
  source: 'library' | 'external';
}

const MAX_LOCAL_BOOKS = 8;
const MAX_LOCAL_LIBRARIES = 6;
const MAX_REMOTE_RESULTS = 6;

function normalizeText(value: string | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

function scoreMatch(query: string, primary: string, secondary = ''): number {
  if (!query) {
    return 1;
  }
  const p = normalizeText(primary);
  const s = normalizeText(secondary);
  if (p === query) {
    return 100;
  }
  if (p.startsWith(query)) {
    return 80;
  }
  if (p.includes(query)) {
    return 60;
  }
  const tokens = query.split(/\s+/).filter(Boolean);
  const combined = `${p} ${s}`;
  if (tokens.length > 0 && tokens.every(token => combined.includes(token))) {
    return s.includes(query) ? 45 : 35;
  }
  return 0;
}

function formatStatusChip(status: string | undefined): string | undefined {
  if (!status) {
    return undefined;
  }
  switch (status) {
    case 'reading':
      return 'Reading';
    case 'finished':
      return 'Read';
    case 'want_to_read':
      return 'Want to Read';
    case 'abandoned':
      return 'Abandoned';
    default:
      return undefined;
  }
}

function CommandItemIcon({
  icon,
  coverUrl,
}: {
  icon: CommandItem['icon'];
  coverUrl?: string;
}) {
  if (coverUrl) {
    const proxied = buildResponsiveCoverUrl(coverUrl, 160) || coverUrl;
    return (
      <img
        src={proxied}
        alt=""
        aria-hidden="true"
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        className="w-7 h-10 rounded-xs object-cover border border-outline-variant/60 shrink-0 bg-surface-container"
      />
    );
  }

  const iconClass = 'w-4 h-4 shrink-0';
  let glyph: React.ReactNode;
  switch (icon) {
    case 'library':
      glyph = <LibraryIcon className={cn(iconClass, 'text-tertiary')} />;
      break;
    case 'reading':
      glyph = <BookOpen className={cn(iconClass, 'text-tertiary')} />;
      break;
    case 'constellation':
      glyph = <Compass className={cn(iconClass, 'text-tertiary')} />;
      break;
    case 'timeline':
      glyph = <Clock className={cn(iconClass, 'text-tertiary')} />;
      break;
    case 'map':
      glyph = <Globe className={cn(iconClass, 'text-tertiary')} />;
      break;
    case 'swipe':
      glyph = <Layers className={cn(iconClass, 'text-tertiary')} />;
      break;
    case 'add':
      glyph = <Plus className={cn(iconClass, 'text-primary')} />;
      break;
    case 'export':
      glyph = <Download className={cn(iconClass, 'text-on-surface-variant')} />;
      break;
    case 'theme':
      glyph = <Sun className={cn(iconClass, 'text-tertiary')} />;
      break;
    case 'profile':
      glyph = <User className={cn(iconClass, 'text-on-surface-variant')} />;
      break;
    case 'catalog':
      glyph = <Sparkles className={cn(iconClass, 'text-tertiary')} />;
      break;
    case 'book':
    default:
      glyph = <BookOpen className={cn(iconClass, 'text-on-surface-variant')} />;
      break;
  }

  return (
    <span
      aria-hidden="true"
      className="w-8 h-8 rounded-lg bg-surface-container border border-outline-variant/50 flex items-center justify-center shrink-0"
    >
      {glyph}
    </span>
  );
}

const GROUP_LABELS: Record<CommandGroup, string> = {
  books: 'Books on Your Shelves',
  shelves: 'Shelves & Destinations',
  actions: 'Quick Actions',
  catalog: 'More Matches Online',
};

const GROUP_ORDER: readonly CommandGroup[] = [
  'books',
  'shelves',
  'actions',
  'catalog',
];

export function CommandPaletteDialog({
  isOpen,
  onClose,
  currentLibraryId,
  onOpenExport,
  onOpenProfile,
}: CommandPaletteDialogProps) {
  const navigate = useNavigate();
  const isOnline = useOnlineStatus();
  const librariesById = useEntityCacheStore(state => state.librariesById);
  const booksByKey = useEntityCacheStore(state => state.booksByKey);
  const readingStatesByBookKey = useEntityCacheStore(
    state => state.readingStatesByBookKey,
  );
  const isbnReadingStateIndex = useEntityCacheStore(
    state => state.isbnReadingStateIndex,
  );
  const theme = useAppStore(state => state.theme);
  const setTheme = useAppStore(state => state.setTheme);
  const claimedUsername = useAppStore(state => state.claimedUsername);

  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [remoteResults, setRemoteResults] = useState<RemoteSearchResult[]>([]);
  const [isSearchingRemote, setIsSearchingRemote] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const searchSeqRef = useRef(0);

  const trimmedQuery = query.trim();
  const normalizedQuery = normalizeText(trimmedQuery);

  const goTo = useCallback(
    (pathname: string) => {
      onClose();
      navigateWithViewTransition(navigate, pathname);
    },
    [navigate, onClose],
  );

  // Reset search state cleanly each time the palette opens or closes
  useEffect(() => {
    if (!isOpen) {
      setQuery('');
      setActiveIndex(0);
      setRemoteResults([]);
      setIsSearchingRemote(false);
      return;
    }
    const raf = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [isOpen]);

  const localLibraries = useMemo<Library[]>(() => {
    return Object.values(librariesById)
      .filter(lib => Boolean(lib && lib.id && lib.name))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [librariesById]);

  const localBookMatches = useMemo<CommandItem[]>(() => {
    const entries = Object.entries(booksByKey);
    if (entries.length === 0) {
      return [];
    }

    const scored: Array<{score: number; book: Book; libId: string}> = [];
    const seen = new Set<string>();

    for (const [entityKey, rawBook] of entries) {
      if (!rawBook || !rawBook.id || !rawBook.title) {
        continue;
      }
      const keyLibId =
        rawBook.libraryId ||
        (entityKey.includes(':') ? entityKey.split(':')[0] : '');
      if (!keyLibId) {
        continue;
      }
      const dedupeId = `${keyLibId}:${rawBook.id}`;
      if (seen.has(dedupeId)) {
        continue;
      }
      seen.add(dedupeId);

      const book =
        selectBookWithOverlay(
          {booksByKey, readingStatesByBookKey, isbnReadingStateIndex},
          keyLibId,
          rawBook.id,
        ) ?? rawBook;

      const libName =
        book.libraryName || librariesById[keyLibId]?.name || undefined;
      const secondary = [
        book.author,
        book.isbn,
        book.primaryGenre,
        book.series,
        libName,
      ]
        .filter(Boolean)
        .join(' ');

      const score = normalizedQuery
        ? scoreMatch(normalizedQuery, book.title, secondary)
        : book.readingStatus === 'reading'
          ? 90
          : book.readingStatus === 'want_to_read'
            ? 50
            : 20;

      if (score > 0) {
        scored.push({
          score: score + (keyLibId === currentLibraryId ? 5 : 0),
          book,
          libId: keyLibId,
        });
      }
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      return a.book.title.localeCompare(b.book.title);
    });

    const limit = normalizedQuery ? MAX_LOCAL_BOOKS : 4;
    return scored.slice(0, limit).map(({book, libId}) => {
      const shelfName =
        book.libraryName ||
        (librariesById[libId]?.name
          ? toTitleCase(librariesById[libId].name)
          : undefined);
      const targetPath = getBookDetailPath(libId, book.id, {
        username: claimedUsername,
        isOwned: Boolean(librariesById[libId]?.isOwner),
      });
      return {
        id: `book:${libId}:${book.id}`,
        group: 'books',
        title: book.title,
        subtitle: [book.author, shelfName].filter(Boolean).join(' · '),
        badge: formatStatusChip(book.readingStatus),
        coverUrl: book.coverUrl,
        icon: 'book',
        routeToPreload: targetPath,
        onSelect: () => goTo(targetPath),
      };
    });
  }, [
    booksByKey,
    claimedUsername,
    currentLibraryId,
    goTo,
    isbnReadingStateIndex,
    librariesById,
    normalizedQuery,
    readingStatesByBookKey,
  ]);

  // Debounced remote fallback via `catalog.search` (`includeLibraries: true`) when online and local hits are sparse
  useEffect(() => {
    if (
      !isOpen ||
      !isOnline ||
      normalizedQuery.length < 2 ||
      localBookMatches.length >= 5
    ) {
      setRemoteResults([]);
      setIsSearchingRemote(false);
      return;
    }

    const seq = ++searchSeqRef.current;
    setIsSearchingRemote(true);

    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const response = await trpcVanilla.catalog.search.query({
            query: trimmedQuery,
            includeLibraries: true,
          });
          if (searchSeqRef.current !== seq) {
            return;
          }
          const combined: RemoteSearchResult[] = [];
          const localBookIds = new Set(
            localBookMatches.map(item => item.id.toLowerCase()),
          );

          for (const item of response?.libraryMatches ?? []) {
            const candidateId = `book:${item.libraryId}:${item.bookId}`;
            if (localBookIds.has(candidateId.toLowerCase())) {
              continue;
            }
            combined.push({
              id: `remote-lib:${item.libraryId}:${item.bookId}`,
              title: item.title,
              author: item.author,
              libraryId: item.libraryId,
              libraryName: item.libraryName,
              coverUrl: item.coverUrl,
              source: 'library',
            });
          }

          for (const ext of response?.books ?? []) {
            combined.push({
              id: `remote-ext:${ext.isbn || ext.title}`,
              title: ext.title,
              author: ext.author,
              coverUrl: ext.coverUrl,
              source: 'external',
            });
          }

          setRemoteResults(combined.slice(0, MAX_REMOTE_RESULTS));
        } catch {
          if (searchSeqRef.current === seq) {
            setRemoteResults([]);
          }
        } finally {
          if (searchSeqRef.current === seq) {
            setIsSearchingRemote(false);
          }
        }
      })();
    }, 220);

    return () => {
      window.clearTimeout(timer);
    };
  }, [
    isOpen,
    isOnline,
    localBookMatches,
    normalizedQuery.length,
    trimmedQuery,
  ]);

  const shelfItems = useMemo<CommandItem[]>(() => {
    const readingRoomPath = getReadingRoomPath(claimedUsername);
    const items: CommandItem[] = [
      {
        id: 'dest:reading-room',
        group: 'shelves',
        title: 'Personal Reading Room',
        subtitle: 'Home dashboard, active reads & shelves',
        icon: 'reading',
        routeToPreload: readingRoomPath,
        onSelect: () => goTo(readingRoomPath),
      },
    ];

    for (const lib of localLibraries) {
      const targetPath = getLibraryPath(lib.id, {
        username: claimedUsername,
        isOwned: Boolean(lib.isOwner),
      });
      items.push({
        id: `shelf:${lib.id}`,
        group: 'shelves',
        title: toTitleCase(lib.name),
        subtitle:
          typeof lib.bookCount === 'number'
            ? `${lib.bookCount} ${lib.bookCount === 1 ? 'book' : 'books'}`
            : 'Library shelf',
        badge: lib.id === currentLibraryId ? 'Current' : undefined,
        icon: 'library',
        routeToPreload: targetPath,
        onSelect: () => goTo(targetPath),
      });
    }

    const isCurrentLibOwned = Boolean(
      currentLibraryId && librariesById[currentLibraryId]?.isOwner,
    );
    const constellationPath = currentLibraryId
      ? `${getLibraryPath(currentLibraryId, {username: claimedUsername, isOwned: isCurrentLibOwned})}/constellation`
      : getReadingVisualizerPath('constellation', claimedUsername);
    const timelinePath = currentLibraryId
      ? `${getLibraryPath(currentLibraryId, {username: claimedUsername, isOwned: isCurrentLibOwned})}/timeline`
      : getReadingVisualizerPath('timeline', claimedUsername);
    const mapPath = currentLibraryId
      ? `${getLibraryPath(currentLibraryId, {username: claimedUsername, isOwned: isCurrentLibOwned})}/map`
      : getReadingVisualizerPath('map', claimedUsername);
    const scopeLabel =
      currentLibraryId && librariesById[currentLibraryId]?.name
        ? toTitleCase(librariesById[currentLibraryId].name)
        : 'Reading Room';

    items.push(
      {
        id: 'dest:constellation',
        group: 'shelves',
        title: 'Thematic Constellations',
        subtitle: `Explore theme clusters in ${scopeLabel}`,
        icon: 'constellation',
        routeToPreload: constellationPath,
        onSelect: () => goTo(constellationPath),
      },
      {
        id: 'dest:timeline',
        group: 'shelves',
        title: 'Historical Timeline',
        subtitle: `Eras & publication years in ${scopeLabel}`,
        icon: 'timeline',
        routeToPreload: timelinePath,
        onSelect: () => goTo(timelinePath),
      },
      {
        id: 'dest:map',
        group: 'shelves',
        title: 'Literary World Map',
        subtitle: `Story settings across ${scopeLabel}`,
        icon: 'map',
        routeToPreload: mapPath,
        onSelect: () => goTo(mapPath),
      },
    );

    if (currentLibraryId) {
      const swipePath = `${getLibraryPath(currentLibraryId, {
        username: claimedUsername,
        isOwned: isCurrentLibOwned,
      })}/swipe`;
      items.push({
        id: 'dest:swipe',
        group: 'shelves',
        title: 'Have You Read It?',
        subtitle: `Swipe unread books in ${scopeLabel}`,
        icon: 'swipe',
        routeToPreload: swipePath,
        onSelect: () => goTo(swipePath),
      });
    }

    if (!normalizedQuery) {
      return items.slice(0, MAX_LOCAL_LIBRARIES + 4);
    }

    return items
      .map(item => ({
        item,
        score: scoreMatch(normalizedQuery, item.title, item.subtitle),
      }))
      .filter(entry => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .map(entry => entry.item);
  }, [
    claimedUsername,
    currentLibraryId,
    goTo,
    librariesById,
    localLibraries,
    normalizedQuery,
  ]);

  const actionItems = useMemo<CommandItem[]>(() => {
    const addTarget = currentLibraryId
      ? `/library/${encodeURIComponent(currentLibraryId)}/add`
      : '/reading/add?tab=search';
    const nextTheme =
      theme === 'light' ? 'dark' : theme === 'dark' ? 'system' : 'light';
    const nextThemeLabel =
      nextTheme === 'dark'
        ? 'Dark'
        : nextTheme === 'light'
          ? 'Light'
          : 'System';

    const items: CommandItem[] = [
      {
        id: 'action:add-book',
        group: 'actions',
        title: 'Add a Book',
        subtitle: currentLibraryId
          ? 'Search, scan ISBN, or photograph this shelf'
          : 'Search catalogs or log a read',
        icon: 'add',
        routeToPreload: addTarget,
        onSelect: () => goTo(addTarget),
      },
      {
        id: 'action:export',
        group: 'actions',
        title: 'Export Books (CSV / JSON)',
        subtitle: 'Download your Reading Room or library backup',
        icon: 'export',
        onSelect: () => {
          onClose();
          onOpenExport();
        },
      },
      {
        id: 'action:theme',
        group: 'actions',
        title: `Switch Theme to ${nextThemeLabel}`,
        subtitle: `Current appearance: ${theme}`,
        icon: 'theme',
        onSelect: () => {
          setTheme(nextTheme);
          onClose();
        },
      },
      {
        id: 'action:profile',
        group: 'actions',
        title: 'Account & Settings',
        subtitle: 'Profile, offline storage & preferences',
        icon: 'profile',
        onSelect: () => {
          onClose();
          onOpenProfile();
        },
      },
    ];

    if (!normalizedQuery) {
      return items;
    }

    return items
      .map(item => ({
        item,
        score: scoreMatch(normalizedQuery, item.title, item.subtitle),
      }))
      .filter(entry => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .map(entry => entry.item);
  }, [
    currentLibraryId,
    goTo,
    normalizedQuery,
    onClose,
    onOpenExport,
    onOpenProfile,
    setTheme,
    theme,
  ]);

  const remoteCommandItems = useMemo<CommandItem[]>(() => {
    return remoteResults.map(item => {
      if (item.source === 'library' && item.libraryId) {
        const bookId = item.id.split(':').slice(2).join(':');
        const targetPath = getBookDetailPath(item.libraryId, bookId, {
          username: claimedUsername,
          isOwned: Boolean(librariesById[item.libraryId]?.isOwner),
        });
        return {
          id: item.id,
          group: 'catalog',
          title: item.title,
          subtitle: [
            item.author,
            item.libraryName ? toTitleCase(item.libraryName) : undefined,
          ]
            .filter(Boolean)
            .join(' · '),
          badge: 'On Shelf',
          coverUrl: item.coverUrl,
          icon: 'book',
          routeToPreload: targetPath,
          onSelect: () => goTo(targetPath),
        };
      }
      const addUrl = `/reading/add?tab=search&q=${encodeURIComponent(item.title)}`;
      return {
        id: item.id,
        group: 'catalog',
        title: item.title,
        subtitle: item.author || 'Catalog match',
        badge: 'Add / Track',
        coverUrl: item.coverUrl,
        icon: 'catalog',
        routeToPreload: addUrl,
        onSelect: () => goTo(addUrl),
      };
    });
  }, [claimedUsername, goTo, librariesById, remoteResults]);

  const groupedSections = useMemo(() => {
    const byGroup: Record<CommandGroup, CommandItem[]> = {
      books: localBookMatches,
      shelves: shelfItems,
      actions: actionItems,
      catalog: remoteCommandItems,
    };

    return GROUP_ORDER.map(group => ({
      group,
      label: GROUP_LABELS[group],
      items: byGroup[group],
    })).filter(section => section.items.length > 0);
  }, [actionItems, localBookMatches, remoteCommandItems, shelfItems]);

  const flatItems = useMemo(
    () => groupedSections.flatMap(section => section.items),
    [groupedSections],
  );

  // Keep activeIndex in bounds whenever results change
  useEffect(() => {
    setActiveIndex(prev => {
      if (flatItems.length === 0) {
        return 0;
      }
      return Math.min(prev, flatItems.length - 1);
    });
  }, [flatItems.length]);

  const activeItem = flatItems[activeIndex];

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (flatItems.length === 0) {
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex(prev => (prev + 1) % flatItems.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex(prev => (prev - 1 + flatItems.length) % flatItems.length);
    } else if (event.key === 'Home') {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setActiveIndex(flatItems.length - 1);
    } else if (event.key === 'Enter' && activeItem) {
      event.preventDefault();
      activeItem.onSelect();
    }
  };

  let runningIndex = 0;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={open => {
        if (!open) {
          onClose();
        }
      }}
    >
      <DialogContent
        data-testid="command-palette-dialog"
        showCloseButton={false}
        className="sm:max-w-xl p-0 max-sm:p-0 max-sm:pt-2 max-sm:pb-[env(safe-area-inset-bottom,0px)] gap-0 overflow-hidden bg-surface border border-outline-variant/75 shadow-elevation-3"
      >
        <DialogHeader className="sr-only">
          <DialogTitle>Quick Search and Navigation</DialogTitle>
          <DialogDescription>
            Search your cached books, jump between libraries and visualizers, or
            trigger quick actions.
          </DialogDescription>
        </DialogHeader>

        {/* Search Input Header */}
        <div className="flex items-center gap-2.5 pl-4 pr-2.5 py-2.5 border-b border-outline-variant/60 bg-surface-container-low/60">
          <Search
            className="w-4 h-4 text-on-surface-variant shrink-0"
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls="command-palette-listbox"
            aria-activedescendant={
              activeItem ? `cmd-opt-${activeItem.id}` : undefined
            }
            aria-label="Search books, shelves, and actions"
            value={query}
            onChange={e => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Search books, shelves, or jump to a view…"
            data-testid="command-palette-input"
            className="w-full min-w-0 bg-transparent text-sm font-sans text-on-surface placeholder:text-on-surface-variant/80 focus:outline-none"
          />
          {isSearchingRemote ? (
            <Loader2
              className="w-4 h-4 text-tertiary animate-spin shrink-0"
              aria-label="Searching online catalog"
            />
          ) : !isOnline ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-surface-container text-[11px] font-sans font-medium text-on-surface-variant border border-outline-variant/60 shrink-0">
              <WifiOff className="w-3 h-3" aria-hidden="true" />
              <span>Local</span>
            </span>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Results Listbox */}
        <div
          id="command-palette-listbox"
          role="listbox"
          aria-label="Search results and quick commands"
          className="max-h-[min(60dvh,420px)] overflow-y-auto custom-scrollbar p-2 space-y-3"
        >
          {groupedSections.length === 0 ? (
            <div className="py-10 px-4 text-center space-y-2">
              <p className="font-display text-base font-semibold text-on-surface">
                No matching books or actions
              </p>
              <p className="font-sans text-xs text-on-surface-variant max-w-xs mx-auto">
                {isOnline
                  ? 'Try another title or author, or press below to search the global catalog.'
                  : 'You are offline — showing results from shelves cached on this device.'}
              </p>
              {trimmedQuery.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    goTo(
                      `/reading/add?tab=search&q=${encodeURIComponent(trimmedQuery)}`,
                    )
                  }
                  className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-on-primary text-xs font-sans font-semibold cursor-pointer hover:bg-primary/90"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Search catalog for &ldquo;{trimmedQuery}&rdquo;</span>
                </button>
              )}
            </div>
          ) : (
            groupedSections.map(section => (
              <div key={section.group} className="space-y-1">
                <div className="px-2.5 py-1 metadata-eyebrow text-[10px]">
                  {section.label}
                </div>
                {section.items.map(item => {
                  const itemIndex = runningIndex++;
                  const isActive = itemIndex === activeIndex;
                  return (
                    <button
                      key={item.id}
                      id={`cmd-opt-${item.id}`}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      onMouseEnter={() => {
                        setActiveIndex(itemIndex);
                        if (item.routeToPreload) {
                          preloadRouteByPathname(item.routeToPreload);
                        }
                      }}
                      onClick={item.onSelect}
                      className={cn(
                        'w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer min-h-[44px] border',
                        isActive
                          ? 'bg-surface-container border-outline-variant/80 text-on-surface'
                          : 'bg-transparent border-transparent text-on-surface hover:bg-surface-container-low',
                      )}
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <CommandItemIcon
                          icon={item.icon}
                          coverUrl={item.coverUrl}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="font-sans text-sm font-semibold text-on-surface truncate">
                            {item.title}
                          </div>
                          {item.subtitle && (
                            <div className="font-sans text-xs text-on-surface-variant truncate">
                              {item.subtitle}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {item.badge && (
                          <span className="px-2 py-0.5 rounded-md bg-surface-container-low border border-outline-variant/60 text-[11px] font-sans font-medium text-on-surface-variant">
                            {item.badge}
                          </span>
                        )}
                        {isActive && (
                          <CornerDownLeft
                            className="w-3.5 h-3.5 text-tertiary shrink-0"
                            aria-hidden="true"
                          />
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        {/* Footer Keyboard Legend */}
        <div className="px-4 py-2.5 border-t border-outline-variant/50 bg-surface-container-low/50 flex items-center justify-between gap-3 text-[11px] font-sans text-on-surface-variant">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded bg-surface border border-outline-variant/70 font-mono text-[10px]">
                ↑↓
              </kbd>
              <span>Move</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded bg-surface border border-outline-variant/70 font-mono text-[10px]">
                ↵
              </kbd>
              <span>Open</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded bg-surface border border-outline-variant/70 font-mono text-[10px]">
                Esc
              </kbd>
              <span>Close</span>
            </span>
          </div>
          <span className="inline-flex items-center gap-1 text-on-surface-variant">
            {theme === 'dark' ? (
              <Moon className="w-3 h-3" aria-hidden="true" />
            ) : (
              <Sun className="w-3 h-3" aria-hidden="true" />
            )}
            <span className="capitalize">{theme}</span>
          </span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
