import React, {useEffect, useState} from 'react';
import {useNavigate, useLocation} from 'react-router-dom';
import {motion} from 'motion/react';
import {
  User as UserIcon,
  LogOut,
  Shield,
  Sun,
  Moon,
  Monitor,
  Share2,
  Settings,
  Download,
  Copy,
  Check,
  Bug,
  ArrowUpRight,
  Users,
  Smartphone,
  Bell,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import {Button} from '@/components/ui/button';
import {useAuth} from '../../stores/authStore';
import {useAppStore, type ThemeMode} from '../../stores/appStore';
import {useAppPermissions} from '../../hooks/useAppPermissions';
import {useDebug} from '../../stores/debugStore';
import {useEntityCacheStore} from '../../stores/entityCacheStore';
import {prefersReducedMotion} from '../../stores/coverTransitionStore';
import {getAccessFromLibrary} from '../../lib/permissions';
import {toTitleCase} from '../../lib/utils';
import {usePwaInstall} from '../../hooks/usePwaInstall';
import {
  enableEnrichmentNotifications,
  getEnrichmentNotificationPermission,
  isEnrichmentNotificationEnabled,
  isEnrichmentNotificationSupported,
  setEnrichmentNotificationEnabled,
  subscribeEnrichmentNotificationPref,
} from '../../lib/enrichmentNotifications';
import {toast} from 'sonner';

export interface UserProfileDialogProps {
  isOpen: boolean;
  onClose: () => void;
  currentLibraryId?: string;
  onOpenExport?: () => void;
}

const APPEARANCE_OPTIONS: Array<{
  id: ThemeMode;
  label: string;
  Icon: typeof Sun;
}> = [
  {id: 'light', label: 'Light', Icon: Sun},
  {id: 'dark', label: 'Dark', Icon: Moon},
  {id: 'system', label: 'System', Icon: Monitor},
];

const APPEARANCE_TAB_SPRING = {
  type: 'spring' as const,
  stiffness: 500,
  damping: 38,
};

export function UserProfileDialog({
  isOpen,
  onClose,
  currentLibraryId,
  onOpenExport,
}: UserProfileDialogProps) {
  const {user, logOut} = useAuth();
  const {isAdmin} = useAppPermissions();
  const {theme, setTheme} = useAppStore();
  const {isDebugMode, toggleDebugMode} = useDebug();
  const hasDebugAccess = isAdmin || isDebugMode;
  const navigate = useNavigate();
  const location = useLocation();
  const [copiedAppLink, setCopiedAppLink] = useState(false);
  const [copiedLibraryLink, setCopiedLibraryLink] = useState(false);
  const {isInstallable, isInstalled, isIos, install} = usePwaInstall();
  const [showIosInstallSteps, setShowIosInstallSteps] = useState(false);
  const notificationsSupported = isEnrichmentNotificationSupported();
  const [notificationsEnabled, setNotificationsEnabled] = useState(() =>
    isEnrichmentNotificationEnabled(),
  );
  const [notificationPermission, setNotificationPermission] = useState(() =>
    getEnrichmentNotificationPermission(),
  );

  useEffect(() => {
    setNotificationsEnabled(isEnrichmentNotificationEnabled());
    setNotificationPermission(getEnrichmentNotificationPermission());
    return subscribeEnrichmentNotificationPref(() => {
      setNotificationsEnabled(isEnrichmentNotificationEnabled());
      setNotificationPermission(getEnrichmentNotificationPermission());
    });
  }, [isOpen]);

  const currentLibrary = useEntityCacheStore(state =>
    currentLibraryId ? (state.librariesById[currentLibraryId] ?? null) : null,
  );
  const libraryAccess = getAccessFromLibrary(
    currentLibrary,
    user?.uid,
    user?.email,
  );

  // When library metadata is hydrated, tailor actions strictly to caller permissions;
  // if unhydrated yet, admins retain owner/editor affordances while readers get Copy Link.
  const canShareCollaborators = currentLibrary
    ? libraryAccess.isOwner
    : Boolean(isAdmin);
  const canOpenLibrarySettings = currentLibrary
    ? libraryAccess.canEdit
    : Boolean(isAdmin);

  const handleShareApp = async () => {
    try {
      const shareUrl = window.location.origin;
      if (navigator.share) {
        await navigator.share({
          title: 'book(ish) — Shelves & Reading Life',
          text: 'Catalog your physical bookshelves and track your reading life in one place',
          url: shareUrl,
        });
      } else {
        await navigator.clipboard.writeText(shareUrl);
        setCopiedAppLink(true);
        toast.success('App link copied to clipboard');
        setTimeout(() => setCopiedAppLink(false), 2000);
      }
    } catch {
      toast.error('Could not share link');
    }
  };

  const handleCopyLibraryLink = async () => {
    if (!currentLibraryId) {
      return;
    }
    try {
      const libraryUrl = `${window.location.origin}/library/${currentLibraryId}`;
      await navigator.clipboard.writeText(libraryUrl);
      setCopiedLibraryLink(true);
      toast.success('Library link copied to clipboard');
      setTimeout(() => setCopiedLibraryLink(false), 2000);
    } catch {
      toast.error('Could not copy library link');
    }
  };

  const handleShareCollaborators = () => {
    if (!currentLibraryId) {
      return;
    }
    onClose();
    void navigate(`/library/${currentLibraryId}?share=true`);
  };

  const handleLibrarySettings = () => {
    if (!currentLibraryId) {
      return;
    }
    onClose();
    void navigate(`/library/${currentLibraryId}?settings=true`);
  };

  const handleOpenExport = () => {
    onClose();
    onOpenExport?.();
  };

  const handleAdmin = () => {
    onClose();
    void navigate('/admin');
  };

  const handleToggleDebugHud = () => {
    toggleDebugMode();
    toast.success(
      isDebugMode ? 'Diagnostics disabled' : 'Diagnostics pill enabled',
    );
  };

  const handleLogOut = async () => {
    onClose();
    await logOut();
  };

  const handleInstallClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) {
        toast.success('book(ish) installed on your device');
      }
      return;
    }
    if (isIos) {
      setShowIosInstallSteps(prev => !prev);
    }
  };

  const handleToggleCompletionAlerts = async () => {
    if (notificationsEnabled) {
      setEnrichmentNotificationEnabled(false);
      toast.info('Background shelf alerts turned off');
      return;
    }
    const res = await enableEnrichmentNotifications();
    setNotificationPermission(res.permission);
    if (res.granted) {
      toast.success(
        'You will be notified if a shelf update finishes in the background',
      );
    } else if (res.permission === 'denied') {
      toast.error('Notifications are blocked in your browser site settings.');
    }
  };

  const reducedMotion = prefersReducedMotion();
  const formattedLibraryName = currentLibrary?.name
    ? toTitleCase(currentLibrary.name)
    : null;

  return (
    <Dialog open={isOpen} onOpenChange={open => !open && onClose()}>
      <DialogContent
        className="w-full sm:max-w-md p-0 overflow-hidden bg-surface border border-outline-variant/50 shadow-elevation-3 rounded-t-2xl sm:rounded-2xl max-sm:p-0 max-sm:gap-0 max-sm:max-h-[90dvh] flex flex-col"
        onOpenAutoFocus={e => e.preventDefault()}
      >
        {/* Compact Identity Header — Zero-Pill Metadata */}
        <DialogHeader className="px-4 sm:px-6 pt-4 sm:pt-5 pb-3.5 sm:pb-4 border-b border-outline-variant/40 bg-surface-container-lowest shrink-0 pr-12 sm:pr-12 text-left">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-surface-container flex items-center justify-center text-primary font-sans font-bold text-base overflow-hidden border border-outline-variant/50 shrink-0 shadow-2xs">
              {user?.photoURL ? (
                <img
                  src={user.photoURL}
                  alt="Profile"
                  className="w-full h-full object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                user?.email?.[0]?.toUpperCase() || (
                  <UserIcon className="w-5 h-5" />
                )
              )}
            </div>
            <div className="min-w-0 flex-1">
              <DialogTitle className="font-serif text-base sm:text-lg font-semibold tracking-tight text-on-surface truncate leading-tight">
                {user?.displayName || 'Curator'}
              </DialogTitle>
              <DialogDescription className="font-sans text-xs text-on-surface-variant flex items-center gap-1.5 truncate mt-0.5">
                <span
                  className={
                    isAdmin ? 'text-primary font-semibold shrink-0' : 'shrink-0'
                  }
                >
                  {isAdmin ? 'Administrator' : 'Curator'}
                </span>
                <span aria-hidden="true" className="shrink-0">
                  ·
                </span>
                <span className="truncate">{user?.email || 'Signed in'}</span>
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto overflow-x-hidden p-4 sm:p-5 space-y-4 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))]">
          {/* Section 1: Contextual Current Library Actions (only when viewing a shelf) */}
          {currentLibraryId && (
            <section aria-label="Current Library">
              <div className="metadata-eyebrow text-on-surface-variant mb-1.5 flex items-center gap-1.5 min-w-0">
                <span className="shrink-0">Current Library</span>
                {formattedLibraryName && (
                  <>
                    <span aria-hidden="true" className="shrink-0">
                      ·
                    </span>
                    <span className="truncate text-tertiary">
                      {formattedLibraryName}
                    </span>
                  </>
                )}
              </div>
              <div className="space-y-0.5">
                {canShareCollaborators ? (
                  <button
                    type="button"
                    onClick={handleShareCollaborators}
                    className="w-full flex items-center justify-between p-2.5 rounded-lg text-left hover:bg-surface-container-low active:bg-surface-container text-on-surface transition-colors min-h-[44px] cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-surface-container flex items-center justify-center text-primary shrink-0">
                        <Users className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-sans font-medium text-on-surface">
                          Share &amp; Collaborators
                        </div>
                        <div className="text-xs text-on-surface-variant truncate">
                          Invite readers and manage permissions
                        </div>
                      </div>
                    </div>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleCopyLibraryLink()}
                    className="w-full flex items-center justify-between p-2.5 rounded-lg text-left hover:bg-surface-container-low active:bg-surface-container text-on-surface transition-colors min-h-[44px] cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-surface-container flex items-center justify-center text-primary shrink-0">
                        <Copy className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-sans font-medium text-on-surface">
                          Copy Library Link
                        </div>
                        <div className="text-xs text-on-surface-variant truncate">
                          Copy a direct link to this shelf
                        </div>
                      </div>
                    </div>
                    {copiedLibraryLink && (
                      <Check className="w-4 h-4 text-primary shrink-0 ml-2" />
                    )}
                  </button>
                )}

                {canOpenLibrarySettings && (
                  <button
                    type="button"
                    onClick={handleLibrarySettings}
                    className="w-full flex items-center justify-between p-2.5 rounded-lg text-left hover:bg-surface-container-low active:bg-surface-container text-on-surface transition-colors min-h-[44px] cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-surface-container flex items-center justify-center text-on-surface-variant shrink-0">
                        <Settings className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-sans font-medium text-on-surface">
                          Library Settings
                        </div>
                        <div className="text-xs text-on-surface-variant truncate">
                          {canShareCollaborators
                            ? 'Rename collection or delete library'
                            : 'Rename collection'}
                        </div>
                      </div>
                    </div>
                  </button>
                )}
              </div>
            </section>
          )}

          {/* Section 2: Data & Preferences (Always Visible) */}
          <section
            aria-label="Data and Preferences"
            className={
              currentLibraryId
                ? 'pt-3.5 border-t border-outline-variant/40'
                : undefined
            }
          >
            <div className="metadata-eyebrow text-on-surface-variant mb-1.5">
              Data &amp; Preferences
            </div>
            <div className="space-y-0.5">
              <button
                type="button"
                onClick={handleOpenExport}
                className="w-full flex items-center justify-between p-2.5 rounded-lg text-left hover:bg-surface-container-low active:bg-surface-container text-on-surface transition-colors min-h-[44px] cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-surface-container flex items-center justify-center text-primary shrink-0">
                    <Download className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-sans font-medium text-on-surface">
                      Export Books &amp; Reading…
                    </div>
                    <div className="text-xs text-on-surface-variant truncate">
                      {currentLibraryId
                        ? `Preselected: ${formattedLibraryName || 'Current Library'} · CSV or JSON`
                        : 'Reading Room or any library · CSV or JSON'}
                    </div>
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => void handleShareApp()}
                className="w-full flex items-center justify-between p-2.5 rounded-lg text-left hover:bg-surface-container-low active:bg-surface-container text-on-surface transition-colors min-h-[44px] cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-surface-container flex items-center justify-center text-on-surface-variant shrink-0">
                    <Share2 className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-sans font-medium text-on-surface">
                      Share book(ish)
                    </div>
                    <div className="text-xs text-on-surface-variant truncate">
                      Share an invite link with fellow readers
                    </div>
                  </div>
                </div>
                {copiedAppLink && (
                  <Check className="w-4 h-4 text-primary shrink-0 ml-2" />
                )}
              </button>

              {!isInstalled && (isInstallable || isIos) && (
                <div>
                  <button
                    type="button"
                    onClick={() => void handleInstallClick()}
                    data-testid="profile-install-app-btn"
                    className="w-full flex items-center justify-between p-2.5 rounded-lg text-left hover:bg-surface-container-low active:bg-surface-container text-on-surface transition-colors min-h-[44px] cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-surface-container flex items-center justify-center text-primary shrink-0">
                        <Smartphone className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-sans font-medium text-on-surface">
                          Install on Device
                        </div>
                        <div className="text-xs text-on-surface-variant truncate">
                          {isInstallable
                            ? 'Add home screen app with quick scan shortcuts'
                            : 'Add book(ish) to your Home Screen'}
                        </div>
                      </div>
                    </div>
                  </button>
                  {showIosInstallSteps && isIos && !isInstallable && (
                    <div
                      data-testid="profile-ios-install-guide"
                      className="mx-2.5 mt-1 mb-2 p-3 rounded-lg bg-surface-container-low border border-outline-variant/50 text-xs font-sans text-on-surface-variant space-y-1"
                    >
                      <p className="font-semibold text-on-surface">
                        Install on iPhone or iPad
                      </p>
                      <p>
                        1. Tap the <strong>Share</strong> button in your Safari
                        toolbar.
                      </p>
                      <p>
                        2. Choose <strong>Add to Home Screen</strong>.
                      </p>
                    </div>
                  )}
                </div>
              )}

              {notificationsSupported && (
                <div className="w-full flex items-center justify-between gap-3 p-2.5 rounded-lg min-h-[44px]">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-surface-container flex items-center justify-center text-on-surface-variant shrink-0">
                      <Bell className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-sans font-medium text-on-surface">
                        Background Shelf Alerts
                      </div>
                      <div className="text-xs text-on-surface-variant truncate">
                        {notificationPermission === 'denied'
                          ? 'Blocked in browser site settings'
                          : 'Notify when background shelf updates finish'}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={notificationsEnabled}
                    aria-label="Background Shelf Alerts"
                    disabled={notificationPermission === 'denied'}
                    data-testid="profile-enrichment-alerts-switch"
                    onClick={() => void handleToggleCompletionAlerts()}
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                      notificationsEnabled
                        ? 'bg-primary border-primary'
                        : 'bg-surface-container-high border-outline-variant'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`inline-block h-3.5 w-3.5 rounded-full bg-surface shadow-2xs transition-transform duration-150 ${
                        notificationsEnabled
                          ? 'translate-x-4'
                          : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>
              )}
            </div>

            {/* Appearance Segmented Control */}
            <div className="mt-3 pt-1">
              <div className="text-xs font-sans font-medium text-on-surface-variant mb-1.5 px-0.5">
                Appearance
              </div>
              <div
                role="radiogroup"
                aria-label="Appearance theme"
                className="grid grid-cols-3 gap-1 bg-surface-container-low p-1 rounded-lg border border-outline-variant/40"
              >
                {APPEARANCE_OPTIONS.map(({id, label, Icon}) => {
                  const isActive = theme === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={isActive}
                      onClick={() => setTheme(id)}
                      className={`relative flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-md text-xs font-sans font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        isActive
                          ? 'text-primary font-semibold'
                          : 'text-on-surface-variant hover:text-on-surface'
                      }`}
                    >
                      {isActive &&
                        (reducedMotion ? (
                          <span
                            aria-hidden="true"
                            className="absolute inset-0 rounded-md bg-surface shadow-2xs border border-outline-variant/50"
                          />
                        ) : (
                          <motion.span
                            layoutId="profile-appearance-pill"
                            transition={APPEARANCE_TAB_SPRING}
                            aria-hidden="true"
                            className="absolute inset-0 rounded-md bg-surface shadow-2xs border border-outline-variant/50"
                          />
                        ))}
                      <Icon className="relative z-10 w-3.5 h-3.5 shrink-0" />
                      <span className="relative z-10 truncate">{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Footer Strip: Slim Single-Row Admin & Debug HUD + Sign Out */}
          <div className="pt-3 border-t border-outline-variant/40 space-y-3">
            {hasDebugAccess && (
              <div
                id="toggle-debug-console-card"
                className="flex items-center justify-between gap-3 min-h-[36px] px-1"
              >
                {isAdmin ? (
                  <button
                    type="button"
                    onClick={handleAdmin}
                    className={`inline-flex items-center gap-1.5 text-xs font-sans font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer py-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                      location.pathname === '/admin'
                        ? 'text-primary font-semibold'
                        : 'text-on-surface-variant hover:text-primary'
                    }`}
                  >
                    <Shield className="w-3.5 h-3.5 text-primary shrink-0" />
                    <span>Admin Dashboard</span>
                    <ArrowUpRight className="w-3 h-3 opacity-70 shrink-0" />
                  </button>
                ) : (
                  <span className="text-xs font-sans text-on-surface-variant whitespace-nowrap">
                    Diagnostics
                  </span>
                )}

                <div className="flex items-center gap-2 shrink-0">
                  <label
                    htmlFor="toggle-debug-console-btn"
                    className="inline-flex items-center gap-1.5 text-xs font-sans font-medium text-on-surface-variant cursor-pointer select-none whitespace-nowrap"
                  >
                    <Bug
                      className={`w-3.5 h-3.5 shrink-0 ${
                        isDebugMode
                          ? 'text-tertiary'
                          : 'text-on-surface-variant'
                      }`}
                    />
                    <span>Debug HUD</span>
                  </label>
                  <button
                    id="toggle-debug-console-btn"
                    type="button"
                    role="switch"
                    aria-checked={isDebugMode}
                    aria-label="Debug HUD"
                    title="Toggle Diagnostics Pill (Ctrl+Shift+D)"
                    onClick={handleToggleDebugHud}
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 cursor-pointer ${
                      isDebugMode
                        ? 'bg-tertiary border-tertiary'
                        : 'bg-surface-container-high border-outline-variant'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`inline-block h-3.5 w-3.5 rounded-full bg-surface shadow-2xs transition-transform duration-150 ${
                        isDebugMode ? 'translate-x-4' : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>
              </div>
            )}

            <Button
              type="button"
              variant="outline"
              onClick={() => void handleLogOut()}
              className="w-full flex items-center justify-center gap-2 min-h-[42px] text-error hover:text-error hover:bg-error/10 active:bg-error/15 border-outline-variant/50 rounded-lg font-sans font-semibold text-sm transition-colors"
            >
              <LogOut className="w-4 h-4" />
              <span>Sign Out</span>
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
