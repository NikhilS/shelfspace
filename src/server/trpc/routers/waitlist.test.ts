import {beforeEach, describe, expect, it, vi} from 'vitest';
import {
  getWaitlistStatus,
  joinWaitlist,
  listWaitlistEntries,
  reviewWaitlistEntry,
  type SecurityContext,
} from '../../auth';
import {waitlistRouter} from './waitlist';

vi.mock('../../auth', async importOriginal => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    getWaitlistStatus: vi.fn(),
    joinWaitlist: vi.fn(),
    listWaitlistEntries: vi.fn(),
    reviewWaitlistEntry: vi.fn(),
  };
});

describe('waitlistRouter', () => {
  const createCaller = (ctx: Partial<SecurityContext>) =>
    waitlistRouter.createCaller(ctx as SecurityContext);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('allows authenticated non-allowlisted users to check status and create waitlist requests', async () => {
    const caller = createCaller({
      user: {uid: 'w1', email: 'waiter@example.com', displayName: 'Waiter'},
      isAppAllowed: false,
      isAdmin: false,
    });
    vi.mocked(getWaitlistStatus).mockResolvedValueOnce({status: 'pending'});
    expect(await caller.getMyStatus()).toEqual({status: 'pending'});

    vi.mocked(joinWaitlist).mockResolvedValueOnce({
      email: 'waiter@example.com',
      displayName: 'Waiter',
      status: 'pending',
      requestedAt: '2026-12-29T00:00:00.000Z',
    });
    const created = await caller.create({});
    expect(created.email).toBe('waiter@example.com');

    await expect(caller.list()).rejects.toMatchObject({code: 'FORBIDDEN'});
  });

  it('supports AIP-158 pageSize/pageToken pagination on admin waitlist.list and delegates review', async () => {
    const admin = createCaller({
      user: {uid: 'a1', email: 'admin@example.com'},
      isAppAllowed: true,
      isAdmin: true,
    });

    vi.mocked(listWaitlistEntries).mockResolvedValue([
      {
        email: 'a@example.com',
        status: 'pending',
        requestedAt: '2026-12-29T02:00:00.000Z',
      },
      {
        email: 'b@example.com',
        status: 'pending',
        requestedAt: '2026-12-29T01:00:00.000Z',
      },
    ]);

    const page1 = await admin.list({status: 'pending', pageSize: 1});
    expect(page1.entries).toHaveLength(1);
    expect(page1.entries[0]?.email).toBe('a@example.com');
    expect(page1.nextPageToken).toBeDefined();

    const page2 = await admin.list({
      status: 'pending',
      pageSize: 1,
      pageToken: page1.nextPageToken,
    });
    expect(page2.entries).toHaveLength(1);
    expect(page2.entries[0]?.email).toBe('b@example.com');
    expect(page2.nextPageToken).toBeUndefined();

    vi.mocked(reviewWaitlistEntry).mockResolvedValueOnce({
      success: true,
      status: 'approved',
    });
    expect(
      await admin.review({
        email: 'a@example.com',
        action: 'approve',
        hasAiPlan: true,
      }),
    ).toEqual({success: true, status: 'approved'});
  });
});
