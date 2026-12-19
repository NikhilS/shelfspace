import {describe, expect, it} from 'vitest';
import {
  createOauthClientInputSchema,
  isSafeOauthRedirectUri,
  parseOauthScopeString,
  publicListLibrariesResponseSchema,
  publicStageBooksRequestSchema,
  storedOauthAuthCodeDocSchema,
  storedOauthClientDocSchema,
  storedOauthTokenDocSchema,
} from './oauth';

describe('OAuth 2.0 & Public Staging API Schemas (src/schemas/oauth.ts)', () => {
  it('enforces HTTPS or loopback HTTP without fragments/credentials on redirect URIs', () => {
    expect(
      isSafeOauthRedirectUri('https://hooks.example.com/oauth/callback'),
    ).toBe(true);
    expect(isSafeOauthRedirectUri('http://localhost:8787/callback')).toBe(true);
    expect(isSafeOauthRedirectUri('http://127.0.0.1:3000/cb')).toBe(true);

    expect(isSafeOauthRedirectUri('http://evil.example.com/callback')).toBe(
      false,
    );
    expect(
      isSafeOauthRedirectUri('https://hooks.example.com/cb#fragment'),
    ).toBe(false);
    expect(
      isSafeOauthRedirectUri('https://user:pass@hooks.example.com/cb'),
    ).toBe(false);
    expect(isSafeOauthRedirectUri('javascript:alert(1)')).toBe(false);
  });

  it('requires redirectUris when authorization_code grant is selected', () => {
    const validClientCredsOnly = createOauthClientInputSchema.safeParse({
      name: 'Email Purchase Worker',
      grantTypes: ['client_credentials'],
    });
    expect(validClientCredsOnly.success).toBe(true);

    const invalidAuthCodeWithoutUri = createOauthClientInputSchema.safeParse({
      name: 'Zapier Connector',
      grantTypes: ['authorization_code'],
      redirectUris: [],
    });
    expect(invalidAuthCodeWithoutUri.success).toBe(false);

    const validBoth = createOauthClientInputSchema.safeParse({
      name: 'Unified Connector',
      grantTypes: ['authorization_code', 'client_credentials'],
      redirectUris: ['https://hooks.zapier.com/oauth/v2/callback'],
    });
    expect(validBoth.success).toBe(true);
  });

  it('restricts OAuth scopes strictly to staging:write', () => {
    expect(parseOauthScopeString(undefined)).toEqual(['staging:write']);
    expect(parseOauthScopeString('staging:write')).toEqual(['staging:write']);
    expect(() => parseOauthScopeString('staging:write books:delete')).toThrow(
      /Unsupported OAuth scope/,
    );
  });

  it('validates strict stored Firestore schemas and rejects unknown shadow fields', () => {
    const clientDoc = {
      id: 'bk_client_1234',
      name: 'Email Scanner',
      ownerUid: 'admin-1',
      ownerEmail: 'admin@example.com',
      clientSecretHash: 'a'.repeat(128),
      clientSecretSalt: 'b'.repeat(32),
      secretPrefix: 'bk_cs_abcd12',
      grantTypes: ['client_credentials'] as const,
      redirectUris: [],
      scopes: ['staging:write'] as const,
      status: 'active' as const,
      createdAt: '2026-12-17T00:00:00.000Z',
      updatedAt: '2026-12-17T00:00:00.000Z',
    };
    expect(storedOauthClientDocSchema.safeParse(clientDoc).success).toBe(true);
    expect(
      storedOauthClientDocSchema.safeParse({
        ...clientDoc,
        rawSecret: 'forbidden',
      }).success,
    ).toBe(false);

    const authCodeDoc = {
      id: 'c'.repeat(64),
      clientId: 'bk_client_1234',
      userId: 'admin-1',
      userEmail: 'admin@example.com',
      redirectUri: 'https://hooks.example.com/cb',
      scopes: ['staging:write'] as const,
      codeChallenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
      codeChallengeMethod: 'S256' as const,
      expiresAtMs: 1766016000000,
      createdAt: '2026-12-17T00:00:00.000Z',
    };
    expect(storedOauthAuthCodeDocSchema.safeParse(authCodeDoc).success).toBe(
      true,
    );

    const tokenDoc = {
      id: 'd'.repeat(64),
      tokenType: 'access' as const,
      grantId: 'grant_1234',
      grantType: 'client_credentials' as const,
      clientId: 'bk_client_1234',
      userId: 'admin-1',
      userEmail: 'admin@example.com',
      scopes: ['staging:write'] as const,
      expiresAtMs: 1766019600000,
      createdAt: '2026-12-17T00:00:00.000Z',
    };
    expect(storedOauthTokenDocSchema.safeParse(tokenDoc).success).toBe(true);
  });

  it('shares stageBookInputItemSchema validation on publicStageBooksRequestSchema while rejecting source spoofing', () => {
    const valid = publicStageBooksRequestSchema.safeParse({
      sourceLabel: 'Bookshop.org Order #101',
      books: [
        {
          isbn: '9781635575637',
          sourceExternalId: 'bookshop:101:1',
        },
        {
          title: 'The Spear Cuts Through Water',
          author: 'Simon Jimenez',
          format: 'digital',
        },
      ],
    });
    expect(valid.success).toBe(true);

    // `source` is server-controlled ('api') and rejected if passed by external callers
    const spoofedSource = publicStageBooksRequestSchema.safeParse({
      source: 'ui',
      books: [{isbn: '9781635575637'}],
    });
    expect(spoofedSource.success).toBe(false);
  });

  it('restricts publicListLibrariesResponseSchema to owner/editor roles and rejects leaked collaborator fields', () => {
    expect(
      publicListLibrariesResponseSchema.safeParse({
        libraries: [
          {
            id: 'lib-home',
            name: 'Home Library',
            role: 'owner',
            pendingStagedCount: 2,
          },
          {
            id: 'lib-shared',
            name: 'Family Shelf',
            role: 'editor',
            pendingStagedCount: 0,
          },
        ],
      }).success,
    ).toBe(true);

    expect(
      publicListLibrariesResponseSchema.safeParse({
        libraries: [
          {
            id: 'lib-readonly',
            name: 'Viewer Shelf',
            role: 'viewer',
            pendingStagedCount: 0,
          },
        ],
      }).success,
    ).toBe(false);

    expect(
      publicListLibrariesResponseSchema.safeParse({
        libraries: [
          {
            id: 'lib-home',
            name: 'Home Library',
            role: 'owner',
            pendingStagedCount: 0,
            access: {'secret@example.com': 'editor'},
          },
        ],
      }).success,
    ).toBe(false);
  });
});
