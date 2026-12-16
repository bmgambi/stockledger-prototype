import Decimal from 'decimal.js';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { forwardRef, useImperativeHandle, useMemo, useState } from 'react';
import { useAuth } from '../lib/auth';
import { toFriendlyError } from '../lib/errors';
import {
  decimalToPayloadNumber,
  entryUnitToBaseDecimal,
  formatQuantityNumber,
  formatQuantityWithUnit,
  getEntryUnitsForBase,
  type EntryUnit,
} from '../lib/format';
import { getSupabaseClient } from '../lib/supabase';
import {
  ITEM_CATEGORIES,
  type BaseUnit,
  type ItemCategory,
  type ItemRow,
  type MenuItemViewRow,
  type RecipeKind,
  type RecipeLineInput,
  type RecipeLineRow,
  type RecipeLineType,
  type RecipeRow,
} from '../lib/types';
import { ErrorBanner } from './StateViews';

const QUICK_ENTRY_UNITS: readonly EntryUnit[] = ['g', 'kg', 'ml', 'L', 'pcs'];

function entryUnitToBaseUnit(unit: EntryUnit): BaseUnit {
  if (unit === 'kg' || unit === 'g') return 'g';
  if (unit === 'L' || unit === 'ml') return 'ml';
  return 'pcs';
}

interface QuickIngredientRow {
  localId: string;
  name: string;
  category: ItemCategory;
  unit: EntryUnit;
  qty: string;
  packOpen: boolean;
  packName: string;
  packQty: string;
}

function makeQuickRow(initialName = ''): QuickIngredientRow {
  return {
    localId: makeDraftLineId(),
    name: initialName,
    category: 'Other',
    unit: 'g',
    qty: '',
    packOpen: false,
    packName: '',
    packQty: '',
  };
}

export interface DraftIngredientLine {
  localId: string;
  line_type: RecipeLineType;
  item_id: string;
  preparation_recipe_id: string;
  component_menu_item_id: string;
  quantity: string;
  entryUnit: EntryUnit;
  notes: string;
}

export interface FlushQuickResult {
  ok: boolean;
  awaitingConfirmation?: boolean;
  error?: string;
  addedLines: DraftIngredientLine[];
  addedItems: ItemRow[];
}

export interface DishIngredientsEditorHandle {
  flushPendingQuickIngredients: () => Promise<FlushQuickResult>;
}

export function makeDraftLineId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function formatRawDecimal(val: number): string {
  return new Decimal(val)
    .toDecimalPlaces(3)
    .toFixed(3)
    .replace(/(\.\d*?[1-9])0+$|\.0+$/, '$1');
}

export function recipeLinesToDraftLines(
  rows: RecipeLineRow[],
  itemById: Map<string, ItemRow>,
  prepById?: Map<string, RecipeRow>,
): DraftIngredientLine[] {
  return rows.map((line) => {
    const lineType: RecipeLineType = line.line_type ?? 'ingredient';
    let entryUnit: EntryUnit = 'g';
    if (lineType === 'ingredient' && line.item_id) {
      entryUnit = itemById.get(line.item_id)?.base_unit ?? 'g';
    } else if (lineType === 'preparation' && line.preparation_recipe_id) {
      entryUnit = prepById?.get(line.preparation_recipe_id)?.yield_unit ?? 'g';
    } else if (lineType === 'component_dish') {
      entryUnit = 'pcs';
    }

    return {
      localId: line.id,
      line_type: lineType,
      item_id: line.item_id ?? '',
      preparation_recipe_id: line.preparation_recipe_id ?? '',
      component_menu_item_id: line.component_menu_item_id ?? '',
      quantity: formatRawDecimal(line.quantity_base),
      entryUnit,
      notes: line.notes ?? '',
    };
  });
}

export function validateAndBuildRecipeLines(
  lines: DraftIngredientLine[],
  itemById: Map<string, ItemRow>,
  prepById?: Map<string, RecipeRow>,
  componentDishById?: Map<string, MenuItemViewRow>,
  recipeKind: RecipeKind = 'dish',
): { error: string | null; payloadLines: RecipeLineInput[] } {
  const payloadLines: RecipeLineInput[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineType = line.line_type ?? 'ingredient';
    const notes = line.notes.trim() || null;

    if (lineType === 'ingredient') {
      const item = itemById.get(line.item_id);
      if (!line.item_id || !item) {
        return { error: `Select an ingredient for line ${i + 1}.`, payloadLines: [] };
      }
      const baseQty = entryUnitToBaseDecimal(line.quantity, line.entryUnit, item.base_unit);
      if (!baseQty || baseQty.lte(0)) {
        return {
          error: `Enter a quantity above 0 for "${item.name}".`,
          payloadLines: [],
        };
      }
      payloadLines.push({
        line_type: 'ingredient',
        item_id: line.item_id,
        quantity_base: decimalToPayloadNumber(baseQty, 3),
        notes,
      });
    } else if (lineType === 'preparation') {
      if (recipeKind === 'combo') {
        return {
          error: 'Platters cannot include preparation lines. Remove preparation lines before saving.',
          payloadLines: [],
        };
      }
      const prep = prepById?.get(line.preparation_recipe_id);
      if (!line.preparation_recipe_id || !prep) {
        return { error: `Select a preparation for line ${i + 1}.`, payloadLines: [] };
      }
      const yieldUnit: BaseUnit = prep.yield_unit ?? 'g';
      const baseQty = entryUnitToBaseDecimal(line.quantity, line.entryUnit, yieldUnit);
      if (!baseQty || baseQty.lte(0)) {
        return {
          error: `Enter a quantity above 0 for "${prep.name}".`,
          payloadLines: [],
        };
      }
      payloadLines.push({
        line_type: 'preparation',
        preparation_recipe_id: line.preparation_recipe_id,
        quantity_base: decimalToPayloadNumber(baseQty, 3),
        notes,
      });
    } else if (lineType === 'component_dish') {
      if (recipeKind !== 'combo') {
        return {
          error: 'Only platters can include component dishes.',
          payloadLines: [],
        };
      }
      const compDish = componentDishById?.get(line.component_menu_item_id);
      if (!line.component_menu_item_id || !compDish) {
        return { error: `Select a dish for line ${i + 1}.`, payloadLines: [] };
      }
      const qtyDec = entryUnitToBaseDecimal(line.quantity, 'pcs', 'pcs');
      if (!qtyDec || qtyDec.lte(0)) {
        return {
          error: `Enter portions above 0 for "${compDish.name}".`,
          payloadLines: [],
        };
      }
      payloadLines.push({
        line_type: 'component_dish',
        component_menu_item_id: line.component_menu_item_id,
        quantity_base: decimalToPayloadNumber(qtyDec, 3),
        notes,
      });
    }
  }
  return { error: null, payloadLines };
}

