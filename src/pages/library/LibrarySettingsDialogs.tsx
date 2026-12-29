import React from 'react';
import {z} from 'zod';
import {
  X,
  Share2,
  Settings,
  Trash2,
  Shield,
  Copy,
  Check,
  Clock,
  CheckCircle2,
  ArrowUpRight,
  Send,
  LogOut,
  Users,
  Mail,
} from 'lucide-react';
import {type Library} from '../../types';
import {trpc} from '../../lib/trpc';
import {useAppPermissions} from '../../hooks/useAppPermissions';
import {AdminAllowlistDialog} from '../../components/admin/AdminAllowlistDialog';
import {CollaboratorInviteCombobox} from '../../components/library/CollaboratorInviteCombobox';
import {toTitleCase} from '../../lib/utils';
import {toast} from 'sonner';
import {Dialog, DialogContent, DialogTitle} from '../../components/ui/dialog';
import {Button} from '../../components/ui/button';
import {Input} from '../../components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/ui/select';

export interface ShareInviteResult {
  email: string;
  role: 'editor' | 'viewer';
  allowlistStatus?: 'approved' | 'pending_approval';
}

interface LibrarySettingsDialogsProps {
  isSettingsOpen: boolean;
  setIsSettingsOpen: (open: boolean) => void;
  isAdvancedSettingsOpen: boolean;
  setIsAdvancedSettingsOpen: (open: boolean) => void;
  libraryToDelete: boolean;
  setLibraryToDelete: (toDelete: boolean) => void;
  library: Library;
  isOwner: boolean;
  canEdit: boolean;
  isAdmin?: boolean;
  addShareEmail: (
    email: string,
    role: 'editor' | 'viewer',
  ) => Promise<void | ShareInviteResult>;
  handleRemoveShare: (email: string) => void | Promise<void>;
  handleUpdateRole?: (
    email: string,
    role: 'editor' | 'viewer',
  ) => Promise<void>;
  handleLeaveLibrary?: () => Promise<void>;
  handleRenameLibrary?: (newName: string) => Promise<void>;
  handleDeleteLibrary: () => void;
  confirmDeleteLibrary: () => void;
}

const emailValidator = z
  .string()
  .trim()
  .email('Please enter a valid email address');

