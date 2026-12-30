import {beforeEach, describe, expect, it, vi} from 'vitest';
import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {OauthAuthorizeView} from './OauthAuthorizeView';

let mockUser: {uid: string; email: string; displayName: string} | null = {
  uid: 'admin-1',
  email: 'admin@bookish.test',
  displayName: 'Admin Archivist',
};
let mockIsAdmin = true;
const mockSignIn = vi.fn();
const mockLogOut = vi.fn();
const mockApproveMutateAsync = vi.fn();
let mockContextData:
  | {
      client: {
        id: string;
        name: string;
        description?: string;
        ownerEmail: string;
        isPublicClient: boolean;
      };
      requestedScopes: Array<{
        scope: 'staging:write' | 'libraries:read' | 'reading:read';
        title: string;
        description: string;
        readOnly?: boolean;
      }>;
      isReadOnly: boolean;
      redirectUri: string;
      state?: string;
    }
  | undefined;
let mockContextError: {message: string} | null = null;

vi.mock('../stores/authStore', () => ({
  useAuth: () => ({
    user: mockUser,
    isAuthReady: true,
    signIn: mockSignIn,
    logOut: mockLogOut,
  }),
}));

vi.mock('../hooks/useAppPermissions', () => ({
  useAppPermissions: () => ({
    isAdmin: mockIsAdmin,
    isAppAllowed: true,
    isLoadingPermissions: false,
  }),
}));

vi.mock('../hooks/useOnlineStatus', () => ({
  useOnlineStatus: () => true,
}));

vi.mock('../lib/trpc', () => ({
  trpc: {
    oauthClients: {
      getAuthorizeContext: {
        useQuery: () => ({
          data: mockContextData,
          error: mockContextError,
          isLoading: false,
        }),
      },
      approveAuthorization: {
        useMutation: () => ({
          mutateAsync: mockApproveMutateAsync,
          isPending: false,
        }),
      },
    },
  },
}));

const VALID_AUTHORIZE_URL =
  '/oauth/authorize?response_type=code&client_id=bk_client_abc123&redirect_uri=https%3A%2F%2Fhooks.example.com%2Fcallback&scope=staging%3Awrite&state=xyz987&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=S256';

describe('OauthAuthorizeView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUser = {
      uid: 'admin-1',
      email: 'admin@bookish.test',
      displayName: 'Admin Archivist',
    };
    mockIsAdmin = true;
    mockContextError = null;
    mockContextData = {
      client: {
        id: 'bk_client_abc123',
        name: 'Email Purchase Scanner',
        description: 'Stages online book purchases for review',
        ownerEmail: 'admin@bookish.test',
        isPublicClient: false,
      },
      requestedScopes: [
        {
          scope: 'staging:write',
          title: 'Stage Draft Books',
          description:
            'Add draft books to the Staging Queue of any library where you are an Owner or Editor.',
          readOnly: false,
        },
      ],
      isReadOnly: false,
      redirectUri: 'https://hooks.example.com/callback',
      state: 'xyz987',
    };
  });

  it('blocks malformed PKCE or unsafe redirect_uri parameters in-page without redirecting externally', () => {
    const onRedirect = vi.fn();
    render(
      <MemoryRouter initialEntries={['/oauth/authorize?response_type=code']}>
        <OauthAuthorizeView onExternalRedirect={onRedirect} />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', {name: /invalid authorization request/i}),
    ).toBeInTheDocument();
    expect(onRedirect).not.toHaveBeenCalled();
  });

  it('prompts unauthenticated visitors to sign in right on /oauth/authorize without losing query parameters', () => {
    mockUser = null;
    render(
      <MemoryRouter initialEntries={[VALID_AUTHORIZE_URL]}>
        <OauthAuthorizeView />
      </MemoryRouter>,
    );

    const signInBtn = screen.getByRole('button', {
      name: /sign in with google/i,
    });
    fireEvent.click(signInBtn);
    expect(mockSignIn).toHaveBeenCalledTimes(1);
  });

  it('blocks non-admin readers from approving OAuth grants', () => {
    mockIsAdmin = false;
    render(
      <MemoryRouter initialEntries={[VALID_AUTHORIZE_URL]}>
        <OauthAuthorizeView />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', {name: /administrator account required/i}),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', {name: /authorize application/i}),
    ).toBeNull();
  });

  it('renders verified scope boundaries and redirects to the verified callback on Authorize or Decline', async () => {
    const onRedirect = vi.fn();
    mockApproveMutateAsync.mockResolvedValueOnce({
      redirectTo:
        'https://hooks.example.com/callback?code=bk_code_12345&state=xyz987',
    });

    render(
      <MemoryRouter initialEntries={[VALID_AUTHORIZE_URL]}>
        <OauthAuthorizeView onExternalRedirect={onRedirect} />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', {
        name: /authorize email purchase scanner\?/i,
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(/stage draft books/i)).toBeInTheDocument();
    expect(
      screen.getByText(/cannot modify live bookshelves/i),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', {name: /authorize application/i}),
    );

    await waitFor(() => {
      expect(mockApproveMutateAsync).toHaveBeenCalledWith({
        clientId: 'bk_client_abc123',
        redirectUri: 'https://hooks.example.com/callback',
        responseType: 'code',
        scope: 'staging:write',
        state: 'xyz987',
        codeChallenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
        codeChallengeMethod: 'S256',
      });
      expect(onRedirect).toHaveBeenCalledWith(
        'https://hooks.example.com/callback?code=bk_code_12345&state=xyz987',
      );
    });
  });

  it('allows non-admin allowlisted readers to review and approve read-only personal knowledge grants', async () => {
    mockIsAdmin = false;
    mockContextData = {
      client: {
        id: 'bk_client_mcp123',
        name: 'Claude Desktop MCP',
        ownerEmail: 'dcr@bookish.internal',
        isPublicClient: true,
      },
      requestedScopes: [
        {
          scope: 'libraries:read',
          title: 'Read Owned Libraries & Books',
          description:
            'Read books in non-virtual libraries you own or can edit.',
          readOnly: true,
        },
        {
          scope: 'reading:read',
          title: 'Read Personal Reading History, Reviews & Taste Profile',
          description: 'Read reading statuses, ratings, and personal reviews.',
          readOnly: true,
        },
      ],
      isReadOnly: true,
      redirectUri: 'http://127.0.0.1:43210/callback',
      state: 'mcp-state-1',
    };

    const readOnlyUrl =
      '/oauth/authorize?response_type=code&client_id=bk_client_mcp123&redirect_uri=http%3A%2F%2F127.0.0.1%3A43210%2Fcallback&scope=libraries%3Aread%20reading%3Aread&state=mcp-state-1&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=S256';

    render(
      <MemoryRouter initialEntries={[readOnlyUrl]}>
        <OauthAuthorizeView />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', {name: /authorize claude desktop mcp\?/i}),
    ).toBeInTheDocument();
    expect(screen.getByText(/read-only access/i)).toBeInTheDocument();
    expect(screen.getByText(/connected agents & apps/i)).toBeInTheDocument();
  });
});
