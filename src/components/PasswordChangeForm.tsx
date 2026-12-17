import { Eye, EyeOff } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { ErrorBanner } from './StateViews';
import { useAuth } from '../lib/auth';

interface PasswordChangeFormProps {
  submitLabel?: string;
  onSuccess?: () => void;
  secondaryAction?: React.ReactNode;
}

export function PasswordChangeForm({
  submitLabel = 'Save new password',
  onSuccess,
  secondaryAction,
}: PasswordChangeFormProps) {
  const { completeRequiredPasswordChange } = useAuth();
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      setNewPassword('');
      setConfirmPassword('');
    };
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (newPassword.length < 10 || newPassword.length > 72) {
      setError('Password must be 10 to 72 characters.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('The two passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await completeRequiredPasswordChange(newPassword);
      if (result.error) {
        setError(result.error);
        return;
      }
      setNewPassword('');
      setConfirmPassword('');
      onSuccess?.();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4" noValidate>
      {error && <ErrorBanner message={error} />}

      <div>
        <label
          htmlFor="password-change-new"
          className="block text-sm font-medium text-stone-700 mb-1.5"
        >
          New password
        </label>
        <div className="relative">
          <input
            id="password-change-new"
            type={showNewPassword ? 'text' : 'password'}
            autoComplete="new-password"
            minLength={10}
            maxLength={72}
            required
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="Minimum 10 characters"
            className="w-full min-h-[48px] pl-3.5 pr-12 py-2.5 text-base sm:text-sm bg-white border border-stone-300 rounded-lg text-stone-900 focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
          />
          <button
            type="button"
            onClick={() => setShowNewPassword((prev) => !prev)}
            aria-label={showNewPassword ? 'Hide password' : 'Show password'}
            className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-stone-500 hover:text-stone-800"
          >
            {showNewPassword ? (
              <EyeOff className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Eye className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </div>
        <p className="text-xs text-stone-500 mt-1">
          Must be 10 to 72 characters. Choose something hard to guess that you do not use elsewhere.
        </p>
      </div>

      <div>
        <label
          htmlFor="password-change-confirm"
          className="block text-sm font-medium text-stone-700 mb-1.5"
        >
          Confirm password
        </label>
        <div className="relative">
          <input
            id="password-change-confirm"
            type={showConfirmPassword ? 'text' : 'password'}
            autoComplete="new-password"
            minLength={10}
            maxLength={72}
            required
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Re-enter your new password"
            className="w-full min-h-[48px] pl-3.5 pr-12 py-2.5 text-base sm:text-sm bg-white border border-stone-300 rounded-lg text-stone-900 focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
          />
          <button
            type="button"
            onClick={() => setShowConfirmPassword((prev) => !prev)}
            aria-label={showConfirmPassword ? 'Hide password confirmation' : 'Show password confirmation'}
            className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-stone-500 hover:text-stone-800"
          >
            {showConfirmPassword ? (
              <EyeOff className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Eye className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      <button
        type="submit"
        disabled={submitting}
        className="w-full min-h-[48px] px-4 py-3 text-sm font-semibold rounded-lg bg-emerald-800 text-white hover:bg-emerald-900 active:scale-[0.99] transition-colors disabled:opacity-60 whitespace-nowrap"
      >
        {submitting ? 'Saving password...' : submitLabel}
      </button>

      {secondaryAction}
    </form>
  );
}
