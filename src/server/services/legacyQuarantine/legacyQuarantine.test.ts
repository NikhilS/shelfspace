import {describe, it, expect, vi, beforeEach} from 'vitest';
import {FakeFirestore} from '../../testing/fakeFirestore';
import {
  auditAndSweepLegacySchema,
  extractRescuedLegacyBookDetails,
  normalizeLegacyBookReadCandidate,
} from './index';

let fakeDb = new FakeFirestore();

vi.mock('../firebaseAdmin', () => ({
  getAdminDb: () => fakeDb,
  formatFirestoreAdminError: (err: unknown) =>
    err instanceof Error ? err.message : String(err),
}));

describe('legacyQuarantine — Read-time normalizers & Admin schema cleanliness audit', () => {
  beforeEach(() => {
    fakeDb = new FakeFirestore();
  });

  it('rescues embedded pre-partition synopsis/authorBio and builds canonical delete patches', () => {
    const raw: Record<string, unknown> = {
      title: 'The Left Hand of Darkness',
      author: 'Ursula K. Le Guin',
      genres: ['Science Fiction', 'Classic Sci-Fi'],
      seriesName: 'Hainish Cycle #4',
      description: 'An envoy visits the winter world of Gethen.',
      publisher: 'Ace Books',
    };
    const candidate: Record<string, unknown> = {...raw, id: 'b1'};

    const rescued = extractRescuedLegacyBookDetails(raw);
    expect(rescued.synopsis).toBe(
      'An envoy visits the winter world of Gethen.',
    );

    const plan = normalizeLegacyBookReadCandidate(candidate, raw);
    expect(plan).not.toBeNull();
    expect(candidate.primaryGenre).toBe('Science Fiction');
    expect(candidate.subgenres).toEqual(['Classic Sci-Fi']);
    expect(candidate.series).toBe('Hainish Cycle #4');
    expect(candidate.publisher).toBeUndefined();
    expect(candidate.description).toBeUndefined();
  });

  it('detects legacy fields on dryRun and heals them to allClean when dryRun is false', async () => {
    await fakeDb.collection('users').doc('u1').set({
      uid: 'u1',
      email: 'reader@example.com',
      displayName: 'Reader',
      photoURL: '',
      role: 'user',
    });

    await fakeDb
      .collection('users')
      .doc('u1')
      .collection('readingStates')
      .doc('book:lib1:b1')
      .set({
        userId: 'u1',
        keyType: 'book',
        libraryId: 'lib1',
        bookId: 'b1',
        status: 'completed',
        bookSnapshot: {
          title: 'Dune',
          author: 'Frank Herbert',
          synopsis: 'Oversized legacy prose field',
        },
      });

    await fakeDb
      .collection('libraries')
      .doc('lib1')
      .set({
        name: 'Main Shelf',
        ownerId: 'u1',
        sharedWith: ['friend@example.com'],
      });

    await fakeDb
      .collection('libraries')
      .doc('lib1')
      .collection('books')
      .doc('b1')
      .set({
        title: 'Dune',
        author: 'Frank Herbert',
        genre: 'Science Fiction',
        description: 'Arrakis desert epic.',
      });

    await fakeDb
      .collection('libraries')
      .doc('lib1')
      .collection('bookDetails')
      .doc('b1')
      .set({
        summary: 'Fallback detail summary.',
      });

    const dryReport = await auditAndSweepLegacySchema({dryRun: true});
    expect(dryReport.allClean).toBe(false);
    expect(dryReport.collections.users.legacyFound).toBe(1);
    expect(dryReport.collections.readingStates.legacyFound).toBe(1);
    expect(dryReport.collections.libraries.legacyFound).toBe(1);
    expect(dryReport.collections.books.legacyFound).toBe(1);
    expect(dryReport.collections.bookDetails.legacyFound).toBe(1);

    const sweepReport = await auditAndSweepLegacySchema({dryRun: false});
    expect(sweepReport.allClean).toBe(true);
    expect(sweepReport.collections.users.healed).toBe(1);
    expect(sweepReport.collections.readingStates.healed).toBe(1);
    expect(sweepReport.collections.libraries.healed).toBe(1);
    expect(sweepReport.collections.books.healed).toBe(1);
    expect(sweepReport.collections.bookDetails.healed).toBe(1);

    const verifyCleanReport = await auditAndSweepLegacySchema({dryRun: true});
    expect(verifyCleanReport.allClean).toBe(true);
    expect(verifyCleanReport.collections.books.legacyFound).toBe(0);
    expect(verifyCleanReport.collections.libraries.legacyFound).toBe(0);
    expect(verifyCleanReport.collections.readingStates.legacyFound).toBe(0);
  });
});
