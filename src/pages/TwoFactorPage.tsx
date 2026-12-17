import { Plus, ShieldCheck, Smartphone, Trash2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { MfaEnrollCard } from '../components/MfaEnrollCard';
import { SheetModal } from '../components/SheetModal';
import { EmptyState, ErrorBanner, SuccessBanner } from '../components/StateViews';
import { useAuth } from '../lib/auth';
import { toFriendlyError } from '../lib/errors';
import { getSupabaseClient } from '../lib/supabase';

function formatDateAdded(iso?: string): string {
  if (!iso) return 'Unknown date';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Unknown date';
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function TwoFactorPage() {
  const {
    role,
    orgSettings,
    currentAal,
    totpFactors,
    refreshMfaSessionAndReload,
  } = useAuth();

  const [addingDevice, setAddingDevice] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [pageSuccess, setPageSuccess] = useState<string | null>(null);

  // Remove device modal state
  const [removeTarget, setRemoveTarget] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [verifyCode, setVerifyCode] = useState('');
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      setVerifyCode('');
    };
  }, []);

  const isEnabled = totpFactors.length > 0;
  const isAdminOrOwner = role === 'owner' || role === 'admin';
  const businessRequiresMfa = orgSettings?.require_mfa_for_admins === true;

  const handleRequestRemove = (factorId: string, factorName: string) => {
    setPageError(null);
    setPageSuccess(null);
    setRemoveError(null);
    setVerifyCode('');

    if (isAdminOrOwner && businessRequiresMfa && totpFactors.length <= 1) {
      setPageError(
        "You can't remove your only authenticator because your role requires two-step sign-in. Add another device first.",
      );
      return;
    }

    setRemoveTarget({ id: factorId, name: factorName });
  };

  const closeRemoveModal = () => {
    setVerifyCode('');
    setRemoveError(null);
    setRemoveTarget(null);
  };

  const handleConfirmRemove = async (e: FormEvent) => {
    e.preventDefault();
    if (!removeTarget) return;
    setRemoveError(null);

    if (isAdminOrOwner && businessRequiresMfa && totpFactors.length <= 1) {
      setRemoveError(
        "You can't remove your only authenticator because your role requires two-step sign-in. Add another device first.",
      );
      return;
    }

    setRemoving(true);
    try {
      const supabase = getSupabaseClient();

      // Removing a factor requires an aal2 session; verify code first if at aal1
      if (currentAal !== 'aal2') {
        const normalizedCode = verifyCode.replace(/\D/g, '').slice(0, 6);
        if (normalizedCode.length !== 6) {
          setRemoveError('Enter the 6-digit code from your authenticator app.');
          return;
        }

        const factorToChallenge = totpFactors[0]?.id ?? removeTarget.id;
        const { error: verifyErr } = await supabase.auth.mfa.challengeAndVerify({
          factorId: factorToChallenge,
          code: normalizedCode,
        });

        if (verifyErr) {
          setRemoveError('That code is wrong or has expired. Try the new code.');
          return;
        }

        await supabase.auth.refreshSession();
      }

      const { error: unenrollErr } = await supabase.auth.mfa.unenroll({
        factorId: removeTarget.id,
      });

      if (unenrollErr) {
        setRemoveError(toFriendlyError(unenrollErr, 'Could not remove this device.'));
        return;
      }

      const removedName = removeTarget.name;
      setVerifyCode('');
      setRemoveTarget(null);
      await refreshMfaSessionAndReload();
      setPageSuccess(`Removed "${removedName}".`);
    } catch (err) {
      setRemoveError(toFriendlyError(err, 'Could not remove this device.'));
    } finally {
      setRemoving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-stone-900">
            Two-step sign-in
          </h1>
          <p className="text-sm text-stone-500 mt-0.5">
            Protect your account with a 6-digit code from an authenticator app.
          </p>
        </div>

        {!addingDevice && (
          <button
            type="button"
            onClick={() => {
              setPageError(null);
              setPageSuccess(null);
              setAddingDevice(true);
            }}
            className="min-h-[44px] px-4 py-2 rounded-lg bg-emerald-800 text-white text-sm font-medium hover:bg-emerald-900 inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Add a device</span>
          </button>
        )}
      </div>

      {pageError && <ErrorBanner message={pageError} />}
      {pageSuccess && <SuccessBanner message={pageSuccess} />}

      {/* Status Card */}
      <section className="bg-white border border-stone-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div
            className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
              isEnabled
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                : 'bg-stone-100 text-stone-600 border border-stone-200'
            }`}
          >
            <ShieldCheck className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-stone-900">Status</h2>
              <span
                className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold border ${
                  isEnabled
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-stone-100 text-stone-700 border-stone-200'
                }`}
              >
                {isEnabled ? 'On' : 'Off'}
              </span>
            </div>
            <p className="text-xs text-stone-500 mt-1">
              {isEnabled
                ? totpFactors.length === 1
                  ? 'Two-step sign-in is active. We recommend adding a second device as a backup.'
                  : `${totpFactors.length} verified authenticator devices are active on your account.`
                : 'Add an authenticator app to require a 6-digit code when you sign in.'}
            </p>
          </div>
        </div>
      </section>

      {/* Add Device Inline Card */}
      {addingDevice && (
        <section className="bg-white border border-stone-200 rounded-xl p-5 space-y-4">
          <div className="border-b border-stone-100 pb-3">
            <h2 className="text-base font-semibold text-stone-900">Add a device</h2>
            <p className="text-xs text-stone-500 mt-0.5">
              {isEnabled
                ? 'We recommend adding a second device as a backup in case you lose access to your main phone.'
                : 'Follow these steps to turn on two-step sign-in for your account.'}
            </p>
          </div>

          <MfaEnrollCard
            defaultFriendlyName={isEnabled ? 'Backup phone' : 'Phone'}
            onSuccess={() => {
              setAddingDevice(false);
              setPageSuccess('Two-step sign-in is on for your account');
            }}
            onCancel={() => setAddingDevice(false)}
          />
        </section>
      )}

      {/* Verified Authenticators List */}
      <section className="bg-white border border-stone-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 bg-stone-50/70 border-b border-stone-100 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-stone-900">
            Verified authenticators
          </h2>
          {isEnabled && totpFactors.length === 1 && !addingDevice && (
            <span className="text-xs text-stone-500">
              Tip: add a second device as a backup
            </span>
          )}
        </div>

        {totpFactors.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="No authenticator devices yet"
              description="Turn on two-step sign-in by adding an authenticator app. Anyone can enable this for their own account."
              action={
                !addingDevice ? (
                  <button
                    type="button"
                    onClick={() => setAddingDevice(true)}
                    className="min-h-[44px] px-4 py-2 rounded-lg bg-emerald-800 text-white text-sm font-medium hover:bg-emerald-900 inline-flex items-center gap-2 whitespace-nowrap"
                  >
                    <Plus className="w-4 h-4" aria-hidden="true" />
                    <span>Add a device</span>
                  </button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <ul className="divide-y divide-stone-100">
            {totpFactors.map((factor, idx) => {
              const name = factor.friendly_name || `Authenticator ${idx + 1}`;
              return (
                <li
                  key={factor.id}
                  className="px-5 py-4 flex items-center justify-between gap-4"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-lg bg-stone-100 text-stone-600 flex items-center justify-center shrink-0">
                      <Smartphone className="w-4 h-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-stone-900 truncate">{name}</p>
                      <p className="text-xs text-stone-500">
                        Added {formatDateAdded(factor.created_at)}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleRequestRemove(factor.id, name)}
                    className="min-h-[40px] px-3 py-1.5 text-xs font-medium rounded-lg border border-red-200 bg-white text-red-700 hover:bg-red-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Remove</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Confirm Remove Device Modal */}
      <SheetModal
        open={removeTarget !== null}
        onClose={closeRemoveModal}
        title="Remove authenticator"
        subtitle={removeTarget?.name}
      >
        {removeTarget && (
          <form onSubmit={(e) => void handleConfirmRemove(e)} className="space-y-4">
            {removeError && <ErrorBanner message={removeError} />}

            <p className="text-sm text-stone-700 leading-relaxed">
              Remove <span className="font-semibold">{removeTarget.name}</span>? You will no
              longer be able to use codes from this device to sign in.
            </p>

            {currentAal !== 'aal2' && (
              <div>
                <label
                  htmlFor="remove-device-code"
                  className="block text-sm font-medium text-stone-700 mb-1.5"
                >
                  Confirm your current 6-digit authenticator code first
                </label>
                <input
                  id="remove-device-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]*"
                  maxLength={6}
                  required
                  value={verifyCode}
                  onChange={(e) =>
                    setVerifyCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                  }
                  placeholder="123456"
                  className="w-full min-h-[48px] px-3.5 py-2.5 text-center tracking-[0.35em] text-lg font-mono bg-white border border-stone-300 rounded-lg text-stone-900 focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
                />
              </div>
            )}

            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={removing}
                onClick={closeRemoveModal}
                className="min-h-[44px] px-4 py-2 text-sm font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={removing || (currentAal !== 'aal2' && verifyCode.length !== 6)}
                className="min-h-[44px] px-4 py-2 text-sm font-semibold rounded-lg bg-red-700 text-white hover:bg-red-800 disabled:opacity-60 whitespace-nowrap"
              >
                {removing ? 'Removing...' : 'Remove device'}
              </button>
            </div>
          </form>
        )}
      </SheetModal>
    </div>
  );
}
