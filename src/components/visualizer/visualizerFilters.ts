import type {Book} from '../../types';

export type VisualizerStatusFilter =
  'all' | 'reading' | 'finished' | 'want_to_read' | 'unread';

export type VisualizerStatusKey = Exclude<VisualizerStatusFilter, 'all'>;

export interface VisualizerStatusOption {
  value: VisualizerStatusFilter;
  label: string;
  shortLabel: string;
}

export const VISUALIZER_STATUS_OPTIONS: readonly VisualizerStatusOption[] = [
  {value: 'all', label: 'All Statuses', shortLabel: 'All'},
  {value: 'reading', label: 'Reading', shortLabel: 'Reading'},
  {value: 'finished', label: 'Finished', shortLabel: 'Finished'},
  {value: 'want_to_read', label: 'Want to Read', shortLabel: 'Want to Read'},
  {value: 'unread', label: 'Unread', shortLabel: 'Unread'},
];

const VALID_STATUS_SET = new Set<VisualizerStatusFilter>([
  'all',
  'reading',
  'finished',
  'want_to_read',
  'unread',
]);

export function parseVisualizerStatusFilter(
  raw: string | null,
): VisualizerStatusFilter {
  if (raw && VALID_STATUS_SET.has(raw as VisualizerStatusFilter)) {
    return raw as VisualizerStatusFilter;
  }
  return 'all';
}

export function normalizeBookReadingStatus(
  status?: Book['readingStatus'],
): VisualizerStatusKey {
  if (
    status === 'reading' ||
    status === 'finished' ||
    status === 'want_to_read'
  ) {
    return status;
  }
  return 'unread';
}

export function matchesVisualizerStatus(
  book: {readingStatus?: Book['readingStatus']},
  statusFilter: VisualizerStatusFilter,
): boolean {
  if (statusFilter === 'all') {
    return true;
  }
  return normalizeBookReadingStatus(book.readingStatus) === statusFilter;
}

export function computeReadingStatusCounts(
  books: ReadonlyArray<{readingStatus?: Book['readingStatus']}>,
): Record<VisualizerStatusFilter, number> {
  const counts: Record<VisualizerStatusFilter, number> = {
    all: books.length,
    reading: 0,
    finished: 0,
    want_to_read: 0,
    unread: 0,
  };
  for (const book of books) {
    counts[normalizeBookReadingStatus(book.readingStatus)] += 1;
  }
  return counts;
}

export function scrollToVisualizerControls(sectionId: string): void {
  if (typeof document === 'undefined') {
    return;
  }
  const el = document.getElementById(sectionId);
  if (el && typeof el.scrollIntoView === 'function') {
    el.scrollIntoView({behavior: 'smooth', block: 'start'});
  }
}
