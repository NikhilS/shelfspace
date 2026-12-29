import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {act, fireEvent, render, screen} from '@testing-library/react';
import {UsernameClaimFlow} from './UsernameClaimFlow';
import {useAppStore} from '../../stores/appStore';

interface MockAvailabilityQueryResult {
  data:
    | {
        available: boolean;
        username?: string;
        usernameKey?: string;
        message?: string;
      }
    | undefined;
  isFetching: boolean;
  isError: boolean;
}

const mockCheckUseQuery =
  vi.fn<
    (
      input: {username: string},
      options?: unknown,
    ) => MockAvailabilityQueryResult
  >();
const mockClaimMutateAsync = vi.fn();
const mockSetGetMeData = vi.fn();
const mockInvalidateGetMe = vi.fn();

vi.mock('../../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({
      users: {
        getMe: {
          setData: mockSetGetMeData,
          invalidate: mockInvalidateGetMe,
        },
      },
    }),
    users: {
      checkUsernameAvailability: {
        useQuery: (
          input: {username: string},
          options?: unknown,
        ): MockAvailabilityQueryResult => mockCheckUseQuery(input, options),
      },
      claimUsername: {
        useMutation: () => ({
          mutateAsync: mockClaimMutateAsync,
          isPending: false,
        }),
      },
    },
  },
}));

describe('UsernameClaimFlow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    useAppStore.getState().setClaimedUsername(null);
    mockCheckUseQuery.mockReturnValue({
      data: undefined,
      isFetching: false,
      isError: false,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('defers format validation until interaction and shows accent-folded reservation preview', () => {
    render(<UsernameClaimFlow onClaimed={vi.fn()} />);

    const input = screen.getByTestId('username-claim-input');
    expect(input).toHaveAttribute('aria-invalid', 'false');

    // Typing a too-short input does not immediately flag invalid before blur
    fireEvent.change(input, {target: {value: 'ab'}});
    expect(input).toHaveAttribute('aria-invalid', 'false');

    // Blurring flags the deferred validation error
    fireEvent.blur(input);
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText(/at least 3 characters long/i)).toBeInTheDocument();

    // Entering an accented Unicode handle clears the error and shows accent-folded key hint
    fireEvent.change(input, {target: {value: 'José'}});
    expect(input).toHaveAttribute('aria-invalid', 'false');
    expect(screen.getByText('@jose')).toBeInTheDocument();
  });

  it('completes two-step permanent confirmation and updates app state on claim', async () => {
    mockCheckUseQuery.mockImplementation((input: {username: string}) => ({
      data:
        input.username === 'josé'
          ? {available: true, username: 'josé', usernameKey: 'jose'}
          : undefined,
      isFetching: false,
      isError: false,
    }));
    mockClaimMutateAsync.mockResolvedValue({
      username: 'josé',
      usernameKey: 'jose',
      usernameClaimedAt: '2026-12-29T17:30:00.000Z',
    });

    const onClaimed = vi.fn();
    render(<UsernameClaimFlow onClaimed={onClaimed} />);

    const input = screen.getByTestId('username-claim-input');
    fireEvent.change(input, {target: {value: 'José'}});
    act(() => {
      vi.advanceTimersByTime(350);
    });

    expect(screen.getByTestId('username-available-status')).toHaveTextContent(
      '@josé is available',
    );

    // Step 1 -> Step 2 permanent confirmation
    fireEvent.click(screen.getByTestId('username-continue-btn'));
    expect(screen.getByTestId('username-confirm-panel')).toBeInTheDocument();
    expect(
      screen.getByText(/only be chosen once and cannot be changed later/i),
    ).toBeInTheDocument();

    // Confirm claim
    await act(async () => {
      fireEvent.click(screen.getByTestId('username-confirm-submit'));
    });

    expect(mockClaimMutateAsync).toHaveBeenCalledWith({username: 'josé'});
    expect(useAppStore.getState().claimedUsername).toBe('josé');
    expect(onClaimed).toHaveBeenCalledWith({
      username: 'josé',
      usernameKey: 'jose',
      usernameClaimedAt: '2026-12-29T17:30:00.000Z',
    });
  });
});
