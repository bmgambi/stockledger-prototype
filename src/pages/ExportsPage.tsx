import { Download, Eye, FileSpreadsheet, Printer } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ErrorBanner, LoadingRows, SuccessBanner } from '../components/StateViews';
import { useAuth } from '../lib/auth';
import { toFriendlyError } from '../lib/errors';
import { formatPercent, formatQuantityNumber } from '../lib/format';
import { getSupabaseClient } from '../lib/supabase';
import type {
  ExportFormat,
  ExportType,
  ItemRow,
  ItemUnitRow,
  MenuCategoryRow,
  MenuItemViewRow,
  RecipeLineRow,
  RecipeRow,
  RecipeVersionRow,
} from '../lib/types';
import { BlankCountSheetPrint } from '../print/BlankCountSheetPrint';
import { KitchenMenuIndexPrint } from '../print/KitchenMenuIndexPrint';

type ActivePrintView = 'none' | 'kitchen_menu_index_pdf' | 'blank_count_sheet_pdf';

function escapeCsvCell(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function ExportsPage() {
  const { organizationId, orgSettings } = useAuth();

  const [items, setItems] = useState<ItemRow[]>([]);
  const [itemUnits, setItemUnits] = useState<ItemUnitRow[]>([]);
  const [categories, setCategories] = useState<MenuCategoryRow[]>([]);
  const [dishes, setDishes] = useState<MenuItemViewRow[]>([]);
  const [recipes, setRecipes] = useState<RecipeRow[]>([]);
  const [approvedVersionByRecipeId, setApprovedVersionByRecipeId] = useState<
    Map<string, RecipeVersionRow>
  >(() => new Map());
  const [draftOrPendingVersionByRecipeId, setDraftOrPendingVersionByRecipeId] = useState<
    Map<string, RecipeVersionRow>
  >(() => new Map());
  const [linesByVersionId, setLinesByVersionId] = useState<Map<string, RecipeLineRow[]>>(
    () => new Map(),
  );

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportSuccess, setExportSuccess] = useState<string | null>(null);
  const [busyExport, setBusyExport] = useState<ExportType | null>(null);

  // Kitchen Menu Index options
  const [showSellingPrices, setShowSellingPrices] = useState(false);
  const [includeDishesWithoutRecipes, setIncludeDishesWithoutRecipes] = useState(true);
  const [includeUnapprovedDrafts, setIncludeUnapprovedDrafts] = useState(false);

  // Recipe Breakdown (CSV) options
  const [recipeCsvFormat, setRecipeCsvFormat] = useState<'readable' | 'flat'>('readable');
  const [blankRowBetweenDishes, setBlankRowBetweenDishes] = useState(true);

  // Active logged print document preview
  const [activePrintView, setActivePrintView] = useState<ActivePrintView>('none');
  const [generatedAtIso, setGeneratedAtIso] = useState<string>(() => new Date().toISOString());

  const businessName = orgSettings?.business_name ?? '';
  const currencyCode = orgSettings?.currency_code ?? '';

  useEffect(() => {
    document.documentElement.style.setProperty(
      '--print-business-name',
      `"${businessName.replace(/"/g, '\\"')}"`,
    );
  }, [businessName]);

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
      const [itemsRes, unitsRes, catRes, dishRes, recRes] = await Promise.all([
        supabase
          .from('items')
          .select('id, organization_id, name, category, item_type, base_unit, yield_pct, supplier, active')
          .eq('organization_id', organizationId)
          .order('name', { ascending: true }),
        supabase
          .from('item_units')
          .select('id, organization_id, item_id, unit_name, factor_to_base, active')
          .eq('organization_id', organizationId),
        supabase
          .from('menu_categories')
          .select('id, organization_id, name, sort_order, active')
          .eq('organization_id', organizationId),
        supabase
          .from('v_menu_items')
          .select(
            'id, organization_id, category_id, name, portion_label, pos_code, is_ad_hoc, allergens, notes, active, current_price',
          )
          .eq('organization_id', organizationId),
        supabase
          .from('recipes')
          .select('id, organization_id, kind, menu_item_id, name, yield_qty, yield_unit, active')
          .eq('organization_id', organizationId)
          .in('kind', ['dish', 'combo', 'preparation']),
      ]);

      if (itemsRes.error || unitsRes.error || catRes.error || dishRes.error || recRes.error) {
        setLoadError(
          toFriendlyError(
            itemsRes.error || unitsRes.error || catRes.error || dishRes.error || recRes.error,
            'Could not load kitchen records for export.',
          ),
        );
        return;
      }

      const loadedItems = (itemsRes.data ?? []) as ItemRow[];
      const loadedUnits = (unitsRes.data ?? []) as ItemUnitRow[];
      const loadedCats = (catRes.data ?? []) as MenuCategoryRow[];
      const loadedDishes = (dishRes.data ?? []) as MenuItemViewRow[];
      const loadedRecipes = (recRes.data ?? []) as RecipeRow[];

      setItems(loadedItems);
      setItemUnits(loadedUnits);
      setCategories(loadedCats);
      setDishes(loadedDishes);
      setRecipes(loadedRecipes);

      const approvedMap = new Map<string, RecipeVersionRow>();
      const draftOrPendingMap = new Map<string, RecipeVersionRow>();
      const versionLinesMap = new Map<string, RecipeLineRow[]>();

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
          setLoadError(toFriendlyError(verRes.error, 'Could not load recipe versions for export.'));
          return;
        }

        if (verRes.data) {
          for (const ver of verRes.data as RecipeVersionRow[]) {
            if (ver.status === 'approved') {
              const existing = approvedMap.get(ver.recipe_id);
              if (!existing || ver.version_no > existing.version_no) {
                approvedMap.set(ver.recipe_id, ver);
              }
            } else if (ver.status === 'draft' || ver.status === 'pending_approval') {
              const existing = draftOrPendingMap.get(ver.recipe_id);
              if (!existing || ver.version_no > existing.version_no) {
                draftOrPendingMap.set(ver.recipe_id, ver);
              }
            }
          }

          const versionIdSet = new Set<string>();
          for (const ver of approvedMap.values()) {
            versionIdSet.add(ver.id);
          }
          for (const ver of draftOrPendingMap.values()) {
            versionIdSet.add(ver.id);
          }

          const versionIds = Array.from(versionIdSet);
          if (versionIds.length > 0) {
            const linesRes = await supabase
              .from('recipe_lines')
              .select(
                'id, recipe_version_id, line_no, line_type, item_id, preparation_recipe_id, component_menu_item_id, quantity_base, notes',
              )
              .in('recipe_version_id', versionIds)
              .order('line_no', { ascending: true });

            if (linesRes.error) {
              setLoadError(toFriendlyError(linesRes.error, 'Could not load recipe lines for export.'));
              return;
            }

            if (linesRes.data) {
              for (const line of linesRes.data as RecipeLineRow[]) {
                const list = versionLinesMap.get(line.recipe_version_id) ?? [];
                list.push(line);
                versionLinesMap.set(line.recipe_version_id, list);
              }
            }
          }
        }
      }

      setApprovedVersionByRecipeId(approvedMap);
      setDraftOrPendingVersionByRecipeId(draftOrPendingMap);
      setLinesByVersionId(versionLinesMap);
    } catch (err) {
      setLoadError(toFriendlyError(err, 'Could not load kitchen records for export.'));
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

  const unitsByItemId = useMemo(() => {
    const map = new Map<string, ItemUnitRow[]>();
    for (const unit of itemUnits) {
      const list = map.get(unit.item_id) ?? [];
      list.push(unit);
      map.set(unit.item_id, list);
    }
    return map;
  }, [itemUnits]);

  const categoryById = useMemo(() => {
    const map = new Map<string, MenuCategoryRow>();
    for (const cat of categories) {
      map.set(cat.id, cat);
    }
    return map;
  }, [categories]);

  const dishById = useMemo(() => {
    const map = new Map<string, MenuItemViewRow>();
    for (const d of dishes) {
      map.set(d.id, d);
    }
    return map;
  }, [dishes]);

  const prepById = useMemo(() => {
    const map = new Map<string, RecipeRow>();
    for (const rec of recipes) {
      if (rec.kind === 'preparation') {
        map.set(rec.id, rec);
      }
    }
    return map;
  }, [recipes]);

  const recipeByMenuId = useMemo(() => {
    const map = new Map<string, RecipeRow>();
    for (const rec of recipes) {
      if (rec.menu_item_id && (rec.kind === 'dish' || rec.kind === 'combo')) {
        map.set(rec.menu_item_id, rec);
      }
    }
    return map;
  }, [recipes]);

  const logKitchenExport = async (
    exportType: ExportType,
    scope: string,
    format: ExportFormat,
  ): Promise<boolean> => {
    if (!organizationId) {
      setExportError('No active business membership found.');
      return false;
    }
    const supabase = getSupabaseClient();
    const { error } = await supabase.rpc('log_export', {
      p_org: organizationId,
      p_export_type: exportType,
      p_scope: scope,
      p_format: format,
      p_include_costs: false,
    });

    if (error) {
      setExportError(toFriendlyError(error));
      return false;
    }
    return true;
  };

  const handleMenuIndex = async (mode: 'preview' | 'print') => {
    setExportError(null);
    setExportSuccess(null);
    setBusyExport('kitchen_menu_index_pdf');
    try {
      const ok = await logKitchenExport('kitchen_menu_index_pdf', 'active_menu', 'pdf');
      if (!ok) return;

      setGeneratedAtIso(new Date().toISOString());
      setActivePrintView('kitchen_menu_index_pdf');

      if (mode === 'print') {
        setExportSuccess('Kitchen Menu Index ready for printing.');
        window.setTimeout(() => {
          window.print();
        }, 120);
      } else {
        setExportSuccess('Kitchen Menu Index preview loaded.');
      }
    } finally {
      setBusyExport(null);
    }
  };

  const handleBlankCountSheet = async (mode: 'preview' | 'print') => {
    setExportError(null);
    setExportSuccess(null);
    setBusyExport('blank_count_sheet_pdf');
    try {
      const ok = await logKitchenExport('blank_count_sheet_pdf', 'active_items', 'pdf');
      if (!ok) return;

      setGeneratedAtIso(new Date().toISOString());
      setActivePrintView('blank_count_sheet_pdf');

      if (mode === 'print') {
        setExportSuccess('Blank Shift Count Sheet ready for printing.');
        window.setTimeout(() => {
          window.print();
        }, 120);
      } else {
        setExportSuccess('Blank Shift Count Sheet preview loaded.');
      }
    } finally {
      setBusyExport(null);
    }
  };

  const handleDownloadIngredientsCsv = async () => {
    setExportError(null);
    setExportSuccess(null);
    setBusyExport('ingredients_master_csv');
    try {
      const ok = await logKitchenExport('ingredients_master_csv', 'active_items', 'csv');
      if (!ok) return;

      const activeItems = items
        .filter((i) => i.active)
        .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));

      const headers = ['Category', 'Name', 'Base unit', 'Yield %', 'Supplier', 'Pack sizes'];

      const rows = activeItems.map((item) => {
        const packs = (unitsByItemId.get(item.id) ?? [])
          .filter((u) => u.active)
          .map(
            (p) =>
              `${p.unit_name} = ${formatQuantityNumber(p.factor_to_base)} ${item.base_unit}`,
          )
          .join('; ');

        return [
          item.category,
          item.name,
          item.base_unit,
          formatPercent(item.yield_pct),
          item.supplier ?? '',
          packs,
        ]
          .map((cell) => escapeCsvCell(cell))
          .join(',');
      });

      const csvContent = `\uFEFF${[headers.map(escapeCsvCell).join(','), ...rows].join('\r\n')}`;
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const dateStamp = new Date().toISOString().slice(0, 10);
      link.href = url;
      link.download = `ingredients-master-${dateStamp}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      setExportSuccess('Ingredients Master List CSV downloaded.');
    } catch (err) {
      setExportError(toFriendlyError(err));
    } finally {
      setBusyExport(null);
    }
  };

  const handleDownloadRecipeBreakdownCsv = async () => {
    setExportError(null);
    setExportSuccess(null);
    setBusyExport('recipe_breakdown_csv');
    try {
      const ok = await logKitchenExport('recipe_breakdown_csv', recipeCsvFormat, 'csv');
      if (!ok) return;

      const sortedDishes = dishes
        .filter((d) => {
          if (!d.active) return false;
          const rec = recipeByMenuId.get(d.id);
          if (!rec) return false;
          return approvedVersionByRecipeId.has(rec.id);
        })
        .sort((a, b) => {
          const catA = a.category_id ? categoryById.get(a.category_id) : undefined;
          const catB = b.category_id ? categoryById.get(b.category_id) : undefined;
          const orderA = catA ? catA.sort_order : Number.MAX_SAFE_INTEGER;
          const orderB = catB ? catB.sort_order : Number.MAX_SAFE_INTEGER;
          if (orderA !== orderB) return orderA - orderB;
          const catNameA = catA?.name ?? 'Uncategorized';
          const catNameB = catB?.name ?? 'Uncategorized';
          const catCmp = catNameA.localeCompare(catNameB);
          if (catCmp !== 0) return catCmp;
          return a.name.localeCompare(b.name);
        });

      const sortedPreparations = recipes
        .filter((r) => r.kind === 'preparation' && r.active && approvedVersionByRecipeId.has(r.id))
        .sort((a, b) => a.name.localeCompare(b.name));

      const resolveLineFields = (line: RecipeLineRow) => {
        let itemName = 'Unknown ingredient';
        let unitName = '';

        if (line.line_type === 'preparation') {
          const prep = line.preparation_recipe_id
            ? prepById.get(line.preparation_recipe_id)
            : undefined;
          itemName = prep?.name ?? 'Unknown preparation';
          unitName = prep?.yield_unit ?? '';
        } else if (line.line_type === 'component_dish') {
          const compDish = line.component_menu_item_id
            ? dishById.get(line.component_menu_item_id)
            : undefined;
          itemName = compDish?.name ?? 'Unknown dish';
          unitName = 'portion';
        } else {
          const ing = line.item_id ? itemById.get(line.item_id) : undefined;
          itemName = ing?.name ?? 'Unknown ingredient';
          unitName = ing?.base_unit ?? '';
        }

        const rawQty =
          line.quantity_base === null || line.quantity_base === undefined
            ? ''
            : String(line.quantity_base);

        return {
          lineType: line.line_type,
          itemName,
          rawQty,
          unitName,
          notes: line.notes ?? '',
        };
      };

      let headers: string[] = [];
      const rows: string[] = [];

      if (recipeCsvFormat === 'flat') {
        headers = [
          'Category',
          'Kind',
          'Dish',
          'POS code',
          'Portion',
          'Version',
          'Line type',
          'Ingredient',
          'Quantity',
          'Unit',
          'Note',
        ];

        const formatFlatLines = (
          categoryName: string,
          kind: string,
          recipeName: string,
          posCode: string,
          portionLabel: string,
          versionNo: number,
          lines: RecipeLineRow[],
        ) => {
          const result: string[] = [];
          for (const line of lines) {
            const resolved = resolveLineFields(line);
            result.push(
              [
                categoryName,
                kind,
                recipeName,
                posCode,
                portionLabel,
                String(versionNo),
                resolved.lineType,
                resolved.itemName,
                resolved.rawQty,
                resolved.unitName,
                resolved.notes,
              ]
                .map((cell) => escapeCsvCell(String(cell)))
                .join(','),
            );
          }
          return result;
        };

        for (const dish of sortedDishes) {
          const rec = recipeByMenuId.get(dish.id);
          if (!rec) continue;
          const approvedVer = approvedVersionByRecipeId.get(rec.id);
          if (!approvedVer) continue;

          const lines = linesByVersionId.get(approvedVer.id) ?? [];
          const categoryName = dish.category_id
            ? categoryById.get(dish.category_id)?.name ?? 'Uncategorized'
            : 'Uncategorized';

          rows.push(
            ...formatFlatLines(
              categoryName,
              rec.kind,
              dish.name,
              dish.pos_code ?? '',
              dish.portion_label ?? '',
              approvedVer.version_no,
              lines,
            ),
          );
        }

        for (const prep of sortedPreparations) {
          const approvedVer = approvedVersionByRecipeId.get(prep.id);
          if (!approvedVer) continue;
          const lines = linesByVersionId.get(approvedVer.id) ?? [];
          const portion =
            prep.yield_qty !== null && prep.yield_qty !== undefined && prep.yield_unit
              ? `${prep.yield_qty} ${prep.yield_unit}`
              : '';

          rows.push(
            ...formatFlatLines(
              'Preparation',
              'preparation',
              prep.name,
              '',
              portion,
              approvedVer.version_no,
              lines,
            ),
          );
        }
      } else {
        const exportedRecipes: Array<{
          categoryName: string;
          kind: string;
          name: string;
          posCode: string;
          portion: string;
          lines: RecipeLineRow[];
        }> = [];

        for (const dish of sortedDishes) {
          const rec = recipeByMenuId.get(dish.id);
          if (!rec) continue;
          const approvedVer = approvedVersionByRecipeId.get(rec.id);
          if (!approvedVer) continue;
          const lines = linesByVersionId.get(approvedVer.id) ?? [];
          if (lines.length === 0) continue;

          const categoryName = dish.category_id
            ? categoryById.get(dish.category_id)?.name ?? 'Uncategorized'
            : 'Uncategorized';

          exportedRecipes.push({
            categoryName,
            kind: rec.kind,
            name: dish.name,
            posCode: dish.pos_code ?? '',
            portion: dish.portion_label ?? '',
            lines,
          });
        }

        for (const prep of sortedPreparations) {
          const approvedVer = approvedVersionByRecipeId.get(prep.id);
          if (!approvedVer) continue;
          const lines = linesByVersionId.get(approvedVer.id) ?? [];
          if (lines.length === 0) continue;

          const portion =
            prep.yield_qty !== null && prep.yield_qty !== undefined && prep.yield_unit
              ? `${prep.yield_qty} ${prep.yield_unit}`
              : '';

          exportedRecipes.push({
            categoryName: '(Preparations)',
            kind: 'preparation',
            name: prep.name,
            posCode: '',
            portion,
            lines,
          });
        }

        const includeKindColumn = exportedRecipes.some((r) => r.kind !== 'dish');
        const includeLineTypeColumn = exportedRecipes.some((r) =>
          r.lines.some((l) => l.line_type !== 'ingredient'),
        );

        headers = ['Category', 'Dish'];
        if (includeKindColumn) headers.push('Kind');
        headers.push('POS code', 'Portion');
        if (includeLineTypeColumn) headers.push('Line type');
        headers.push('Ingredient', 'Quantity', 'Unit', 'Note');

        let lastCategory: string | null = null;
        exportedRecipes.forEach((entry, recipeIdx) => {
          if (blankRowBetweenDishes && recipeIdx > 0) {
            rows.push('');
          }

          entry.lines.forEach((line, lineIdx) => {
            const resolved = resolveLineFields(line);
            const isFirstLine = lineIdx === 0;
            const showCategory = isFirstLine && entry.categoryName !== lastCategory;
            if (isFirstLine) {
              lastCategory = entry.categoryName;
            }

            const cells: string[] = [
              showCategory ? entry.categoryName : '',
              isFirstLine ? entry.name : '',
            ];
            if (includeKindColumn) {
              cells.push(isFirstLine ? entry.kind : '');
            }
            cells.push(isFirstLine ? entry.posCode : '', isFirstLine ? entry.portion : '');
            if (includeLineTypeColumn) {
              cells.push(resolved.lineType);
            }
            cells.push(resolved.itemName, resolved.rawQty, resolved.unitName, resolved.notes);

            rows.push(cells.map((cell) => escapeCsvCell(String(cell))).join(','));
          });
        });
      }

      const csvContent = `\uFEFF${[headers.map(escapeCsvCell).join(','), ...rows].join('\r\n')}`;
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const dateStamp = new Date().toISOString().slice(0, 10);
      const suffix = recipeCsvFormat === 'flat' ? '-flat' : '';
      link.href = url;
      link.download = `recipe-breakdown-${dateStamp}${suffix}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      setExportSuccess('Recipe Breakdown CSV downloaded.');
    } catch (err) {
      setExportError(toFriendlyError(err));
    } finally {
      setBusyExport(null);
    }
  };

  const activeDishCount = dishes.filter((d) => d.active).length;
  const activePrepCount = recipes.filter((r) => r.kind === 'preparation' && r.active).length;
  const activeItemCount = items.filter((i) => i.active).length;
  const approvedRecipeDishCount = dishes.filter((d) => {
    if (!d.active) return false;
    const rec = recipeByMenuId.get(d.id);
    if (!rec) return false;
    const approvedVer = approvedVersionByRecipeId.get(rec.id);
    return Boolean(approvedVer && (linesByVersionId.get(approvedVer.id) ?? []).length > 0);
  }).length;
  const approvedRecipePrepCount = recipes.filter((r) => {
    if (r.kind !== 'preparation' || !r.active) return false;
    const approvedVer = approvedVersionByRecipeId.get(r.id);
    return Boolean(approvedVer && (linesByVersionId.get(approvedVer.id) ?? []).length > 0);
  }).length;
  const totalApprovedRecipeCount = approvedRecipeDishCount + approvedRecipePrepCount;

  return (
    <div className="space-y-6">
      <div className="no-print space-y-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-stone-900">
            Print & export
          </h1>
          <p className="text-sm text-stone-500 mt-0.5">
            Printable A4 kitchen sheets and CSV exports. No cost values are included.
          </p>
        </div>

        {exportError && <ErrorBanner message={exportError} />}
        {exportSuccess && <SuccessBanner message={exportSuccess} />}

        {loading ? (
          <LoadingRows rows={3} />
        ) : loadError ? (
          <ErrorBanner message={loadError} onRetry={() => void loadData()} />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* 1. Kitchen Menu Index */}
            <section className="bg-white border border-stone-200 rounded-xl p-5 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div>
                  <h2 className="text-base font-semibold text-stone-900">
                    Kitchen Menu Index
                  </h2>
                  <p className="text-sm text-stone-500 mt-1 leading-relaxed">
                    Black-and-white A4 index of active dishes by menu category with allergens and approved recipe quantities.
                  </p>
                </div>

                <div className="space-y-1.5 pt-1">
                  <label className="min-h-[40px] flex items-center gap-2.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={showSellingPrices}
                      onChange={(e) => setShowSellingPrices(e.target.checked)}
                      className="w-4 h-4 rounded border-stone-300 text-emerald-800 focus:ring-emerald-800"
                    />
                    <span className="text-sm text-stone-700">Show selling prices</span>
                  </label>

                  <label className="min-h-[40px] flex items-center gap-2.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={includeDishesWithoutRecipes}
                      onChange={(e) => setIncludeDishesWithoutRecipes(e.target.checked)}
                      className="w-4 h-4 rounded border-stone-300 text-emerald-800 focus:ring-emerald-800"
                    />
                    <span className="text-sm text-stone-700">
                      Include dishes without recipes
                    </span>
                  </label>

                  <label className="min-h-[40px] flex items-center gap-2.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={includeUnapprovedDrafts}
                      onChange={(e) => setIncludeUnapprovedDrafts(e.target.checked)}
                      className="w-4 h-4 rounded border-stone-300 text-emerald-800 focus:ring-emerald-800"
                    />
                    <span className="text-sm text-stone-700">
                      Include unapproved drafts (marked DRAFT)
                    </span>
                  </label>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleMenuIndex('preview')}
                  disabled={busyExport !== null || (activeDishCount === 0 && activePrepCount === 0)}
                  className="min-h-[44px] flex-1 px-3 py-2.5 rounded-lg border border-stone-300 bg-white text-stone-800 text-sm font-medium hover:bg-stone-50 inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Eye className="w-4 h-4" aria-hidden="true" />
                  <span>Preview</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleMenuIndex('print')}
                  disabled={busyExport !== null || (activeDishCount === 0 && activePrepCount === 0)}
                  className="min-h-[44px] flex-1 px-3 py-2.5 rounded-lg bg-emerald-800 text-white text-sm font-semibold hover:bg-emerald-900 inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Printer className="w-4 h-4" aria-hidden="true" />
                  <span>Print</span>
                </button>
              </div>
            </section>

            {/* 2. Recipe Breakdown (CSV) */}
            <section className="bg-white border border-stone-200 rounded-xl p-5 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div>
                  <h2 className="text-base font-semibold text-stone-900">
                    Recipe Breakdown (CSV)
                  </h2>
                  <p className="text-sm text-stone-500 mt-1 leading-relaxed">
                    Approved dish, platter, and preparation recipes with exact stored quantities, units, and notes. UTF-8 with BOM.
                  </p>
                  <p className="text-xs font-mono text-stone-500 mt-2 flex items-center gap-1.5">
                    <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{totalApprovedRecipeCount} approved recipes · CSV</span>
                  </p>
                </div>

                <fieldset className="space-y-1.5 pt-1">
                  <legend className="text-xs font-semibold text-stone-700">Format</legend>
                  <label className="min-h-[36px] flex items-center gap-2.5 cursor-pointer select-none">
                    <input
                      type="radio"
                      name="recipe-breakdown-format"
                      value="readable"
                      checked={recipeCsvFormat === 'readable'}
                      onChange={() => setRecipeCsvFormat('readable')}
                      className="w-4 h-4 border-stone-300 text-emerald-800 focus:ring-emerald-800"
                    />
                    <span className="text-sm text-stone-800 font-medium">Readable</span>
                  </label>
                  <label className="min-h-[36px] flex items-center gap-2.5 cursor-pointer select-none">
                    <input
                      type="radio"
                      name="recipe-breakdown-format"
                      value="flat"
                      checked={recipeCsvFormat === 'flat'}
                      onChange={() => setRecipeCsvFormat('flat')}
                      className="w-4 h-4 border-stone-300 text-emerald-800 focus:ring-emerald-800"
                    />
                    <span className="text-sm text-stone-800">
                      Flat (for filtering and analysis)
                    </span>
                  </label>
                  <p className="text-xs text-stone-500 pt-0.5">
                    Readable is easiest to read. Choose Flat if you want to filter or sort in Excel.
                  </p>
                </fieldset>

                {recipeCsvFormat === 'readable' && (
                  <label className="min-h-[40px] flex items-center gap-2.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={blankRowBetweenDishes}
                      onChange={(e) => setBlankRowBetweenDishes(e.target.checked)}
                      className="w-4 h-4 rounded border-stone-300 text-emerald-800 focus:ring-emerald-800"
                    />
                    <span className="text-sm text-stone-700">Blank row between dishes</span>
                  </label>
                )}
              </div>

              <button
                type="button"
                onClick={() => void handleDownloadRecipeBreakdownCsv()}
                disabled={busyExport !== null || totalApprovedRecipeCount === 0}
                className="min-h-[44px] w-full px-4 py-2.5 rounded-lg border border-stone-300 bg-white text-stone-900 text-sm font-semibold hover:bg-stone-50 inline-flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <Download className="w-4 h-4" aria-hidden="true" />
                <span>
                  {busyExport === 'recipe_breakdown_csv'
                    ? 'Downloading...'
                    : 'Download CSV'}
                </span>
              </button>
            </section>

            {/* 3. Ingredients Master List (CSV) */}
            <section className="bg-white border border-stone-200 rounded-xl p-5 flex flex-col justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-stone-900">
                  Ingredients Master List (CSV)
                </h2>
                <p className="text-sm text-stone-500 mt-1 leading-relaxed">
                  Active ingredients with category, base unit, yield %, supplier, and pack sizes. UTF-8 with BOM.
                </p>
                <p className="text-xs font-mono text-stone-500 mt-3 flex items-center gap-1.5">
                  <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{activeItemCount} active ingredients · CSV</span>
                </p>
              </div>

              <button
                type="button"
                onClick={() => void handleDownloadIngredientsCsv()}
                disabled={busyExport !== null || activeItemCount === 0}
                className="min-h-[44px] w-full px-4 py-2.5 rounded-lg border border-stone-300 bg-white text-stone-900 text-sm font-semibold hover:bg-stone-50 inline-flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <Download className="w-4 h-4" aria-hidden="true" />
                <span>
                  {busyExport === 'ingredients_master_csv'
                    ? 'Downloading...'
                    : 'Download CSV'}
                </span>
              </button>
            </section>

            {/* 4. Blank Shift Count Sheet */}
            <section className="bg-white border border-stone-200 rounded-xl p-5 flex flex-col justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-stone-900">
                  Blank Shift Count Sheet
                </h2>
                <p className="text-sm text-stone-500 mt-1 leading-relaxed">
                  A4 checklist of active ingredients grouped by category with empty write-in boxes for Main Store, Kitchen Line, and Verified by.
                </p>
                <p className="text-xs font-mono text-stone-500 mt-3">
                  {activeItemCount} active ingredients · A4 PDF
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleBlankCountSheet('preview')}
                  disabled={busyExport !== null || activeItemCount === 0}
                  className="min-h-[44px] flex-1 px-3 py-2.5 rounded-lg border border-stone-300 bg-white text-stone-800 text-sm font-medium hover:bg-stone-50 inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Eye className="w-4 h-4" aria-hidden="true" />
                  <span>Preview</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleBlankCountSheet('print')}
                  disabled={busyExport !== null || activeItemCount === 0}
                  className="min-h-[44px] flex-1 px-3 py-2.5 rounded-lg bg-emerald-800 text-white text-sm font-semibold hover:bg-emerald-900 inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Printer className="w-4 h-4" aria-hidden="true" />
                  <span>Print</span>
                </button>
              </div>
            </section>
          </div>
        )}
      </div>

      {/* On-Screen Paper Preview & Print Output */}
      {!loading && !loadError && activePrintView !== 'none' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3 no-print max-w-[210mm] mx-auto">
            <span className="text-xs font-medium text-stone-600">
              Paper Preview (A4 Portrait)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  void (activePrintView === 'kitchen_menu_index_pdf'
                    ? handleMenuIndex('print')
                    : handleBlankCountSheet('print'))
                }
                disabled={busyExport !== null}
                className="min-h-[44px] px-4 py-2 rounded-lg bg-emerald-800 text-white text-xs font-semibold hover:bg-emerald-900 inline-flex items-center gap-1.5"
              >
                <Printer className="w-4 h-4" aria-hidden="true" />
                <span>Print Document</span>
              </button>
              <button
                type="button"
                onClick={() => setActivePrintView('none')}
                className="min-h-[44px] px-3 py-2 text-xs font-medium text-stone-600 hover:text-stone-900"
              >
                Close Preview
              </button>
            </div>
          </div>

          {activePrintView === 'kitchen_menu_index_pdf' ? (
            <KitchenMenuIndexPrint
              businessName={businessName}
              currencyCode={currencyCode}
              timezone={orgSettings?.timezone}
              generatedAtIso={generatedAtIso}
              showSellingPrices={showSellingPrices}
              includeDishesWithoutRecipes={includeDishesWithoutRecipes}
              includeUnapprovedDrafts={includeUnapprovedDrafts}
              categories={categories}
              dishes={dishes}
              recipes={recipes}
              approvedVersionByRecipeId={approvedVersionByRecipeId}
              draftOrPendingVersionByRecipeId={draftOrPendingVersionByRecipeId}
              linesByVersionId={linesByVersionId}
              itemById={itemById}
              prepById={prepById}
              dishById={dishById}
            />
          ) : (
            <BlankCountSheetPrint
              businessName={businessName}
              timezone={orgSettings?.timezone}
              generatedAtIso={generatedAtIso}
              items={items}
              unitsByItemId={unitsByItemId}
            />
          )}
        </div>
      )}
    </div>
  );
}
