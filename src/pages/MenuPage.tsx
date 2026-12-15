import Decimal from 'decimal.js';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Clock,
  Edit3,
  Info,
  Plus,
  Power,
  Search,
  Send,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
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
  decimalsEqual,
  decimalToPayloadNumber,
  formatMoney,
  formatQuantityWithUnit,
  parseDecimal,
} from '../lib/format';
import {
  formatRecipeStatus,
  getRecipeStatusBadgeClass,
  notifyApprovalsUpdated,
} from '../lib/recipeStatus';
import { getSupabaseClient } from '../lib/supabase';
import type {
  ItemRow,
  MenuCategoryRow,
  MenuItemViewRow,
  RecipeLineInput,
  RecipeLineRow,
  RecipeRow,
  RecipeVersionRow,
} from '../lib/types';

const SUGGESTED_CATEGORIES = [
  'Breakfast',
  'Starters',
  'Mains',
  'Platters',
  'Sides',
  'Drinks',
  'Desserts',
] as const;

const ALLERGEN_OPTIONS = [
  'Gluten',
  'Dairy',
  'Eggs',
  'Nuts',
  'Peanuts',
  'Soy',
  'Fish',
  'Shellfish',
  'Sesame',
  'Celery',
  'Mustard',
  'Sulphites',
] as const;

interface DishFormState {
  name: string;
  category_id: string;
  portion_label: string;
  pos_code: string;
  is_ad_hoc: boolean;
  allergens: string[];
  notes: string;
  price: string;
}

const DEFAULT_DISH_FORM: DishFormState = {
  name: '',
  category_id: '',
  portion_label: '',
  pos_code: '',
  is_ad_hoc: false,
  allergens: [],
  notes: '',
  price: '',
};

interface RecipeSummary {
  recipeId: string;
  versionId: string;
  status: string;
  rejectionReason: string | null;
  submittedAt: string | null;
  decidedAt: string | null;
  lines: RecipeLineRow[];
}

