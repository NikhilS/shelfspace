import {test, expect, type Page} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {
  resetEmulators,
  seedBook,
  seedConstellationTopology,
  seedEmulatorUser,
  seedLibrary,
  signInViaEmulator,
} from './emulatorHelpers';

async function setArchivalTheme(
  page: Page,
  theme: 'light' | 'dark',
): Promise<void> {
  await page.emulateMedia({reducedMotion: 'reduce'});
  await page.evaluate(mode => {
    const root = document.documentElement;
    if (mode === 'dark') {
      root.classList.add('dark');
      root.setAttribute('data-theme', 'dark');
    } else {
      root.classList.remove('dark');
      root.setAttribute('data-theme', 'light');
    }
  }, theme);
  // Wait for CSS color transitions and Framer Motion entrance fades to settle
  await page.waitForTimeout(450);
  await page.evaluate(async () => {
    if (typeof document.getAnimations === 'function') {
      await Promise.all(
        document.getAnimations().map(anim => anim.finished.catch(() => {})),
      );
    }
  });
}

async function assertZeroAxeViolations(
  page: Page,
  routeLabel: string,
  theme: 'light' | 'dark',
): Promise<void> {
  await setArchivalTheme(page, theme);
  const results = await new AxeBuilder({page})
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();

  const actionable = results.violations.filter(
    v => v.impact === 'critical' || v.impact === 'serious',
  );
  expect(
    actionable,
    `Expected 0 critical/serious WCAG violations on ${routeLabel} (${theme}), found:\n${JSON.stringify(
      actionable.map(v => ({
        id: v.id,
        impact: v.impact,
        help: v.help,
        nodes: v.nodes.slice(0, 3).map(n => ({
          html: n.html,
          failureSummary: n.failureSummary,
        })),
      })),
      null,
      2,
    )}`,
  ).toEqual([]);
}

