import {describe, expect, it} from 'vitest';
import {hashHeroSeed} from '../constants/heroStyles';
import {
  ARCHIVAL_CLOTH_PALETTE,
  deriveArchivalClothHex,
  hashArchivalSeed,
} from './archivalPalette';

describe('archivalPalette determinism & hero seed parity', () => {
  it('shares the exact same FNV-1a 31-bit seed hash across archivalPalette and heroStyles', () => {
    expect(hashHeroSeed('Sterling Place')).toBe(
      hashArchivalSeed('Sterling Place'),
    );
    expect(hashHeroSeed('Athenaeum')).toBe(hashArchivalSeed('Athenaeum'));
  });

  it('produces deterministic book-cloth swatches from the canonical palette', () => {
    const firstHex = deriveArchivalClothHex('Piranesi', 'Susanna Clarke');
    const secondHex = deriveArchivalClothHex('Piranesi', 'Susanna Clarke');

    expect(firstHex).toBe(secondHex);
    expect(ARCHIVAL_CLOTH_PALETTE).toContain(firstHex);
  });
});
