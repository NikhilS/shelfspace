import React from 'react';
import {render, waitFor} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {describe, it, expect, vi, beforeEach} from 'vitest';
import {ShareTargetView} from './ShareTargetView';

const mockNavigate = vi.fn();

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...(actual as Record<string, unknown>),
    useNavigate: () => mockNavigate,
  };
});

vi.mock('../stores/authStore', () => ({
  useAuth: () => ({
    user: {uid: 'user-1', email: 'reader@example.com'},
  }),
}));

vi.mock('./dashboard/useLibraries', () => ({
  useLibraries: () => ({
    libraries: [
      {
        id: 'lib-1',
        name: 'Home Shelf',
        ownerId: 'user-1',
        callerRole: 'owner',
      },
    ],
    isLoading: false,
    createLibrary: vi.fn(),
    isSubmitting: false,
  }),
}));

describe('ShareTargetView', () => {
  beforeEach(() => {
    mockNavigate.mockReset();
  });

  it('routes shared book URL/text parameters straight into unified book search with extracted query', async () => {
    render(
      <MemoryRouter
        initialEntries={[
          '/share-target?title=Piranesi%20%7C%20Goodreads&url=https%3A%2F%2Fgoodreads.com%2Fbook%2Fshow%2F50202953',
        ]}
      >
        <ShareTargetView />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith(
        '/reading/add?tab=search&q=Piranesi',
        {replace: true},
      );
    });
  });
});
