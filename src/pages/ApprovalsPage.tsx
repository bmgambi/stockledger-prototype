import {
  AlertCircle,
  CheckCircle2,
  Clock,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { SheetModal } from '../components/SheetModal';
import { EmptyState, ErrorBanner, LoadingRows, SuccessBanner } from '../components/StateViews';
import { useAuth } from '../lib/auth';
import {
  isSelfApprovalError,
  SELF_APPROVAL_ERROR_MESSAGE,
  toFriendlyError,
} from '../lib/errors';
import { formatQuantityWithUnit, formatTimestamp } from '../lib/format';
import { notifyApprovalsUpdated } from '../lib/recipeStatus';
import { getSupabaseClient } from '../lib/supabase';
import type { BaseUnit, RecipeLineRow } from '../lib/types';

interface PendingRecipeJoin {
  id: string;
  organization_id: string;
  kind: string;
  menu_item_id: string;
  name: string;
}

interface PendingVersionQueryRow {
  id: string;
  recipe_id: string;
  version_no: number;
  status: string;
  submitted_at: string | null;
  created_at: string;
  recipes: PendingRecipeJoin | PendingRecipeJoin[] | null;
}

interface PendingIngredientDisplay {
  id: string;
  name: string;
  quantityBase: number;
  baseUnit: BaseUnit | string;
  notes: string | null;
}

interface PendingApprovalItem {
  versionId: string;
  recipeId: string;
  menuItemId: string;
  dishName: string;
  versionNo: number;
  submittedAt: string | null;
  createdAt: string;
  lines: PendingIngredientDisplay[];
}

export function ApprovalsPage() {
  const { organizationId, orgSettings } = useAuth();

  const [pendingItems, setPendingItems] = useState<PendingApprovalItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [selfBlockedVersionIds, setSelfBlockedVersionIds] = useState<Set<string>>(
    () => new Set(),
  );

  // Approve confirmation modal
  const [confirmApproveTarget, setConfirmApproveTarget] = useState<PendingApprovalItem | null>(
    null,
  );
  const [approving, setApproving] = useState(false);

  // Reject reason modal
  const [rejectTarget, setRejectTarget] = useState<PendingApprovalItem | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectFormError, setRejectFormError] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);

  const loadApprovals = useCallback(async () => {
    if (!organizationId) {
      setLoadError('No active business membership found.');
      setLoading(false);
      return;
    }

    setLoading(true);
    setLoadError(null);

    try {
      const supabase = getSupabaseClient();
      const { data: versionData, error: verErr } = await supabase
        .from('recipe_versions')
        .select(
          'id, recipe_id, version_no, status, submitted_at, created_at, recipes!inner(id, organization_id, kind, menu_item_id, name)',
        )
        .eq('status', 'pending_approval')
        .eq('recipes.organization_id', organizationId)
        .order('submitted_at', { ascending: true });

      if (verErr) {
        setLoadError(toFriendlyError(verErr, 'Could not load recipes waiting for approval.'));
        return;
      }

      const versionRows = (versionData ?? []) as PendingVersionQueryRow[];
      if (versionRows.length === 0) {
        setPendingItems([]);
        notifyApprovalsUpdated();
        return;
      }

      const versionIds = versionRows.map((v) => v.id);
      const [linesRes, itemsRes] = await Promise.all([
        supabase
          .from('recipe_lines')
          .select('id, recipe_version_id, line_no, line_type, item_id, quantity_base, notes')
          .in('recipe_version_id', versionIds)
          .order('line_no', { ascending: true }),
        supabase
          .from('items')
          .select('id, name, base_unit')
          .eq('organization_id', organizationId),
      ]);

      if (linesRes.error) {
        setLoadError(toFriendlyError(linesRes.error, 'Could not load recipe lines.'));
        return;
      }
      if (itemsRes.error) {
        setLoadError(toFriendlyError(itemsRes.error, 'Could not load ingredients.'));
        return;
      }

      const itemById = new Map<string, { name: string; base_unit: string }>();
      for (const item of (itemsRes.data ?? []) as Array<{
        id: string;
        name: string;
        base_unit: string;
      }>) {
        itemById.set(item.id, item);
      }

      const linesByVersionId = new Map<string, PendingIngredientDisplay[]>();
      for (const line of (linesRes.data ?? []) as RecipeLineRow[]) {
        const ing = itemById.get(line.item_id);
        const list = linesByVersionId.get(line.recipe_version_id) ?? [];
        list.push({
          id: line.id,
          name: ing?.name ?? 'Unknown ingredient',
          quantityBase: line.quantity_base,
          baseUnit: ing?.base_unit ?? 'g',
          notes: line.notes ?? null,
        });
        linesByVersionId.set(line.recipe_version_id, list);
      }

      const assembled: PendingApprovalItem[] = versionRows.map((row) => {
        const recipeObj = Array.isArray(row.recipes) ? row.recipes[0] : row.recipes;
        return {
          versionId: row.id,
          recipeId: row.recipe_id,
          menuItemId: recipeObj?.menu_item_id ?? '',
          dishName: recipeObj?.name ?? 'Untitled dish',
          versionNo: row.version_no,
          submittedAt: row.submitted_at,
          createdAt: row.created_at,
          lines: linesByVersionId.get(row.id) ?? [],
        };
      });

      setPendingItems(assembled);
      notifyApprovalsUpdated();
    } catch (err) {
      setLoadError(toFriendlyError(err, 'Could not load approvals.'));
    } finally {
      setLoading(false);
    }
  }, [organizationId]);

  useEffect(() => {
    void loadApprovals();
  }, [loadApprovals]);

  const markVersionSelfBlocked = (versionId: string) => {
    setSelfBlockedVersionIds((prev) => {
      const next = new Set(prev);
      next.add(versionId);
      return next;
    });
  };

  const handleConfirmApprove = async () => {
    if (!confirmApproveTarget) return;
    const target = confirmApproveTarget;

    setActionError(null);
    setActionSuccess(null);
    setApproving(true);

    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.rpc('approve_recipe_version', {
        p_version_id: target.versionId,
      });

      if (error) {
        if (isSelfApprovalError(error)) {
          markVersionSelfBlocked(target.versionId);
          setActionError(SELF_APPROVAL_ERROR_MESSAGE);
        } else {
          setActionError(toFriendlyError(error));
        }
        setConfirmApproveTarget(null);
        return;
      }

      setConfirmApproveTarget(null);
      setActionSuccess(`Approved "${target.dishName}" (v${target.versionNo}).`);
      await loadApprovals();
    } catch (err) {
      if (isSelfApprovalError(err)) {
        markVersionSelfBlocked(target.versionId);
        setActionError(SELF_APPROVAL_ERROR_MESSAGE);
      } else {
        setActionError(toFriendlyError(err));
      }
      setConfirmApproveTarget(null);
    } finally {
      setApproving(false);
    }
  };

  const openRejectModal = (item: PendingApprovalItem) => {
    setRejectTarget(item);
    setRejectReason('');
    setRejectFormError(null);
    setActionError(null);
    setActionSuccess(null);
  };

  const handleConfirmReject = async (e: FormEvent) => {
    e.preventDefault();
    if (!rejectTarget) return;

    const trimmedReason = rejectReason.trim();
    if (!trimmedReason) {
      return;
    }

    const target = rejectTarget;
    setRejectFormError(null);
    setActionError(null);
    setActionSuccess(null);
    setRejecting(true);

    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.rpc('reject_recipe_version', {
        p_version_id: target.versionId,
        p_reason: trimmedReason,
      });

      if (error) {
        if (isSelfApprovalError(error)) {
          markVersionSelfBlocked(target.versionId);
          setRejectTarget(null);
          setActionError(SELF_APPROVAL_ERROR_MESSAGE);
        } else {
          setRejectFormError(toFriendlyError(error));
        }
        return;
      }

      setRejectTarget(null);
      setRejectReason('');
      setActionSuccess(`Rejected "${target.dishName}" (v${target.versionNo}).`);
      await loadApprovals();
    } catch (err) {
      if (isSelfApprovalError(err)) {
        markVersionSelfBlocked(target.versionId);
        setRejectTarget(null);
        setActionError(SELF_APPROVAL_ERROR_MESSAGE);
      } else {
        setRejectFormError(toFriendlyError(err));
      }
    } finally {
      setRejecting(false);
    }
  };

  const busy = approving || rejecting;

  return (
    <div className="space-y-5 max-w-4xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-stone-900">
            Approvals
          </h1>
          <p className="text-sm text-stone-500 mt-0.5">
            Review submitted recipe versions before they become the active kitchen specification.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadApprovals()}
          disabled={loading}
          className="min-h-[44px] px-4 py-2.5 rounded-lg border border-stone-300 bg-white text-stone-800 text-sm font-medium hover:bg-stone-50 inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-60"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>{loading ? 'Refreshing...' : 'Refresh'}</span>
        </button>
      </div>

      {actionError && <ErrorBanner message={actionError} />}
      {actionSuccess && <SuccessBanner message={actionSuccess} />}

      {loading ? (
        <LoadingRows rows={4} />
      ) : loadError ? (
        <ErrorBanner message={loadError} onRetry={() => void loadApprovals()} />
      ) : pendingItems.length === 0 ? (
        <EmptyState
          title="Nothing is waiting for approval."
          description="Submitted recipe drafts will appear here for review."
        />
      ) : (
        <div className="space-y-4">
          {pendingItems.map((item) => {
            const isSelfBlocked = selfBlockedVersionIds.has(item.versionId);

            return (
              <article
                key={item.versionId}
                className="bg-white border border-stone-200 rounded-xl overflow-hidden"
              >
                <div className="px-4 py-3.5 bg-stone-50/70 border-b border-stone-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-semibold text-stone-900">
                        {item.dishName}
                      </h2>
                      <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-mono font-semibold bg-stone-100 text-stone-800 border border-stone-200">
                        v{item.versionNo}
                      </span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium bg-amber-50 text-amber-900 border border-amber-200">
                        <Clock className="w-3 h-3" aria-hidden="true" />
                        <span>Waiting for approval</span>
                      </span>
                    </div>
                    <p className="text-xs text-stone-500">
                      Submitted{' '}
                      {formatTimestamp(
                        item.submittedAt ?? item.createdAt,
                        orgSettings?.timezone,
                      )}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busy || isSelfBlocked}
                      onClick={() => setConfirmApproveTarget(item)}
                      className="min-h-[44px] px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-800 text-white hover:bg-emerald-900 inline-flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                      <span>Approve</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy || isSelfBlocked}
                      onClick={() => openRejectModal(item)}
                      className="min-h-[44px] px-4 py-2 text-xs font-semibold rounded-lg border border-red-300 bg-white text-red-800 hover:bg-red-50 inline-flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <XCircle className="w-4 h-4" aria-hidden="true" />
                      <span>Reject</span>
                    </button>
                  </div>
                </div>

                {isSelfBlocked && (
                  <div className="mx-4 mt-3 rounded-lg bg-amber-50 border border-amber-200 px-3.5 py-2.5 flex items-start gap-2.5 text-xs sm:text-sm text-amber-950">
                    <AlertCircle className="w-4 h-4 text-amber-800 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{SELF_APPROVAL_ERROR_MESSAGE}</span>
                  </div>
                )}

                <div className="px-4 py-3">
                  {item.lines.length === 0 ? (
                    <p className="text-xs text-stone-500">No ingredient lines recorded.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs sm:text-sm">
                        <thead>
                          <tr className="border-b border-stone-200 text-xs font-medium text-stone-500">
                            <th className="py-1.5 pr-4">Ingredient</th>
                            <th className="py-1.5 pr-4 text-right whitespace-nowrap">Quantity</th>
                            <th className="py-1.5">Note</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-100">
                          {item.lines.map((line) => (
                            <tr key={line.id}>
                              <td className="py-2 pr-4 font-medium text-stone-900">
                                {line.name}
                              </td>
                              <td className="py-2 pr-4 text-right font-mono tabular-nums text-stone-900 whitespace-nowrap">
                                {formatQuantityWithUnit(line.quantityBase, line.baseUnit)}
                              </td>
                              <td className="py-2 text-stone-600">
                                {line.notes || '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Approve Confirmation Dialog */}
      <SheetModal
        open={confirmApproveTarget !== null}
        onClose={() => setConfirmApproveTarget(null)}
        title="Approve recipe?"
      >
        {confirmApproveTarget && (
          <div className="space-y-4">
            <p className="text-sm text-stone-700">
              Approve <span className="font-semibold text-stone-900">{confirmApproveTarget.dishName}</span>{' '}
              (v{confirmApproveTarget.versionNo})? This version will become the active approved recipe.
            </p>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmApproveTarget(null)}
                className="min-h-[44px] px-4 py-2 text-sm font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={approving}
                onClick={() => void handleConfirmApprove()}
                className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-emerald-800 text-white hover:bg-emerald-900 disabled:opacity-60"
              >
                {approving ? 'Approving...' : 'Approve'}
              </button>
            </div>
          </div>
        )}
      </SheetModal>

      {/* Reject Reason Modal */}
      <SheetModal
        open={rejectTarget !== null}
        onClose={() => setRejectTarget(null)}
        title={
          rejectTarget
            ? `Reject ${rejectTarget.dishName} (v${rejectTarget.versionNo})`
            : 'Reject recipe'
        }
        subtitle="Provide a reason explaining what needs to change."
      >
        <form onSubmit={(e) => void handleConfirmReject(e)} className="space-y-4">
          {rejectFormError && <ErrorBanner message={rejectFormError} />}

          <div>
            <label
              htmlFor="approval-reject-reason"
              className="block text-sm font-medium text-stone-700 mb-1.5"
            >
              Reason
            </label>
            <textarea
              id="approval-reject-reason"
              rows={3}
              required
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Enter why this recipe is being returned..."
              className="w-full px-3.5 py-2 text-sm bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-800/20 focus:border-red-700"
            />
          </div>

          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2.5">
            <button
              type="button"
              onClick={() => setRejectTarget(null)}
              className="min-h-[44px] px-4 py-2 text-sm font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={rejecting || rejectReason.trim().length === 0}
              className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-red-700 text-white hover:bg-red-800 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {rejecting ? 'Rejecting...' : 'Reject'}
            </button>
          </div>
        </form>
      </SheetModal>
    </div>
  );
}
