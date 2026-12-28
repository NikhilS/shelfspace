/**
 * Standardized ISBN parsing, normalization, and validation utilities.
 */

export function normalizeIsbn(isbn?: string): string {
  if (!isbn) {
    return '';
  }
  return isbn.replace(/[^0-9X]/gi, '').toUpperCase();
}
