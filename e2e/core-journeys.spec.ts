import {test, expect} from '@playwright/test';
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
});