export interface PrepSubLinePreview {
  name: string;
  quantity: number;
  unit: string;
  notes?: string | null;
}

interface DishIngredientsEditorProps {
  lines: DraftIngredientLine[];
  onChangeLines: (
    next: DraftIngredientLine[] | ((prev: DraftIngredientLine[]) => DraftIngredientLine[]),
  ) => void;
  items: ItemRow[];
  onItemCreated: (newItem: ItemRow) => void;
  editable: boolean;
  compact?: boolean;
  recipeKind?: RecipeKind;
  preparations?: RecipeRow[];
  prepLinesByPrepId?: Map<string, PrepSubLinePreview[]>;
  componentDishes?: MenuItemViewRow[];
  currentRecipeId?: string | null;
}

export const DishIngredientsEditor = forwardRef<
  DishIngredientsEditorHandle,
  DishIngredientsEditorProps
>(function DishIngredientsEditor(
  {
    lines,
    onChangeLines,
    items,
    onItemCreated,
    editable,
    compact = false,
    recipeKind = 'dish',
    preparations = [],
    prepLinesByPrepId,
    componentDishes = [],
    currentRecipeId = null,
  },
  ref,
) {
  const { organizationId, can } = useAuth();
  const canCreateItems = can('items.edit');

  const [expandedPrepLineIds, setExpandedPrepLineIds] = useState<Set<string>>(() => new Set());
  const togglePrepLineExpanded = (localId: string) => {
    setExpandedPrepLineIds((prev) => {
      const next = new Set(prev);
      if (next.has(localId)) {
        next.delete(localId);
      } else {
        next.add(localId);
      }
      return next;
    });
  };

  const [pickerMode, setPickerMode] = useState<RecipeLineType>('ingredient');
  const [pickerTarget, setPickerTarget] = useState<'add' | string | null>(null);
  const [pickerSearch, setPickerSearch] = useState('');
  const [selectedPickerIds, setSelectedPickerIds] = useState<string[]>([]);

  // Inline multi-row quick-create ingredient state (no nested <form> so safe inside Dish modal form)
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickRows, setQuickRows] = useState<QuickIngredientRow[]>(() => [makeQuickRow()]);
  const [quickError, setQuickError] = useState<string | null>(null);
  const [savingQuick, setSavingQuick] = useState(false);
  const [pendingReuseItems, setPendingReuseItems] = useState<ItemRow[]>([]);
  const [confirmedReuseIds, setConfirmedReuseIds] = useState<Set<string>>(() => new Set());

  const itemById = useMemo(() => {
    const map = new Map<string, ItemRow>();
    for (const item of items) {
      map.set(item.id, item);
    }
    return map;
  }, [items]);

  const prepById = useMemo(() => {
    const map = new Map<string, RecipeRow>();
    for (const prep of preparations) {
      map.set(prep.id, prep);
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

  const activeItems = useMemo(
    () =>
      items
        .filter((i) => i.active)
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })),
    [items],
  );

  const availablePreps = useMemo(
    () =>
      preparations
        .filter((p) => p.kind === 'preparation' && p.active && p.id !== currentRecipeId)
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })),
    [preparations, currentRecipeId],
  );

  const availableComponentDishes = useMemo(
    () =>
      componentDishes
        .filter((d) => d.active)
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })),
    [componentDishes],
  );

  const filteredPickerItems = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    if (!q) return activeItems;
    return activeItems.filter(
      (i) =>
        i.name.toLowerCase().includes(q) ||
        i.category.toLowerCase().includes(q),
    );
  }, [activeItems, pickerSearch]);

  const filteredPickerPreps = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    if (!q) return availablePreps;
    return availablePreps.filter((p) => p.name.toLowerCase().includes(q));
  }, [availablePreps, pickerSearch]);

  const filteredPickerDishes = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    if (!q) return availableComponentDishes;
    return availableComponentDishes.filter(
      (d) =>
        d.name.toLowerCase().includes(q) ||
        (d.portion_label ?? '').toLowerCase().includes(q),
    );
  }, [availableComponentDishes, pickerSearch]);

  const usedItemIds = useMemo(
    () => new Set(lines.filter((l) => l.line_type === 'ingredient').map((l) => l.item_id)),
    [lines],
  );
  const usedPrepIds = useMemo(
    () =>
      new Set(
        lines.filter((l) => l.line_type === 'preparation').map((l) => l.preparation_recipe_id),
      ),
    [lines],
  );
  const usedDishIds = useMemo(
    () =>
      new Set(
        lines.filter((l) => l.line_type === 'component_dish').map((l) => l.component_menu_item_id),
      ),
    [lines],
  );

  const updateLine = (localId: string, patch: Partial<DraftIngredientLine>) => {
    onChangeLines((prev) =>
      prev.map((line) => (line.localId === localId ? { ...line, ...patch } : line)),
    );
  };

  const removeLine = (localId: string) => {
    onChangeLines((prev) => prev.filter((line) => line.localId !== localId));
  };

  const moveLine = (index: number, direction: 'up' | 'down') => {
    const targetIdx = direction === 'up' ? index - 1 : index + 1;
    if (targetIdx < 0 || targetIdx >= lines.length) return;
    onChangeLines((prev) => {
      const next = [...prev];
      const temp = next[index];
      next[index] = next[targetIdx];
      next[targetIdx] = temp;
      return next;
    });
  };

  const openMultiAddPicker = (mode: RecipeLineType) => {
    setQuickAddOpen(false);
    setPickerMode(mode);
    setPickerSearch('');
    setSelectedPickerIds([]);
    setPickerTarget('add');
  };

  const togglePickerSelection = (targetId: string) => {
    setSelectedPickerIds((prev) =>
      prev.includes(targetId) ? prev.filter((id) => id !== targetId) : [...prev, targetId],
    );
  };

  const confirmMultiAdd = () => {
    if (selectedPickerIds.length === 0) return;
    if (pickerMode === 'ingredient') {
      onChangeLines((prev) => [
        ...prev,
        ...selectedPickerIds.map((itemId) => {
          const item = itemById.get(itemId);
          return {
            localId: makeDraftLineId(),
            line_type: 'ingredient' as const,
            item_id: itemId,
            preparation_recipe_id: '',
            component_menu_item_id: '',
            quantity: '',
            entryUnit: item?.base_unit ?? 'g',
            notes: '',
          };
        }),
      ]);
    } else if (pickerMode === 'preparation') {
      onChangeLines((prev) => [
        ...prev,
        ...selectedPickerIds.map((prepId) => {
          const prep = prepById.get(prepId);
          return {
            localId: makeDraftLineId(),
            line_type: 'preparation' as const,
            item_id: '',
            preparation_recipe_id: prepId,
            component_menu_item_id: '',
            quantity: '',
            entryUnit: prep?.yield_unit ?? 'g',
            notes: '',
          };
        }),
      ]);
    } else {
      onChangeLines((prev) => [
        ...prev,
        ...selectedPickerIds.map((dishId) => ({
          localId: makeDraftLineId(),
          line_type: 'component_dish' as const,
          item_id: '',
          preparation_recipe_id: '',
          component_menu_item_id: dishId,
          quantity: '1',
          entryUnit: 'pcs' as const,
          notes: '',
        })),
      ]);
    }
    setSelectedPickerIds([]);
    setPickerTarget(null);
  };

  const updateQuickRow = (localId: string, patch: Partial<QuickIngredientRow>) => {
    setQuickRows((prev) =>
      prev.map((row) => (row.localId === localId ? { ...row, ...patch } : row)),
    );
  };

  const addQuickRow = () => {
    setQuickError(null);
    setQuickRows((prev) => [...prev, makeQuickRow()]);
  };

  const removeQuickRow = (localId: string) => {
    setQuickRows((prev) => (prev.length <= 1 ? prev : prev.filter((r) => r.localId !== localId)));
  };

  const executeQuickCreate = async (
    reuseOverrideIds?: Set<string>,
    requirePopulated = true,
  ): Promise<FlushQuickResult> => {
    const emptyResult: FlushQuickResult = { ok: true, addedLines: [], addedItems: [] };
    if (!editable || !canCreateItems || !quickAddOpen) {
      return emptyResult;
    }

    const populatedRows = quickRows.filter(
      (r) =>
        r.name.trim().length > 0 ||
        r.qty.trim().length > 0 ||
        r.packName.trim().length > 0 ||
        r.packQty.trim().length > 0,
    );

    if (populatedRows.length === 0) {
      if (requirePopulated) {
        const msg = 'Enter at least one ingredient name (e.g., Chicken, Tomatoes, Milk).';
        setQuickError(msg);
        return { ok: false, error: msg, addedLines: [], addedItems: [] };
      }
      return emptyResult;
    }

    setQuickError(null);
    setPendingReuseItems([]);

    for (let i = 0; i < populatedRows.length; i++) {
      const row = populatedRows[i];
      if (!row.name.trim()) {
        const msg = `Enter an ingredient name for row ${i + 1}.`;
        setQuickError(msg);
        return { ok: false, error: msg, addedLines: [], addedItems: [] };
      }
      const pName = row.packName.trim();
      const pQtyRaw = row.packQty.trim();
      if ((pName.length > 0 && pQtyRaw.length === 0) || (pName.length === 0 && pQtyRaw.length > 0)) {
        const msg = `Enter both pack name and pack quantity for "${row.name.trim()}", or leave both blank.`;
        setQuickError(msg);
        return { ok: false, error: msg, addedLines: [], addedItems: [] };
      }
      if (pName.length > 0 && pQtyRaw.length > 0) {
        const targetBase = entryUnitToBaseUnit(row.unit);
        const factor = entryUnitToBaseDecimal(pQtyRaw, row.unit, targetBase);
        if (!factor || factor.lte(0)) {
          const msg = `Enter a pack quantity above 0 for "${row.name.trim()}".`;
          setQuickError(msg);
          return { ok: false, error: msg, addedLines: [], addedItems: [] };
        }
      }
    }

    const effectiveReuseIds = reuseOverrideIds ?? confirmedReuseIds;
    const knownByName = new Map<string, ItemRow>();
    for (const item of items) {
      knownByName.set(item.name.trim().toLowerCase(), item);
    }

    const unconfirmedExisting: ItemRow[] = [];
    const toCreate: Array<{
      row: QuickIngredientRow;
      name: string;
      category: ItemCategory;
      base_unit: BaseUnit;
      packName: string | null;
      packFactorBase: number | null;
    }> = [];

    for (const row of populatedRows) {
      const trimmedName = row.name.trim();
      const key = trimmedName.toLowerCase();
      const existing = knownByName.get(key);
      const baseUnit = entryUnitToBaseUnit(row.unit);
      const pName = row.packName.trim() || null;
      const pQtyDec =
        pName && row.packQty.trim()
          ? entryUnitToBaseDecimal(row.packQty.trim(), row.unit, baseUnit)
          : null;
      const packFactorBase = pQtyDec ? decimalToPayloadNumber(pQtyDec, 3) : null;

      if (existing) {
        if (!existing.active) {
          const msg = `"${existing.name}" already exists as an inactive ingredient.`;
          setQuickError(msg);
          return { ok: false, error: msg, addedLines: [], addedItems: [] };
        }
        if (!effectiveReuseIds.has(existing.id) && !unconfirmedExisting.some((e) => e.id === existing.id)) {
          unconfirmedExisting.push(existing);
        }
      } else if (!toCreate.some((c) => c.name.toLowerCase() === key)) {
        toCreate.push({
          row,
          name: trimmedName,
          category: row.category,
          base_unit: baseUnit,
          packName: pName,
          packFactorBase,
        });
      }
    }

    if (unconfirmedExisting.length > 0) {
      setPendingReuseItems(unconfirmedExisting);
      return {
        ok: false,
        awaitingConfirmation: true,
        addedLines: [],
        addedItems: [],
      };
    }

    if (!organizationId) {
      const msg = 'No active business membership found.';
      setQuickError(msg);
      return { ok: false, error: msg, addedLines: [], addedItems: [] };
    }

    setSavingQuick(true);
    const createdItems: ItemRow[] = [];

    try {
      const supabase = getSupabaseClient();

      // Step 1a: Insert new items one by one so unique conflicts and item_units follow exact order
      for (const spec of toCreate) {
        const { data: insertedItem, error: itemErr } = await supabase
          .from('items')
          .insert({
            organization_id: organizationId,
            name: spec.name,
            category: spec.category,
            item_type: 'ingredient' as const,
            base_unit: spec.base_unit,
            yield_pct: 100,
            supplier: null,
            active: true,
          })
          .select(
            'id, organization_id, name, category, item_type, base_unit, yield_pct, supplier, active',
          )
          .single();

        if (itemErr || !insertedItem) {
          const errCode = (itemErr as { code?: string } | null)?.code;
          const errMsg = ((itemErr as { message?: string } | null)?.message ?? '').toLowerCase();
          if (errCode === '23505' || errMsg.includes('duplicate key') || errMsg.includes('already exists')) {
            const { data: existingRow, error: lookupErr } = await supabase
              .from('items')
              .select(
                'id, organization_id, name, category, item_type, base_unit, yield_pct, supplier, active',
              )
              .eq('organization_id', organizationId)
              .ilike('name', spec.name)
              .maybeSingle();

            if (!lookupErr && existingRow) {
              const existingTyped = existingRow as ItemRow;
              onItemCreated(existingTyped);
              if (!existingTyped.active) {
                const msg = `"${existingTyped.name}" already exists as an inactive ingredient.`;
                setQuickError(msg);
                return { ok: false, error: msg, addedLines: [], addedItems: createdItems };
              }
              setPendingReuseItems([existingTyped]);
              return {
                ok: false,
                awaitingConfirmation: true,
                addedLines: [],
                addedItems: createdItems,
              };
            }
          }

          const msg = toFriendlyError(itemErr, `Could not create ingredient "${spec.name}".`);
          setQuickError(msg);
          return { ok: false, error: msg, addedLines: [], addedItems: createdItems };
        }

        const created = insertedItem as ItemRow;
        createdItems.push(created);
        knownByName.set(created.name.trim().toLowerCase(), created);
        onItemCreated(created);

        // Step 1b: Insert item_units if a pack size was entered for this ingredient
        if (spec.packName && spec.packFactorBase !== null) {
          const { error: unitErr } = await supabase.from('item_units').insert({
            organization_id: organizationId,
            item_id: created.id,
            unit_name: spec.packName,
            factor_to_base: spec.packFactorBase,
            active: true,
          });

          if (unitErr) {
            const msg = `Created ingredient "${created.name}", but pack size "${spec.packName}" could not be saved: ${toFriendlyError(unitErr)}`;
            setQuickError(msg);
            return { ok: false, error: msg, addedLines: [], addedItems: createdItems };
          }
        }
      }

      const newDraftLines: DraftIngredientLine[] = [];
      for (const row of populatedRows) {
        const matched = knownByName.get(row.name.trim().toLowerCase());
        if (!matched) continue;
        const allowedUnits = getEntryUnitsForBase(matched.base_unit);
        const resolvedEntryUnit: EntryUnit = allowedUnits.includes(row.unit)
          ? row.unit
          : matched.base_unit;
        newDraftLines.push({
          localId: makeDraftLineId(),
          line_type: 'ingredient',
          item_id: matched.id,
          preparation_recipe_id: '',
          component_menu_item_id: '',
          quantity: row.qty.trim(),
          entryUnit: resolvedEntryUnit,
          notes: '',
        });
      }

      if (newDraftLines.length > 0) {
        onChangeLines((prev) => [...prev, ...newDraftLines]);
      }

      setQuickRows([makeQuickRow()]);
      setQuickAddOpen(false);
      setPendingReuseItems([]);
      setConfirmedReuseIds(new Set());

      return {
        ok: true,
        addedLines: newDraftLines,
        addedItems: createdItems,
      };
    } catch (err) {
      const msg = toFriendlyError(err, 'Could not create ingredients.');
      setQuickError(msg);
      return { ok: false, error: msg, addedLines: [], addedItems: createdItems };
    } finally {
      setSavingQuick(false);
    }
  };

  useImperativeHandle(
    ref,
    () => ({
      flushPendingQuickIngredients: () => executeQuickCreate(undefined, false),
    }),
  );

  const handleQuickCreateIngredients = async () => {
    if (savingQuick) return;
    await executeQuickCreate(undefined, true);
  };

  const handleConfirmReuseExisting = async () => {
    const nextIds = new Set(confirmedReuseIds);
    for (const item of pendingReuseItems) {
      nextIds.add(item.id);
    }
    setConfirmedReuseIds(nextIds);
    setPendingReuseItems([]);
    await executeQuickCreate(nextIds, true);
  };

  const allowPreparations = recipeKind === 'dish' || recipeKind === 'preparation';
  const allowComponentDishes = recipeKind === 'combo';

  const emptyHeadline =
    recipeKind === 'combo'
      ? 'No items added to this platter yet'
      : recipeKind === 'preparation'
        ? 'No ingredients or sub-preparations added yet'
        : 'No ingredients or preparations added to this dish yet';

  const emptyHint =
    recipeKind === 'combo'
      ? 'Add component dishes (portions of existing dishes) and any extra garnish/side ingredients.'
      : recipeKind === 'preparation'
        ? 'Measure the ingredients and any sub-preparations that make up one full batch yield.'
        : 'Add each ingredient or preparation and the exact quantity used for this dish.';

  return (
    <div className="space-y-3">
      {lines.length === 0 ? (
        <div className="rounded-xl border border-dashed border-stone-300 bg-stone-50/70 px-4 py-5 text-center space-y-2">
          <p className="text-sm font-medium text-stone-800">{emptyHeadline}</p>
          <p className="text-xs text-stone-500">{emptyHint}</p>
        </div>
      ) : (
        <div className="bg-white border border-stone-200 rounded-xl divide-y divide-stone-100">
          {lines.map((line, index) => {
            const lineType: RecipeLineType = line.line_type ?? 'ingredient';
            const selectedItem =
              lineType === 'ingredient' ? itemById.get(line.item_id) : undefined;
            const selectedPrep =
              lineType === 'preparation'
                ? prepById.get(line.preparation_recipe_id)
                : undefined;
            const selectedCompDish =
              lineType === 'component_dish'
                ? componentDishById.get(line.component_menu_item_id)
                : undefined;

            const baseUnit: BaseUnit =
              lineType === 'ingredient'
                ? selectedItem?.base_unit ?? 'g'
                : lineType === 'preparation'
                  ? selectedPrep?.yield_unit ?? 'g'
                  : 'pcs';

            const availableUnits: EntryUnit[] =
              lineType === 'component_dish'
                ? ['pcs']
                : lineType === 'preparation'
                  ? [baseUnit]
                  : getEntryUnitsForBase(baseUnit);

            const convertedBase =
              lineType === 'ingredient' &&
              (line.entryUnit === 'kg' || line.entryUnit === 'L')
                ? entryUnitToBaseDecimal(line.quantity, line.entryUnit, baseUnit)
                : null;

            const typeLabel =
              lineType === 'preparation'
                ? 'Preparation'
                : lineType === 'component_dish'
                  ? 'Dish'
                  : 'Ingredient';

            const selectedDisplay =
              lineType === 'ingredient'
                ? selectedItem
                  ? `${selectedItem.name} (${selectedItem.base_unit})`
                  : 'Choose ingredient...'
                : lineType === 'preparation'
                  ? selectedPrep
                    ? `${selectedPrep.name} (yield ${selectedPrep.yield_qty ?? ''} ${selectedPrep.yield_unit ?? ''})`
                    : 'Choose preparation...'
                  : selectedCompDish
                    ? `${selectedCompDish.name}${selectedCompDish.portion_label ? ` (${selectedCompDish.portion_label})` : ''}`
                    : 'Choose dish...';

            const hasSelection = Boolean(selectedItem || selectedPrep || selectedCompDish);

            return (
              <div
                key={line.localId}
                className={compact ? 'p-3 space-y-2.5' : 'p-4 space-y-3'}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono text-stone-500">
                      Line {index + 1}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[11px] font-medium border ${
                        lineType === 'preparation'
                          ? 'bg-amber-50 text-amber-900 border-amber-200'
                          : lineType === 'component_dish'
                            ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                            : 'bg-stone-100 text-stone-700 border-stone-200'
                      }`}
                    >
                      {typeLabel}
                    </span>
                  </div>

                  {editable && (
                    <div className="flex items-center gap-1">
                      {!compact && (
                        <>
                          <button
                            type="button"
                            onClick={() => moveLine(index, 'up')}
                            disabled={index === 0}
                            aria-label={`Move line ${index + 1} up`}
                            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-stone-500 hover:bg-stone-100 hover:text-stone-900 disabled:opacity-30"
                          >
                            <ArrowUp className="w-4 h-4" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveLine(index, 'down')}
                            disabled={index === lines.length - 1}
                            aria-label={`Move line ${index + 1} down`}
                            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-stone-500 hover:bg-stone-100 hover:text-stone-900 disabled:opacity-30"
                          >
                            <ArrowDown className="w-4 h-4" aria-hidden="true" />
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => removeLine(line.localId)}
                        aria-label={`Remove line ${index + 1}`}
                        className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-stone-400 hover:text-red-700 hover:bg-red-50 transition-colors"
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                  <div className="sm:col-span-5">
                    <span className="block text-xs font-medium text-stone-600 mb-1">
                      {typeLabel}
                    </span>
                    {editable ? (
                      <button
                        type="button"
                        onClick={() => {
                          setQuickAddOpen(false);
                          setPickerMode(lineType);
                          setPickerSearch('');
                          setSelectedPickerIds([]);
                          setPickerTarget(line.localId);
                        }}
                        className="w-full min-h-[44px] px-3 py-2 text-left text-sm bg-white border border-stone-300 rounded-lg hover:bg-stone-50 flex items-center justify-between gap-2"
                      >
                        <span
                          className={`truncate ${
                            hasSelection ? 'text-stone-900 font-medium' : 'text-stone-400'
                          }`}
                        >
                          {selectedDisplay}
                        </span>
                        <Search className="w-4 h-4 text-stone-400 shrink-0" aria-hidden="true" />
                      </button>
                    ) : (
                      <div className="min-h-[44px] flex items-center text-sm font-medium text-stone-900">
                        {selectedItem?.name ??
                          selectedPrep?.name ??
                          selectedCompDish?.name ??
                          `Unknown ${typeLabel.toLowerCase()}`}
                      </div>
                    )}
                  </div>

                  <div className="sm:col-span-4">
                    <label
                      htmlFor={`line-qty-${line.localId}`}
                      className="block text-xs font-medium text-stone-600 mb-1"
                    >
                      {lineType === 'component_dish' ? 'Portions' : 'Quantity used'}
                    </label>
                    {editable ? (
                      <div>
                        <div className="flex items-center gap-1.5">
                          <input
                            id={`line-qty-${line.localId}`}
                            type="text"
                            inputMode="decimal"
                            value={line.quantity}
                            onChange={(e) =>
                              updateLine(line.localId, { quantity: e.target.value })
                            }
                            placeholder={
                              lineType === 'component_dish'
                                ? '1'
                                : line.entryUnit === 'kg'
                                  ? '0.5'
                                  : '0'
                            }
                            className="w-full min-h-[44px] px-3 py-2 text-sm font-mono tabular-nums bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
                          />
                          {availableUnits.length > 1 ? (
                            <select
                              aria-label={`Unit for line ${index + 1}`}
                              value={line.entryUnit}
                              onChange={(e) =>
                                updateLine(line.localId, {
                                  entryUnit: e.target.value as EntryUnit,
                                })
                              }
                              className="min-h-[44px] px-2.5 py-2 text-sm font-mono font-medium bg-stone-50 border border-stone-300 rounded-lg text-stone-800 focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800 shrink-0"
                            >
                              {availableUnits.map((u) => (
                                <option key={u} value={u}>
                                  {u}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="min-h-[44px] px-3 py-2 text-sm font-mono font-medium bg-stone-50 border border-stone-200 rounded-lg text-stone-700 inline-flex items-center shrink-0">
                              {lineType === 'component_dish' ? 'portions' : baseUnit}
                            </span>
                          )}
                        </div>
                        {convertedBase && convertedBase.gt(0) && (
                          <p className="text-[11px] font-mono text-stone-500 mt-1">
                            = {formatQuantityNumber(convertedBase)} {baseUnit}
                          </p>
                        )}
                      </div>
                    ) : (
                      <div className="min-h-[44px] flex items-center text-sm font-mono tabular-nums text-stone-900">
                        {formatQuantityWithUnit(
                          line.quantity,
                          lineType === 'component_dish' ? 'portions' : baseUnit,
                        )}
                      </div>
                    )}
                  </div>

                  <div className="sm:col-span-3">
                    <label
                      htmlFor={`line-notes-${line.localId}`}
                      className="block text-xs font-medium text-stone-600 mb-1"
                    >
                      Note (optional)
                    </label>
                    {editable ? (
                      <input
                        id={`line-notes-${line.localId}`}
                        type="text"
                        value={line.notes}
                        onChange={(e) =>
                          updateLine(line.localId, { notes: e.target.value })
                        }
                        placeholder="e.g., diced"
                        className="w-full min-h-[44px] px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
                      />
                    ) : (
                      <div className="min-h-[44px] flex items-center text-sm text-stone-600">
                        {line.notes || '—'}
                      </div>
                    )}
                  </div>
                </div>

                {lineType === 'preparation' && selectedPrep && (() => {
                  const subLines = prepLinesByPrepId?.get(selectedPrep.id) ?? [];
                  const isExpanded = expandedPrepLineIds.has(line.localId);
                  return (
                    <div className="pt-1.5 border-t border-stone-100">
                      <button
                        type="button"
                        onClick={() => togglePrepLineExpanded(line.localId)}
                        aria-expanded={isExpanded}
                        className="text-xs font-medium text-stone-600 hover:text-stone-900 inline-flex items-center gap-1 py-1"
                      >
                        {isExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5 text-stone-500" aria-hidden="true" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-stone-500" aria-hidden="true" />
                        )}
                        <span>
                          Preparation ingredients ({subLines.length})
                          {selectedPrep.yield_qty && selectedPrep.yield_unit
                            ? ` · batch makes ${formatQuantityWithUnit(selectedPrep.yield_qty, selectedPrep.yield_unit)}`
                            : ''}
                        </span>
                      </button>

                      {isExpanded && (
                        <div className="mt-1.5 rounded-lg bg-stone-50 border border-stone-200/80 px-3 py-2 text-xs">
                          {subLines.length === 0 ? (
                            <p className="text-stone-500">
                              No saved recipe lines for this preparation yet.
                            </p>
                          ) : (
                            <ul className="divide-y divide-stone-200/60">
                              {subLines.map((sub, subIdx) => (
                                <li
                                  key={`${sub.name}-${subIdx}`}
                                  className="py-1 flex items-baseline justify-between gap-2"
                                >
                                  <span className="text-stone-800 font-medium truncate">
                                    {sub.name}
                                    {sub.notes ? (
                                      <span className="text-stone-500 font-normal">
                                        {' '}
                                        ({sub.notes})
                                      </span>
                                    ) : null}
                                  </span>
                                  <span className="font-mono tabular-nums text-stone-700 shrink-0">
                                    {formatQuantityWithUnit(sub.quantity, sub.unit)}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            );
          })}
        </div>
      )}

      {/* Action Buttons: Add Ingredient / Preparation / Component Dish / Quick-Create */}
      {editable && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openMultiAddPicker('ingredient')}
            className="min-h-[44px] px-3.5 py-2 rounded-lg border border-stone-300 bg-white text-stone-800 text-xs sm:text-sm font-medium hover:bg-stone-50 inline-flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Add ingredient</span>
          </button>

          {allowPreparations && (
            <button
              type="button"
              onClick={() => openMultiAddPicker('preparation')}
              className="min-h-[44px] px-3.5 py-2 rounded-lg border border-amber-300 bg-amber-50/70 text-amber-950 text-xs sm:text-sm font-medium hover:bg-amber-50 inline-flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Add preparation</span>
            </button>
          )}

          {allowComponentDishes && (
            <button
              type="button"
              onClick={() => openMultiAddPicker('component_dish')}
              className="min-h-[44px] px-3.5 py-2 rounded-lg border border-emerald-700/40 bg-emerald-50/70 text-emerald-950 text-xs sm:text-sm font-medium hover:bg-emerald-50 inline-flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Add dish to platter</span>
            </button>
          )}

          {canCreateItems && (
            <button
              type="button"
              onClick={() => {
                setPickerTarget(null);
                setQuickError(null);
                setQuickAddOpen((v) => !v);
              }}
              className="min-h-[44px] px-3.5 py-2 rounded-lg border border-emerald-700/40 bg-emerald-50/70 text-emerald-900 text-xs sm:text-sm font-medium hover:bg-emerald-50 inline-flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>New ingredient</span>
            </button>
          )}
        </div>
      )}

      {/* Inline Searchable Multi-Select Picker (Ingredient / Preparation / Component Dish) */}
      {editable && pickerTarget !== null && (
        <div className="border border-stone-300 bg-stone-50 rounded-xl p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-semibold text-stone-900">
                {pickerMode === 'preparation'
                  ? pickerTarget === 'add'
                    ? 'Select preparations'
                    : 'Change preparation'
                  : pickerMode === 'component_dish'
                    ? pickerTarget === 'add'
                      ? 'Select dishes for this platter'
                      : 'Change component dish'
                    : pickerTarget === 'add'
                      ? 'Select ingredients'
                      : 'Change ingredient'}
              </h4>
              <p className="text-xs text-stone-500">
                {pickerTarget === 'add'
                  ? 'Tick one or more items, then tap Add selected.'
                  : 'Tap an item to replace this line.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedPickerIds([]);
                setPickerTarget(null);
              }}
              aria-label="Close picker"
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-stone-500 hover:bg-stone-200/70"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <div className="relative">
            <Search
              className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={pickerSearch}
              onChange={(e) => setPickerSearch(e.target.value)}
              placeholder={
                pickerMode === 'preparation'
                  ? 'Search preparations...'
                  : pickerMode === 'component_dish'
                    ? 'Search dishes...'
                    : 'Search ingredients...'
              }
              className="w-full min-h-[44px] pl-10 pr-3.5 py-2 text-sm bg-white border border-stone-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
            />
          </div>

          {pickerMode === 'ingredient' && (
            <>
              {filteredPickerItems.length === 0 ? (
                <div className="py-5 text-center space-y-2 bg-white border border-stone-200 rounded-lg px-3">
                  <p className="text-sm text-stone-600">
                    {activeItems.length === 0
                      ? 'No ingredients saved yet.'
                      : `No ingredients match "${pickerSearch}".`}
                  </p>
                  {canCreateItems && (
                    <button
                      type="button"
                      onClick={() => {
                        setQuickRows([makeQuickRow(pickerSearch.trim())]);
                        setPickerTarget(null);
                        setQuickAddOpen(true);
                      }}
                      className="min-h-[40px] px-3 py-1.5 rounded-lg bg-emerald-800 text-white text-xs font-medium hover:bg-emerald-900 inline-flex items-center gap-1.5"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        Create {pickerSearch.trim() ? `"${pickerSearch.trim()}"` : 'new ingredients'}
                      </span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="bg-white border border-stone-200 rounded-lg divide-y divide-stone-100 max-h-56 overflow-y-auto">
                  {filteredPickerItems.map((item) => {
                    const isMulti = pickerTarget === 'add';
                    const isSelected = isMulti && selectedPickerIds.includes(item.id);
                    const alreadyInDish = usedItemIds.has(item.id);

                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          if (isMulti) {
                            togglePickerSelection(item.id);
                          } else if (pickerTarget) {
                            updateLine(pickerTarget, {
                              line_type: 'ingredient',
                              item_id: item.id,
                              preparation_recipe_id: '',
                              component_menu_item_id: '',
                              entryUnit: item.base_unit,
                            });
                            setPickerTarget(null);
                          }
                        }}
                        className={`w-full min-h-[44px] px-3 py-2 text-left flex items-center justify-between gap-3 transition-colors ${
                          isSelected ? 'bg-emerald-50/80 hover:bg-emerald-50' : 'hover:bg-stone-50'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {isMulti && (
                            <span
                              className={`w-5 h-5 rounded border inline-flex items-center justify-center shrink-0 transition-colors ${
                                isSelected
                                  ? 'bg-emerald-800 border-emerald-800 text-white'
                                  : 'bg-white border-stone-300'
                              }`}
                              aria-hidden="true"
                            >
                              {isSelected && <Check className="w-3.5 h-3.5" />}
                            </span>
                          )}
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-stone-900 truncate">
                              {item.name}
                            </div>
                            <div className="text-xs text-stone-500">
                              {item.category}
                              {alreadyInDish ? ' · Already added' : ''}
                            </div>
                          </div>
                        </div>
                        <span className="text-xs font-mono font-medium text-stone-600 shrink-0">
                          {item.base_unit}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {pickerMode === 'preparation' && (
            <>
              {filteredPickerPreps.length === 0 ? (
                <div className="py-5 text-center space-y-1.5 bg-white border border-stone-200 rounded-lg px-3">
                  <p className="text-sm text-stone-600">
                    {availablePreps.length === 0
                      ? 'No preparations created yet.'
                      : `No preparations match "${pickerSearch}".`}
                  </p>
                  {availablePreps.length === 0 && (
                    <p className="text-xs text-stone-500">
                      Create preparations under Menu → Preparations.
                    </p>
                  )}
                </div>
              ) : (
                <div className="bg-white border border-stone-200 rounded-lg divide-y divide-stone-100 max-h-56 overflow-y-auto">
                  {filteredPickerPreps.map((prep) => {
                    const isMulti = pickerTarget === 'add';
                    const isSelected = isMulti && selectedPickerIds.includes(prep.id);
                    const alreadyUsed = usedPrepIds.has(prep.id);

                    return (
                      <button
                        key={prep.id}
                        type="button"
                        onClick={() => {
                          if (isMulti) {
                            togglePickerSelection(prep.id);
                          } else if (pickerTarget) {
                            updateLine(pickerTarget, {
                              line_type: 'preparation',
                              item_id: '',
                              preparation_recipe_id: prep.id,
                              component_menu_item_id: '',
                              entryUnit: prep.yield_unit ?? 'g',
                            });
                            setPickerTarget(null);
                          }
                        }}
                        className={`w-full min-h-[44px] px-3 py-2 text-left flex items-center justify-between gap-3 transition-colors ${
                          isSelected ? 'bg-emerald-50/80 hover:bg-emerald-50' : 'hover:bg-stone-50'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {isMulti && (
                            <span
                              className={`w-5 h-5 rounded border inline-flex items-center justify-center shrink-0 transition-colors ${
                                isSelected
                                  ? 'bg-emerald-800 border-emerald-800 text-white'
                                  : 'bg-white border-stone-300'
                              }`}
                              aria-hidden="true"
                            >
                              {isSelected && <Check className="w-3.5 h-3.5" />}
                            </span>
                          )}
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-stone-900 truncate">
                              {prep.name}
                            </div>
                            <div className="text-xs text-stone-500">
                              Batch yield: {formatQuantityWithUnit(prep.yield_qty, prep.yield_unit ?? 'g')}
                              {alreadyUsed ? ' · Already added' : ''}
                            </div>
                          </div>
                        </div>
                        <span className="text-xs font-mono font-medium text-stone-600 shrink-0">
                          {prep.yield_unit ?? 'g'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {pickerMode === 'component_dish' && (
            <>
              {filteredPickerDishes.length === 0 ? (
                <div className="py-5 text-center space-y-1.5 bg-white border border-stone-200 rounded-lg px-3">
                  <p className="text-sm text-stone-600">
                    {availableComponentDishes.length === 0
                      ? 'No normal dishes with dish recipes available yet.'
                      : `No dishes match "${pickerSearch}".`}
                  </p>
                  <p className="text-xs text-stone-500">
                    Platters can only include active normal dishes that have a dish recipe (not other platters).
                  </p>
                </div>
              ) : (
                <div className="bg-white border border-stone-200 rounded-lg divide-y divide-stone-100 max-h-56 overflow-y-auto">
                  {filteredPickerDishes.map((comp) => {
                    const isMulti = pickerTarget === 'add';
                    const isSelected = isMulti && selectedPickerIds.includes(comp.id);
                    const alreadyUsed = usedDishIds.has(comp.id);

                    return (
                      <button
                        key={comp.id}
                        type="button"
                        onClick={() => {
                          if (isMulti) {
                            togglePickerSelection(comp.id);
                          } else if (pickerTarget) {
                            updateLine(pickerTarget, {
                              line_type: 'component_dish',
                              item_id: '',
                              preparation_recipe_id: '',
                              component_menu_item_id: comp.id,
                              entryUnit: 'pcs',
                            });
                            setPickerTarget(null);
                          }
                        }}
                        className={`w-full min-h-[44px] px-3 py-2 text-left flex items-center justify-between gap-3 transition-colors ${
                          isSelected ? 'bg-emerald-50/80 hover:bg-emerald-50' : 'hover:bg-stone-50'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {isMulti && (
                            <span
                              className={`w-5 h-5 rounded border inline-flex items-center justify-center shrink-0 transition-colors ${
                                isSelected
                                  ? 'bg-emerald-800 border-emerald-800 text-white'
                                  : 'bg-white border-stone-300'
                              }`}
                              aria-hidden="true"
                            >
                              {isSelected && <Check className="w-3.5 h-3.5" />}
                            </span>
                          )}
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-stone-900 truncate">
                              {comp.name}
                            </div>
                            <div className="text-xs text-stone-500">
                              {comp.portion_label || 'Standard portion'}
                              {alreadyUsed ? ' · Already added' : ''}
                            </div>
                          </div>
                        </div>
                        <span className="text-xs font-mono font-medium text-stone-600 shrink-0">
                          portions
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {pickerTarget === 'add' && (
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setSelectedPickerIds([]);
                  setPickerTarget(null);
                }}
                className="min-h-[40px] px-3.5 py-1.5 text-xs font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={selectedPickerIds.length === 0}
                onClick={confirmMultiAdd}
                className="min-h-[40px] px-4 py-1.5 text-xs font-semibold rounded-lg bg-emerald-800 text-white hover:bg-emerald-900 disabled:opacity-50"
              >
                {selectedPickerIds.length === 0
                  ? 'Select items'
                  : `Add ${selectedPickerIds.length} ${selectedPickerIds.length === 1 ? 'line' : 'lines'}`}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Inline Multi-Row Quick-Create Ingredient Panel */}
      {editable && quickAddOpen && canCreateItems && (
        <div className="border border-emerald-800/30 bg-emerald-50/40 rounded-xl p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-semibold text-stone-900">
                Create &amp; add ingredients
              </h4>
              <p className="text-xs text-stone-500">
                Add one or more separate ingredients with category, unit, and quantity for this dish.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setQuickAddOpen(false)}
              aria-label="Close new ingredients form"
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-stone-500 hover:bg-stone-200/70"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          {quickError && <ErrorBanner message={quickError} />}

          {pendingReuseItems.length > 0 && (
            <div
              role="alert"
              className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2 text-xs text-amber-950"
            >
              <p className="font-medium leading-relaxed">
                {pendingReuseItems.length === 1
                  ? `"${pendingReuseItems[0].name}" (${pendingReuseItems[0].base_unit}) already exists in your ingredients list. Reuse the existing ingredient for this dish?`
                  : `These ingredients already exist: ${pendingReuseItems
                      .map((i) => `"${i.name}" (${i.base_unit})`)
                      .join(', ')}. Reuse the existing ingredients for this dish?`}
              </p>
              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPendingReuseItems([])}
                  className="min-h-[36px] px-3 py-1 rounded-lg border border-amber-300 bg-white text-amber-900 font-medium hover:bg-amber-100/60"
                >
                  Change name
                </button>
                <button
                  type="button"
                  disabled={savingQuick}
                  onClick={() => void handleConfirmReuseExisting()}
                  className="min-h-[36px] px-3.5 py-1 rounded-lg bg-amber-900 text-white font-semibold hover:bg-amber-950 disabled:opacity-50"
                >
                  Reuse existing
                </button>
              </div>
            </div>
          )}

          <div className="space-y-2.5">
            {quickRows.map((row, rowIdx) => (
              <div
                key={row.localId}
                className="bg-white border border-stone-200 rounded-lg p-3 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-mono font-medium text-stone-500">
                    New ingredient {rowIdx + 1}
                  </span>
                  {quickRows.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeQuickRow(row.localId)}
                      aria-label={`Remove new ingredient row ${rowIdx + 1}`}
                      className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-stone-400 hover:text-red-700 hover:bg-red-50 transition-colors"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                  <div className="sm:col-span-5">
                    <label
                      htmlFor={`quick-ing-name-${row.localId}`}
                      className="block text-xs font-medium text-stone-700 mb-1"
                    >
                      Ingredient name
                    </label>
                    <input
                      id={`quick-ing-name-${row.localId}`}
                      type="text"
                      value={row.name}
                      onChange={(e) =>
                        updateQuickRow(row.localId, { name: e.target.value })
                      }
                      placeholder="e.g., Chicken, Tomatoes, Oil"
                      className="w-full min-h-[44px] px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
                    />
                  </div>

                  <div className="sm:col-span-3">
                    <label
                      htmlFor={`quick-ing-cat-${row.localId}`}
                      className="block text-xs font-medium text-stone-700 mb-1"
                    >
                      Category
                    </label>
                    <select
                      id={`quick-ing-cat-${row.localId}`}
                      value={row.category}
                      onChange={(e) =>
                        updateQuickRow(row.localId, {
                          category: e.target.value as ItemCategory,
                        })
                      }
                      className="w-full min-h-[44px] px-2.5 py-2 text-sm bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
                    >
                      {ITEM_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="sm:col-span-2">
                    <label
                      htmlFor={`quick-ing-unit-${row.localId}`}
                      className="block text-xs font-medium text-stone-700 mb-1"
                    >
                      Unit
                    </label>
                    <select
                      id={`quick-ing-unit-${row.localId}`}
                      value={row.unit}
                      onChange={(e) =>
                        updateQuickRow(row.localId, {
                          unit: e.target.value as EntryUnit,
                        })
                      }
                      className="w-full min-h-[44px] px-2.5 py-2 text-sm font-mono bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
                    >
                      {QUICK_ENTRY_UNITS.map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="sm:col-span-2">
                    <label
                      htmlFor={`quick-ing-qty-${row.localId}`}
                      className="block text-xs font-medium text-stone-700 mb-1"
                    >
                      Qty ({row.unit})
                    </label>
                    <input
                      id={`quick-ing-qty-${row.localId}`}
                      type="text"
                      inputMode="decimal"
                      value={row.qty}
                      onChange={(e) =>
                        updateQuickRow(row.localId, { qty: e.target.value })
                      }
                      placeholder={row.unit === 'kg' ? '0.5' : '0'}
                      className="w-full min-h-[44px] px-3 py-2 text-sm font-mono bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
                    />
                  </div>
                </div>

                {!row.packOpen ? (
                  <div>
                    <button
                      type="button"
                      onClick={() => updateQuickRow(row.localId, { packOpen: true })}
                      className="text-xs font-medium text-emerald-800 hover:underline"
                    >
                      + Optional pack size
                    </button>
                  </div>
                ) : (
                  <div className="pt-1 border-t border-stone-100 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                    <div className="sm:col-span-6">
                      <label
                        htmlFor={`quick-pack-name-${row.localId}`}
                        className="block text-xs font-medium text-stone-600 mb-1"
                      >
                        Pack name (optional)
                      </label>
                      <input
                        id={`quick-pack-name-${row.localId}`}
                        type="text"
                        value={row.packName}
                        onChange={(e) =>
                          updateQuickRow(row.localId, { packName: e.target.value })
                        }
                        placeholder='e.g., "5 kg bag", "1 L bottle"'
                        className="w-full min-h-[40px] px-3 py-1.5 text-sm bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <label
                        htmlFor={`quick-pack-qty-${row.localId}`}
                        className="block text-xs font-medium text-stone-600 mb-1"
                      >
                        Pack size ({row.unit})
                      </label>
                      <input
                        id={`quick-pack-qty-${row.localId}`}
                        type="text"
                        inputMode="decimal"
                        value={row.packQty}
                        onChange={(e) =>
                          updateQuickRow(row.localId, { packQty: e.target.value })
                        }
                        placeholder={row.unit === 'kg' ? '5' : '1000'}
                        className="w-full min-h-[40px] px-3 py-1.5 text-sm font-mono bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
                      />
                    </div>
                    <div className="sm:col-span-2 flex justify-end">
                      <button
                        type="button"
                        onClick={() =>
                          updateQuickRow(row.localId, {
                            packOpen: false,
                            packName: '',
                            packQty: '',
                          })
                        }
                        className="min-h-[40px] px-2.5 text-xs text-stone-500 hover:text-stone-800"
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={addQuickRow}
              className="min-h-[40px] px-3.5 py-1.5 text-xs font-medium rounded-lg border border-stone-300 bg-white text-stone-800 hover:bg-stone-50 inline-flex items-center justify-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Add another ingredient</span>
            </button>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setPendingReuseItems([]);
                  setQuickAddOpen(false);
                }}
                className="min-h-[40px] px-3.5 py-1.5 text-xs font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingQuick}
                onClick={() => void handleQuickCreateIngredients()}
                className="min-h-[40px] px-4 py-1.5 text-xs font-semibold rounded-lg bg-emerald-800 text-white hover:bg-emerald-900 disabled:opacity-50"
              >
                {savingQuick
                  ? 'Adding...'
                  : quickRows.length > 1
                    ? `Add ${quickRows.length} ingredients to dish`
                    : 'Create & add to dish'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
