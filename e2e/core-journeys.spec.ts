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

    const initialViewport = page.viewportSize() ?? {width: 1280, height: 720};
    await page.setViewportSize({width: 390, height: 844});
    await signInViaEmulator(page, 'owner@bookish.test', 'Password123!');

    // Brand-new signed-in reader on mobile -> Welcome Showcase onboarding tour auto-opens cleanly
    const welcomeDialog = page.getByTestId('welcome-onboarding-dialog');
    await expect(welcomeDialog).toBeVisible();
    await expect(page.getByText('01 / 04')).toBeVisible();
    await page.evaluate(async () => {
      if (typeof document.getAnimations === 'function') {
        await Promise.all(
          document.getAnimations().map(anim => anim.finished.catch(() => {})),
        );
      }
    });

    // Mobile viewport check (390x844): verify dialog fits horizontally, close button aligns with step counter, and footer buttons are never clipped
    const dialogBox = await welcomeDialog.boundingBox();
    const nextBtnBox = await page.getByTestId('welcome-next-btn').boundingBox();
    const closeBtnBox = await welcomeDialog
      .getByRole('button', {name: 'Close'})
      .boundingBox();
    const stepLabelBox = await page.getByText('01 / 04').boundingBox();
    expect(dialogBox).not.toBeNull();
    expect(nextBtnBox).not.toBeNull();
    expect(closeBtnBox).not.toBeNull();
    expect(stepLabelBox).not.toBeNull();
    expect(dialogBox!.x).toBeGreaterThanOrEqual(0);
    expect(dialogBox!.x + dialogBox!.width).toBeLessThanOrEqual(391);
    expect(nextBtnBox!.y + nextBtnBox!.height).toBeLessThanOrEqual(844);
    expect(
      Math.abs(
        closeBtnBox!.y +
          closeBtnBox!.height / 2 -
          (stepLabelBox!.y + stepLabelBox!.height / 2),
      ),
    ).toBeLessThanOrEqual(6);

    // WCAG 2.1 AA check on Welcome Showcase onboarding dialog
    await page.emulateMedia({reducedMotion: 'reduce'});
    const onboardingAxe = await new AxeBuilder({page})
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(
      onboardingAxe.violations.filter(
        v => v.impact === 'critical' || v.impact === 'serious',
      ),
    ).toEqual([]);

    // Step through all 4 onboarding slides and launch directly into Create Your First Home Library
    await page.getByTestId('welcome-next-btn').click();
    await expect(page.getByText('02 / 04')).toBeVisible();
    await page.getByTestId('welcome-next-btn').click();
    await expect(page.getByText('03 / 04')).toBeVisible();
    await page.getByTestId('welcome-next-btn').click();
    await expect(page.getByText('04 / 04')).toBeVisible();

    // 1. Launch Create Library directly from Slide 4 launchpad
    await page.getByTestId('welcome-action-create-library').click();
    await page
      .getByPlaceholder(/Give your library a name/i)
      .fill('Sterling Place Library');
    await page.getByRole('button', {name: 'Create Collection'}).click();

    // Reading Room visible on mobile -> verify Overview | Books and Find a Book share one single row
    await expect(
      page.getByRole('heading', {name: /Clara's Reading Room/i}),
    ).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    const overviewTab = page.getByRole('tab', {name: /Overview/i});
    const findBookBtn = page.getByRole('button', {name: /Find a Book/i});
    await expect(overviewTab).toBeVisible();
    await expect(findBookBtn).toBeVisible();
    const overviewTabBox = await overviewTab.boundingBox();
    const findBookBtnBox = await findBookBtn.boundingBox();
    expect(overviewTabBox).not.toBeNull();
    expect(findBookBtnBox).not.toBeNull();
    expect(
      Math.abs(
        overviewTabBox!.y +
          overviewTabBox!.height / 2 -
          (findBookBtnBox!.y + findBookBtnBox!.height / 2),
      ),
    ).toBeLessThanOrEqual(8);

    await page.setViewportSize(initialViewport);

    const libraryLink = page.getByRole('link', {
      name: /Sterling Place Library/i,
    });
    await expect(libraryLink).toBeVisible();
    await libraryLink.click();
    await expect(page).toHaveURL(/\/library\/[^/]+$/);
    // Verify 3-path Empty Library Cataloging Atelier on new 0-book shelf
    await expect(page.getByTestId('empty-library-atelier')).toBeVisible();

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
        name: /Back to Sterling Place Library|Back to Library/i,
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
        'The Left Hand of Darkness — Ursula K. Le Guin\nInvisible Cities — Italo Calvino\nPiranesi — Susanna Clarke',
      );
    await page.getByTestId('bulk-import-paste-submit').click();

    await expect(page.getByText('Found 3 Books')).toBeVisible();
    await expect(
      page.getByTestId('extracted-duplicates-summary'),
    ).toContainText('1 already in library');
    // Only the 2 non-duplicate books are pre-selected by default
    await page.getByRole('button', {name: /Add Selected \(2\)/i}).click();
    await expect(page.getByText('Found 1 Book')).toBeVisible();

    await page.setViewportSize(desktopViewport);
    await page
      .getByRole('link', {
        name: /Back to Sterling Place Library|Back to Library/i,
      })
      .click();
    await expect(page).toHaveURL(new RegExp(`/library/${libraryId}$`));
    await expect(page.getByTestId('shelf-reading-progress-card')).toBeVisible();
    await expect(page.getByTestId('shelf-unread-spotlight-card')).toBeVisible();
    await expect(page.getByTestId('top-authors-card')).toBeVisible();
    await expect(page.getByTestId('perspective-card-timeline')).toBeVisible();
    await expect(page.getByTestId('perspective-card-worldMap')).toBeVisible();
    await expect(
      page.getByTestId('perspective-card-constellation'),
    ).toBeVisible();
    await expect(page.getByTestId('perspective-card-readSwipe')).toBeVisible();

    // Mobile (390x844) geometry check on LibraryHeader ("g" descender clearance)
    await page.setViewportSize({width: 390, height: 844});
    const libraryTitleMetrics = await page
      .getByRole('heading', {level: 1, name: /Sterling Place Library/i})
      .evaluate(el => {
        const style = window.getComputedStyle(el);
        return {
          fontSize: Number.parseFloat(style.fontSize),
          lineHeight: Number.parseFloat(style.lineHeight),
          paddingBottom: Number.parseFloat(style.paddingBottom),
        };
      });
    expect(libraryTitleMetrics.lineHeight).toBeGreaterThanOrEqual(
      libraryTitleMetrics.fontSize * 1.22,
    );
    expect(libraryTitleMetrics.paddingBottom).toBeGreaterThan(0);
    await page.setViewportSize(desktopViewport);

    // WCAG 2.1 AA audit on overhauled Library Overview
    const overviewAxe = await new AxeBuilder({page})
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(
      overviewAxe.violations.filter(
        v => v.impact === 'critical' || v.impact === 'serious',
      ),
    ).toEqual([]);

    // Clicking an author in TopAuthorsCard jumps to All Books with inline Active Filter Chip (no modal popup!)
    await page.getByTestId('top-author-row-italo calvino').click();
    await expect(page).toHaveURL(
      new RegExp(`/library/${libraryId}/collection\\?author=`),
    );
    await expect(
      page.getByTestId('collection-status-filter-row'),
    ).toBeVisible();
    await expect(page.getByTestId('active-chip-author')).toBeVisible();
    await expect(
      page.getByRole('dialog', {name: /Filter & Sort Collection/i}),
    ).toHaveCount(0);

    // Dismiss inline author chip and return to Overview
    await page.getByTestId('active-chip-author').click();
    await page.getByRole('tab', {name: /Overview/i}).click();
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

    // Cold direct deep-link to Book Details on desktop: must NOT prefetch full 1,000-book list or probe idle enrichment.getJobStatus
    const coldBookUrl = page.url();
    const coldDetailTrpcUrls: string[] = [];
    const recordColdDetailRequest = (req: {url: () => string}) => {
      const u = req.url();
      if (u.includes('/trpc/')) {
        coldDetailTrpcUrls.push(u);
      }
    };
    page.on('request', recordColdDetailRequest);
    await page.goto(coldBookUrl);
    await expect(
      page.getByTestId('book-details-desktop-monograph'),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', {name: /The Left Hand of Darkness/i}),
    ).toBeVisible();
    page.off('request', recordColdDetailRequest);

    const firedUnfilteredFullBookList = coldDetailTrpcUrls.some(u => {
      const pathPart = u.split('/trpc/')[1]?.split('?')[0] ?? '';
      const procedures = decodeURIComponent(pathPart).split(',');
      if (!procedures.includes('books.list')) {
        return false;
      }
      return !decodeURIComponent(u).includes('"filter"');
    });
    const firedIdleJobStatus = coldDetailTrpcUrls.some(u => {
      const pathPart = u.split('/trpc/')[1]?.split('?')[0] ?? '';
      return decodeURIComponent(pathPart)
        .split(',')
        .includes('enrichmentJobs.get');
    });
    expect(firedUnfilteredFullBookList).toBe(false);
    expect(firedIdleJobStatus).toBe(false);

    // 2b. Inline 1-tap quick star rating auto-promotes unset book to Finished, plus write & edit own note
    await Promise.all([
      page.waitForResponse(
        res =>
          res.url().includes('/trpc/') &&
          res.request().method() === 'POST' &&
          res.ok(),
      ),
      page.getByRole('button', {name: 'Rate 5 out of 5 stars'}).click(),
    ]);
    await expect(
      page.getByTestId('reading-status-pill-finished'),
    ).toHaveAttribute('aria-pressed', 'true');

    // Navigate via SPA link to Reading Room on mobile (390x844) to verify SuggestedNextReadsCard ("1 / 2" stepper)
    await page.setViewportSize({width: 390, height: 844});
    await page.getByRole('link', {name: 'book(ish) — Home'}).click();
    await expect(page).toHaveURL(/\/$/);
    const suggestedCard = page.getByTestId('suggested-next-reads-card');
    await expect(suggestedCard).toBeVisible();
    const eyebrowBox = await suggestedCard
      .getByText('Suggested Next Reads')
      .boundingBox();
    const refreshBtnBox = await suggestedCard
      .getByRole('button', {name: 'Refresh book suggestions'})
      .boundingBox();
    const tablistOverflow = await suggestedCard
      .getByRole('tablist', {name: 'Filter book suggestions'})
      .evaluate(el => el.scrollWidth - el.clientWidth);
    const stepIndicatorBox = await page
      .getByTestId('suggestions-step-indicator')
      .boundingBox();

    expect(eyebrowBox).not.toBeNull();
    expect(refreshBtnBox).not.toBeNull();
    expect(stepIndicatorBox).not.toBeNull();
    // Refresh button sits cleanly on Row 1 directly opposite Suggested Next Reads
    expect(
      Math.abs(
        eyebrowBox!.y +
          eyebrowBox!.height / 2 -
          (refreshBtnBox!.y + refreshBtnBox!.height / 2),
      ),
    ).toBeLessThanOrEqual(10);
    // All 4 category tabs fit visibly without horizontal clipping
    expect(tablistOverflow).toBeLessThanOrEqual(1);
    // Step indicator ("1 / 2") stays on a single horizontal line
    expect(stepIndicatorBox!.height).toBeLessThanOrEqual(26);

    const readingMobileAxe = await new AxeBuilder({page})
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(
      readingMobileAxe.violations.filter(
        v => v.impact === 'critical' || v.impact === 'serious',
      ),
    ).toEqual([]);

    await page.setViewportSize(desktopViewport);
    await page.goBack();
    await expect(
      page.getByTestId('book-details-desktop-monograph'),
    ).toBeVisible();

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

    // Verify synchronous client cache reconciliation: Cmd+K immediately shows canonicalized
    // "P. G. Wodehouse" on "Right Ho, Jeeves" and opens Book Details with propagated authorBio
    await page.getByTestId('command-palette-trigger').click();
    const cmdInput = page.getByTestId('command-palette-input');
    await expect(cmdInput).toBeVisible();
    await cmdInput.fill('Right Ho');
    const cmdDialog = page.getByTestId('command-palette-dialog');
    await expect(cmdDialog.getByText('Right Ho, Jeeves')).toBeVisible();
    await expect(cmdDialog).toContainText('P. G. Wodehouse');
    await cmdInput.press('Enter');

    await expect(page).toHaveURL(
      /\/library\/lib-dedupe-e2e\/book\/wodehouse-pg$/,
    );
    await expect(
      page.getByText(
        /Sir Pelham Grenville Wodehouse was an English comic writer/i,
      ),
    ).toBeVisible();
  });

  test('claims a one-time Unicode @username from profile dialog, routes /@handle canonically, and passes axe-core', async ({
    page,
  }) => {
    await seedEmulatorUser({
      uid: 'u-handle-e2e',
      email: 'jose@bookish.test',
      password: 'Password123!',
      displayName: 'José Archivist',
      role: 'user',
      hasAiPlan: false,
    });
    await seedLibrary({
      libraryId: 'lib-handle-e2e',
      name: '東京の本棚',
      ownerId: 'u-handle-e2e',
      ownerEmail: 'jose@bookish.test',
      ownerName: 'José Archivist',
    });

    await signInViaEmulator(page, 'jose@bookish.test', 'Password123!');

    // Dismiss first-time onboarding if shown
    const skipBtn = page.getByTestId('welcome-skip-btn');
    if (await skipBtn.isVisible().catch(() => false)) {
      await skipBtn.click();
    }

    // Open Profile Photo dialog and trigger Claim your @username
    await page
      .getByRole('button', {name: /Open profile and settings/i})
      .click();
    await page.getByTestId('profile-claim-username-trigger').click();

    const input = page.getByTestId('username-claim-input');
    await expect(input).toBeVisible();
    await input.fill('José');
    await expect(page.getByTestId('username-available-status')).toContainText(
      '@josé is available',
    );

    // WCAG 2.1 AA check on the claim form inside UserProfileDialog
    await page.emulateMedia({reducedMotion: 'reduce'});
    const claimAxe = await new AxeBuilder({page})
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(
      claimAxe.violations.filter(
        v => v.impact === 'critical' || v.impact === 'serious',
      ),
    ).toEqual([]);

    // Confirm permanent one-time claim
    await page.getByTestId('username-continue-btn').click();
    await expect(page.getByTestId('username-confirm-panel')).toBeVisible();
    await page.getByTestId('username-confirm-submit').click();

    // Profile header now shows claimed handle and hides claim trigger
    await expect(page.getByTestId('profile-claimed-username')).toHaveText(
      '@josé',
    );
    await expect(
      page.getByTestId('profile-claim-username-trigger'),
    ).toHaveCount(0);

    // Address bar updated to /@josé (percent-encoded over HTTP)
    await expect(page).toHaveURL(/\/@jos%C3%A9$/);

    // Close profile dialog and verify accent-folded /@jose redirects canonically to /@josé
    await page.keyboard.press('Escape');
    await page.goto('/@jose');
    await expect(page).toHaveURL(/\/@jos%C3%A9$/);
    await expect(page.getByText('東京の本棚')).toBeVisible();
  });
});
