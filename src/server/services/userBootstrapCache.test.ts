// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {UserBootstrapCache} from './userBootstrapCache';
import type {LibraryApiRecord} from './library';
import type {UserReadingState} from '../../types';

describe('UserBootstrapCache — cross-request coalescing, full-to-overlay sharing & generation-fenced invalidation', () => {
  let cache: UserBootstrapCache;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-29T12:00:00.000Z'));
    cache = new UserBootstrapCache();
    cache.setEnabledForTests(true);
  });

  afterEach(() => {
    cache.clear();
    vi.useRealTimers();
  });

  it('coalesces concurrent getUserLibraries calls into 1 loader execution and serves micro-TTL hits until invalidated', async () => {
    const sampleLib: LibraryApiRecord = {
      id: 'lib-1',
      name: 'Sterling Place',
      ownerId: 'u1',
      callerRole: 'owner',
      bookCount: 894,
    };

    const loader = vi.fn(
      () =>
        new Promise<{libraries: LibraryApiRecord[]}>(resolve => {
          setTimeout(() => resolve({libraries: [sampleLib]}), 20);
        }),
    );

    const burstPromise = Promise.all(
      Array.from({length: 5}, () =>
        cache.getOrLoadUserLibraries('u1::reader@example.com::0', loader),
      ),
    );
    await vi.advanceTimersByTimeAsync(25);
    const burstResults = await burstPromise;

    expect(loader).toHaveBeenCalledTimes(1);
    for (const res of burstResults) {
      expect(res.libraries).toHaveLength(1);
      expect(res.libraries[0]?.name).toBe('Sterling Place');
    }

    // Subsequent request within 2.5s micro-TTL hits memory cache
    vi.advanceTimersByTime(1_000);
    const warmHit = await cache.getOrLoadUserLibraries(
      'u1::reader@example.com::0',
      loader,
    );
    expect(warmHit.libraries[0]?.bookCount).toBe(894);
    expect(loader).toHaveBeenCalledTimes(1);

    // Library or book count mutation immediately invalidates cached libraries
    cache.invalidateForMutation('books.batchCreate', 'u1');
    const postMutationPromise = cache.getOrLoadUserLibraries(
      'u1::reader@example.com::0',
      loader,
    );
    await vi.advanceTimersByTimeAsync(25);
    await postMutationPromise;
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('reuses in-flight and warm full readingStates maps to satisfy overlay requests with zero extra Firestore scans', async () => {
    const sampleStates = new Map<string, Partial<UserReadingState>>([
      [
        'book:lib-1:b-1',
        {bookId: 'b-1', libraryId: 'lib-1', status: 'reading'},
      ],
    ]);

    const fullLoader = vi.fn(
      () =>
        new Promise<Map<string, Partial<UserReadingState>>>(resolve => {
          setTimeout(() => resolve(sampleStates), 30);
        }),
    );
    const overlayLoader = vi.fn(async () => new Map());

    // Start full scan (getShelf) and overlay scan (getUnreadLibraryBooks / book.list) concurrently
    const pFull = cache.getOrLoadReadingStatesMap('u1', fullLoader);
    const pOverlayInFlight = cache.getOrLoadReadingStatesOverlayMap(
      'u1',
      overlayLoader,
    );

    await vi.advanceTimersByTimeAsync(35);
    const [fullRes, overlayRes1] = await Promise.all([pFull, pOverlayInFlight]);

    expect(fullLoader).toHaveBeenCalledTimes(1);
    expect(overlayLoader).not.toHaveBeenCalled();
    expect(fullRes.get('book:lib-1:b-1')?.status).toBe('reading');
    expect(overlayRes1.get('book:lib-1:b-1')?.status).toBe('reading');

    // Warm overlay call within 2.5s also reuses cached full map
    const overlayRes2 = await cache.getOrLoadReadingStatesOverlayMap(
      'u1',
      overlayLoader,
    );
    expect(overlayLoader).not.toHaveBeenCalled();
    expect(overlayRes2.get('book:lib-1:b-1')?.status).toBe('reading');
  });

  it('fences stale in-flight readingState reads when a status mutation fires mid-flight', async () => {
    let resolveStaleRead!: (
      val: Map<string, Partial<UserReadingState>>,
    ) => void;
    const staleLoader = vi.fn(
      () =>
        new Promise<Map<string, Partial<UserReadingState>>>(resolve => {
          resolveStaleRead = resolve;
        }),
    );

    const inFlightRead = cache.getOrLoadReadingStatesMap('u1', staleLoader);

    // User updates reading status BEFORE the older read finishes
    cache.invalidateForMutation('readingStates.upsert', 'u1');

    resolveStaleRead(
      new Map([['book:lib-1:b-1', {bookId: 'b-1', status: 'want_to_read'}]]),
    );
    await inFlightRead;

    // Next read MUST NOT see the stale pre-mutation map cached
    const freshLoader = vi.fn(
      async () =>
        new Map<string, Partial<UserReadingState>>([
          ['book:lib-1:b-1', {bookId: 'b-1', status: 'finished'}],
        ]),
    );
    const freshRes = await cache.getOrLoadReadingStatesMap('u1', freshLoader);
    expect(freshLoader).toHaveBeenCalledTimes(1);
    expect(freshRes.get('book:lib-1:b-1')?.status).toBe('finished');
  });
});
