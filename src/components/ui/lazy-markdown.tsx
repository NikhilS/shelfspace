import {Suspense, lazy} from 'react';

const LazyReactMarkdown = lazy(() => import('react-markdown'));

const MARKDOWN_SYNTAX_PATTERN =
  /(^|\n)\s*(#{1,6}\s|[-*+]\s|\d+\.\s|>\s|```)|(\*\*|__|`|\[[^\]]+\]\([^)]+\))/;

export function hasMarkdownSyntax(text: string): boolean {
  return MARKDOWN_SYNTAX_PATTERN.test(text);
}

function PlainParagraphs({content}: {content: string}) {
  const paragraphs = content
    .split(/\n{2,}/)
    .map(p => p.trim())
    .filter(Boolean);

  if (paragraphs.length === 0) {
    return null;
  }

  return (
    <>
      {paragraphs.map((paragraph, index) => (
        <p key={index}>{paragraph}</p>
      ))}
    </>
  );
}

export interface LazyMarkdownProps {
  children: string;
}

/**
 * Renders plain prose synchronously without downloading the `react-markdown`
 * parser bundle, and dynamically loads `react-markdown` only when Markdown
 * syntax tokens are present in the text.
 */
export function LazyMarkdown({children}: LazyMarkdownProps) {
  if (!children) {
    return null;
  }

  if (!hasMarkdownSyntax(children)) {
    return <PlainParagraphs content={children} />;
  }

  return (
    <Suspense fallback={<PlainParagraphs content={children} />}>
      <LazyReactMarkdown>{children}</LazyReactMarkdown>
    </Suspense>
  );
}
