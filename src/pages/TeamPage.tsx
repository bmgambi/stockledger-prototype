import {
  AlertTriangle,
  Check,
  Copy,
  KeyRound,
  RefreshCw,
  UserCheck,
  UserPlus,
  UserX,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { SheetModal } from '../components/SheetModal';
import { EmptyState, ErrorBanner, LoadingRows, SuccessBanner } from '../components/StateViews';
import { useAuth } from '../lib/auth';
import { extractEdgeFunctionError, toFriendlyError } from '../lib/errors';
import { getSupabaseClient } from '../lib/supabase';
import {
  ROLE_NAMES,
  type InviteUserResponse,
  type ResetPasswordResponse,
  type RoleName,
  type TeamMemberRow,
} from '../lib/types';

const ROLE_OPTIONS: Array<{
  value: RoleName;
  label: string;
  description: string;
}> = [
  {
    value: 'owner',
    label: 'Owner',
    description: 'full control including users',
  },
  {
    value: 'admin',
    label: 'Admin',
    description: 'settings, costs, approvals, imports',
  },
  {
    value: 'head_chef',
    label: 'Head chef',
    description: 'ingredients, menu and recipes',
  },
  {
    value: 'storekeeper',
    label: 'Storekeeper',
    description: 'views items and menu, counts later',
  },
  {
    value: 'chef',
    label: 'Chef',
    description: 'views approved recipes',
  },
  {
    value: 'viewer',
    label: 'Viewer',
    description: 'read-only',
  },
];

function getTeamRoleLabel(role: RoleName): string {
  return ROLE_OPTIONS.find((opt) => opt.value === role)?.label ?? role;
}

function formatTimestamp(iso: string | null): string {
  if (!iso) return 'Never';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

// Letters and digits only, omitting look-alike characters (0/O/o and 1/l/I/i)
const SAFE_PASSWORD_CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';

function generateTempPassword(length = 14): string {
  const bytes = new Uint8Array(length);
  window.crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += SAFE_PASSWORD_CHARSET[bytes[i] % SAFE_PASSWORD_CHARSET.length];
  }
  return out;
}

interface OneTimeResult {
  mode: 'invite' | 'reset';
  email: string;
  role?: RoleName;
  tempPassword: string;
}

export function TeamPage() {
  const { organizationId, userId, can } = useAuth();
  const canManageUsers = can('users.manage');

  const [members, setMembers] = useState<TeamMemberRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);

  // Invite modal state
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<RoleName>('chef');
  const [inviteTempPassword, setInviteTempPassword] = useState('');
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);

  // Reset password modal state
  const [resetTarget, setResetTarget] = useState<TeamMemberRow | null>(null);
  const [resetTempPassword, setResetTempPassword] = useState('');
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);

  // One-time credential result card (cleared immediately on close or unmount)
  const [oneTimeResult, setOneTimeResult] = useState<OneTimeResult | null>(null);
  const [copiedResult, setCopiedResult] = useState(false);

  // Role change confirmation modal state
  const [pendingRoleChange, setPendingRoleChange] = useState<{
    member: TeamMemberRow;
    nextRole: RoleName;
  } | null>(null);

  // Switch off / on confirmation modal state
  const [pendingActiveChange, setPendingActiveChange] = useState<{
    member: TeamMemberRow;
    nextActive: boolean;
  } | null>(null);

  // Ensure transient credentials never linger if navigating away
  useEffect(() => {
    return () => {
      setOneTimeResult(null);
      setInviteTempPassword('');
      setResetTempPassword('');
    };
  }, []);

  const loadMembers = useCallback(async () => {
    if (!organizationId || !canManageUsers) {
      setMembers([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setLoadError(null);
    try {
      const supabase = getSupabaseClient();
      const { data, error } = await supabase.rpc('list_members', {
        p_org: organizationId,
      });

      if (error) {
        setLoadError(toFriendlyError(error, 'Unable to load team members.'));
        return;
      }

      // Preserve exact order returned by list_members
      const rows = (Array.isArray(data) ? data : []) as TeamMemberRow[];
      setMembers(rows);
    } catch (err) {
      setLoadError(toFriendlyError(err, 'Unable to load team members.'));
    } finally {
      setLoading(false);
    }
  }, [organizationId, canManageUsers]);

  useEffect(() => {
    void loadMembers();
  }, [loadMembers]);

  const confirmRoleChange = async () => {
    if (!organizationId || !pendingRoleChange) return;
    const { member, nextRole } = pendingRoleChange;
    if (member.user_id === userId || member.role === nextRole) {
      setPendingRoleChange(null);
      return;
    }

    setActionError(null);
    setActionSuccess(null);
    setBusyUserId(member.user_id);
    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.rpc('set_member_role', {
        p_org: organizationId,
        p_user_id: member.user_id,
        p_role: nextRole,
      });

      if (error) {
        setActionError(toFriendlyError(error));
        setPendingRoleChange(null);
        return;
      }

      setPendingRoleChange(null);
      setActionSuccess(
        `Updated role for ${member.email} to ${getTeamRoleLabel(nextRole)}.`,
      );
      await loadMembers();
    } catch (err) {
      setActionError(toFriendlyError(err));
      setPendingRoleChange(null);
    } finally {
      setBusyUserId(null);
    }
  };

  const confirmActiveChange = async () => {
    if (!organizationId || !pendingActiveChange) return;
    const { member, nextActive } = pendingActiveChange;
    if (member.user_id === userId) {
      setPendingActiveChange(null);
      return;
    }

    setActionError(null);
    setActionSuccess(null);
    setBusyUserId(member.user_id);
    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.rpc('set_member_active', {
        p_org: organizationId,
        p_user_id: member.user_id,
        p_active: nextActive,
      });

      if (error) {
        setActionError(toFriendlyError(error));
        setPendingActiveChange(null);
        return;
      }

      setPendingActiveChange(null);
      setActionSuccess(
        nextActive
          ? `${member.email} has been switched on.`
          : `${member.email} has been switched off.`,
      );
      await loadMembers();
    } catch (err) {
      setActionError(toFriendlyError(err));
      setPendingActiveChange(null);
    } finally {
      setBusyUserId(null);
    }
  };

  const openInviteModal = () => {
    setOneTimeResult(null);
    setCopiedResult(false);
    setInviteEmail('');
    setInviteRole('chef');
    setInviteTempPassword(generateTempPassword(14));
    setInviteError(null);
    setInviteOpen(true);
  };

  const closeInviteModal = () => {
    setInviteTempPassword('');
    setInviteError(null);
    setOneTimeResult(null);
    setCopiedResult(false);
    setInviteOpen(false);
  };

  const handleInviteSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!organizationId) return;
    setInviteError(null);
    setActionError(null);
    setActionSuccess(null);

    const trimmedEmail = inviteEmail.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setInviteError('Enter a valid email address.');
      return;
    }

    if (inviteTempPassword.length < 10 || inviteTempPassword.length > 72) {
      setInviteError('Temporary password must be 10 to 72 characters.');
      return;
    }

    const submittedPassword = inviteTempPassword;
    setInviting(true);
    try {
      const supabase = getSupabaseClient();
      const { data, error } = await supabase.functions.invoke<InviteUserResponse>(
        'invite-user',
        {
          body: {
            organization_id: organizationId,
            email: trimmedEmail,
            role: inviteRole,
            temp_password: submittedPassword,
          },
        },
      );

      if (error) {
        const message = await extractEdgeFunctionError(error);
        setInviteError(message);
        return;
      }

      setInviteTempPassword('');
      setInviteOpen(false);
      setCopiedResult(false);
      setOneTimeResult({
        mode: 'invite',
        email: data?.email ?? trimmedEmail,
        role: data?.role ?? inviteRole,
        tempPassword: submittedPassword,
      });
      await loadMembers();
    } catch {
      setInviteError('Something went wrong. Please try again.');
    } finally {
      setInviting(false);
    }
  };

  const openResetModal = (member: TeamMemberRow) => {
    if (member.user_id === userId) return;
    setOneTimeResult(null);
    setCopiedResult(false);
    setResetTarget(member);
    setResetTempPassword(generateTempPassword(14));
    setResetError(null);
  };

  const closeResetModal = () => {
    setResetTempPassword('');
    setResetError(null);
    setResetTarget(null);
  };

  const handleResetSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!organizationId || !resetTarget || resetTarget.user_id === userId) return;
    setResetError(null);
    setActionError(null);
    setActionSuccess(null);

    if (resetTempPassword.length < 10 || resetTempPassword.length > 72) {
      setResetError('Temporary password must be 10 to 72 characters.');
      return;
    }

    const targetEmail = resetTarget.email;
    const targetUserId = resetTarget.user_id;
    const submittedPassword = resetTempPassword;

    setResetting(true);
    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.functions.invoke<ResetPasswordResponse>(
        'reset-password',
        {
          body: {
            organization_id: organizationId,
            user_id: targetUserId,
            temp_password: submittedPassword,
          },
        },
      );

      if (error) {
        const message = await extractEdgeFunctionError(error);
        setResetError(message);
        return;
      }

      setResetTempPassword('');
      setResetTarget(null);
      setCopiedResult(false);
      setOneTimeResult({
        mode: 'reset',
        email: targetEmail,
        tempPassword: submittedPassword,
      });
    } catch {
      setResetError('Something went wrong. Please try again.');
    } finally {
      setResetting(false);
    }
  };

  const handleCopyCredentials = async () => {
    if (!oneTimeResult) return;
    const text = `Email: ${oneTimeResult.email}\nTemporary password: ${oneTimeResult.tempPassword}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedResult(true);
    } catch {
      // Clipboard API unavailable; ignore silently
    }
  };

  const closeOneTimeResult = () => {
    setOneTimeResult(null);
    setCopiedResult(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-stone-900">Team</h1>
          <p className="text-sm text-stone-500 mt-0.5">
            Manage who has access to this business, their role, and temporary passwords.
          </p>
        </div>

        <button
          type="button"
          onClick={openInviteModal}
          className="min-h-[44px] px-4 py-2 rounded-lg bg-emerald-800 text-white text-sm font-medium hover:bg-emerald-900 inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
        >
          <UserPlus className="w-4 h-4" aria-hidden="true" />
          <span>Invite person</span>
        </button>
      </div>

      {actionError && <ErrorBanner message={actionError} />}
      {actionSuccess && <SuccessBanner message={actionSuccess} />}

      {loading ? (
        <LoadingRows rows={5} />
      ) : loadError ? (
        <ErrorBanner message={loadError} onRetry={() => void loadMembers()} />
      ) : members.length === 0 ? (
        <EmptyState
          title="No team members"
          description="No team accounts found for this business."
        />
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden md:block bg-white border border-stone-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-stone-200 bg-stone-50/80 text-xs font-semibold text-stone-600">
                    <th className="py-3 px-4">Email</th>
                    <th className="py-3 px-4">Role</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Last sign-in</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 text-sm">
                  {members.map((member) => {
                    const isSelf = member.user_id === userId;
                    const isBusy = busyUserId === member.user_id;

                    return (
                      <tr
                        key={member.user_id}
                        className={
                          member.active ? 'hover:bg-stone-50/60' : 'bg-stone-50/50 text-stone-500'
                        }
                      >
                        <td className="py-3.5 px-4 align-middle">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-stone-900 break-all">
                              {member.email}
                            </span>
                            {isSelf && (
                              <span className="text-xs font-medium text-emerald-800">
                                (you)
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="py-3.5 px-4 align-middle">
                          <select
                            aria-label={`Role for ${member.email}`}
                            value={member.role}
                            disabled={isSelf || isBusy}
                            title={
                              isSelf
                                ? 'You cannot change your own role.'
                                : 'Change role'
                            }
                            onChange={(e) => {
                              const nextRole = e.target.value as RoleName;
                              if (nextRole !== member.role) {
                                setPendingRoleChange({ member, nextRole });
                              }
                            }}
                            className="min-h-[40px] px-2.5 py-1.5 text-sm bg-white border border-stone-300 rounded-lg text-stone-900 disabled:bg-stone-100 disabled:text-stone-500 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
                          >
                            {ROLE_NAMES.map((roleOpt) => (
                              <option key={roleOpt} value={roleOpt}>
                                {getTeamRoleLabel(roleOpt)}
                              </option>
                            ))}
                          </select>
                        </td>

                        <td className="py-3.5 px-4 align-middle">
                          <span
                            className={`inline-flex items-center px-2.5 py-1 rounded-md text-xs font-medium border whitespace-nowrap ${
                              member.active
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : 'bg-stone-100 text-stone-600 border-stone-200'
                            }`}
                          >
                            {member.active ? 'Active' : 'Switched off'}
                          </span>
                        </td>

                        <td className="py-3.5 px-4 align-middle text-xs text-stone-600 whitespace-nowrap">
                          {formatTimestamp(member.last_sign_in_at)}
                        </td>

                        <td className="py-3.5 px-4 align-middle">
                          <div className="flex items-center justify-end gap-2">
                            {!isSelf && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => openResetModal(member)}
                                className="min-h-[40px] px-3 py-1.5 text-xs font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50 inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
                              >
                                <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Reset password</span>
                              </button>
                            )}

                            {member.active ? (
                              <button
                                type="button"
                                disabled={isSelf || isBusy}
                                title={
                                  isSelf
                                    ? 'You cannot switch off your own account.'
                                    : undefined
                                }
                                onClick={() =>
                                  setPendingActiveChange({ member, nextActive: false })
                                }
                                className="min-h-[40px] px-3 py-1.5 text-xs font-medium rounded-lg border border-red-200 bg-white text-red-700 hover:bg-red-50 inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                <UserX className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Switch off</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isSelf || isBusy}
                                title={
                                  isSelf
                                    ? 'You cannot change your own account.'
                                    : undefined
                                }
                                onClick={() =>
                                  setPendingActiveChange({ member, nextActive: true })
                                }
                                className="min-h-[40px] px-3 py-1.5 text-xs font-medium rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Switch on</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile cards */}
          <div className="md:hidden space-y-3">
            {members.map((member) => {
              const isSelf = member.user_id === userId;
              const isBusy = busyUserId === member.user_id;
              return (
                <article
                  key={member.user_id}
                  className="bg-white border border-stone-200 rounded-xl p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-mono text-sm font-medium text-stone-900 break-all">
                        {member.email}{' '}
                        {isSelf && (
                          <span className="font-sans text-xs font-medium text-emerald-800">
                            (you)
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-stone-500 mt-0.5">
                        Last sign-in: {formatTimestamp(member.last_sign_in_at)}
                      </p>
                    </div>
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium border whitespace-nowrap shrink-0 ${
                        member.active
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : 'bg-stone-100 text-stone-600 border-stone-200'
                      }`}
                    >
                      {member.active ? 'Active' : 'Switched off'}
                    </span>
                  </div>

                  <div>
                    <label
                      htmlFor={`mobile-role-${member.user_id}`}
                      className="block text-xs font-medium text-stone-600 mb-1"
                    >
                      Role
                    </label>
                    <select
                      id={`mobile-role-${member.user_id}`}
                      value={member.role}
                      disabled={isSelf || isBusy}
                      title={isSelf ? 'You cannot change your own role.' : undefined}
                      onChange={(e) => {
                        const nextRole = e.target.value as RoleName;
                        if (nextRole !== member.role) {
                          setPendingRoleChange({ member, nextRole });
                        }
                      }}
                      className="w-full min-h-[44px] px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg text-stone-900 disabled:bg-stone-100 disabled:text-stone-500"
                    >
                      {ROLE_NAMES.map((roleOpt) => (
                        <option key={roleOpt} value={roleOpt}>
                          {getTeamRoleLabel(roleOpt)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className={`grid ${isSelf ? 'grid-cols-1' : 'grid-cols-2'} gap-2 pt-1`}>
                    {!isSelf && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => openResetModal(member)}
                        className="min-h-[44px] px-3 py-2 text-xs font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50 inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                      >
                        <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Reset password</span>
                      </button>
                    )}

                    {member.active ? (
                      <button
                        type="button"
                        disabled={isSelf || isBusy}
                        title={
                          isSelf ? 'You cannot switch off your own account.' : undefined
                        }
                        onClick={() =>
                          setPendingActiveChange({ member, nextActive: false })
                        }
                        className="min-h-[44px] px-3 py-2 text-xs font-medium rounded-lg border border-red-200 bg-white text-red-700 hover:bg-red-50 inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                      >
                        <UserX className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Switch off</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isSelf || isBusy}
                        title={isSelf ? 'You cannot change your own account.' : undefined}
                        onClick={() =>
                          setPendingActiveChange({ member, nextActive: true })
                        }
                        className="min-h-[44px] px-3 py-2 text-xs font-medium rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                      >
                        <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Switch on</span>
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}

      {/* Invite Person Modal */}
      <SheetModal
        open={inviteOpen}
        onClose={closeInviteModal}
        title="Invite person"
        subtitle="Create a team login with a temporary password."
      >
        <form onSubmit={(e) => void handleInviteSubmit(e)} className="space-y-4">
          {inviteError && <ErrorBanner message={inviteError} />}

          <div>
            <label
              htmlFor="invite-email"
              className="block text-sm font-medium text-stone-700 mb-1.5"
            >
              Email
            </label>
            <input
              id="invite-email"
              type="email"
              required
              autoComplete="off"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="chef@restaurant.com"
              className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
            />
          </div>

          <div>
            <label
              htmlFor="invite-role"
              className="block text-sm font-medium text-stone-700 mb-1.5"
            >
              Role
            </label>
            <select
              id="invite-role"
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as RoleName)}
              className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
            >
              {ROLE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <ul className="mt-2 space-y-1 text-xs text-stone-600 bg-stone-50 border border-stone-200 rounded-lg p-2.5">
              {ROLE_OPTIONS.map((opt) => (
                <li
                  key={opt.value}
                  className={
                    opt.value === inviteRole
                      ? 'text-emerald-900 font-medium'
                      : 'text-stone-600'
                  }
                >
                  <span className="font-semibold">{opt.label}</span> — {opt.description}
                </li>
              ))}
            </ul>

            {inviteRole === 'owner' && (
              <div
                role="alert"
                className="mt-2.5 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2.5 flex items-start gap-2 text-xs text-amber-950"
              >
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                <span>Owners can manage all users and see all costs.</span>
              </div>
            )}
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor="invite-temp-password"
                className="block text-sm font-medium text-stone-700"
              >
                Temporary password
              </label>
              <button
                type="button"
                onClick={() => setInviteTempPassword(generateTempPassword(14))}
                className="text-xs font-medium text-emerald-800 hover:text-emerald-900 inline-flex items-center gap-1 whitespace-nowrap"
              >
                <RefreshCw className="w-3 h-3" aria-hidden="true" />
                <span>Generate new</span>
              </button>
            </div>
            <input
              id="invite-temp-password"
              type="text"
              required
              minLength={10}
              maxLength={72}
              autoComplete="off"
              spellCheck={false}
              value={inviteTempPassword}
              onChange={(e) => setInviteTempPassword(e.target.value)}
              className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
            />
            <p className="text-xs text-stone-500 mt-1">
              Minimum 10 characters. You can edit this before creating the account.
            </p>
            <p className="text-xs text-stone-600 mt-1.5">
              Owners and admins will also be asked to set up an authenticator app at their first sign-in when two-step sign-in is required.
            </p>
          </div>

          <div className="pt-2 flex flex-col-reverse sm:flex-row justify-end gap-2.5">
            <button
              type="button"
              onClick={closeInviteModal}
              className="min-h-[44px] px-4 py-2 text-sm font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={inviting}
              className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-emerald-800 text-white hover:bg-emerald-900 disabled:opacity-60 whitespace-nowrap"
            >
              {inviting ? 'Inviting...' : 'Create account'}
            </button>
          </div>
        </form>
      </SheetModal>

      {/* Reset Password Modal */}
      <SheetModal
        open={resetTarget !== null}
        onClose={closeResetModal}
        title="Reset password"
        subtitle={resetTarget ? `Set a new temporary password for ${resetTarget.email}` : undefined}
      >
        <form onSubmit={(e) => void handleResetSubmit(e)} className="space-y-4">
          {resetError && <ErrorBanner message={resetError} />}

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor="reset-temp-password"
                className="block text-sm font-medium text-stone-700"
              >
                Temporary password
              </label>
              <button
                type="button"
                onClick={() => setResetTempPassword(generateTempPassword(14))}
                className="text-xs font-medium text-emerald-800 hover:text-emerald-900 inline-flex items-center gap-1 whitespace-nowrap"
              >
                <RefreshCw className="w-3 h-3" aria-hidden="true" />
                <span>Generate new</span>
              </button>
            </div>
            <input
              id="reset-temp-password"
              type="text"
              required
              minLength={10}
              maxLength={72}
              autoComplete="off"
              spellCheck={false}
              value={resetTempPassword}
              onChange={(e) => setResetTempPassword(e.target.value)}
              className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
            />
            <p className="text-xs text-stone-500 mt-1">
              Minimum 10 characters. They will be asked to choose a new password on next sign-in.
            </p>
            <p className="text-xs text-stone-600 mt-1.5">
              Owners and admins will also be asked to set up an authenticator app at their first sign-in when two-step sign-in is required.
            </p>
          </div>

          <div className="pt-2 flex flex-col-reverse sm:flex-row justify-end gap-2.5">
            <button
              type="button"
              onClick={closeResetModal}
              className="min-h-[44px] px-4 py-2 text-sm font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={resetting}
              className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-emerald-800 text-white hover:bg-emerald-900 disabled:opacity-60 whitespace-nowrap"
            >
              {resetting ? 'Resetting...' : 'Reset password'}
            </button>
          </div>
        </form>
      </SheetModal>

      {/* One-time Temporary Password Result Card */}
      <SheetModal
        open={oneTimeResult !== null}
        onClose={closeOneTimeResult}
        title={
          oneTimeResult?.mode === 'reset'
            ? 'Temporary password ready'
            : 'Account created'
        }
        subtitle="Shown once only"
      >
        {oneTimeResult && (
          <div className="space-y-4">
            <p className="text-sm text-stone-700 leading-relaxed">
              Give these to the person privately (for example in person). They will be asked to
              choose their own password when they first sign in.
            </p>

            <div className="bg-stone-50 border border-stone-200 rounded-xl p-4 space-y-3">
              <div>
                <p className="text-xs font-medium text-stone-500">Email</p>
                <p className="font-mono text-sm font-medium text-stone-900 break-all mt-0.5">
                  {oneTimeResult.email}
                </p>
              </div>
              <div>
                <p className="text-xs font-medium text-stone-500">Temporary password</p>
                <p className="font-mono text-base font-semibold text-stone-900 break-all mt-0.5 select-all">
                  {oneTimeResult.tempPassword}
                </p>
              </div>
            </div>

            <p className="text-xs text-stone-600 leading-relaxed">
              Owners and admins will also be asked to set up an authenticator app at their first sign-in when two-step sign-in is required.
            </p>

            <div className="flex flex-col-reverse sm:flex-row justify-between gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => void handleCopyCredentials()}
                className="min-h-[44px] px-4 py-2 text-sm font-medium rounded-lg border border-stone-300 bg-white text-stone-800 hover:bg-stone-50 inline-flex items-center justify-center gap-2 whitespace-nowrap"
              >
                {copiedResult ? (
                  <>
                    <Check className="w-4 h-4 text-emerald-700" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" aria-hidden="true" />
                    <span>Copy</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={closeOneTimeResult}
                className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-emerald-800 text-white hover:bg-emerald-900 whitespace-nowrap"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </SheetModal>

      {/* Confirm Role Change Modal */}
      <SheetModal
        open={pendingRoleChange !== null}
        onClose={() => setPendingRoleChange(null)}
        title="Change role"
        subtitle={pendingRoleChange?.member.email}
      >
        {pendingRoleChange && (
          <div className="space-y-4">
            <p className="text-sm text-stone-700 leading-relaxed">
              Change role for{' '}
              <span className="font-mono font-medium">{pendingRoleChange.member.email}</span> from{' '}
              <span className="font-semibold">
                {getTeamRoleLabel(pendingRoleChange.member.role)}
              </span>{' '}
              to{' '}
              <span className="font-semibold">
                {getTeamRoleLabel(pendingRoleChange.nextRole)}
              </span>
              ?
            </p>

            {pendingRoleChange.nextRole === 'owner' && (
              <div
                role="alert"
                className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2.5 flex items-start gap-2 text-xs text-amber-950"
              >
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                <span>Owners can manage all users and see all costs.</span>
              </div>
            )}

            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setPendingRoleChange(null)}
                className="min-h-[44px] px-4 py-2 text-sm font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyUserId === pendingRoleChange.member.user_id}
                onClick={() => void confirmRoleChange()}
                className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-emerald-800 text-white hover:bg-emerald-900 disabled:opacity-60 whitespace-nowrap"
              >
                {busyUserId === pendingRoleChange.member.user_id
                  ? 'Saving...'
                  : 'Confirm change'}
              </button>
            </div>
          </div>
        )}
      </SheetModal>

      {/* Switch Off / Switch On Confirmation Modal */}
      <SheetModal
        open={pendingActiveChange !== null}
        onClose={() => setPendingActiveChange(null)}
        title={
          pendingActiveChange?.nextActive ? 'Switch on team member' : 'Switch off team member'
        }
        subtitle={pendingActiveChange?.member.email}
      >
        {pendingActiveChange && (
          <div className="space-y-4">
            <p className="text-sm text-stone-700 leading-relaxed">
              {pendingActiveChange.nextActive
                ? `Switch ${pendingActiveChange.member.email} back on? They will be able to sign in again with their existing role.`
                : 'They will lose access immediately, even if they are signed in right now.'}
            </p>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setPendingActiveChange(null)}
                className="min-h-[44px] px-4 py-2 text-sm font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyUserId === pendingActiveChange.member.user_id}
                onClick={() => void confirmActiveChange()}
                className={`min-h-[44px] px-4 py-2 text-sm font-semibold rounded-lg text-white disabled:opacity-60 whitespace-nowrap ${
                  pendingActiveChange.nextActive
                    ? 'bg-emerald-800 hover:bg-emerald-900'
                    : 'bg-red-700 hover:bg-red-800'
                }`}
              >
                {busyUserId === pendingActiveChange.member.user_id
                  ? 'Updating...'
                  : pendingActiveChange.nextActive
                    ? 'Switch on'
                    : 'Switch off'}
              </button>
            </div>
          </div>
        )}
      </SheetModal>
    </div>
  );
}
