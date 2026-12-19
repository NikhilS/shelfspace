import React from 'react';
import {describe, it, expect, vi, beforeEach} from 'vitest';
import {render, screen, fireEvent, waitFor} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {AdminDashboard} from './AdminDashboard';

let mockIsAdmin = true;
let mockIsAppAllowed = true;
let mockIsLoadingPermissions = false;
const mockReviewWaitlistMutateAsync = vi.fn();
const mockCreateOauthClientMutateAsync = vi.fn();

vi.mock('../stores/authStore', () => ({
  useAuth: () => ({
    user: {
      uid: 'admin-uid-1',
      email: 'admin@bookish.internal',
      displayName: 'System Admin',
    },
  }),
}));

vi.mock('../hooks/useAppPermissions', () => ({
  useAppPermissions: () => ({
    isAdmin: mockIsAdmin,
    isAppAllowed: mockIsAppAllowed,
    isLoadingPermissions: mockIsLoadingPermissions,
  }),
}));

vi.mock('../hooks/useOnlineStatus', () => ({
  useOnlineStatus: () => true,
}));

vi.mock('../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({
      auth: {
        listWaitlist: {invalidate: vi.fn()},
        listAllowlist: {invalidate: vi.fn()},
      },
      oauth: {
        listClients: {invalidate: vi.fn()},
      },
    }),
    useContext: () => ({
      auth: {
        listWaitlist: {invalidate: vi.fn()},
        listAllowlist: {invalidate: vi.fn()},
      },
    }),
    auth: {
      listAllowlist: {
        useQuery: () => ({
          data: {
            users: [
              {email: 'admin@bookish.internal', role: 'admin'},
              {email: 'reader@example.com', role: 'user'},
            ],
          },
          isLoading: false,
        }),
      },
      listWaitlist: {
        useQuery: () => ({
          data: {
            entries: [
              {
                email: 'applicant@example.com',
                displayName: 'Hopeful Reader',
                photoURL: null,
                status: 'pending',
                requestedAt: '2026-09-21T12:00:00.000Z',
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
          mutateAsync: mockReviewWaitlistMutateAsync,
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
    oauth: {
      listClients: {
        useQuery: () => ({
          data: {
            clients: [
              {
                id: 'bk_client_email_scanner',
                name: 'Email Purchase Scanner',
                description: 'Scans Bookshop receipts',
                ownerUid: 'admin-uid-1',
                ownerEmail: 'admin@bookish.internal',
                secretPrefix: 'bk_cs_9a8b7c',
                grantTypes: ['client_credentials'],
                redirectUris: [],
                scopes: ['staging:write'],
                status: 'active',
                activeTokenCount: 1,
                createdAt: '2026-12-01T00:00:00.000Z',
                updatedAt: '2026-12-01T00:00:00.000Z',
              },
            ],
          },
          isLoading: false,
        }),
      },
      createClient: {
        useMutation: () => ({
          mutateAsync: mockCreateOauthClientMutateAsync,
          isPending: false,
        }),
      },
      rotateClientSecret: {
        useMutation: () => ({
          mutateAsync: vi.fn(),
          isPending: false,
        }),
      },
      revokeClientTokens: {
        useMutation: () => ({
          mutateAsync: vi.fn(),
          isPending: false,
        }),
      },
      deleteClient: {
        useMutation: () => ({
          mutateAsync: vi.fn(),
          isPending: false,
        }),
      },
    },
    library: {
      list: {
        useQuery: () => ({
          data: {
            libraries: [
              {
                id: 'lib_home_shelves',
                name: 'Home Shelves',
                ownerId: 'admin-uid-1',
                access: {'admin@bookish.internal': 'owner'},
              },
            ],
          },
          isLoading: false,
        }),
      },
    },
    user: {
      auditLegacySchema: {
        useMutation: () => ({
          mutateAsync: vi.fn(),
          isPending: false,
        }),
      },
    },
  },
}));

describe('AdminDashboard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsAdmin = true;
    mockIsAppAllowed = true;
    mockIsLoadingPermissions = false;
  });

  it('renders Readers & Access by default and switches between Public API & OAuth and Maintenance tabs', () => {
    render(
      <MemoryRouter>
        <AdminDashboard />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', {name: /admin dashboard/i}),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', {name: /invite & waitlist queue/i}),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', {name: /authorized users/i}),
    ).toBeInTheDocument();
    expect(screen.getByText('applicant@example.com')).toBeInTheDocument();
    expect(screen.getByText('reader@example.com')).toBeInTheDocument();
    expect(screen.getByText('Catalog Only (AI Off)')).toBeInTheDocument();
    expect(screen.getByText('Enable AI Plan')).toBeInTheDocument();
    expect(screen.getByText('Approve + AI')).toBeInTheDocument();

    // Switch to Maintenance tab -> Schema Cleanliness Audit renders
    fireEvent.click(screen.getByRole('tab', {name: /maintenance/i}));
    expect(
      screen.getByRole('heading', {name: /schema cleanliness audit/i}),
    ).toBeInTheDocument();
    expect(screen.getByText('Scan Database')).toBeInTheDocument();

    // Switch to Public API & OAuth tab -> Client Manager + Quickstart curl snippets render
    fireEvent.click(screen.getByRole('tab', {name: /public api & oauth/i}));
    expect(
      screen.getByRole('heading', {name: /oauth 2\.0 applications/i}),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', {name: /api quickstart & openapi 3\.1/i}),
    ).toBeInTheDocument();
    expect(screen.getByText('Email Purchase Scanner')).toBeInTheDocument();
    expect(screen.getByText('bk_client_email_scanner')).toBeInTheDocument();
    expect(
      screen.getByText(/\/api\/v1\/libraries\/lib_home_shelves\/staged-books/),
    ).toBeInTheDocument();
  });

  it('registers a new OAuth client from ?tab=api and reveals the one-time client secret', async () => {
    mockCreateOauthClientMutateAsync.mockResolvedValueOnce({
      client: {
        id: 'bk_client_new_123',
        name: 'Order Receipt Worker',
        ownerUid: 'admin-uid-1',
        ownerEmail: 'admin@bookish.internal',
        secretPrefix: 'bk_cs_secret',
        grantTypes: ['client_credentials'],
        redirectUris: [],
        scopes: ['staging:write'],
        status: 'active',
        activeTokenCount: 0,
        createdAt: '2026-12-17T00:00:00.000Z',
        updatedAt: '2026-12-17T00:00:00.000Z',
      },
      clientSecret: 'bk_cs_secret_one_time_value_xyz',
    });

    render(
      <MemoryRouter initialEntries={['/admin?tab=api']}>
        <AdminDashboard />
      </MemoryRouter>,
    );

    fireEvent.click(
      screen.getByRole('button', {name: /register oauth client/i}),
    );

    fireEvent.change(screen.getByLabelText(/application name/i), {
      target: {value: 'Order Receipt Worker'},
    });
    fireEvent.click(screen.getByRole('button', {name: /create credentials/i}));

    await waitFor(() => {
      expect(mockCreateOauthClientMutateAsync).toHaveBeenCalledWith({
        name: 'Order Receipt Worker',
        grantTypes: ['client_credentials'],
        redirectUris: [],
      });
    });

    expect(screen.getByTestId('one-time-client-secret')).toHaveTextContent(
      'bk_cs_secret_one_time_value_xyz',
    );
  });

  it('allows approving a pending waitlist user directly with an AI Plan', async () => {
    mockReviewWaitlistMutateAsync.mockResolvedValueOnce({
      email: 'applicant@example.com',
      status: 'approved',
    });

    render(
      <MemoryRouter>
        <AdminDashboard />
      </MemoryRouter>,
    );

    const approveAiBtn = screen.getByText('Approve + AI').closest('button');
    expect(approveAiBtn).toBeTruthy();
    fireEvent.click(approveAiBtn!);

    await waitFor(() => {
      expect(mockReviewWaitlistMutateAsync).toHaveBeenCalledWith({
        email: 'applicant@example.com',
        action: 'approve',
        hasAiPlan: true,
      });
    });
  });
});
