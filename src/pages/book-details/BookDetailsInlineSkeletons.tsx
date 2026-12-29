export function EditorialProseSkeleton({
  lines = 4,
  testId = 'editorial-prose-skeleton',
}: {
  lines?: number;
  testId?: string;
}) {
  const widths = ['w-full', 'w-11/12', 'w-5/6', 'w-3/5', 'w-4/5'];
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading literary details"
      data-testid={testId}
      className="space-y-2.5 max-w-[68ch] py-1"
    >
      {Array.from({length: lines}, (_, idx) => (
        <div
          key={idx}
          className={`h-3.5 rounded archival-skeleton ${widths[idx % widths.length]}`}
        />
      ))}
    </div>
  );
}

export function ReviewListSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading reader notes and reviews"
      data-testid="review-list-skeleton"
      className="rounded-xl border border-outline-variant/50 bg-surface p-4 sm:p-5 space-y-3"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-full archival-skeleton shrink-0" />
          <div className="space-y-1.5">
            <div className="h-3.5 w-28 archival-skeleton rounded" />
            <div className="h-3 w-20 archival-skeleton rounded opacity-75" />
          </div>
        </div>
        <div className="h-3 w-16 archival-skeleton rounded opacity-70" />
      </div>
      <div className="space-y-2 pl-12">
        <div className="h-3.5 w-11/12 archival-skeleton rounded" />
        <div className="h-3.5 w-3/4 archival-skeleton rounded opacity-80" />
      </div>
    </div>
  );
}
