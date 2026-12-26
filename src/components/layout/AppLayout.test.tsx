import {render, screen, fireEvent} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {vi, describe, it, expect, beforeEach} from 'vitest';
import {AppLayout} from './AppLayout';
import {useAuth} from '../../stores/authStore';
import {useEntityCacheStore} from '../../stores/entityCacheStore';

vi.mock('../../stores/authStore', () => ({
  useAuth: vi.fn(),
}));

vi.mock('../../hooks/useAppPermissions', () => ({
  useAppPermissions: vi.fn(() => ({isAdmin: false, isAppAllowed: true})),
}));

const renderAppLayout = (initialEntry = '/') => {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AppLayout>
        <div data-testid="child-content">Child Content</div>
      </AppLayout>
    </MemoryRouter>,
  );
};

describe('AppLayout', () => {
  const mockLogOut = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    useEntityCacheStore.getState().clearAllEntities();
    (useAuth as unknown as import('vitest').Mock).mockReturnValue({
      user: {uid: 'user1', email: 'test@example.com', photoURL: null},
      logOut: mockLogOut,
    });
  });

  it('renders children correctly', () => {
    renderAppLayout();
    expect(screen.getByTestId('child-content')).toBeInTheDocument();
  });

  it('renders navigation links and user info with vertically centered layout', () => {
    renderAppLayout();
    // book(ish) brandmark
    const brand = screen.getByText('book(ish)');
    expect(brand).toBeInTheDocument();
    expect(brand).toHaveClass('leading-none');

    // Shelves & Reading Life subtitle
    const archivist = screen.getByText('Shelves & Reading Life');
    expect(archivist).toBeInTheDocument();
    expect(archivist).toHaveClass('leading-none');
    expect(archivist).toHaveClass('items-center');

    // User name
    const userName = screen.getByText('test');
    expect(userName).toBeInTheDocument();
    expect(userName).toHaveClass('leading-normal');

    // User placeholder icon "T" since email is "test@example.com"
    const avatarInitials = screen.getAllByText('T');
    expect(avatarInitials.length).toBeGreaterThan(0);
    expect(avatarInitials[0].parentElement).toHaveClass('rounded-full');
  });

  it('calls logout when Sign Out is clicked', async () => {
    renderAppLayout();
    const profileBtn = screen.getByRole('button', {
      name: /open profile and settings/i,
    });
    fireEvent.click(profileBtn);
    const logoutBtn = await screen.findByRole('button', {name: /sign out/i});
    fireEvent.click(logoutBtn);
    expect(mockLogOut).toHaveBeenCalledTimes(1);
  });

  it('renders inline Offline indicator inside the top header when offline', () => {
    const originalOnLine = navigator.onLine;
    Object.defineProperty(navigator, 'onLine', {
      value: false,
      configurable: true,
      writable: true,
    });

    try {
      renderAppLayout();
      const header = screen.getByRole('banner');
      const indicator = screen.getByTestId('connectivity-banner');
      expect(header).toContainElement(indicator);
      expect(screen.getByText('Offline')).toBeInTheDocument();
    } finally {
      Object.defineProperty(navigator, 'onLine', {
        value: originalOnLine,
        configurable: true,
        writable: true,
      });
    }
  });

  it('renders contextual shelf wayfinding breadcrumb and opens Cmd+K command palette via keyboard shortcut', async () => {
    useEntityCacheStore.getState().upsertLibrary({
      id: 'lib-1',
      name: 'Archival Study',
      ownerId: 'user1',
      ownerName: 'Test Reader',
      createdAt: '2026-01-01T00:00:00.000Z',
      bookCount: 14,
    });

    renderAppLayout('/library/lib-1/timeline');

    const switcher = screen.getByTestId('header-shelf-switcher');
    expect(switcher).toHaveTextContent('Archival Study');
    expect(screen.getByText('Timeline')).toBeInTheDocument();

    fireEvent.click(switcher);
    expect(screen.getByText('Personal Reading Room')).toBeInTheDocument();

    fireEvent.keyDown(window, {key: 'k', metaKey: true});
    expect(
      await screen.findByTestId('command-palette-dialog'),
    ).toBeInTheDocument();
  });
});