export function MenuPage() {
  const { organizationId, orgSettings, can } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const targetDishParam = searchParams.get('dish');

  const canEditMenu = can('menu.edit');
  const canViewRecipes = can('recipes.view');
  const canEditRecipes = can('recipes.edit');
  const currencyCode = orgSettings?.currency_code ?? '';

  const [categories, setCategories] = useState<MenuCategoryRow[]>([]);
  const [dishes, setDishes] = useState<MenuItemViewRow[]>([]);
  const [items, setItems] = useState<ItemRow[]>([]);
  const [recipeSummaryByDishId, setRecipeSummaryByDishId] = useState<
    Map<string, RecipeSummary>
  >(() => new Map());
  const [recipeIdByDishId, setRecipeIdByDishId] = useState<Map<string, string>>(
    () => new Map(),
  );

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [showInactive, setShowInactive] = useState(false);

  // Dish modal
  const [dishModalOpen, setDishModalOpen] = useState(false);
  const [editingDish, setEditingDish] = useState<MenuItemViewRow | null>(null);
  const [dishForm, setDishForm] = useState<DishFormState>(DEFAULT_DISH_FORM);
  const [dishLines, setDishLines] = useState<DraftIngredientLine[]>([]);
  const [dishFormError, setDishFormError] = useState<string | null>(null);
  const [dishRecipeSuccess, setDishRecipeSuccess] = useState<string | null>(null);
  const [savingDish, setSavingDish] = useState(false);
  const [modalUnlockApprovedEdit, setModalUnlockApprovedEdit] = useState(false);
  const [confirmSubmitDishModal, setConfirmSubmitDishModal] = useState(false);
  const [submittingDishRecipe, setSubmittingDishRecipe] = useState(false);
  const dishEditorRef = useRef<DishIngredientsEditorHandle | null>(null);

  // Category modal (+ Category / Rename)
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [editingCat, setEditingCat] = useState<MenuCategoryRow | null>(null);
  const [catNameInput, setCatNameInput] = useState('');
  const [catFormError, setCatFormError] = useState<string | null>(null);
  const [savingCat, setSavingCat] = useState(false);

  // Confirm deactivate / reactivate dish or category
  const [confirmDishToggle, setConfirmDishToggle] = useState<MenuItemViewRow | null>(null);
  const [confirmCatDeactivate, setConfirmCatDeactivate] = useState<MenuCategoryRow | null>(null);
  const [togglingState, setTogglingState] = useState(false);

  const loadData = useCallback(async () => {
    if (!organizationId) {
      setLoadError('No active business membership found.');
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);

    try {
      const supabase = getSupabaseClient();
      const [catRes, dishRes, recRes, itemsRes] = await Promise.all([
        supabase
          .from('menu_categories')
          .select('id, organization_id, name, sort_order, active')
          .eq('organization_id', organizationId)
          .order('sort_order', { ascending: true })
          .order('name', { ascending: true }),
        supabase
          .from('v_menu_items')
          .select(
            'id, organization_id, category_id, name, portion_label, pos_code, is_ad_hoc, allergens, notes, active, current_price',
          )
          .eq('organization_id', organizationId)
          .order('name', { ascending: true }),
        supabase
          .from('recipes')
          .select('id, organization_id, kind, menu_item_id, name')
          .eq('organization_id', organizationId)
          .eq('kind', 'dish'),
        supabase
          .from('items')
          .select('id, organization_id, name, category, item_type, base_unit, yield_pct, supplier, active')
          .eq('organization_id', organizationId)
          .order('name', { ascending: true }),
      ]);

      if (catRes.error) {
        setLoadError(toFriendlyError(catRes.error, 'Could not load menu categories.'));
        return;
      }
      if (dishRes.error) {
        setLoadError(toFriendlyError(dishRes.error, 'Could not load menu dishes.'));
        return;
      }
      if (recRes.error) {
        setLoadError(toFriendlyError(recRes.error, 'Could not load recipe summaries.'));
        return;
      }
      if (itemsRes.error) {
        setLoadError(toFriendlyError(itemsRes.error, 'Could not load ingredients.'));
        return;
      }

      const loadedCats = (catRes.data ?? []) as MenuCategoryRow[];
      const loadedDishes = (dishRes.data ?? []) as MenuItemViewRow[];
      const loadedRecipes = (recRes.data ?? []) as RecipeRow[];
      const loadedItems = (itemsRes.data ?? []) as ItemRow[];

      setCategories(loadedCats);
      setDishes(loadedDishes);
      setItems(loadedItems);

      const idByDish = new Map<string, string>();
      for (const rec of loadedRecipes) {
        idByDish.set(rec.menu_item_id, rec.id);
      }
      setRecipeIdByDishId(idByDish);

      const summaryMap = new Map<string, RecipeSummary>();
      if (loadedRecipes.length > 0) {
        const recipeIds = loadedRecipes.map((r) => r.id);
        const verRes = await supabase
          .from('recipe_versions')
          .select(
            'id, recipe_id, version_no, status, rejection_reason, submitted_at, decided_at, created_at',
          )
          .in('recipe_id', recipeIds)
          .order('version_no', { ascending: false });

        if (verRes.error) {
          setLoadError(toFriendlyError(verRes.error, 'Could not load recipe versions.'));
          return;
        }

        if (verRes.data) {
          const latestVerByRecipe = new Map<string, RecipeVersionRow>();
          for (const v of verRes.data as RecipeVersionRow[]) {
            const existing = latestVerByRecipe.get(v.recipe_id);
            if (!existing || v.version_no > existing.version_no) {
              latestVerByRecipe.set(v.recipe_id, v);
            }
          }

          const verIds = Array.from(latestVerByRecipe.values()).map((v) => v.id);
          const linesByVerId = new Map<string, RecipeLineRow[]>();
          if (verIds.length > 0) {
            const linesRes = await supabase
              .from('recipe_lines')
              .select('id, recipe_version_id, line_no, line_type, item_id, quantity_base, notes')
              .in('recipe_version_id', verIds)
              .order('line_no', { ascending: true });

            if (linesRes.error) {
              setLoadError(toFriendlyError(linesRes.error, 'Could not load recipe lines.'));
              return;
            }

            if (linesRes.data) {
              for (const row of linesRes.data as RecipeLineRow[]) {
                const list = linesByVerId.get(row.recipe_version_id) ?? [];
                list.push(row);
                linesByVerId.set(row.recipe_version_id, list);
              }
            }
          }

          for (const rec of loadedRecipes) {
            const latestVer = latestVerByRecipe.get(rec.id);
            if (latestVer) {
              summaryMap.set(rec.menu_item_id, {
                recipeId: rec.id,
                versionId: latestVer.id,
                status: latestVer.status,
                rejectionReason: latestVer.rejection_reason ?? null,
                submittedAt: latestVer.submitted_at ?? null,
                decidedAt: latestVer.decided_at ?? null,
                lines: linesByVerId.get(latestVer.id) ?? [],
              });
            }
          }
        }
      }
      setRecipeSummaryByDishId(summaryMap);
    } catch (err) {
      setLoadError(toFriendlyError(err, 'Could not load menu data.'));
    } finally {
      setLoading(false);
    }
  }, [organizationId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const itemById = useMemo(() => {
    const map = new Map<string, ItemRow>();
    for (const item of items) {
      map.set(item.id, item);
    }
    return map;
  }, [items]);

  const activeCategories = useMemo(
    () =>
      categories
        .filter((c) => c.active)
        .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name)),
    [categories],
  );

  const selectedCategoryObj = useMemo(
    () => activeCategories.find((c) => c.id === selectedCategoryId) ?? null,
    [activeCategories, selectedCategoryId],
  );

  const groupedDishes = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = dishes.filter((dish) => {
      if (!showInactive && !dish.active) return false;
      if (selectedCategoryId !== 'all' && dish.category_id !== selectedCategoryId) {
        return false;
      }
      if (q) {
        const matchName = dish.name.toLowerCase().includes(q);
        const matchPos = (dish.pos_code ?? '').toLowerCase().includes(q);
        const matchNotes = (dish.notes ?? '').toLowerCase().includes(q);
        if (!matchName && !matchPos && !matchNotes) return false;
      }
      return true;
    });

    const groups: Array<{ categoryId: string | null; categoryName: string; rows: MenuItemViewRow[] }> = [];
    const orderedCats =
      selectedCategoryId === 'all'
        ? activeCategories
        : activeCategories.filter((c) => c.id === selectedCategoryId);

    for (const cat of orderedCats) {
      const rows = filtered
        .filter((d) => d.category_id === cat.id)
        .sort((a, b) => a.name.localeCompare(b.name));
      if (rows.length > 0) {
        groups.push({ categoryId: cat.id, categoryName: cat.name, rows });
      }
    }

    if (selectedCategoryId === 'all') {
      const activeCatIdSet = new Set(activeCategories.map((c) => c.id));
      const uncategorizedRows = filtered
        .filter((d) => !d.category_id || !activeCatIdSet.has(d.category_id))
        .sort((a, b) => a.name.localeCompare(b.name));
      if (uncategorizedRows.length > 0) {
        groups.push({
          categoryId: null,
          categoryName: 'Uncategorized',
          rows: uncategorizedRows,
        });
      }
    }

    return groups;
  }, [dishes, activeCategories, selectedCategoryId, search, showInactive]);

  const handleQuickCreateCategory = async (name: string) => {
    if (!canEditMenu) return;
    setActionError(null);
    setActionSuccess(null);

    try {
      if (!organizationId) {
        setActionError('No active business membership found.');
        return;
      }

      const maxOrder = activeCategories.reduce((m, c) => Math.max(m, c.sort_order), 0);

      const supabase = getSupabaseClient();
      const { error } = await supabase.from('menu_categories').insert({
        organization_id: organizationId,
        name,
        sort_order: maxOrder + 10,
        active: true,
      });

      if (error) {
        setActionError(toFriendlyError(error));
        return;
      }

      setActionSuccess(`Added category "${name}".`);
      await loadData();
    } catch (err) {
      setActionError(toFriendlyError(err));
    }
  };

  const openAddCategoryModal = () => {
    setEditingCat(null);
    setCatNameInput('');
    setCatFormError(null);
    setCatModalOpen(true);
  };

  const openRenameCategoryModal = (cat: MenuCategoryRow) => {
    setEditingCat(cat);
    setCatNameInput(cat.name);
    setCatFormError(null);
    setCatModalOpen(true);
  };

  const handleSaveCategory = async (e: FormEvent) => {
    e.preventDefault();
    if (!canEditMenu) return;
    setCatFormError(null);

    const trimmed = catNameInput.trim();
    if (!trimmed) {
      setCatFormError('Category name is required.');
      return;
    }

    setSavingCat(true);
    try {
      if (!organizationId) {
        setCatFormError('No active business membership found.');
        return;
      }

      const supabase = getSupabaseClient();
      if (editingCat) {
        const { error } = await supabase
          .from('menu_categories')
          .update({ name: trimmed })
          .eq('id', editingCat.id)
          .eq('organization_id', organizationId);

        if (error) {
          setCatFormError(toFriendlyError(error));
          return;
        }
        setActionSuccess(`Renamed category to "${trimmed}".`);
      } else {
        const maxOrder = categories.reduce((m, c) => Math.max(m, c.sort_order), 0);
        const { error } = await supabase.from('menu_categories').insert({
          organization_id: organizationId,
          name: trimmed,
          sort_order: maxOrder + 10,
          active: true,
        });

        if (error) {
          setCatFormError(toFriendlyError(error));
          return;
        }
        setActionSuccess(`Added category "${trimmed}".`);
      }

      setCatModalOpen(false);
      await loadData();
    } catch (err) {
      setCatFormError(toFriendlyError(err));
    } finally {
      setSavingCat(false);
    }
  };

  const handleMoveCategory = async (cat: MenuCategoryRow, direction: 'left' | 'right') => {
    if (!canEditMenu) return;
    const idx = activeCategories.findIndex((c) => c.id === cat.id);
    if (idx === -1) return;
    const swapIdx = direction === 'left' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= activeCategories.length) return;

    const neighbor = activeCategories[swapIdx];
    const currentOrder = cat.sort_order === neighbor.sort_order ? idx * 10 : cat.sort_order;
    const neighborOrder =
      cat.sort_order === neighbor.sort_order ? swapIdx * 10 : neighbor.sort_order;

    setActionError(null);
    try {
      if (!organizationId) {
        setActionError('No active business membership found.');
        return;
      }

      const supabase = getSupabaseClient();
      const [resA, resB] = await Promise.all([
        supabase
          .from('menu_categories')
          .update({ sort_order: neighborOrder })
          .eq('id', cat.id)
          .eq('organization_id', organizationId),
        supabase
          .from('menu_categories')
          .update({ sort_order: currentOrder })
          .eq('id', neighbor.id)
          .eq('organization_id', organizationId),
      ]);

      if (resA.error || resB.error) {
        setActionError(toFriendlyError(resA.error || resB.error));
        return;
      }
      await loadData();
    } catch (err) {
      setActionError(toFriendlyError(err));
    }
  };

  const handleConfirmDeactivateCategory = async () => {
    if (!canEditMenu || !confirmCatDeactivate) return;
    setTogglingState(true);
    setActionError(null);
    setActionSuccess(null);

    try {
      if (!organizationId) {
        setActionError('No active business membership found.');
        setConfirmCatDeactivate(null);
        return;
      }

      const supabase = getSupabaseClient();
      const { error } = await supabase
        .from('menu_categories')
        .update({ active: false })
        .eq('id', confirmCatDeactivate.id)
        .eq('organization_id', organizationId);

      if (error) {
        setActionError(toFriendlyError(error));
        setConfirmCatDeactivate(null);
        return;
      }

      if (selectedCategoryId === confirmCatDeactivate.id) {
        setSelectedCategoryId('all');
      }
      setActionSuccess(`Deactivated category "${confirmCatDeactivate.name}".`);
      setConfirmCatDeactivate(null);
      await loadData();
    } catch (err) {
      setActionError(toFriendlyError(err));
      setConfirmCatDeactivate(null);
    } finally {
      setTogglingState(false);
    }
  };

  const openCreateDish = () => {
    setActionError(null);
    setActionSuccess(null);
    setEditingDish(null);
    setDishForm({
      ...DEFAULT_DISH_FORM,
      category_id:
        selectedCategoryId !== 'all' ? selectedCategoryId : activeCategories[0]?.id ?? '',
    });
    setDishLines([]);
    setDishFormError(null);
    setDishRecipeSuccess(null);
    setModalUnlockApprovedEdit(false);
    setDishModalOpen(true);
  };

  const openEditDish = (dish: MenuItemViewRow) => {
    setActionError(null);
    setActionSuccess(null);
    setEditingDish(dish);
    setDishForm({
      name: dish.name,
      category_id: dish.category_id ?? '',
      portion_label: dish.portion_label ?? '',
      pos_code: dish.pos_code ?? '',
      is_ad_hoc: dish.is_ad_hoc,
      allergens: dish.allergens ?? [],
      notes: dish.notes ?? '',
      price:
        dish.current_price !== null && dish.current_price !== undefined
          ? new Decimal(dish.current_price).toFixed(2)
          : '',
    });
    const summary = recipeSummaryByDishId.get(dish.id);
    setDishLines(summary ? recipeLinesToDraftLines(summary.lines, itemById) : []);
    setDishFormError(null);
    setDishRecipeSuccess(null);
    setModalUnlockApprovedEdit(false);
    setDishModalOpen(true);
  };

  const dishesLatestRef = useRef(dishes);
  dishesLatestRef.current = dishes;
  const openEditDishLatestRef = useRef(openEditDish);
  openEditDishLatestRef.current = openEditDish;

  useEffect(() => {
    if (!targetDishParam || loading) return;
    const match = dishesLatestRef.current.find((d) => d.id === targetDishParam);
    if (match) {
      openEditDishLatestRef.current(match);
    }
    setSearchParams({}, { replace: true });
  }, [targetDishParam, loading, setSearchParams]);

  const toggleAllergen = (allergen: string) => {
    setDishForm((prev) => {
      const exists = prev.allergens.includes(allergen);
      return {
        ...prev,
        allergens: exists
          ? prev.allergens.filter((a) => a !== allergen)
          : [...prev.allergens, allergen],
      };
    });
  };

  const editingDishSummary = editingDish ? recipeSummaryByDishId.get(editingDish.id) : undefined;
  const editingDishStatus = editingDishSummary?.status ?? null;
  const isPendingApprovalInModal = editingDishStatus === 'pending_approval';
  const isApprovedOrSupersededLockedInModal =
    (editingDishStatus === 'approved' || editingDishStatus === 'superseded') &&
    !modalUnlockApprovedEdit;
  const dishModalIngredientsEditable =
    canEditRecipes && !isPendingApprovalInModal && !isApprovedOrSupersededLockedInModal;

  const handleConfirmSubmitDishRecipe = async () => {
    if (
      !editingDishSummary ||
      editingDishSummary.status !== 'draft' ||
      !canEditRecipes ||
      editingDishSummary.lines.length === 0
    ) {
      return;
    }

    setDishFormError(null);
    setDishRecipeSuccess(null);
    setSubmittingDishRecipe(true);

    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.rpc('submit_recipe_version', {
        p_version_id: editingDishSummary.versionId,
      });

      if (error) {
        setDishFormError(toFriendlyError(error));
        setConfirmSubmitDishModal(false);
        await loadData();
        return;
      }

      setConfirmSubmitDishModal(false);
      setDishRecipeSuccess('Recipe submitted for approval.');
      notifyApprovalsUpdated();
      await loadData();
    } catch (err) {
      setDishFormError(toFriendlyError(err));
      setConfirmSubmitDishModal(false);
    } finally {
      setSubmittingDishRecipe(false);
    }
  };

  const handleSaveDish = async (e: FormEvent) => {
    e.preventDefault();
    if (!canEditMenu) return;
    setDishFormError(null);
    setActionError(null);
    setActionSuccess(null);

    const trimmedName = dishForm.name.trim();
    if (!trimmedName) {
      setDishFormError('Dish name is required.');
      return;
    }

    const trimmedPrice = dishForm.price.trim();
    let priceDec: Decimal | null = null;
    if (trimmedPrice.length > 0) {
      priceDec = parseDecimal(trimmedPrice);
      if (!priceDec || priceDec.lt(0)) {
        setDishFormError('Selling price must be 0 or greater.');
        return;
      }
    } else if (editingDish && editingDish.current_price !== null) {
      setDishFormError('Enter a selling price of 0 or greater.');
      return;
    }

    if (!organizationId) {
      setDishFormError('No active business membership found.');
      return;
    }

    const trimmedPosCode = dishForm.pos_code.trim() || null;
    if (trimmedPosCode) {
      const dupPos = dishes.some(
        (d) =>
          d.id !== editingDish?.id &&
          (d.pos_code ?? '').trim().toLowerCase() === trimmedPosCode.toLowerCase(),
      );
      if (dupPos) {
        setDishFormError('This POS code is already used by another dish.');
        return;
      }
    }

    setSavingDish(true);
    try {
      // Step 1: Create any new ingredients typed inline (items, then item_units)
      let addedLines: DraftIngredientLine[] = [];
      let addedItems: ItemRow[] = [];
      if (dishModalIngredientsEditable && dishEditorRef.current) {
        const flushRes = await dishEditorRef.current.flushPendingQuickIngredients();
        if (!flushRes.ok) {
          if (flushRes.awaitingConfirmation) {
            setDishFormError('Confirm reusing the existing ingredient below before saving.');
          } else {
            setDishFormError(flushRes.error ?? 'Could not create inline ingredients.');
          }
          return;
        }
        addedLines = flushRes.addedLines;
        addedItems = flushRes.addedItems;
      }

      const combinedLines = [...dishLines, ...addedLines];
      const mergedItemMap = new Map<string, ItemRow>(itemById);
      for (const created of addedItems) {
        mergedItemMap.set(created.id, created);
      }

      let payloadLines: RecipeLineInput[] = [];
      if (dishModalIngredientsEditable && combinedLines.length > 0) {
        const validated = validateAndBuildRecipeLines(combinedLines, mergedItemMap);
        if (validated.error) {
          setDishFormError(
            addedItems.length > 0
              ? `New ingredients were saved. ${validated.error}`
              : validated.error,
          );
          return;
        }
        payloadLines = validated.payloadLines;
      } else if (
        dishModalIngredientsEditable &&
        editingDishSummary &&
        editingDishSummary.lines.length > 0 &&
        combinedLines.length === 0
      ) {
        setDishFormError('Keep at least one ingredient in this dish recipe.');
        return;
      }

      const basePayload = {
        organization_id: organizationId,
        category_id: dishForm.category_id || null,
        name: trimmedName,
        portion_label: dishForm.portion_label.trim() || null,
        pos_code: trimmedPosCode,
        is_ad_hoc: dishForm.is_ad_hoc,
        allergens: dishForm.allergens,
        notes: dishForm.notes.trim() || null,
      };

      const supabase = getSupabaseClient();
      let targetDishId: string;

      // Step 2: Insert or update the dish in menu_items
      if (editingDish) {
        targetDishId = editingDish.id;
        const { error: updateErr } = await supabase
          .from('menu_items')
          .update(basePayload)
          .eq('id', editingDish.id)
          .eq('organization_id', organizationId);

        if (updateErr) {
          const msg = toFriendlyError(updateErr);
          setDishFormError(
            addedItems.length > 0
              ? `New ingredients were saved, but the dish could not be saved: ${msg}`
              : msg,
          );
          return;
        }
      } else {
        const { data: inserted, error: insertErr } = await supabase
          .from('menu_items')
          .insert({
            ...basePayload,
            active: true,
          })
          .select('id')
          .single();

        if (insertErr || !inserted) {
          const msg = toFriendlyError(insertErr);
          setDishFormError(
            addedItems.length > 0
              ? `New ingredients were saved, but the dish could not be saved: ${msg}`
              : msg,
          );
          return;
        }

        targetDishId = (inserted as { id: string }).id;
      }

      // Step 3: If the price is new or changed, append one row into menu_item_prices
      const shouldInsertPrice = editingDish
        ? priceDec !== null && !decimalsEqual(priceDec, editingDish.current_price)
        : priceDec !== null;

      if (shouldInsertPrice && priceDec !== null) {
        const { error: priceErr } = await supabase.from('menu_item_prices').insert({
          organization_id: organizationId,
          menu_item_id: targetDishId,
          price: decimalToPayloadNumber(priceDec, 2),
        });

        if (priceErr) {
          await loadData();
          setDishModalOpen(false);
          setActionError(
            'The dish was saved, but the selling price could not be saved. Open the dish and press Save again.',
          );
          return;
        }
      }

      // Step 4: If the dish has ingredient lines, find/create recipes row and call save_recipe_draft
      if (dishModalIngredientsEditable && payloadLines.length > 0) {
        let targetRecipeId =
          recipeIdByDishId.get(targetDishId) ?? editingDishSummary?.recipeId ?? null;

        if (!targetRecipeId) {
          const { data: existingRecipe, error: findRecErr } = await supabase
            .from('recipes')
            .select('id')
            .eq('organization_id', organizationId)
            .eq('kind', 'dish')
            .eq('menu_item_id', targetDishId)
            .maybeSingle();

          if (findRecErr) {
            await loadData();
            setDishModalOpen(false);
            setActionError(
              'The dish was saved, but the recipe could not be saved. Open the dish and press Save again.',
            );
            return;
          }
          if (existingRecipe) {
            targetRecipeId = (existingRecipe as { id: string }).id;
          }
        }

        if (!targetRecipeId) {
          const { data: createdRecipe, error: createRecErr } = await supabase
            .from('recipes')
            .insert({
              organization_id: organizationId,
              kind: 'dish',
              menu_item_id: targetDishId,
              name: trimmedName,
            })
            .select('id')
            .single();

          if (createRecErr || !createdRecipe) {
            await loadData();
            setDishModalOpen(false);
            setActionError(
              'The dish was saved, but the recipe could not be saved. Open the dish and press Save again.',
            );
            return;
          }
          targetRecipeId = (createdRecipe as { id: string }).id;
        }

        const { error: rpcErr } = await supabase.rpc('save_recipe_draft', {
          p_recipe_id: targetRecipeId,
          p_lines: payloadLines,
        });

        if (rpcErr) {
          await loadData();
          setDishModalOpen(false);
          setActionError(
            'The dish was saved, but the recipe could not be saved. Open the dish and press Save again.',
          );
          return;
        }
      }

      // Step 5: Reload the dish from the database and show it
      const { data: reloadedDish, error: reloadErr } = await supabase
        .from('v_menu_items')
        .select(
          'id, organization_id, category_id, name, portion_label, pos_code, is_ad_hoc, allergens, notes, active, current_price',
        )
        .eq('organization_id', organizationId)
        .eq('id', targetDishId)
        .single();

      await loadData();
      setDishModalOpen(false);

      if (reloadErr || !reloadedDish) {
        setActionError(
          'The dish was saved, but could not be reloaded from the database. Refresh to view updates.',
        );
        return;
      }

      const displayName = (reloadedDish as MenuItemViewRow).name;
      setActionSuccess(
        dishModalIngredientsEditable && payloadLines.length > 0
          ? editingDish
            ? `Updated "${displayName}". Recipe saved as draft.`
            : `Added "${displayName}" with ${payloadLines.length} ${payloadLines.length === 1 ? 'ingredient' : 'ingredients'}. Recipe saved as draft.`
          : editingDish
            ? `Updated "${displayName}".`
            : `Added "${displayName}".`,
      );
    } catch (err) {
      setDishFormError(toFriendlyError(err));
    } finally {
      setSavingDish(false);
    }
  };

  const handleConfirmToggleDish = async () => {
    if (!canEditMenu || !confirmDishToggle) return;
    setTogglingState(true);
    setActionError(null);
    setActionSuccess(null);

    try {
      if (!organizationId) {
        setActionError('No active business membership found.');
        setConfirmDishToggle(null);
        return;
      }

      const nextActive = !confirmDishToggle.active;

      const supabase = getSupabaseClient();
      const { error } = await supabase
        .from('menu_items')
        .update({ active: nextActive })
        .eq('id', confirmDishToggle.id)
        .eq('organization_id', organizationId);

      if (error) {
        setActionError(toFriendlyError(error));
        setConfirmDishToggle(null);
        return;
      }

      setActionSuccess(
        nextActive
          ? `Reactivated "${confirmDishToggle.name}".`
          : `Deactivated "${confirmDishToggle.name}".`,
      );
      setConfirmDishToggle(null);
      await loadData();
    } catch (err) {
      setActionError(toFriendlyError(err));
      setConfirmDishToggle(null);
    } finally {
      setTogglingState(false);
    }
  };

  const selectedCatIdx = selectedCategoryObj
    ? activeCategories.findIndex((c) => c.id === selectedCategoryObj.id)
    : -1;

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-stone-900">
            Menu
          </h1>
          <p className="text-sm text-stone-500 mt-0.5">
            Menu categories, dishes, selling prices, allergens, and recipes.
          </p>
        </div>

        {canEditMenu && (
          <button
            type="button"
            onClick={openCreateDish}
            className="min-h-[44px] px-4 py-2.5 rounded-lg bg-emerald-800 text-white text-sm font-medium hover:bg-emerald-900 active:scale-[0.99] inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>+ Add dish</span>
          </button>
        )}
      </div>

      {actionError && <ErrorBanner message={actionError} />}
      {actionSuccess && <SuccessBanner message={actionSuccess} />}

      {/* Categories Bar + Search */}
      <div className="bg-white border border-stone-200 rounded-xl p-3.5 sm:p-4 space-y-3">
        {/* Category chips */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSelectedCategoryId('all')}
            className={`min-h-[40px] px-3.5 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap ${
              selectedCategoryId === 'all'
                ? 'bg-emerald-800 text-white border-emerald-800'
                : 'bg-stone-50 text-stone-700 border-stone-200 hover:bg-stone-100'
            }`}
          >
            All
          </button>

          {activeCategories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setSelectedCategoryId(cat.id)}
              className={`min-h-[40px] px-3.5 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap ${
                selectedCategoryId === cat.id
                  ? 'bg-emerald-800 text-white border-emerald-800'
                  : 'bg-stone-50 text-stone-700 border-stone-200 hover:bg-stone-100'
              }`}
            >
              {cat.name}
            </button>
          ))}

          {canEditMenu && (
            <button
              type="button"
              onClick={openAddCategoryModal}
              className="min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium border border-dashed border-stone-300 text-stone-700 hover:bg-stone-50 inline-flex items-center gap-1 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Category</span>
            </button>
          )}
        </div>

        {/* Selected Category Management Controls */}
        {canEditMenu && selectedCategoryObj && (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-stone-100 text-xs">
            <span className="text-stone-500 font-medium mr-1">
              {selectedCategoryObj.name}:
            </span>
            <button
              type="button"
              onClick={() => void handleMoveCategory(selectedCategoryObj, 'left')}
              disabled={selectedCatIdx <= 0}
              className="min-h-[40px] px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white text-stone-700 hover:bg-stone-50 inline-flex items-center gap-1 disabled:opacity-40"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Move left</span>
            </button>
            <button
              type="button"
              onClick={() => void handleMoveCategory(selectedCategoryObj, 'right')}
              disabled={selectedCatIdx < 0 || selectedCatIdx >= activeCategories.length - 1}
              className="min-h-[40px] px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white text-stone-700 hover:bg-stone-50 inline-flex items-center gap-1 disabled:opacity-40"
            >
              <span>Move right</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => openRenameCategoryModal(selectedCategoryObj)}
              className="min-h-[40px] px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white text-stone-700 hover:bg-stone-50"
            >
              Rename
            </button>
            <button
              type="button"
              onClick={() => setConfirmCatDeactivate(selectedCategoryObj)}
              className="min-h-[40px] px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white text-stone-700 hover:bg-stone-50"
            >
              Deactivate
            </button>
          </div>
        )}

        {/* Quick-Create Suggestions if no active categories exist yet */}
        {!loading && activeCategories.length === 0 && canEditMenu && (
          <div className="pt-2 border-t border-stone-100 space-y-2">
            <p className="text-xs text-stone-500">
              No menu categories yet — tap a suggestion to create it:
            </p>
            <div className="flex flex-wrap gap-1.5">
              {SUGGESTED_CATEGORIES.map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => void handleQuickCreateCategory(name)}
                  className="min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium border border-stone-200 bg-stone-50 text-stone-800 hover:bg-emerald-50 hover:border-emerald-300 transition-colors"
                >
                  + {name}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Search & Show Inactive */}
        <div className="flex flex-col sm:flex-row gap-3 pt-1">
          <div className="relative flex-1">
            <Search
              className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search dishes or POS codes..."
              aria-label="Search dishes or POS codes"
              className="w-full min-h-[44px] pl-10 pr-3.5 py-2 text-sm bg-stone-50 border border-stone-200 rounded-lg text-stone-900 placeholder:text-stone-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
            />
          </div>

          <label className="min-h-[44px] px-3 py-2 rounded-lg border border-stone-200 bg-stone-50 inline-flex items-center gap-2.5 cursor-pointer select-none shrink-0">
            <input
              type="checkbox"
              checked={showInactive}
              onChange={(e) => setShowInactive(e.target.checked)}
              className="w-4 h-4 rounded border-stone-300 text-emerald-800 focus:ring-emerald-800"
            />
            <span className="text-sm font-medium text-stone-700 whitespace-nowrap">
              Show inactive
            </span>
          </label>
        </div>
      </div>

      {/* Dish List Grouped by Category */}
      {loading ? (
        <LoadingRows rows={6} />
      ) : loadError ? (
        <ErrorBanner message={loadError} onRetry={() => void loadData()} />
      ) : groupedDishes.length === 0 ? (
        <EmptyState
          title={dishes.length === 0 ? 'No dishes on the menu yet' : 'No matching dishes'}
          description={
            dishes.length === 0
              ? 'Add dishes with their portion labels, POS codes, allergens, and selling prices.'
              : 'Try clearing your search or switching the category filter.'
          }
          action={
            dishes.length === 0 && canEditMenu ? (
              <button
                type="button"
                onClick={openCreateDish}
                className="min-h-[44px] px-4 py-2.5 rounded-lg bg-emerald-800 text-white text-sm font-medium hover:bg-emerald-900 inline-flex items-center gap-2"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span>+ Add dish</span>
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-6">
          {groupedDishes.map((group) => (
            <section key={group.categoryId ?? 'uncategorized'} className="space-y-2.5">
              <div className="flex items-baseline justify-between px-1">
                <h2 className="text-sm font-semibold text-stone-800">
                  {group.categoryName}
                </h2>
                <span className="text-xs font-mono text-stone-500">
                  {group.rows.length}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {group.rows.map((dish) => {
                  const summary = recipeSummaryByDishId.get(dish.id);
                  const recipeLines = summary?.lines ?? [];
                  const hasLines = recipeLines.length > 0;

                  return (
                    <article
                      key={dish.id}
                      className={`bg-white border border-stone-200 rounded-xl p-4 flex flex-col justify-between gap-3 ${
                        dish.active ? '' : 'opacity-75 bg-stone-50'
                      }`}
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-base font-semibold text-stone-900">
                                {dish.name}
                              </h3>
                              {!dish.active && (
                                <span className="px-2 py-0.5 rounded text-xs font-medium bg-stone-200 text-stone-600">
                                  Inactive
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-stone-500 mt-0.5">
                              {dish.portion_label || 'Standard portion'}
                              {dish.pos_code ? ` · POS ${dish.pos_code}` : ''}
                              {dish.is_ad_hoc ? ' · Daily special' : ''}
                            </p>
                          </div>

                          <div className="text-right font-mono tabular-nums text-sm font-semibold text-stone-900 shrink-0">
                            {formatMoney(dish.current_price, currencyCode)}
                          </div>
                        </div>

                        {dish.allergens && dish.allergens.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {dish.allergens.map((al) => (
                              <span
                                key={al}
                                className="inline-flex items-center px-2 py-0.5 rounded text-xs bg-amber-50 text-amber-900 border border-amber-200"
                              >
                                {al}
                              </span>
                            ))}
                          </div>
                        )}

                        {hasLines ? (
                          <div className="rounded-lg bg-stone-50 border border-stone-200/80 px-3 py-2 space-y-1.5">
                            <div className="flex items-center justify-between text-[11px] font-medium text-stone-500 uppercase tracking-wide">
                              <span>Ingredients ({recipeLines.length})</span>
                              <span
                                className={`normal-case tracking-normal px-1.5 py-0.5 rounded border text-[11px] font-medium ${getRecipeStatusBadgeClass(
                                  summary?.status ?? null,
                                )}`}
                              >
                                {formatRecipeStatus(summary?.status ?? null)}
                              </span>
                            </div>
                            <ul className="divide-y divide-stone-200/60 text-xs">
                              {recipeLines.map((line) => {
                                const ing = itemById.get(line.item_id);
                                return (
                                  <li
                                    key={line.id}
                                    className="py-1 flex items-baseline justify-between gap-2"
                                  >
                                    <span className="text-stone-800 font-medium truncate">
                                      {ing?.name ?? 'Unknown ingredient'}
                                      {line.notes ? (
                                        <span className="text-stone-500 font-normal">
                                          {' '}
                                          ({line.notes})
                                        </span>
                                      ) : null}
                                    </span>
                                    <span className="font-mono tabular-nums text-stone-900 shrink-0">
                                      {formatQuantityWithUnit(
                                        line.quantity_base,
                                        ing?.base_unit ?? 'g',
                                      )}
                                    </span>
                                  </li>
                                );
                              })}
                            </ul>
                          </div>
                        ) : (
                          <div className="pt-0.5 flex flex-wrap items-center gap-2">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium border ${getRecipeStatusBadgeClass(
                                summary?.status ?? null,
                              )}`}
                            >
                              {formatRecipeStatus(summary?.status ?? null)}
                            </span>
                            <span className="text-xs text-stone-400">
                              No ingredients recorded yet
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-stone-100">
                        {canViewRecipes && (
                          <button
                            type="button"
                            onClick={() => navigate(`/recipes/dish/${dish.id}`)}
                            className="min-h-[44px] px-3.5 py-2 text-xs font-semibold rounded-lg bg-stone-900 text-white hover:bg-stone-800 inline-flex items-center gap-1.5 whitespace-nowrap"
                          >
                            <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{hasLines ? 'Full recipe' : 'Add ingredients'}</span>
                          </button>
                        )}

                        {canEditMenu && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditDish(dish)}
                              className="min-h-[44px] px-3 py-2 text-xs font-medium rounded-lg border border-stone-200 bg-white text-stone-800 hover:bg-stone-50 inline-flex items-center gap-1.5 whitespace-nowrap"
                            >
                              <Edit3 className="w-3.5 h-3.5 text-stone-500" aria-hidden="true" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDishToggle(dish)}
                              className="min-h-[44px] px-3 py-2 text-xs font-medium rounded-lg border border-stone-200 bg-white text-stone-700 hover:bg-stone-50 inline-flex items-center gap-1.5 whitespace-nowrap"
                            >
                              <Power className="w-3.5 h-3.5 text-stone-500" aria-hidden="true" />
                              <span>{dish.active ? 'Deactivate' : 'Reactivate'}</span>
                            </button>
                          </>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Add / Edit Dish Modal (with Ingredients & Measured Quantities) */}
      <SheetModal
        open={dishModalOpen}
        onClose={() => setDishModalOpen(false)}
        title={editingDish ? `Edit ${editingDish.name}` : 'Add dish & ingredients'}
        subtitle="Record the dish name, optional serving size, and exact measured ingredients."
        maxWidthClass="sm:max-w-2xl"
      >
        <form onSubmit={(e) => void handleSaveDish(e)} className="space-y-5">
          {dishFormError && <ErrorBanner message={dishFormError} />}

          <div>
            <label htmlFor="dish-name" className="block text-sm font-medium text-stone-700 mb-1.5">
              Dish name
            </label>
            <input
              id="dish-name"
              type="text"
              required
              value={dishForm.name}
              onChange={(e) => setDishForm((f) => ({ ...f, name: e.target.value }))}
              placeholder='e.g., "White Coffee" or "1/2 kg Chicken"'
              className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="dish-category" className="block text-sm font-medium text-stone-700 mb-1.5">
                Category
              </label>
              <select
                id="dish-category"
                value={dishForm.category_id}
                onChange={(e) => setDishForm((f) => ({ ...f, category_id: e.target.value }))}
                className="w-full min-h-[44px] px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
              >
                <option value="">No category</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}{cat.active ? '' : ' (Inactive)'}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="dish-price" className="block text-sm font-medium text-stone-700 mb-1.5">
                Selling price ({currencyCode})
              </label>
              <input
                id="dish-price"
                type="text"
                inputMode="decimal"
                value={dishForm.price}
                onChange={(e) => setDishForm((f) => ({ ...f, price: e.target.value }))}
                placeholder="0.00"
                className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="dish-portion" className="block text-sm font-medium text-stone-700 mb-1.5">
                Meal serving / portion label (optional)
              </label>
              <input
                id="dish-portion"
                type="text"
                value={dishForm.portion_label}
                onChange={(e) => setDishForm((f) => ({ ...f, portion_label: e.target.value }))}
                placeholder='e.g. "1 plate", "Bowl (350g)", "Serves 2"'
                className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
              />
              <p className="text-xs text-stone-500 mt-1">
                Describes the plated meal size. Each ingredient&apos;s own portion goes in the dish&apos;s recipe (supports multiple ingredients).
              </p>
            </div>

            <div>
              <label htmlFor="dish-pos" className="block text-sm font-medium text-stone-700 mb-1.5">
                POS code (optional)
              </label>
              <input
                id="dish-pos"
                type="text"
                value={dishForm.pos_code}
                onChange={(e) => setDishForm((f) => ({ ...f, pos_code: e.target.value }))}
                placeholder="e.g., MAIN-04"
                className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
              />
            </div>
          </div>

          <div>
            <span className="block text-sm font-medium text-stone-700 mb-1.5">
              Allergens
            </span>
            <div className="flex flex-wrap gap-1.5">
              {ALLERGEN_OPTIONS.map((allergen) => {
                const active = dishForm.allergens.includes(allergen);
                return (
                  <button
                    key={allergen}
                    type="button"
                    onClick={() => toggleAllergen(allergen)}
                    aria-pressed={active}
                    className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                      active
                        ? 'bg-amber-100 text-amber-950 border-amber-400'
                        : 'bg-stone-50 text-stone-700 border-stone-200 hover:bg-stone-100'
                    }`}
                  >
                    {allergen}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label htmlFor="dish-notes" className="block text-sm font-medium text-stone-700 mb-1.5">
              Notes (optional)
            </label>
            <textarea
              id="dish-notes"
              rows={2}
              value={dishForm.notes}
              onChange={(e) => setDishForm((f) => ({ ...f, notes: e.target.value }))}
              placeholder="Plating notes or pass instructions..."
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
            />
          </div>

          <label className="min-h-[44px] flex items-center gap-3 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={dishForm.is_ad_hoc}
              onChange={(e) => setDishForm((f) => ({ ...f, is_ad_hoc: e.target.checked }))}
              className="w-5 h-5 rounded border-stone-300 text-emerald-800 focus:ring-emerald-800"
            />
            <span className="text-sm text-stone-700">
              Daily special / not yet mapped in POS
            </span>
          </label>

          {/* Ingredients & Quantities Section Right Inside Dish Modal */}
          <div className="pt-4 border-t border-stone-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold text-stone-900">
                    Ingredients &amp; quantities for this dish
                  </h3>
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium border ${getRecipeStatusBadgeClass(
                      editingDishStatus,
                    )}`}
                  >
                    {formatRecipeStatus(editingDishStatus)}
                  </span>
                </div>
                <p className="text-xs text-stone-500 mt-0.5">
                  Measure every ingredient used to prepare this exact dish.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {dishLines.length > 0 && (
                  <span className="text-xs font-mono text-stone-500">
                    {dishLines.length} {dishLines.length === 1 ? 'item' : 'items'}
                  </span>
                )}
                {editingDishStatus === 'draft' &&
                  canEditRecipes &&
                  editingDishSummary &&
                  editingDishSummary.lines.length > 0 && (
                    <button
                      type="button"
                      disabled={savingDish || submittingDishRecipe}
                      onClick={() => setConfirmSubmitDishModal(true)}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-emerald-800 text-white text-xs font-semibold hover:bg-emerald-900 inline-flex items-center gap-1.5 disabled:opacity-60"
                    >
                      <Send className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Submit for approval</span>
                    </button>
                  )}
              </div>
            </div>

            {dishRecipeSuccess && <SuccessBanner message={dishRecipeSuccess} />}

            {isPendingApprovalInModal && (
              <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2.5 flex items-start gap-2 text-xs text-amber-950">
                <Clock className="w-4 h-4 text-amber-800 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="font-semibold">Waiting for approval</p>
                  <p className="text-amber-900 mt-0.5">
                    This recipe version is read-only until it is approved or rejected.
                  </p>
                </div>
              </div>
            )}

            {editingDishStatus === 'rejected' && editingDishSummary && (
              <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2.5 flex items-start gap-2 text-xs text-red-950">
                <XCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-0.5">
                  <p className="font-semibold">Recipe was rejected</p>
                  {editingDishSummary.rejectionReason && (
                    <p className="text-red-900">
                      <span className="font-medium">Reason:</span>{' '}
                      {editingDishSummary.rejectionReason}
                    </p>
                  )}
                  <p className="text-red-900">Saving your changes starts a new draft.</p>
                </div>
              </div>
            )}

            {isApprovedOrSupersededLockedInModal && (
              <div className="rounded-lg bg-emerald-50/70 border border-emerald-200 px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-emerald-950">
                <div className="flex items-start gap-2">
                  <Info className="w-4 h-4 text-emerald-800 shrink-0 mt-0.5" aria-hidden="true" />
                  <p>
                    {editingDishStatus === 'approved'
                      ? 'Approved recipe is read-only. The approved version stays in force until the new draft is approved.'
                      : 'This recipe version is read-only.'}
                  </p>
                </div>
                {canEditRecipes && (
                  <button
                    type="button"
                    onClick={() => setModalUnlockApprovedEdit(true)}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg bg-stone-900 text-white text-xs font-semibold hover:bg-stone-800 whitespace-nowrap shrink-0"
                  >
                    Edit (creates a new draft)
                  </button>
                )}
              </div>
            )}

            {(editingDishStatus === 'approved' || editingDishStatus === 'superseded') &&
              modalUnlockApprovedEdit && (
                <div className="rounded-lg bg-stone-100 border border-stone-200 px-3 py-2 flex items-start gap-2 text-xs text-stone-800">
                  <Info className="w-4 h-4 text-stone-600 shrink-0 mt-0.5" aria-hidden="true" />
                  <p>
                    Saving your changes creates a new draft version. The approved version stays in
                    force until the new draft is approved.
                  </p>
                </div>
              )}

            <DishIngredientsEditor
              ref={dishEditorRef}
              lines={dishLines}
              onChangeLines={setDishLines}
              items={items}
              onItemCreated={(newItem) =>
                setItems((prev) => {
                  const exists = prev.some((i) => i.id === newItem.id);
                  const next = exists ? prev : [...prev, newItem];
                  return next.sort((a, b) => a.name.localeCompare(b.name));
                })
              }
              editable={dishModalIngredientsEditable}
              compact
            />
          </div>

          <div className="pt-2 flex flex-col-reverse sm:flex-row justify-end gap-2.5">
            <button
              type="button"
              onClick={() => setDishModalOpen(false)}
              className="min-h-[44px] px-4 py-2 text-sm font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingDish}
              className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-emerald-800 text-white hover:bg-emerald-900 disabled:opacity-60"
            >
              {savingDish ? 'Saving...' : editingDish ? 'Save dish' : 'Save dish'}
            </button>
          </div>
        </form>
      </SheetModal>

      {/* Add / Rename Category Modal */}
      <SheetModal
        open={catModalOpen}
        onClose={() => setCatModalOpen(false)}
        title={editingCat ? `Rename "${editingCat.name}"` : 'New menu category'}
      >
        <form onSubmit={(e) => void handleSaveCategory(e)} className="space-y-4">
          {catFormError && <ErrorBanner message={catFormError} />}
          <div>
            <label htmlFor="cat-name-input" className="block text-sm font-medium text-stone-700 mb-1.5">
              Category name
            </label>
            <input
              id="cat-name-input"
              type="text"
              required
              value={catNameInput}
              onChange={(e) => setCatNameInput(e.target.value)}
              placeholder="e.g., Starters"
              className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
            />
          </div>
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2.5">
            <button
              type="button"
              onClick={() => setCatModalOpen(false)}
              className="min-h-[44px] px-4 py-2 text-sm font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingCat}
              className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-emerald-800 text-white hover:bg-emerald-900 disabled:opacity-60"
            >
              {savingCat ? 'Saving...' : editingCat ? 'Save name' : 'Add category'}
            </button>
          </div>
        </form>
      </SheetModal>

      {/* Confirm Dish Deactivate / Reactivate */}
      <SheetModal
        open={confirmDishToggle !== null}
        onClose={() => setConfirmDishToggle(null)}
        title={confirmDishToggle?.active ? 'Deactivate dish?' : 'Reactivate dish?'}
      >
        {confirmDishToggle && (
          <div className="space-y-4">
            <p className="text-sm text-stone-700">
              {confirmDishToggle.active
                ? `Hide "${confirmDishToggle.name}" from the active menu?`
                : `Restore "${confirmDishToggle.name}" to the active menu?`}
            </p>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmDishToggle(null)}
                className="min-h-[44px] px-4 py-2 text-sm font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={togglingState}
                onClick={() => void handleConfirmToggleDish()}
                className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-stone-900 text-white hover:bg-stone-800 disabled:opacity-60"
              >
                {togglingState
                  ? 'Updating...'
                  : confirmDishToggle.active
                    ? 'Deactivate'
                    : 'Reactivate'}
              </button>
            </div>
          </div>
        )}
      </SheetModal>

      {/* Confirm Category Deactivate */}
      <SheetModal
        open={confirmCatDeactivate !== null}
        onClose={() => setConfirmCatDeactivate(null)}
        title="Deactivate category?"
      >
        {confirmCatDeactivate && (
          <div className="space-y-4">
            <p className="text-sm text-stone-700">
              Deactivate "{confirmCatDeactivate.name}"? Dishes in this category will still remain on the menu under Uncategorized.
            </p>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmCatDeactivate(null)}
                className="min-h-[44px] px-4 py-2 text-sm font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={togglingState}
                onClick={() => void handleConfirmDeactivateCategory()}
                className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-stone-900 text-white hover:bg-stone-800 disabled:opacity-60"
              >
                {togglingState ? 'Updating...' : 'Deactivate'}
              </button>
            </div>
          </div>
        )}
      </SheetModal>

      {/* Confirm Submit Recipe for Approval from Dish Modal */}
      <SheetModal
        open={confirmSubmitDishModal}
        onClose={() => setConfirmSubmitDishModal(false)}
        title="Submit recipe for approval?"
      >
        <div className="space-y-4">
          <p className="text-sm text-stone-700">
            Once submitted, you can&apos;t edit this version until it is approved or rejected.
          </p>
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2.5">
            <button
              type="button"
              onClick={() => setConfirmSubmitDishModal(false)}
              className="min-h-[44px] px-4 py-2 text-sm font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={submittingDishRecipe}
              onClick={() => void handleConfirmSubmitDishRecipe()}
              className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-emerald-800 text-white hover:bg-emerald-900 disabled:opacity-60"
            >
              {submittingDishRecipe ? 'Submitting...' : 'Submit for approval'}
            </button>
          </div>
        </div>
      </SheetModal>
    </div>
  );
}
