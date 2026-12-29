import {describe, it, expect} from 'vitest';
import {encodeDocIdPageToken} from './aip';
import {libraryListSchema} from './library';
import {bookAipListSchema} from './book';
import {enrichmentJobCreateSchema} from './enrichmentJob';

describe('Library API Zod Validation Schemas', () => {
  describe('libraryListSchema', () => {
    it('accepts empty object or undefined and applies default scopes', () => {
      expect(libraryListSchema.parse({})).toEqual({
        scopes: ['owned', 'shared'],
      });
      expect(libraryListSchema.parse(undefined)).toEqual({
        scopes: ['owned', 'shared'],
      });
    });
  });

  describe('bookAipListSchema', () => {
    it('validates libraryId (including AIP-159 "-" wildcard), filter, pageSize, and pageToken', () => {
      const valid = bookAipListSchema.parse({
        libraryId: 'lib_123',
        filter: {
          missingMetadata: 'coverImage',
        },
        pageSize: 100,
        pageToken: encodeDocIdPageToken('book_cursor_456'),
      });

      expect(valid.libraryId).toBe('lib_123');
      expect(valid.filter?.missingMetadata).toBe('coverImage');
      expect(valid.pageSize).toBe(100);

      const wildcard = bookAipListSchema.parse({
        libraryId: '-',
        filter: {status: 'unread'},
      });
      expect(wildcard.libraryId).toBe('-');
      expect(wildcard.filter?.status).toBe('unread');
    });

    it('defaults pageSize to 1000 when omitted', () => {
      const parsed = bookAipListSchema.parse({
        libraryId: 'lib_123',
      });
      expect(parsed.pageSize).toBe(1000);
    });

    it('rejects empty libraryId string', () => {
      expect(() =>
        bookAipListSchema.parse({
          libraryId: '',
        }),
      ).toThrow();
    });

    it('rejects pageSize exceeding max of 2000', () => {
      expect(() =>
        bookAipListSchema.parse({
          libraryId: 'lib_123',
          pageSize: 2500,
        }),
      ).toThrow();
    });

    it('rejects invalid missingMetadata values', () => {
      expect(() =>
        bookAipListSchema.parse({
          libraryId: 'lib_123',
          filter: {
            missingMetadata: 'invalid_type' as unknown as 'geo',
          },
        }),
      ).toThrow();
    });
  });

  describe('enrichmentJobCreateSchema', () => {
    it('validates canonical enrichmentTypes, bookIds arrays, and wait flag', () => {
      const valid = enrichmentJobCreateSchema.parse({
        libraryId: 'lib_123',
        enrichmentTypes: ['geo', 'synopsis'],
        bookIds: ['book1', 'book2'],
      });

      expect(valid.enrichmentTypes).toEqual(['geo', 'synopsis']);
      expect(valid.bookIds.length).toBe(2);
      expect(valid.wait).toBe(false);
    });

    it('rejects empty bookIds or empty enrichmentTypes arrays', () => {
      expect(() =>
        enrichmentJobCreateSchema.parse({
          libraryId: 'lib_123',
          enrichmentTypes: ['genre'],
          bookIds: [],
        }),
      ).toThrow();

      expect(() =>
        enrichmentJobCreateSchema.parse({
          libraryId: 'lib_123',
          enrichmentTypes: [],
          bookIds: ['b1'],
        }),
      ).toThrow();
    });

    it('allows up to 5000 bookIds asynchronously, and rejects > 100 bookIds when wait is true', () => {
      const mediumList = Array.from({length: 101}, (_, i) => `b_${i}`);
      expect(
        enrichmentJobCreateSchema.parse({
          libraryId: 'lib_123',
          enrichmentTypes: ['synopsis'],
          bookIds: mediumList,
        }).bookIds.length,
      ).toBe(101);

      expect(() =>
        enrichmentJobCreateSchema.parse({
          libraryId: 'lib_123',
          enrichmentTypes: ['synopsis'],
          bookIds: mediumList,
          wait: true,
        }),
      ).toThrow();
    });

    it('accepts canonical enrichmentTypes values and rejects deprecated aliases like primaryGenre or sanitize', () => {
      const parsed = enrichmentJobCreateSchema.parse({
        libraryId: 'lib_123',
        enrichmentTypes: ['genre'],
        bookIds: ['b1', 'b2'],
      });
      expect(parsed.enrichmentTypes).toEqual(['genre']);
      expect(parsed.bookIds).toEqual(['b1', 'b2']);

      expect(() =>
        enrichmentJobCreateSchema.parse({
          libraryId: 'lib_123',
          enrichmentTypes: ['primaryGenre' as unknown as 'genre'],
          bookIds: ['b1'],
        }),
      ).toThrow();
    });
  });

  describe('storedLibraryDocSchema & storedUserProfileDocSchema', () => {
    it('validates stored library documents and user profile documents', async () => {
      const {storedLibraryDocSchema, libraryRenderHeroSchema} =
        await import('./library');
      const {storedUserProfileDocSchema} = await import('./user');

      const libRes = storedLibraryDocSchema.safeParse({
        id: 'lib_1',
        name: 'Home Study',
        ownerId: 'user_1',
        ownerName: 'Ada Lovelace',
        access: {'ada@example.com': 'owner', 'charles@example.com': 'editor'},
        bookCount: 42,
        isVirtual: false,
        createdAt: '2026-10-25T00:00:00.000Z',
      });
      expect(libRes.success).toBe(true);

      const userRes = storedUserProfileDocSchema.safeParse({
        uid: 'user_1',
        email: 'ada@example.com',
        displayName: 'Ada Lovelace',
        photoURL: 'https://example.com/ada.png',
        onboardingCompletedAt: '2026-10-25T00:01:00.000Z',
        createdAt: '2026-10-25T00:00:00.000Z',
      });
      expect(userRes.success).toBe(true);

      const heroLibRes = storedLibraryDocSchema.safeParse({
        id: 'lib_2',
        name: 'Curated Studio',
        ownerId: 'user_1',
        heroConfig: {
          style: 'spectrum',
          seed: 42,
          source: 'rendered',
          renderId: 'r_lib_2',
          renditions: {
            panorama: 'https://storage.example.com/panorama.webp',
            standard: 'https://storage.example.com/standard.webp',
            compact: 'https://storage.example.com/compact.webp',
          },
          featured: [
            {
              bookId: 'book_1',
              title: 'Interaction of Color',
              author: 'Josef Albers',
              coverUrl: 'https://covers.openlibrary.org/b/id/123-L.jpg',
            },
          ],
          composition: {
            genres: ['Art & Design'],
            regions: ['Europe'],
          },
          renderedBookCount: 28,
          renderedAt: '2026-12-27T00:00:00.000Z',
        },
      });
      expect(heroLibRes.success).toBe(true);

      const renderInput = libraryRenderHeroSchema.parse({
        libraryId: 'lib_2',
        style: 'duotone_press',
        reshuffle: true,
      });
      expect(renderInput.style).toBe('duotone_press');
      expect(renderInput.reshuffle).toBe(true);
    });
  });
});
