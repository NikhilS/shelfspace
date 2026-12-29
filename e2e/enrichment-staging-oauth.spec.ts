import {test, expect} from '@playwright/test';
import {
  buildPkcePair,
  countLibraryJobs,
  patchBookTemporalMetadata,
  resetEmulators,
  seedBook,
  seedEmulatorUser,
  seedLibrary,
  seedOauthClient,
  signInViaEmulator,
} from './emulatorHelpers';

test.describe('Enrichment banner SSE -> books.sync & AIP v1 Staging + OAuth S256 PKCE', () => {
  test.beforeEach(async () => {
    await resetEmulators();
  });

  test('enforces zero mount-time enrichment writes, then runs banner click -> SSE -> books.sync live UI update', async ({
    page,
  }) => {
    await seedEmulatorUser({
      uid: 'owner-sse-1',
      email: 'curator@bookish.test',
      password: 'Password123!',
      displayName: 'Evelyn Curator',
      role: 'admin',
      hasAiPlan: true,
    });

    await seedLibrary({
      libraryId: 'lib-timeline-sse',
      name: 'Archival History Shelf',
      ownerId: 'owner-sse-1',
      ownerName: 'Evelyn Curator',
      ownerEmail: 'curator@bookish.test',
      bookCount: 1,
    });

    await seedBook({
      libraryId: 'lib-timeline-sse',
      bookId: 'book-gatsby',
      title: 'The Great Gatsby',
      author: 'F. Scott Fitzgerald',
      addedBy: 'owner-sse-1',
      publishedDate: '1925',
      primaryGenre: 'Literary Fiction',
      missingFlags: ['temporal', 'geo', 'synopsis'],
      updatedAt: '2026-01-01T00:00:00.000Z',
    });

    let startJobCalled = false;
    let sseStreamRequested = false;
    let syncRequested = false;

    page.on('request', req => {
      const url = req.url();
      if (url.includes('enrichmentJobs.create')) {
        startJobCalled = true;
      }
      if (url.includes('/enrichmentJobs:stream')) {
        sseStreamRequested = true;
      }
      if (url.includes('books.sync')) {
        syncRequested = true;
      }
    });

    await signInViaEmulator(
      page,
      'curator@bookish.test',
      'Password123!',
      '/library/lib-timeline-sse/timeline',
    );

    // 1. Mount must be strictly read-only: action banner visible, 0 jobs created
    const mapEraButton = page.getByRole('button', {
      name: /Map Historical Eras/i,
    });
    await expect(mapEraButton).toBeVisible();
    await expect(
      page.getByText(/No Historical Eras Mapped Yet/i),
    ).toBeVisible();
    expect(await countLibraryJobs('lib-timeline-sse')).toBe(0);
    expect(startJobCalled).toBe(false);

    // 2. Persist enriched temporal metadata in Firestore while browser cache still lacks it,
    //    so clicking the banner creates a real durable job, streams real SSE completion over
    //    /api/enrichment/stream without calling external Gemini, and pulls real book.syncChanges.
    await patchBookTemporalMetadata('lib-timeline-sse', 'book-gatsby');

    await mapEraButton.click();

    // 3. Verify live UI reconciliation without page reload
    await expect(page.getByText(/1922 CE/i).first()).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText(/Historical Books/i)).toBeVisible();
    await expect(mapEraButton).toHaveCount(0);

    expect(startJobCalled).toBe(true);
    expect(sseStreamRequested).toBe(true);
    expect(syncRequested).toBe(true);
    expect(await countLibraryJobs('lib-timeline-sse')).toBeGreaterThanOrEqual(
      1,
    );
  });

  test('completes OAuth 2.0 S256 PKCE authorization, idempotent REST staging, and UI approval', async ({
    page,
    request,
    baseURL,
  }) => {
    const origin = baseURL || 'http://127.0.0.1:3100';
    const redirectUri = `${origin}/developers`;

    await seedEmulatorUser({
      uid: 'admin-oauth-1',
      email: 'admin@bookish.test',
      password: 'Password123!',
      displayName: 'Admin Archivist',
      role: 'admin',
      hasAiPlan: true,
    });

    await seedLibrary({
      libraryId: 'lib-staging-e2e',
      name: 'Sterling Place',
      ownerId: 'admin-oauth-1',
      ownerName: 'Admin Archivist',
      ownerEmail: 'admin@bookish.test',
      bookCount: 0,
    });

    const {clientId, clientSecret} = await seedOauthClient({
      clientId: 'bk_client_e2e_pkce',
      name: 'Receipt Sync Agent',
      ownerUid: 'admin-oauth-1',
      ownerEmail: 'admin@bookish.test',
      ownerName: 'Admin Archivist',
      redirectUris: [redirectUri],
    });

    const {codeVerifier, codeChallenge} = buildPkcePair();
    const state = 'e2e-pkce-state-42';

    await signInViaEmulator(page, 'admin@bookish.test', 'Password123!');

    // 1. Open OAuth 2.0 S256 PKCE consent page & approve
    const authorizeUrl =
      '/oauth/authorize?response_type=code' +
      `&client_id=${encodeURIComponent(clientId)}` +
      `&redirect_uri=${encodeURIComponent(redirectUri)}` +
      `&scope=${encodeURIComponent('staging:read staging:write')}` +
      `&state=${encodeURIComponent(state)}` +
      `&code_challenge=${encodeURIComponent(codeChallenge)}` +
      '&code_challenge_method=S256';

    await page.goto(authorizeUrl, {waitUntil: 'domcontentloaded'});
    await expect(
      page.getByRole('heading', {name: /Authorize Receipt Sync Agent\?/i}),
    ).toBeVisible();

    await page.getByRole('button', {name: 'Authorize Application'}).click();
    await page.waitForURL(
      url => url.pathname === '/developers' && url.searchParams.has('code'),
    );

    const callbackUrl = new URL(page.url());
    expect(callbackUrl.searchParams.get('state')).toBe(state);
    const authCode = callbackUrl.searchParams.get('code');
    expect(authCode).toBeTruthy();

    // 2. Exchange single-use authorization code + PKCE verifier at POST /api/oauth/token
    const tokenRes = await request.post(`${origin}/api/oauth/token`, {
      data: {
        grant_type: 'authorization_code',
        client_id: clientId,
        client_secret: clientSecret,
        code: authCode,
        redirect_uri: redirectUri,
        code_verifier: codeVerifier,
      },
    });
    expect(tokenRes.status()).toBe(200);
    const tokenBody = (await tokenRes.json()) as {
      access_token: string;
      refresh_token: string;
      token_type: string;
      scope: string;
    };
    expect(tokenBody.token_type).toBe('Bearer');
    expect(tokenBody.access_token).toMatch(/^bk_at_/);
    expect(tokenBody.refresh_token).toMatch(/^bk_rt_/);

    // 3. Discover editable libraries via GET /api/v1/libraries
    const libsRes = await request.get(`${origin}/api/v1/libraries`, {
      headers: {Authorization: `Bearer ${tokenBody.access_token}`},
    });
    expect(libsRes.status()).toBe(200);
    const libsBody = (await libsRes.json()) as {
      libraries: Array<{
        name: string;
        id: string;
        displayName: string;
        role: string;
      }>;
    };
    expect(libsBody.libraries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'libraries/lib-staging-e2e',
          id: 'lib-staging-e2e',
          displayName: 'Sterling Place',
          role: 'owner',
        }),
      ]),
    );

    // 4. Stage a book via POST /api/v1/libraries/:libraryId/stagedBooks:batchCreate & verify sourceExternalId idempotency
    const stagePayload = {
      sourceLabel: 'Bookshop.org Order #E2E-101',
      autoEnrich: false,
      books: [
        {
          title: 'Invisible Cities',
          author: 'Italo Calvino',
          isbn: '9780156453806',
          sourceExternalId: 'order-e2e-101-item-1',
        },
      ],
    };

    const firstStageRes = await request.post(
      `${origin}/api/v1/libraries/lib-staging-e2e/stagedBooks:batchCreate`,
      {
        headers: {Authorization: `Bearer ${tokenBody.access_token}`},
        data: stagePayload,
      },
    );
    expect(firstStageRes.status()).toBe(201);
    const firstStageBody = (await firstStageRes.json()) as {
      stagedBooks: Array<{name: string; id: string; title: string}>;
      deduplicatedCount: number;
      pendingStagedCount: number;
    };
    expect(firstStageBody.stagedBooks).toHaveLength(1);
    expect(firstStageBody.stagedBooks[0]?.name).toMatch(
      /^libraries\/lib-staging-e2e\/stagedBooks\//,
    );
    expect(firstStageBody.pendingStagedCount).toBe(1);

    const replayStageRes = await request.post(
      `${origin}/api/v1/libraries/lib-staging-e2e/stagedBooks:batchCreate`,
      {
        headers: {Authorization: `Bearer ${tokenBody.access_token}`},
        data: stagePayload,
      },
    );
    expect(replayStageRes.status()).toBe(201);
    const replayStageBody = (await replayStageRes.json()) as {
      stagedBooks: Array<{id: string}>;
      deduplicatedCount: number;
      pendingStagedCount: number;
    };
    expect(replayStageBody.deduplicatedCount).toBe(1);
    expect(replayStageBody.pendingStagedCount).toBe(1);

    // 5. Inspect Staging Queue in the browser, approve the draft, and confirm live shelf entry
    await page.goto('/library/lib-staging-e2e/staging', {
      waitUntil: 'domcontentloaded',
    });
    await expect(page.getByTestId('staging-items-list')).toContainText(
      /Invisible Cities/i,
    );

    await page
      .getByRole('button', {name: /Approve & Shelve|Approve/i})
      .first()
      .click();
    await expect(page.getByTestId('staging-empty-state')).toBeVisible();

    // Navigate back via SPA link to verify immediate cache commit
    await page.getByRole('link', {name: /Back to Sterling Place/i}).click();
    await expect(page).toHaveURL(/\/library\/lib-staging-e2e$/);
    await expect(page.getByText(/Invisible Cities/i).first()).toBeVisible();
  });
});
