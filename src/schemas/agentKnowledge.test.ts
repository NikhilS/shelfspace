// @vitest-environment node
import {describe, expect, it} from 'vitest';
import {
  publicBookResourceSchema,
  publicListBooksQuerySchema,
  publicListReadingStatesQuerySchema,
  publicReaderProfileSchema,
  publicReadingConstellationSchema,
  publicReadingStateResourceSchema,
  publicSearchPersonalBooksQuerySchema,
} from './agentKnowledge';

describe('agentKnowledge schemas', () => {
  it('applies AIP defaults and coerces query parameters strictly', () => {
    const booksQuery = publicListBooksQuerySchema.parse({});
    expect(booksQuery).toEqual({
      view: 'BASIC',
      orderBy: 'addedAt desc',
      pageSize: 50,
    });

    const readingQuery = publicListReadingStatesQuerySchema.parse({
      status: 'finished',
      minRating: '4',
      hasReview: 'true',
      ownership: 'owned',
      pageSize: '25',
    });
    expect(readingQuery).toEqual({
      status: 'finished',
      minRating: 4,
      hasReview: true,
      ownership: 'owned',
      view: 'BASIC',
      orderBy: 'recent',
      pageSize: 25,
    });

    const searchQuery = publicSearchPersonalBooksQuerySchema.parse({
      query: 'Piranesi',
    });
    expect(searchQuery).toEqual({
      query: 'Piranesi',
      scope: 'all',
      pageSize: 20,
    });
  });

  it('rejects unrecognized shadow keys and invalid AIP-122 resource names', () => {
    expect(() =>
      publicBookResourceSchema.parse({
        name: 'invalid/path',
        id: 'b1',
        libraryId: 'lib1',
        libraryDisplayName: 'Home',
        title: 'Piranesi',
        author: 'Susanna Clarke',
        ownershipStatus: 'owned',
      }),
    ).toThrow();

    expect(() =>
      publicBookResourceSchema.parse({
        name: 'libraries/lib1/books/b1',
        id: 'b1',
        libraryId: 'lib1',
        libraryDisplayName: 'Home',
        title: 'Piranesi',
        author: 'Susanna Clarke',
        ownershipStatus: 'owned',
        collaboratorEmails: ['secret@example.com'],
      }),
    ).toThrow();

    expect(() =>
      publicReadingStateResourceSchema.parse({
        name: 'users/me/readingStates/book:lib1:b1',
        stateKey: 'book:lib1:b1',
        status: 'finished',
        owned: true,
        book: {
          title: 'Piranesi',
          author: 'Susanna Clarke',
        },
        updatedAt: '2026-01-01T00:00:00.000Z',
        userEmail: 'leaked@example.com',
      }),
    ).toThrow();
  });

  it('validates compact ReaderProfile and ReadingConstellation outputs', () => {
    const profile = publicReaderProfileSchema.parse({
      name: 'users/me/readingProfile',
      displayName: 'Nikhil',
      username: 'nikhil',
      summary: {
        ownedLibraryCount: 2,
        ownedBookCount: 42,
        readingCount: 1,
        finishedCount: 18,
        wantToReadCount: 7,
        abandonedCount: 1,
        reviewedCount: 5,
      },
      currentlyReading: [],
      recentActivity: [],
      allTimeFavorites: [],
      tasteSignals: {
        topGenres: ['Sci-Fi'],
        recentGenres: ['Sci-Fi'],
        topSubgenres: ['Space Opera'],
        topAuthors: ['Ursula K. Le Guin'],
        recentAuthors: ['Ursula K. Le Guin'],
        activeSeries: [],
        dislikedGenres: [],
        dislikedAuthors: [],
      },
      themes: [],
      updatedAt: '2026-05-01T00:00:00.000Z',
    });
    expect(profile.name).toBe('users/me/readingProfile');

    const constellation = publicReadingConstellationSchema.parse({
      name: 'users/me/constellation',
      available: false,
      bookCount: 0,
      clusters: [],
    });
    expect(constellation.available).toBe(false);
  });
});
