import { Check, Copy, RefreshCw, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ErrorBanner } from './StateViews';
import { useAuth } from '../lib/auth';
import { toFriendlyError } from '../lib/errors';
import { getSupabaseClient } from '../lib/supabase';

interface EnrollState {
  factorId: string;
  qrCode: string;
  secret: string;
  friendlyName: string;
}

interface MfaEnrollCardProps {
  defaultFriendlyName?: string;
  onSuccess?: () => void;
  onCancel?: () => void;
}

function formatSecretGroups(secret: string): string {
  const clean = secret.replace(/\s+/g, '');
  const groups = clean.match(/.{1,4}/g);
  return groups ? groups.join(' ') : clean;
}

export function MfaEnrollCard({
  defaultFriendlyName = 'Phone',
  onSuccess,
  onCancel,
}: MfaEnrollCardProps) {
  const { refreshMfaSessionAndReload } = useAuth();
  const [friendlyName, setFriendlyName] = useState(defaultFriendlyName);
  const [enrollData, setEnrollData] = useState<EnrollState | null>(null);
  const [loadingEnroll, setLoadingEnroll] = useState(true);
  const [enrollError, setEnrollError] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const verifyingRef = useRef(false);

  const startEnrollment = useCallback(async (labelToUse: string) => {
    const cleanLabel = labelToUse.trim() || 'Phone';
    setLoadingEnroll(true);
    setEnrollError(null);
    setVerifyError(null);
    setCode('');
    setCopiedSecret(false);

    try {
      const supabase = getSupabaseClient();

      // Remove any leftover unverified factors before enrolling
      const { data: existingFactors } = await supabase.auth.mfa.listFactors();
      const unverified = (existingFactors?.all ?? []).filter(
        (f) => f.status !== 'verified',
      );
      for (const factor of unverified) {
        await supabase.auth.mfa.unenroll({ factorId: factor.id });
      }

      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: 'totp',
        friendlyName: cleanLabel,
      });

      if (error || !data?.totp) {
        setEnrollError(
          toFriendlyError(
            error ?? { message: 'Unable to start authenticator setup.' },
            'Unable to start authenticator setup.',
          ),
        );
        setEnrollData(null);
        return;
      }

      setEnrollData({
        factorId: data.id,
        qrCode: data.totp.qr_code,
        secret: data.totp.secret,
        friendlyName: cleanLabel,
      });
    } catch (err) {
      setEnrollError(toFriendlyError(err, 'Unable to start authenticator setup.'));
      setEnrollData(null);
    } finally {
      setLoadingEnroll(false);
    }
  }, []);

  useEffect(() => {
    void startEnrollment(defaultFriendlyName);
    return () => {
      // Never retain secret, QR data, or code after unmount
      setEnrollData(null);
      setCode('');
    };
  }, [defaultFriendlyName, startEnrollment]);

  const handleCopySecret = async () => {
    if (!enrollData?.secret) return;
    try {
      await navigator.clipboard.writeText(enrollData.secret);
      setCopiedSecret(true);
      window.setTimeout(() => setCopiedSecret(false), 1500);
    } catch {
      // Clipboard API unavailable
    }
  };

  const submitCode = async (rawCode: string) => {
    if (!enrollData || verifyingRef.current) return;
    setVerifyError(null);

    const normalizedCode = rawCode.replace(/\D/g, '').slice(0, 6);
    if (normalizedCode.length !== 6) {
      setVerifyError('Enter the 6-digit code from your authenticator app.');
      return;
    }

    verifyingRef.current = true;
    setVerifying(true);
    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.auth.mfa.challengeAndVerify({
        factorId: enrollData.factorId,
        code: normalizedCode,
      });

      if (error) {
        setVerifyError('That code is wrong or has expired. Try the new code.');
        return;
      }

      setEnrollData(null);
      setCode('');
      await refreshMfaSessionAndReload('Two-step sign-in is on for your account');
      onSuccess?.();
    } catch {
      setVerifyError('That code is wrong or has expired. Try the new code.');
    } finally {
      verifyingRef.current = false;
      setVerifying(false);
    }
  };

  const handleVerify = async (e: FormEvent) => {
    e.preventDefault();
    await submitCode(code);
  };

  if (loadingEnroll) {
    return (
      <div className="py-6 text-center space-y-2" aria-busy="true">
        <RefreshCw className="w-5 h-5 text-emerald-800 animate-spin mx-auto" aria-hidden="true" />
        <p className="text-sm text-stone-600">Preparing your QR code...</p>
      </div>
    );
  }

  if (enrollError || !enrollData) {
    return (
      <div className="space-y-3">
        <ErrorBanner
          message={enrollError || 'Unable to start authenticator setup.'}
          onRetry={() => void startEnrollment(friendlyName)}
        />
        {onCancel && (
          <button
            type="button"
            onClick={() => {
              setEnrollData(null);
              setCode('');
              onCancel();
            }}
            className="w-full min-h-[44px] px-4 py-2 text-sm font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
          >
            Cancel
          </button>
        )}
      </div>
    );
  }

  const qrSrc = enrollData.qrCode.startsWith('data:image/')
    ? enrollData.qrCode
    : `data:image/svg+xml;utf-8,${encodeURIComponent(enrollData.qrCode)}`;

  const labelDirty =
    (friendlyName.trim() || 'Phone') !== enrollData.friendlyName;

  return (
    <form onSubmit={(e) => void handleVerify(e)} className="space-y-4" noValidate>
      {/* Step 1 */}
      <div className="space-y-2">
        <p className="text-sm font-medium text-stone-900">
          1. Install an authenticator app (Google Authenticator, Microsoft Authenticator, Authy or 2FAS).
        </p>

        <div className="flex items-end gap-2">
          <div className="flex-1">
            <label
              htmlFor="mfa-friendly-name"
              className="block text-xs font-medium text-stone-600 mb-1"
            >
              Device name
            </label>
            <input
              id="mfa-friendly-name"
              type="text"
              maxLength={40}
              value={friendlyName}
              onChange={(e) => setFriendlyName(e.target.value)}
              placeholder="Phone"
              className="w-full min-h-[40px] px-3 py-1.5 text-sm bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
            />
          </div>
          {labelDirty && (
            <button
              type="button"
              onClick={() => void startEnrollment(friendlyName)}
              className="min-h-[40px] px-3 py-1.5 text-xs font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50 whitespace-nowrap"
            >
              Update QR
            </button>
          )}
        </div>
      </div>

      {/* Step 2 */}
      <div className="bg-stone-50 border border-stone-200 rounded-xl p-4 space-y-3">
        <p className="text-sm font-medium text-stone-900">
          2. Scan this QR code
        </p>

        <div className="flex justify-center">
          <div className="inline-flex items-center justify-center bg-white p-2.5 rounded-xl border border-stone-200">
            <img
              src={qrSrc}
              alt="Authenticator app QR code"
              className="w-44 h-44 object-contain"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <p className="text-xs font-medium text-stone-600">
            Can&apos;t scan? Type this key:
          </p>
          <div className="flex items-center gap-2">
            <code className="flex-1 min-w-0 px-2.5 py-2 rounded-lg bg-white border border-stone-200 text-xs font-mono text-stone-900 tracking-wider break-all select-all">
              {formatSecretGroups(enrollData.secret)}
            </code>
            <button
              type="button"
              onClick={() => void handleCopySecret()}
              className="min-h-[38px] px-2.5 py-1.5 text-xs font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-100 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              {copiedSecret ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Step 3 */}
      <div className="space-y-2">
        <label
          htmlFor="mfa-enroll-code"
          className="block text-sm font-medium text-stone-900"
        >
          3. Enter the 6-digit code from the app
        </label>

        {verifyError && <ErrorBanner message={verifyError} />}

        <input
          id="mfa-enroll-code"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={6}
          required
          value={code}
          onChange={(e) => {
            const next = e.target.value.replace(/\D/g, '').slice(0, 6);
            setCode(next);
            if (next.length === 6) {
              void submitCode(next);
            }
          }}
          placeholder="123456"
          className="w-full min-h-[48px] px-3.5 py-2.5 text-center tracking-[0.35em] text-lg font-mono bg-white border border-stone-300 rounded-lg text-stone-900 focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
        />
      </div>

      <button
        type="submit"
        disabled={verifying || code.length !== 6}
        className="w-full min-h-[48px] px-4 py-3 text-sm font-semibold rounded-lg bg-emerald-800 text-white hover:bg-emerald-900 active:scale-[0.99] transition-colors disabled:opacity-60 inline-flex items-center justify-center gap-2 whitespace-nowrap"
      >
        <ShieldCheck className="w-4 h-4" aria-hidden="true" />
        <span>{verifying ? 'Verifying...' : 'Verify'}</span>
      </button>

      {onCancel && (
        <button
          type="button"
          onClick={() => {
            setEnrollData(null);
            setCode('');
            onCancel();
          }}
          className="w-full min-h-[44px] px-4 py-2 text-sm font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
        >
          Cancel
        </button>
      )}
    </form>
  );
}
