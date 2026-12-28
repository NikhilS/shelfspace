import {describe, it, expect, vi} from 'vitest';
import {act, render} from '@testing-library/react';
import {App} from './App';

vi.mock('./stores/authStore', () => ({
  useAuthStore: Object.assign(() => ({user: null, isAuthReady: true}), {
    getState: () => ({_initialize: vi.fn()}),
    setState: vi.fn(),
  }),
  useAuth: () => ({user: null, isAuthReady: true}),
}));

describe('App', () => {
  it('renders without crashing', async () => {
    const {unmount} = render(<App />);
    expect(document.body).toBeInTheDocument();
    // Drain pending lazy chunk / React 19 microtask schedules before jsdom teardown
    await act(async () => {
      await new Promise<void>(resolve => {
        setTimeout(resolve, 0);
      });
    });
    unmount();
    await act(async () => {
      await Promise.resolve();
    });
  });
});
