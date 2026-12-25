import {describe, it, expect} from 'vitest';
import {fireEvent, render, screen} from '@testing-library/react';
import {ArchivalCoverImage} from './ArchivalCoverImage';

describe('ArchivalCoverImage responsive cover proxy & fallback behavior', () => {
  it('renders /api/media/cover srcSet and sizes for allowlisted hosts and falls back to raw src before MonographCoverFallback', () => {
    const rawGoogleUrl =
      'https://books.google.com/books/content?id=piranesi&printsec=frontcover&img=1&zoom=1';

    render(
      <ArchivalCoverImage
        src={rawGoogleUrl}
        alt="Piranesi"
        author="Susanna Clarke"
        variant="card"
      />,
    );

    const img = screen.getByAltText('Piranesi');
    expect(img.getAttribute('src')).toBe(
      `/api/media/cover?url=${encodeURIComponent(rawGoogleUrl)}&w=320`,
    );
    expect(img.getAttribute('srcset')).toContain('&w=160 160w');
    expect(img.getAttribute('srcset')).toContain('&w=320 320w');
    expect(img.getAttribute('sizes')).toBe('(max-width: 640px) 160px, 220px');

    // First image error falls back gracefully to raw upstream URL (removing srcSet)
    fireEvent.error(img);
    const fallbackImg = screen.getByAltText('Piranesi');
    expect(fallbackImg.getAttribute('src')).toBe(rawGoogleUrl);
    expect(fallbackImg.getAttribute('srcset')).toBeNull();

    // Second image error shows MonographCoverFallback
    fireEvent.error(fallbackImg);
    expect(screen.queryByAltText('Piranesi')).toBeNull();
    expect(screen.getByText('Piranesi')).toBeInTheDocument();
  });

  it('passes non-allowlisted hosts through untouched and enforces high-priority eager loading without emitting fetchpriority="auto"', () => {
    const externalUrl = 'https://covers.example.com/edition.jpg';

    const {rerender} = render(
      <ArchivalCoverImage
        src={externalUrl}
        alt="Dune"
        variant="detail"
        loading="lazy"
        fetchPriority="high"
      />,
    );

    const img = screen.getByAltText('Dune');
    expect(img.getAttribute('src')).toBe(externalUrl);
    expect(img.getAttribute('srcset')).toBeNull();
    expect(img.getAttribute('fetchpriority')).toBe('high');
    expect(img.getAttribute('loading')).toBe('eager');

    rerender(
      <ArchivalCoverImage
        src={externalUrl}
        alt="Dune"
        variant="card"
        fetchPriority="auto"
      />,
    );
    expect(
      screen.getByAltText('Dune').getAttribute('fetchpriority'),
    ).toBeNull();
  });
});
