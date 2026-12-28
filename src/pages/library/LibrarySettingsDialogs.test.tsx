import {describe, it, expect, vi, beforeEach} from 'vitest';
import {render, screen, fireEvent, waitFor} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {LibrarySettingsDialogs} from './LibrarySettingsDialogs';
import type {Library} from '../../types';

let mockIsAdmin = true;
const mockRefetchCollaborators = vi.fn();

vi.mock('../../stores/authStore', () => ({
  useAuth: () => ({
    user: {
      uid: 'owner-1',
      email: 'admin@bookish.internal',
      displayName: 'System Admin',
    },
  }),
}));

vi.mock('../../hooks/useAppPermissions', () => ({
  useAppPermissions: () => ({
    isAdmin: mockIsAdmin,
    isAppAllowed: true,
    isLoadingPermissions: false,
  }),
}));

vi.mock('../../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({
      auth: {
        listWaitlist: {invalidate: vi.fn()},
        listAllowlist: {invalidate: vi.fn()},
      },
      library: {
        getCollaborators: {invalidate: vi.fn()},
      },
    }),
    useContext: () => ({
      auth: {
        listWaitlist: {invalidate: vi.fn()},
        listAllowlist: {invalidate: vi.fn()},
      },
      library: {
        getCollaborators: {invalidate: vi.fn()},
      },
    }),
    library: {
      getCollaborators: {
        useQuery: () => ({
          data: {
            collaborators: [
              {
                email: 'pending@example.com',
                role: 'viewer',
                allowlistStatus: 'pending_approval',
                inviteStatus: 'pending',
              },
              {
                email: 'active@example.com',
                role: 'editor',
                allowlistStatus: 'approved',
                inviteStatus: 'active',
              },
            ],
          },
          refetch: mockRefetchCollaborators,
        }),
      },
      listKnownCollaborators: {
        useQuery: () => ({
          data: {contacts: []},
          isLoading: false,
        }),
      },
    },
    auth: {
      listAllowlist: {
        useQuery: () => ({
          data: {
            users: [{email: 'admin@bookish.internal', role: 'admin'}],
          },
          isLoading: false,
        }),
      },
      listWaitlist: {
        useQuery: () => ({
          data: {
            entries: [
              {
                email: 'pending@example.com',
                displayName: 'Pending Reader',
                photoURL: null,
                status: 'pending',
                requestedAt: '2026-10-20T12:00:00.000Z',
              },
            ],
          },
          isLoading: false,
          isFetching: false,
          refetch: vi.fn(),
        }),
      },
      reviewWaitlistEntry: {
        useMutation: () => ({
          mutateAsync: vi.fn(),
          isPending: false,
        }),
      },
      addAllowlistUser: {
        useMutation: () => ({
          mutateAsync: vi.fn(),
          isPending: false,
        }),
      },
      removeAllowlistUser: {
        useMutation: () => ({
          mutateAsync: vi.fn(),
          isPending: false,
        }),
      },
      updateAllowlistAiPlan: {
        useMutation: () => ({
          mutateAsync: vi.fn(),
          isPending: false,
        }),
      },
    },
  },
}));

const sampleLibrary: Library = {
  id: 'lib-1',
  name: 'Living Room Shelf',
  ownerId: 'owner-1',
  ownerName: 'System Admin',
  access: {
    'admin@bookish.internal': 'owner',
    'pending@example.com': 'viewer',
    'active@example.com': 'editor',
  },
  createdAt: '2026-10-01T00:00:00.000Z',
};

