import {
  CheckCircle2,
  ChefHat,
  ChevronDown,
  ClipboardCheck,
  Coins,
  History,
  KeyRound,
  LogOut,
  Package,
  Printer,
  Settings,
  ShieldCheck,
  Upload,
  Users,
  UtensilsCrossed,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { PasswordChangeForm } from './PasswordChangeForm';
import { SheetModal } from './SheetModal';
import { SuccessBanner } from './StateViews';
import { formatRoleLabel, useAuth } from '../lib/auth';
import { APPROVALS_UPDATED_EVENT } from '../lib/recipeStatus';
import { getSupabaseClient } from '../lib/supabase';

interface NavItem {
  to: string;
  label: string;
  mobileLabel: string;
  icon: ComponentType<{ className?: string }>;
  visible: boolean;
  badgeCount?: number | null;
}

export function AppShell({ children }: { children: ReactNode }) {
  const {
    organizationId,
    orgSettings,
    email,
    role,
    mfaNotice,
    clearMfaNotice,
    can,
    signOut,
  } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const canApproveRecipes = can('recipes.approve');
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState<number | null>(null);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);
  const [accountNotice, setAccountNotice] = useState<string | null>(null);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);

  const visibleBannerNotice = accountNotice || mfaNotice;

  useEffect(() => {
    if (!accountMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (accountMenuRef.current && !accountMenuRef.current.contains(e.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAccountMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [accountMenuOpen]);

  const loadPendingApprovalsCount = useCallback(async () => {
    if (!canApproveRecipes || !organizationId) {
      setPendingApprovalsCount(null);
      return;
    }

    try {
      const supabase = getSupabaseClient();
      const { count, error } = await supabase
        .from('recipe_versions')
        .select('id, recipes!inner(organization_id)', { count: 'exact', head: true })
        .eq('status', 'pending_approval')
        .eq('recipes.organization_id', organizationId);

      if (!error && typeof count === 'number') {
        setPendingApprovalsCount(count);
      }
    } catch {
      // Keep previous badge count on transient errors
    }
  }, [canApproveRecipes, organizationId]);

  useEffect(() => {
    void loadPendingApprovalsCount();
  }, [loadPendingApprovalsCount, location.pathname]);

  useEffect(() => {
    if (!canApproveRecipes) return;
    const handleRefresh = () => {
      void loadPendingApprovalsCount();
    };
    window.addEventListener(APPROVALS_UPDATED_EVENT, handleRefresh);
    return () => {
      window.removeEventListener(APPROVALS_UPDATED_EVENT, handleRefresh);
    };
  }, [canApproveRecipes, loadPendingApprovalsCount]);

  const navItems: NavItem[] = [
    {
      to: '/ingredients',
      label: 'Ingredients',
      mobileLabel: 'Ingredients',
      icon: Package,
      visible: can('items.view'),
    },
    {
      to: '/menu',
      label: 'Menu',
      mobileLabel: 'Menu',
      icon: UtensilsCrossed,
      visible: can('menu.view'),
    },
    {
      to: '/approvals',
      label: 'Approvals',
      mobileLabel: 'Approvals',
      icon: CheckCircle2,
      visible: canApproveRecipes,
      badgeCount: pendingApprovalsCount,
    },
    {
      to: '/checklist',
      label: 'Checklist',
      mobileLabel: 'Checklist',
      icon: ClipboardCheck,
      visible: can('menu.edit') || can('recipes.edit'),
    },
    {
      to: '/print',
      label: 'Print',
      mobileLabel: 'Print',
      icon: Printer,
      visible: can('export.kitchen'),
    },
    {
      to: '/import',
      label: 'Import',
      mobileLabel: 'Import',
      icon: Upload,
      visible: can('import.run'),
    },
    {
      to: '/costs',
      label: 'Costs & Margins',
      mobileLabel: 'Costs',
      icon: Coins,
      visible: can('costs.view'),
    },
    {
      to: '/team',
      label: 'Team',
      mobileLabel: 'Team',
      icon: Users,
      visible: can('users.manage'),
    },
    {
      to: '/activity',
      label: 'Activity',
      mobileLabel: 'Activity',
      icon: History,
      visible: can('audit.view'),
    },
    {
      to: '/settings',
      label: 'Settings',
      mobileLabel: 'Settings',
      icon: Settings,
      visible: true,
    },
  ].filter((item) => item.visible);

  const businessName = orgSettings?.business_name ?? '';
  const roleLabel = formatRoleLabel(role);

  return (
    <div className="min-h-screen flex flex-col bg-[#F8F8F7] text-stone-900 overflow-x-hidden">
      {/* Top Header: business name, signed-in email, role badge, sign-out button */}
      <header className="sticky top-0 z-30 bg-white border-b border-stone-200 no-print">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-14 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 min-w-0">
            <ChefHat className="w-5 h-5 text-emerald-800 shrink-0" aria-hidden="true" />
            <span className="font-display font-semibold text-sm sm:text-base tracking-tight text-stone-900 truncate">
              {businessName}
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 min-w-0">
            <div className="relative" ref={accountMenuRef}>
              <button
                type="button"
                onClick={() => setAccountMenuOpen((prev) => !prev)}
                aria-haspopup="menu"
                aria-expanded={accountMenuOpen}
                aria-label="Account menu"
                className="min-h-[44px] px-2.5 py-1.5 rounded-lg hover:bg-stone-100 inline-flex items-center gap-2 transition-colors max-w-full"
              >
                {email && (
                  <span
                    className="text-xs text-stone-700 truncate max-w-[110px] sm:max-w-[200px] md:max-w-[260px]"
                    title={email}
                  >
                    {email}
                  </span>
                )}
                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium bg-stone-100 text-stone-800 border border-stone-200 whitespace-nowrap shrink-0">
                  {roleLabel}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-stone-500 shrink-0" aria-hidden="true" />
              </button>

              {accountMenuOpen && (
                <div
                  role="menu"
                  aria-label="Account options"
                  className="absolute right-0 mt-1.5 w-64 bg-white border border-stone-200 rounded-xl shadow-lg py-1.5 z-50"
                >
                  <div className="px-3.5 py-2 border-b border-stone-100">
                    <p className="text-xs font-mono text-stone-900 truncate">{email ?? 'Signed in'}</p>
                    <p className="text-[11px] text-stone-500 mt-0.5">{roleLabel}</p>
                  </div>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      setAccountNotice(null);
                      clearMfaNotice();
                      navigate('/two-step');
                    }}
                    className="w-full min-h-[44px] px-3.5 py-2 text-left text-sm text-stone-700 hover:bg-stone-50 flex items-center gap-2.5 whitespace-nowrap"
                  >
                    <ShieldCheck className="w-4 h-4 text-stone-500 shrink-0" aria-hidden="true" />
                    <span>Two-step sign-in</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      setAccountNotice(null);
                      clearMfaNotice();
                      setChangePasswordOpen(true);
                    }}
                    className="w-full min-h-[44px] px-3.5 py-2 text-left text-sm text-stone-700 hover:bg-stone-50 flex items-center gap-2.5 whitespace-nowrap"
                  >
                    <KeyRound className="w-4 h-4 text-stone-500 shrink-0" aria-hidden="true" />
                    <span>Change my password</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      void signOut();
                    }}
                    className="w-full min-h-[44px] px-3.5 py-2 text-left text-sm text-red-700 hover:bg-red-50 flex items-center gap-2.5 whitespace-nowrap"
                  >
                    <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Sign out</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Main Workspace: Desktop sidebar + content */}
      <div className="flex-1 w-full max-w-7xl mx-auto flex flex-col lg:flex-row">
        {navItems.length > 0 && (
          <aside className="hidden lg:block w-56 shrink-0 border-r border-stone-200 bg-white/70 px-3 py-5 no-print">
            <nav aria-label="Primary navigation" className="space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const hasBadge = typeof item.badgeCount === 'number';
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    className={({ isActive }) =>
                      `min-h-[44px] px-3.5 py-2.5 rounded-lg text-sm font-medium flex items-center justify-between gap-2 transition-colors whitespace-nowrap ${
                        isActive
                          ? 'bg-emerald-800 text-white'
                          : 'text-stone-700 hover:bg-stone-100 hover:text-stone-900'
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <span className="flex items-center gap-3 min-w-0">
                          <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span>{item.label}</span>
                        </span>
                        {hasBadge && (
                          <span
                            className={`px-1.5 py-0.5 rounded text-[11px] font-mono font-semibold tabular-nums ${
                              isActive
                                ? 'bg-white/20 text-white'
                                : item.badgeCount && item.badgeCount > 0
                                  ? 'bg-amber-100 text-amber-900 border border-amber-200'
                                  : 'bg-stone-100 text-stone-600'
                            }`}
                          >
                            {item.badgeCount}
                          </span>
                        )}
                      </>
                    )}
                  </NavLink>
                );
              })}
            </nav>
          </aside>
        )}

        <main className="flex-1 min-w-0 px-3.5 sm:px-6 lg:px-8 py-5 sm:py-7 pb-24 lg:pb-10 print:p-0">
          {visibleBannerNotice && (
            <div className="mb-4 no-print">
              <SuccessBanner message={visibleBannerNotice} />
            </div>
          )}
          {children}
        </main>
      </div>

      {/* Change My Password Modal */}
      <SheetModal
        open={changePasswordOpen}
        onClose={() => setChangePasswordOpen(false)}
        title="Change my password"
        subtitle={email ?? undefined}
      >
        <PasswordChangeForm
          submitLabel="Update password"
          onSuccess={() => {
            setChangePasswordOpen(false);
            setAccountNotice('Your password has been updated.');
          }}
          secondaryAction={
            <button
              type="button"
              onClick={() => setChangePasswordOpen(false)}
              className="w-full min-h-[44px] px-4 py-2.5 text-sm font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
            >
              Cancel
            </button>
          }
        />
      </SheetModal>

      {/* Mobile / Tablet Bottom Tab Bar */}
      {navItems.length > 0 && (
        <nav
          aria-label="Mobile navigation"
          className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-stone-200 no-print"
        >
          <div className="flex items-stretch h-14 max-w-2xl mx-auto overflow-x-auto">
            {navItems.map((item) => {
              const Icon = item.icon;
              const showMobileBadge = typeof item.badgeCount === 'number' && item.badgeCount > 0;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) =>
                    `min-h-[44px] min-w-[64px] flex-1 shrink-0 flex flex-col items-center justify-center gap-0.5 text-[10px] sm:text-[11px] font-medium transition-colors px-1.5 ${
                      isActive
                        ? 'text-emerald-800'
                        : 'text-stone-500 hover:text-stone-800'
                    }`
                  }
                >
                  <span className="relative inline-flex">
                    <Icon className="w-5 h-5 shrink-0" aria-hidden="true" />
                    {showMobileBadge && (
                      <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-amber-600 text-white text-[10px] font-mono font-semibold leading-none flex items-center justify-center">
                        {item.badgeCount}
                      </span>
                    )}
                  </span>
                  <span className="whitespace-nowrap">{item.mobileLabel}</span>
                </NavLink>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}
