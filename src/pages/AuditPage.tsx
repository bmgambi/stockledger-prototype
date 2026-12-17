import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  FileSpreadsheet,
  ShieldCheck,
} from 'lucide-react';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { EmptyState, ErrorBanner, LoadingRows } from '../components/StateViews';
import { useAuth } from '../lib/auth';
import { toFriendlyError } from '../lib/errors';
import { getSupabaseClient } from '../lib/supabase';
import type { AuditLogRow, ExportLogRow } from '../lib/types';

const PAGE_SIZE = 50;

const ACTIVITY_FILTER_CHIPS = [
  { label: 'All', prefix: '' },
  { label: 'Team', prefix: 'memberships.' },
  { label: 'Ingredients', prefix: 'items.' },
  { label: 'Pack sizes', prefix: 'item_units.' },
  { label: 'Costs', prefix: 'item_costs.' },
  { label: 'Menu', prefix: 'menu_' },
  { label: 'Recipes', prefix: 'recipe' },
  { label: 'Margins', prefix: 'margin_overrides.' },
  { label: 'Settings', prefix: 'org_settings.' },
  { label: 'Imports', prefix: 'import.' },
] as const;

const ACTION_LABELS: Record<string, string> = {
  'items.insert': 'Ingredient added',
  'items.update': 'Ingredient changed',
  'item_units.insert': 'Pack size added',
  'item_units.update': 'Pack size changed',
  'item_costs.insert': 'Cost recorded',
  'menu_categories.insert': 'Menu category added',
  'menu_categories.update': 'Menu category changed',
  'menu_items.insert': 'Dish added',
  'menu_items.update': 'Dish changed',
  'menu_item_prices.insert': 'Price changed',
  'recipes.insert': 'Recipe created',
  'recipes.update': 'Recipe changed',
  'recipes.save_draft': 'Recipe draft saved',
  'recipe_versions.submit': 'Recipe submitted for approval',
  'recipe_versions.approve': 'Recipe approved',
  'recipe_versions.reject': 'Recipe rejected',
  'org_settings.update': 'Settings changed',
  'margin_overrides.set': 'Target margin changed',
  'import.commit': 'Import completed',
  'memberships.invite': 'Person invited',
  'memberships.role_change': 'Role changed',
  'memberships.active_change': 'Access switched on/off',
  'memberships.password_reset': 'Password reset',
  'organization.create': 'Business created',
};

function formatActionLabel(action: string): string {
  return ACTION_LABELS[action] ?? action;
}

