// @vitest-environment node
import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {AuthUser} from '../../auth';
import * as adminModule from '../firebaseAdmin';
import {libraryMetadataCache} from '../library';
import {
  createFakeFirestore,
  type FakeFirestore,
} from '../../testing/fakeFirestore';
import {AgentKnowledgeService} from './index';

const READER_USER: AuthUser = {
  uid: 'reader-1',
  email: 'reader@bookish.test',
  displayName: 'Maya Reader',
  name: 'Maya Reader',
};

describe('AgentKnowledgeService', () => {
  let fake: FakeFirestore;

  beforeEach(() => {
    vi.restoreAllMocks();
    libraryMetadataCache.clear();
    const created = createFakeFirestore();
    fake = created.fake;
    vi.spyOn(adminModule, 'getAdminDb').mockReturnValue(created.db);

    fake.seedDoc(`users/${READER_USER.uid}`, {
      uid: READER_USER.uid,
      email: READER_USER.email,
      displayName: 'Maya Reader',
      username: 'maya',
      usernameKey: 'maya',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });

    fake.seedDoc('libraries/lib-owned', {
      name: 'Home Shelves',
      ownerId: READER_USER.uid,
      ownerName: 'Maya Reader',
      access: {[READER_USER.email]: 'owner'},
      collaboratorEmails: [READER_USER.email],
      bookCount: 2,
      pendingStagedCount: 1,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });

    fake.seedDoc('libraries/lib-editor', {
      name: 'Shared Household',
      ownerId: 'partner-uid',
      ownerName: 'Partner',
      access: {
        'partner@bookish.test': 'owner',
        [READER_USER.email]: 'editor',
      },
      collaboratorEmails: ['partner@bookish.test', READER_USER.email],
      bookCount: 1,
      pendingStagedCount: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });

    fake.seedDoc('libraries/lib-viewer', {
      name: 'Friend Catalog',
      ownerId: 'friend-uid',
      ownerName: 'Friend',
      access: {
        'friend@bookish.test': 'owner',
        [READER_USER.email]: 'viewer',
      },
      collaboratorEmails: ['friend@bookish.test', READER_USER.email],
      bookCount: 1,
      pendingStagedCount: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });

    // Owned books
    fake.seedDoc('libraries/lib-owned/books/b-piranesi', {
      title: 'Piranesi',
      author: 'Susanna Clarke',
      isbn: '9781635575637',
      cleanIsbn: '9781635575637',
      primaryGenre: 'Fantasy',
      subgenres: ['Literary Fantasy'],
      format: 'physical',
      publishedDate: '2020',
      addedBy: READER_USER.uid,
      addedAt: '2026-03-10T10:00:00.000Z',
      updatedAt: '2026-03-10T10:00:00.000Z',
      searchTokens: ['piranesi', 'susanna', 'clarke'],
    });
    fake.seedDoc('libraries/lib-owned/bookDetails/b-piranesi', {
      synopsis: 'A labyrinth of infinite halls filled with statues and tides.',
      authorBio: 'Susanna Clarke is a British novelist.',
      updatedAt: '2026-03-10T10:00:00.000Z',
    });

    fake.seedDoc('libraries/lib-owned/books/b-saramago', {
      title: 'Blindness',
      author: 'José Saramago',
      isbn: '9780156007757',
      cleanIsbn: '9780156007757',
      primaryGenre: 'Literary Fiction',
      format: 'physical',
      addedBy: READER_USER.uid,
      addedAt: '2026-03-01T10:00:00.000Z',
      updatedAt: '2026-03-01T10:00:00.000Z',
    });

    fake.seedDoc('libraries/lib-editor/books/b-left-hand', {
      title: 'The Left Hand of Darkness',
      author: 'Ursula K. Le Guin',
      isbn: '9780441478125',
      cleanIsbn: '9780441478125',
      primaryGenre: 'Science Fiction',
      series: 'Hainish Cycle #4',
      format: 'digital',
      addedBy: 'partner-uid',
      addedAt: '2026-03-15T10:00:00.000Z',
      updatedAt: '2026-03-15T10:00:00.000Z',
    });

    // Viewer-only book (MUST NEVER appear in owned books)
    fake.seedDoc('libraries/lib-viewer/books/b-secret', {
      title: 'Friend Private Book',
      author: 'Secret Author',
      primaryGenre: 'Mystery',
      addedBy: 'friend-uid',
      addedAt: '2026-03-12T10:00:00.000Z',
      updatedAt: '2026-03-12T10:00:00.000Z',
    });

    // Reading states: owned manual finish with review, owned bulk finish, unowned currently reading
    fake.seedDoc(
      `users/${READER_USER.uid}/readingStates/book:lib-owned:b-piranesi`,
      {
        userId: READER_USER.uid,
        keyType: 'book',
        libraryId: 'lib-owned',
        bookId: 'b-piranesi',
        cleanIsbn: '9781635575637',
        status: 'finished',
        rating: 5,
        readMarker: 'manual',
        finishedAt: '2026-04-02T18:00:00.000Z',
        reviewText:
          'Hypnotic, luminous, and deeply moving meditation on solitude and wonder.',
        updatedAt: '2026-04-02T18:05:00.000Z',
      },
    );

    fake.seedDoc(
      `users/${READER_USER.uid}/readingStates/book:lib-owned:b-saramago`,
      {
        userId: READER_USER.uid,
        keyType: 'book',
        libraryId: 'lib-owned',
        bookId: 'b-saramago',
        cleanIsbn: '9780156007757',
        status: 'finished',
        rating: 4,
        readMarker: 'bulk',
        finishedAt: null,
        updatedAt: '2026-04-10T10:00:00.000Z',
      },
    );

    fake.seedDoc(`users/${READER_USER.uid}/readingStates/ext:9780385534635`, {
      userId: READER_USER.uid,
      keyType: 'ext',
      cleanIsbn: '9780385534635',
      status: 'reading',
      startedAt: '2026-04-15T12:00:00.000Z',
      updatedAt: '2026-04-15T12:00:00.000Z',
      bookSnapshot: {
        title: 'The Overstory',
        author: 'Richard Powers',
        isbn: '9780385534635',
        cleanIsbn: '9780385534635',
        primaryGenre: 'Literary Fiction',
        ownershipStatus: 'unowned',
      },
    });

    fake.seedDoc(`users/${READER_USER.uid}/computed/readingConstellation`, {
      version: 1,
      scope: 'reading',
      bookCount: 2,
      embeddedBookIdsHash: 'hash123',
      clusters: [
        {
          id: 0,
          name: 'Labyrinths & Wonder',
          thesis: 'Speculative worlds shaped by memory and architecture.',
        },
      ],
      points: [
        {
          bookId: 'b-piranesi',
          libraryId: 'lib-owned',
          x: 0.42,
          y: -0.81,
          clusterId: 0,
          neighbors: [],
        },
      ],
      bridges: [],
      updatedAt: '2026-04-12T00:00:00.000Z',
    });
  });

  it('enforces owned (owner/editor) boundaries and excludes viewer-only and virtual libraries', async () => {
    const ctx = {
      user: READER_USER,
      grantedScopes: ['libraries:read'] as const,
    };

    const libs = await AgentKnowledgeService.listOwnedLibraries(ctx);
    expect(libs.libraries.map(l => l.id)).toEqual(['lib-owned', 'lib-editor']);
    expect(libs.libraries[0]?.bookCount).toBe(2);

    const allOwned = await AgentKnowledgeService.listOwnedBooks(ctx, '-');
    expect(allOwned.totalCount).toBe(3);
    expect(allOwned.books.map(b => b.id)).toEqual([
      'b-left-hand',
      'b-piranesi',
      'b-saramago',
    ]);
    // BASIC view excludes heavy synopses, and libraries:read alone omits personal reading states
    const piranesiBasic = allOwned.books.find(b => b.id === 'b-piranesi');
    expect(piranesiBasic?.synopsis).toBeUndefined();
    expect(piranesiBasic?.readingStatus).toBeUndefined();
    expect(piranesiBasic?.ownReview).toBeUndefined();

    // Viewer-only and virtual libraries are strictly rejected
    await expect(
      AgentKnowledgeService.listOwnedBooks(ctx, 'lib-viewer'),
    ).rejects.toMatchObject({code: 'FORBIDDEN'});
    await expect(
      AgentKnowledgeService.listOwnedBooks(ctx, `virtual_${READER_USER.uid}`),
    ).rejects.toMatchObject({code: 'FORBIDDEN'});
    await expect(
      AgentKnowledgeService.listOwnedBooks(ctx, '-', {
        readingStatus: 'finished',
      }),
    ).rejects.toMatchObject({code: 'FORBIDDEN'});
  });

  it('overlays reading states and full synopses when reading:read and view=FULL are granted', async () => {
    const ctx = {
      user: READER_USER,
      grantedScopes: ['libraries:read', 'reading:read'] as const,
    };

    const fullBook = await AgentKnowledgeService.getOwnedBook(
      ctx,
      'lib-owned',
      'b-piranesi',
    );
    expect(fullBook.synopsis).toContain('labyrinth of infinite halls');
    expect(fullBook.authorBio).toContain('British novelist');
    expect(fullBook.readingStatus).toBe('finished');
    expect(fullBook.userRating).toBe(5);
    expect(fullBook.ownReview?.text).toContain('solitude and wonder');
  });

  it('supports Unicode accent-folded and ISBN search across owned and read books', async () => {
    const ctx = {
      user: READER_USER,
      grantedScopes: ['libraries:read', 'reading:read'] as const,
    };

    const accentMatch = await AgentKnowledgeService.searchPersonalBooks(
      ctx,
      '-',
      {query: 'Jose Saramago'},
    );
    expect(accentMatch.matches).toHaveLength(1);
    expect(accentMatch.matches[0]?.title).toBe('Blindness');
    expect(accentMatch.matches[0]?.owned).toBe(true);
    expect(accentMatch.matches[0]?.readingState?.status).toBe('finished');

    const unownedMatch = await AgentKnowledgeService.searchPersonalBooks(
      ctx,
      '-',
      {query: 'Overstory'},
    );
    expect(unownedMatch.matches).toHaveLength(1);
    expect(unownedMatch.matches[0]?.owned).toBe(false);
    expect(unownedMatch.matches[0]?.readingState?.status).toBe('reading');
  });

  it('filters readingStates accurately and excludes bulk-marked backlog reads from finishedAfter queries', async () => {
    const ctx = {
      user: READER_USER,
      grantedScopes: ['reading:read'] as const,
    };

    const allStates = await AgentKnowledgeService.listReadingStates(ctx, {
      view: 'BASIC',
    });
    expect(allStates.totalCount).toBe(3);
    expect(allStates.counts).toEqual({
      all: 3,
      want_to_read: 0,
      reading: 1,
      finished: 2,
      abandoned: 0,
    });
    const piranesiBasic = allStates.readingStates.find(
      s => s.stateKey === 'book:lib-owned:b-piranesi',
    );
    expect(piranesiBasic?.owned).toBe(true);
    expect(piranesiBasic?.reviewExcerpt).toContain('solitude and wonder');
    expect(piranesiBasic?.reviewText).toBeUndefined();

    const dateFiltered = await AgentKnowledgeService.listReadingStates(ctx, {
      finishedAfter: '2026-01-01',
      view: 'FULL',
    });
    expect(dateFiltered.readingStates).toHaveLength(1);
    expect(dateFiltered.readingStates[0]?.book.title).toBe('Piranesi');
    expect(dateFiltered.readingStates[0]?.reviewText).toContain('Hypnotic');

    const unownedOnly = await AgentKnowledgeService.listReadingStates(ctx, {
      ownership: 'unowned',
    });
    expect(unownedOnly.readingStates).toHaveLength(1);
    expect(unownedOnly.readingStates[0]?.book.title).toBe('The Overstory');
  });

  it('synthesizes PII-free ReaderProfile and coordinate-free ReadingConstellation', async () => {
    const ctx = {
      user: READER_USER,
      grantedScopes: ['libraries:read', 'reading:read'] as const,
    };

    const profile = await AgentKnowledgeService.getReaderProfile(ctx);
    expect(profile.displayName).toBe('Maya Reader');
    expect(profile.username).toBe('maya');
    expect(profile.summary.ownedLibraryCount).toBe(2);
    expect(profile.summary.ownedBookCount).toBe(3);
    expect(profile.summary.readingCount).toBe(1);
    expect(profile.summary.finishedCount).toBe(2);
    expect(profile.currentlyReading[0]?.title).toBe('The Overstory');
    expect(profile.recentActivity.map(b => b.title)).toEqual(['Piranesi']);
    expect(profile.themes[0]?.name).toBe('Labyrinths & Wonder');
    expect(JSON.stringify(profile)).not.toContain(READER_USER.email);
    expect(JSON.stringify(profile)).not.toContain('partner@bookish.test');

    const constellation =
      await AgentKnowledgeService.getReadingConstellation(ctx);
    expect(constellation.available).toBe(true);
    expect(constellation.clusters[0]?.books[0]?.title).toBe('Piranesi');
    expect(JSON.stringify(constellation)).not.toContain('0.42');
    expect(JSON.stringify(constellation)).not.toContain('-0.81');
  });
});
