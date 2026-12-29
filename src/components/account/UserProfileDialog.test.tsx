import {render, screen, fireEvent} from '@testing-library/react';
import {BrowserRouter} from 'react-router-dom';
import {vi, describe, it, expect, beforeEach, type Mock} from 'vitest';
import {UserProfileDialog} from './UserProfileDialog';
import {useAuth} from '../../stores/authStore';
import {useAppPermissions} from '../../hooks/useAppPermissions';
import {useDebug} from '../../stores/debugStore';
import {useEntityCacheStore} from '../../stores/entityCacheStore';

vi.mock('../../stores/authStore', () => ({
  useAuth: vi.fn(),
}));

vi.mock('../../hooks/useAppPermissions', () => ({
  useAppPermissions: vi.fn(),
}));

vi.mock('../../stores/debugStore', () => ({
  useDebug: vi.fn(),
}));

describe('UserProfileDialog', () => {
  const mockToggleDebugMode = vi.fn();
  const mockClose = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    useEntityCacheStore.getState().clearAllEntities();
    (useAuth as unknown as Mock).mockReturnValue({
      user: {uid: 'u1', email: 'admin@example.com', displayName: 'Admin User'},
      logOut: vi.fn(),
    });
  });

  it('renders compact single-row Admin & Debug HUD footer when user is an administrator', () => {
    (useAppPermissions as unknown as Mock).mockReturnValue({
      isAdmin: true,
      isAppAllowed: true,
    });
    (useDebug as unknown as Mock).mockReturnValue({
      isDebugMode: false,
      toggleDebugMode: mockToggleDebugMode,
    });

    render(
      <BrowserRouter>
        <UserProfileDialog isOpen={true} onClose={mockClose} />
      </BrowserRouter>,
    );

    expect(
      screen.getByRole('button', {name: /Admin Dashboard/i}),
    ).toBeInTheDocument();
    const debugSwitch = screen.getByRole('switch', {name: /Debug HUD/i});
    expect(debugSwitch).toHaveAttribute('aria-checked', 'false');
    expect(
      screen.queryByText(/Reading Room & Libraries/i),
    ).not.toBeInTheDocument();

    fireEvent.click(debugSwitch);
    expect(mockToggleDebugMode).toHaveBeenCalledTimes(1);
  });

  it('hides Admin & Debug footer when user is not an administrator and debug mode is off', () => {
    (useAppPermissions as unknown as Mock).mockReturnValue({
      isAdmin: false,
      isAppAllowed: true,
    });
    (useDebug as unknown as Mock).mockReturnValue({
      isDebugMode: false,
      toggleDebugMode: mockToggleDebugMode,
    });

    render(
      <BrowserRouter>
        <UserProfileDialog isOpen={true} onClose={mockClose} />
      </BrowserRouter>,
    );

    expect(
      screen.queryByRole('button', {name: /Admin Dashboard/i}),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('switch', {name: /Debug HUD/i}),
    ).not.toBeInTheDocument();
  });

  it('shows Debug HUD switch checked when debug mode is enabled and triggers onOpenExport from Data & Preferences', () => {
    const mockOpenExport = vi.fn();
    (useAppPermissions as unknown as Mock).mockReturnValue({
      isAdmin: true,
      isAppAllowed: true,
    });
    (useDebug as unknown as Mock).mockReturnValue({
      isDebugMode: true,
      toggleDebugMode: mockToggleDebugMode,
    });

    render(
      <BrowserRouter>
        <UserProfileDialog
          isOpen={true}
          onClose={mockClose}
          onOpenExport={mockOpenExport}
        />
      </BrowserRouter>,
    );

    const debugSwitch = screen.getByRole('switch', {name: /Debug HUD/i});
    expect(debugSwitch).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(debugSwitch);
    expect(mockToggleDebugMode).toHaveBeenCalledTimes(1);

    const exportBtn = screen.getByRole('button', {
      name: /Export Books & Reading/i,
    });
    fireEvent.click(exportBtn);
    expect(mockClose).toHaveBeenCalledTimes(1);
    expect(mockOpenExport).toHaveBeenCalledTimes(1);
  });

  it('renders role-aware Current Library actions for owners versus read-only viewers while keeping Share book(ish) dedicated to the app', () => {
    (useAuth as unknown as Mock).mockReturnValue({
      user: {uid: 'viewer-1', email: 'viewer@example.com', displayName: 'Maya'},
      logOut: vi.fn(),
    });
    (useAppPermissions as unknown as Mock).mockReturnValue({
      isAdmin: false,
      isAppAllowed: true,
    });
    (useDebug as unknown as Mock).mockReturnValue({
      isDebugMode: false,
      toggleDebugMode: mockToggleDebugMode,
    });

    // 1. Read-only viewer on a shared library sees Copy Library Link + Preselected Export, without owner/editor dead clicks
    useEntityCacheStore.getState().upsertLibrary({
      id: 'lib-shared',
      name: 'Living Room Shelf',
      ownerId: 'owner-99',
      ownerName: 'Alex',
      createdAt: '2026-01-01T00:00:00.000Z',
      access: {'viewer@example.com': 'viewer'},
      callerRole: 'viewer',
    });

    const {rerender} = render(
      <BrowserRouter>
        <UserProfileDialog
          isOpen={true}
          onClose={mockClose}
          currentLibraryId="lib-shared"
        />
      </BrowserRouter>,
    );

    expect(screen.getByText('Current Library')).toBeInTheDocument();
    expect(screen.getByText('Living Room Shelf')).toBeInTheDocument();
    expect(
      screen.getByRole('button', {name: /Copy Library Link/i}),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', {name: /Share & Collaborators/i}),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', {name: /Library Settings/i}),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/Preselected: Living Room Shelf · CSV or JSON/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', {name: /Share book\(ish\)/i}),
    ).toBeInTheDocument();

    // 2. Owner sees Share & Collaborators and Library Settings
    useEntityCacheStore.getState().upsertLibrary({
      id: 'lib-owned',
      name: 'Upstairs Study',
      ownerId: 'viewer-1',
      ownerName: 'Maya',
      createdAt: '2026-01-01T00:00:00.000Z',
      access: {'viewer@example.com': 'owner'},
      callerRole: 'owner',
    });

    rerender(
      <BrowserRouter>
        <UserProfileDialog
          isOpen={true}
          onClose={mockClose}
          currentLibraryId="lib-owned"
        />
      </BrowserRouter>,
    );

    expect(
      screen.getByRole('button', {name: /Share & Collaborators/i}),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', {name: /Library Settings/i}),
    ).toBeInTheDocument();
  });

  it('shows Claim your @username trigger when unclaimed and displays claimed Unicode handle with copy action once set', () => {
    (useAppPermissions as unknown as Mock).mockReturnValue({
      isAdmin: false,
      isAppAllowed: true,
      username: null,
    });
    (useDebug as unknown as Mock).mockReturnValue({
      isDebugMode: false,
      toggleDebugMode: mockToggleDebugMode,
    });

    const {rerender} = render(
      <BrowserRouter>
        <UserProfileDialog isOpen={true} onClose={mockClose} />
      </BrowserRouter>,
    );

    expect(
      screen.getByTestId('profile-claim-username-trigger'),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId('profile-claimed-username'),
    ).not.toBeInTheDocument();

    (useAppPermissions as unknown as Mock).mockReturnValue({
      isAdmin: false,
      isAppAllowed: true,
      username: 'निखिल',
    });

    rerender(
      <BrowserRouter>
        <UserProfileDialog isOpen={true} onClose={mockClose} />
      </BrowserRouter>,
    );

    expect(
      screen.queryByTestId('profile-claim-username-trigger'),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('profile-claimed-username')).toHaveTextContent(
      '@निखिल',
    );
    expect(screen.getByTestId('profile-copy-handle-btn')).toBeInTheDocument();
  });
});
