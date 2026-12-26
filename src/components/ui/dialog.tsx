import * as React from 'react';
import * as dialogPrimitive from '@radix-ui/react-dialog';
import {XIcon} from 'lucide-react';

import {cn, triggerHaptics} from '../../lib/utils';
import {useModalBackDismiss} from '../../hooks/useModalBackDismiss';

interface DialogDismissContextValue {
  requestClose: () => void;
}

const DialogDismissContext =
  React.createContext<DialogDismissContextValue | null>(null);

const SWIPE_DISMISS_DISTANCE_PX = 88;
const SWIPE_DISMISS_VELOCITY_PX_PER_MS = 0.55;
const MOBILE_SHEET_BREAKPOINT_PX = 640;

function isMobileSheetViewport(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  return window.innerWidth < MOBILE_SHEET_BREAKPOINT_PX;
}

function findScrollableAncestorOffset(
  target: EventTarget | null,
  boundary: HTMLElement | null,
): number {
  if (!(target instanceof HTMLElement) || !boundary) {
    return 0;
  }
  let node: HTMLElement | null = target;
  while (node && node !== boundary) {
    if (node.scrollHeight > node.clientHeight && node.scrollTop > 0) {
      return node.scrollTop;
    }
    node = node.parentElement;
  }
  return boundary.scrollTop > 0 ? boundary.scrollTop : 0;
}

export function Dialog({
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  children,
  ...props
}: dialogPrimitive.DialogProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen);
  const isControlled = controlledOpen !== undefined;
  const isOpen = isControlled ? controlledOpen : uncontrolledOpen;

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      if (!isControlled) {
        setUncontrolledOpen(nextOpen);
      }
      onOpenChange?.(nextOpen);
    },
    [isControlled, onOpenChange],
  );

  const requestClose = React.useCallback(() => {
    handleOpenChange(false);
  }, [handleOpenChange]);

  useModalBackDismiss(Boolean(isOpen), requestClose);

  const contextValue = React.useMemo(() => ({requestClose}), [requestClose]);

  return (
    <DialogDismissContext.Provider value={contextValue}>
      <dialogPrimitive.Root
        open={isOpen}
        onOpenChange={handleOpenChange}
        {...props}
      >
        {children}
      </dialogPrimitive.Root>
    </DialogDismissContext.Provider>
  );
}

const DialogTrigger = dialogPrimitive.Trigger;
const DialogPortal = dialogPrimitive.Portal;
const DialogClose = dialogPrimitive.Close;

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof dialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof dialogPrimitive.Overlay>
>(({className, ...props}, ref) => (
  <dialogPrimitive.Overlay
    ref={ref}
    className={cn(
      'fixed inset-0 z-50 bg-black/45 backdrop-blur-xs data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
      className,
    )}
    {...props}
  />
));
DialogOverlay.displayName = dialogPrimitive.Overlay.displayName;

const DialogContent = React.forwardRef<
  React.ElementRef<typeof dialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof dialogPrimitive.Content> & {
    showCloseButton?: boolean;
    showDragHandle?: boolean;
    overlayClassName?: string;
  }
