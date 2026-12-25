import {describe, it, expect} from 'vitest';
import {createFakeFirestore, createFakeTimestamp} from './fakeFirestore';

describe('FakeFirestore spec fidelity', () => {
  it('supports create() on doc, batch, and transaction and rejects ALREADY_EXISTS atomically', async () => {
    const {fake} = createFakeFirestore();
    const docRef = fake.collection('libraries').doc('lib-1');

    await docRef.create({name: 'Shelf A'});
    await expect(docRef.create({name: 'Shelf B'})).rejects.toThrow(
      /6 ALREADY_EXISTS/,
    );
    expect(fake.inspectDoc('libraries/lib-1')).toEqual({name: 'Shelf A'});

    // Atomic batch rollback when op #2 fails with ALREADY_EXISTS
    const batch = fake.batch();
    batch.set(fake.collection('libraries').doc('lib-2'), {name: 'New'});
    batch.create(docRef, {name: 'Duplicate'});
    await expect(batch.commit()).rejects.toThrow(/6 ALREADY_EXISTS/);
    expect(fake.inspectDoc('libraries/lib-2')).toBeUndefined();

    // Transaction create() works for new docs and fails for existing
    await fake.runTransaction(async tx => {
      tx.create(fake.collection('libraries').doc('lib-3'), {name: 'Tx Shelf'});
    });
    expect(fake.inspectDoc('libraries/lib-3')).toEqual({name: 'Tx Shelf'});
  });

  it('rolls back entire batch atomically when any update targets a missing doc', async () => {
    const {fake} = createFakeFirestore();
    fake.seedDoc('libraries/lib-1/books/b1', {title: 'Existing'});

    const batch = fake.batch();
    batch.update(fake.doc('libraries/lib-1/books/b1'), {title: 'Mutated'});
    batch.set(fake.doc('libraries/lib-1/books/b2'), {title: 'New'});
    batch.update(fake.doc('libraries/lib-1/books/missing'), {title: 'Boom'});

    await expect(batch.commit()).rejects.toThrow(/5 NOT_FOUND/);
    expect(fake.inspectDoc('libraries/lib-1/books/b1')).toEqual({
      title: 'Existing',
    });
    expect(fake.inspectDoc('libraries/lib-1/books/b2')).toBeUndefined();
  });

  it('enforces the 500-operation Firestore batch limit', async () => {
    const {fake} = createFakeFirestore();
    const batch = fake.batch();
    for (let i = 0; i < 501; i++) {
      batch.set(fake.doc(`items/doc-${i}`), {idx: i});
    }
    await expect(batch.commit()).rejects.toThrow(/maximum 500 writes/i);
    expect(fake.inspectDoc('items/doc-0')).toBeUndefined();
  });

  it('enforces transaction read-before-write ordering', async () => {
    const {fake} = createFakeFirestore();
    fake.seedDoc('counters/c1', {count: 1});

    await expect(
      fake.runTransaction(async tx => {
        tx.update(fake.doc('counters/c1'), {count: 2});
        await tx.get(fake.doc('counters/c1'));
      }),
    ).rejects.toThrow(/all reads to be executed before all writes/i);
  });

  it('detects concurrent transaction write conflicts and retries atomically', async () => {
    const {fake} = createFakeFirestore();
    fake.seedDoc('counters/c1', {count: 0});

    let attempts = 0;
    const increment = async (): Promise<void> => {
      await fake.runTransaction(async tx => {
        attempts += 1;
        const snap = await tx.get(fake.doc('counters/c1'));
        // Yield a microtask so both concurrent transactions read the same initial version
        await Promise.resolve();
        const data = 'data' in snap ? snap.data() : undefined;
        const current = typeof data?.count === 'number' ? data.count : 0;
        tx.update(fake.doc('counters/c1'), {count: current + 1});
      });
    };

    await Promise.all([increment(), increment()]);
    expect(fake.inspectDoc('counters/c1')).toEqual({count: 2});
    expect(attempts).toBeGreaterThanOrEqual(3);
  });

  it('supports collectionGroup queries and parent references', async () => {
    const {fake} = createFakeFirestore();
    fake.seedDoc('users/u1/readingStates/book:lib1:b1', {
      libraryId: 'lib1',
      bookId: 'b1',
      status: 'reading',
    });
    fake.seedDoc('users/u2/readingStates/book:lib1:b1', {
      libraryId: 'lib1',
      bookId: 'b1',
      status: 'finished',
    });
    fake.seedDoc('users/u2/readingStates/book:lib2:b9', {
      libraryId: 'lib2',
      bookId: 'b9',
      status: 'reading',
    });

    const snap = await fake
      .collectionGroup('readingStates')
      .where('libraryId', '==', 'lib1')
      .where('bookId', '==', 'b1')
      .get();

    expect(snap.size).toBe(2);
    const parentUserIds = snap.docs.map(d => d.ref.parent.parent?.id).sort();
    expect(parentUserIds).toEqual(['u1', 'u2']);
  });

  it('enforces type-disjoint Timestamp vs ISO-string range comparisons', async () => {
    const {fake} = createFakeFirestore();
    const cutoffMs = Date.parse('2026-06-01T00:00:00.000Z');
    const afterMs = Date.parse('2026-06-02T00:00:00.000Z');

    fake.seedDoc('libraries/lib-1/books/ts-book', {
      title: 'Timestamp Book',
      updatedAt: createFakeTimestamp(afterMs),
    });
    fake.seedDoc('libraries/lib-1/books/str-book', {
      title: 'String Book',
      updatedAt: '2026-06-02T00:00:00.000Z',
    });

    const snap = await fake
      .collection('libraries/lib-1/books')
      .where('updatedAt', '>', createFakeTimestamp(cutoffMs))
      .get();

    expect(snap.docs.map(d => d.id)).toEqual(['ts-book']);
  });

  it('treats dot-keys literally on set({merge: true}) and as nested paths on update()', async () => {
    const {fake} = createFakeFirestore();
    fake.seedDoc('libraries/lib-1/books/b1', {
      enrichmentStatus: {genre: 'completed'},
    });

    await fake.doc('libraries/lib-1/books/b1').update({
      'enrichmentStatus.geo': 'completed',
    });
    expect(fake.inspectDoc('libraries/lib-1/books/b1')).toEqual({
      enrichmentStatus: {genre: 'completed', geo: 'completed'},
    });

    await fake.doc('libraries/lib-1/books/b2').set({'a.b': 1}, {merge: true});
    expect(fake.inspectDoc('libraries/lib-1/books/b2')).toEqual({'a.b': 1});
  });
});
