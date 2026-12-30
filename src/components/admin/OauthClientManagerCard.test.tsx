import {describe, it, expect, vi, beforeEach} from 'vitest';
import {render, screen, fireEvent, waitFor} from '@testing-library/react';
import {OauthClientManagerCard} from './OauthClientManagerCard';
import type {OauthClientSummary} from '../../schemas/oauth';

const mockUseOnlineStatus = vi.fn<() => boolean>();
const mockListClientsQuery =
  vi.fn<() => {data?: {clients: OauthClientSummary[]}; isLoading: boolean}>();
const mockInvalidate = vi.fn<() => Promise<void>>();
const mockCreateMutateAsync = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockRotateMutateAsync = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockRevokeMutateAsync = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockDeleteMutateAsync = vi.fn<(...args: unknown[]) => Promise<unknown>>();

vi.mock('../../hooks/useOnlineStatus', () => ({
  useOnlineStatus: () => mockUseOnlineStatus(),
}));

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('../../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({
      oauthClients: {
        list: {
          invalidate: mockInvalidate,
        },
      },
    }),
    oauthClients: {
      list: {
        useQuery: () => mockListClientsQuery(),
      },
      create: {
        useMutation: () => ({
          mutateAsync: mockCreateMutateAsync,
          isPending: false,
        }),
      },
      rotateSecret: {
        useMutation: () => ({
          mutateAsync: mockRotateMutateAsync,
          isPending: false,
        }),
      },
      revokeTokens: {
        useMutation: () => ({
          mutateAsync: mockRevokeMutateAsync,
          isPending: false,
        }),
      },
      delete: {
        useMutation: () => ({
          mutateAsync: mockDeleteMutateAsync,
          isPending: false,
        }),
      },
    },
  },
}));

const SAMPLE_CLIENT: OauthClientSummary = {
  id: 'cli_test123',
  name: 'Bookish Order Sync',
  description: 'Stages Gmail receipts',
  ownerUid: 'u-admin',
  ownerEmail: 'admin@example.com',
  status: 'active',
  secretPrefix: 'bksh_sec',
  grantTypes: ['client_credentials', 'authorization_code'],
  scopes: ['staging:write'],
  redirectUris: ['https://sync.example.com/callback'],
  activeTokenCount: 2,
  createdAt: '2026-06-01T00:00:00.000Z',
  updatedAt: '2026-06-01T00:00:00.000Z',
  lastUsedAt: '2026-06-15T00:00:00.000Z',
};

describe('OauthClientManagerCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseOnlineStatus.mockReturnValue(true);
    mockInvalidate.mockResolvedValue(undefined);
    mockListClientsQuery.mockReturnValue({
      data: {clients: []},
      isLoading: false,
    });
  });

  it('renders empty state when no OAuth clients are registered', () => {
    render(<OauthClientManagerCard />);
    expect(
      screen.getByText('No OAuth applications registered yet'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', {name: 'Register First Client'}),
    ).toBeEnabled();
  });

  it('validates registration form inputs including unsafe redirect URIs and reveals credentials on success', async () => {
    mockCreateMutateAsync.mockResolvedValue({
      client: SAMPLE_CLIENT,
      clientSecret: 'bksh_secret_one_time_value',
    });

    render(<OauthClientManagerCard />);
    fireEvent.click(
      screen.getByRole('button', {name: /Register OAuth Client/i}),
    );

    const submitBtn = screen.getByRole('button', {
      name: /Create Credentials/i,
    });
    const form = submitBtn.closest('form')!;
    fireEvent.submit(form);
    expect(
      screen.getByText('Enter a clear name for this application.'),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText(/Email Purchase Scanner/i), {
      target: {value: 'Bookish Order Sync'},
    });
    // Enable Auth Code grant and enter an invalid HTTP non-localhost redirect URI
    const authCodeToggle = screen.getByRole('button', {
      name: /Authorization Code \+ PKCE/i,
    });
    fireEvent.click(authCodeToggle);
    fireEvent.change(
      screen.getByPlaceholderText(
        /https:\/\/hooks\.example\.com\/oauth\/callback/i,
      ),
      {target: {value: 'http://insecure.example.com/cb'}},
    );
    fireEvent.submit(form);

    expect(screen.getByText(/Invalid Redirect URI/i)).toBeInTheDocument();
    expect(mockCreateMutateAsync).not.toHaveBeenCalled();

    fireEvent.change(
      screen.getByPlaceholderText(
        /https:\/\/hooks\.example\.com\/oauth\/callback/i,
      ),
      {target: {value: 'https://sync.example.com/callback'}},
    );
    fireEvent.submit(form);

    await waitFor(() => {
      expect(mockCreateMutateAsync).toHaveBeenCalledWith({
        name: 'Bookish Order Sync',
        grantTypes: ['client_credentials', 'authorization_code'],
        redirectUris: ['https://sync.example.com/callback'],
        scopes: ['staging:read', 'staging:write'],
      });
    });

    expect(
      await screen.findByText('bksh_secret_one_time_value'),
    ).toBeInTheDocument();
  });

  it('supports inline confirm-rotate, token revocation, and inline confirm-delete for registered clients', async () => {
    mockListClientsQuery.mockReturnValue({
      data: {clients: [SAMPLE_CLIENT]},
      isLoading: false,
    });
    mockRotateMutateAsync.mockResolvedValue({
      client: SAMPLE_CLIENT,
      clientSecret: 'bksh_rotated_secret_xyz',
    });
    mockRevokeMutateAsync.mockResolvedValue({revokedCount: 2});
    mockDeleteMutateAsync.mockResolvedValue({deleted: true});

    render(<OauthClientManagerCard />);
    expect(
      screen.getByTestId('oauth-client-row-cli_test123'),
    ).toBeInTheDocument();
    expect(screen.getByText('2 active tokens')).toBeInTheDocument();

    // Rotate secret requires 2-step inline confirmation
    fireEvent.click(screen.getByRole('button', {name: /Rotate Secret/i}));
    fireEvent.click(screen.getByRole('button', {name: 'Confirm Rotate'}));
    await waitFor(() => {
      expect(mockRotateMutateAsync).toHaveBeenCalledWith({
        clientId: 'cli_test123',
      });
    });
    expect(
      await screen.findByText('bksh_rotated_secret_xyz'),
    ).toBeInTheDocument();

    // Close credentials modal so we can click remaining row buttons
    fireEvent.click(
      screen.getByRole('button', {name: /I’ve Saved This Secret/i}),
    );

    fireEvent.click(screen.getByRole('button', {name: /Revoke Tokens/i}));
    await waitFor(() => {
      expect(mockRevokeMutateAsync).toHaveBeenCalledWith({
        clientId: 'cli_test123',
      });
    });

    fireEvent.click(screen.getByRole('button', {name: /Delete/i}));
    fireEvent.click(screen.getByRole('button', {name: 'Confirm Delete'}));
    await waitFor(() => {
      expect(mockDeleteMutateAsync).toHaveBeenCalledWith({
        clientId: 'cli_test123',
      });
    });
  });
});
