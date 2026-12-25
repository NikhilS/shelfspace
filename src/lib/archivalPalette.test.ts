import {describe, expect, it} from 'vitest';
import {
  ARCHIVAL_CLOTH_PALETTE,
  deriveArchivalClothHex,
  hashArchivalSeed,
} from './archivalPalette';
import {
  deriveClientBookAccentHex,
  hashClientSeed,
} from '../components/book/hero-styles/heroAppearance';
import {
  ARCHIVAL_CLOTH_PALETTE as SERVER_PALETTE,
  deriveBookAccentHex,
  hashStringToSeed,
} from '../server/services/library/heroCoverVerifier';

describe('archivalPalette client/server parity', () => {
  it('shares the exact same palette array and seed hash across client and server', () => {
    expect(SERVER_PALETTE).toBe(ARCHIVAL_CLOTH_PALETTE);
    expect(hashClientSeed('Sterling Place')).toBe(
      hashArchivalSeed('Sterling Place'),
    );
    expect(hashStringToSeed('Sterling Place')).toBe(
      hashArchivalSeed('Sterling Place'),
    );
  });

  it('produces identical deterministic cloth hexes on client and server for the same identity', () => {
    const serverHex = deriveBookAccentHex('Piranesi', 'Susanna Clarke');
    const clientHex = deriveClientBookAccentHex('Piranesi', 'Susanna Clarke');
    const directHex = deriveArchivalClothHex('Piranesi', 'Susanna Clarke');

    expect(clientHex).toBe(serverHex);
    expect(directHex).toBe(serverHex);
    expect(ARCHIVAL_CLOTH_PALETTE).toContain(serverHex);
  });
});
