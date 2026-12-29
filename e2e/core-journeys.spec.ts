import {test, expect} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {
  countLibraryJobs,
  resetEmulators,
  seedBook,
  seedEmulatorUser,
  seedLibrary,
  signInViaEmulator,
} from './emulatorHelpers';

test.describe('Core reader journeys & non-admin Shelf Care', () => {
  test.beforeEach(async () => {
    await resetEmulators();
  });

  test('signs in via Auth Emulator and completes full shelf & book CRUD', async ({
    page,
  }) => {
    await seedEmulatorUser({
      uid: 'owner-crud-1',
      email: 'owner@bookish.test',
      password: 'Password123!',
      displayName: 'Clara Archivist',
      role: 'user',
      hasAiPlan: false,
    });

    await signInViaEmulator(page, 'owner@bookish.test', 'Password123!');

    // Reading Room loaded for signed-in reader
    await expect(
      page.getByRole('heading', {name: /Clara's Reading Room/i}),
    ).toBeVisible();

    // 1. Create a new Library
    await page.getByRole('button', {name: 'Create Library'}).click();
    await page
      .getByPlaceholder(/Give your library a name/i)
      .fill('Study Reference Shelf');
    await page.getByRole('button', {name: 'Create Collection'}).click();

    const libraryLink = page.getByRole('link', {
      name: /Study Reference Shelf/i,
    });
    await expect(libraryLink).toBeVisible();
    await libraryLink.click();
    await expect(page).toHaveURL(/\/library\/[^/]+$/);

    const libraryIdMatch = page.url().match(/\/library\/([^/?#]+)/);
    expect(libraryIdMatch).not.toBeNull();
    const libraryId = libraryIdMatch![1];

    // 2. Add a book manually (zero external catalog dependency)
    await page.goto(`/library/${libraryId}/add?tab=manual`);
    await page.locator('#title').fill('The Left Hand of Darkness');
    await page.locator('#author').fill('Ursula K. Le Guin');
    await page.locator('#publishedDate').fill('1969');
    await page.getByRole('button', {name: 'Add Book to Library'}).click();
    // Wait for mutation completion (ManualEntryTab resets the form after addBooks resolves)
    await expect(page.locator('#title')).toHaveValue('');

    // Navigate back to the library via SPA link and open the added book
    await page
      .getByRole('link', {
        name: /Back to Study Reference Shelf|Back to Library/i,
      })
      .click();
    await expect(page).toHaveURL(new RegExp(`/library/${libraryId}$`));

    // 2b. Mobile viewport (390x844): open QuickAddBookDialog, verify mode strip sits ABOVE search input,
    //     tap "CSV / List" to jump directly to /add?tab=csv, paste 1 duplicate + 1 new book, and commit
    const desktopViewport = page.viewportSize() ?? {width: 1280, height: 720};
    await page.setViewportSize({width: 390, height: 844});
    await page.getByRole('button', {name: /^(Add|Add Books)$/i}).click();
    await expect(page.getByTestId('quick-add-book-dialog')).toBeVisible();

    const modeStrip = page.getByTestId('quick-add-mode-strip');
    const quickSearchInput = page.getByPlaceholder(
      /Search by title, author, or ISBN/i,
    );
    await expect(modeStrip).toBeVisible();
    await expect(quickSearchInput).toBeVisible();
    await page.evaluate(async () => {
      if (typeof document.getAnimations === 'function') {
        await Promise.all(
          document.getAnimations().map(anim => anim.finished.catch(() => {})),
        );
      }
    });

    const stripBox = await modeStrip.boundingBox();
    const inputBox = await quickSearchInput.boundingBox();
    const manualChipBox = await page
      .getByTestId('quick-add-mode-manual')
      .boundingBox();
    expect(stripBox).not.toBeNull();
    expect(inputBox).not.toBeNull();
    expect(manualChipBox).not.toBeNull();
    // Mode strip must sit in the top safe zone above both the search field and mobile virtual keyboards,
    // and all 5 mode pills (through Manual) must fit visibly within the 390px viewport width.
    expect(stripBox!.y).toBeLessThan(inputBox!.y);
    expect(stripBox!.y + stripBox!.height).toBeLessThan(260);
    expect(manualChipBox!.x + manualChipBox!.width).toBeLessThanOrEqual(390);

    await page.getByTestId('quick-add-mode-csv').click();
    await expect(page).toHaveURL(
      new RegExp(`/library/${libraryId}/add\\?tab=csv`),
    );

    await page.getByTestId('bulk-import-tab-paste').click();
    await page
      .getByTestId('bulk-import-paste-textarea')
      .fill(
        'The Left Hand of Darkness — Ursula K. Le Guin\nInvisible Cities — Italo Calvino',
      );
    await page.getByTestId('bulk-import-paste-submit').click();

    await expect(page.getByText('Found 2 Books')).toBeVisible();
    await expect(
      page.getByTestId('extracted-duplicates-summary'),
    ).toContainText('1 already in library');
    // Only the 1 non-duplicate book is pre-selected by default
    await page.getByRole('button', {name: /Add Selected \(1\)/i}).click();
    await expect(page.getByText('Found 1 Book')).toBeVisible();

    await page.setViewportSize(desktopViewport);
    await page
      .getByRole('link', {
        name: /Back to Study Reference Shelf|Back to Library/i,
      })
      .click();
    await expect(page).toHaveURL(new RegExp(`/library/${libraryId}$`));
    await expect(
      page.getByRole('heading', {name: /Invisible Cities/i}).first(),
    ).toBeVisible();

    const bookHeading = page
      .getByRole('heading', {name: /The Left Hand of Darkness/i})
      .first();
    await expect(bookHeading).toBeVisible();
    await bookHeading.click();
    await expect(page).toHaveURL(new RegExp(`/library/${libraryId}/book/`));
    await expect(
      page.getByTestId('book-details-desktop-monograph'),
    ).toBeVisible();

    // 2b. Inline 1-tap quick star rating auto-promotes unset book to Finished, plus write & edit own note
    await page.getByRole('button', {name: 'Rate 5 out of 5 stars'}).click();
    await expect(
      page.getByTestId('reading-status-pill-finished'),
    ).toHaveAttribute('aria-pressed', 'true');

    await page.getByTestId('write-review-btn').click();
    await page
      .getByPlaceholder(/Capture a favorite passage/i)
      .fill('First reading impression.');
    await page.getByRole('button', {name: 'Save Review'}).click();
    await expect(page.getByText('First reading impression.')).toBeVisible();

    await page.getByTestId('edit-own-review-btn').click();
    await page
      .getByPlaceholder(/Capture a favorite passage/i)
      .fill('Updated monograph note.');
    await page.getByRole('button', {name: 'Update Note'}).click();
    await expect(page.getByText('Updated monograph note.')).toBeVisible();

    // 3. Edit the book title and save
    await page.getByRole('button', {name: /Edit Details/i}).click();
    const editTitleInput = page.locator('input[name="title"]');
    await expect(editTitleInput).toBeVisible();
    await editTitleInput.fill('The Left Hand of Darkness (Revised)');
    await page.getByRole('button', {name: /Save Changes/i}).click();
    await expect(
      page.getByRole('heading', {
        level: 1,
        name: /The Left Hand of Darkness \(Revised\)/i,
      }),
    ).toBeVisible();

    // 4. Delete the book and confirm removal from the library
    await page.getByRole('button', {name: /Edit Details/i}).click();
    await page.getByRole('button', {name: /^Delete Book/i}).click();
    await page.getByRole('button', {name: 'Yes, Delete Book'}).click();
    await expect(page).toHaveURL(new RegExp(`/library/${libraryId}$`));
    await expect(
      page.getByText(/The Left Hand of Darkness \(Revised\)/i),
    ).toHaveCount(0);
  });

  test('allows a non-admin editor into Shelf Care with zero mount-time writes and full tablist keyboard nav', async ({
    page,
  }) => {
    await seedEmulatorUser({
      uid: 'owner-sc-1',
      email: 'owner@bookish.test',
      password: 'Password123!',
      displayName: 'Owner Reader',
      role: 'user',
      hasAiPlan: false,
    });
    await seedEmulatorUser({
      uid: 'editor-sc-2',
      email: 'editor@bookish.test',
      password: 'Password123!',
      displayName: 'Sam Editor',
      role: 'user',
      hasAiPlan: false,
    });

    await seedLibrary({
      libraryId: 'lib-shared-care',
      name: 'Shared Family Library',
      ownerId: 'owner-sc-1',
      ownerName: 'Owner Reader',
      ownerEmail: 'owner@bookish.test',
      access: {'editor@bookish.test': 'editor'},
      bookCount: 2,
    });
    await seedBook({
      libraryId: 'lib-shared-care',
      bookId: 'book-sc-1',
      title: 'Piranesi',
      author: 'Susanna Clarke',
      addedBy: 'owner-sc-1',
      missingFlags: ['synopsis', 'geo', 'temporal'],
    });
    await seedBook({
      libraryId: 'lib-shared-care',
      bookId: 'book-sc-2',
      title: 'Piranesi',
      author: 'Susanna Clarke',
      addedBy: 'owner-sc-1',
      missingFlags: ['synopsis', 'geo', 'temporal'],
    });

    await signInViaEmulator(
      page,
      'editor@bookish.test',
      'Password123!',
      '/library/lib-shared-care/spruce-up',
    );

    // Legacy /spruce-up URL permanently redirects to canonical /shelf-care
    await expect(page).toHaveURL(/\/library\/lib-shared-care\/shelf-care$/);
    await expect(page.getByRole('heading', {name: 'Shelf Care'})).toBeVisible();

    // Banner-first read-only mount invariant: 0 background enrichment jobs created on load
    expect(await countLibraryJobs('lib-shared-care')).toBe(0);

    // Roving keyboard navigation across all 3 Shelf Care tabs
    const missingTab = page.getByTestId('shelf-care-tab-enrichment');
    const duplicatesTab = page.getByTestId('shelf-care-tab-duplicates');
    const resetTab = page.getByTestId('shelf-care-tab-maintenance');

    await expect(missingTab).toHaveAttribute('aria-selected', 'true');
    await missingTab.focus();
    await page.keyboard.press('ArrowRight');
    await expect(duplicatesTab).toHaveAttribute('aria-selected', 'true');
    await expect(duplicatesTab).toBeFocused();

    await page.keyboard.press('End');
    await expect(resetTab).toHaveAttribute('aria-selected', 'true');
    await expect(resetTab).toBeFocused();

    await page.keyboard.press('Home');
    await expect(missingTab).toHaveAttribute('aria-selected', 'true');
    await expect(missingTab).toBeFocused();
  });

  test('streams unified server-side Author & Book duplicates in Shelf Care, vetoes Jeeves Omnibus volumes, passes WCAG 2.1 AA, and merges in 1 click', async ({
    page,
  }) => {
    await seedEmulatorUser({
      uid: 'owner-dedupe-1',
      email: 'dedupe@bookish.test',
      password: 'Password123!',
      displayName: 'Nikhil Curator',
      role: 'user',
      hasAiPlan: false,
    });

    await seedLibrary({
      libraryId: 'lib-dedupe-e2e',
      name: 'Sterling Place',
      ownerId: 'owner-dedupe-1',
      ownerName: 'Nikhil Curator',
      ownerEmail: 'dedupe@bookish.test',
      bookCount: 6,
    });

    // Author variant cluster ("PG Wodehouse" vs "P. G. Wodehouse") + numbered omnibus volumes (#2 vs #3 must NOT pair as duplicate books)
    await seedBook({
      libraryId: 'lib-dedupe-e2e',
      bookId: 'wodehouse-pg',
      title: 'Right Ho, Jeeves',
      author: 'PG Wodehouse',
      addedBy: 'owner-dedupe-1',
    });
    await seedBook({
      libraryId: 'lib-dedupe-e2e',
      bookId: 'wodehouse-canon',
      title: 'The Code of the Woosters',
      author: 'P. G. Wodehouse',
      addedBy: 'owner-dedupe-1',
      authorBio: 'Sir Pelham Grenville Wodehouse was an English comic writer.',
    });
    await seedBook({
      libraryId: 'lib-dedupe-e2e',
      bookId: 'jeeves-omni-2',
      title: 'Jeeves Omnibus #2',
      author: 'P. G. Wodehouse',
      addedBy: 'owner-dedupe-1',
    });
    await seedBook({
      libraryId: 'lib-dedupe-e2e',
      bookId: 'jeeves-omni-3',
      title: 'Jeeves Omnibus #3',
      author: 'P. G. Wodehouse',
      addedBy: 'owner-dedupe-1',
    });

    // Duplicate book edition cluster ("Piranesi")
    await seedBook({
      libraryId: 'lib-dedupe-e2e',
      bookId: 'piranesi-1',
      title: 'Piranesi',
      author: 'Susanna Clarke',
      isbn: '9781635575637',
      pageCount: 272,
      addedBy: 'owner-dedupe-1',
    });
    await seedBook({
      libraryId: 'lib-dedupe-e2e',
      bookId: 'piranesi-2',
      title: 'Piranesi',
      author: 'Susanna Clarke',
      isbn: '9781635575637',
      synopsis: 'Piranesi lives in the House of endless halls and statues.',
      addedBy: 'owner-dedupe-1',
    });

    await signInViaEmulator(
      page,
      'dedupe@bookish.test',
      'Password123!',
      '/library/lib-dedupe-e2e/shelf-care?tab=duplicates',
    );

    await expect(
      page.getByRole('heading', {name: 'Catalog Deduplication'}),
    ).toBeVisible();

    // Expect strictly 1 Author cluster (Wodehouse) and 1 Book cluster (Piranesi) — zero Jeeves Omnibus false positives
    const authorCard = page.getByTestId('dedupe-cluster-card-author-0');
    const bookCard = page.getByTestId('dedupe-cluster-card-book-1');
    await expect(authorCard).toBeVisible();
    await expect(bookCard).toBeVisible();
    await expect(authorCard).toContainText('P. G. Wodehouse');
    await expect(authorCard).toContainText('PG Wodehouse');
    await expect(bookCard).toContainText('Piranesi');
    await expect(
      page.locator('[data-testid^="dedupe-cluster-card-"]'),
    ).toHaveCount(2);

    // WCAG 2.1 AA audit on desktop & mobile (390x844) with active Author + Book deduplication cards
    await page.emulateMedia({reducedMotion: 'reduce'});
    const desktopAxe = await new AxeBuilder({page})
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(
      desktopAxe.violations.filter(
        v => v.impact === 'critical' || v.impact === 'serious',
      ),
    ).toEqual([]);

    const prevViewport = page.viewportSize() ?? {width: 1280, height: 800};
    await page.setViewportSize({width: 390, height: 844});
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(mobileOverflow).toBeLessThanOrEqual(0);
    const mobileAxe = await new AxeBuilder({page})
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(
      mobileAxe.violations.filter(
        v => v.impact === 'critical' || v.impact === 'serious',
      ),
    ).toEqual([]);
    await page.setViewportSize(prevViewport);

    // Filter via Authors / Books lenses
    await page.getByTestId('dedupe-lens-authors').click();
    await expect(
      page.locator('[data-testid^="dedupe-cluster-card-"]'),
    ).toHaveCount(1);
    await page.getByTestId('dedupe-lens-all').click();
    await expect(
      page.locator('[data-testid^="dedupe-cluster-card-"]'),
    ).toHaveCount(2);

    // 1-click Author Merge ("PG Wodehouse" -> "P. G. Wodehouse")
    await page.getByTestId('primary-merge-btn-0').click();
    await expect(
      page.locator('[data-testid^="dedupe-cluster-card-"]'),
    ).toHaveCount(1);

    // 1-click Book Merge ("Piranesi" 2 copies -> 1 survivor)
    await page.getByTestId('primary-merge-btn-0').click();
    await expect(page.getByTestId('dedupe-empty-state')).toBeVisible();
  });
});
