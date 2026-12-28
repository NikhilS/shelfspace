import {describe, it, expect} from 'vitest';
import {
  CANONICAL_PRIMARY_GENRES,
  getSubgenresFor,
  sanitizeGenrePayload,
  mapLegacyGenreToTaxonomy,
} from './taxonomy';

describe('BOOK_TAXONOMY', () => {
  it('contains exactly 18 canonical genres plus Other', () => {
    expect(CANONICAL_PRIMARY_GENRES.length).toBe(18);
    expect(CANONICAL_PRIMARY_GENRES).toContain('Humor & Satire');
    expect(CANONICAL_PRIMARY_GENRES).toContain('Literary & Classic Fiction');
    expect(CANONICAL_PRIMARY_GENRES).toContain('Travel & Exploration');
    expect(CANONICAL_PRIMARY_GENRES).toContain('Science Fiction');
  });

  it('provides subgenres for canonical genres', () => {
    const humorSubs = getSubgenresFor('Humor & Satire');
    expect(humorSubs).toContain('Farce & Comic Fiction');
    expect(humorSubs).toContain('British Humor');

    const litSubs = getSubgenresFor('Literary & Classic Fiction');
    expect(litSubs).toContain('Postmodern & Experimental');
    expect(litSubs).toContain('Metafiction');
  });

  it('returns empty array for invalid or other genres', () => {
    expect(getSubgenresFor('Other')).toEqual([]);
    expect(getSubgenresFor('NonExistentGenre')).toEqual([]);
  });
});

describe('sanitizeGenrePayload', () => {
  it('strips mismatched subgenres and retains valid subgenres', () => {
    const sanitized = sanitizeGenrePayload({
      primaryGenre: 'Science Fiction',
      subgenres: ['Space Opera', 'Cozy Mystery', 'Cyberpunk'],
    });
    expect(sanitized.primaryGenre).toBe('Science Fiction');
    expect(sanitized.subgenres).toEqual(['Space Opera', 'Cyberpunk']);
    expect(sanitized.isCustomPrimary).toBe(false);
  });

  it('caps subgenres at 3', () => {
    const sanitized = sanitizeGenrePayload({
      primaryGenre: 'Science Fiction',
      subgenres: [
        'Space Opera',
        'Cyberpunk',
        'Time Travel',
        'Solarpunk & Climate Fiction',
      ],
    });
    expect(sanitized.subgenres.length).toBe(3);
  });

  it('handles empty or missing primary genre gracefully', () => {
    const sanitized = sanitizeGenrePayload({});
    expect(sanitized.primaryGenre).toBe('Other');
    expect(sanitized.isCustomPrimary).toBe(true);
  });
});

describe('mapLegacyGenreToTaxonomy', () => {
  it('maps sci-fi and space opera strings correctly', () => {
    const mapped = mapLegacyGenreToTaxonomy(
      'FICTION / Science Fiction / Space Opera',
    );
    expect(mapped.primaryGenre).toBe('Science Fiction');
    expect(mapped.subgenres).toContain('Space Opera');
  });

  it('maps mystery and cozy correctly', () => {
    const mapped = mapLegacyGenreToTaxonomy('Cozy Mystery / Cats');
    expect(mapped.primaryGenre).toBe('Mystery & Crime');
    expect(mapped.subgenres).toContain('Cozy Mystery');
  });

  it('maps unmatchable strings to custom genre', () => {
    const mapped = mapLegacyGenreToTaxonomy('Afrofuturism');
    expect(mapped.primaryGenre).toBe('Afrofuturism');
    expect(mapped.isCustomPrimary).toBe(true);
  });

  it('maps historical fiction BISAC strings', () => {
    const mapped = mapLegacyGenreToTaxonomy(
      'FICTION / Historical / World War II',
    );
    expect(mapped.primaryGenre).toBe('Historical Fiction');
  });

  it('handles array of legacy genre strings', () => {
    const mapped = mapLegacyGenreToTaxonomy([
      'Computers / Artificial Intelligence',
      'Science Fiction',
      'Cyberpunk',
    ]);
    expect(mapped.primaryGenre).toBe('Science Fiction');
    expect(mapped.subgenres).toContain('Cyberpunk');
    expect(mapped.isCustomPrimary).toBe(false);
  });

  it('handles empty input gracefully', () => {
    const mapped = mapLegacyGenreToTaxonomy([]);
    expect(mapped.primaryGenre).toBe('Other');
    expect(mapped.isCustomPrimary).toBe(true);
  });
});