function formatInBusinessTimezone(iso: string, timezone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat(undefined, {
      timeZone: timezone || undefined,
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

function formatExportTypeLabel(exportType: string): string {
  switch (exportType) {
    case 'kitchen_menu_index_pdf':
      return 'Kitchen Menu Index (PDF)';
    case 'blank_count_sheet_pdf':
      return 'Blank Count Sheet (PDF)';
    case 'recipe_breakdown_csv':
      return 'Recipe Breakdown (CSV)';
    case 'ingredients_master_csv':
      return 'Ingredients Master (CSV)';
    default:
      return exportType;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((item, idx) => deepEqual(item, b[idx]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    return keysA.every(
      (key) => Object.prototype.hasOwnProperty.call(b, key) && deepEqual(a[key], b[key]),
    );
  }
  return false;
}

function formatFieldValue(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (value === null) return 'null';
  if (typeof value === 'string') return value === '' ? '""' : value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

function AuditChangesPanel({ row }: { row: AuditLogRow }) {
  const before = row.before;
  const after = row.after;

  if (isPlainObject(before) && isPlainObject(after)) {
    const allKeys = Array.from(new Set([...Object.keys(before), ...Object.keys(after)]));
    const diffKeys = allKeys.filter((key) => !deepEqual(before[key], after[key]));

    if (diffKeys.length > 0) {
      return (
        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-stone-600">Changes</p>
          <ul className="space-y-1 font-mono text-xs text-stone-800 bg-white border border-stone-200 rounded-lg p-3">
            {diffKeys.map((key) => (
              <li key={key} className="break-words">
                <span className="font-semibold text-stone-900">{key}:</span>{' '}
                <span className="text-stone-500">{formatFieldValue(before[key])}</span>{' '}
                <span className="text-stone-400">→</span>{' '}
                <span className="text-emerald-900 font-medium">
                  {formatFieldValue(after[key])}
                </span>
              </li>
            ))}
          </ul>
        </div>
      );
    }
  }

  if (!before && isPlainObject(after)) {
    const entries = Object.entries(after);
    if (entries.length > 0) {
      return (
        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-stone-600">Recorded fields</p>
          <ul className="space-y-1 font-mono text-xs text-stone-800 bg-white border border-stone-200 rounded-lg p-3">
            {entries.map(([key, val]) => (
              <li key={key} className="break-words">
                <span className="font-semibold text-stone-900">{key}:</span>{' '}
                <span className="text-stone-800">{formatFieldValue(val)}</span>
              </li>
            ))}
          </ul>
        </div>
      );
    }
  }

  if (!before && !after) {
    return (
      <p className="text-xs text-stone-500">
        No field changes were recorded for this entry.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      {before !== null && (
        <div>
          <p className="text-xs font-semibold text-stone-600 mb-1">Before</p>
          <pre className="p-3 rounded-lg bg-white border border-stone-200 text-xs font-mono text-stone-800 overflow-x-auto whitespace-pre-wrap break-words">
            {JSON.stringify(before, null, 2)}
          </pre>
        </div>
      )}
      {after !== null && (
        <div>
          <p className="text-xs font-semibold text-stone-600 mb-1">After</p>
          <pre className="p-3 rounded-lg bg-white border border-stone-200 text-xs font-mono text-stone-800 overflow-x-auto whitespace-pre-wrap break-words">
            {JSON.stringify(after, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
}

type ActivityTab = 'activity' | 'exports';

export function AuditPage() {
  const { organizationId, orgSettings, can } = useAuth();
  const canViewAudit = can('audit.view');
  const businessTimezone = orgSettings?.timezone;

  const [activeTab, setActiveTab] = useState<ActivityTab>('activity');

  // Activity log state
  const [auditRows, setAuditRows] = useState<AuditLogRow[]>([]);
  const [auditLoading, setAuditLoading] = useState(true);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditOffset, setAuditOffset] = useState(0);
  const [selectedPrefix, setSelectedPrefix] = useState('');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [copiedEntityKey, setCopiedEntityKey] = useState<string | null>(null);

  // Export log state
  const [exportRows, setExportRows] = useState<ExportLogRow[]>([]);
  const [exportLoading, setExportLoading] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportOffset, setExportOffset] = useState(0);
  const [exportsLoadedOnce, setExportsLoadedOnce] = useState(false);

  const loadAuditLog = useCallback(async () => {
    if (!organizationId || !canViewAudit) {
      setAuditRows([]);
      setAuditLoading(false);
      return;
    }

    setAuditLoading(true);
    setAuditError(null);
    try {
      const supabase = getSupabaseClient();
      const { data, error } = await supabase.rpc('list_audit_log', {
        p_org: organizationId,
        p_limit: PAGE_SIZE,
        p_offset: auditOffset,
        p_action: selectedPrefix.length > 0 ? selectedPrefix : null,
      });

      if (error) {
        setAuditError(toFriendlyError(error, 'Unable to load activity log.'));
        return;
      }

      setAuditRows((Array.isArray(data) ? data : []) as AuditLogRow[]);
      setExpandedIds(new Set());
    } catch (err) {
      setAuditError(toFriendlyError(err, 'Unable to load activity log.'));
    } finally {
      setAuditLoading(false);
    }
  }, [organizationId, canViewAudit, auditOffset, selectedPrefix]);

  const loadExportLog = useCallback(async () => {
    if (!organizationId || !canViewAudit) {
      setExportRows([]);
      setExportLoading(false);
      return;
    }

    setExportLoading(true);
    setExportError(null);
    try {
      const supabase = getSupabaseClient();
      const { data, error } = await supabase.rpc('list_export_log', {
        p_org: organizationId,
        p_limit: PAGE_SIZE,
        p_offset: exportOffset,
      });

      if (error) {
        setExportError(toFriendlyError(error, 'Unable to load export log.'));
        return;
      }

      setExportRows((Array.isArray(data) ? data : []) as ExportLogRow[]);
      setExportsLoadedOnce(true);
    } catch (err) {
      setExportError(toFriendlyError(err, 'Unable to load export log.'));
    } finally {
      setExportLoading(false);
    }
  }, [organizationId, canViewAudit, exportOffset]);

  useEffect(() => {
    if (activeTab === 'activity') {
      void loadAuditLog();
    }
  }, [activeTab, loadAuditLog]);

  useEffect(() => {
    if (activeTab === 'exports') {
      void loadExportLog();
    }
  }, [activeTab, loadExportLog]);

  const handleSelectChip = (prefix: string) => {
    setSelectedPrefix(prefix);
    setAuditOffset(0);
  };

  const toggleRowExpanded = (rowId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(rowId)) {
        next.delete(rowId);
      } else {
        next.add(rowId);
      }
      return next;
    });
  };

  const handleCopyEntityId = async (rowId: string, entityId: string) => {
    try {
      await navigator.clipboard.writeText(entityId);
      setCopiedEntityKey(rowId);
      window.setTimeout(() => {
        setCopiedEntityKey((curr) => (curr === rowId ? null : curr));
      }, 1500);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-stone-900">Activity</h1>
        <p className="text-sm text-stone-500 mt-0.5">
          Read-only record of changes and exports across your business
          {businessTimezone ? ` (${businessTimezone})` : ''}.
        </p>
      </div>

      {/* Tabs: Activity & Exports */}
      <div className="flex items-center gap-2 border-b border-stone-200 pb-3" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'activity'}
          onClick={() => setActiveTab('activity')}
          className={`min-h-[44px] px-4 py-2 rounded-lg text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap transition-colors ${
            activeTab === 'activity'
              ? 'bg-emerald-800 text-white'
              : 'bg-white border border-stone-200 text-stone-700 hover:bg-stone-50'
          }`}
        >
          <ShieldCheck className="w-4 h-4" aria-hidden="true" />
          <span>Activity</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'exports'}
          onClick={() => setActiveTab('exports')}
          className={`min-h-[44px] px-4 py-2 rounded-lg text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap transition-colors ${
            activeTab === 'exports'
              ? 'bg-emerald-800 text-white'
              : 'bg-white border border-stone-200 text-stone-700 hover:bg-stone-50'
          }`}
        >
          <FileSpreadsheet className="w-4 h-4" aria-hidden="true" />
          <span>Exports</span>
        </button>
      </div>

      {activeTab === 'activity' ? (
        <div className="space-y-4">
          {/* Filter chips */}
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter activity by area">
            {ACTIVITY_FILTER_CHIPS.map((chip) => {
              const active = selectedPrefix === chip.prefix;
              return (
                <button
                  key={chip.label}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handleSelectChip(chip.prefix)}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-emerald-800 text-white'
                      : 'bg-white border border-stone-200 text-stone-700 hover:bg-stone-50'
                  }`}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>

          {auditLoading ? (
            <LoadingRows rows={6} />
          ) : auditError ? (
            <ErrorBanner message={auditError} onRetry={() => void loadAuditLog()} />
          ) : auditRows.length === 0 ? (
            <EmptyState
              title="No activity found"
              description={
                selectedPrefix
                  ? 'No recorded events match this filter.'
                  : 'Recorded business changes will appear here.'
              }
            />
          ) : (
            <>
              {/* Desktop table */}
              <div className="hidden md:block bg-white border border-stone-200 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-stone-200 bg-stone-50/80 text-xs font-semibold text-stone-600">
                        <th className="py-3 px-4">When</th>
                        <th className="py-3 px-4">Who</th>
                        <th className="py-3 px-4">What</th>
                        <th className="py-3 px-4">Item</th>
                        <th className="py-3 px-4 w-10" aria-label="Expand row" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100 text-sm">
                      {auditRows.map((row) => {
                        const isExpanded = expandedIds.has(row.id);
                        const isCopied = copiedEntityKey === row.id;
                        return (
                          <Fragment key={row.id}>
                            <tr
                              onClick={() => toggleRowExpanded(row.id)}
                              tabIndex={0}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  toggleRowExpanded(row.id);
                                }
                              }}
                              aria-expanded={isExpanded}
                              className="cursor-pointer hover:bg-stone-50/80 transition-colors"
                            >
                              <td className="py-3 px-4 text-xs text-stone-600 whitespace-nowrap">
                                {formatInBusinessTimezone(row.created_at, businessTimezone)}
                              </td>
                              <td className="py-3 px-4 font-mono text-xs text-stone-800 break-all">
                                {row.actor_email ?? 'System'}
                              </td>
                              <td className="py-3 px-4 font-medium text-stone-900">
                                {formatActionLabel(row.action)}
                              </td>
                              <td className="py-3 px-4">
                                {row.entity_id ? (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void handleCopyEntityId(row.id, row.entity_id!);
                                    }}
                                    title={`Copy full ID (${row.entity_id})`}
                                    className="min-h-[32px] px-2 py-1 rounded border border-stone-200 bg-stone-50 hover:bg-stone-100 font-mono text-xs text-stone-700 inline-flex items-center gap-1.5 whitespace-nowrap"
                                  >
                                    <span>{row.entity_id.slice(0, 8)}</span>
                                    {isCopied ? (
                                      <Check className="w-3 h-3 text-emerald-700" aria-hidden="true" />
                                    ) : (
                                      <Copy className="w-3 h-3 text-stone-400" aria-hidden="true" />
                                    )}
                                  </button>
                                ) : (
                                  <span className="text-xs text-stone-400">—</span>
                                )}
                              </td>
                              <td className="py-3 px-4 text-right text-stone-400">
                                {isExpanded ? (
                                  <ChevronUp className="w-4 h-4 inline-block" aria-hidden="true" />
                                ) : (
                                  <ChevronDown className="w-4 h-4 inline-block" aria-hidden="true" />
                                )}
                              </td>
                            </tr>

                            {isExpanded && (
                              <tr className="bg-stone-50/70">
                                <td colSpan={5} className="px-4 py-3.5">
                                  <AuditChangesPanel row={row} />
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Mobile expandable cards */}
              <div className="md:hidden space-y-2.5">
                {auditRows.map((row) => {
                  const isExpanded = expandedIds.has(row.id);
                  const isCopied = copiedEntityKey === row.id;
                  return (
                    <article
                      key={row.id}
                      className="bg-white border border-stone-200 rounded-xl overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => toggleRowExpanded(row.id)}
                        aria-expanded={isExpanded}
                        className="w-full text-left p-3.5 space-y-1.5 hover:bg-stone-50/60"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-sm font-medium text-stone-900">
                            {formatActionLabel(row.action)}
                          </span>
                          {isExpanded ? (
                            <ChevronUp className="w-4 h-4 text-stone-400 shrink-0 mt-0.5" aria-hidden="true" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-stone-400 shrink-0 mt-0.5" aria-hidden="true" />
                          )}
                        </div>
                        <p className="text-xs text-stone-500">
                          {formatInBusinessTimezone(row.created_at, businessTimezone)}
                        </p>
                        <p className="font-mono text-xs text-stone-800 break-all">
                          {row.actor_email ?? 'System'}
                        </p>
                      </button>

                      {row.entity_id && (
                        <div className="px-3.5 pb-3 flex items-center justify-between gap-2">
                          <span className="text-xs text-stone-500">Item</span>
                          <button
                            type="button"
                            onClick={() => void handleCopyEntityId(row.id, row.entity_id!)}
                            title={`Copy full ID (${row.entity_id})`}
                            className="min-h-[36px] px-2.5 py-1 rounded border border-stone-200 bg-stone-50 hover:bg-stone-100 font-mono text-xs text-stone-700 inline-flex items-center gap-1.5 whitespace-nowrap"
                          >
                            <span>{row.entity_id.slice(0, 8)}</span>
                            {isCopied ? (
                              <Check className="w-3 h-3 text-emerald-700" aria-hidden="true" />
                            ) : (
                              <Copy className="w-3 h-3 text-stone-400" aria-hidden="true" />
                            )}
                          </button>
                        </div>
                      )}

                      {isExpanded && (
                        <div className="border-t border-stone-200 bg-stone-50/70 p-3.5">
                          <AuditChangesPanel row={row} />
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>

              {/* Offset Pagination: Newer / Older */}
              <div className="flex items-center justify-between gap-3 pt-1">
                <p className="text-xs text-stone-500">
                  Showing {auditOffset + 1}–{auditOffset + auditRows.length}
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={auditOffset === 0 || auditLoading}
                    onClick={() => setAuditOffset((o) => Math.max(0, o - PAGE_SIZE))}
                    className="min-h-[44px] px-3.5 py-2 text-xs font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50 disabled:opacity-50 inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                    <span>Newer</span>
                  </button>
                  <button
                    type="button"
                    disabled={auditRows.length < PAGE_SIZE || auditLoading}
                    onClick={() => setAuditOffset((o) => o + PAGE_SIZE)}
                    className="min-h-[44px] px-3.5 py-2 text-xs font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50 disabled:opacity-50 inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <span>Older</span>
                    <ChevronRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {exportLoading && !exportsLoadedOnce ? (
            <LoadingRows rows={6} />
          ) : exportError ? (
            <ErrorBanner message={exportError} onRetry={() => void loadExportLog()} />
          ) : exportRows.length === 0 ? (
            <EmptyState
              title="No exports logged yet"
              description="Every PDF and CSV export from the Print screen is recorded here."
            />
          ) : (
            <>
              <div className="hidden md:block bg-white border border-stone-200 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-stone-200 bg-stone-50/80 text-xs font-semibold text-stone-600">
                        <th className="py-3 px-4">When</th>
                        <th className="py-3 px-4">Who</th>
                        <th className="py-3 px-4">Export</th>
                        <th className="py-3 px-4">Scope</th>
                        <th className="py-3 px-4">Format</th>
                        <th className="py-3 px-4">Includes costs</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100 text-sm">
                      {exportRows.map((row) => (
                        <tr key={row.id} className="hover:bg-stone-50/60">
                          <td className="py-3 px-4 text-xs text-stone-600 whitespace-nowrap">
                            {formatInBusinessTimezone(row.created_at, businessTimezone)}
                          </td>
                          <td className="py-3 px-4 font-mono text-xs text-stone-800 break-all">
                            {row.user_email ?? '—'}
                          </td>
                          <td className="py-3 px-4 font-medium text-stone-900">
                            {formatExportTypeLabel(row.export_type)}
                          </td>
                          <td className="py-3 px-4 text-xs text-stone-700">{row.scope || '—'}</td>
                          <td className="py-3 px-4">
                            <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-mono uppercase bg-stone-100 text-stone-800 border border-stone-200">
                              {row.format}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-xs font-medium text-stone-700">
                            {row.include_costs ? 'Yes' : 'No'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Mobile Export Cards */}
              <div className="md:hidden space-y-2.5">
                {exportRows.map((row) => (
                  <article
                    key={row.id}
                    className="bg-white border border-stone-200 rounded-xl p-3.5 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-medium text-stone-900">
                          {formatExportTypeLabel(row.export_type)}
                        </p>
                        <p className="text-[11px] text-stone-500">
                          {formatInBusinessTimezone(row.created_at, businessTimezone)}
                        </p>
                      </div>
                      <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-mono uppercase bg-stone-100 text-stone-800 border border-stone-200 shrink-0">
                        {row.format}
                      </span>
                    </div>
                    <p className="font-mono text-xs text-stone-700 break-all">
                      {row.user_email ?? '—'}
                    </p>
                    <p className="text-xs text-stone-600">
                      Scope: {row.scope || '—'} · Includes costs: {row.include_costs ? 'Yes' : 'No'}
                    </p>
                  </article>
                ))}
              </div>

              {/* Offset Pagination: Newer / Older */}
              <div className="flex items-center justify-between gap-3 pt-1">
                <p className="text-xs text-stone-500">
                  Showing {exportOffset + 1}–{exportOffset + exportRows.length}
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={exportOffset === 0 || exportLoading}
                    onClick={() => setExportOffset((o) => Math.max(0, o - PAGE_SIZE))}
                    className="min-h-[44px] px-3.5 py-2 text-xs font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50 disabled:opacity-50 inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                    <span>Newer</span>
                  </button>
                  <button
                    type="button"
                    disabled={exportRows.length < PAGE_SIZE || exportLoading}
                    onClick={() => setExportOffset((o) => o + PAGE_SIZE)}
                    className="min-h-[44px] px-3.5 py-2 text-xs font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50 disabled:opacity-50 inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <span>Older</span>
                    <ChevronRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
