import {describe, it, expect, vi, beforeEach} from 'vitest';
import {
  assertLibraryAccess,
  assertLibraryReadAccess,
  assertLibraryWriteAccess,
  hasSufficientRole,
} from './permissions';
import {verifyLibraryAccess} from '../services/library';

vi.mock('../services/library', () => ({
  verifyLibraryAccess: vi.fn(),
}));

describe('permissions server RBAC unit suite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('throws UNAUTHORIZED when user or user.uid is missing', async () => {
    await expect(assertLibraryAccess(null, 'lib-1')).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });

    await expect(
      assertLibraryAccess({uid: '', email: ''}, 'lib-1'),
    ).rejects.toMatchObject({code: 'UNAUTHORIZED'});
  });

  it('delegates assertLibraryAccess, assertLibraryWriteAccess, and assertLibraryReadAccess with required roles', async () => {
    vi.mocked(verifyLibraryAccess).mockResolvedValue(true);

    const user = {uid: 'u-1', email: 'editor@example.com'};

    await assertLibraryReadAccess('lib-1', user);
    expect(verifyLibraryAccess).toHaveBeenLastCalledWith(
      'u-1',
      'editor@example.com',
      'lib-1',
      'viewer',
    );

    await assertLibraryWriteAccess('lib-1', user);
    expect(verifyLibraryAccess).toHaveBeenLastCalledWith(
      'u-1',
      'editor@example.com',
      'lib-1',
      'editor',
    );
  });

  it('evaluates role hierarchy accurately via hasSufficientRole', () => {
    expect(hasSufficientRole('owner', 'owner')).toBe(true);
    expect(hasSufficientRole('owner', 'editor')).toBe(true);
    expect(hasSufficientRole('owner', 'viewer')).toBe(true);

    expect(hasSufficientRole('editor', 'owner')).toBe(false);
    expect(hasSufficientRole('editor', 'editor')).toBe(true);
    expect(hasSufficientRole('editor', 'viewer')).toBe(true);

    expect(hasSufficientRole('viewer', 'owner')).toBe(false);
    expect(hasSufficientRole('viewer', 'editor')).toBe(false);
    expect(hasSufficientRole('viewer', 'viewer')).toBe(true);
  });
});
