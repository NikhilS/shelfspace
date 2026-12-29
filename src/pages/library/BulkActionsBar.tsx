import {useEffect, useState} from 'react';
import {m, AnimatePresence} from 'motion/react';
import {Trash2, X} from 'lucide-react';
import {Button} from '../../components/ui/button';
import {Badge} from '../../components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/ui/select';

export interface BulkActionsBarProps {
  selectedCount: number;
  onClear: () => void;
  onStatusChange: (status: string) => void;
  onDeleteSelected?: () => void | Promise<void>;
}

export function BulkActionsBar({
  selectedCount,
  onClear,
  onStatusChange,
  onDeleteSelected,
}: BulkActionsBarProps) {
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);

  useEffect(() => {
    if (selectedCount === 0 && isConfirmingDelete) {
      setIsConfirmingDelete(false);
    }
  }, [selectedCount, isConfirmingDelete]);

  return (
    <AnimatePresence>
      {selectedCount > 0 && (
        <m.div
          data-testid="bulk-actions-bar"
          initial={{y: 96, opacity: 0}}
          animate={{y: 0, opacity: 1}}
          exit={{y: 96, opacity: 0}}
          className="fixed bottom-[max(1.25rem,calc(0.75rem+env(safe-area-inset-bottom,0px)))] left-1/2 -translate-x-1/2 max-w-[calc(100vw-1.5rem)] bg-surface border border-outline-variant/65 px-3.5 sm:px-5 py-2.5 sm:py-3 rounded-2xl sm:rounded-full shadow-elevation-3 flex flex-wrap sm:flex-nowrap items-center justify-center gap-2.5 sm:gap-4 z-[60] architectural-shadow"
        >
          <div className="flex items-center gap-1.5">
            <Badge
              variant="default"
              size="default"
              className="font-mono tabular-nums font-bold"
            >
              {selectedCount}
            </Badge>
            <span className="font-sans text-xs sm:text-sm font-medium text-on-surface whitespace-nowrap">
              selected
            </span>
          </div>

          {!isConfirmingDelete ? (
            <>
              <div className="flex items-center gap-2 border-l border-outline-variant/45 pl-2.5 sm:pl-4">
                <span className="text-xs font-label-caps text-on-surface-variant hidden md:inline">
                  Status
                </span>
                <Select onValueChange={onStatusChange} value="">
                  <SelectTrigger
                    aria-label="Set reading status for selected books"
                    className="bg-surface-container-low border-outline-variant/60 rounded-lg px-3 py-1.5 text-xs sm:text-sm font-sans text-on-surface hover:bg-surface-container transition-colors shadow-2xs min-w-[128px] sm:min-w-[152px] h-9"
                  >
                    <SelectValue placeholder="Set status..." />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="want_to_read">Want to Read</SelectItem>
                    <SelectItem value="reading">Currently Reading</SelectItem>
                    <SelectItem value="finished">Finished</SelectItem>
                    <SelectItem value="abandoned">Abandoned</SelectItem>
                    <SelectItem value="unset">Remove Status</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {onDeleteSelected && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="bulk-delete-trigger"
                  onClick={() => setIsConfirmingDelete(true)}
                  className="min-h-[36px] px-3 rounded-lg text-xs font-semibold text-error border-error/30 hover:bg-error/10 hover:text-error gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Delete</span>
                </Button>
              )}

              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={onClear}
                className="rounded-full min-w-[38px] min-h-[38px] sm:min-w-[40px] sm:min-h-[40px]"
                title="Clear selection"
                aria-label="Clear selection"
              >
                <X size={17} strokeWidth={2} />
              </Button>
            </>
          ) : (
            <div className="flex items-center gap-2 border-l border-outline-variant/45 pl-2.5 sm:pl-4">
              <span className="font-sans text-xs font-medium text-on-surface whitespace-nowrap">
                Delete {selectedCount} {selectedCount === 1 ? 'book' : 'books'}?
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="bulk-delete-cancel"
                onClick={() => setIsConfirmingDelete(false)}
                className="min-h-[36px] px-3 rounded-lg text-xs font-semibold"
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                data-testid="bulk-delete-confirm"
                onClick={() => {
                  setIsConfirmingDelete(false);
                  void onDeleteSelected?.();
                }}
                className="min-h-[36px] px-3.5 rounded-lg text-xs font-semibold bg-error text-on-error hover:bg-error/90"
              >
                Confirm Delete
              </Button>
            </div>
          )}
        </m.div>
      )}
    </AnimatePresence>
  );
}
