/**
 * Standardized Date and Firestore Timestamp formatting utilities.
 * Powered by cached native Intl.DateTimeFormat instances.
 */

const shortDateFormatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

export function formatFirestoreDate(
  dateValue?: unknown,
  fallback = 'Unknown date',
): string {
  if (!dateValue) {
    return fallback;
  }

  const asRecord = dateValue as Record<string, unknown>;
  if (typeof asRecord.toDate === 'function') {
    return (asRecord.toDate as () => Date)().toLocaleDateString();
  }
  if (typeof asRecord.seconds === 'number') {
    return new Date(asRecord.seconds * 1000).toLocaleDateString();
  }

  const dateObj = new Date(dateValue as string | number);
  if (!isNaN(dateObj.getTime())) {
    return dateObj.toLocaleDateString();
  }

  return fallback;
}

/**
 * Formats a Date or timestamp as "MMM d, yyyy" (e.g., "Oct 17, 2026").
 */
export function formatShortDate(date: Date | number): string {
  const d = typeof date === 'number' ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) {
    return 'Unknown';
  }
  return shortDateFormatter.format(d);
}
