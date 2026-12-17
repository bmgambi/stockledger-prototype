import { Info, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { ForcePasswordChangeScreen } from './components/ForcePasswordChangeScreen';
import { MfaGateScreen } from './components/MfaGateScreen';
import { NoMembershipScreen } from './components/NoMembershipScreen';
import { NotConfiguredScreen } from './components/NotConfiguredScreen';
import { EmptyState, ErrorBanner, LoadingRows } from './components/StateViews';
import { AuthProvider, useAuth } from './lib/auth';
import { isSupabaseConfigured } from './lib/supabase';
import { ApprovalsPage } from './pages/ApprovalsPage';
import { AuditPage } from './pages/AuditPage';
import { ChecklistPage } from './pages/ChecklistPage';
import { CostsPage } from './pages/CostsPage';
import { ExportsPage } from './pages/ExportsPage';
import { ImportPage } from './pages/ImportPage';
import { IngredientsPage } from './pages/IngredientsPage';
import { LoginPage } from './pages/LoginPage';
import { MenuPage } from './pages/MenuPage';
import { RecipeEditorPage } from './pages/RecipeEditorPage';
import { SettingsPage } from './pages/SettingsPage';
import { TeamPage } from './pages/TeamPage';
import { TwoFactorPage } from './pages/TwoFactorPage';

function PermissionGate({
  allowed,
  children,
}: {
  allowed: boolean;
  children: ReactNode;
}) {
  if (!allowed) {
    return (
      <EmptyState
        title="Access restricted"
        description="Your current role does not include permission to open this section."
      />
    );
  }
  return <>{children}</>;
}

function AuthenticatedRoutes() {
  const { can } = useAuth();

  // Default landing page: Menu if the user has menu.edit, otherwise Ingredients
  const defaultRoute =
    can('menu.edit') && can('menu.view')
      ? '/menu'
      : can('items.view')
        ? '/ingredients'
        : can('menu.view')
          ? '/menu'
          : can('export.kitchen')
            ? '/print'
            : can('costs.view')
              ? '/costs'
              : '/settings';

  return (
    <AppShell>
      <Routes>
        <Route path="/" element={<Navigate to={defaultRoute} replace />} />
        <Route
          path="/ingredients"
          element={
            <PermissionGate allowed={can('items.view')}>
              <IngredientsPage />
            </PermissionGate>
          }
        />
        <Route
          path="/menu"
          element={
            <PermissionGate allowed={can('menu.view')}>
              <MenuPage />
            </PermissionGate>
          }
        />
        <Route
          path="/preparations"
          element={<Navigate to="/menu?tab=preparations" replace />}
        />
        <Route
          path="/recipes/dish/:menuItemId"
          element={
            <PermissionGate allowed={can('recipes.view')}>
              <RecipeEditorPage />
            </PermissionGate>
          }
        />
        <Route
          path="/recipes/prep/:recipeId"
          element={
            <PermissionGate allowed={can('recipes.view')}>
              <RecipeEditorPage />
            </PermissionGate>
          }
        />
        <Route
          path="/approvals"
          element={
            <PermissionGate allowed={can('recipes.approve')}>
              <ApprovalsPage />
            </PermissionGate>
          }
        />
        <Route
          path="/checklist"
          element={
            <PermissionGate allowed={can('menu.edit') || can('recipes.edit')}>
              <ChecklistPage />
            </PermissionGate>
          }
        />
        <Route
          path="/print"
          element={
            <PermissionGate allowed={can('export.kitchen')}>
              <ExportsPage />
            </PermissionGate>
          }
        />
        <Route
          path="/import"
          element={
            can('import.run') ? <ImportPage /> : <Navigate to={defaultRoute} replace />
          }
        />
        <Route
          path="/costs"
          element={
            <PermissionGate allowed={can('costs.view')}>
              <CostsPage />
            </PermissionGate>
          }
        />
        <Route
          path="/team"
          element={
            can('users.manage') ? <TeamPage /> : <Navigate to={defaultRoute} replace />
          }
        />
        <Route
          path="/activity"
          element={
            can('audit.view') ? <AuditPage /> : <Navigate to={defaultRoute} replace />
          }
        />
        <Route
          path="/audit"
          element={
            can('audit.view') ? <AuditPage /> : <Navigate to={defaultRoute} replace />
          }
        />
        <Route path="/two-step" element={<TwoFactorPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to={defaultRoute} replace />} />
      </Routes>
    </AppShell>
  );
}

function AppContent() {
  const { status, authError, mustChangePassword, mfaGateMode, reloadMembership, signOut } =
    useAuth();
  const [showMigrationNote, setShowMigrationNote] = useState(true);

  // Clear any legacy local-mode test data from browser storage on first load
  useEffect(() => {
    try {
      window.localStorage.removeItem('stockledger_local_workspace_v1');
    } catch {
      // Ignore storage errors
    }
  }, []);

  const migrationBanner = showMigrationNote ? (
    <div
      role="status"
      className="no-print bg-amber-50 border-b border-amber-200 text-amber-950 px-4 py-2.5"
    >
      <div className="max-w-7xl mx-auto flex items-center justify-between gap-3">
        <div className="flex items-start sm:items-center gap-2.5 text-xs sm:text-sm leading-snug">
          <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5 sm:mt-0" aria-hidden="true" />
          <span>
            Old test data saved in this browser is no longer used. Enter your data again; it now saves to the database.
          </span>
        </div>
        <button
          type="button"
          onClick={() => setShowMigrationNote(false)}
          aria-label="Dismiss notice"
          className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-amber-800 hover:bg-amber-100 shrink-0"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  ) : null;

  if (status === 'loading') {
    return (
      <div className="min-h-screen bg-[#F8F8F7] flex flex-col">
        {migrationBanner}
        <main className="flex-1 flex items-center justify-center p-6">
          <div className="w-full max-w-md space-y-3">
            <p className="text-sm font-medium text-stone-600 text-center">
              Loading StockLedger Kitchen...
            </p>
            <LoadingRows rows={3} />
          </div>
        </main>
      </div>
    );
  }

  if (status === 'unauthenticated') {
    return (
      <div className="min-h-screen bg-[#F8F8F7] flex flex-col">
        {migrationBanner}
        <div className="flex-1">
          <LoginPage />
        </div>
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="min-h-screen bg-[#F8F8F7] flex flex-col">
        {migrationBanner}
        <main className="flex-1 flex items-center justify-center p-6">
          <div className="w-full max-w-md space-y-4">
            <ErrorBanner
              message={authError || 'Something went wrong. Please try again.'}
              onRetry={() => void reloadMembership()}
            />
            <button
              type="button"
              onClick={() => void signOut()}
              className="min-h-[44px] w-full px-4 py-2.5 rounded-lg border border-stone-300 bg-white text-stone-800 text-sm font-medium hover:bg-stone-50"
            >
              Sign out
            </button>
          </div>
        </main>
      </div>
    );
  }

  if (mustChangePassword) {
    return (
      <div className="min-h-screen bg-[#F8F8F7] flex flex-col">
        {migrationBanner}
        <div className="flex-1">
          <ForcePasswordChangeScreen />
        </div>
      </div>
    );
  }

  if (mfaGateMode !== 'none') {
    return (
      <div className="min-h-screen bg-[#F8F8F7] flex flex-col">
        {migrationBanner}
        <div className="flex-1">
          <MfaGateScreen />
        </div>
      </div>
    );
  }

  if (status === 'no_membership') {
    return (
      <div className="min-h-screen bg-[#F8F8F7] flex flex-col">
        {migrationBanner}
        <div className="flex-1">
          <NoMembershipScreen />
        </div>
      </div>
    );
  }

  return (
    <>
      {migrationBanner}
      <HashRouter>
        <AuthenticatedRoutes />
      </HashRouter>
    </>
  );
}

export default function App() {
  if (!isSupabaseConfigured) {
    return <NotConfiguredScreen />;
  }

  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
}
