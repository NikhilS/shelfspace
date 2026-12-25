// @vitest-environment node
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {
  createFakeFirestore,
  type FakeFirestore,
} from '../../testing/fakeFirestore';
import * as adminModule from '../firebaseAdmin';
import {auditAndSweepLegacySchema} from './legacySchemaAuditor';

describe('legacySchemaAuditor — cursor pagination past >3,000 documents & /jobs coverage', () => {
  let fake: FakeFirestore;

  beforeEach(() => {
    vi.restoreAllMocks();
    const created = createFakeFirestore();
    fake = created.fake;
    vi.spyOn(adminModule, 'getAdminDb').mockReturnValue(created.db);
  });

  it('paginates across >3,000 books and /libraries/{id}/jobs without truncating and batch-heals all legacy docs', async () => {
    fake.seedDoc('libraries/lib-large', {
      name: 'Massive Archive',
      ownerId: 'u1',
      access: {'owner@example.com': 'owner'},
      collaboratorEmails: ['owner@example.com'],
      bookCount: 3150,
    });

    // Seed 3,150 books directly via seedDoc (fast in-memory setup), placing legacy docs
    // near the start AND strictly past index 3,000 (3005, 3149) to prove no `.limit(3000)` truncation!
    const legacyIndices = new Set([5, 1500, 3005, 3149]);
    for (let i = 0; i < 3150; i++) {
      const id = `book_${String(i).padStart(5, '0')}`;
      if (legacyIndices.has(i)) {
        fake.seedDoc(`libraries/lib-large/books/${id}`, {
          id,
          title: `Legacy Book ${i}`,
          author: 'Archive Author',
          genre: 'History',
          description: `Legacy inline synopsis ${i}`,
        });
      } else {
        fake.seedDoc(`libraries/lib-large/books/${id}`, {
          id,
          title: `Clean Book ${i}`,
          author: 'Archive Author',
          primaryGenre: 'History',
          primaryGenreLower: 'history',
        });
      }
    }

    // Seed a legacy enrichment job carrying deprecated `leaseOwnerInstanceId`
    fake.seedDoc('libraries/lib-large/jobs/job-legacy-1', {
      id: 'job-legacy-1',
      libraryId: 'lib-large',
      enrichmentType: 'genre',
      status: 'completed',
      totalBooks: 10,
      completedBooks: 10,
      failedBooks: 0,
      skippedBooks: 0,
      overwrite: false,
      leaseOwnerInstanceId: 'old-instance-42',
      startedAt: 1_700_000_000_000,
      updatedAtMs: 1_700_000_005_000,
    });

    const dryReport = await auditAndSweepLegacySchema({
      dryRun: true,
      pageSize: 500,
    });
    expect(dryReport.allClean).toBe(false);
    expect(dryReport.collections.books.scanned).toBe(3150);
    expect(dryReport.collections.books.legacyFound).toBe(4);
    expect(dryReport.collections.books.healed).toBe(0);
    expect(dryReport.collections.jobs.scanned).toBe(1);
    expect(dryReport.collections.jobs.legacyFound).toBe(1);

    const sweepReport = await auditAndSweepLegacySchema({
      dryRun: false,
      pageSize: 500,
    });
    expect(sweepReport.allClean).toBe(true);
    expect(sweepReport.collections.books.scanned).toBe(3150);
    expect(sweepReport.collections.books.healed).toBe(4);
    expect(sweepReport.collections.jobs.healed).toBe(1);

    // Verify book #3149 (past 3,000) was healed and its rescued synopsis moved to bookDetails
    const healedLastBook = fake.inspectDoc(
      'libraries/lib-large/books/book_03149',
    );
    expect(healedLastBook?.primaryGenre).toBe('History');
    expect(healedLastBook?.genre).toBeUndefined();
    expect(healedLastBook?.description).toBeUndefined();

    const healedLastDetail = fake.inspectDoc(
      'libraries/lib-large/bookDetails/book_03149',
    );
    expect(healedLastDetail?.synopsis).toBe('Legacy inline synopsis 3149');

    // Verify legacy job doc replaced `leaseOwnerInstanceId` with canonical `leaseOwnerId`
    const healedJob = fake.inspectDoc('libraries/lib-large/jobs/job-legacy-1');
    expect(healedJob?.leaseOwnerId).toBe('old-instance-42');
    expect(healedJob?.leaseOwnerInstanceId).toBeUndefined();

    const finalDry = await auditAndSweepLegacySchema({
      dryRun: true,
      pageSize: 500,
    });
    expect(finalDry.allClean).toBe(true);
    expect(finalDry.collections.books.legacyFound).toBe(0);
    expect(finalDry.collections.jobs.legacyFound).toBe(0);
  });
});
