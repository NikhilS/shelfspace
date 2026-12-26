import type React from 'react';
import {useEffect, useState} from 'react';
import {cn} from '../../lib/utils';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';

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
  /**
   * Controls whether `toolbar` renders above or below the primary stage + inspector workspace.
   * Defaults to `'top'`; pass `'bottom'` to give the stage full above-the-fold prominence.
   */
  toolbarPosition?: 'top' | 'bottom';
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
  toolbarPosition = 'top',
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
      {toolbarPosition === 'top' ? toolbar : null}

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

      {toolbarPosition === 'bottom' ? toolbar : null}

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
              'flex flex-col gap-0 max-h-[88dvh] overflow-hidden p-0 max-sm:p-0 max-sm:pt-2 max-sm:pb-0 sm:p-0 sm:pt-3',
              mobileSheetClassName,
            )}
          >
            <DialogHeader className="sr-only">
              <DialogTitle>{mobileSheetTitle}</DialogTitle>
              <DialogDescription>{mobileSheetDescription}</DialogDescription>
            </DialogHeader>
            <div className="flex items-center min-h-[36px] sm:min-h-[48px] px-4 sm:px-5 pr-14 sm:pr-14 pb-2 sm:pb-3 border-b border-outline-variant/45 shrink-0 min-w-0">
              <span className="metadata-eyebrow truncate">
                {mobileSheetTitle}
              </span>
            </div>
            <div
              data-testid="visualizer-mobile-sheet-body"
              className="min-w-0 w-full flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-4 pt-4 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:px-5 sm:pt-4 sm:pb-5 custom-scrollbar [&>aside]:border-0 [&>aside]:bg-transparent [&>aside]:shadow-none [&>aside]:p-0 [&>aside]:rounded-none"
            >
              {inspector}
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
