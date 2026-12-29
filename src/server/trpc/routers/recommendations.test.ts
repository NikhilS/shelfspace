import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {SecurityContext} from '../../auth';
import {RecommendationService} from '../../services/recommendations';
import {recommendationsRouter} from './recommendations';

vi.mock('../../services/recommendations', () => ({
  RecommendationService: {
    getRecommendationsForUser: vi.fn(),
    dismissRecommendationForUser: vi.fn(),
  },
}));

describe('recommendationsRouter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const makeCaller = (hasAiPlan: boolean) =>
    recommendationsRouter.createCaller({
      user: {uid: 'u-1', email: 'reader@example.com'},
      isAppAllowed: true,
      isAdmin: false,
      hasAiPlan,
    } as SecurityContext);

  it('gates includeAi by hasAiPlan on list and delegates dismiss', async () => {
    vi.mocked(
      RecommendationService.getRecommendationsForUser,
    ).mockResolvedValueOnce({
      recommendations: [],
      tasteSummary: 'Speculative literary worlds.',
    } as never);

    const basicCaller = makeCaller(false);
    await basicCaller.list({includeAi: true});
    expect(
      RecommendationService.getRecommendationsForUser,
    ).toHaveBeenCalledWith(
      'u-1',
      'reader@example.com',
      expect.objectContaining({includeAi: false}),
    );

    vi.mocked(
      RecommendationService.dismissRecommendationForUser,
    ).mockResolvedValueOnce({
      dismissedKey: 'rec-1',
    } as never);
    expect(
      await basicCaller.dismiss({
        title: 'Dune',
        author: 'Frank Herbert',
      }),
    ).toEqual({dismissedKey: 'rec-1'});
  });
});
