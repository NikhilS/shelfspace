export interface SkipToContentLinkProps {
  targetId?: string;
  label?: string;
}

export function SkipToContentLink({
  targetId = 'main-content',
  label = 'Skip to main content',
}: SkipToContentLinkProps) {
  return (
    <a
      href={`#${targetId}`}
      className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-2 focus:rounded-lg focus:bg-primary focus:text-on-primary focus:text-xs focus:font-sans focus:font-semibold focus:shadow-elevation-2 focus:outline-none focus:ring-2 focus:ring-primary/40"
    >
      {label}
    </a>
  );
}
