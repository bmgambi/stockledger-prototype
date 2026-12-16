import { Edit3 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { SheetModal } from '../components/SheetModal';
import { ErrorBanner, SuccessBanner } from '../components/StateViews';
import { formatRoleLabel, useAuth } from '../lib/auth';
import { toFriendlyError } from '../lib/errors';
import {
  decimalToPayloadNumber,
  formatMoney,
  formatPercent,
  parseDecimal,
} from '../lib/format';
import { getSupabaseClient } from '../lib/supabase';

export function SettingsPage() {
  const {
    organizationId,
    orgSettings,
    email,
    role,
    permissions,
    can,
    reloadMembership,
  } = useAuth();

  const canViewCosts = can('costs.view');
  const canManageSettings = can('settings.manage');
  const sortedPermissions = Array.from(permissions).sort((a, b) => a.localeCompare(b));

  const cutoffHour = orgSettings?.business_day_cutoff_hour;
  const formattedCutoff =
    cutoffHour !== undefined && cutoffHour !== null
      ? `${String(cutoffHour).padStart(2, '0')}:00 (hour ${cutoffHour})`
      : '—';

  const [editOpen, setEditOpen] = useState(false);
  const [businessName, setBusinessName] = useState('');
  const [currencyCode, setCurrencyCode] = useState('');
  const [timezone, setTimezone] = useState('');
  const [cutoffInput, setCutoffInput] = useState('4');
  const [requiredMarginInput, setRequiredMarginInput] = useState('');
  const [priceRoundingInput, setPriceRoundingInput] = useState('');
  const [requireMfa, setRequireMfa] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);

  const openEditModal = () => {
    if (!canManageSettings || !orgSettings) return;
    setBusinessName(orgSettings.business_name);
    setCurrencyCode(orgSettings.currency_code);
    setTimezone(orgSettings.timezone);
    setCutoffInput(String(orgSettings.business_day_cutoff_hour ?? 4));
    setRequiredMarginInput(
      canViewCosts &&
        orgSettings.required_margin_pct !== null &&
        orgSettings.required_margin_pct !== undefined
        ? String(orgSettings.required_margin_pct)
        : '',
    );
    setPriceRoundingInput(
      canViewCosts &&
        orgSettings.price_rounding !== null &&
        orgSettings.price_rounding !== undefined
        ? String(orgSettings.price_rounding)
        : '',
    );
    setRequireMfa(orgSettings.require_mfa_for_admins ?? true);
    setFormError(null);
    setEditOpen(true);
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    if (!organizationId || !canManageSettings) return;
    setFormError(null);

    const trimmedName = businessName.trim();
    const trimmedCurrency = currencyCode.trim().toUpperCase();
    const trimmedTimezone = timezone.trim();

    if (!trimmedName) {
      setFormError('Business name is required.');
      return;
    }
    if (!trimmedCurrency) {
      setFormError('Currency code is required.');
      return;
    }
    if (!trimmedTimezone) {
      setFormError('Timezone is required.');
      return;
    }

    const parsedCutoff = Number(cutoffInput.trim());
    if (!Number.isInteger(parsedCutoff) || parsedCutoff < 0 || parsedCutoff > 23) {
      setFormError('Business-day cutoff hour must be a whole number from 0 to 23.');
      return;
    }

    let payloadMargin: number | null = null;
    let payloadRounding: number | null = null;

    if (canViewCosts) {
      if (requiredMarginInput.trim().length > 0) {
        const marginDec = parseDecimal(requiredMarginInput);
        if (!marginDec || marginDec.lt(0) || marginDec.gt(99.99)) {
          setFormError('Target margin must be between 0 and 99.99%.');
          return;
        }
        payloadMargin = decimalToPayloadNumber(marginDec, 2);
      }

      if (priceRoundingInput.trim().length > 0) {
        const roundingDec = parseDecimal(priceRoundingInput);
        if (!roundingDec || roundingDec.lte(0)) {
          setFormError('Price rounding step must be greater than 0.');
          return;
        }
        payloadRounding = decimalToPayloadNumber(roundingDec, 2);
      }
    }

    setSaving(true);
    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.rpc('update_org_settings', {
        p_org: organizationId,
        p_business_name: trimmedName,
        p_currency_code: trimmedCurrency,
        p_timezone: trimmedTimezone,
        p_required_margin_pct: canViewCosts ? payloadMargin : null,
        p_price_rounding: canViewCosts ? payloadRounding : null,
        p_business_day_cutoff_hour: parsedCutoff,
        p_require_mfa_for_admins: requireMfa,
      });

      if (error) {
        setFormError(toFriendlyError(error));
        return;
      }

      setEditOpen(false);
      setSaveSuccess('Business settings updated.');
      await reloadMembership();
    } catch (err) {
      setFormError(toFriendlyError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-stone-900">
            Settings
          </h1>
          <p className="text-sm text-stone-500 mt-0.5">
            {canManageSettings
              ? 'Manage business configuration and review your signed-in permissions.'
              : 'Business configuration and your signed-in account permissions (read-only).'}
          </p>
        </div>

        {canManageSettings && orgSettings && (
          <button
            type="button"
            onClick={openEditModal}
            className="min-h-[44px] px-4 py-2 rounded-lg bg-emerald-800 text-white text-sm font-medium hover:bg-emerald-900 inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
          >
            <Edit3 className="w-4 h-4" aria-hidden="true" />
            <span>Edit settings</span>
          </button>
        )}
      </div>

      {saveSuccess && <SuccessBanner message={saveSuccess} />}

      {/* Business Settings */}
      <section className="bg-white border border-stone-200 rounded-xl divide-y divide-stone-100">
        <div className="px-5 py-3.5 bg-stone-50/70">
          <h2 className="text-sm font-semibold text-stone-900">Business details</h2>
        </div>

        <dl className="divide-y divide-stone-100 text-sm">
          <div className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
            <dt className="text-stone-500">Business name</dt>
            <dd className="font-medium text-stone-900">
              {orgSettings?.business_name ?? '—'}
            </dd>
          </div>
          <div className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
            <dt className="text-stone-500">Currency</dt>
            <dd className="font-mono font-medium text-stone-900">
              {orgSettings?.currency_code ?? '—'}
            </dd>
          </div>
          <div className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
            <dt className="text-stone-500">Timezone</dt>
            <dd className="font-mono text-stone-900">
              {orgSettings?.timezone ?? '—'}
            </dd>
          </div>
          <div className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
            <dt className="text-stone-500">Business-day cutoff hour</dt>
            <dd className="font-mono text-stone-900">
              {formattedCutoff}
            </dd>
          </div>
          <div className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
            <dt className="text-stone-500">Require MFA for admins</dt>
            <dd className="font-medium text-stone-900">
              {orgSettings?.require_mfa_for_admins === undefined
                ? '—'
                : orgSettings.require_mfa_for_admins
                  ? 'Enabled'
                  : 'Disabled'}
            </dd>
          </div>
          {canViewCosts && (
            <>
              <div className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                <dt className="text-stone-500">Default target margin</dt>
                <dd className="font-mono font-medium text-stone-900">
                  {orgSettings?.required_margin_pct !== null &&
                  orgSettings?.required_margin_pct !== undefined
                    ? formatPercent(orgSettings.required_margin_pct)
                    : '—'}
                </dd>
              </div>
              <div className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                <dt className="text-stone-500">Suggested price rounding step</dt>
                <dd className="font-mono font-medium text-stone-900">
                  {orgSettings?.price_rounding !== null &&
                  orgSettings?.price_rounding !== undefined
                    ? formatMoney(orgSettings.price_rounding, orgSettings.currency_code)
                    : '—'}
                </dd>
              </div>
            </>
          )}
        </dl>
      </section>

      {/* Signed-in Role & Permissions */}
      <section className="bg-white border border-stone-200 rounded-xl divide-y divide-stone-100">
        <div className="px-5 py-3.5 bg-stone-50/70">
          <h2 className="text-sm font-semibold text-stone-900">Account & permissions</h2>
        </div>

        <dl className="divide-y divide-stone-100 text-sm">
          <div className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
            <dt className="text-stone-500">Signed-in email</dt>
            <dd className="font-mono text-stone-900">{email ?? '—'}</dd>
          </div>
          <div className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
            <dt className="text-stone-500">Role</dt>
            <dd className="font-medium text-stone-900">{formatRoleLabel(role)}</dd>
          </div>
          <div className="px-5 py-4 space-y-2">
            <dt className="text-stone-500">Permissions</dt>
            <dd>
              {sortedPermissions.length === 0 ? (
                <span className="text-stone-500">No permissions assigned</span>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {sortedPermissions.map((perm) => (
                    <span
                      key={perm}
                      className="inline-flex items-center px-2.5 py-1 rounded-md text-xs font-mono bg-stone-100 text-stone-800 border border-stone-200"
                    >
                      {perm}
                    </span>
                  ))}
                </div>
              )}
            </dd>
          </div>
        </dl>
      </section>

      {/* Edit Settings Modal */}
      {canManageSettings && (
        <SheetModal
          open={editOpen}
          onClose={() => setEditOpen(false)}
          title="Edit business settings"
          subtitle="Updates apply across your organization."
        >
          <form onSubmit={(e) => void handleSaveSettings(e)} className="space-y-4">
            {formError && <ErrorBanner message={formError} />}

            <div>
              <label
                htmlFor="settings-business-name"
                className="block text-sm font-medium text-stone-700 mb-1.5"
              >
                Business name
              </label>
              <input
                id="settings-business-name"
                type="text"
                required
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="settings-currency"
                  className="block text-sm font-medium text-stone-700 mb-1.5"
                >
                  Currency code
                </label>
                <input
                  id="settings-currency"
                  type="text"
                  required
                  value={currencyCode}
                  onChange={(e) => setCurrencyCode(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono uppercase bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
                />
              </div>

              <div>
                <label
                  htmlFor="settings-cutoff"
                  className="block text-sm font-medium text-stone-700 mb-1.5"
                >
                  Business-day cutoff hour (0–23)
                </label>
                <input
                  id="settings-cutoff"
                  type="number"
                  min={0}
                  max={23}
                  required
                  value={cutoffInput}
                  onChange={(e) => setCutoffInput(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="settings-timezone"
                className="block text-sm font-medium text-stone-700 mb-1.5"
              >
                Timezone
              </label>
              <input
                id="settings-timezone"
                type="text"
                required
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                placeholder="Africa/Nairobi"
                className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
              />
            </div>

            {canViewCosts && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label
                    htmlFor="settings-margin"
                    className="block text-sm font-medium text-stone-700 mb-1.5"
                  >
                    Default target margin (%)
                  </label>
                  <input
                    id="settings-margin"
                    type="text"
                    inputMode="decimal"
                    value={requiredMarginInput}
                    onChange={(e) => setRequiredMarginInput(e.target.value)}
                    placeholder="60.00"
                    className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
                  />
                </div>

                <div>
                  <label
                    htmlFor="settings-rounding"
                    className="block text-sm font-medium text-stone-700 mb-1.5"
                  >
                    Suggested price rounding ({currencyCode || orgSettings?.currency_code || ''})
                  </label>
                  <input
                    id="settings-rounding"
                    type="text"
                    inputMode="decimal"
                    value={priceRoundingInput}
                    onChange={(e) => setPriceRoundingInput(e.target.value)}
                    placeholder="10.00"
                    className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
                  />
                </div>
              </div>
            )}

            <label className="min-h-[44px] flex items-center gap-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={requireMfa}
                onChange={(e) => setRequireMfa(e.target.checked)}
                className="w-4 h-4 rounded border-stone-300 text-emerald-800 focus:ring-emerald-800"
              />
              <span className="text-sm text-stone-700">
                Require MFA for admins and owners
              </span>
            </label>

            <div className="pt-2 flex flex-col-reverse sm:flex-row justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setEditOpen(false)}
                className="min-h-[44px] px-4 py-2 text-sm font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-emerald-800 text-white hover:bg-emerald-900 disabled:opacity-60"
              >
                {saving ? 'Saving...' : 'Save settings'}
              </button>
            </div>
          </form>
        </SheetModal>
      )}
    </div>
  );
}
