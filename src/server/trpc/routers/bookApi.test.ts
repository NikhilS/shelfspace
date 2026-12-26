import {describe, it, expect, vi, beforeEach} from 'vitest';
import {bookApiRouter} from './bookApi';
import {
  createBook,
  updateBook,
  deleteBook,
  batchUpsert,
  getBook,
  listBooks,
  addReview,
  updateBookStatus,
  getBookDetailsChunk,
} from '../../services/book';
import {assertLibraryAccess} from '../../auth/permissions';
import type {SecurityContext} from '../../auth/types';
import {TRPCError} from '@trpc/server';

vi.mock('../../services/book', () => ({
  createBook: vi.fn(),
  updateBook: vi.fn(),
  updateBookStatus: vi.fn(),
  deleteBook: vi.fn(),
  batchUpsert: vi.fn(),
  getBook: vi.fn(),
  listBooks: vi.fn(),
  getBookDetailsChunk: vi.fn(),
  listReviews: vi.fn(),
  addReview: vi.fn(),
}));

vi.mock('../../auth/permissions', () => ({
  assertLibraryAccess: vi.fn(),
}));

describe('bookApiRouter - Phase 2 Unified Write Procedures', () => {
  const mockUserCtx: SecurityContext = {
    req: {} as SecurityContext['req'],
    res: {} as SecurityContext['res'],
    user: {
      uid: 'user-456',
      email: 'editor@example.com',
    },
    isAppAllowed: true,
    isAdmin: false,
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('create mutation', () => {
    it('authorizes editor and calls BookService.createBook', async () => {
      vi.mocked(assertLibraryAccess).mockResolvedValueOnce({
        role: 'editor',
        userId: 'user-456',
      });
      vi.mocked(createBook).mockResolvedValueOnce({
        success: true,
        id: 'book-new-1',
        libraryBookCountDelta: 1,
      });

      const caller = bookApiRouter.createCaller(mockUserCtx);
      const res = await caller.create({
        libraryId: 'lib-1',
        title: 'Neuromancer',
        author: 'William Gibson',
      });

      expect(assertLibraryAccess).toHaveBeenCalledWith(
        mockUserCtx.user,
        'lib-1',
        'editor',
        {allowAdminOverride: false},
      );
      expect(createBook).toHaveBeenCalledWith('user-456', {
        libraryId: 'lib-1',
        title: 'Neuromancer',
        author: 'William Gibson',
        format: 'physical',
      });
      expect(res).toEqual({
        success: true,
        id: 'book-new-1',
        libraryBookCountDelta: 1,
      });
    });

    it('denies user if PermissionService throws FORBIDDEN', async () => {
      vi.mocked(assertLibraryAccess).mockRejectedValueOnce(
        new TRPCError({
          code: 'FORBIDDEN',
          message: 'Insufficient library permissions',
        }),
      );

      const caller = bookApiRouter.createCaller(mockUserCtx);
      await expect(
        caller.create({
          libraryId: 'lib-1',
          title: 'Forbidden Book',
        }),
      ).rejects.toThrowError(
        expect.objectContaining({
          code: 'FORBIDDEN',
        }),
      );
    });
  });

  describe('update mutation', () => {
    it('authorizes editor and calls BookService.updateBook', async () => {
      vi.mocked(assertLibraryAccess).mockResolvedValueOnce({
        role: 'owner',
        userId: 'user-456',
      });
      vi.mocked(updateBook).mockResolvedValueOnce({
        success: true,
        updatedAt: '2026-11-15T00:00:00.000Z',
      });

      const caller = bookApiRouter.createCaller(mockUserCtx);
      const res = await caller.update({
        libraryId: 'lib-1',
        bookId: 'book-1',
        updates: {title: 'Neuromancer (2nd Edition)'},
      });

      expect(updateBook).toHaveBeenCalledWith('user-456', {
        libraryId: 'lib-1',
        bookId: 'book-1',
        updates: {title: 'Neuromancer (2nd Edition)'},
      });
      expect(res).toEqual({
        success: true,
        updatedAt: '2026-11-15T00:00:00.000Z',
      });
    });
  });

  describe('delete mutation', () => {
    it('authorizes editor and calls BookService.deleteBook', async () => {
      vi.mocked(assertLibraryAccess).mockResolvedValueOnce({
        role: 'editor',
        userId: 'user-456',
      });
      vi.mocked(deleteBook).mockResolvedValueOnce({
        success: true,
        libraryBookCountDelta: -1,
      });

      const caller = bookApiRouter.createCaller(mockUserCtx);
      const res = await caller.delete({
        libraryId: 'lib-1',
        bookId: 'book-1',
      });

      expect(deleteBook).toHaveBeenCalledWith('user-456', {
        libraryId: 'lib-1',
        bookId: 'book-1',
      });
      expect(res).toEqual({success: true, libraryBookCountDelta: -1});
    });
  });

  describe('batchUpsert mutation', () => {
    it('authorizes editor and passes batch operations to BookService.batchUpsert', async () => {
      vi.mocked(assertLibraryAccess).mockResolvedValueOnce({
        role: 'editor',
        userId: 'user-456',
      });
      vi.mocked(batchUpsert).mockResolvedValueOnce({
        success: true,
        count: 2,
        added: 2,
        updated: 0,
        deleted: 0,
      });

      const caller = bookApiRouter.createCaller(mockUserCtx);
      const res = await caller.batchUpsert({
        libraryId: 'lib-1',
        operations: [
          {type: 'create', bookId: 'b-1', data: {title: 'Book 1'}},
          {type: 'create', bookId: 'b-2', data: {title: 'Book 2'}},
        ],
      });

      expect(batchUpsert).toHaveBeenCalledWith(
        'user-456',
        {
          libraryId: 'lib-1',
          operations: [
            {type: 'create', bookId: 'b-1', data: {title: 'Book 1'}},
            {type: 'create', bookId: 'b-2', data: {title: 'Book 2'}},
          ],
        },
        undefined,
      );
      expect(res.count).toBe(2);
    });
  });

  describe('get query', () => {
    it('authorizes viewer and calls BookService.getBook', async () => {
      vi.mocked(assertLibraryAccess).mockResolvedValueOnce({
        role: 'viewer',
        userId: 'user-456',
      });
      vi.mocked(getBook).mockResolvedValueOnce({
        id: 'b-1',
        title: 'Snow Crash',
        author: 'Neal Stephenson',
      } as unknown as Awaited<ReturnType<typeof getBook>>);

      const caller = bookApiRouter.createCaller(mockUserCtx);
      const res = await caller.get({
        libraryId: 'lib-1',
        bookId: 'b-1',
      });

      expect(assertLibraryAccess).toHaveBeenCalledWith(
        mockUserCtx.user,
        'lib-1',
        'viewer',
        {allowAdminOverride: false},
      );
      expect(res.title).toBe('Snow Crash');
    });
  });

  describe('list query', () => {
    it('authorizes viewer and calls BookService.listBooks', async () => {
      vi.mocked(assertLibraryAccess).mockResolvedValueOnce({
        role: 'viewer',
        userId: 'user-456',
      });
      vi.mocked(listBooks).mockResolvedValueOnce({
        books: [
          {
            id: 'b-1',
            title: 'Neuromancer',
            author: 'William Gibson',
            addedAt: '2024-01-01',
          },
          {
            id: 'b-2',
            title: 'Count Zero',
            author: 'William Gibson',
            addedAt: '2024-01-02',
          },
        ],
      });

      const caller = bookApiRouter.createCaller(mockUserCtx);
      const res = await caller.list({
        libraryId: 'lib-1',
      });

      expect(assertLibraryAccess).toHaveBeenCalledWith(
        mockUserCtx.user,
        'lib-1',
        'viewer',
        {allowAdminOverride: false},
      );
      expect(listBooks).toHaveBeenCalledWith('user-456', 'lib-1', {
        libraryId: 'lib-1',
        limit: 1000,
      });
      expect(res.books).toHaveLength(2);
    });
  });

  describe('addReview mutation', () => {
    it('enforces editor role and forwards review payload to BookService.addReview', async () => {
      vi.mocked(assertLibraryAccess).mockResolvedValueOnce({
        role: 'editor',
        userId: 'user-456',
      });
      vi.mocked(addReview).mockResolvedValueOnce({
        success: true,
        id: 'rev-1',
        rating: 4,
        reviewText: 'Great cyberpunk classic!',
        reviewedAt: '2026-11-15T00:00:00.000Z',
        userName: 'Reader',
      });

      const caller = bookApiRouter.createCaller(mockUserCtx);
      const res = await caller.addReview({
        libraryId: 'lib-1',
        bookId: 'b-1',
        rating: 4,
        text: 'Great cyberpunk classic!',
      });

      expect(assertLibraryAccess).toHaveBeenCalledWith(
        mockUserCtx.user,
        'lib-1',
        'viewer',
        {allowAdminOverride: false},
      );
      expect(addReview).toHaveBeenCalledWith(
        'user-456',
        'editor@example.com',
        undefined,
        'lib-1',
        'b-1',
        {
          rating: 4,
          text: 'Great cyberpunk classic!',
        },
        {skipAccessCheck: true},
      );
      expect(res).toEqual({
        success: true,
        id: 'rev-1',
        rating: 4,
        reviewText: 'Great cyberpunk classic!',
        reviewedAt: '2026-11-15T00:00:00.000Z',
        userName: 'Reader',
      });
    });

    it('rejects unauthorized caller when attempting to add a review', async () => {
      vi.mocked(assertLibraryAccess).mockRejectedValueOnce(
        new TRPCError({
          code: 'FORBIDDEN',
          message: 'Forbidden: No access to library',
        }),
      );

      const caller = bookApiRouter.createCaller(mockUserCtx);
      await expect(
        caller.addReview({
          libraryId: 'lib-1',
          bookId: 'b-1',
          rating: 5,
          text: 'Unauthorized review attempt',
        }),
      ).rejects.toThrowError(
        expect.objectContaining({
          code: 'FORBIDDEN',
        }),
      );
    });
  });

  describe('updateStatus mutation', () => {
    it('authorizes viewer and updates caller reading status via BookService.updateBookStatus', async () => {
      vi.mocked(assertLibraryAccess).mockResolvedValueOnce({
        role: 'viewer',
        userId: 'user-456',
      });
      vi.mocked(updateBookStatus).mockResolvedValueOnce({
        success: true,
        id: 'b-1',
        status: 'want_to_read',
        stateKey: 'book:lib-1:b-1',
      });

      const caller = bookApiRouter.createCaller(mockUserCtx);
      const res = await caller.updateStatus({
        libraryId: 'lib-1',
        bookId: 'b-1',
        status: 'want_to_read',
      });

      expect(assertLibraryAccess).toHaveBeenCalledWith(
        mockUserCtx.user,
        'lib-1',
        'viewer',
        {allowAdminOverride: false},
      );
      expect(updateBookStatus).toHaveBeenCalledWith(
        'user-456',
        'lib-1',
        'b-1',
        'want_to_read',
        {skipAccessCheck: true},
      );
      expect(res).toEqual({
        success: true,
        id: 'b-1',
        status: 'want_to_read',
        stateKey: 'book:lib-1:b-1',
      });
    });
  });

  describe('getBookDetailsChunk mutation', () => {
    it('passes userId, userEmail, libraryId, and bookIds to BookService.getBookDetailsChunk', async () => {
      vi.mocked(assertLibraryAccess).mockResolvedValueOnce({
        role: 'viewer',
        userId: 'user-456',
      });
      vi.mocked(getBookDetailsChunk).mockResolvedValueOnce({
        details: {},
      });

      const caller = bookApiRouter.createCaller(mockUserCtx);
      await caller.getBookDetailsChunk({
        libraryId: 'lib-1',
        bookIds: ['b-1', 'b-2'],
      });

      expect(getBookDetailsChunk).toHaveBeenCalledWith(
        'user-456',
        'editor@example.com',
        'lib-1',
        ['b-1', 'b-2'],
        {skipAccessCheck: true},
      );
    });
  });
});
