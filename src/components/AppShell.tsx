import {
  CheckCircle2,
  ChefHat,
  ClipboardCheck,
  Coins,
  LogOut,
  Package,
  Printer,
  Settings,
  Upload,
  UtensilsCrossed,
} from 'lucide-react';
import { useCallback, useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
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
  const { organizationId, orgSettings, email, role, can, signOut } = useAuth();
  const location = useLocation();
  const canApproveRecipes = can('recipes.approve');
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState<number | null>(null);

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

          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0 min-w-0">
            {email && (
              <span
                className="text-xs text-stone-600 truncate max-w-[100px] sm:max-w-[220px] md:max-w-[280px]"
                title={email}
              >
                {email}
              </span>
            )}
            <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium bg-stone-100 text-stone-800 border border-stone-200 whitespace-nowrap shrink-0">
              {roleLabel}
            </span>
            <button
              type="button"
              onClick={() => void signOut()}
              aria-label="Sign out"
              className="min-h-[44px] min-w-[44px] sm:px-3 py-2 rounded-lg text-xs font-medium text-stone-700 hover:text-stone-900 hover:bg-stone-100 inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <LogOut className="w-4 h-4" aria-hidden="true" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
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
          {children}
        </main>
      </div>

      {/* Mobile / Tablet Bottom Tab Bar */}
      {navItems.length > 0 && (
        <nav
          aria-label="Mobile navigation"
          className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-stone-200 no-print"
        >
          <div
            className="grid h-14 max-w-2xl mx-auto"
            style={{ gridTemplateColumns: `repeat(${navItems.length}, minmax(0, 1fr))` }}
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const showMobileBadge = typeof item.badgeCount === 'number' && item.badgeCount > 0;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) =>
                    `min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[10px] sm:text-[11px] font-medium transition-colors px-0.5 ${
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
                  <span className="truncate max-w-full">{item.mobileLabel}</span>
                </NavLink>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}
