import React, {useState} from 'react';
import {Navigate, useSearchParams} from 'react-router-dom';
import {motion} from 'motion/react';
import {useAuth} from '../stores/authStore';
import {useAppPermissions} from '../hooks/useAppPermissions';
import {trpc} from '../lib/trpc';
import {Shield, X, PlusCircle, AlertTriangle, Sparkles} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {toast} from 'sonner';
import {BackToLibrary} from '../components/layout/BackToLibrary';
import {WaitlistManagement} from '../components/admin/WaitlistManagement';
import {LegacySchemaAuditCard} from '../components/admin/LegacySchemaAuditCard';
import {OauthClientManagerCard} from '../components/admin/OauthClientManagerCard';
import {PublicApiQuickstartCard} from '../components/admin/PublicApiQuickstartCard';
import {
  getTabAriaProps,
  getTabPanelAriaProps,
  handleTablistKeyDown,
} from '../lib/tablistA11y';

type AdminTabId = 'access' | 'api' | 'maintenance';

const ADMIN_TABS: ReadonlyArray<{id: AdminTabId; label: string}> = [
  {id: 'access', label: 'Readers & Access'},
  {id: 'api', label: 'Public API & OAuth'},
  {id: 'maintenance', label: 'Maintenance'},
];
const ADMIN_TAB_IDS: readonly AdminTabId[] = ADMIN_TABS.map(tab => tab.id);
const ADMIN_TAB_PREFIX = 'admin-dashboard';

function parseAdminTab(raw: string | null): AdminTabId {
  if (raw === 'api' || raw === 'maintenance') {
    return raw;
  }
  return 'access';
}