describe('LibrarySettingsModals', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsAdmin = true;
  });

  it('shows Manage Allowlist link for un-allowlisted collaborators when user is admin and opens AdminAllowlistDialog', () => {
    render(
      <MemoryRouter>
        <LibrarySettingsDialogs
          isSettingsOpen={true}
          setIsSettingsOpen={vi.fn()}
          isAdvancedSettingsOpen={false}
          setIsAdvancedSettingsOpen={vi.fn()}
          libraryToDelete={false}
          setLibraryToDelete={vi.fn()}
          library={sampleLibrary}
          isOwner={true}
          canEdit={true}
          isAdmin={true}
          addShareEmail={vi.fn()}
          handleRemoveShare={vi.fn()}
          handleDeleteLibrary={vi.fn()}
          confirmDeleteLibrary={vi.fn()}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText('Pending Admin Approval')).toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();

    const manageAllowlistBtn = screen.getByRole('button', {
      name: /open admin allowlist for pending@example.com/i,
    });
    expect(manageAllowlistBtn).toBeInTheDocument();

    fireEvent.click(manageAllowlistBtn);

    expect(
      screen.getByRole('heading', {name: /admin allowlist/i}),
    ).toBeInTheDocument();
    const emailInput = screen.getByLabelText<HTMLInputElement>(
      /allowlist email address/i,
    );
    expect(emailInput.value).toBe('pending@example.com');
  });

  it('hides Manage Allowlist link when current user is not an admin', () => {
    mockIsAdmin = false;

    render(
      <MemoryRouter>
        <LibrarySettingsDialogs
          isSettingsOpen={true}
          setIsSettingsOpen={vi.fn()}
          isAdvancedSettingsOpen={false}
          setIsAdvancedSettingsOpen={vi.fn()}
          libraryToDelete={false}
          setLibraryToDelete={vi.fn()}
          library={sampleLibrary}
          isOwner={true}
          canEdit={true}
          isAdmin={false}
          addShareEmail={vi.fn()}
          handleRemoveShare={vi.fn()}
          handleDeleteLibrary={vi.fn()}
          confirmDeleteLibrary={vi.fn()}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText('Pending Admin Approval')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', {
        name: /open admin allowlist for pending@example.com/i,
      }),
    ).not.toBeInTheDocument();
  });

  it('focuses Library Settings on Collection Name & Delete for editors/owners and stays closed for viewers', () => {
    const handleRenameLibrary = vi.fn().mockResolvedValue(undefined);

    const {rerender} = render(
      <MemoryRouter>
        <LibrarySettingsDialogs
          isSettingsOpen={false}
          setIsSettingsOpen={vi.fn()}
          isAdvancedSettingsOpen={true}
          setIsAdvancedSettingsOpen={vi.fn()}
          libraryToDelete={false}
          setLibraryToDelete={vi.fn()}
          library={sampleLibrary}
          isOwner={false}
          canEdit={false}
          isAdmin={false}
          addShareEmail={vi.fn()}
          handleRemoveShare={vi.fn()}
          handleRenameLibrary={handleRenameLibrary}
          handleDeleteLibrary={vi.fn()}
          confirmDeleteLibrary={vi.fn()}
        />
      </MemoryRouter>,
    );

    // Read-only viewer cannot open Library Settings
    expect(
      screen.queryByRole('heading', {name: /Library Settings/i}),
    ).not.toBeInTheDocument();

    // Editor sees Collection Name rename without Export Data or Danger Zone
    rerender(
      <MemoryRouter>
        <LibrarySettingsDialogs
          isSettingsOpen={false}
          setIsSettingsOpen={vi.fn()}
          isAdvancedSettingsOpen={true}
          setIsAdvancedSettingsOpen={vi.fn()}
          libraryToDelete={false}
          setLibraryToDelete={vi.fn()}
          library={sampleLibrary}
          isOwner={false}
          canEdit={true}
          isAdmin={false}
          addShareEmail={vi.fn()}
          handleRemoveShare={vi.fn()}
          handleRenameLibrary={handleRenameLibrary}
          handleDeleteLibrary={vi.fn()}
          confirmDeleteLibrary={vi.fn()}
        />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', {name: /Library Settings/i}),
    ).toBeInTheDocument();
    expect(screen.getByText('Collection Name')).toBeInTheDocument();
    expect(screen.queryByText('Export Data')).not.toBeInTheDocument();
    expect(screen.queryByText('Danger Zone')).not.toBeInTheDocument();
  });

  it('renders Shared Library details and two-step Leave Shared Library confirmation for non-owners', async () => {
    const handleLeaveLibrary = vi.fn().mockResolvedValue(undefined);
    const setIsSettingsOpen = vi.fn();

    render(
      <MemoryRouter>
        <LibrarySettingsDialogs
          isSettingsOpen={true}
          setIsSettingsOpen={setIsSettingsOpen}
          isAdvancedSettingsOpen={false}
          setIsAdvancedSettingsOpen={vi.fn()}
          libraryToDelete={false}
          setLibraryToDelete={vi.fn()}
          library={sampleLibrary}
          isOwner={false}
          canEdit={true}
          isAdmin={false}
          addShareEmail={vi.fn()}
          handleRemoveShare={vi.fn()}
          handleLeaveLibrary={handleLeaveLibrary}
          handleDeleteLibrary={vi.fn()}
          confirmDeleteLibrary={vi.fn()}
        />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', {name: /Shared Library/i}),
    ).toBeInTheDocument();
    expect(screen.getByText('System Admin')).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', {name: /Leave Shared Library/i}),
    );
    fireEvent.click(screen.getByRole('button', {name: /Confirm Leave/i}));

    await waitFor(() => {
      expect(handleLeaveLibrary).toHaveBeenCalledTimes(1);
      expect(setIsSettingsOpen).toHaveBeenCalledWith(false);
    });
  });
});
