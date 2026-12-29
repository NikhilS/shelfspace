import {describe, expect, it} from 'vitest';
import {
  computeUsernameReservationKey,
  countUsernameGraphemes,
  hasConfusableMixedScripts,
  normalizeUsernameDisplay,
  RESERVED_USERNAMES,
  usernamesMatch,
  validateUsername,
} from './username';

describe('username validation & Unicode normalization', () => {
  it('accepts standard ASCII handles and normalizes uppercase and leading @', () => {
    expect(validateUsername('@Nikhil_42')).toEqual({
      valid: true,
      username: 'nikhil_42',
      usernameKey: 'nikhil_42',
    });
    expect(validateUsername('  book-lover  ')).toEqual({
      valid: true,
      username: 'book-lover',
      usernameKey: 'book-lover',
    });
  });

  it('shares a single accent-folded reservation key for accented Latin variants', () => {
    const accented = validateUsername('José');
    const plain = validateUsername('jose');
    const decomposed = validateUsername('Jose\u0301');

    expect(accented).toEqual({
      valid: true,
      username: 'josé',
      usernameKey: 'jose',
    });
    expect(plain).toEqual({
      valid: true,
      username: 'jose',
      usernameKey: 'jose',
    });
    expect(decomposed).toEqual({
      valid: true,
      username: 'josé',
      usernameKey: 'jose',
    });
    expect(usernamesMatch('José', 'jose')).toBe(true);
    expect(computeUsernameReservationKey('Müller')).toBe('muller');
    expect(computeUsernameReservationKey('Straße')).toBe('strasse');
  });

  it('supports non-Latin Unicode scripts including combining marks and 2-char CJK', () => {
    // Devanagari with combining vowel marks (matras) — 3 graphemes
    const devanagari = validateUsername('निखिल');
    expect(devanagari).toEqual({
      valid: true,
      username: 'निखिल',
      usernameKey: 'निखिल',
    });
    expect(countUsernameGraphemes('निखिल')).toBe(3);

    // 2-character CJK surname allowed
    expect(validateUsername('村上')).toEqual({
      valid: true,
      username: '村上',
      usernameKey: '村上',
    });

    // Japanese Han + Hiragana + Katakana + dakuten (NFC preserved!)
    expect(validateUsername('村上はるき')).toEqual({
      valid: true,
      username: '村上はるき',
      usernameKey: '村上はるき',
    });
    const dakuten = validateUsername('がっこう');
    expect(dakuten.valid).toBe(true);
    if (dakuten.valid) {
      expect(dakuten.usernameKey).toBe('がっこう');
    }

    // Korean Hangul NFC preserved
    expect(validateUsername('한글이름')).toEqual({
      valid: true,
      username: '한글이름',
      usernameKey: '한글이름',
    });

    // Cyrillic, Arabic, Greek
    expect(validateUsername('саша')).toMatchObject({
      valid: true,
      username: 'саша',
    });
    expect(validateUsername('نخيل')).toMatchObject({
      valid: true,
      username: 'نخيل',
    });
    expect(validateUsername('αλεξ')).toMatchObject({
      valid: true,
      username: 'αλεξ',
    });
  });

  it('blocks reserved slugs even when obfuscated with accents or full-width NFKC forms', () => {
    expect(RESERVED_USERNAMES.has('admin')).toBe(true);
    expect(validateUsername('admin')).toMatchObject({
      valid: false,
      reason: 'reserved',
    });
    expect(validateUsername('ádmín')).toMatchObject({
      valid: false,
      reason: 'reserved',
    });
    expect(validateUsername('ｌｏｇｉｎ')).toMatchObject({
      valid: false,
      reason: 'reserved',
    });
    expect(validateUsername('Library')).toMatchObject({
      valid: false,
      reason: 'reserved',
    });
  });

  it('blocks homograph-prone mixed scripts (Latin + Cyrillic / Greek)', () => {
    // Cyrillic 'а' (\u0430) + Latin 'dmin'
    expect(hasConfusableMixedScripts('\u0430dmin')).toBe(true);
    expect(validateUsername('\u0430dmin')).toMatchObject({
      valid: false,
      reason: 'mixed_scripts',
    });
    // Greek 'ο' (\u03bf) + Latin 'pen'
    expect(validateUsername('\u03bfpen')).toMatchObject({
      valid: false,
      reason: 'mixed_scripts',
    });
    // Unrelated non-Latin mix (Arabic + Devanagari)
    expect(validateUsername('نخيلनिखिल')).toMatchObject({
      valid: false,
      reason: 'mixed_scripts',
    });
  });

  it('rejects invisible/control characters, bad edges, consecutive separators, and invalid lengths', () => {
    expect(validateUsername('')).toMatchObject({valid: false, reason: 'empty'});
    expect(validateUsername('ab')).toMatchObject({
      valid: false,
      reason: 'too_short',
    });
    expect(validateUsername('a'.repeat(31))).toMatchObject({
      valid: false,
      reason: 'too_long',
    });
    expect(validateUsername('-nikhil')).toMatchObject({
      valid: false,
      reason: 'invalid_edges',
    });
    expect(validateUsername('nikhil_')).toMatchObject({
      valid: false,
      reason: 'invalid_edges',
    });
    expect(validateUsername('nik--hil')).toMatchObject({
      valid: false,
      reason: 'consecutive_separators',
    });
    expect(validateUsername('nik__hil')).toMatchObject({
      valid: false,
      reason: 'consecutive_separators',
    });
    expect(validateUsername('nik\u200bhil')).toMatchObject({
      valid: false,
      reason: 'invalid_characters',
    });
    expect(validateUsername('nik\u202ehil')).toMatchObject({
      valid: false,
      reason: 'invalid_characters',
    });
    expect(validateUsername('nikhil📚')).toMatchObject({
      valid: false,
      reason: 'invalid_characters',
    });
    expect(normalizeUsernameDisplay('  @Ｎｉｋｈｉｌ ')).toBe('nikhil');
  });
});