export function AdminDashboard() {
  const {user} = useAuth();
  const {isAdmin, isAppAllowed, isLoadingPermissions} = useAppPermissions();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = parseAdminTab(searchParams.get('tab'));

  const [newEmail, setNewEmail] = useState('');
  const [newUserAiPlan, setNewUserAiPlan] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [togglingAiEmail, setTogglingAiEmail] = useState<string | null>(null);

  const utils = trpc.useUtils();
  const {data, isLoading: loading} = trpc.auth.listAllowlist.useQuery(
    undefined,
    {
      enabled: Boolean(isAdmin && activeTab === 'access'),
    },
  );

  const users = data?.users || [];

  const addMutation = trpc.auth.addAllowlistUser.useMutation({
    onSuccess: () => {
      void utils.auth.listAllowlist.invalidate();
    },
  });

  const removeMutation = trpc.auth.removeAllowlistUser.useMutation({
    onSuccess: () => {
      void utils.auth.listAllowlist.invalidate();
    },
  });

  const updateAiPlanMutation = trpc.auth.updateAllowlistAiPlan.useMutation({
    onSuccess: () => {
      void utils.auth.listAllowlist.invalidate();
    },
  });

  if (isLoadingPermissions) {
    return (
      <div className="flex-grow flex items-center justify-center min-h-[50vh]">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
      </div>
    );
  }

  if (!isAdmin || !isAppAllowed) {
    return <Navigate to="/" replace />;
  }

  const handleSelectTab = (tabId: AdminTabId) => {
    const next = new URLSearchParams(searchParams);
    if (tabId === 'access') {
      next.delete('tab');
    } else {
      next.set('tab', tabId);
    }
    setSearchParams(next, {replace: true});
  };

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEmail.trim()) {
      return;
    }

    setIsSubmitting(true);
    const email = newEmail.trim().toLowerCase();

    try {
      await addMutation.mutateAsync({
        email,
        role: 'user',
        hasAiPlan: newUserAiPlan,
      });
      setNewEmail('');
      setNewUserAiPlan(false);
      toast.success(
        `Access granted for ${email}${newUserAiPlan ? ' (with AI Plan)' : ''}`,
      );
    } catch (error) {
      console.error('Failed to add user:', error);
      toast.error('Failed to add user');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleAiPlan = async (email: string, nextAiPlan: boolean) => {
    setTogglingAiEmail(email);
    try {
      await updateAiPlanMutation.mutateAsync({
        email,
        hasAiPlan: nextAiPlan,
      });
      toast.success(
        nextAiPlan
          ? `Enabled AI Plan for ${email}`
          : `Disabled AI Plan for ${email}`,
      );
    } catch (error) {
      console.error('Failed to update AI Plan:', error);
      toast.error('Failed to update AI Plan');
    } finally {
      setTogglingAiEmail(null);
    }
  };

  const handleRemoveUser = async (email: string) => {
    if (email === user?.email?.toLowerCase()) {
      toast.error('You cannot remove yourself from the allowlist');
      return;
    }

    try {
      await removeMutation.mutateAsync({email});
      toast.success('Access revoked');
    } catch (error) {
      console.error('Failed to remove user:', error);
      toast.error('Failed to remove user');
    }
  };

  return (
    <div className="flex-1 flex flex-col min-w-0">
      <div className="layout-page-content max-w-4xl mx-auto pt-8 sm:pt-12 pb-16">
        <BackToLibrary
          customTo="/"
          label="Back to Libraries"
          className="mb-6"
        />
        <div className="flex items-center gap-4 mb-6">
          <div className="w-16 h-16 bg-surface-container rounded-xl flex items-center justify-center text-primary shadow-sm border border-outline-variant/30 shrink-0">
            <Shield size={32} />
          </div>
          <div>
            <h1 className="layout-header-title mb-1 sm:mb-2">
              Admin Dashboard
            </h1>
            <p className="layout-header-subtitle">
              Manage reader onboarding, AI Plan quotas, OAuth 2.0 Staging API
              applications, and archive maintenance.
            </p>
          </div>
        </div>

        {/* Spring-Animated Workspace Tab Bar */}
        <div
          role="tablist"
          aria-label="Admin dashboard sections"
          className="inline-flex flex-wrap items-center gap-1 p-1 mb-8 rounded-xl bg-surface-container border border-outline-variant/40"
        >
          {ADMIN_TABS.map(tab => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                {...getTabAriaProps(ADMIN_TAB_PREFIX, tab.id, isActive)}
                onClick={() => handleSelectTab(tab.id)}
                onKeyDown={e =>
                  handleTablistKeyDown(
                    e,
                    ADMIN_TAB_IDS,
                    activeTab,
                    handleSelectTab,
                    {prefix: ADMIN_TAB_PREFIX},
                  )
                }
                className={`relative px-4 py-2 rounded-lg text-xs font-sans font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'text-on-surface'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                {isActive && (
                  <motion.span
                    layoutId="admin-dashboard-tab-pill"
                    transition={{type: 'spring', stiffness: 500, damping: 38}}
                    className="absolute inset-0 rounded-lg bg-surface-container-lowest shadow-xs border border-outline-variant/40"
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10">{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div {...getTabPanelAriaProps(ADMIN_TAB_PREFIX, activeTab)}>
          {activeTab === 'access' && (
            <div className="space-y-8">
              <WaitlistManagement />

              <div className="bg-surface-container-lowest rounded-2xl p-8 border border-outline-variant/30 architectural-shadow relative overflow-hidden">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-8 pb-6 border-b border-outline-variant/30">
                  <div>
                    <h2 className="section-heading">Authorized Users</h2>
                    <p className="text-xs text-on-surface-variant mt-1">
                      Standard readers default to public catalog metadata only.
                      Enable the AI Plan to grant Gemini-powered features.
                    </p>
                  </div>
                </div>

                <form
                  onSubmit={handleAddUser}
                  className="flex flex-col sm:flex-row gap-3 mb-10"
                >
                  <div className="flex-1 relative">
                    <Input
                      type="email"
                      value={newEmail}
                      onChange={e => setNewEmail(e.target.value)}
                      placeholder="developer@example.com"
                      className="w-full bg-surface border-outline-variant/50 rounded-xl px-4 py-3 text-on-surface h-11"
                      required
                    />
                  </div>
                  <button
                    type="button"
                    id="new-user-ai-plan-toggle"
                    onClick={() => setNewUserAiPlan(prev => !prev)}
                    className={`h-11 px-3.5 rounded-lg border text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 ${
                      newUserAiPlan
                        ? 'bg-primary/10 border-primary/40 text-primary'
                        : 'bg-surface border-outline-variant/50 text-on-surface-variant hover:text-on-surface'
                    }`}
                    title="Grant Gemini AI Plan upon onboarding"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>AI Plan: {newUserAiPlan ? 'ON' : 'OFF'}</span>
                  </button>
                  <Button
                    type="submit"
                    disabled={isSubmitting || !newEmail.trim()}
                    className="flex items-center gap-2 px-6 h-11 rounded-lg whitespace-nowrap shrink-0"
                  >
                    <PlusCircle size={18} />
                    {isSubmitting ? 'Granting...' : 'Grant Access'}
                  </Button>
                </form>

                {loading ? (
                  <div className="animate-pulse space-y-4">
                    {[1, 2, 3].map(i => (
                      <div
                        key={i}
                        className="h-16 bg-surface-variant/40 rounded-xl"
                      ></div>
                    ))}
                  </div>
                ) : (
                  <div className="divide-y divide-outline-variant/30">
                    {users.length === 0 ? (
                      <div className="text-center py-12 text-on-surface-variant flex flex-col items-center gap-3">
                        <AlertTriangle className="w-10 h-10 text-error opacity-50" />
                        <p>No users found. This shouldn't happen!</p>
                      </div>
                    ) : (
                      users.map(u => {
                        const isUserAdmin = u.role === 'admin';
                        const hasAi = Boolean(isUserAdmin || u.hasAiPlan);
                        const isToggling = togglingAiEmail === u.email;

                        return (
                          <div
                            key={u.email}
                            className="flex flex-col sm:flex-row sm:items-center justify-between py-4 first:pt-1 last:pb-1 gap-4"
                          >
                            <div className="flex items-center gap-4 min-w-0">
                              <div className="flex flex-col min-w-0">
                                <span className="text-on-surface font-medium truncate">
                                  {u.email}
                                </span>
                                <div className="flex items-center gap-2 mt-1 flex-wrap text-xs text-on-surface-variant">
                                  {isUserAdmin && (
                                    <>
                                      <span className="font-semibold text-primary">
                                        System Administrator
                                      </span>
                                      <span aria-hidden="true">·</span>
                                    </>
                                  )}
                                  <span>
                                    {hasAi
                                      ? 'AI Plan Enabled'
                                      : 'Catalog Only (AI Off)'}
                                  </span>
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
                              {!isUserAdmin && (
                                <button
                                  type="button"
                                  id={`toggle-ai-plan-${u.email.replace(/[@.]/g, '-')}`}
                                  disabled={isToggling}
                                  onClick={() =>
                                    handleToggleAiPlan(u.email, !hasAi)
                                  }
                                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                                    hasAi
                                      ? 'bg-surface border-outline-variant/60 text-on-surface-variant hover:text-on-surface'
                                      : 'bg-primary/10 border-primary/30 text-primary hover:bg-primary/15'
                                  }`}
                                  title={
                                    hasAi
                                      ? 'Disable Gemini AI Plan for this user'
                                      : 'Enable Gemini AI Plan for this user'
                                  }
                                >
                                  <Sparkles className="w-3.5 h-3.5" />
                                  <span>
                                    {isToggling
                                      ? 'Saving...'
                                      : hasAi
                                        ? 'Revoke AI Plan'
                                        : 'Enable AI Plan'}
                                  </span>
                                </button>
                              )}

                              {u.email !== user?.email?.toLowerCase() &&
                                !isUserAdmin && (
                                  <button
                                    onClick={() => handleRemoveUser(u.email)}
                                    className="text-on-surface-variant hover:text-error hover:bg-error-container p-2 rounded-lg transition-colors flex items-center justify-center shrink-0"
                                    title="Revoke access"
                                  >
                                    <X size={20} />
                                  </button>
                                )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'api' && (
            <div className="space-y-8">
              <OauthClientManagerCard />
              <PublicApiQuickstartCard />
            </div>
          )}

          {activeTab === 'maintenance' && (
            <div className="space-y-8">
              <LegacySchemaAuditCard />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