export function LibrarySettingsDialogs({
  isSettingsOpen,
  setIsSettingsOpen,
  isAdvancedSettingsOpen,
  setIsAdvancedSettingsOpen,
  libraryToDelete,
  setLibraryToDelete,
  library,
  isOwner,
  canEdit,
  isAdmin,
  addShareEmail,
  handleRemoveShare,
  handleUpdateRole,
  handleLeaveLibrary,
  handleRenameLibrary,
  handleDeleteLibrary,
  confirmDeleteLibrary,
}: LibrarySettingsDialogsProps) {
  const {isAdmin: hookIsAdmin} = useAppPermissions();
  const effectiveIsAdmin = isAdmin ?? hookIsAdmin;

  const [emailInput, setEmailInput] = React.useState('');
  const [selectedRole, setSelectedRole] = React.useState<'editor' | 'viewer'>(
    'viewer',
  );
  const [hasInteractedWithEmail, setHasInteractedWithEmail] =
    React.useState(false);
  const [isSharing, setIsSharing] = React.useState(false);
  const [copiedLink, setCopiedLink] = React.useState(false);
  const [copiedInviteMsg, setCopiedInviteMsg] = React.useState(false);
  const [lastInvited, setLastInvited] =
    React.useState<ShareInviteResult | null>(null);
  const [confirmRemoveEmail, setConfirmRemoveEmail] = React.useState<
    string | null
  >(null);
  const [busyCollaboratorEmail, setBusyCollaboratorEmail] = React.useState<
    string | null
  >(null);
  const [confirmingLeave, setConfirmingLeave] = React.useState(false);
  const [isLeaving, setIsLeaving] = React.useState(false);

  const [libraryNameInput, setLibraryNameInput] = React.useState(
    library.name || '',
  );
  const [isSavingName, setIsSavingName] = React.useState(false);
  const [isAllowlistDialogOpen, setIsAllowlistDialogOpen] =
    React.useState(false);
  const [allowlistTargetEmail, setAllowlistTargetEmail] = React.useState<
    string | null
  >(null);

  const handleOpenAllowlistDialog = (email?: string) => {
    setAllowlistTargetEmail(email || null);
    setIsAllowlistDialogOpen(true);
  };

  React.useEffect(() => {
    setLibraryNameInput(library.name || '');
  }, [library.name, isAdvancedSettingsOpen]);

  React.useEffect(() => {
    if (!isSettingsOpen) {
      setConfirmRemoveEmail(null);
      setConfirmingLeave(false);
      setHasInteractedWithEmail(false);
    }
  }, [isSettingsOpen]);

  const collaboratorsQuery = trpc.collaborators?.list?.useQuery
    ? trpc.collaborators.list.useQuery(
        {libraryId: library.id},
        {
          enabled: Boolean(isSettingsOpen && isOwner && library.id),
          staleTime: 1000 * 30,
        },
      )
    : undefined;

  const detailsByEmail = React.useMemo(() => {
    const map: Record<
      string,
      {
        allowlistStatus: 'approved' | 'pending_approval';
        inviteStatus?: 'pending' | 'active';
        displayName?: string;
        photoURL?: string;
      }
    > = {};
    for (const c of collaboratorsQuery?.data?.collaborators || []) {
      const candidate = c as {
        email: string;
        allowlistStatus?: 'approved' | 'pending_approval';
        inviteStatus?: 'pending' | 'active';
        displayName?: string;
        photoURL?: string;
      };
      map[candidate.email.toLowerCase()] = {
        allowlistStatus: candidate.allowlistStatus ?? 'approved',
        inviteStatus: candidate.inviteStatus,
        displayName: candidate.displayName,
        photoURL: candidate.photoURL,
      };
    }
    return map;
  }, [collaboratorsQuery?.data]);

  const parsedEmail = emailValidator.safeParse(emailInput);
  const isEmailValid = parsedEmail.success;
  const emailErrorMessage =
    hasInteractedWithEmail &&
    emailInput.trim().length > 0 &&
    !parsedEmail.success
      ? parsedEmail.error.issues[0]?.message ||
        'Please enter a valid email address'
      : undefined;

  const onShareSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setHasInteractedWithEmail(true);
    if (!parsedEmail.success) {
      return;
    }
    const cleanEmail = parsedEmail.data.toLowerCase();
    setIsSharing(true);
    try {
      const result = await addShareEmail(cleanEmail, selectedRole);
      setLastInvited(
        result ?? {
          email: cleanEmail,
          role: selectedRole,
        },
      );
      setEmailInput('');
      setHasInteractedWithEmail(false);
      void collaboratorsQuery?.refetch?.();
    } finally {
      setIsSharing(false);
    }
  };

  const getLibraryUrl = () =>
    `${window.location.origin}/library/${encodeURIComponent(library.id)}`;

  const handleCopyLibraryLink = async () => {
    try {
      await navigator.clipboard.writeText(getLibraryUrl());
      setCopiedLink(true);
      toast.success('Library link copied to clipboard');
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      toast.error('Failed to copy link');
    }
  };

  const buildInviteMessage = (target: ShareInviteResult) => {
    const shareUrl = getLibraryUrl();
    const roleVerb = target.role === 'editor' ? 'view and co-curate' : 'browse';
    const base = `I invited you (${target.email}) to ${roleVerb} my "${library.name}" bookshelf on book(ish): ${shareUrl}`;
    if (target.allowlistStatus === 'pending_approval') {
      return `${base} (Sign in with ${target.email} — your invite is queued for cohort activation.)`;
    }
    return base;
  };

  const handleSendInviteNote = async (target: ShareInviteResult) => {
    const message = buildInviteMessage(target);
    const shareUrl = getLibraryUrl();
    try {
      if (typeof navigator !== 'undefined' && navigator.share) {
        await navigator.share({
          title: `${library.name} on book(ish)`,
          text: message,
          url: shareUrl,
        });
        return;
      }
      await navigator.clipboard.writeText(message);
      setCopiedInviteMsg(true);
      toast.success('Invite message copied to clipboard');
      setTimeout(() => setCopiedInviteMsg(false), 2500);
    } catch {
      try {
        await navigator.clipboard.writeText(message);
        setCopiedInviteMsg(true);
        toast.success('Invite message copied to clipboard');
        setTimeout(() => setCopiedInviteMsg(false), 2500);
      } catch {
        toast.error('Could not share invite message');
      }
    }
  };

  const onRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = libraryNameInput.trim();
    if (!trimmed || trimmed === library.name || !handleRenameLibrary) {
      return;
    }
    setIsSavingName(true);
    try {
      await handleRenameLibrary(trimmed);
    } finally {
      setIsSavingName(false);
    }
  };

  const getRoleForEmail = (email: string) => {
    if (library.access && library.access[email]) {
      return library.access[email];
    }
    return 'viewer';
  };

  const sharedEmails = Object.keys(library.access || {}).filter(
    email => library.access?.[email] !== 'owner',
  );

  const callerSharedRole =
    library.callerRole === 'editor' ? 'editor' : 'viewer';

  return (
    <>
      <Dialog
        open={isSettingsOpen && isOwner}
        onOpenChange={open => !open && setIsSettingsOpen(false)}
      >
        <DialogContent
          showCloseButton={false}
          className="w-full max-w-md bg-surface p-6 sm:p-8 rounded-[28px] shadow-xl border border-outline-variant/40 gap-0"
        >
          <div className="flex items-center justify-between mb-4">
            <DialogTitle className="text-xl sm:text-2xl font-display font-semibold flex items-center gap-3 text-on-surface">
              <div className="w-10 h-10 bg-surface-container rounded-full flex items-center justify-center text-primary border border-outline-variant/40 shrink-0">
                <Share2 size={18} />
              </div>
              <span>Share Library</span>
            </DialogTitle>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void handleCopyLibraryLink()}
                className="h-9 px-3 rounded-xl text-xs font-medium gap-1.5"
                title="Copy direct link (accessible to invited collaborators)"
              >
                {copiedLink ? (
                  <Check size={14} className="text-success" />
                ) : (
                  <Copy size={14} />
                )}
                <span>{copiedLink ? 'Copied' : 'Copy Link'}</span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => setIsSettingsOpen(false)}
                className="p-2.5 text-on-surface-variant hover:bg-surface-container rounded-full transition-colors h-10 w-10 min-w-[44px] min-h-[44px]"
                aria-label="Close dialog"
              >
                <X size={20} />
              </Button>
            </div>
          </div>

          <p className="text-xs text-on-surface-variant mb-4 leading-relaxed">
            Only invited readers can open this library link.{' '}
            {effectiveIsAdmin
              ? 'New readers you invite are admitted automatically.'
              : 'New readers outside the archive are queued for admin approval.'}
          </p>

          <div>
            <form
              onSubmit={e => void onShareSubmit(e)}
              className="flex flex-col gap-2 mb-4"
            >
              <div className="flex gap-2 items-start">
                <CollaboratorInviteCombobox
                  libraryId={library.id}
                  value={emailInput}
                  onChange={setEmailInput}
                  onBlur={() => {
                    if (emailInput.trim().length > 0) {
                      setHasInteractedWithEmail(true);
                    }
                  }}
                  disabled={isSharing}
                  enabled={isSettingsOpen && isOwner}
                  errorMessage={emailErrorMessage}
                  hasInteracted={hasInteractedWithEmail}
                />

                <Select
                  value={selectedRole}
                  onValueChange={val =>
                    setSelectedRole(val as 'editor' | 'viewer')
                  }
                >
                  <SelectTrigger
                    aria-label="Collaborator role"
                    className="w-[108px] bg-surface-container border-outline-variant/50 rounded-xl px-3 py-2 text-sm text-on-surface h-10 shrink-0"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="viewer">Viewer</SelectItem>
                    <SelectItem value="editor">Editor</SelectItem>
                  </SelectContent>
                </Select>

                <Button
                  type="submit"
                  disabled={!isEmailValid || isSharing}
                  className="shrink-0 px-3.5 h-10 rounded-xl"
                >
                  {isSharing ? 'Inviting…' : 'Invite'}
                </Button>
              </div>

              {emailErrorMessage ? (
                <p role="alert" className="text-xs text-error">
                  {emailErrorMessage}
                </p>
              ) : (
                <p className="text-[11px] text-on-surface-variant">
                  {selectedRole === 'editor'
                    ? 'Editor: Can add, edit, stage, and organize books in this library.'
                    : 'Viewer: Can browse books, track personal reading status, and write reviews.'}
                </p>
              )}
            </form>

            {lastInvited && (
              <div
                data-testid="post-invite-share-banner"
                className="mb-5 p-3 rounded-xl bg-primary/5 border border-primary/25 flex items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-sans font-semibold text-on-surface truncate">
                    Invited {lastInvited.email} as{' '}
                    {toTitleCase(lastInvited.role)}
                  </div>
                  <div className="text-[11px] text-on-surface-variant">
                    Let them know with a direct link to this shelf.
                  </div>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handleSendInviteNote(lastInvited)}
                  className="h-8 px-2.5 rounded-lg text-xs font-semibold gap-1.5 shrink-0 bg-surface"
                >
                  {copiedInviteMsg ? (
                    <Check size={13} className="text-success" />
                  ) : (
                    <Send size={13} />
                  )}
                  <span>{copiedInviteMsg ? 'Copied' : 'Send Note'}</span>
                </Button>
              </div>
            )}

            <div className="flex items-center justify-between mb-2.5">
              <h4 className="text-xs font-mono font-semibold text-on-surface-variant uppercase tracking-wider">
                Current Access ({sharedEmails.length + 1})
              </h4>
            </div>

            <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1 custom-scrollbar pb-2">
              <div className="flex items-center justify-between bg-surface-container/50 border border-outline-variant/30 px-3.5 py-2.5 rounded-xl text-sm">
                <span className="truncate mr-3 font-medium text-on-surface flex items-center gap-2.5">
                  <div className="w-7 h-7 rounded-full bg-primary/10 text-primary flex items-center justify-center shrink-0">
                    <Shield size={14} />
                  </div>
                  <span className="truncate">{library.ownerName}</span>
                </span>
                <span className="text-xs bg-primary/10 text-primary px-2.5 py-0.5 rounded-full font-medium shrink-0">
                  Owner
                </span>
              </div>

              {sharedEmails.map(email => {
                const lower = email.toLowerCase();
                const detail = detailsByEmail[lower];
                const allowlistStatus = detail?.allowlistStatus;
                const inviteStatus = detail?.inviteStatus;
                const displayName = detail?.displayName;
                const photoURL = detail?.photoURL;
                const isBusy = busyCollaboratorEmail === lower;
                const isConfirmingRemove = confirmRemoveEmail === lower;

                return (
                  <div
                    key={email}
                    className="flex items-center justify-between bg-surface-container border border-outline-variant/50 px-3.5 py-2.5 rounded-xl text-sm group hover:border-outline-variant transition-colors gap-2.5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <div className="w-7 h-7 rounded-full bg-surface border border-outline-variant/60 flex items-center justify-center overflow-hidden shrink-0 text-xs font-semibold text-primary">
                        {photoURL ? (
                          <img
                            src={photoURL}
                            alt=""
                            className="w-full h-full object-cover"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          (displayName?.[0] || email[0] || 'R').toUpperCase()
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        {displayName ? (
                          <>
                            <div className="truncate font-medium text-on-surface leading-tight">
                              {displayName}
                            </div>
                            <div className="truncate text-[11px] text-on-surface-variant leading-tight">
                              {email}
                            </div>
                          </>
                        ) : (
                          <div className="truncate font-medium text-on-surface">
                            {email}
                          </div>
                        )}

                        {allowlistStatus === 'pending_approval' ? (
                          <div className="flex items-center gap-2 flex-wrap mt-0.5">
                            <div className="inline-flex items-center gap-1 text-[11px] text-warning">
                              <Clock size={11} />
                              <span>Pending Admin Approval</span>
                            </div>
                            {effectiveIsAdmin && (
                              <button
                                type="button"
                                onClick={() => handleOpenAllowlistDialog(email)}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline cursor-pointer"
                                title="Open Admin Allowlist to approve this user"
                                aria-label={`Open Admin Allowlist for ${email}`}
                              >
                                <Shield size={11} />
                                <span>Manage Allowlist</span>
                                <ArrowUpRight size={11} />
                              </button>
                            )}
                          </div>
                        ) : inviteStatus === 'pending' ? (
                          <div className="inline-flex items-center gap-1 text-[11px] text-tertiary mt-0.5">
                            <Mail size={11} />
                            <span>Invite Sent · Awaiting Acceptance</span>
                          </div>
                        ) : allowlistStatus === 'approved' ? (
                          <div className="inline-flex items-center gap-1 text-[11px] text-success mt-0.5">
                            <CheckCircle2 size={11} />
                            <span>Active</span>
                          </div>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {isConfirmingRemove ? (
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            variant="destructive"
                            size="sm"
                            disabled={isBusy}
                            onClick={() => {
                              setBusyCollaboratorEmail(lower);
                              void Promise.resolve(
                                handleRemoveShare(email),
                              ).finally(() => {
                                setBusyCollaboratorEmail(null);
                                setConfirmRemoveEmail(null);
                              });
                            }}
                            className="h-7 px-2.5 text-xs rounded-lg"
                          >
                            Remove
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={isBusy}
                            onClick={() => setConfirmRemoveEmail(null)}
                            className="h-7 px-2 text-xs rounded-lg"
                          >
                            Cancel
                          </Button>
                        </div>
                      ) : (
                        <>
                          <Select
                            disabled={isBusy}
                            value={getRoleForEmail(email)}
                            onValueChange={val => {
                              if (!handleUpdateRole) {
                                return;
                              }
                              setBusyCollaboratorEmail(lower);
                              void handleUpdateRole(
                                email,
                                val as 'editor' | 'viewer',
                              ).finally(() => {
                                setBusyCollaboratorEmail(null);
                              });
                            }}
                          >
                            <SelectTrigger
                              aria-label={`Role for ${email}`}
                              className="h-8 w-[96px] border-none bg-transparent text-xs text-on-surface-variant focus:outline-none focus:ring-0"
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="viewer">Viewer</SelectItem>
                              <SelectItem value="editor">Editor</SelectItem>
                            </SelectContent>
                          </Select>

                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            disabled={isBusy}
                            onClick={() => setConfirmRemoveEmail(lower)}
                            className="text-on-surface-variant hover:text-error h-8 w-8 p-1.5 rounded-md hover:bg-error-container transition-colors"
                            title="Remove access"
                            aria-label={`Remove access for ${email}`}
                          >
                            <X size={16} />
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={isSettingsOpen && !isOwner}
        onOpenChange={open => !open && setIsSettingsOpen(false)}
      >
        <DialogContent
          showCloseButton={false}
          className="w-full max-w-md bg-surface p-6 sm:p-8 rounded-[28px] shadow-xl border border-outline-variant/40 gap-0"
        >
          <div className="flex items-center justify-between mb-5">
            <DialogTitle className="text-xl sm:text-2xl font-display font-semibold flex items-center gap-3 text-on-surface">
              <div className="w-10 h-10 bg-surface-container rounded-full flex items-center justify-center text-primary border border-outline-variant/40 shrink-0">
                <Users size={18} />
              </div>
              <span>Shared Library</span>
            </DialogTitle>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setIsSettingsOpen(false)}
              className="p-2.5 text-on-surface-variant hover:bg-surface-container rounded-full transition-colors h-10 w-10 min-w-[44px] min-h-[44px]"
              aria-label="Close dialog"
            >
              <X size={20} />
            </Button>
          </div>

          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-surface-container-low border border-outline-variant/50 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-mono uppercase tracking-wider text-on-surface-variant">
                  Curated By
                </span>
                <span className="text-sm font-sans font-semibold text-on-surface">
                  {library.ownerName || 'Curator'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-mono uppercase tracking-wider text-on-surface-variant">
                  Your Access
                </span>
                <span className="text-xs bg-primary/10 text-primary px-2.5 py-0.5 rounded-full font-semibold">
                  {toTitleCase(callerSharedRole)}
                </span>
              </div>
              <p className="text-xs text-on-surface-variant pt-1 leading-relaxed">
                {callerSharedRole === 'editor'
                  ? 'You can add, edit, stage, and organize books in this shared collection, as well as track your own personal reading status.'
                  : 'You have read-only access to browse this shelf, track your own personal reading status, and write book reviews.'}
              </p>
            </div>

            <Button
              type="button"
              variant="outline"
              onClick={() => void handleCopyLibraryLink()}
              className="w-full justify-center gap-2 rounded-xl h-10 text-xs font-semibold"
            >
              {copiedLink ? (
                <Check size={15} className="text-success" />
              ) : (
                <Copy size={15} />
              )}
              <span>{copiedLink ? 'Link Copied' : 'Copy Library Link'}</span>
            </Button>

            {handleLeaveLibrary && (
              <div className="pt-4 border-t border-outline-variant/40">
                {confirmingLeave ? (
                  <div className="p-3.5 rounded-xl bg-error/5 border border-error/25 space-y-3">
                    <p className="text-xs text-on-surface leading-relaxed">
                      Leave <strong>{library.name}</strong>? It will be removed
                      from your libraries and recommendations, while your own
                      reading history stays intact.
                    </p>
                    <div className="flex items-center justify-end gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isLeaving}
                        onClick={() => setConfirmingLeave(false)}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        disabled={isLeaving}
                        onClick={() => {
                          setIsLeaving(true);
                          void handleLeaveLibrary().finally(() => {
                            setIsLeaving(false);
                            setConfirmingLeave(false);
                            setIsSettingsOpen(false);
                          });
                        }}
                      >
                        {isLeaving ? 'Leaving…' : 'Confirm Leave'}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setConfirmingLeave(true)}
                    className="w-full justify-center gap-2 rounded-xl h-10 text-xs font-semibold text-error hover:text-error hover:bg-error/10 border-outline-variant/50"
                  >
                    <LogOut size={15} />
                    <span>Leave Shared Library</span>
                  </Button>
                )}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {effectiveIsAdmin && (
        <AdminAllowlistDialog
          isOpen={isAllowlistDialogOpen}
          onClose={() => setIsAllowlistDialogOpen(false)}
          initialEmail={allowlistTargetEmail}
          onAllowlistUpdated={() => {
            void collaboratorsQuery?.refetch?.();
          }}
        />
      )}

      <Dialog
        open={isAdvancedSettingsOpen && canEdit}
        onOpenChange={open => !open && setIsAdvancedSettingsOpen(false)}
      >
        <DialogContent
          showCloseButton={false}
          className="w-full max-w-md bg-surface p-8 rounded-[32px] shadow-xl border border-outline-variant/30 gap-0"
        >
          <div className="flex items-center justify-between mb-8">
            <DialogTitle className="text-2xl font-sans font-bold flex items-center gap-3 text-on-surface">
              <div className="w-10 h-10 bg-surface-container rounded-full flex items-center justify-center text-primary border border-outline-variant/30">
                <Settings size={20} />
              </div>
              Library Settings
            </DialogTitle>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setIsAdvancedSettingsOpen(false)}
              className="p-2.5 text-on-surface-variant hover:bg-surface-container rounded-full transition-colors h-10 w-10 min-w-[44px] min-h-[44px]"
              aria-label="Close dialog"
            >
              <X size={20} />
            </Button>
          </div>

          {canEdit && handleRenameLibrary && (
            <form
              onSubmit={e => void onRenameSubmit(e)}
              className={isOwner ? 'mb-8' : 'mb-2'}
            >
              <h4 className="text-sm font-medium text-on-surface-variant mb-3 uppercase tracking-wider">
                Collection Name
              </h4>
              <div className="flex gap-2">
                <Input
                  type="text"
                  value={libraryNameInput}
                  onChange={e => setLibraryNameInput(e.target.value)}
                  maxLength={120}
                  placeholder="Library name"
                  className="flex-1 bg-surface-container border-outline-variant/50 rounded-xl px-3 py-2 text-sm text-on-surface"
                />
                <Button
                  type="submit"
                  disabled={
                    isSavingName ||
                    !libraryNameInput.trim() ||
                    libraryNameInput.trim() === library.name
                  }
                  className="shrink-0"
                >
                  {isSavingName ? 'Saving...' : 'Save'}
                </Button>
              </div>
            </form>
          )}

          {isOwner && (
            <div className="pt-8 border-t border-outline-variant/30">
              <h4 className="text-sm font-medium text-error mb-4 uppercase tracking-wider">
                Danger Zone
              </h4>
              <Button
                variant="destructive"
                onClick={handleDeleteLibrary}
                className="w-full flex items-center justify-center gap-2"
              >
                <Trash2 size={18} /> Delete Library
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={libraryToDelete}
        onOpenChange={open => !open && setLibraryToDelete(false)}
      >
        <DialogContent
          showCloseButton={false}
          className="bg-surface rounded-[32px] p-8 max-w-md w-full shadow-xl border border-outline-variant/30 gap-0"
        >
          <div className="flex items-center justify-between mb-8">
            <DialogTitle className="text-2xl font-sans font-bold flex items-center gap-3 text-on-surface tracking-tight">
              <div className="w-10 h-10 bg-error-container rounded-full flex items-center justify-center text-error border border-error-container/50">
                <Trash2 size={20} />
              </div>
              Delete Library
            </DialogTitle>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setLibraryToDelete(false)}
              className="p-2.5 text-on-surface-variant hover:bg-surface-container rounded-full transition-colors h-10 w-10 min-w-[44px] min-h-[44px]"
              aria-label="Close dialog"
            >
              <X size={20} />
            </Button>
          </div>

          <div className="mb-8">
            <p className="text-on-surface-variant text-sm leading-relaxed text-left">
              Are you sure you want to delete this entire library? This action
              cannot be undone and all books will be lost.
            </p>
          </div>

          <div className="flex justify-end gap-2 mt-4">
            <Button variant="outline" onClick={() => setLibraryToDelete(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={confirmDeleteLibrary}>
              Delete Library
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
