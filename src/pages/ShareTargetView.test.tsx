import {render, screen, waitFor} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {describe, it, expect, vi, beforeEach} from 'vitest';
import {ShareTargetView} from './ShareTargetView';
import * as shareTargetStore from '../lib/shareTargetStore';

const mockNavigate = vi.fn();
const mockUseOnlineStatus = vi.fn(() => true);

vi.mock('../hooks/useOnlineStatus', () => ({
  useOnlineStatus: () => mockUseOnlineStatus(),
}));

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

vi.mock('./reading-room/useLibraries', () => ({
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
    mockUseOnlineStatus.mockReturnValue(true);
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

  it('preserves offline share payloads without consuming them and automatically resumes once back online', async () => {
    mockUseOnlineStatus.mockReturnValue(false);
    const consumeSpy = vi
      .spyOn(shareTargetStore, 'consumeIncomingSharePayload')
      .mockResolvedValue({
        title: 'The Left Hand of Darkness',
        text: 'ISBN 9780441478125',
        url: '',
        fileBlob: null,
        fileName: '',
        fileType: '',
        receivedAtMs: Date.now(),
      });

    try {
      const {rerender} = render(
        <MemoryRouter initialEntries={['/share-target?received=1']}>
          <ShareTargetView />
        </MemoryRouter>,
      );

      expect(
        screen.getByTestId('share-target-offline-saved'),
      ).toBeInTheDocument();
      expect(consumeSpy).not.toHaveBeenCalled();
      expect(mockNavigate).not.toHaveBeenCalled();

      // Reconnect -> automatically consumes the preserved payload and navigates
      mockUseOnlineStatus.mockReturnValue(true);
      rerender(
        <MemoryRouter initialEntries={['/share-target?received=1']}>
          <ShareTargetView />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(consumeSpy).toHaveBeenCalledTimes(1);
        expect(mockNavigate).toHaveBeenCalledWith(
          '/reading/add?tab=search&q=9780441478125',
          {replace: true},
        );
      });
    } finally {
      consumeSpy.mockRestore();
    }
  });
});
