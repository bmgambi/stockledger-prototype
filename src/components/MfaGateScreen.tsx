import { ChefHat, LogOut, ShieldCheck } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { MfaEnrollCard } from './MfaEnrollCard';
import { ErrorBanner } from './StateViews';
import { useAuth } from '../lib/auth';
import { getSupabaseClient } from '../lib/supabase';

const MAX_WRONG_ATTEMPTS = 5;
const LOCKOUT_SECONDS = 60;

export function MfaGateScreen() {
  const {
    email,
    orgSettings,
    totpFactors,
    mfaGateMode,
    refreshMfaSessionAndReload,
    signOut,
  } = useAuth();

  const [code, setCode] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wrongAttempts, setWrongAttempts] = useState(0);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [showLostDevice, setShowLostDevice] = useState(false);
  const verifyingRef = useRef(false);

  useEffect(() => {
    return () => {
      setCode('');
    };
  }, []);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSeconds((prev) => {
        if (prev <= 1) {
          setWrongAttempts(0);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds]);

  const submitCode = async (rawCode: string) => {
    if (verifyingRef.current || cooldownSeconds > 0) return;
    setError(null);

    const factorId = totpFactors[0]?.id;
    if (!factorId) {
      setError('No authenticator factor found. Sign out and try again.');
      return;
    }

    const normalizedCode = rawCode.replace(/\D/g, '').slice(0, 6);
    if (normalizedCode.length !== 6) {
      setError('Enter the 6-digit code from your authenticator app.');
      return;
    }

    verifyingRef.current = true;
    setVerifying(true);
    try {
      const supabase = getSupabaseClient();
      const { error: verifyErr } = await supabase.auth.mfa.challengeAndVerify({
        factorId,
        code: normalizedCode,
      });

      if (verifyErr) {
        const nextAttempts = wrongAttempts + 1;
        setWrongAttempts(nextAttempts);
        setCode('');
        if (nextAttempts >= MAX_WRONG_ATTEMPTS) {
          setCooldownSeconds(LOCKOUT_SECONDS);
          setError('Too many attempts. Wait a minute and try again.');
        } else {
          setError('That code is wrong or has expired. Try the new code.');
        }
        return;
      }

      setCode('');
      setWrongAttempts(0);
      await refreshMfaSessionAndReload();
    } catch {
      const nextAttempts = wrongAttempts + 1;
      setWrongAttempts(nextAttempts);
      setCode('');
      if (nextAttempts >= MAX_WRONG_ATTEMPTS) {
        setCooldownSeconds(LOCKOUT_SECONDS);
        setError('Too many attempts. Wait a minute and try again.');
      } else {
        setError('That code is wrong or has expired. Try the new code.');
      }
    } finally {
      verifyingRef.current = false;
      setVerifying(false);
    }
  };

  const handleVerifySubmit = async (e: FormEvent) => {
    e.preventDefault();
    await submitCode(code);
  };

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
                {mfaGateMode === 'enroll'
                  ? 'Set up two-step sign-in'
                  : 'Enter your sign-in code'}
              </h1>
            </div>
          </div>
          <ShieldCheck className="w-5 h-5 text-emerald-800 shrink-0 mt-1" aria-hidden="true" />
        </div>

        {mfaGateMode === 'enroll' ? (
          <div className="space-y-4">
            <div className="bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-3 text-sm text-amber-950 leading-snug">
              Two-step sign-in is required for owners and admins
              {email ? (
                <>
                  {' '}for <span className="font-mono font-medium break-all">{email}</span>
                </>
              ) : null}
              .
            </div>

            <MfaEnrollCard />

            <div className="text-center pt-1">
              <button
                type="button"
                onClick={() => {
                  setCode('');
                  void signOut();
                }}
                className="min-h-[44px] px-4 py-2 text-sm font-medium text-stone-600 hover:text-stone-900 inline-flex items-center justify-center gap-1.5 underline underline-offset-4"
              >
                <LogOut className="w-4 h-4" aria-hidden="true" />
                <span>Sign out</span>
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={(e) => void handleVerifySubmit(e)} className="space-y-4" noValidate>
            <p className="text-sm text-stone-600 leading-relaxed">
              Open your authenticator app and type the current 6-digit code.
            </p>

            {error && <ErrorBanner message={error} />}

            <div>
              <label
                htmlFor="mfa-verify-code"
                className="block text-sm font-medium text-stone-700 mb-1.5"
              >
                6-digit code
              </label>
              <input
                id="mfa-verify-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]*"
                maxLength={6}
                autoFocus
                required
                disabled={cooldownSeconds > 0}
                value={code}
                onChange={(e) => {
                  const next = e.target.value.replace(/\D/g, '').slice(0, 6);
                  setCode(next);
                  if (next.length === 6 && cooldownSeconds === 0) {
                    void submitCode(next);
                  }
                }}
                placeholder="123456"
                className="w-full min-h-[48px] px-3.5 py-2.5 text-center tracking-[0.35em] text-lg font-mono bg-white border border-stone-300 rounded-lg text-stone-900 disabled:bg-stone-100 disabled:text-stone-400 focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
              />
            </div>

            <button
              type="submit"
              disabled={verifying || code.length !== 6 || cooldownSeconds > 0}
              className="w-full min-h-[48px] px-4 py-3 text-sm font-semibold rounded-lg bg-emerald-800 text-white hover:bg-emerald-900 active:scale-[0.99] transition-colors disabled:opacity-60 whitespace-nowrap"
            >
              {cooldownSeconds > 0
                ? `Wait ${cooldownSeconds}s`
                : verifying
                  ? 'Verifying...'
                  : 'Verify'}
            </button>

            <div className="pt-1 space-y-3 text-center">
              <div>
                <button
                  type="button"
                  aria-expanded={showLostDevice}
                  onClick={() => setShowLostDevice((prev) => !prev)}
                  className="text-xs font-medium text-stone-500 hover:text-stone-800 underline underline-offset-4 py-1"
                >
                  Lost your device?
                </button>
              </div>

              {showLostDevice && (
                <div className="text-left bg-stone-50 border border-stone-200 rounded-lg px-3.5 py-3 text-xs text-stone-700 leading-relaxed">
                  Ask another owner of your business to contact whoever manages the system, or follow the recovery guide in{' '}
                  <span className="font-mono text-stone-900">docs/MFA_RECOVERY.md</span>.
                </div>
              )}

              <div>
                <button
                  type="button"
                  onClick={() => {
                    setCode('');
                    void signOut();
                  }}
                  className="min-h-[44px] px-4 py-2 text-sm font-medium text-stone-600 hover:text-stone-900 inline-flex items-center justify-center gap-1.5 underline underline-offset-4"
                >
                  <LogOut className="w-4 h-4" aria-hidden="true" />
                  <span>Sign out</span>
                </button>
              </div>
            </div>
          </form>
        )}
      </section>
    </main>
  );
}
