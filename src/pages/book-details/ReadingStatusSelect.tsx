import {memo, useEffect, useRef, useState} from 'react';
import {toast} from 'sonner';
import {useAuth} from '../../stores/authStore';
import {useOnlineStatus} from '../../hooks/useOnlineStatus';
import {cn} from '../../lib/utils';
import {
  type Book,
  type BookDetailsPayload,
  type OptimisticBookPatch,
} from './useBook';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/ui/select';

interface ReadingStatusSelectProps {
  libraryId: string;
  bookId: string;
  book: Book;
  bookBase: Book | null;
  bookDetails: BookDetailsPayload | null;
  canEdit: boolean;
  updateBookOptimistically: (partialBook: OptimisticBookPatch) => void;
  updateReadingStatus: (
    status: 'unset' | 'want_to_read' | 'reading' | 'finished' | 'abandoned',
  ) => Promise<void>;
}

export const ReadingStatusSelect = memo(
  ({
    libraryId,
    bookId,
    book,
    bookBase,
    bookDetails,
    updateBookOptimistically,
    updateReadingStatus,
  }: ReadingStatusSelectProps) => {
    const {user} = useAuth();
    const isOnline = useOnlineStatus();
    const [isCommittingPulse, setIsCommittingPulse] = useState(false);
    const pulseTimerRef = useRef<number | null>(null);

    useEffect(() => {
      return () => {
        if (pulseTimerRef.current !== null) {
          window.clearTimeout(pulseTimerRef.current);
        }
      };
    }, []);

    const currentStatus = book.readingStatus || 'unset';

    return (
      <section
        data-no-swipe="true"
        className={cn(
          'flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 bento-card p-3.5 sm:p-4 w-full sm:w-fit',
          isCommittingPulse && 'animate-archival-ink-press',
        )}
      >
        <label
          htmlFor="readingStatus"
          className="metadata-eyebrow shrink-0 pr-2"
        >
          Reading Status
        </label>
        <Select
          value={currentStatus}
          onValueChange={async (val: string) => {
            if (!libraryId || !bookId || !user || !isOnline) {
              return;
            }
            const newStatus = val as
              'unset' | 'want_to_read' | 'reading' | 'finished' | 'abandoned';
            const originalBookBase = bookBase ? {...bookBase} : null;
            const originalBookDetails = bookDetails ? {...bookDetails} : null;

            // Optimistic update + 180ms tactile bookmark ink-press
            setIsCommittingPulse(true);
            if (pulseTimerRef.current !== null) {
              window.clearTimeout(pulseTimerRef.current);
            }
            pulseTimerRef.current = window.setTimeout(() => {
              setIsCommittingPulse(false);
            }, 200);
            updateBookOptimistically({
              readingStatus: newStatus,
            });

            try {
              await updateReadingStatus(newStatus);
              toast.success('Reading status updated');
            } catch {
              updateBookOptimistically({
                ...originalBookBase,
                ...originalBookDetails,
              });
              toast.error('Failed to update status');
            }
          }}
          disabled={!user || !isOnline}
        >
          <SelectTrigger
            id="readingStatus"
            title={!isOnline ? 'Unavailable while offline' : undefined}
            data-no-swipe="true"
            className="min-w-[190px] h-9 bg-surface-container-low text-on-surface border-outline-variant/70 font-medium"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent data-no-swipe="true">
            <SelectItem value="unset">Not Started</SelectItem>
            <SelectItem value="want_to_read">Want to Read</SelectItem>
            <SelectItem value="reading">Currently Reading</SelectItem>
            <SelectItem value="finished">Finished</SelectItem>
            <SelectItem value="abandoned">Abandoned</SelectItem>
          </SelectContent>
        </Select>
      </section>
    );
  },
);
