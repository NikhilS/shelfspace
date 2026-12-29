import {describe, it, expect, vi, beforeEach} from 'vitest';
import {render, screen, fireEvent, waitFor} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {PendingLibraryInvitesBanner} from './PendingLibraryInvitesBanner';

interface PendingInviteSummary {
  id: string;
  name: string;
  ownerId: string;
  ownerName?: string;
  invitedBy?: string;
  callerRole: 'editor' | 'viewer';
  bookCount?: number;
}

const mockRefetch = vi.fn().mockResolvedValue({});
const mockListUseQuery = vi.fn<
  () => {
    data: {libraries: PendingInviteSummary[]};
    refetch: typeof mockRefetch;
  }
>();
const mockAcceptMutate = vi
  .fn<(input: {libraryId: string}) => Promise<{success: boolean}>>()
  .mockResolvedValue({success: true});
const mockLeaveMutate = vi
  .fn<
    (input: {libraryId: string; email: string}) => Promise<{success: boolean}>
  >()
  .mockResolvedValue({success: true});

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    info: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('../../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({
      libraries: {
        list: {invalidate: vi.fn(), getData: vi.fn(), setData: vi.fn()},
        get: {invalidate: vi.fn(), setData: vi.fn()},
      },
      books: {
        list: {setData: vi.fn(), invalidate: vi.fn()},
      },
      recommendations: {
        list: {invalidate: vi.fn()},
      },
      readingStates: {
        list: {invalidate: vi.fn()},
      },
    }),
    libraries: {
      list: {
        useQuery: () => mockListUseQuery(),
      },
    },
  },
  trpcVanilla: {
    collaborators: {
      acceptInvite: {
        mutate: (input: {libraryId: string}) => mockAcceptMutate(input),
      },
      delete: {
        mutate: (input: {libraryId: string; email: string}) =>
          mockLeaveMutate(input),
      },
    },
  },
}));

describe('PendingLibraryInvitesBanner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders nothing when there are no pending invitations', () => {
    mockListUseQuery.mockReturnValue({
      data: {libraries: []},
      refetch: mockRefetch,
    });

    const {container} = render(
      <MemoryRouter>
        <PendingLibraryInvitesBanner />
      </MemoryRouter>,
    );

    expect(container.firstChild).toBeNull();
  });

  it('renders pending invitations and calls acceptInvite or leave on click', async () => {
    mockListUseQuery.mockReturnValue({
      data: {
        libraries: [
          {
            id: 'lib-club',
            name: 'brooklyn book club',
            ownerId: 'u-host',
            invitedBy: 'Maya Lin',
            callerRole: 'editor',
            bookCount: 24,
          },
        ],
      },
      refetch: mockRefetch,
    });

    render(
      <MemoryRouter>
        <PendingLibraryInvitesBanner />
      </MemoryRouter>,
    );

    expect(
      screen.getByTestId('pending-library-invites-banner'),
    ).toBeInTheDocument();
    expect(screen.getByText('Brooklyn Book Club')).toBeInTheDocument();
    expect(screen.getByText('Editor')).toBeInTheDocument();
    expect(screen.getByText('Maya Lin')).toBeInTheDocument();
    expect(screen.getByText('24 volumes')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', {name: /Accept/i}));
    await waitFor(() => {
      expect(mockAcceptMutate).toHaveBeenCalledWith({libraryId: 'lib-club'});
    });

    fireEvent.click(screen.getByRole('button', {name: /Decline/i}));
    await waitFor(() => {
      expect(mockLeaveMutate).toHaveBeenCalledWith({
        libraryId: 'lib-club',
        email: 'me',
      });
    });
  });
});
