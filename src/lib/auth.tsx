import type { AuthenticatorAssuranceLevels, Factor } from '@supabase/supabase-js';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { getSupabaseClient, isSupabaseConfigured } from './supabase';
import { toFriendlyError } from './errors';
import type {
  MembershipRow,
  OrgSettings,
  RoleName,
  RolePermissionRow,
} from './types';

const INACTIVITY_LIMIT_MS = 30 * 60 * 1000; // 30 minutes
const CHECK_INTERVAL_MS = 30 * 1000; // Check every 30 seconds

export type AuthStatus =
  | 'loading'
  | 'unauthenticated'
  | 'no_membership'
  | 'ready'
  | 'error';

export type MfaGateMode = 'none' | 'verify' | 'enroll';

interface AuthContextValue {
  status: AuthStatus;
  userId: string | null;
  email: string | null;
  organizationId: string | null;
  role: RoleName | null;
  orgSettings: OrgSettings | null;
  permissions: Set<string>;
  authError: string | null;
  idleLogoutNotice: string | null;
  mustChangePassword: boolean;
  currentAal: AuthenticatorAssuranceLevels | null;
  nextAal: AuthenticatorAssuranceLevels | null;
  totpFactors: Factor[];
  mfaGateMode: MfaGateMode;
  mfaNotice: string | null;
  can: (permissionKey: string) => boolean;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signOut: (reason?: string) => Promise<void>;
  completeRequiredPasswordChange: (newPassword: string) => Promise<{ error: string | null }>;
  refreshMfaSessionAndReload: (notice?: string) => Promise<void>;
  reloadMembership: () => Promise<void>;
  clearIdleNotice: () => void;
  clearMfaNotice: () => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function formatRoleLabel(role: RoleName | null): string {
  switch (role) {
    case 'owner':
      return 'Owner';
    case 'admin':
      return 'Admin';
    case 'head_chef':
      return 'Head Chef';
    case 'storekeeper':
      return 'Storekeeper';
    case 'chef':
      return 'Chef';
    case 'viewer':
      return 'Viewer';
    default:
      return 'Staff';
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>(
    isSupabaseConfigured ? 'loading' : 'unauthenticated',
  );
  const [userId, setUserId] = useState<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [organizationId, setOrganizationId] = useState<string | null>(null);
  const [role, setRole] = useState<RoleName | null>(null);
  const [orgSettings, setOrgSettings] = useState<OrgSettings | null>(null);
  const [permissions, setPermissions] = useState<Set<string>>(() => new Set());
  const [authError, setAuthError] = useState<string | null>(null);
  const [idleLogoutNotice, setIdleLogoutNotice] = useState<string | null>(null);
  const [mustChangePassword, setMustChangePassword] = useState<boolean>(false);
  const [currentAal, setCurrentAal] = useState<AuthenticatorAssuranceLevels | null>(null);
  const [nextAal, setNextAal] = useState<AuthenticatorAssuranceLevels | null>(null);
  const [totpFactors, setTotpFactors] = useState<Factor[]>([]);
  const [mfaGateMode, setMfaGateMode] = useState<MfaGateMode>('none');
  const [mfaNotice, setMfaNotice] = useState<string | null>(null);

  const lastActivityRef = useRef<number>(Date.now());
  const mountedRef = useRef<boolean>(true);
  const loadPromiseRef = useRef<Promise<void> | null>(null);
  const statusRef = useRef<AuthStatus>(status);
  statusRef.current = status;

  const resetContextState = useCallback(() => {
    setUserId(null);
    setEmail(null);
    setOrganizationId(null);
    setRole(null);
    setOrgSettings(null);
    setPermissions(new Set());
    setMustChangePassword(false);
    setCurrentAal(null);
    setNextAal(null);
    setTotpFactors([]);
    setMfaGateMode('none');
    setMfaNotice(null);
  }, []);

  const loadUserWorkspace = useCallback(async () => {
    if (!isSupabaseConfigured) {
      return;
    }

    if (loadPromiseRef.current) {
      return loadPromiseRef.current;
    }

    const run = async () => {
      const supabase = getSupabaseClient();
      if (statusRef.current !== 'ready') {
        setStatus('loading');
      }
      setAuthError(null);

      try {
        const { data: userData, error: userError } = await supabase.auth.getUser();

        if (userError || !userData.user) {
          if (!mountedRef.current) return;
          resetContextState();
          setStatus('unauthenticated');
          return;
        }

        const currentUser = userData.user;
        if (!mountedRef.current) return;
        setUserId(currentUser.id);
        setEmail(currentUser.email ?? null);
        setMustChangePassword(currentUser.user_metadata?.must_change_password === true);

        const { data: memberships, error: membershipError } = await supabase
          .from('memberships')
          .select('organization_id, role, active')
          .eq('user_id', currentUser.id)
          .eq('active', true);

        if (membershipError) {
          if (!mountedRef.current) return;
          setAuthError(
            toFriendlyError(membershipError, 'Unable to load your business membership.'),
          );
          setStatus('error');
          return;
        }

        const membershipRows = (memberships ?? []) as MembershipRow[];
        const primaryMembership = membershipRows[0];

        if (!primaryMembership) {
          if (!mountedRef.current) return;
          setOrganizationId(null);
          setRole(null);
          setOrgSettings(null);
          setPermissions(new Set());
          setStatus('no_membership');
          return;
        }

        const orgId = primaryMembership.organization_id;
        const memberRole = primaryMembership.role;

        // At aal1, load only org settings (for require_mfa_for_admins), assurance level, and factors
        const [settingsResult, aalResult, factorsResult] = await Promise.all([
          supabase.rpc('get_org_settings', { p_org: orgId }),
          supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
          supabase.auth.mfa.listFactors(),
        ]);

        if (settingsResult.error) {
          if (!mountedRef.current) return;
          setAuthError(
            toFriendlyError(settingsResult.error, 'Unable to load business settings.'),
          );
          setStatus('error');
          return;
        }

        const rawSettings = settingsResult.data;
        const settingsRows = (
          Array.isArray(rawSettings) ? rawSettings : rawSettings ? [rawSettings] : []
        ) as OrgSettings[];
        const firstSettings = settingsRows[0] ?? null;

        if (!firstSettings) {
          if (!mountedRef.current) return;
          setAuthError('Unable to load business settings.');
          setStatus('error');
          return;
        }

        const resolvedCurrentAal = aalResult.data?.currentLevel ?? null;
        const resolvedNextAal = aalResult.data?.nextLevel ?? null;
        const verifiedTotp = (factorsResult.data?.totp ?? []) as Factor[];

        const isAdminOrOwner = memberRole === 'owner' || memberRole === 'admin';
        const requiresMfa = firstSettings.require_mfa_for_admins === true;

        let resolvedGateMode: MfaGateMode = 'none';
        if (resolvedCurrentAal !== 'aal2') {
          if (resolvedNextAal === 'aal2') {
            resolvedGateMode = verifiedTotp.length > 0 ? 'verify' : 'enroll';
          } else if (isAdminOrOwner && requiresMfa) {
            resolvedGateMode = 'enroll';
          }
        }

        let permSet = new Set<string>();
        if (resolvedGateMode === 'none') {
          const permResult = await supabase
            .from('role_permissions')
            .select('permission_key')
            .eq('organization_id', orgId)
            .eq('role', memberRole);

          if (permResult.error) {
            if (!mountedRef.current) return;
            setAuthError(toFriendlyError(permResult.error, 'Unable to load role permissions.'));
            setStatus('error');
            return;
          }

          permSet = new Set<string>(
            ((permResult.data ?? []) as RolePermissionRow[]).map((r) => r.permission_key),
          );
        }

        if (!mountedRef.current) return;
        setOrganizationId(orgId);
        setRole(memberRole);
        setPermissions(permSet);
        setOrgSettings(firstSettings);
        setCurrentAal(resolvedCurrentAal);
        setNextAal(resolvedNextAal);
        setTotpFactors(verifiedTotp);
        setMfaGateMode(resolvedGateMode);
        lastActivityRef.current = Date.now();
        setStatus('ready');
      } catch (err) {
        if (!mountedRef.current) return;
        setAuthError(toFriendlyError(err, 'Unable to verify your account right now.'));
        setStatus('error');
      }
    };

    loadPromiseRef.current = run().finally(() => {
      loadPromiseRef.current = null;
    });
    return loadPromiseRef.current;
  }, [resetContextState]);

  useEffect(() => {
    mountedRef.current = true;
    if (!isSupabaseConfigured) {
      return () => {
        mountedRef.current = false;
      };
    }

    const supabase = getSupabaseClient();
    void loadUserWorkspace();

    const { data: subscription } = supabase.auth.onAuthStateChange((event) => {
      if (!mountedRef.current) return;
      if (event === 'SIGNED_OUT') {
        resetContextState();
        setStatus('unauthenticated');
      } else if (event === 'SIGNED_IN') {
        void loadUserWorkspace();
      }
    });

    return () => {
      mountedRef.current = false;
      subscription.subscription.unsubscribe();
    };
  }, [loadUserWorkspace, resetContextState]);

  const signOut = useCallback(
    async (reason?: string) => {
      if (!isSupabaseConfigured) return;
      const supabase = getSupabaseClient();
      try {
        await supabase.auth.signOut();
      } finally {
        resetContextState();
        if (reason) {
          setIdleLogoutNotice(reason);
        }
        setStatus('unauthenticated');
      }
    },
    [resetContextState],
  );

  // 30-minute inactivity auto-sign-out
  useEffect(() => {
    if (!isSupabaseConfigured) return;
    if (status !== 'ready' && status !== 'no_membership' && status !== 'error') {
      return;
    }

    const markActivity = () => {
      lastActivityRef.current = Date.now();
    };

    const checkInactivity = () => {
      const elapsed = Date.now() - lastActivityRef.current;
      if (elapsed >= INACTIVITY_LIMIT_MS) {
        void signOut('You were signed out after 30 minutes of inactivity.');
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkInactivity();
      }
    };

    const events: Array<keyof WindowEventMap> = [
      'pointerdown',
      'keydown',
      'scroll',
      'touchstart',
    ];

    events.forEach((evt) => window.addEventListener(evt, markActivity, { passive: true }));
    document.addEventListener('visibilitychange', handleVisibility);
    const intervalId = window.setInterval(checkInactivity, CHECK_INTERVAL_MS);

    return () => {
      events.forEach((evt) => window.removeEventListener(evt, markActivity));
      document.removeEventListener('visibilitychange', handleVisibility);
      window.clearInterval(intervalId);
    };
  }, [signOut, status]);

  const signIn = useCallback(
    async (rawEmail: string, password: string): Promise<{ error: string | null }> => {
      if (!isSupabaseConfigured) {
        return { error: 'Application is not configured.' };
      }

      const supabase = getSupabaseClient();
      setIdleLogoutNotice(null);
      setAuthError(null);

      try {
        const { error } = await supabase.auth.signInWithPassword({
          email: rawEmail.trim(),
          password,
        });

        if (error) {
          return { error: toFriendlyError(error, 'Sign-in failed. Please try again.') };
        }

        lastActivityRef.current = Date.now();
        await loadUserWorkspace();
        return { error: null };
      } catch (err) {
        return { error: toFriendlyError(err, 'Unable to sign in right now.') };
      }
    },
    [loadUserWorkspace],
  );

  const completeRequiredPasswordChange = useCallback(
    async (newPassword: string): Promise<{ error: string | null }> => {
      if (!isSupabaseConfigured) {
        return { error: 'Application is not configured.' };
      }
      if (newPassword.length < 10 || newPassword.length > 72) {
        return { error: 'Password must be 10 to 72 characters.' };
      }

      const supabase = getSupabaseClient();
      try {
        const { data, error } = await supabase.auth.updateUser({
          password: newPassword,
          data: { must_change_password: false },
        });

        if (error) {
          return {
            error: toFriendlyError(
              { message: error.message, status: error.status },
              'Could not update your password. Please try again.',
            ),
          };
        }

        if (mountedRef.current) {
          setMustChangePassword(data.user?.user_metadata?.must_change_password === true);
          lastActivityRef.current = Date.now();
        }
        return { error: null };
      } catch (err) {
        return {
          error: toFriendlyError(err, 'Could not update your password. Please try again.'),
        };
      }
    },
    [],
  );

  const refreshMfaSessionAndReload = useCallback(
    async (notice?: string) => {
      if (!isSupabaseConfigured) return;
      const supabase = getSupabaseClient();
      await supabase.auth.refreshSession();
      await loadUserWorkspace();
      if (notice && mountedRef.current) {
        setMfaNotice(notice);
      }
    },
    [loadUserWorkspace],
  );

  const can = useCallback(
    (permissionKey: string): boolean => {
      return permissions.has(permissionKey);
    },
    [permissions],
  );

  const clearIdleNotice = useCallback(() => {
    setIdleLogoutNotice(null);
  }, []);

  const clearMfaNotice = useCallback(() => {
    setMfaNotice(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      userId,
      email,
      organizationId,
      role,
      orgSettings,
      permissions,
      authError,
      idleLogoutNotice,
      mustChangePassword,
      currentAal,
      nextAal,
      totpFactors,
      mfaGateMode,
      mfaNotice,
      can,
      signIn,
      signOut,
      completeRequiredPasswordChange,
      refreshMfaSessionAndReload,
      reloadMembership: loadUserWorkspace,
      clearIdleNotice,
      clearMfaNotice,
    }),
    [
      status,
      userId,
      email,
      organizationId,
      role,
      orgSettings,
      permissions,
      authError,
      idleLogoutNotice,
      mustChangePassword,
      currentAal,
      nextAal,
      totpFactors,
      mfaGateMode,
      mfaNotice,
      can,
      signIn,
      signOut,
      completeRequiredPasswordChange,
      refreshMfaSessionAndReload,
      loadUserWorkspace,
      clearIdleNotice,
      clearMfaNotice,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider');
  }
  return ctx;
}
