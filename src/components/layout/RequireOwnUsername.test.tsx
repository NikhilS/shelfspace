import {describe, expect, it, vi, beforeEach, type Mock} from 'vitest';
import {render, screen} from '@testing-library/react';
import {MemoryRouter, Route, Routes, useLocation} from 'react-router-dom';
import {RequireOwnUsername} from './RequireOwnUsername';
import {useAppPermissions} from '../../hooks/useAppPermissions';

vi.mock('../../hooks/useAppPermissions', () => ({
  useAppPermissions: vi.fn(),
}));

function PathEcho({label}: {label: string}) {
  const location = useLocation();
  return (
    <div data-testid="path-echo">
      {label}:{decodeURIComponent(location.pathname)}
    </div>
  );
}

describe('RequireOwnUsername', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders child routes when handle matches signed-in user exactly', () => {
    (useAppPermissions as unknown as Mock).mockReturnValue({
      username: 'josé',
      hasServerProfile: true,
      isLoadingPermissions: false,
    });

    render(
      <MemoryRouter initialEntries={[`/@${encodeURIComponent('josé')}/map`]}>
        <Routes>
          <Route path="/" element={<PathEcho label="root" />} />
          <Route path="/:handle" element={<RequireOwnUsername />}>
            <Route path="map" element={<PathEcho label="map" />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByTestId('path-echo')).toHaveTextContent('map:/@josé/map');
  });

  it('canonically redirects accent-folded or uppercase handle URLs to the claimed display handle', () => {
    (useAppPermissions as unknown as Mock).mockReturnValue({
      username: 'josé',
      hasServerProfile: true,
      isLoadingPermissions: false,
    });

    render(
      <MemoryRouter initialEntries={['/@JOSE/constellation']}>
        <Routes>
          <Route path="/" element={<PathEcho label="root" />} />
          <Route path="/:handle" element={<RequireOwnUsername />}>
            <Route
              path="constellation"
              element={<PathEcho label="constellation" />}
            />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByTestId('path-echo')).toHaveTextContent(
      'constellation:/@josé/constellation',
    );
  });

  it('redirects unknown non-@ paths and other users handles back to /', () => {
    (useAppPermissions as unknown as Mock).mockReturnValue({
      username: 'nikhil',
      hasServerProfile: true,
      isLoadingPermissions: false,
    });

    const {unmount} = render(
      <MemoryRouter initialEntries={['/@someone-else']}>
        <Routes>
          <Route path="/" element={<PathEcho label="root" />} />
          <Route path="/:handle" element={<RequireOwnUsername />}>
            <Route index element={<PathEcho label="owned" />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByTestId('path-echo')).toHaveTextContent('root:/');
    unmount();

    render(
      <MemoryRouter initialEntries={['/random-unknown-segment']}>
        <Routes>
          <Route path="/" element={<PathEcho label="root" />} />
          <Route path="/:handle" element={<RequireOwnUsername />}>
            <Route index element={<PathEcho label="owned" />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByTestId('path-echo')).toHaveTextContent('root:/');
  });
});