>(
  (
    {
      className,
      overlayClassName,
      children,
      showCloseButton = true,
      showDragHandle = true,
      onTouchStart,
      onTouchMove,
      onTouchEnd,
      onTouchCancel,
      ...props
    },
    forwardedRef,
  ) => {
    const dismissContext = React.useContext(DialogDismissContext);
    const contentRef = React.useRef<HTMLDivElement | null>(null);
    const fallbackCloseRef = React.useRef<HTMLButtonElement | null>(null);
    const dragStateRef = React.useRef<{
      active: boolean;
      startedOnHandle: boolean;
      startY: number;
      startX: number;
      startTimeMs: number;
      currentDeltaY: number;
      lockedAxis: 'none' | 'vertical' | 'horizontal';
    }>({
      active: false,
      startedOnHandle: false,
      startY: 0,
      startX: 0,
      startTimeMs: 0,
      currentDeltaY: 0,
      lockedAxis: 'none',
    });

    const setMergedRef = React.useCallback(
      (node: HTMLDivElement | null) => {
        contentRef.current = node;
        if (typeof forwardedRef === 'function') {
          forwardedRef(node);
        } else if (forwardedRef) {
          forwardedRef.current = node;
        }
      },
      [forwardedRef],
    );

    const dismissSheet = React.useCallback(() => {
      if (dismissContext) {
        dismissContext.requestClose();
        return;
      }
      fallbackCloseRef.current?.click();
    }, [dismissContext]);

    const resetSheetTransform = React.useCallback((animateSnap: boolean) => {
      const el = contentRef.current;
      if (!el) {
        return;
      }
      if (animateSnap) {
        el.style.transition = 'transform 180ms cubic-bezier(0.16, 1, 0.3, 1)';
        el.style.transform = 'translate3d(0, 0px, 0)';
        const clearTransition = () => {
          if (contentRef.current === el) {
            el.style.transition = '';
            el.style.transform = '';
          }
        };
        window.setTimeout(clearTransition, 190);
      } else {
        el.style.transition = '';
        el.style.transform = '';
      }
    }, []);

    const handleTouchStart = (event: React.TouchEvent<HTMLDivElement>) => {
      onTouchStart?.(event);
      if (
        !showDragHandle ||
        !isMobileSheetViewport() ||
        event.touches.length !== 1
      ) {
        dragStateRef.current.active = false;
        return;
      }

      const target = event.target as HTMLElement | null;
      const startedOnHandle = Boolean(
        target?.closest('[data-testid="dialog-sheet-drag-handle"]'),
      );

      // Avoid interfering with text inputs or sliders unless dragging the handle directly
      if (
        !startedOnHandle &&
        Boolean(target?.closest('input, textarea, select, [role="slider"]'))
      ) {
        dragStateRef.current.active = false;
        return;
      }

      if (
        !startedOnHandle &&
        findScrollableAncestorOffset(event.target, contentRef.current) > 0
      ) {
        dragStateRef.current.active = false;
        return;
      }

      const touch = event.touches[0];
      if (!touch) {
        return;
      }

      dragStateRef.current = {
        active: true,
        startedOnHandle,
        startY: touch.clientY,
        startX: touch.clientX,
        startTimeMs: Date.now(),
        currentDeltaY: 0,
        lockedAxis: 'none',
      };
    };

    const handleTouchMove = (event: React.TouchEvent<HTMLDivElement>) => {
      onTouchMove?.(event);
      const state = dragStateRef.current;
      if (!state.active || event.touches.length !== 1) {
        return;
      }

      const touch = event.touches[0];
      if (!touch) {
        return;
      }

      const rawDeltaY = touch.clientY - state.startY;
      const rawDeltaX = touch.clientX - state.startX;

      if (state.lockedAxis === 'none') {
        if (
          Math.abs(rawDeltaX) > 10 &&
          Math.abs(rawDeltaX) > Math.abs(rawDeltaY)
        ) {
          state.lockedAxis = 'horizontal';
          state.active = false;
          return;
        }
        if (Math.abs(rawDeltaY) > 6) {
          if (rawDeltaY < 0 && !state.startedOnHandle) {
            // Upward swipe inside content should scroll normally
            state.active = false;
            return;
          }
          state.lockedAxis = 'vertical';
        }
      }

      if (state.lockedAxis !== 'vertical') {
        return;
      }

      if (
        !state.startedOnHandle &&
        findScrollableAncestorOffset(event.target, contentRef.current) > 0
      ) {
        state.active = false;
        resetSheetTransform(true);
        return;
      }

      const clampedDeltaY = Math.max(0, rawDeltaY);
      state.currentDeltaY = clampedDeltaY;
      const el = contentRef.current;
      if (el) {
        el.style.transition = 'none';
        el.style.transform = `translate3d(0, ${clampedDeltaY}px, 0)`;
      }
    };

    const finalizeTouchGesture = () => {
      const state = dragStateRef.current;
      if (!state.active) {
        return;
      }
      state.active = false;

      if (state.lockedAxis !== 'vertical' || state.currentDeltaY <= 0) {
        resetSheetTransform(false);
        return;
      }

      const elapsedMs = Math.max(1, Date.now() - state.startTimeMs);
      const velocity = state.currentDeltaY / elapsedMs;

      if (
        state.currentDeltaY >= SWIPE_DISMISS_DISTANCE_PX ||
        (state.currentDeltaY >= 32 &&
          velocity >= SWIPE_DISMISS_VELOCITY_PX_PER_MS)
      ) {
        triggerHaptics(12);
        resetSheetTransform(false);
        dismissSheet();
      } else {
        resetSheetTransform(true);
      }
    };

    const handleTouchEnd = (event: React.TouchEvent<HTMLDivElement>) => {
      onTouchEnd?.(event);
      finalizeTouchGesture();
    };

    const handleTouchCancel = (event: React.TouchEvent<HTMLDivElement>) => {
      onTouchCancel?.(event);
      dragStateRef.current.active = false;
      resetSheetTransform(true);
    };

    return (
      <DialogPortal>
        <DialogOverlay className={overlayClassName} />
        <dialogPrimitive.Content
          ref={setMergedRef}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchCancel}
          className={cn(
            'fixed z-50 grid w-full gap-4 border border-outline-variant/80 bg-surface p-6 shadow-elevation-3 duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
            'max-sm:bottom-0 max-sm:left-0 max-sm:right-0 max-sm:rounded-t-2xl max-sm:rounded-b-none max-sm:max-h-[92dvh] max-sm:p-5 max-sm:pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] max-sm:data-[state=open]:slide-in-from-bottom max-sm:data-[state=closed]:slide-out-to-bottom',
            'sm:top-[50%] sm:left-[50%] sm:max-w-lg sm:translate-x-[-50%] sm:translate-y-[-50%] sm:rounded-2xl sm:data-[state=closed]:zoom-out-95 sm:data-[state=open]:zoom-in-95 sm:data-[state=closed]:slide-out-to-left-1/2 sm:data-[state=closed]:slide-out-to-top-[48%] sm:data-[state=open]:slide-in-from-left-1/2 sm:data-[state=open]:slide-in-from-top-[48%]',
            className,
          )}
          {...props}
        >
          {showDragHandle && (
            <div
              data-testid="dialog-sheet-drag-handle"
              className="w-full py-2 -mt-2 mb-0.5 sm:hidden flex items-center justify-center flex-shrink-0 touch-none cursor-grab active:cursor-grabbing select-none"
              aria-hidden="true"
            >
              <div className="w-10 h-1 rounded-full bg-outline-variant/75" />
            </div>
          )}
          {children}
          <dialogPrimitive.Close
            ref={fallbackCloseRef}
            className="sr-only pointer-events-none"
            tabIndex={-1}
            aria-hidden="true"
          />
          {showCloseButton && (
            <dialogPrimitive.Close className="absolute right-4 top-4 sm:right-6 sm:top-6 rounded-lg p-1.5 opacity-70 ring-offset-background transition-all hover:opacity-100 hover:bg-surface-container focus:outline-none focus:ring-2 focus:ring-primary/40 disabled:pointer-events-none w-9 h-9 sm:w-8 sm:h-8 flex items-center justify-center text-on-surface-variant cursor-pointer">
              <XIcon className="h-4 w-4" />
              <span className="sr-only">Close</span>
            </dialogPrimitive.Close>
          )}
        </dialogPrimitive.Content>
      </DialogPortal>
    );
  },
);
DialogContent.displayName = dialogPrimitive.Content.displayName;

function DialogHeader({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('flex flex-col space-y-1.5 text-left', className)}
      {...props}
    />
  );
}
DialogHeader.displayName = 'DialogHeader';

function DialogFooter({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2',
        className,
      )}
      {...props}
    />
  );
}
DialogFooter.displayName = 'DialogFooter';

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof dialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof dialogPrimitive.Title>
>(({className, ...props}, ref) => (
  <dialogPrimitive.Title
    ref={ref}
    className={cn(
      'font-display text-xl sm:text-2xl font-semibold tracking-tight text-on-surface',
      className,
    )}
    {...props}
  />
));
DialogTitle.displayName = dialogPrimitive.Title.displayName;

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof dialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof dialogPrimitive.Description>
>(({className, ...props}, ref) => (
  <dialogPrimitive.Description
    ref={ref}
    className={cn(
      'font-sans text-sm text-on-surface-variant leading-relaxed',
      className,
    )}
    {...props}
  />
));
DialogDescription.displayName = dialogPrimitive.Description.displayName;

export {
  DialogPortal,
  DialogOverlay,
  DialogTrigger,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
};
