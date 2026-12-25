// @vitest-environment node
import {afterEach, describe, expect, it} from 'vitest';
import type express from 'express';
import {
  parseValidatedAppUrl,
  resolvePublicBaseUrl,
  resolvePublicBaseUrlWithSource,
} from './openapiSpec';

describe('openapiSpec — APP_URL validation & Host-header poisoning protection', () => {
  const originalAppUrl = process.env.APP_URL;

  afterEach(() => {
    if (originalAppUrl === undefined) {
      delete process.env.APP_URL;
    } else {
      process.env.APP_URL = originalAppUrl;
    }
  });

  it('rejects placeholder and invalid APP_URL strings', () => {
    expect(parseValidatedAppUrl(undefined)).toBeNull();
    expect(parseValidatedAppUrl('')).toBeNull();
    expect(parseValidatedAppUrl('MY_APP_URL')).toBeNull();
    expect(parseValidatedAppUrl('https://MY_APP_URL')).toBeNull();
    expect(parseValidatedAppUrl('ftp://bookish.example.com')).toBeNull();
    expect(parseValidatedAppUrl('https://bookish.example.com/sub/path')).toBe(
      'https://bookish.example.com',
    );
  });

  it('prefers validated APP_URL ahead of request Host headers to prevent cache poisoning', () => {
    process.env.APP_URL = 'https://bookish.app';
    const fakeReq = {
      host: 'evil.attacker.tld',
      protocol: 'http',
      headers: {
        'x-forwarded-host': 'evil.attacker.tld',
        'x-forwarded-proto': 'http',
      },
    } as unknown as express.Request;

    const resolved = resolvePublicBaseUrlWithSource(fakeReq);
    expect(resolved).toEqual({
      baseUrl: 'https://bookish.app',
      fromConfiguredAppUrl: true,
    });
    expect(resolvePublicBaseUrl(fakeReq)).toBe('https://bookish.app');
  });

  it('falls back to Express 5 req.host and req.protocol (marked non-APP_URL) when APP_URL is unset or placeholder', () => {
    process.env.APP_URL = 'MY_APP_URL';
    const fakeReq = {
      host: 'nikhils-mac-mini.tailabd1c3.ts.net',
      protocol: 'https',
      headers: {},
    } as unknown as express.Request;

    const resolved = resolvePublicBaseUrlWithSource(fakeReq);
    expect(resolved).toEqual({
      baseUrl: 'https://nikhils-mac-mini.tailabd1c3.ts.net',
      fromConfiguredAppUrl: false,
    });
  });
});
