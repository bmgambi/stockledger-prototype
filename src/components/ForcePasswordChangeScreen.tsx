import { ChefHat, KeyRound, LogOut } from 'lucide-react';
import { PasswordChangeForm } from './PasswordChangeForm';
import { useAuth } from '../lib/auth';

export function ForcePasswordChangeScreen() {
  const { email, orgSettings, signOut } = useAuth();

  return (
    <main className="min-h-screen bg-[#F8F8F7] text-stone-900 flex items-center justify-center px-4 py-10">
      <section className="w-full max-w-md bg-white border border-stone-200 rounded-xl p-6 sm:p-8 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-emerald-800 text-white flex items-center justify-center shrink-0">
              <ChefHat className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-medium text-stone-500 truncate">
                {orgSettings?.business_name || 'StockLedger Kitchen'}
              </p>
              <h1 className="text-lg font-semibold tracking-tight text-stone-900">
                Choose your password
              </h1>
            </div>
          </div>
          <KeyRound className="w-5 h-5 text-emerald-800 shrink-0 mt-1" aria-hidden="true" />
        </div>

        <div className="bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-3 text-sm text-amber-950 leading-snug">
          You signed in with a temporary password
          {email ? (
            <>
              {' '}for <span className="font-mono font-medium break-all">{email}</span>
            </>
          ) : null}
          . Choose your own password before opening the workspace.
        </div>

        <PasswordChangeForm
          submitLabel="Save password and continue"
          secondaryAction={
            <button
              type="button"
              onClick={() => void signOut()}
              className="w-full min-h-[44px] px-4 py-2.5 text-sm font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50 inline-flex items-center justify-center gap-2 whitespace-nowrap"
            >
              <LogOut className="w-4 h-4" aria-hidden="true" />
              <span>Sign out</span>
            </button>
          }
        />
      </section>
    </main>
  );
}
