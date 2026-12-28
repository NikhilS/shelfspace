import {describe, it, expect} from 'vitest';
import {normalizeIsbn} from './isbn';

describe('ISBN utilities', () => {
  it('normalizes ISBN strings by removing dashes, spaces, and lowercasing X', () => {
    expect(normalizeIsbn('978-3-16-148410-0')).toBe('9783161484100');
    expect(normalizeIsbn('0-19-852663-x')).toBe('019852663X');
    expect(normalizeIsbn('  978 0 201 63361 0 ')).toBe('9780201633610');
    expect(normalizeIsbn(undefined)).toBe('');
    expect(normalizeIsbn('')).toBe('');
  });
});
