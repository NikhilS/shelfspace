import React from 'react';
import {useLocation, useNavigate} from 'react-router-dom';
import {BookOpen, Library, ScanBarcode, Search} from 'lucide-react';
import {useAuth} from '../../stores/authStore';
import {useAppPermissions} from '../../hooks/useAppPermissions';
import {useEntityCacheStore} from '../../stores/entityCacheStore';
import {getAccessFromLibrary} from '../../lib/permissions';
import {prepareReturnFromLibraryTransition} from '../../lib/libraryTransition';
import {triggerHaptics} from '../../lib/utils';

export interface MobileBottomNavProps {
  currentLibraryId?: string;
}

export function MobileBottomNav({currentLibraryId}: MobileBottomNavProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const {user} = useAuth();
  const {isAdmin} = useAppPermissions();

  const currentLibrary = useEntityCacheStore(state =>
    currentLibraryId ? (state.librariesById[currentLibraryId] ?? null) : null,
  );
  const libraryAccess = getAccessFromLibrary(
    currentLibrary,
    user?.uid,
    user?.email,
  );
  const canEditCurrentLibrary = Boolean(
    currentLibraryId &&
    !currentLibraryId.startsWith('virtual_') &&
    (currentLibrary ? libraryAccess.canEdit : isAdmin),
  );

  const addBasePath = canEditCurrentLibrary
    ? `/library/${encodeURIComponent(currentLibraryId!)}/add`
    : '/reading/add';

  const searchParams = new URLSearchParams(location.search);
  const activeAddTab = searchParams.get('tab');
  const isAddRoute =
    location.pathname === '/reading/add' ||
    /^\/library\/[^/]+\/add$/.test(location.pathname);

  const isScanActive = isAddRoute && (!activeAddTab || activeAddTab === 'scan');
  const isSearchActive = isAddRoute && activeAddTab === 'search';
  const isLibrariesActive =
    !isAddRoute &&
    ((location.pathname === '/' && location.hash === '#libraries') ||
      location.pathname.startsWith('/library/'));
  const isReadingActive =
    location.pathname === '/' && location.hash !== '#libraries';

  const handleReadingTap = () => {
    triggerHaptics(10);
    if (currentLibraryId) {
      prepareReturnFromLibraryTransition();
    }
    if (location.pathname === '/' && location.hash !== '#libraries') {
      window.scrollTo({top: 0, behavior: 'smooth'});
      return;
    }
    void navigate('/');
  };

  const handleLibrariesTap = () => {
    triggerHaptics(10);
    if (location.pathname === '/') {
      const heading = document.getElementById('libraries-section-heading');
      if (heading) {
        heading.scrollIntoView({behavior: 'smooth', block: 'start'});
      }
      if (location.hash !== '#libraries') {
        void navigate('/#libraries', {replace: true});
      }
      return;
    }
    if (currentLibraryId) {
      prepareReturnFromLibraryTransition();
    }
    void navigate('/#libraries');
  };

  const handleScanTap = () => {
    triggerHaptics(10);
    void navigate(`${addBasePath}?tab=scan`);
  };

  const handleSearchTap = () => {
    triggerHaptics(10);
    void navigate(`${addBasePath}?tab=search`);
  };

  const items = [
    {
      id: 'reading',
      label: 'Reading',
      Icon: BookOpen,
      isActive: isReadingActive,
      onClick: handleReadingTap,
    },
    {
      id: 'libraries',
      label: 'Libraries',
      Icon: Library,
      isActive: isLibrariesActive,
      onClick: handleLibrariesTap,
    },
    {
      id: 'scan',
      label: 'Scan',
      Icon: ScanBarcode,
      isActive: isScanActive,
      onClick: handleScanTap,
    },
    {
      id: 'search',
      label: 'Search',
      Icon: Search,
      isActive: isSearchActive,
      onClick: handleSearchTap,
    },
  ];

  return (
    <nav
      aria-label="Mobile quick navigation"
      data-testid="mobile-bottom-nav"
      className="fixed bottom-0 left-0 right-0 z-30 sm:hidden bg-background/95 backdrop-blur-xl border-t border-outline-variant/60 pb-[env(safe-area-inset-bottom,0px)]"
    >
      <div className="grid grid-cols-4 items-center h-[52px] px-2 gap-1 max-w-md mx-auto">
        {items.map(({id, label, Icon, isActive, onClick}) => (
          <button
            key={id}
            type="button"
            onClick={onClick}
            aria-current={isActive ? 'page' : undefined}
            data-testid={`mobile-nav-${id}`}
            className={`flex flex-col items-center justify-center min-h-[44px] min-w-[44px] rounded-lg px-2 py-1 transition-colors cursor-pointer select-none ${
              isActive
                ? 'bg-surface-container text-primary font-semibold'
                : 'text-on-surface-variant hover:text-on-surface active:bg-surface-container-low'
            }`}
          >
            <Icon
              className="w-4 h-4 shrink-0"
              strokeWidth={isActive ? 2.25 : 1.85}
            />
            <span className="font-sans text-[10px] leading-tight tracking-tight mt-0.5 whitespace-nowrap">
              {label}
            </span>
          </button>
        ))}
      </div>
    </nav>
  );
}
