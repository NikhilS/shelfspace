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
    const bookHeading = page
      .getByRole('heading', {name: /The Left Hand of Darkness/i})
      .first();
    await expect(bookHeading).toBeVisible();
    await bookHeading.click();
    await expect(page).toHaveURL(new RegExp(`/library/${libraryId}/book/`));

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
