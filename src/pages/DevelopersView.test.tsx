import {beforeEach, describe, expect, it, vi} from 'vitest';
import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {DevelopersView} from './DevelopersView';

const mockSignIn = vi.fn();
let mockUser: {uid: string; email: string} | null = null;
let mockIsAdmin = false;

vi.mock('../stores/authStore', () => ({
  useAuth: () => ({
    user: mockUser,
    isAuthReady: true,
    signIn: mockSignIn,
  }),
}));

vi.mock('../hooks/useAppPermissions', () => ({
  useAppPermissions: () => ({
    isAppAllowed: Boolean(mockUser),
    isAdmin: mockIsAdmin,
    hasAiPlan: mockIsAdmin,
    isLoadingPermissions: false,
    refetchPermissions: vi.fn(),
  }),
}));

describe('ApiGettingStartedView (/developers)', () => {
  const writeTextMock = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    mockUser = null;
    mockIsAdmin = false;
    mockSignIn.mockReset();
    writeTextMock.mockClear();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {writeText: writeTextMock},
    });
  });

  it('renders public walkthrough, agent prompt copy actions, schema ledger, and multi-language examples for unauthenticated visitors', async () => {
    render(
      <MemoryRouter initialEntries={['/developers']}>
        <DevelopersView />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', {
        name: /Getting started with the book\(ish\) API & Remote MCP/i,
      }),
    ).toBeInTheDocument();

    expect(
      screen.getByRole('heading', {
        name: /Connect AI assistants directly over Streamable HTTP MCP/i,
      }),
    ).toBeInTheDocument();
    expect(screen.getByText('get_reader_profile')).toBeInTheDocument();
    expect(
      screen.getByText('bookish://me/reading-profile'),
    ).toBeInTheDocument();

    expect(screen.getByTestId('agent-handoff-card')).toBeInTheDocument();

    // Unauthenticated header CTA offers Sign In
    const signInButton = screen.getByRole('button', {name: /^Sign In$/i});
    fireEvent.click(signInButton);
    expect(mockSignIn).toHaveBeenCalledTimes(1);

    // 1-click Copy Agent Prompt
    fireEvent.click(screen.getByRole('button', {name: /Copy Agent Prompt/i}));
    await waitFor(() => {
      expect(writeTextMock).toHaveBeenCalledTimes(1);
    });
    expect(writeTextMock.mock.calls[0]?.[0]).toContain('/api/v1/guide.md');
    expect(writeTextMock.mock.calls[0]?.[0]).toContain('/api/v1/openapi.json');
    expect(writeTextMock.mock.calls[0]?.[0]).toContain('/api/v1/libraries');

    // 1-click Copy Full Markdown Spec
    fireEvent.click(
      screen.getByRole('button', {name: /Copy Full Markdown Spec/i}),
    );
    await waitFor(() => {
      expect(writeTextMock).toHaveBeenCalledTimes(2);
    });
    expect(writeTextMock.mock.calls[1]?.[0]).toContain(
      '# book(ish) Public API & Remote MCP',
    );
    expect(writeTextMock.mock.calls[1]?.[0]).toContain('/mcp');
    expect(writeTextMock.mock.calls[1]?.[0]).toContain('/api/v1/libraries');

    // Switch OAuth flow tab in Step 02 to Auth Code + PKCE
    fireEvent.click(screen.getByRole('tab', {name: /Auth Code \+ PKCE/i}));
    expect(screen.getByText(/code_challenge_method=S256/i)).toBeInTheDocument();

    // Switch reference worker language to Python 3
    fireEvent.click(screen.getByRole('tab', {name: /Python 3/i}));
    expect(screen.getByText(/def stage_order_books/i)).toBeInTheDocument();
  });

  it('links authenticated platform admins directly to Manage OAuth Clients (/admin?tab=api)', () => {
    mockUser = {uid: 'admin-1', email: 'admin@bookish.test'};
    mockIsAdmin = true;

    render(
      <MemoryRouter initialEntries={['/developers']}>
        <DevelopersView />
      </MemoryRouter>,
    );

    const manageLink = screen.getByRole('link', {
      name: /Manage OAuth Clients/i,
    });
    expect(manageLink).toHaveAttribute('href', '/admin?tab=api');
  });
});
