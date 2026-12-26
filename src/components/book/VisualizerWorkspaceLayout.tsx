import type React from 'react';
import {useEffect, useState} from 'react';
import {Link} from 'react-router-dom';
import {Clock, Globe2, Sparkles} from 'lucide-react';
import {
  getVisualizersForScope,
  type VisualizerId,
} from '../../constants/visualizerDescriptors';
import {preloadRouteChunk} from '../../lib/routePreload';
import {cn} from '../../lib/utils';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';

const ATLAS_PERSPECTIVE_IDS: readonly VisualizerId[] = [
  'timeline',
  'worldMap',
  'constellation',
];

const SHORT_LABELS: Record<string, string> = {
  timeline: 'Timeline',
  worldMap: 'World Map',
  constellation: 'Constellations',
};

function PerspectiveIcon({id}: {id: VisualizerId}) {
  switch (id) {
    case 'timeline':
      return <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
    case 'worldMap':
      return <Globe2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
    case 'constellation':
    case 'readSwipe':
    default:
      return <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
  }
}

export interface VisualizerPerspectiveNavProps {
  activeVisualizer: 'timeline' | 'worldMap' | 'constellation';
  libraryId?: string;
  className?: string;
}

/**
 * Unified cross-visualizer switcher allowing readers to jump directly between
 * Historical Timeline, Literary World Map, and Thematic Constellations while
 * preserving library vs. Reading Room scope and preloading route chunks on hover.
 */
export function VisualizerPerspectiveNav({
  activeVisualizer,
  libraryId,
  className,
}: VisualizerPerspectiveNavProps) {
  const scope = libraryId ? 'library' : 'readingRoom';
  const basePath = libraryId ? `/library/${libraryId}` : '/reading';

  const perspectives = getVisualizersForScope(scope, {
    showReadSwipe: false,
  }).filter(descriptor => ATLAS_PERSPECTIVE_IDS.includes(descriptor.id));

  return (
    <nav
      aria-label="Switch perspective"
      className={cn(
        'inline-flex items-center gap-1 p-1 rounded-lg bg-surface-container border border-outline-variant/60 overflow-x-auto hide-scrollbar max-w-full',
        className,
      )}
    >
      {perspectives.map(descriptor => {
        const isCurrent = descriptor.id === activeVisualizer;
        const targetHref = `${basePath}${descriptor.routeSuffix}`;
        return (
          <Link
            key={descriptor.id}
            to={targetHref}
            aria-current={isCurrent ? 'page' : undefined}
            onMouseEnter={() => preloadRouteChunk(descriptor.preloadKey)}
            onFocus={() => preloadRouteChunk(descriptor.preloadKey)}
            onTouchStart={() => preloadRouteChunk(descriptor.preloadKey)}
            className={cn(
              'inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 min-h-[34px] rounded-md text-xs font-sans whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40',
              isCurrent
                ? 'bg-surface text-primary font-semibold shadow-2xs border border-outline-variant/60'
                : 'text-on-surface-variant hover:text-on-surface hover:bg-surface/60 border border-transparent font-medium',
            )}
          >
            <PerspectiveIcon id={descriptor.id} />
            <span>{SHORT_LABELS[descriptor.id] ?? descriptor.title}</span>
          </Link>
        );
      })}
    </nav>
  );
}

function readIsMobileViewport(): boolean {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return false;
  }
  return window.matchMedia('(max-width: 1023px)').matches;
}

export interface VisualizerWorkspaceLayoutProps {
  toolbar?: React.ReactNode;
  stage: React.ReactNode;
  inspector: React.ReactNode;
  inspectorOpen: boolean;
  onInspectorOpenChange?: (open: boolean) => void;
  /**
   * - `persistent-rail`: always reserves the right inspector column on `lg+` so
   *   selecting/deselecting an item NEVER changes stage width or triggers ResizeObserver thrash.
   * - `collapsible-rail`: docks the inspector as a non-overlapping flex rail beside the stage
   *   when open, and yields full width to the stage when closed.
   */
  desktopRailMode?: 'persistent-rail' | 'collapsible-rail';
  /**
   * When true on `< lg` viewports, displays `inspector` inside an accessible `<Dialog>`
   * sheet when `inspectorOpen` is true.
   */
  mobileSheet?: boolean;
  mobileSheetTitle?: string;
  mobileSheetDescription?: string;
  mobileSheetAriaLabel?: string;
  mobileSheetClassName?: string;
  stageClassName?: string;
  railClassName?: string;
  className?: string;
}

/**
 * Shared Warm Archival Studio workspace layout for all full-screen visualizers.
 * Eliminates stage resize thrash (`col-span-12 -> 8`) and canvas-occluding overlays
 * by docking the curatorial inspector into a dedicated desktop rail with an
 * accessible mobile sheet / sibling container below `lg`.
 */
export function VisualizerWorkspaceLayout({
  toolbar,
  stage,
  inspector,
  inspectorOpen,
  onInspectorOpenChange,
  desktopRailMode = 'persistent-rail',
  mobileSheet = false,
  mobileSheetTitle = 'Inspector Details',
  mobileSheetDescription = 'Inspect selected books and annotations.',
  mobileSheetAriaLabel,
  mobileSheetClassName,
  stageClassName,
  railClassName,
  className,
}: VisualizerWorkspaceLayoutProps) {
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    readIsMobileViewport(),
  );

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return undefined;
    }

    const mediaQuery = window.matchMedia('(max-width: 1023px)');
    setIsMobileViewport(mediaQuery.matches);

    const handleChange = (event: MediaQueryListEvent) => {
      setIsMobileViewport(event.matches);
    };

    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleChange);
      return () => mediaQuery.removeEventListener('change', handleChange);
    }
    mediaQuery.addListener(handleChange);
    return () => mediaQuery.removeListener(handleChange);
  }, []);

  const showInlineInspector =
    desktopRailMode === 'persistent-rail'
      ? !isMobileViewport || !mobileSheet
      : inspectorOpen && (!isMobileViewport || !mobileSheet);

  const showMobileDialog = mobileSheet && isMobileViewport && inspectorOpen;

  return (
    <div className={cn('@container flex flex-col gap-3', className)}>
      {toolbar}

      <div className="flex flex-col lg:flex-row lg:items-start gap-4 min-w-0">
        <div className={cn('min-w-0 flex-1', stageClassName)}>{stage}</div>

        {showInlineInspector && (
          <div
            className={cn(
              'w-full lg:w-[368px] xl:w-[396px] shrink-0 min-w-0',
              railClassName,
            )}
          >
            {inspector}
          </div>
        )}
      </div>

      {mobileSheet && (
        <Dialog
          open={showMobileDialog}
          onOpenChange={open => {
            if (!open) {
              onInspectorOpenChange?.(false);
            }
          }}
        >
          <DialogContent
            aria-label={mobileSheetAriaLabel}
            className={cn(
              'max-h-[85dvh] overflow-y-auto p-4 sm:p-5',
              mobileSheetClassName,
            )}
          >
            <DialogHeader className="sr-only">
              <DialogTitle>{mobileSheetTitle}</DialogTitle>
              <DialogDescription>{mobileSheetDescription}</DialogDescription>
            </DialogHeader>
            {inspector}
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
