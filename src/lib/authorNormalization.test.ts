import {describe, expect, it} from 'vitest';
import {
  areAuthorsCompatibleForBookDedupe,
  compareAuthorCredits,
  computeAuthorCanonicalKey,
  foldAuthorOrthography,
  parseAuthorCredits,
  scoreAuthorSpellingQuality,
  selectRecommendedCanonicalAuthor,
} from './authorNormalization';

describe('authorNormalization', () => {
  describe('foldAuthorOrthography & computeAuthorCanonicalKey', () => {
    it('unifies initial spacing, periods, and collapsed initials across Wodehouse & Tolkien variants', () => {
      const wodehouseVariants = [
        'PG Wodehouse',
        'P G Wodehouse',
        'P.G. Wodehouse',
        'P. G. Wodehouse',
        'pg wodehouse',
        'PG WODEHOUSE',
        'Wodehouse, P. G.',
        'Sir P. G. Wodehouse',
      ];
      for (const variant of wodehouseVariants) {
        expect(computeAuthorCanonicalKey(variant)).toBe('p g wodehouse');
      }

      expect(computeAuthorCanonicalKey('J.R.R. Tolkien')).toBe('j r r tolkien');
      expect(computeAuthorCanonicalKey('JRR Tolkien')).toBe('j r r tolkien');
      expect(computeAuthorCanonicalKey('Tolkien, J. R. R.')).toBe(
        'j r r tolkien',
      );
      expect(computeAuthorCanonicalKey('AA Milne')).toBe('a a milne');
      expect(computeAuthorCanonicalKey('e.e. cummings')).toBe('e e cummings');
    });

    it('folds non-NFD extended Latin characters (Stanisław Lem, Jo Nesbø) without splitting short given names', () => {
      expect(foldAuthorOrthography('Stanisław Lem')).toBe('Stanislaw Lem');
      expect(computeAuthorCanonicalKey('Stanisław Lem')).toBe('stanislaw lem');
      expect(computeAuthorCanonicalKey('Stanislaw Lem')).toBe('stanislaw lem');

      // Critical: "Jo", "Mo", "Ed", "Bo", "Al", "Ng" must NOT split into initials
      expect(computeAuthorCanonicalKey('Jo Nesbø')).toBe('jo nesbo');
      expect(computeAuthorCanonicalKey('Jo Nesbo')).toBe('jo nesbo');
      expect(computeAuthorCanonicalKey('Mo Yan')).toBe('mo yan');
      expect(computeAuthorCanonicalKey('Ed Yong')).toBe('ed yong');
      expect(computeAuthorCanonicalKey("Ngũgĩ wa Thiong'o")).toBe(
        'ngugi wa thiongo',
      );
      expect(computeAuthorCanonicalKey('Emily St. John Mandel')).toBe(
        'emily st john mandel',
      );
    });

    it('distinguishes Last, First inversion from multi-author comma credits', () => {
      expect(computeAuthorCanonicalKey('Herbert, Frank')).toBe('frank herbert');
      expect(computeAuthorCanonicalKey('Le Guin, Ursula K.')).toBe(
        'ursula k le guin',
      );
      expect(computeAuthorCanonicalKey('García Márquez, Gabriel')).toBe(
        'gabriel garcia marquez',
      );

      // Multi-author comma pair must NOT invert into "ralph leighton richard phillips feynman"
      const feynmanCo = parseAuthorCredits(
        'Richard Phillips Feynman, Ralph Leighton',
      );
      expect(feynmanCo.people).toHaveLength(2);
      expect(feynmanCo.canonicalKey).toBe(
        'ralph leighton & richard phillips feynman',
      );

      const gaimanPratchettComma = computeAuthorCanonicalKey(
        'Neil Gaiman, Terry Pratchett',
      );
      const gaimanPratchettAmp = computeAuthorCanonicalKey(
        'Terry Pratchett & Neil Gaiman',
      );
      expect(gaimanPratchettComma).toBe('neil gaiman & terry pratchett');
      expect(gaimanPratchettAmp).toBe(gaimanPratchettComma);
    });

    it('expands shared trailing surnames on co-authored credits', () => {
      expect(computeAuthorCanonicalKey('Arkady & Boris Strugatsky')).toBe(
        'arkady strugatsky & boris strugatsky',
      );
      expect(
        computeAuthorCanonicalKey('Arkady Strugatsky, Boris Strugatsky'),
      ).toBe('arkady strugatsky & boris strugatsky');
    });

    it('returns empty canonicalKey for empty or Unknown Author sentinels', () => {
      expect(computeAuthorCanonicalKey('')).toBe('');
      expect(computeAuthorCanonicalKey('Unknown Author')).toBe('');
      expect(computeAuthorCanonicalKey('Anonymous')).toBe('');
    });
  });

  describe('compareAuthorCredits tiered matching & anti-false-positive vetoes', () => {
    it('matches Tier 1 punctuation, diacritics, and collapsed lowercase vowel initials at 98-99%', () => {
      expect(compareAuthorCredits('PG Wodehouse', 'P. G. Wodehouse')).toEqual({
        tier: 1,
        confidence: 99,
        reason: 'Initials & Punctuation',
      });
      expect(compareAuthorCredits('Stanislaw Lem', 'Stanisław Lem')).toEqual({
        tier: 1,
        confidence: 99,
        reason: 'Diacritics & Casing',
      });
      expect(compareAuthorCredits('as byatt', 'A. S. Byatt')).toEqual({
        tier: 1,
        confidence: 98,
        reason: 'Initials & Punctuation',
      });
    });

    it('matches Tier 2 initial expansions and middle-initial omissions cleanly', () => {
      const wodehouseFull = compareAuthorCredits(
        'P. G. Wodehouse',
        'Pelham Grenville Wodehouse',
      );
      expect(wodehouseFull).toEqual({
        tier: 2,
        confidence: 95,
        reason: 'Initial Expansion',
      });

      const leGuinMiddle = compareAuthorCredits(
        'Ursula Le Guin',
        'Ursula K. Le Guin',
      );
      expect(leGuinMiddle).toEqual({
        tier: 2,
        confidence: 93,
        reason: 'Middle Name / Initial',
      });
    });

    it('matches Tier 3 East Asian name-order swaps and Slavic transliterations', () => {
      expect(compareAuthorCredits('Liu Cixin', 'Cixin Liu')).toEqual({
        tier: 3,
        confidence: 91,
        reason: 'Name Order & Co-Authors',
      });

      const dostoevsky = compareAuthorCredits(
        'Fyodor Dostoevsky',
        'Fyodor Dostoyevsky',
      );
      expect(dostoevsky?.tier).toBe(3);
      expect(dostoevsky?.confidence).toBeGreaterThanOrEqual(89);

      const adichieTypo = compareAuthorCredits(
        'Chimamanda Ngozi Adichie',
        'Chimamanda N. Adiche',
      );
      expect(adichieTypo?.tier).toBe(3);
    });

    it('hard-vetoes relatives, conflicting middle initials, generational suffixes, and solo-vs-coauthor credits', () => {
      expect(compareAuthorCredits('Stephen King', 'Owen King')).toBeNull();
      expect(
        compareAuthorCredits('J. R. R. Tolkien', 'Christopher Tolkien'),
      ).toBeNull();
      expect(compareAuthorCredits('Kingsley Amis', 'Martin Amis')).toBeNull();
      expect(compareAuthorCredits('John A. Smith', 'John B. Smith')).toBeNull();
      expect(
        compareAuthorCredits(
          'William F. Buckley Sr.',
          'William F. Buckley Jr.',
        ),
      ).toBeNull();
      expect(
        compareAuthorCredits('Alexandre Dumas', 'Alexandre Dumas fils'),
      ).toBeNull();
      expect(
        compareAuthorCredits(
          'Richard Phillips Feynman',
          'Richard Phillips Feynman, Ralph Leighton',
        ),
      ).toBeNull();
      expect(
        areAuthorsCompatibleForBookDedupe('John Smith', 'Jane Smith')
          .compatible,
      ).toBe(false);
    });
  });

  describe('scoreAuthorSpellingQuality & selectRecommendedCanonicalAuthor', () => {
    it('prefers spaced dotted initials, preserved diacritics, and complete middle initials', () => {
      expect(scoreAuthorSpellingQuality('P. G. Wodehouse', 38)).toBeGreaterThan(
        scoreAuthorSpellingQuality('PG Wodehouse', 14),
      );
      expect(scoreAuthorSpellingQuality('Stanisław Lem', 1)).toBeGreaterThan(
        scoreAuthorSpellingQuality('Stanislaw Lem', 4),
      );
      expect(
        scoreAuthorSpellingQuality('Ursula K. Le Guin', 2),
      ).toBeGreaterThan(scoreAuthorSpellingQuality('Ursula Le Guin', 3));

      expect(
        selectRecommendedCanonicalAuthor([
          {rawName: 'PG Wodehouse', bookCount: 14},
          {rawName: 'P. G. Wodehouse', bookCount: 38},
          {rawName: 'P G Wodehouse', bookCount: 6},
        ]),
      ).toEqual({
        recommended: 'P. G. Wodehouse',
        isSynthesized: false,
      });
    });

    it('synthesizes proper dotted initials when all shelf variants lack periods', () => {
      expect(
        selectRecommendedCanonicalAuthor([
          {rawName: 'PG Wodehouse', bookCount: 8},
          {rawName: 'P G Wodehouse', bookCount: 3},
        ]),
      ).toEqual({
        recommended: 'P. G. Wodehouse',
        isSynthesized: true,
      });
    });
  });
});
