import {describe, expect, it} from 'vitest';
import {
  computeBookDedupeKey,
  computeBookSearchTokens,
  diceCoefficient,
  extractIsbn9Stem,
  extractPrimarySearchToken,
  extractWorkVolumeSignature,
  hasConflictingVolumeOrEditionSignature,
  normalizeAuthorForDedupe,
  normalizeIsbnForDedupe,
  normalizeTitleForDedupe,
} from './catalogNormalization';

describe('catalogNormalization', () => {
  it('normalizes ISBNs and extracts 9-digit ISBN stems across ISBN-10 and ISBN-13', () => {
    expect(normalizeIsbnForDedupe('978-0-14-028329-7')).toBe('9780140283297');
    expect(normalizeIsbnForDedupe('0-394-80749-x')).toBe('039480749X');
    expect(extractIsbn9Stem('9780140449136')).toBe('014044913');
    expect(extractIsbn9Stem('0140449132')).toBe('014044913');
  });

  it('produces identical dedupeKeys across author initial, punctuation, and diacritic variants', () => {
    expect(computeBookDedupeKey('Carry On, Jeeves', 'PG Wodehouse')).toBe(
      'carry on jeeves::p g wodehouse',
    );
    expect(computeBookDedupeKey('Carry On, Jeeves', 'P. G. Wodehouse')).toBe(
      'carry on jeeves::p g wodehouse',
    );
    expect(computeBookDedupeKey('The Solaris: A Novel', 'Stanisław Lem')).toBe(
      'solaris::stanislaw lem',
    );
    expect(computeBookDedupeKey('Solaris', 'Stanislaw Lem')).toBe(
      'solaris::stanislaw lem',
    );
    expect(normalizeAuthorForDedupe('Herbert, Frank')).toBe('frank herbert');
  });

  it('preserves volume markers in subtitles when computing core titles and dedupeKeys', () => {
    const vol1 = normalizeTitleForDedupe('Kill Bill: Volume 1', true);
    const vol2 = normalizeTitleForDedupe('Kill Bill: Volume 2', true);
    expect(vol1).not.toBe(vol2);
    expect(
      computeBookDedupeKey('In Search of Lost Time: Vol. I', 'Marcel Proust'),
    ).not.toBe(
      computeBookDedupeKey('In Search of Lost Time: Vol. II', 'Marcel Proust'),
    );
  });

  it('detects volume, omnibus, and companion conflicts while allowing anniversary editions and numeric titles', () => {
    const j2 = extractWorkVolumeSignature('Jeeves Omnibus #2');
    const j3 = extractWorkVolumeSignature('Jeeves Omnibus #3');
    const j4 = extractWorkVolumeSignature('Jeeves Omnibus 4');
    expect(hasConflictingVolumeOrEditionSignature(j2, j3)).toBe(true);
    expect(hasConflictingVolumeOrEditionSignature(j3, j4)).toBe(true);

    const catch22 = extractWorkVolumeSignature('Catch-22');
    const catch22Anniv = extractWorkVolumeSignature(
      'Catch-22: 50th Anniversary Edition',
    );
    expect(hasConflictingVolumeOrEditionSignature(catch22, catch22Anniv)).toBe(
      false,
    );

    const lotrSingle = extractWorkVolumeSignature('The Lord of the Rings');
    const lotrBox = extractWorkVolumeSignature(
      'The Lord of the Rings Boxed Set',
    );
    expect(hasConflictingVolumeOrEditionSignature(lotrSingle, lotrBox)).toBe(
      true,
    );

    const dune = extractWorkVolumeSignature('Dune');
    const artOfDune = extractWorkVolumeSignature('The Art and Soul of Dune');
    expect(hasConflictingVolumeOrEditionSignature(dune, artOfDune)).toBe(true);
    expect(
      hasConflictingVolumeOrEditionSignature(
        dune,
        extractWorkVolumeSignature('Dune #2'),
      ),
    ).toBe(true);

    // Enriched series metadata on one copy ("Hainish Cycle #4") must NEVER prevent matching an un-enriched copy of the exact same title
    const lhodEnriched = extractWorkVolumeSignature(
      'The Left Hand of Darkness',
      'Hainish Cycle #4',
    );
    const lhodPlain = extractWorkVolumeSignature('The Left Hand of Darkness');
    expect(
      hasConflictingVolumeOrEditionSignature(lhodEnriched, lhodPlain),
    ).toBe(false);
  });

  it('computes prefix-capable searchTokens including diacritic-folded tokens and primary query tokens', () => {
    const tokens = computeBookSearchTokens({
      title: 'Solaris',
      author: 'Stanisław Lem',
      isbn: '9780156027601',
    });
    expect(tokens).toContain('9780156027601');
    expect(tokens).toContain('015602760');
    expect(tokens).toContain('stanislaw');
    expect(tokens).toContain('sta');
    expect(extractPrimarySearchToken('Stanisław Lem')).toBe('stanis');
    expect(diceCoefficient('solaris', 'solaris')).toBe(1);
  });
});
