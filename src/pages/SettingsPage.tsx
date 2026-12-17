import Decimal from 'decimal.js';
import { Edit3, Search } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { SheetModal } from '../components/SheetModal';
import { ErrorBanner, SuccessBanner } from '../components/StateViews';
import { formatRoleLabel, useAuth } from '../lib/auth';
import { toFriendlySettingsError } from '../lib/errors';
import {
  decimalToPayloadNumber,
  formatMoney,
  formatPercent,
  parseDecimal,
} from '../lib/format';
import { getSupabaseClient } from '../lib/supabase';

const FALLBACK_TIMEZONES = [
  'Africa/Nairobi',
  'Africa/Kampala',
  'Africa/Dar_es_Salaam',
  'Africa/Kigali',
  'Africa/Addis_Ababa',
  'Africa/Lagos',
  'Africa/Johannesburg',
  'Africa/Cairo',
  'Europe/London',
  'Europe/Paris',
  'Asia/Dubai',
  'America/New_York',
  'UTC',
];

function getSupportedTimeZones(): string[] {
  try {
    const supportedValuesOf = (
      Intl as unknown as { supportedValuesOf?: (key: string) => string[] }
    ).supportedValuesOf;
    if (typeof supportedValuesOf === 'function') {
      const list = supportedValuesOf('timeZone');
      if (Array.isArray(list) && list.length > 0) {
        return list;
      }
    }
  } catch {
    // Fall back to curated timezone list
  }
  return FALLBACK_TIMEZONES;
}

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
  const supportedTimeZones = useMemo(() => getSupportedTimeZones(), []);

  const cutoffHour = orgSettings?.business_day_cutoff_hour;
  const formattedCutoff =
    cutoffHour !== undefined && cutoffHour !== null
      ? `${String(cutoffHour).padStart(2, '0')}:00 (hour ${cutoffHour})`
      : '—';

  const [editOpen, setEditOpen] = useState(false);
  const [businessName, setBusinessName] = useState('');
  const [currencyCode, setCurrencyCode] = useState('');
  const [timezone, setTimezone] = useState('');
  const [tzSearch, setTzSearch] = useState('');
  const [cutoffInput, setCutoffInput] = useState('4');
  const [requiredMarginInput, setRequiredMarginInput] = useState('');
  const [priceRoundingInput, setPriceRoundingInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);

  const filteredTimeZones = useMemo(() => {
    const q = tzSearch.trim().toLowerCase();
    const matches = q
      ? supportedTimeZones.filter((tz) => tz.toLowerCase().includes(q))
      : supportedTimeZones;

    if (timezone && !matches.includes(timezone)) {
      return [timezone, ...matches];
    }
    return matches;
  }, [supportedTimeZones, tzSearch, timezone]);

  const openEditModal = () => {
    if (!canManageSettings || !orgSettings) return;
    setBusinessName(orgSettings.business_name);
    setCurrencyCode(orgSettings.currency_code);
    setTimezone(orgSettings.timezone);
    setTzSearch('');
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
    setFormError(null);
    setSaveSuccess(null);
    setEditOpen(true);
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    if (!organizationId || !canManageSettings || !orgSettings) return;
    setFormError(null);

    const trimmedName = businessName.trim();
    const trimmedCurrency = currencyCode.trim().toUpperCase();
    const trimmedTimezone = timezone.trim();

    if (!trimmedName) {
      setFormError('Business name is required.');
      return;
    }
    if (!/^[A-Z]{3}$/.test(trimmedCurrency)) {
      setFormError('Currency code must be exactly 3 capital letters (e.g. KES).');
      return;
    }
    if (!trimmedTimezone || !supportedTimeZones.includes(trimmedTimezone)) {
      setFormError('Choose a time zone from the list.');
      return;
    }

    const parsedCutoff = Number(cutoffInput.trim());
    if (!Number.isInteger(parsedCutoff) || parsedCutoff < 0 || parsedCutoff > 23) {
      setFormError('Business day cutoff hour must be a whole number from 0 to 23.');
      return;
    }

    let payloadMargin: number | null = null;
    let payloadRounding: number | null = null;
    let marginChanged = false;
    let roundingChanged = false;

    if (canViewCosts) {
      const marginTrimmed = requiredMarginInput.trim();
      if (marginTrimmed.length === 0) {
        if (
          orgSettings.required_margin_pct !== null &&
          orgSettings.required_margin_pct !== undefined
        ) {
          setFormError('Default target margin is required (0 to 99.99%).');
          return;
        }
      } else {
        const marginDec = parseDecimal(marginTrimmed);
        if (!marginDec || marginDec.lt(0) || marginDec.gt(99.99)) {
          setFormError('Default target margin must be between 0 and 99.99%.');
          return;
        }
        const origMargin =
          orgSettings.required_margin_pct !== null &&
          orgSettings.required_margin_pct !== undefined
            ? new Decimal(orgSettings.required_margin_pct)
            : null;
        if (!origMargin || !marginDec.eq(origMargin)) {
          payloadMargin = decimalToPayloadNumber(marginDec, 2);
          marginChanged = true;
        }
      }

      const roundingTrimmed = priceRoundingInput.trim();
      if (roundingTrimmed.length === 0) {
        if (orgSettings.price_rounding !== null && orgSettings.price_rounding !== undefined) {
          setFormError('Price rounding step must be above 0.');
          return;
        }
      } else {
        const roundingDec = parseDecimal(roundingTrimmed);
        if (!roundingDec || roundingDec.lte(0)) {
          setFormError('Price rounding step must be above 0.');
          return;
        }
        const origRounding =
          orgSettings.price_rounding !== null && orgSettings.price_rounding !== undefined
            ? new Decimal(orgSettings.price_rounding)
            : null;
        if (!origRounding || !roundingDec.eq(origRounding)) {
          payloadRounding = decimalToPayloadNumber(roundingDec, 2);
          roundingChanged = true;
        }
      }
    }

    const nameChanged = trimmedName !== orgSettings.business_name;
    const currencyChanged = trimmedCurrency !== orgSettings.currency_code;
    const timezoneChanged = trimmedTimezone !== orgSettings.timezone;
    const cutoffChanged = parsedCutoff !== orgSettings.business_day_cutoff_hour;

    if (
      !nameChanged &&
      !currencyChanged &&
      !timezoneChanged &&
      !cutoffChanged &&
      !marginChanged &&
      !roundingChanged
    ) {
      setEditOpen(false);
      return;
    }

    setSaving(true);
    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.rpc('update_org_settings', {
        p_org: organizationId,
        p_business_name: nameChanged ? trimmedName : null,
        p_currency_code: currencyChanged ? trimmedCurrency : null,
        p_timezone: timezoneChanged ? trimmedTimezone : null,
        p_required_margin_pct: canViewCosts && marginChanged ? payloadMargin : null,
        p_price_rounding: canViewCosts && roundingChanged ? payloadRounding : null,
        p_business_day_cutoff_hour: cutoffChanged ? parsedCutoff : null,
        p_require_mfa_for_admins: null,
      });

      if (error) {
        setFormError(toFriendlySettingsError(error));
        return;
      }

      setEditOpen(false);
      setSaveSuccess('Settings saved');
      await reloadMembership();
    } catch (err) {
      setFormError(toFriendlySettingsError(err));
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
            <dt className="text-stone-500">Currency code</dt>
            <dd className="font-mono font-medium text-stone-900">
              {orgSettings?.currency_code ?? '—'}
            </dd>
          </div>
          <div className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
            <dt className="text-stone-500">Time zone</dt>
            <dd className="font-mono text-stone-900">
              {orgSettings?.timezone ?? '—'}
            </dd>
          </div>
          <div className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
            <div>
              <dt className="text-stone-500">Business day cutoff hour</dt>
              <p className="text-xs text-stone-400 mt-0.5">
                Sales after midnight count toward the previous day until this hour. 4 means 4:00 AM.
              </p>
            </div>
            <dd className="font-mono text-stone-900 shrink-0">
              {formattedCutoff}
            </dd>
          </div>
          <div className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
            <div>
              <dt className="text-stone-500">Require MFA for owners and admins</dt>
              <p className="text-xs text-stone-400 mt-0.5">
                Two-step sign-in setup is coming in a later update.
              </p>
            </div>
            <dd className="font-medium text-stone-900 shrink-0">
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
                <dt className="text-stone-500">Default target margin %</dt>
                <dd className="font-mono font-medium text-stone-900">
                  {orgSettings?.required_margin_pct !== null &&
                  orgSettings?.required_margin_pct !== undefined
                    ? formatPercent(orgSettings.required_margin_pct)
                    : '—'}
                </dd>
              </div>
              <div className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                <div>
                  <dt className="text-stone-500">Price rounding step</dt>
                  <p className="text-xs text-stone-400 mt-0.5">
                    Suggested prices are rounded up to this step
                  </p>
                </div>
                <dd className="font-mono font-medium text-stone-900 shrink-0">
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
                  maxLength={3}
                  value={currencyCode}
                  onChange={(e) => setCurrencyCode(e.target.value.toUpperCase())}
                  placeholder="KES"
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono uppercase bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
                />
                <p className="text-xs text-stone-500 mt-1">
                  Exactly 3 capital letters (e.g. KES).
                </p>
              </div>

              <div>
                <label
                  htmlFor="settings-cutoff"
                  className="block text-sm font-medium text-stone-700 mb-1.5"
                >
                  Business day cutoff hour (0–23)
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
                <p className="text-xs text-stone-500 mt-1">
                  Sales after midnight count toward the previous day until this hour. 4 means 4:00 AM.
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <label
                htmlFor="settings-timezone-search"
                className="block text-sm font-medium text-stone-700"
              >
                Time zone
              </label>
              <div className="relative">
                <Search
                  className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="settings-timezone-search"
                  type="search"
                  value={tzSearch}
                  onChange={(e) => setTzSearch(e.target.value)}
                  placeholder="Search time zones (e.g. Africa/Nairobi)..."
                  aria-label="Search time zones"
                  className="w-full min-h-[44px] pl-9 pr-3 py-2 text-sm bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
                />
              </div>
              <select
                id="settings-timezone"
                aria-label="Time zone"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
              >
                {filteredTimeZones.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
              <p className="text-xs text-stone-500">
                Showing {filteredTimeZones.length} of {supportedTimeZones.length} time zones.
              </p>
            </div>

            {canViewCosts && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label
                    htmlFor="settings-margin"
                    className="block text-sm font-medium text-stone-700 mb-1.5"
                  >
                    Default target margin %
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
                  <p className="text-xs text-stone-500 mt-1">0 to 99.99%</p>
                </div>

                <div>
                  <label
                    htmlFor="settings-rounding"
                    className="block text-sm font-medium text-stone-700 mb-1.5"
                  >
                    Price rounding step ({currencyCode || orgSettings?.currency_code || ''})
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
                  <p className="text-xs text-stone-500 mt-1">
                    Suggested prices are rounded up to this step
                  </p>
                </div>
              </div>
            )}

            <div className="bg-stone-50 border border-stone-200 rounded-lg px-3.5 py-3 space-y-1">
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="font-medium text-stone-700">
                  Require MFA for owners and admins
                </span>
                <span className="font-medium text-stone-900">
                  {orgSettings?.require_mfa_for_admins === undefined
                    ? '—'
                    : orgSettings.require_mfa_for_admins
                      ? 'Enabled'
                      : 'Disabled'}
                </span>
              </div>
              <p className="text-xs text-stone-500">
                Two-step sign-in setup is coming in a later update.
              </p>
            </div>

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