test.describe('WCAG Accessibility (Light & Dark) & Offline SW / Share Target', () => {
  test.beforeEach(async () => {
    await resetEmulators();
  });

  test('passes WCAG 2.1 AA contrast, tablist, Cmd+K palette, CSP, and landmark audits across public and authenticated routes in light and dark archival themes', async ({
    page,
  }) => {
    const cspViolations: string[] = [];
    page.on('console', msg => {
      if (
        msg.type() === 'error' &&
        /content security policy|refused to (load|execute|connect)/i.test(
          msg.text(),
        )
      ) {
        cspViolations.push(msg.text());
      }
    });

    // 1. Public routes: /login, /developers, /oauth/authorize
    await page.goto('/login', {waitUntil: 'domcontentloaded'});
    await expect(
      page.getByRole('heading', {
        name: /Your physical bookshelves and your reading life/i,
      }),
    ).toBeVisible();
    await assertZeroAxeViolations(page, '/login', 'light');
    await assertZeroAxeViolations(page, '/login', 'dark');

    await page.goto('/developers', {waitUntil: 'domcontentloaded'});
    await expect(page.getByRole('main')).toHaveAttribute('id', 'main-content');
    await assertZeroAxeViolations(page, '/developers', 'light');
    await assertZeroAxeViolations(page, '/developers', 'dark');

    await page.goto('/oauth/authorize', {waitUntil: 'domcontentloaded'});
    await expect(
      page.getByRole('heading', {name: /Invalid Authorization Request/i}),
    ).toBeVisible();
    await assertZeroAxeViolations(page, '/oauth/authorize', 'light');
    await assertZeroAxeViolations(page, '/oauth/authorize', 'dark');

    // 2. Authenticated routes: Reading Room (/), Library (/library/:id), Shelf Care, Staging
    await seedEmulatorUser({
      uid: 'a11y-reader-1',
      email: 'a11y@bookish.test',
      password: 'Password123!',
      displayName: 'Ada Reader',
      role: 'user',
      hasAiPlan: false,
    });
    await seedLibrary({
      libraryId: 'lib-a11y',
      name: 'Archival Folio Room',
      ownerId: 'a11y-reader-1',
      ownerName: 'Ada Reader',
      ownerEmail: 'a11y@bookish.test',
      bookCount: 3,
    });
    await seedBook({
      libraryId: 'lib-a11y',
      bookId: 'book-a11y-1',
      title: 'Piranesi',
      author: 'Susanna Clarke',
      addedBy: 'a11y-reader-1',
      isbn: '9781635575637',
      pageCount: 272,
      primaryGenre: 'Fantasy',
      subgenres: ['Mythic Fiction'],
      publishedDate: '2020',
      synopsis:
        'Piranesi lives in the House. Perhaps he always has. In his notebooks, day after day, he makes a clear and careful record of its wonders: the labyrinth of halls, the thousands upon thousands of statues, the tides that thunder up staircases, the clouds that move in slow procession through the upper halls. On Tuesdays and Fridays Piranesi sees his friend, the Other. At other times he brings tributes of food to the Dead. Keep exploring the endless tides and silent vestibules of this haunting architectural world where memory and solitude meet across centuries of stone.',
      authorBio:
        'Susanna Clarke is an award-winning English author celebrated for Jonathan Strange & Mr Norrell and Piranesi, blending classical myth, quiet architectural wonder, and luminous nineteenth-century prose traditions across decades of literary craft and scholarly imagination.',
    });
    await seedBook({
      libraryId: 'lib-a11y',
      bookId: 'book-a11y-2',
      title: 'Invisible Cities',
      author: 'Italo Calvino',
      addedBy: 'a11y-reader-1',
      primaryGenre: 'Literary Fiction',
      publishedDate: '1972',
    });
    await seedBook({
      libraryId: 'lib-a11y',
      bookId: 'book-a11y-3',
      title: 'The Name of the Rose',
      author: 'Umberto Eco',
      addedBy: 'a11y-reader-1',
      primaryGenre: 'Historical Mystery',
      publishedDate: '1980',
    });
    await seedConstellationTopology('lib-a11y', {
      version: 1,
      layoutVersion: 2,
      scope: 'library',
      libraryId: 'lib-a11y',
      bookCount: 3,
      embeddedBookIdsHash: 'e2e_3_a11y',
      clusters: [
        {
          id: 0,
          name: 'Labyrinthine Architecture',
          thesis: 'Imagined halls, memory palaces, and quiet wonder.',
        },
        {
          id: 1,
          name: 'Cloistered Mysteries',
          thesis: 'Scholarly puzzles set in storied libraries.',
        },
      ],
      points: [
        {
          bookId: 'book-a11y-1',
          x: -72,
          y: -18,
          clusterId: 0,
          neighbors: [{bookId: 'book-a11y-2', clusterId: 0, similarity: 0.91}],
        },
        {
          bookId: 'book-a11y-2',
          x: -44,
          y: 12,
          clusterId: 0,
          neighbors: [{bookId: 'book-a11y-1', clusterId: 0, similarity: 0.91}],
        },
        {
          bookId: 'book-a11y-3',
          x: 78,
          y: 22,
          clusterId: 1,
          neighbors: [{bookId: 'book-a11y-1', clusterId: 0, similarity: 0.76}],
        },
      ],
      bridges: [
        {
          sourceIndex: 0,
          targetIndex: 2,
          sourceClusterId: 0,
          targetClusterId: 1,
          similarity: 0.76,
        },
      ],
      updatedAt: new Date().toISOString(),
    });

    await signInViaEmulator(page, 'a11y@bookish.test', 'Password123!');
    await expect(
      page.getByRole('heading', {name: /Ada's Reading Room/i}),
    ).toBeVisible();
    await assertZeroAxeViolations(page, '/', 'light');
    await assertZeroAxeViolations(page, '/', 'dark');

    await page.goto('/library/lib-a11y', {waitUntil: 'domcontentloaded'});
    await expect(
      page.getByRole('heading', {name: /Archival Folio Room/i}),
    ).toBeVisible();
    await assertZeroAxeViolations(page, '/library/lib-a11y', 'light');
    await assertZeroAxeViolations(page, '/library/lib-a11y', 'dark');

    // Audit Exhibition Monograph Book Details (Desktop & Mobile Folio, including Read full synopsis pill contrast)
    await page.goto('/library/lib-a11y/book/book-a11y-1', {
      waitUntil: 'domcontentloaded',
    });
    await expect(
      page.getByRole('heading', {level: 1, name: /Piranesi/i}),
    ).toBeVisible();
    await assertZeroAxeViolations(
      page,
      '/library/lib-a11y/book/book-a11y-1 (desktop)',
      'light',
    );
    await assertZeroAxeViolations(
      page,
      '/library/lib-a11y/book/book-a11y-1 (desktop)',
      'dark',
    );

    const prevViewport = page.viewportSize() ?? {width: 1280, height: 800};
    await page.setViewportSize({width: 390, height: 844});
    await expect(page.getByTestId('book-details-mobile-folio')).toBeVisible();
    await assertZeroAxeViolations(
      page,
      '/library/lib-a11y/book/book-a11y-1 (mobile-folio)',
      'light',
    );
    await assertZeroAxeViolations(
      page,
      '/library/lib-a11y/book/book-a11y-1 (mobile-folio)',
      'dark',
    );
    await page.setViewportSize(prevViewport);

    await page.goto('/library/lib-a11y', {waitUntil: 'domcontentloaded'});
    await expect(
      page.getByRole('heading', {name: /Archival Folio Room/i}),
    ).toBeVisible();

    // Audit QuickAddBookDialog modal in light and dark themes
    await page.getByRole('button', {name: /Add Books/i}).click();
    await expect(page.getByTestId('quick-add-book-dialog')).toBeVisible();
    await assertZeroAxeViolations(page, 'QuickAddBookDialog', 'light');
    await assertZeroAxeViolations(page, 'QuickAddBookDialog', 'dark');
    await page.keyboard.press('Escape');

    // Audit AddBookView (/library/:id/add) across Search & Manual tabs in light and dark themes
    await page.goto('/library/lib-a11y/add', {waitUntil: 'domcontentloaded'});
    await expect(
      page.getByRole('heading', {level: 1, name: /Add Books/i}),
    ).toBeVisible();
    await assertZeroAxeViolations(page, '/library/lib-a11y/add', 'light');
    await assertZeroAxeViolations(page, '/library/lib-a11y/add', 'dark');

    await page.getByTestId('method-option-manual').click();
    await assertZeroAxeViolations(
      page,
      '/library/lib-a11y/add?tab=manual',
      'light',
    );
    await assertZeroAxeViolations(
      page,
      '/library/lib-a11y/add?tab=manual',
      'dark',
    );

    await page.goto('/library/lib-a11y/shelf-care', {
      waitUntil: 'domcontentloaded',
    });
    await expect(page.getByRole('heading', {name: 'Shelf Care'})).toBeVisible();
    await assertZeroAxeViolations(
      page,
      '/library/lib-a11y/shelf-care',
      'light',
    );
    await assertZeroAxeViolations(page, '/library/lib-a11y/shelf-care', 'dark');

    // Mobile Shelf Care audit (390x844): stacked book cards, zero horizontal overflow across all 3 tabs, and WCAG 2.1 AA
    const originalViewport = page.viewportSize() ?? {width: 1280, height: 720};
    await page.setViewportSize({width: 390, height: 844});
    await expect(page.getByTestId('shelf-care-mobile-book-list')).toBeVisible();
    for (const tabTestId of [
      'shelf-care-tab-enrichment',
      'shelf-care-tab-duplicates',
      'shelf-care-tab-maintenance',
    ]) {
      await page.getByTestId(tabTestId).click();
      const overflowPx = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflowPx).toBeLessThanOrEqual(0);
    }
    await page.getByTestId('shelf-care-tab-enrichment').click();
    await assertZeroAxeViolations(
      page,
      '/library/lib-a11y/shelf-care (mobile 390x844)',
      'light',
    );
    await assertZeroAxeViolations(
      page,
      '/library/lib-a11y/shelf-care (mobile 390x844)',
      'dark',
    );
    await page.setViewportSize(originalViewport);

    await page.goto('/library/lib-a11y/staging', {
      waitUntil: 'domcontentloaded',
    });
    await expect(
      page.getByRole('heading', {level: 1, name: /Staging Queue/i}),
    ).toBeVisible();
    await assertZeroAxeViolations(page, '/library/lib-a11y/staging', 'light');
    await assertZeroAxeViolations(page, '/library/lib-a11y/staging', 'dark');

    await page.goto('/library/lib-a11y/constellation', {
      waitUntil: 'domcontentloaded',
    });
    await expect(
      page.getByRole('heading', {level: 1, name: /Thematic Constellations/i}),
    ).toBeVisible();
    await expect(page.getByText('Theme Directory')).toBeVisible();
    await assertZeroAxeViolations(
      page,
      '/library/lib-a11y/constellation',
      'light',
    );
    await assertZeroAxeViolations(
      page,
      '/library/lib-a11y/constellation',
      'dark',
    );

    // 3. Global Cmd+K Command Palette & Wayfinding Header (instant cached search + WCAG AA)
    await page.getByTestId('command-palette-trigger').click();
    await expect(page.getByTestId('command-palette-dialog')).toBeVisible();
    await page.getByTestId('command-palette-input').fill('Piranesi');
    await expect(page.getByRole('option', {name: /Piranesi/i})).toBeVisible();
    await assertZeroAxeViolations(page, 'Cmd+K Command Palette', 'light');
    await assertZeroAxeViolations(page, 'Cmd+K Command Palette', 'dark');

    await page.getByTestId('command-palette-input').press('Enter');
    await expect(page).toHaveURL(/\/library\/lib-a11y\/book\/book-a11y-1/);
    await expect(
      page.getByRole('heading', {level: 1, name: /Piranesi/i}),
    ).toBeVisible();

    expect(cspViolations).toEqual([]);
  });

  test('caches app shell for offline Service Worker reload and handles POST /share-target', async ({
    page,
    context,
    request,
    baseURL,
  }) => {
    const origin = baseURL || 'http://127.0.0.1:3100';

    // 0. Verify offline-chunks.json manifest & Brotli pre-compressed static asset serving
    const manifestRes = await request.get(`${origin}/offline-chunks.json`);
    expect(manifestRes.status()).toBe(200);
    const offlineManifest = (await manifestRes.json()) as {
      version: number;
      chunks: string[];
    };
    expect(offlineManifest.version).toBe(1);
    expect(offlineManifest.chunks.length).toBeGreaterThan(5);
    const sampleAsset = offlineManifest.chunks.find(
      c => c.startsWith('/assets/') && c.endsWith('.js'),
    );
    expect(sampleAsset).toBeTruthy();
    if (sampleAsset) {
      const brRes = await request.get(`${origin}${sampleAsset}`, {
        headers: {'Accept-Encoding': 'br, gzip'},
      });
      expect(brRes.status()).toBe(200);
      expect(brRes.headers()['content-encoding']).toBe('br');
      expect(brRes.headers()['cache-control']).toContain('immutable');
    }

    // 1. Verify Express POST /share-target fallback directly returns 303 -> /share-target?fallback=1
    const fallbackRes = await request.post(`${origin}/share-target`, {
      maxRedirects: 0,
      headers: {
        Origin: origin,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      data: 'title=Piranesi&text=ISBN+9781635575637',
    });
    expect(fallbackRes.status()).toBe(303);
    expect(fallbackRes.headers().location).toContain(
      '/share-target?fallback=1',
    );

    // 2. Visit /developers online so the production Service Worker registers & controls the page
    await page.goto('/developers', {waitUntil: 'networkidle'});
    const hasServiceWorker = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) {
        return false;
      }
      const reg = await navigator.serviceWorker.ready;
      return Boolean(reg.active);
    });
    expect(hasServiceWorker).toBe(true);

    // Reload once online so the active SW claims & caches the app shell + hashed bundles
    await page.reload({waitUntil: 'networkidle'});
    const isControlled = await page.evaluate(() =>
      Boolean(navigator.serviceWorker?.controller),
    );
    expect(isControlled).toBe(true);

    // 3. Submit same-origin POST /share-target through the active Service Worker
    const swShareResult = await page.evaluate(async () => {
      const form = new FormData();
      form.append('title', 'The Left Hand of Darkness');
      form.append('text', 'ISBN 9780441478125');
      const res = await fetch('/share-target', {
        method: 'POST',
        body: form,
        redirect: 'manual',
      });
      const locationHeader = res.headers.get('location') || '';
      const storedPayload = await new Promise<Record<string, unknown> | null>(
        resolve => {
          const openReq = indexedDB.open('bookish-share-target-v1', 1);
          openReq.onsuccess = () => {
            const db = openReq.result;
            if (!db.objectStoreNames.contains('incoming')) {
              db.close();
              resolve(null);
              return;
            }
            const tx = db.transaction('incoming', 'readonly');
            const getReq = tx.objectStore('incoming').get('latest');
            getReq.onsuccess = () => {
              db.close();
              resolve((getReq.result as Record<string, unknown>) || null);
            };
            getReq.onerror = () => {
              db.close();
              resolve(null);
            };
          };
          openReq.onerror = () => resolve(null);
        },
      );
      return {
        status: res.status,
        type: res.type,
        locationHeader,
        storedPayload,
      };
    });

    // Manual fetch redirect yields either 303 with Location or opaque redirect + IndexedDB record
    expect(
      swShareResult.status === 303 || swShareResult.type === 'opaqueredirect',
    ).toBe(true);
    expect(swShareResult.storedPayload?.title).toBe(
      'The Left Hand of Darkness',
    );

    // Trigger SW WARM_OFFLINE_CHUNKS and confirm core chunks land in bookish-static-*
    const warmedStaticCount = await page.evaluate(async () => {
      navigator.serviceWorker?.controller?.postMessage({
        type: 'WARM_OFFLINE_CHUNKS',
      });
      for (let i = 0; i < 40; i++) {
        const keys = await caches.keys();
        const staticName = keys.find(k => k.startsWith('bookish-static-'));
        if (staticName) {
          const cache = await caches.open(staticName);
          const entries = await cache.keys();
          if (entries.length >= 5) {
            return entries.length;
          }
        }
        await new Promise<void>(resolve => {
          setTimeout(resolve, 150);
        });
      }
      return 0;
    });
    expect(warmedStaticCount).toBeGreaterThanOrEqual(5);

    // 4. Switch offline and reload — Service Worker must serve the cached app shell cleanly
    await context.setOffline(true);
    try {
      await page.reload({waitUntil: 'domcontentloaded'});
      await expect(page.getByRole('main')).toHaveAttribute(
        'id',
        'main-content',
      );
      await expect(page.locator('#root')).not.toBeEmpty();
    } finally {
      await context.setOffline(false);
    }
  });

  test('queues offline personal reading status and review across offline reload and auto-replays on reconnect', async ({
    page,
    context,
  }) => {
    await seedEmulatorUser({
      uid: 'offline-reader-1',
      email: 'offline@bookish.test',
      password: 'Password123!',
      displayName: 'Clara Offline',
      role: 'user',
      hasAiPlan: false,
    });
    await seedLibrary({
      libraryId: 'lib-offline',
      name: 'Travel Reading Shelf',
      ownerId: 'offline-reader-1',
      ownerName: 'Clara Offline',
      ownerEmail: 'offline@bookish.test',
      bookCount: 1,
    });
    await seedBook({
      libraryId: 'lib-offline',
      bookId: 'book-offline-1',
      title: 'Piranesi',
      author: 'Susanna Clarke',
      addedBy: 'offline-reader-1',
      primaryGenre: 'Fantasy',
      publishedDate: '2020',
      synopsis: 'A quiet architectural labyrinth filled with tides.',
    });

    await signInViaEmulator(page, 'offline@bookish.test', 'Password123!');

    // Wait for SW + visit Book Details online to warm IDB shards & static bundles
    await page.goto('/library/lib-offline/book/book-offline-1', {
      waitUntil: 'networkidle',
    });
    await expect(
      page.getByRole('heading', {level: 1, name: /Piranesi/i}),
    ).toBeVisible();
    await page.evaluate(async () => {
      if ('serviceWorker' in navigator) {
        await navigator.serviceWorker.ready;
      }
    });
    await page.reload({waitUntil: 'networkidle'});
    await expect(
      page.getByRole('heading', {level: 1, name: /Piranesi/i}),
    ).toBeVisible();
    // Ensure SW has warmed core offline chunks (including OfflineSyncDialog) & 250ms IDB shard flush settled
    const warmedOfflineSync = await page.evaluate(async () => {
      navigator.serviceWorker?.controller?.postMessage({
        type: 'WARM_OFFLINE_CHUNKS',
      });
      for (let i = 0; i < 40; i++) {
        const keys = await caches.keys();
        const staticName = keys.find(k => k.startsWith('bookish-static-'));
        if (staticName) {
          const cache = await caches.open(staticName);
          const entries = await cache.keys();
          if (entries.some(req => req.url.includes('OfflineSyncDialog'))) {
            return true;
          }
        }
        await new Promise<void>(resolve => {
          setTimeout(resolve, 150);
        });
      }
      return false;
    });
    expect(warmedOfflineSync).toBe(true);
    await page.waitForTimeout(400);

    // Go offline, toggle reading status -> Reading, and write a review
    await context.setOffline(true);
    try {
      await page.evaluate(() => {
        window.dispatchEvent(new Event('offline'));
      });
      await expect(page.getByTestId('connectivity-banner')).toContainText(
        /Offline/i,
      );

      // Personal status pill is unlocked offline; shared catalog edits stay disabled
      const readingPill = page.getByTestId('reading-status-pill-reading');
      await expect(readingPill).toBeEnabled();
      await readingPill.click();
      await expect(readingPill).toHaveAttribute('aria-pressed', 'true');

      // Write and save a personal review while offline
      const writeReviewBtn = page.getByTestId('write-review-btn');
      await expect(writeReviewBtn).toBeEnabled();
      await writeReviewBtn.click();
      await page
        .getByPlaceholder(/Capture a favorite passage/i)
        .fill('Read on the flight offline — unforgettable.');
      await page.getByRole('button', {name: /Save Review/i}).click();
      await expect(
        page.getByText('Read on the flight offline — unforgettable.'),
      ).toBeVisible();

      // Header indicator reflects queued offline changes and opens accessible dialog
      const banner = page.getByTestId('connectivity-banner');
      await expect(banner).toContainText(/2 queued/i);
      await banner.click();
      await expect(page.getByTestId('offline-sync-dialog')).toBeVisible();
      await assertZeroAxeViolations(page, 'OfflineSyncDialog', 'light');
      await assertZeroAxeViolations(page, 'OfflineSyncDialog', 'dark');
      await page.keyboard.press('Escape');

      // Reload completely while STILL offline — outbox overlay must preserve both edits
      await page.reload({waitUntil: 'domcontentloaded'});
      await expect(
        page.getByRole('heading', {level: 1, name: /Piranesi/i}),
      ).toBeVisible();
      await expect(
        page.getByTestId('reading-status-pill-reading'),
      ).toHaveAttribute('aria-pressed', 'true');
      await expect(
        page.getByText('Read on the flight offline — unforgettable.'),
      ).toBeVisible();
      await expect(page.getByTestId('connectivity-banner')).toContainText(
        /2 queued/i,
      );
    } finally {
      await context.setOffline(false);
    }

    // Reconnect: browser `online` event triggers automatic FIFO replay
    await page.evaluate(() => {
      window.dispatchEvent(new Event('online'));
    });

    // Wait for outbox queue to drain completely (banner disappears once synced)
    await expect(page.getByTestId('connectivity-banner')).toHaveCount(0, {
      timeout: 15_000,
    });

    // Fresh online reload proves both changes persisted authoritatively in Firestore
    await page.reload({waitUntil: 'networkidle'});
    await expect(
      page.getByTestId('reading-status-pill-reading'),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(
      page.getByText('Read on the flight offline — unforgettable.'),
    ).toBeVisible();
  });
});
