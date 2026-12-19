import React from 'react';
import {render, screen, fireEvent} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {describe, it, expect, vi, beforeEach} from 'vitest';
import {MobileBottomNav} from './MobileBottomNav';
import {useEntityCacheStore} from '../../stores/entityCacheStore';

const mockNavigate = vi.fn();

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...(actual as Record<string, unknown>),
    useNavigate: () => mockNavigate,
  };
});

vi.mock('../../stores/authStore', () => ({
  useAuth: () => ({
    user: {uid: 'user-1', email: 'reader@example.com'},
  }),
}));

vi.mock('../../hooks/useAppPermissions', () => ({
  useAppPermissions: () => ({
    isAdmin: false,
    isAppAllowed: true,
    hasAiPlan: true,
  }),
}));

describe('MobileBottomNav', () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    useEntityCacheStore.getState().clearAllEntities();
  });

  it('routes Scan and Search to Personal Reading Shelf (/reading/add) when not inside an editable library', () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <MobileBottomNav />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('mobile-nav-reading')).toHaveAttribute(
      'aria-current',
      'page',
    );

    fireEvent.click(screen.getByTestId('mobile-nav-scan'));
    expect(mockNavigate).toHaveBeenCalledWith('/reading/add?tab=scan');

    fireEvent.click(screen.getByTestId('mobile-nav-search'));
    expect(mockNavigate).toHaveBeenCalledWith('/reading/add?tab=search');
  });

  it('routes Scan and Search to current library add flow when viewing an editable library', () => {
    useEntityCacheStore.getState().upsertLibrary({
      id: 'lib-home',
      name: 'Home Study',
      ownerId: 'user-1',
      callerRole: 'owner',
    });

    render(
      <MemoryRouter initialEntries={['/library/lib-home']}>
        <MobileBottomNav currentLibraryId="lib-home" />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('mobile-nav-libraries')).toHaveAttribute(
      'aria-current',
      'page',
    );

    fireEvent.click(screen.getByTestId('mobile-nav-scan'));
    expect(mockNavigate).toHaveBeenCalledWith('/library/lib-home/add?tab=scan');
  });
});
