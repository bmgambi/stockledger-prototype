import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Info,
  Save,
  Send,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  DishIngredientsEditor,
  recipeLinesToDraftLines,
  validateAndBuildRecipeLines,
  type DishIngredientsEditorHandle,
  type DraftIngredientLine,
} from '../components/DishIngredientsEditor';
import { SheetModal } from '../components/SheetModal';
import { EmptyState, ErrorBanner, LoadingRows, SuccessBanner } from '../components/StateViews';
import { useAuth } from '../lib/auth';
import { toFriendlyError } from '../lib/errors';
import {
  entryUnitToBaseDecimal,
  formatQuantityWithUnit,
  formatTimestamp,
} from '../lib/format';
import {
  formatRecipeStatus,
  getRecipeStatusBadgeClass,
  notifyApprovalsUpdated,
} from '../lib/recipeStatus';
import { getSupabaseClient } from '../lib/supabase';
import type {
  ItemRow,
  MenuItemViewRow,
  RecipeLineRow,
  RecipeRow,
  RecipeVersionRow,
} from '../lib/types';

export function RecipeEditorPage() {
  const { menuItemId } = useParams<{ menuItemId: string }>();
  const navigate = useNavigate();
  const { organizationId, orgSettings, can } = useAuth();
  const canEditRecipes = can('recipes.edit');
  const canApproveRecipes = can('recipes.approve');

  const [dish, setDish] = useState<MenuItemViewRow | null>(null);
  const [items, setItems] = useState<ItemRow[]>([]);
  const [recipe, setRecipe] = useState<RecipeRow | null>(null);
  const [versions, setVersions] = useState<RecipeVersionRow[]>([]);
  const [latestVersion, setLatestVersion] = useState<RecipeVersionRow | null>(null);
  const [savedLineCount, setSavedLineCount] = useState(0);
  const [draftLines, setDraftLines] = useState<DraftIngredientLine[]>([]);
  const [unlockedNewDraft, setUnlockedNewDraft] = useState(false);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [deciding, setDeciding] = useState(false);
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);

  // Reject modal state
  const [rejectModalOpen, setRejectModalOpen] = useState(false);
  const [rejectionReason, setRejectionReason] = useState('');
  const [rejectFormError, setRejectFormError] = useState<string | null>(null);

  const dishEditorRef = useRef<DishIngredientsEditorHandle | null>(null);

  const loadRecipeWorkspace = useCallback(async () => {
    if (!menuItemId) {
      setLoading(false);
      return;
    }

    if (!organizationId) {
      setLoadError('No active business membership found.');
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);

    try {
      const supabase = getSupabaseClient();
      const [dishRes, itemsRes, recipeRes] = await Promise.all([
        supabase
          .from('v_menu_items')
          .select(
            'id, organization_id, category_id, name, portion_label, pos_code, is_ad_hoc, allergens, notes, active, current_price',
          )
          .eq('organization_id', organizationId)
          .eq('id', menuItemId)
          .maybeSingle(),
        supabase
          .from('items')
          .select('id, organization_id, name, category, item_type, base_unit, yield_pct, supplier, active')
          .eq('organization_id', organizationId)
          .order('name', { ascending: true }),
        supabase
          .from('recipes')
          .select('id, organization_id, kind, menu_item_id, name')
          .eq('organization_id', organizationId)
          .eq('kind', 'dish')
          .eq('menu_item_id', menuItemId)
          .maybeSingle(),
      ]);

      if (dishRes.error) {
        setLoadError(toFriendlyError(dishRes.error, 'Could not load dish details.'));
        return;
      }
      if (!dishRes.data) {
        setLoadError('Dish could not be found.');
        return;
      }
      if (itemsRes.error) {
        setLoadError(toFriendlyError(itemsRes.error, 'Could not load ingredients.'));
        return;
      }
      if (recipeRes.error) {
        setLoadError(toFriendlyError(recipeRes.error, 'Could not load recipe.'));
        return;
      }

      setDish(dishRes.data as MenuItemViewRow);
      const loadedItems = (itemsRes.data ?? []) as ItemRow[];
      setItems(loadedItems);
      const itemMap = new Map<string, ItemRow>();
      for (const it of loadedItems) itemMap.set(it.id, it);

      const loadedRecipe = (recipeRes.data as RecipeRow | null) ?? null;
      setRecipe(loadedRecipe);

      if (loadedRecipe) {
        // Visibility is enforced by DB RLS: editors/approvers see all versions, others only approved.
        const verRes = await supabase
          .from('recipe_versions')
          .select(
            'id, recipe_id, version_no, status, rejection_reason, submitted_at, decided_at, created_at',
          )
          .eq('recipe_id', loadedRecipe.id)
          .order('version_no', { ascending: false });

        if (verRes.error) {
          setLoadError(toFriendlyError(verRes.error, 'Could not load recipe version.'));
          return;
        }

        const loadedVersions = (verRes.data ?? []) as RecipeVersionRow[];
        setVersions(loadedVersions);
        const latest = loadedVersions[0] ?? null;
        setLatestVersion(latest);
        setUnlockedNewDraft(false);

        if (latest) {
          const linesRes = await supabase
            .from('recipe_lines')
            .select('id, recipe_version_id, line_no, line_type, item_id, quantity_base, notes')
            .eq('recipe_version_id', latest.id)
            .order('line_no', { ascending: true });

          if (linesRes.error) {
            setLoadError(toFriendlyError(linesRes.error, 'Could not load recipe lines.'));
            return;
          }

          const loadedLines = (linesRes.data ?? []) as RecipeLineRow[];
          setSavedLineCount(loadedLines.length);
          setDraftLines(recipeLinesToDraftLines(loadedLines, itemMap));
        } else {
          setSavedLineCount(0);
          setDraftLines([]);
        }
      } else {
        setVersions([]);
        setLatestVersion(null);
        setSavedLineCount(0);
        setDraftLines([]);
        setUnlockedNewDraft(false);
      }
    } catch (err) {
      setLoadError(toFriendlyError(err, 'Could not load recipe workspace.'));
    } finally {
      setLoading(false);
    }
  }, [organizationId, menuItemId]);

  useEffect(() => {
    void loadRecipeWorkspace();
  }, [loadRecipeWorkspace]);

  const itemById = useMemo(() => {
    const map = new Map<string, ItemRow>();
    for (const it of items) {
      map.set(it.id, it);
    }
    return map;
  }, [items]);

  const isLockedVersion =
    latestVersion !== null &&
    (latestVersion.status === 'pending_approval' ||
      ((latestVersion.status === 'approved' || latestVersion.status === 'superseded') &&
        !unlockedNewDraft));

  const isEditable = canEditRecipes && !isLockedVersion;

  const summaryParts = useMemo(() => {
    const parts: string[] = [];
    for (const line of draftLines) {
      const item = itemById.get(line.item_id);
      if (!item) continue;
      const baseQty = entryUnitToBaseDecimal(line.quantity, line.entryUnit, item.base_unit);
      if (baseQty && baseQty.gt(0)) {
        parts.push(`${formatQuantityWithUnit(baseQty, item.base_unit)} ${item.name}`);
      } else {
        parts.push(item.name);
      }
    }
    return parts;
  }, [draftLines, itemById]);

  const saveDraftAndReturnVersionId = async (): Promise<string | null> => {
    if (!dish || !organizationId) return null;

    // Step 1: Create any new ingredients typed inline (items, then item_units)
    let addedLines: DraftIngredientLine[] = [];
    let addedItems: ItemRow[] = [];
    if (dishEditorRef.current) {
      const flushRes = await dishEditorRef.current.flushPendingQuickIngredients();
      if (!flushRes.ok) {
        if (flushRes.awaitingConfirmation) {
          setSaveError('Confirm reusing the existing ingredient below before saving.');
        } else {
          setSaveError(flushRes.error ?? 'Could not create inline ingredients.');
        }
        return null;
      }
      addedLines = flushRes.addedLines;
      addedItems = flushRes.addedItems;
    }

    const combinedLines = [...draftLines, ...addedLines];
    if (combinedLines.length === 0) {
      setSaveError('Add at least one ingredient line before saving.');
      return null;
    }

    const mergedItemMap = new Map<string, ItemRow>(itemById);
    for (const created of addedItems) {
      mergedItemMap.set(created.id, created);
    }

    const { error: validationError, payloadLines } = validateAndBuildRecipeLines(
      combinedLines,
      mergedItemMap,
    );
    if (validationError) {
      setSaveError(
        addedItems.length > 0
          ? `New ingredients were saved. ${validationError}`
          : validationError,
      );
      return null;
    }

    const supabase = getSupabaseClient();
    let targetRecipeId = recipe?.id ?? null;

    if (!targetRecipeId) {
      const { data: existingRecipe, error: findErr } = await supabase
        .from('recipes')
        .select('id, organization_id, kind, menu_item_id, name')
        .eq('organization_id', organizationId)
        .eq('kind', 'dish')
        .eq('menu_item_id', dish.id)
        .maybeSingle();

      if (findErr) {
        setSaveError(toFriendlyError(findErr));
        return null;
      }

      if (existingRecipe) {
        targetRecipeId = (existingRecipe as RecipeRow).id;
        setRecipe(existingRecipe as RecipeRow);
      }
    }

    if (!targetRecipeId) {
      const { data: createdRecipe, error: createErr } = await supabase
        .from('recipes')
        .insert({
          organization_id: organizationId,
          kind: 'dish',
          menu_item_id: dish.id,
          name: dish.name,
        })
        .select('id, organization_id, kind, menu_item_id, name')
        .single();

      if (createErr || !createdRecipe) {
        setSaveError(toFriendlyError(createErr));
        return null;
      }
      targetRecipeId = (createdRecipe as RecipeRow).id;
      setRecipe(createdRecipe as RecipeRow);
    }

    const { data: versionId, error: rpcError } = await supabase.rpc('save_recipe_draft', {
      p_recipe_id: targetRecipeId,
      p_lines: payloadLines,
    });

    if (rpcError || !versionId) {
      setSaveError(toFriendlyError(rpcError));
      return null;
    }

    return String(versionId);
  };

  const handleSaveRecipe = async (e: FormEvent) => {
    e.preventDefault();
    if (!dish || !isEditable) return;

    setSaveError(null);
    setSaveSuccess(null);

    if (!organizationId) {
      setSaveError('No active business membership found.');
      return;
    }

    setSaving(true);
    try {
      const versionId = await saveDraftAndReturnVersionId();
      if (!versionId) return;

      setSaveSuccess('Recipe saved as draft');
      await loadRecipeWorkspace();
    } catch (err) {
      setSaveError(toFriendlyError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmSubmitForApproval = async () => {
    if (
      !latestVersion ||
      latestVersion.status !== 'draft' ||
      !canEditRecipes ||
      savedLineCount === 0
    ) {
      return;
    }
    setSaveError(null);
    setSaveSuccess(null);

    if (!organizationId) {
      setSaveError('No active business membership found.');
      setConfirmSubmitOpen(false);
      return;
    }

    setSubmitting(true);
    try {
      const supabase = getSupabaseClient();
      const { error: submitErr } = await supabase.rpc('submit_recipe_version', {
        p_version_id: latestVersion.id,
      });

      if (submitErr) {
        setSaveError(toFriendlyError(submitErr));
        setConfirmSubmitOpen(false);
        await loadRecipeWorkspace();
        return;
      }

      setConfirmSubmitOpen(false);
      setSaveSuccess('Recipe submitted for approval.');
      notifyApprovalsUpdated();
      await loadRecipeWorkspace();
    } catch (err) {
      setSaveError(toFriendlyError(err));
      setConfirmSubmitOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  const handleApproveVersion = async () => {
    if (!latestVersion || !canApproveRecipes || latestVersion.status !== 'pending_approval') {
      return;
    }
    setSaveError(null);
    setSaveSuccess(null);
    setDeciding(true);

    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.rpc('approve_recipe_version', {
        p_version_id: latestVersion.id,
      });

      if (error) {
        setSaveError(toFriendlyError(error));
        return;
      }

      setSaveSuccess(`Approved recipe v${latestVersion.version_no}.`);
      notifyApprovalsUpdated();
      await loadRecipeWorkspace();
    } catch (err) {
      setSaveError(toFriendlyError(err));
    } finally {
      setDeciding(false);
    }
  };

  const openRejectModal = () => {
    setRejectionReason('');
    setRejectFormError(null);
    setRejectModalOpen(true);
  };

  const handleRejectVersion = async (e: FormEvent) => {
    e.preventDefault();
    if (!latestVersion || !canApproveRecipes || latestVersion.status !== 'pending_approval') {
      return;
    }

    const trimmedReason = rejectionReason.trim();
    if (!trimmedReason) {
      setRejectFormError('Enter a reason before rejecting this recipe version.');
      return;
    }

    setRejectFormError(null);
    setSaveError(null);
    setSaveSuccess(null);
    setDeciding(true);

    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.rpc('reject_recipe_version', {
        p_version_id: latestVersion.id,
        p_reason: trimmedReason,
      });

      if (error) {
        setRejectFormError(toFriendlyError(error));
        return;
      }

      setRejectModalOpen(false);
      setSaveSuccess(`Rejected recipe v${latestVersion.version_no}.`);
      notifyApprovalsUpdated();
      await loadRecipeWorkspace();
    } catch (err) {
      setRejectFormError(toFriendlyError(err));
    } finally {
      setDeciding(false);
    }
  };

  const busy = saving || submitting || deciding;
  const noVisibleVersionsForViewer =
    !loading && !loadError && dish !== null && !canEditRecipes && !canApproveRecipes && latestVersion === null;

  return (
    <div className="space-y-5 max-w-4xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={() => navigate('/menu')}
            aria-label="Back to menu"
            className="min-h-[44px] min-w-[44px] -ml-2 inline-flex items-center justify-center rounded-lg text-stone-600 hover:bg-stone-200/60 hover:text-stone-900 shrink-0"
          >
            <ArrowLeft className="w-5 h-5" aria-hidden="true" />
          </button>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-semibold tracking-tight text-stone-900">
                {dish ? dish.name : 'Dish Recipe'}
              </h1>
              {!loading && !loadError && dish && (
                <span
                  className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold border ${getRecipeStatusBadgeClass(
                    latestVersion?.status ?? null,
                  )}`}
                >
                  {formatRecipeStatus(latestVersion?.status ?? null)}
                </span>
              )}
            </div>
            {dish && (
              <p className="text-xs sm:text-sm text-stone-500 mt-0.5">
                {dish.portion_label ? `Serving: ${dish.portion_label} · ` : ''}
                {draftLines.length} {draftLines.length === 1 ? 'ingredient' : 'ingredients'}
                {dish.pos_code ? ` · POS ${dish.pos_code}` : ''}
                {latestVersion
                  ? ` · v${latestVersion.version_no} · ${formatTimestamp(
                      latestVersion.created_at,
                      orgSettings?.timezone,
                    )}`
                  : canEditRecipes
                    ? ' · New draft recipe'
                    : ''}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Live Dish Ingredient Summary */}
      {dish && summaryParts.length > 0 && (
        <div className="bg-emerald-50/60 border border-emerald-200 rounded-xl px-4 py-3 text-sm text-stone-800">
          <span className="font-semibold text-stone-900">{dish.name}:</span>{' '}
          <span className="text-stone-700">{summaryParts.join(', ')}</span>
        </div>
      )}

      {/* Status & Approval Workflow Banners */}
      {!loading && !loadError && latestVersion?.status === 'pending_approval' && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-amber-950">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-amber-800 shrink-0" aria-hidden="true" />
              <span className="text-sm font-semibold">
                Waiting for approval (v{latestVersion.version_no})
              </span>
            </div>
            <p className="text-xs text-amber-900">
              {latestVersion.submitted_at
                ? `Submitted ${formatTimestamp(latestVersion.submitted_at, orgSettings?.timezone)}. `
                : ''}
              This version is read-only until it is approved or rejected.
            </p>
          </div>

          {canApproveRecipes && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleApproveVersion()}
                className="min-h-[44px] px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-800 text-white hover:bg-emerald-900 inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                <span>{deciding ? 'Working...' : 'Approve'}</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={openRejectModal}
                className="min-h-[44px] px-4 py-2 text-xs font-semibold rounded-lg border border-red-300 bg-white text-red-800 hover:bg-red-50 inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <XCircle className="w-4 h-4" aria-hidden="true" />
                <span>Reject</span>
              </button>
            </div>
          )}
        </div>
      )}

      {!loading && !loadError && latestVersion?.status === 'rejected' && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3.5 space-y-1 text-red-950">
          <div className="flex items-center gap-2">
            <XCircle className="w-4 h-4 text-red-700 shrink-0" aria-hidden="true" />
            <span className="text-sm font-semibold">
              Version {latestVersion.version_no} was rejected
            </span>
          </div>
          {latestVersion.rejection_reason && (
            <p className="text-sm text-red-900">
              <span className="font-medium">Reason:</span> {latestVersion.rejection_reason}
            </p>
          )}
          <p className="text-xs text-red-900">
            Saving your changes starts a new draft.
            {latestVersion.decided_at
              ? ` Decided ${formatTimestamp(latestVersion.decided_at, orgSettings?.timezone)}.`
              : ''}
          </p>
        </div>
      )}

      {!loading &&
        !loadError &&
        latestVersion &&
        (latestVersion.status === 'approved' || latestVersion.status === 'superseded') &&
        !unlockedNewDraft && (
          <div
            className={`rounded-xl px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border ${
              latestVersion.status === 'approved'
                ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                : 'bg-stone-100 border-stone-200 text-stone-900'
            }`}
          >
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                {latestVersion.status === 'approved' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
                ) : (
                  <Info className="w-4 h-4 text-stone-600 shrink-0" aria-hidden="true" />
                )}
                <span className="text-sm font-semibold">
                  Version {latestVersion.version_no} ({formatRecipeStatus(latestVersion.status)})
                </span>
              </div>
              <p className="text-xs opacity-85">
                {latestVersion.decided_at
                  ? `Approved ${formatTimestamp(latestVersion.decided_at, orgSettings?.timezone)}. `
                  : ''}
                {canEditRecipes
                  ? 'This version is read-only. The approved version stays in force until the new draft is approved.'
                  : 'Approved kitchen specification.'}
              </p>
            </div>

            {canEditRecipes && (
              <button
                type="button"
                onClick={() => setUnlockedNewDraft(true)}
                className="min-h-[44px] px-4 py-2 text-xs font-semibold rounded-lg bg-stone-900 text-white hover:bg-stone-800 whitespace-nowrap shrink-0"
              >
                Edit (creates a new draft)
              </button>
            )}
          </div>
        )}

      {!loading && !loadError && unlockedNewDraft && latestVersion && (
        <div className="bg-stone-100 border border-stone-200 rounded-xl px-4 py-3 flex items-start gap-2.5 text-stone-800">
          <Info className="w-4 h-4 text-stone-600 shrink-0 mt-0.5" aria-hidden="true" />
          <p className="text-sm leading-snug">
            Editing based on v{latestVersion.version_no}. Saving will create a new draft version. The approved version stays in force until the new draft is approved.
          </p>
        </div>
      )}

      {saveError && <ErrorBanner message={saveError} />}
      {saveSuccess && <SuccessBanner message={saveSuccess} />}

      {loading ? (
        <LoadingRows rows={5} />
      ) : loadError ? (
        <ErrorBanner message={loadError} onRetry={() => void loadRecipeWorkspace()} />
      ) : !dish ? (
        <EmptyState
          title="Dish not found"
          description="Return to the menu and choose a dish."
        />
      ) : noVisibleVersionsForViewer ? (
        <EmptyState
          title="No approved recipe yet"
          description="This dish does not have an approved recipe version yet."
        />
      ) : (
        <div className="space-y-6">
          <form onSubmit={(e) => void handleSaveRecipe(e)} className="space-y-4">
            {dish.notes && (
              <div className="bg-white border border-stone-200 rounded-xl px-4 py-3 text-sm text-stone-700">
                <span className="font-medium text-stone-900">Notes:</span> {dish.notes}
              </div>
            )}

            <DishIngredientsEditor
              ref={dishEditorRef}
              lines={draftLines}
              onChangeLines={setDraftLines}
              items={items}
              onItemCreated={(newItem) =>
                setItems((prev) => {
                  const exists = prev.some((i) => i.id === newItem.id);
                  const next = exists ? prev : [...prev, newItem];
                  return next.sort((a, b) => a.name.localeCompare(b.name));
                })
              }
              editable={isEditable}
            />

            {isEditable && (
              <div className="flex flex-col sm:flex-row justify-end gap-2.5 pt-2">
                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-[48px] px-5 py-2.5 rounded-lg border border-stone-300 bg-white text-stone-900 text-sm font-semibold hover:bg-stone-50 active:scale-[0.99] inline-flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  <Save className="w-4 h-4" aria-hidden="true" />
                  <span>{saving ? 'Saving...' : 'Save draft'}</span>
                </button>

                {latestVersion?.status === 'draft' && canEditRecipes && savedLineCount > 0 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmSubmitOpen(true)}
                    className="min-h-[48px] px-6 py-2.5 rounded-lg bg-emerald-800 text-white text-sm font-semibold hover:bg-emerald-900 active:scale-[0.99] inline-flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    <Send className="w-4 h-4" aria-hidden="true" />
                    <span>{submitting ? 'Submitting...' : 'Submit for approval'}</span>
                  </button>
                )}
              </div>
            )}
          </form>

          {/* Visible Version History */}
          {versions.length > 0 && (
            <section className="bg-white border border-stone-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 bg-stone-50/70 border-b border-stone-100">
                <h2 className="text-sm font-semibold text-stone-900">Version history</h2>
              </div>
              <ul className="divide-y divide-stone-100 text-xs sm:text-sm">
                {versions.map((ver) => (
                  <li key={ver.id} className="px-4 py-3 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-stone-900">
                          v{ver.version_no}
                        </span>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium border ${getRecipeStatusBadgeClass(
                            ver.status,
                          )}`}
                        >
                          {formatRecipeStatus(ver.status)}
                        </span>
                      </div>
                      <span className="text-xs text-stone-500">
                        Created {formatTimestamp(ver.created_at, orgSettings?.timezone)}
                      </span>
                    </div>

                    {(ver.submitted_at || ver.decided_at) && (
                      <div className="text-xs text-stone-500 flex flex-wrap gap-x-4 gap-y-0.5">
                        {ver.submitted_at && (
                          <span>
                            Submitted {formatTimestamp(ver.submitted_at, orgSettings?.timezone)}
                          </span>
                        )}
                        {ver.decided_at && (
                          <span>
                            Decided {formatTimestamp(ver.decided_at, orgSettings?.timezone)}
                          </span>
                        )}
                      </div>
                    )}

                    {ver.status === 'rejected' && ver.rejection_reason && (
                      <p className="text-xs text-red-800 bg-red-50/70 border border-red-200 rounded-md px-2.5 py-1.5 mt-1">
                        <span className="font-medium">Reason:</span> {ver.rejection_reason}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}

      {/* Reject Reason Modal */}
      <SheetModal
        open={rejectModalOpen}
        onClose={() => setRejectModalOpen(false)}
        title={
          latestVersion
            ? `Reject recipe v${latestVersion.version_no}`
            : 'Reject recipe version'
        }
        subtitle="Provide a clear reason so the chef knows what to adjust."
      >
        <form onSubmit={(e) => void handleRejectVersion(e)} className="space-y-4">
          {rejectFormError && <ErrorBanner message={rejectFormError} />}

          <div>
            <label
              htmlFor="reject-reason-input"
              className="block text-sm font-medium text-stone-700 mb-1.5"
            >
              Rejection reason
            </label>
            <textarea
              id="reject-reason-input"
              rows={3}
              required
              value={rejectionReason}
              onChange={(e) => setRejectionReason(e.target.value)}
              placeholder="e.g., Clarify oil quantity and verify portion weight"
              className="w-full px-3.5 py-2 text-sm bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-800/20 focus:border-red-700"
            />
          </div>

          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2.5">
            <button
              type="button"
              onClick={() => setRejectModalOpen(false)}
              className="min-h-[44px] px-4 py-2 text-sm font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={deciding || rejectionReason.trim().length === 0}
              className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-red-700 text-white hover:bg-red-800 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {deciding ? 'Rejecting...' : 'Confirm rejection'}
            </button>
          </div>
        </form>
      </SheetModal>

      {/* Confirm Submit for Approval Modal */}
      <SheetModal
        open={confirmSubmitOpen}
        onClose={() => setConfirmSubmitOpen(false)}
        title="Submit recipe for approval?"
      >
        <div className="space-y-4">
          <p className="text-sm text-stone-700">
            Once submitted, you can&apos;t edit this version until it is approved or rejected.
          </p>
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2.5">
            <button
              type="button"
              onClick={() => setConfirmSubmitOpen(false)}
              className="min-h-[44px] px-4 py-2 text-sm font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleConfirmSubmitForApproval()}
              className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-emerald-800 text-white hover:bg-emerald-900 disabled:opacity-60"
            >
              {submitting ? 'Submitting...' : 'Submit for approval'}
            </button>
          </div>
        </div>
      </SheetModal>
    </div>
  );
}
