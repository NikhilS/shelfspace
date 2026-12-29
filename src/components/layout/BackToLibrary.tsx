import {Link} from 'react-router-dom';
import {ArrowLeft} from 'lucide-react';
import {useAppStore} from '../../stores/appStore';
import {useEntityCacheStore} from '../../stores/entityCacheStore';
import {useAuth} from '../../stores/authStore';
import {getLibraryPath, getReadingRoomPath} from '../../lib/routes';
import {Button} from '../ui/button';

export interface BackToLibraryProps {
  libraryId?: string;
  mode?: 'library' | 'reading';
  customTo?: string;
  label?: string;
  className?: string;
  onClick?: () => void;
  'aria-label'?: string;
}

/**
 * Standardized, accessible "Back to Library" navigation control.
 * Ensures consistent touch targets (>= 44px on mobile), hover micro-interactions,
 * and aesthetic alignment across all library sub-views.
 */
export function BackToLibrary({
  libraryId,
  mode,
  customTo,
  label,
  className = '',
  onClick,
  'aria-label': ariaLabel,
}: BackToLibraryProps) {
  const {user} = useAuth() ?? {};
  const username = useAppStore(state => state.claimedUsername);
  const cachedLibrary = useEntityCacheStore(state =>
    libraryId ? state.librariesById[libraryId] : undefined,
  );
  const isOwnedLib = Boolean(
    cachedLibrary?.isOwner ||
    (user?.uid && cachedLibrary?.ownerId === user.uid),
  );
  const isVirtual =
    mode === 'reading' || Boolean(libraryId?.startsWith('virtual_'));
  const targetUrl =
    customTo ||
    (libraryId && !isVirtual
      ? getLibraryPath(libraryId, {username, isOwned: isOwnedLib})
      : getReadingRoomPath(username));
  const resolvedLabel =
    label ||
    (targetUrl === '/' ||
    targetUrl === getReadingRoomPath(username) ||
    isVirtual
      ? 'Back to Reading Room'
      : 'Back to Library');

  const baseClasses = `group inline-flex items-center gap-2 min-h-[44px] px-3 py-1.5 -ml-3 rounded-full text-xs sm:text-sm font-sans font-medium text-on-surface-variant hover:text-primary active:text-primary hover:bg-surface-container-high/60 active:bg-surface-container-highest transition-all duration-150 border border-transparent hover:border-outline-variant/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-1 cursor-pointer select-none ${className}`;

  if (onClick && !customTo && !libraryId) {
    return (
      <Button
        type="button"
        variant="ghost"
        onClick={onClick}
        className={baseClasses}
        aria-label={ariaLabel || resolvedLabel}
      >
        <ArrowLeft className="w-4 h-4 text-on-surface-variant group-hover:text-primary group-hover:-translate-x-1 transition-transform duration-150 shrink-0" />
        <span className="truncate">{resolvedLabel}</span>
      </Button>
    );
  }

  return (
    <Link
      to={targetUrl}
      onClick={onClick}
      className={baseClasses}
      aria-label={ariaLabel || resolvedLabel}
    >
      <ArrowLeft className="w-4 h-4 text-on-surface-variant group-hover:text-primary group-hover:-translate-x-1 transition-transform duration-150 shrink-0" />
      <span className="truncate">{resolvedLabel}</span>
    </Link>
  );
}
