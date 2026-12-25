/**
 * Unified archival book-cloth palette shared across client hero fallbacks
 * and server hero curation so spine colors stay consistent before and after
 * server curation completes.
 *
 * All swatches maintain strong WCAG contrast for crisp spine lettering while
 * harmonizing with the Warm Archival Studio palette in both light and dark modes.
 */
export const ARCHIVAL_CLOTH_PALETTE = [
  '#2C3E50', // Deep Prussian Slate
  '#8C3B2B', // Terracotta Buckram
  '#2F5241', // Forest Linen
  '#6B4C35', // Umber Calfskin
  '#3B4D6B', // Archival Cobalt
  '#7A495A', // Muted Aubergine
  '#8A6232', // Ochre Cloth
  '#4A5550', // Warm Feldspar
  '#5C3D2E', // Espresso Morocco
  '#2E4A4E', // Deep Petrol
] as const;

export type ArchivalClothHex = (typeof ARCHIVAL_CLOTH_PALETTE)[number];

/**
 * Deterministic positive 32-bit FNV-1a seed from an arbitrary string.
 */
export function hashArchivalSeed(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 2147483647 || 1;
}

/**
 * Deterministically assigns an archival book-cloth hex color from book identity + optional secondary key.
 */
export function deriveArchivalClothHex(
  seedText: string,
  secondaryKey?: string,
): ArchivalClothHex {
  const key = `${(secondaryKey || '').trim().toLowerCase()}::${seedText.trim().toLowerCase()}`;
  const index = hashArchivalSeed(key) % ARCHIVAL_CLOTH_PALETTE.length;
  return ARCHIVAL_CLOTH_PALETTE[index];
}
