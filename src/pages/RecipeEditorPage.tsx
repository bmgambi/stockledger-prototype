import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Coins,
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
  type PrepSubLinePreview,
} from '../components/DishIngredientsEditor';
import { SheetModal } from '../components/SheetModal';
import { EmptyState, ErrorBanner, LoadingRows, SuccessBanner } from '../components/StateViews';
import { useAuth } from '../lib/auth';
import { toFriendlyError } from '../lib/errors';
import {
  entryUnitToBaseDecimal,
  formatMoney,
  formatPercent,
  formatQuantityNumber,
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
  RecipeCostingResult,
  RecipeKind,
  RecipeLineRow,
  RecipeRow,
  RecipeVersionRow,
} from '../lib/types';

export function RecipeEditorPage() {
  const { menuItemId, recipeId: paramRecipeId } = useParams<{
    menuItemId?: string;
    recipeId?: string;
  }>();
  const isPrepMode = Boolean(paramRecipeId);

  const navigate = useNavigate();
  const { organizationId, orgSettings, can } = useAuth();
  const canEditRecipes = can('recipes.edit');
  const canApproveRecipes = can('recipes.approve');
  const canViewCosts = can('costs.view');
  const currencyCode = orgSettings?.currency_code ?? '';

  const [dish, setDish] = useState<MenuItemViewRow | null>(null);
  const [items, setItems] = useState<ItemRow[]>([]);
  const [preparations, setPreparations] = useState<RecipeRow[]>([]);
  const [prepLinesByPrepId, setPrepLinesByPrepId] = useState<Map<string, PrepSubLinePreview[]>>(
    () => new Map(),
  );
  const [componentDishes, setComponentDishes] = useState<MenuItemViewRow[]>([]);
  const [recipe, setRecipe] = useState<RecipeRow | null>(null);
  const [selectedKindForNew, setSelectedKindForNew] = useState<'dish' | 'combo'>('dish');
  const [versions, setVersions] = useState<RecipeVersionRow[]>([]);
  const [latestVersion, setLatestVersion] = useState<RecipeVersionRow | null>(null);
  const [savedLineCount, setSavedLineCount] = useState(0);
  const [draftLines, setDraftLines] = useState<DraftIngredientLine[]>([]);
  const [unlockedNewDraft, setUnlockedNewDraft] = useState(false);

  // Costing state (strictly only populated when can('costs.view'))
  const [costing, setCosting] = useState<RecipeCostingResult | null>(null);
  const [costingLoading, setCostingLoading] = useState(false);
  const [costingError, setCostingError] = useState<string | null>(null);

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

  const loadCosting = useCallback(
    async (versionId: string) => {
      if (!canViewCosts) {
        setCosting(null);
        return;
      }
      setCostingLoading(true);
      setCostingError(null);
      try {
        const supabase = getSupabaseClient();
        const { data, error } = await supabase.rpc('get_recipe_costing', {
          p_version_id: versionId,
        });
        if (error) {
          setCostingError(toFriendlyError(error, 'Could not load recipe costing.'));
          setCosting(null);
          return;
        }
        setCosting((data as RecipeCostingResult | null) ?? null);
      } catch (err) {
        setCostingError(toFriendlyError(err, 'Could not load recipe costing.'));
        setCosting(null);
      } finally {
        setCostingLoading(false);
      }
    },
    [canViewCosts],
  );

  const loadRecipeWorkspace = useCallback(async () => {
    if (!menuItemId && !paramRecipeId) {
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
    setCosting(null);
    setCostingError(null);

    try {
      const supabase = getSupabaseClient();

      const [itemsRes, allRecipesRes, allDishesRes] = await Promise.all([
        supabase
          .from('items')
          .select('id, organization_id, name, category, item_type, base_unit, yield_pct, supplier, active')
          .eq('organization_id', organizationId)
          .order('name', { ascending: true }),
        supabase
          .from('recipes')
          .select('id, organization_id, kind, menu_item_id, name, yield_qty, yield_unit, active')
          .eq('organization_id', organizationId),
        supabase
          .from('v_menu_items')
          .select(
            'id, organization_id, category_id, name, portion_label, pos_code, is_ad_hoc, allergens, notes, active, current_price',
          )
          .eq('organization_id', organizationId)
          .order('name', { ascending: true }),
      ]);

      if (itemsRes.error) {
        setLoadError(toFriendlyError(itemsRes.error, 'Could not load ingredients.'));
        return;
      }
      if (allRecipesRes.error) {
        setLoadError(toFriendlyError(allRecipesRes.error, 'Could not load recipes.'));
        return;
      }
      if (allDishesRes.error) {
        setLoadError(toFriendlyError(allDishesRes.error, 'Could not load menu dishes.'));
        return;
      }

      const loadedItems = (itemsRes.data ?? []) as ItemRow[];
      const allRecipes = (allRecipesRes.data ?? []) as RecipeRow[];
      const allDishes = (allDishesRes.data ?? []) as MenuItemViewRow[];

      setItems(loadedItems);
      const itemMap = new Map<string, ItemRow>();
      for (const it of loadedItems) itemMap.set(it.id, it);

      const loadedPreps = allRecipes.filter((r) => r.kind === 'preparation');
      setPreparations(loadedPreps);
      const prepMap = new Map<string, RecipeRow>();
      for (const p of loadedPreps) prepMap.set(p.id, p);

      // Load latest visible lines for preparations so dish/prep editors show collapsed sub-recipe ingredients
      const nextPrepLinesMap = new Map<string, PrepSubLinePreview[]>();
      if (loadedPreps.length > 0) {
        const prepIds = loadedPreps.map((p) => p.id);
        const prepVerRes = await supabase
          .from('recipe_versions')
          .select('id, recipe_id, version_no')
          .in('recipe_id', prepIds)
          .order('version_no', { ascending: false });

        if (!prepVerRes.error && prepVerRes.data && prepVerRes.data.length > 0) {
          const latestPrepVerById = new Map<string, { id: string; recipe_id: string; version_no: number }>();
          for (const pv of prepVerRes.data as Array<{ id: string; recipe_id: string; version_no: number }>) {
            const existing = latestPrepVerById.get(pv.recipe_id);
            if (!existing || pv.version_no > existing.version_no) {
              latestPrepVerById.set(pv.recipe_id, pv);
            }
          }
          const latestPrepVerIds = Array.from(latestPrepVerById.values()).map((v) => v.id);
          if (latestPrepVerIds.length > 0) {
            const prepLinesRes = await supabase
              .from('recipe_lines')
              .select('recipe_version_id, line_no, line_type, item_id, preparation_recipe_id, quantity_base, notes')
              .in('recipe_version_id', latestPrepVerIds)
              .order('line_no', { ascending: true });

            if (!prepLinesRes.error && prepLinesRes.data) {
              const linesByVer = new Map<string, PrepSubLinePreview[]>();
              for (const row of prepLinesRes.data as Array<{
                recipe_version_id: string;
                line_type: string;
                item_id: string | null;
                preparation_recipe_id: string | null;
                quantity_base: number;
                notes: string | null;
              }>) {
                const list = linesByVer.get(row.recipe_version_id) ?? [];
                if (row.line_type === 'preparation') {
                  const subPrep = row.preparation_recipe_id
                    ? prepMap.get(row.preparation_recipe_id)
                    : undefined;
                  list.push({
                    name: subPrep?.name ?? 'Unknown preparation',
                    quantity: row.quantity_base,
                    unit: subPrep?.yield_unit ?? 'g',
                    notes: row.notes,
                  });
                } else {
                  const ing = row.item_id ? itemMap.get(row.item_id) : undefined;
                  list.push({
                    name: ing?.name ?? 'Unknown ingredient',
                    quantity: row.quantity_base,
                    unit: ing?.base_unit ?? 'g',
                    notes: row.notes,
                  });
                }
                linesByVer.set(row.recipe_version_id, list);
              }
              for (const [prepId, pv] of latestPrepVerById.entries()) {
                nextPrepLinesMap.set(prepId, linesByVer.get(pv.id) ?? []);
              }
            }
          }
        }
      }
      setPrepLinesByPrepId(nextPrepLinesMap);

      // Component dishes allowed in platters: active dishes that have a 'dish' recipe
      const normalDishMenuIdSet = new Set(
        allRecipes.filter((r) => r.kind === 'dish' && r.menu_item_id).map((r) => r.menu_item_id as string),
      );
      setComponentDishes(
        allDishes.filter((d) => d.active && normalDishMenuIdSet.has(d.id) && d.id !== menuItemId),
      );

      let loadedRecipe: RecipeRow | null = null;
      let loadedDish: MenuItemViewRow | null = null;

      if (isPrepMode && paramRecipeId) {
        loadedRecipe =
          allRecipes.find((r) => r.id === paramRecipeId && r.kind === 'preparation') ?? null;
        if (!loadedRecipe) {
          setLoadError('Preparation could not be found.');
          return;
        }
      } else if (menuItemId) {
        loadedDish = allDishes.find((d) => d.id === menuItemId) ?? null;
        if (!loadedDish) {
          setLoadError('Dish could not be found.');
          return;
        }
        loadedRecipe =
          allRecipes.find(
            (r) => r.menu_item_id === menuItemId && (r.kind === 'dish' || r.kind === 'combo'),
          ) ?? null;
      }

      setDish(loadedDish);
      setRecipe(loadedRecipe);
      if (loadedRecipe && (loadedRecipe.kind === 'dish' || loadedRecipe.kind === 'combo')) {
        setSelectedKindForNew(loadedRecipe.kind);
      } else {
        setSelectedKindForNew('dish');
      }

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
            .select(
              'id, recipe_version_id, line_no, line_type, item_id, preparation_recipe_id, component_menu_item_id, quantity_base, notes',
            )
            .eq('recipe_version_id', latest.id)
            .order('line_no', { ascending: true });

          if (linesRes.error) {
            setLoadError(toFriendlyError(linesRes.error, 'Could not load recipe lines.'));
            return;
          }

          const loadedLines = (linesRes.data ?? []) as RecipeLineRow[];
          setSavedLineCount(loadedLines.length);
          setDraftLines(recipeLinesToDraftLines(loadedLines, itemMap, prepMap));

          if (canViewCosts) {
            void loadCosting(latest.id);
          }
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
  }, [organizationId, menuItemId, paramRecipeId, isPrepMode, canViewCosts, loadCosting]);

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

  const prepById = useMemo(() => {
    const map = new Map<string, RecipeRow>();
    for (const p of preparations) {
      map.set(p.id, p);
    }
    return map;
  }, [preparations]);

  const componentDishById = useMemo(() => {
    const map = new Map<string, MenuItemViewRow>();
    for (const d of componentDishes) {
      map.set(d.id, d);
    }
    return map;
  }, [componentDishes]);

  const activeRecipeKind: RecipeKind = isPrepMode
    ? 'preparation'
    : recipe?.kind ?? selectedKindForNew;

  const isLockedVersion =
    latestVersion !== null &&
    (latestVersion.status === 'pending_approval' ||
      ((latestVersion.status === 'approved' || latestVersion.status === 'superseded') &&
        !unlockedNewDraft));

  const isEditable = canEditRecipes && !isLockedVersion;

  const summaryParts = useMemo(() => {
    const parts: string[] = [];
    for (const line of draftLines) {
      if (line.line_type === 'ingredient') {
        const item = itemById.get(line.item_id);
        if (!item) continue;
        const baseQty = entryUnitToBaseDecimal(line.quantity, line.entryUnit, item.base_unit);
        if (baseQty && baseQty.gt(0)) {
          parts.push(`${formatQuantityWithUnit(baseQty, item.base_unit)} ${item.name}`);
        } else {
          parts.push(item.name);
        }
      } else if (line.line_type === 'preparation') {
        const prep = prepById.get(line.preparation_recipe_id);
        if (!prep) continue;
        const unit = prep.yield_unit ?? 'g';
        const baseQty = entryUnitToBaseDecimal(line.quantity, line.entryUnit, unit);
        if (baseQty && baseQty.gt(0)) {
          parts.push(`${formatQuantityWithUnit(baseQty, unit)} ${prep.name}`);
        } else {
          parts.push(prep.name);
        }
      } else if (line.line_type === 'component_dish') {
        const comp = componentDishById.get(line.component_menu_item_id);
        if (!comp) continue;
        const qty = entryUnitToBaseDecimal(line.quantity, 'pcs', 'pcs');
        if (qty && qty.gt(0)) {
          parts.push(`${formatQuantityNumber(qty)} × ${comp.name}`);
        } else {
          parts.push(comp.name);
        }
      }
    }
    return parts;
  }, [draftLines, itemById, prepById, componentDishById]);

  const saveDraftAndReturnVersionId = async (): Promise<string | null> => {
    if ((!dish && !isPrepMode) || !organizationId) return null;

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
      setSaveError('Add at least one line before saving.');
      return null;
    }

    const mergedItemMap = new Map<string, ItemRow>(itemById);
    for (const created of addedItems) {
      mergedItemMap.set(created.id, created);
    }

    const { error: validationError, payloadLines } = validateAndBuildRecipeLines(
      combinedLines,
      mergedItemMap,
      prepById,
      componentDishById,
      activeRecipeKind,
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

    if (!targetRecipeId && dish) {
      const { data: existingRecipe, error: findErr } = await supabase
        .from('recipes')
        .select('id, organization_id, kind, menu_item_id, name, yield_qty, yield_unit, active')
        .eq('organization_id', organizationId)
        .in('kind', ['dish', 'combo'])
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

    if (!targetRecipeId && dish) {
      const { data: createdRecipe, error: createErr } = await supabase
        .from('recipes')
        .insert({
          organization_id: organizationId,
          kind: selectedKindForNew,
          menu_item_id: dish.id,
          name: dish.name,
        })
        .select('id, organization_id, kind, menu_item_id, name, yield_qty, yield_unit, active')
        .single();

      if (createErr || !createdRecipe) {
        setSaveError(toFriendlyError(createErr));
        return null;
      }
      targetRecipeId = (createdRecipe as RecipeRow).id;
      setRecipe(createdRecipe as RecipeRow);
    }

    if (!targetRecipeId) {
      setSaveError('Recipe could not be found.');
      return null;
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
    if ((!dish && !isPrepMode) || !isEditable) return;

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
  const pageSubject = isPrepMode ? recipe : dish;
  const subjectTitle = isPrepMode
    ? recipe?.name ?? 'Preparation Recipe'
    : dish?.name ?? 'Dish Recipe';

  const noVisibleVersionsForViewer =
    !loading &&
    !loadError &&
    pageSubject !== null &&
    !canEditRecipes &&
    !canApproveRecipes &&
    latestVersion === null;

  const kindLabel =
    activeRecipeKind === 'preparation'
      ? 'Preparation'
      : activeRecipeKind === 'combo'
        ? 'Platter'
        : 'Dish';

  return (
    <div className="space-y-5 max-w-4xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={() => navigate(isPrepMode ? '/menu?tab=preparations' : '/menu')}
            aria-label="Back to menu"
            className="min-h-[44px] min-w-[44px] -ml-2 inline-flex items-center justify-center rounded-lg text-stone-600 hover:bg-stone-200/60 hover:text-stone-900 shrink-0"
          >
            <ArrowLeft className="w-5 h-5" aria-hidden="true" />
          </button>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-semibold tracking-tight text-stone-900">
                {subjectTitle}
              </h1>
              {!loading && !loadError && pageSubject && (
                <>
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium border ${
                      activeRecipeKind === 'preparation'
                        ? 'bg-amber-50 text-amber-900 border-amber-200'
                        : activeRecipeKind === 'combo'
                          ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                          : 'bg-stone-100 text-stone-700 border-stone-200'
                    }`}
                  >
                    {kindLabel}
                  </span>
                  <span
                    className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold border ${getRecipeStatusBadgeClass(
                      latestVersion?.status ?? null,
                    )}`}
                  >
                    {formatRecipeStatus(latestVersion?.status ?? null)}
                  </span>
                </>
              )}
            </div>
            {pageSubject && (
              <p className="text-xs sm:text-sm text-stone-500 mt-0.5">
                {isPrepMode && recipe?.yield_qty && recipe?.yield_unit
                  ? `Batch yield: ${formatQuantityWithUnit(recipe.yield_qty, recipe.yield_unit)} · `
                  : ''}
                {!isPrepMode && dish?.portion_label ? `Serving: ${dish.portion_label} · ` : ''}
                {draftLines.length} {draftLines.length === 1 ? 'line' : 'lines'}
                {!isPrepMode && dish?.pos_code ? ` · POS ${dish.pos_code}` : ''}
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

      {/* Live Recipe Summary */}
      {pageSubject && summaryParts.length > 0 && (
        <div className="bg-emerald-50/60 border border-emerald-200 rounded-xl px-4 py-3 text-sm text-stone-800">
          <span className="font-semibold text-stone-900">{subjectTitle}:</span>{' '}
          <span className="text-stone-700">{summaryParts.join(', ')}</span>
        </div>
      )}

      {/* Platter checkbox for brand-new menu item recipe, or read-only once saved */}
      {!loading && !loadError && !isPrepMode && dish && !recipe && canEditRecipes && (
        <label className="bg-white border border-stone-200 rounded-xl px-4 py-3 flex items-center gap-3 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={selectedKindForNew === 'combo'}
            onChange={(e) => {
              const nextKind = e.target.checked ? 'combo' : 'dish';
              setSelectedKindForNew(nextKind);
              setDraftLines((prev) =>
                prev.filter((l) =>
                  nextKind === 'combo'
                    ? l.line_type !== 'preparation'
                    : l.line_type !== 'component_dish',
                ),
              );
            }}
            className="w-5 h-5 rounded border-stone-300 text-emerald-800 focus:ring-emerald-800"
          />
          <div>
            <span className="text-sm font-medium text-stone-900 block">
              This is a platter (combo of several dishes)
            </span>
            <span className="text-xs text-stone-500 block">
              Decides the recipe type when the first draft is saved and cannot change afterwards.
            </span>
          </div>
        </label>
      )}
      {!loading && !loadError && !isPrepMode && dish && recipe && (
        <div className="bg-white border border-stone-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center gap-2 text-xs text-stone-600">
          <span>Recipe type:</span>
          {recipe.kind === 'combo' ? (
            <>
              <span className="font-semibold text-stone-900">Platter (combo)</span>
              <span className="px-2 py-0.5 rounded text-xs font-medium bg-emerald-50 text-emerald-900 border border-emerald-200">
                Platter
              </span>
            </>
          ) : (
            <span className="font-semibold text-stone-900">Standard dish</span>
          )}
          <span className="text-stone-400">· cannot be changed once saved</span>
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
      ) : !pageSubject ? (
        <EmptyState
          title={isPrepMode ? 'Preparation not found' : 'Dish not found'}
          description="Return to the menu and choose an item."
        />
      ) : noVisibleVersionsForViewer ? (
        <EmptyState
          title="No approved recipe yet"
          description="This recipe does not have an approved version yet."
        />
      ) : (
        <div className="space-y-6">
          <form onSubmit={(e) => void handleSaveRecipe(e)} className="space-y-4">
            {dish?.notes && (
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
              recipeKind={activeRecipeKind}
              preparations={preparations}
              prepLinesByPrepId={prepLinesByPrepId}
              componentDishes={componentDishes}
              currentRecipeId={recipe?.id ?? null}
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

          {/* Costing & Margin Panel (ONLY rendered and fetched when can('costs.view')) */}
          {canViewCosts && latestVersion && (
            <section className="bg-white border border-stone-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 bg-stone-50/70 border-b border-stone-100 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Coins className="w-4 h-4 text-emerald-800" aria-hidden="true" />
                  <h2 className="text-sm font-semibold text-stone-900">
                    Recipe costing &amp; margin (v{latestVersion.version_no})
                  </h2>
                </div>
                {costing && (
                  <span
                    className={`px-2 py-0.5 rounded text-xs font-medium border ${
                      !costing.complete
                        ? 'bg-amber-50 text-amber-900 border-amber-200'
                        : costing.below_target
                          ? 'bg-red-50 text-red-900 border-red-200'
                          : 'bg-emerald-50 text-emerald-900 border-emerald-200'
                    }`}
                  >
                    {!costing.complete
                      ? 'Cost incomplete'
                      : costing.below_target
                        ? 'Below target margin'
                        : 'Cost complete'}
                  </span>
                )}
              </div>

              {costingLoading ? (
                <div className="p-4">
                  <LoadingRows rows={3} />
                </div>
              ) : costingError ? (
                <div className="p-4">
                  <ErrorBanner
                    message={costingError}
                    onRetry={() => void loadCosting(latestVersion.id)}
                  />
                </div>
              ) : costing ? (
                <div className="p-4 space-y-4">
                  {!costing.complete && (
                    <div className="rounded-lg bg-amber-50 border border-amber-200 px-3.5 py-3 text-xs sm:text-sm text-amber-950 space-y-1.5">
                      <div className="flex items-center gap-2 font-semibold">
                        <AlertTriangle className="w-4 h-4 text-amber-800 shrink-0" aria-hidden="true" />
                        <span>Cost can&apos;t be calculated yet</span>
                      </div>
                      {costing.missing && costing.missing.length > 0 && (
                        <ul className="list-disc pl-5 space-y-0.5 text-xs text-amber-900">
                          {costing.missing.map((itemText, idx) => (
                            <li key={idx}>{itemText}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  {costing.complete && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div className="rounded-lg border border-stone-200 bg-stone-50/60 p-3">
                        <div className="text-[11px] font-medium text-stone-500">Total cost</div>
                        <div className="text-base font-mono font-semibold text-stone-900 mt-0.5">
                          {formatMoney(costing.total_cost, currencyCode)}
                        </div>
                      </div>

                      {costing.kind === 'preparation' ? (
                        <>
                          <div className="rounded-lg border border-stone-200 bg-stone-50/60 p-3">
                            <div className="text-[11px] font-medium text-stone-500">Batch yield</div>
                            <div className="text-base font-mono font-semibold text-stone-900 mt-0.5">
                              {formatQuantityWithUnit(
                                costing.yield_qty,
                                costing.yield_unit ?? 'g',
                              )}
                            </div>
                          </div>
                          <div className="rounded-lg border border-stone-200 bg-stone-50/60 p-3 sm:col-span-2">
                            <div className="text-[11px] font-medium text-stone-500">
                              Cost per {costing.yield_unit ?? 'unit'}
                            </div>
                            <div className="text-base font-mono font-semibold text-stone-900 mt-0.5">
                              {formatMoney(costing.cost_per_yield_unit, currencyCode, 4)}
                            </div>
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="rounded-lg border border-stone-200 bg-stone-50/60 p-3">
                            <div className="text-[11px] font-medium text-stone-500">Selling price</div>
                            <div className="text-base font-mono font-semibold text-stone-900 mt-0.5">
                              {formatMoney(costing.price, currencyCode)}
                            </div>
                          </div>
                          <div
                            className={`rounded-lg border p-3 ${
                              costing.below_target
                                ? 'border-red-200 bg-red-50/70'
                                : 'border-emerald-200 bg-emerald-50/60'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1 text-[11px] font-medium text-stone-600">
                              <span>
                                Margin (target{' '}
                                {costing.target_margin_pct !== null &&
                                costing.target_margin_pct !== undefined
                                  ? formatPercent(costing.target_margin_pct)
                                  : '—'}
                                )
                              </span>
                              <span
                                className={`inline-block w-2 h-2 rounded-full ${
                                  costing.below_target ? 'bg-red-600' : 'bg-emerald-600'
                                }`}
                                aria-hidden="true"
                              />
                            </div>
                            <div
                              className={`text-base font-mono font-semibold mt-0.5 ${
                                costing.below_target ? 'text-red-800' : 'text-emerald-900'
                              }`}
                            >
                              {costing.margin_pct !== null && costing.margin_pct !== undefined
                                ? formatPercent(costing.margin_pct)
                                : '—'}
                            </div>
                          </div>
                          <div className="rounded-lg border border-stone-200 bg-stone-50/60 p-3">
                            <div className="text-[11px] font-medium text-stone-500">
                              Suggested price
                            </div>
                            <div className="text-base font-mono font-semibold text-stone-900 mt-0.5">
                              {formatMoney(costing.suggested_price, currencyCode)}
                            </div>
                          </div>
                        </>
                      )}
                    </div>
                  )}

                  {costing.lines && costing.lines.length > 0 && (
                    <div className="overflow-x-auto border border-stone-200 rounded-lg">
                      <table className="w-full text-left text-xs sm:text-sm">
                        <thead>
                          <tr className="border-b border-stone-200 bg-stone-50/70 text-xs font-medium text-stone-500">
                            <th className="py-2 px-3">Line</th>
                            <th className="py-2 px-3">Type</th>
                            <th className="py-2 px-3 text-right">Quantity</th>
                            <th className="py-2 px-3 text-right">Line cost</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-100">
                          {costing.lines.map((cLine) => (
                            <tr key={`${cLine.line_no}-${cLine.name}`}>
                              <td className="py-2 px-3 font-medium text-stone-900">
                                {cLine.name}
                              </td>
                              <td className="py-2 px-3 text-xs text-stone-500 capitalize">
                                {cLine.line_type === 'component_dish' ? 'Dish' : cLine.line_type}
                              </td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums text-stone-700">
                                {formatQuantityWithUnit(cLine.quantity_base, cLine.unit)}
                              </td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums text-stone-900">
                                {cLine.line_cost !== null && cLine.line_cost !== undefined
                                  ? formatMoney(cLine.line_cost, currencyCode)
                                  : 'Missing'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              ) : null}
            </section>
          )}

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
