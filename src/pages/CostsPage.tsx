import Decimal from 'decimal.js';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Coins,
  Edit3,
  Info,
  Percent,
  RotateCcw,
  Search,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { SheetModal } from '../components/SheetModal';
import { EmptyState, ErrorBanner, LoadingRows, SuccessBanner } from '../components/StateViews';
import { useAuth } from '../lib/auth';
import { toFriendlyError } from '../lib/errors';
import {
  decimalsEqual,
  decimalToPayloadNumber,
  formatMoney,
  formatPercent,
  formatQuantityWithUnit,
  formatTimestamp,
  parseDecimal,
} from '../lib/format';
import { getSupabaseClient } from '../lib/supabase';
import type {
  BaseUnit,
  ItemCostRow,
  ItemRow,
  ItemUnitRow,
  MarginOverrideRow,
  MarginReportDish,
  MarginReportResult,
  MenuCategoryRow,
  MenuItemViewRow,
  RecipeCostingResult,
} from '../lib/types';

type CostsTab = 'ingredients' | 'margins';
type MarginFilter = 'all' | 'below_target' | 'incomplete' | 'on_target';

function formatScaledUnitCost(
  costPerBase: number,
  baseUnit: BaseUnit,
  currencyCode: string,
): string | null {
  if (baseUnit !== 'g' && baseUnit !== 'ml') {
    return null;
  }
  const scaled = new Decimal(costPerBase).times(1000);
  const label = baseUnit === 'g' ? 'kg' : 'L';
  return `${formatMoney(scaled, currencyCode, 2)} / ${label}`;
}

export function CostsPage() {
  const { organizationId, orgSettings, can } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const canViewCosts = can('costs.view');
  const canEditCosts = can('items.cost.edit');
  const canManageOverrides = can('settings.manage') && canViewCosts;
  const currencyCode = orgSettings?.currency_code ?? '';

  const initialTab: CostsTab =
    searchParams.get('tab') === 'margins' ? 'margins' : 'ingredients';
  const [activeTab, setActiveTab] = useState<CostsTab>(initialTab);

  useEffect(() => {
    const paramTab = searchParams.get('tab');
    if (paramTab === 'margins') {
      setActiveTab('margins');
    } else if (paramTab === 'ingredients') {
      setActiveTab('ingredients');
    }
  }, [searchParams]);

  const switchTab = (tab: CostsTab) => {
    setActiveTab(tab);
    setActionSuccess(null);
    setActionError(null);
    if (tab === 'margins') {
      setSearchParams({ tab: 'margins' }, { replace: true });
    } else {
      setSearchParams({}, { replace: true });
    }
  };

  // Ingredient Costs state
  const [items, setItems] = useState<ItemRow[]>([]);
  const [itemUnits, setItemUnits] = useState<ItemUnitRow[]>([]);
  const [costs, setCosts] = useState<ItemCostRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [search, setSearch] = useState('');

  const [selectedItem, setSelectedItem] = useState<ItemRow | null>(null);
  const [selectedUnitId, setSelectedUnitId] = useState('');
  const [purchasePrice, setPurchasePrice] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Margin report & target overrides state
  const [marginReport, setMarginReport] = useState<MarginReportResult | null>(null);
  const [marginLoading, setMarginLoading] = useState(false);
  const [marginError, setMarginError] = useState<string | null>(null);
  const [marginSearch, setMarginSearch] = useState('');
  const [marginFilter, setMarginFilter] = useState<MarginFilter>('all');

  const [overrides, setOverrides] = useState<MarginOverrideRow[]>([]);
  const [categories, setCategories] = useState<MenuCategoryRow[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItemViewRow[]>([]);

  // Margin detail modal (get_recipe_costing for tapped row)
  const [detailDish, setDetailDish] = useState<MarginReportDish | null>(null);
  const [detailCosting, setDetailCosting] = useState<RecipeCostingResult | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  // Set target modal state
  const [targetModalOpen, setTargetModalOpen] = useState(false);
  const [targetScope, setTargetScope] = useState<'dish' | 'category'>('dish');
  const [targetDishId, setTargetDishId] = useState('');
  const [targetCategoryId, setTargetCategoryId] = useState('');
  const [targetLabel, setTargetLabel] = useState('');
  const [targetPct, setTargetPct] = useState('');
  const [targetHasExistingOverride, setTargetHasExistingOverride] = useState(false);
  const [targetFormError, setTargetFormError] = useState<string | null>(null);
  const [savingTarget, setSavingTarget] = useState(false);
  const [clearingCategoryId, setClearingCategoryId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!canViewCosts) {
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
      const [itemsRes, unitsRes, costsRes] = await Promise.all([
        supabase
          .from('items')
          .select('id, organization_id, name, category, item_type, base_unit, yield_pct, supplier, active')
          .eq('organization_id', organizationId)
          .eq('active', true)
          .order('name', { ascending: true }),
        supabase
          .from('item_units')
          .select('id, organization_id, item_id, unit_name, factor_to_base, active')
          .eq('organization_id', organizationId)
          .eq('active', true)
          .order('unit_name', { ascending: true }),
        supabase.rpc('get_item_costs', { p_org: organizationId }),
      ]);

      if (itemsRes.error) {
        setLoadError(toFriendlyError(itemsRes.error, 'Could not load ingredients.'));
        return;
      }
      if (unitsRes.error) {
        setLoadError(toFriendlyError(unitsRes.error, 'Could not load pack sizes.'));
        return;
      }
      if (costsRes.error) {
        setLoadError(toFriendlyError(costsRes.error, 'Could not load item costs.'));
        return;
      }

      setItems((itemsRes.data ?? []) as ItemRow[]);
      setItemUnits((unitsRes.data ?? []) as ItemUnitRow[]);
      setCosts((costsRes.data ?? []) as ItemCostRow[]);
    } catch (err) {
      setLoadError(toFriendlyError(err, 'Could not load item costs.'));
    } finally {
      setLoading(false);
    }
  }, [canViewCosts, organizationId]);

  const loadMargins = useCallback(async () => {
    if (!canViewCosts) {
      setMarginLoading(false);
      return;
    }
    if (!organizationId) {
      setMarginError('No active business membership found.');
      setMarginLoading(false);
      return;
    }
    setMarginLoading(true);
    setMarginError(null);

    try {
      const supabase = getSupabaseClient();
      const [reportRes, overridesRes, catRes, dishRes] = await Promise.all([
        supabase.rpc('get_margin_report', { p_org: organizationId }),
        supabase
          .from('margin_overrides')
          .select('id, organization_id, menu_item_id, category_id, required_margin_pct, updated_at')
          .eq('organization_id', organizationId),
        supabase
          .from('menu_categories')
          .select('id, organization_id, name, sort_order, active')
          .eq('organization_id', organizationId)
          .eq('active', true)
          .order('sort_order', { ascending: true })
          .order('name', { ascending: true }),
        supabase
          .from('v_menu_items')
          .select(
            'id, organization_id, category_id, name, portion_label, pos_code, is_ad_hoc, allergens, notes, active, current_price',
          )
          .eq('organization_id', organizationId)
          .eq('active', true)
          .order('name', { ascending: true }),
      ]);

      if (reportRes.error) {
        setMarginError(toFriendlyError(reportRes.error, 'Could not load margin report.'));
        return;
      }

      setMarginReport((reportRes.data ?? null) as MarginReportResult | null);
      setOverrides(!overridesRes.error && overridesRes.data ? (overridesRes.data as MarginOverrideRow[]) : []);
      setCategories(!catRes.error && catRes.data ? (catRes.data as MenuCategoryRow[]) : []);
      setMenuItems(!dishRes.error && dishRes.data ? (dishRes.data as MenuItemViewRow[]) : []);
    } catch (err) {
      setMarginError(toFriendlyError(err, 'Could not load margin report.'));
    } finally {
      setMarginLoading(false);
    }
  }, [canViewCosts, organizationId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (activeTab === 'margins' && canViewCosts) {
      void loadMargins();
    }
  }, [activeTab, canViewCosts, loadMargins]);

  const costByItemId = useMemo(() => {
    const map = new Map<string, ItemCostRow>();
    for (const c of costs) {
      map.set(c.item_id, c);
    }
    return map;
  }, [costs]);

  const unitsByItemId = useMemo(() => {
    const map = new Map<string, ItemUnitRow[]>();
    for (const u of itemUnits) {
      const list = map.get(u.item_id) ?? [];
      list.push(u);
      map.set(u.item_id, list);
    }
    return map;
  }, [itemUnits]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        i.name.toLowerCase().includes(q) ||
        i.category.toLowerCase().includes(q),
    );
  }, [items, search]);

  const menuItemById = useMemo(() => {
    const map = new Map<string, MenuItemViewRow>();
    for (const d of menuItems) {
      map.set(d.id, d);
    }
    return map;
  }, [menuItems]);

  const dishOverrideByMenuId = useMemo(() => {
    const map = new Map<string, MarginOverrideRow>();
    for (const ov of overrides) {
      if (ov.menu_item_id) {
        map.set(ov.menu_item_id, ov);
      }
    }
    return map;
  }, [overrides]);

  const categoryOverrideByCatId = useMemo(() => {
    const map = new Map<string, MarginOverrideRow>();
    for (const ov of overrides) {
      if (ov.category_id) {
        map.set(ov.category_id, ov);
      }
    }
    return map;
  }, [overrides]);

  const getTargetSourceLabel = useCallback(
    (dish: MarginReportDish): 'dish' | 'category' | 'business default' | null => {
      const dishOv = dishOverrideByMenuId.get(dish.menu_item_id);
      if (
        dishOv &&
        decimalsEqual(dishOv.required_margin_pct, dish.target_margin_pct)
      ) {
        return 'dish';
      }
      const menuRow = menuItemById.get(dish.menu_item_id);
      if (menuRow?.category_id) {
        const catOv = categoryOverrideByCatId.get(menuRow.category_id);
        if (
          catOv &&
          decimalsEqual(catOv.required_margin_pct, dish.target_margin_pct)
        ) {
          return 'category';
        }
      }
      if (
        orgSettings?.required_margin_pct !== null &&
        orgSettings?.required_margin_pct !== undefined &&
        decimalsEqual(orgSettings.required_margin_pct, dish.target_margin_pct)
      ) {
        return 'business default';
      }
      return null;
    },
    [dishOverrideByMenuId, categoryOverrideByCatId, menuItemById, orgSettings],
  );

  const marginDishes = useMemo<MarginReportDish[]>(() => {
    return marginReport?.dishes ?? [];
  }, [marginReport]);

  const marginSummary = useMemo(() => {
    let belowTarget = 0;
    let incomplete = 0;
    let onTarget = 0;
    for (const d of marginDishes) {
      if (!d.complete) {
        incomplete += 1;
      } else if (d.below_target) {
        belowTarget += 1;
      } else {
        onTarget += 1;
      }
    }
    return {
      total: marginDishes.length,
      belowTarget,
      incomplete,
      onTarget,
    };
  }, [marginDishes]);

  // Default sort: below-target first, then incomplete, then on-target, alphabetically within each group
  const filteredMarginDishes = useMemo(() => {
    const q = marginSearch.trim().toLowerCase();
    const statusRank = (d: MarginReportDish) => {
      if (d.complete && d.below_target) return 0;
      if (!d.complete) return 1;
      return 2;
    };

    return marginDishes
      .filter((d) => {
        if (marginFilter === 'below_target') return d.complete && Boolean(d.below_target);
        if (marginFilter === 'incomplete') return !d.complete;
        if (marginFilter === 'on_target') return d.complete && !d.below_target;
        return true;
      })
      .filter((d) => {
        if (!q) return true;
        return d.name.toLowerCase().includes(q);
      })
      .sort((a, b) => {
        const rankDiff = statusRank(a) - statusRank(b);
        if (rankDiff !== 0) return rankDiff;
        return a.name.localeCompare(b.name);
      });
  }, [marginDishes, marginFilter, marginSearch]);

  const openDishCostingDetail = async (dish: MarginReportDish) => {
    if (!canViewCosts) return;
    setDetailDish(dish);
    setDetailCosting(null);
    setDetailError(null);
    setDetailLoading(true);

    try {
      const supabase = getSupabaseClient();
      const { data, error } = await supabase.rpc('get_recipe_costing', {
        p_version_id: dish.version_id,
      });
      if (error) {
        setDetailError(toFriendlyError(error, 'Could not load recipe costing details.'));
        return;
      }
      setDetailCosting((data as RecipeCostingResult | null) ?? null);
    } catch (err) {
      setDetailError(toFriendlyError(err, 'Could not load recipe costing details.'));
    } finally {
      setDetailLoading(false);
    }
  };

  const openSetCost = (item: ItemRow) => {
    if (!canEditCosts) return;
    const itemPacks = unitsByItemId.get(item.id) ?? [];
    setSelectedItem(item);
    setSelectedUnitId(itemPacks[0]?.id ?? '');
    setPurchasePrice('');
    setFormError(null);
    setActionSuccess(null);
    setActionError(null);
  };

  const handleSaveCost = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedItem || !canViewCosts || !canEditCosts) return;
    setFormError(null);

    if (!selectedUnitId) {
      setFormError('Select a pack size first.');
      return;
    }

    const priceDec = parseDecimal(purchasePrice);
    if (!priceDec || priceDec.lt(0)) {
      setFormError('Enter a valid purchase price of 0 or greater.');
      return;
    }

    setSaving(true);
    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.rpc('set_item_cost', {
        p_item_id: selectedItem.id,
        p_item_unit_id: selectedUnitId,
        p_purchase_price: decimalToPayloadNumber(priceDec, 2),
      });

      if (error) {
        setFormError(toFriendlyError(error));
        return;
      }

      setActionSuccess(`Updated purchase cost for "${selectedItem.name}".`);
      setSelectedItem(null);
      await loadData();
      if (marginReport) {
        await loadMargins();
      }
    } catch (err) {
      setFormError(toFriendlyError(err));
    } finally {
      setSaving(false);
    }
  };

  const openDishTargetModal = (dish: MarginReportDish) => {
    if (!canManageOverrides) return;
    const existing = dishOverrideByMenuId.get(dish.menu_item_id);
    setTargetScope('dish');
    setTargetDishId(dish.menu_item_id);
    setTargetCategoryId('');
    setTargetLabel(dish.name);
    setTargetHasExistingOverride(Boolean(existing));
    setTargetPct(
      existing
        ? String(existing.required_margin_pct)
        : dish.target_margin_pct !== null && dish.target_margin_pct !== undefined
          ? String(dish.target_margin_pct)
          : '',
    );
    setTargetFormError(null);
    setTargetModalOpen(true);
  };

  const openCategoryTargetModal = (cat: MenuCategoryRow) => {
    if (!canManageOverrides) return;
    const existing = categoryOverrideByCatId.get(cat.id);
    setTargetScope('category');
    setTargetCategoryId(cat.id);
    setTargetDishId('');
    setTargetLabel(cat.name);
    setTargetHasExistingOverride(Boolean(existing));
    setTargetPct(
      existing
        ? String(existing.required_margin_pct)
        : orgSettings?.required_margin_pct !== null &&
            orgSettings?.required_margin_pct !== undefined
          ? String(orgSettings.required_margin_pct)
          : '',
    );
    setTargetFormError(null);
    setTargetModalOpen(true);
  };

  const handleSaveTarget = async (e: FormEvent) => {
    e.preventDefault();
    if (!organizationId || !canManageOverrides) return;
    setTargetFormError(null);

    const pctDec = parseDecimal(targetPct);
    if (!pctDec || pctDec.lt(0) || pctDec.gt(99.99)) {
      setTargetFormError('Target margin must be a number from 0 to 99.99%.');
      return;
    }

    setSavingTarget(true);
    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.rpc('set_margin_override', {
        p_org: organizationId,
        p_menu_item_id: targetScope === 'dish' ? targetDishId : null,
        p_category_id: targetScope === 'category' ? targetCategoryId : null,
        p_pct: decimalToPayloadNumber(pctDec, 2),
      });

      if (error) {
        setTargetFormError(toFriendlyError(error));
        return;
      }

      setTargetModalOpen(false);
      setActionError(null);
      setActionSuccess(
        `Set ${formatPercent(decimalToPayloadNumber(pctDec, 2))} target margin for "${targetLabel}".`,
      );
      await loadMargins();
    } catch (err) {
      setTargetFormError(toFriendlyError(err));
    } finally {
      setSavingTarget(false);
    }
  };

  const handleUseDefaultTarget = async () => {
    if (!organizationId || !canManageOverrides) return;
    setTargetFormError(null);
    setSavingTarget(true);

    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.rpc('set_margin_override', {
        p_org: organizationId,
        p_menu_item_id: targetScope === 'dish' ? targetDishId : null,
        p_category_id: targetScope === 'category' ? targetCategoryId : null,
        p_pct: null,
      });

      if (error) {
        setTargetFormError(toFriendlyError(error));
        return;
      }

      setTargetModalOpen(false);
      setActionError(null);
      setActionSuccess(`Reset "${targetLabel}" to use the default target margin.`);
      await loadMargins();
    } catch (err) {
      setTargetFormError(toFriendlyError(err));
    } finally {
      setSavingTarget(false);
    }
  };

  const handleUseDefaultCategoryDirect = async (cat: MenuCategoryRow) => {
    if (!organizationId || !canManageOverrides) return;
    setClearingCategoryId(cat.id);
    setActionError(null);
    setActionSuccess(null);

    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.rpc('set_margin_override', {
        p_org: organizationId,
        p_menu_item_id: null,
        p_category_id: cat.id,
        p_pct: null,
      });
      if (error) {
        setActionError(toFriendlyError(error));
        return;
      }
      setActionSuccess(`Reset "${cat.name}" to use the business default margin.`);
      await loadMargins();
    } catch (err) {
      setActionError(toFriendlyError(err));
    } finally {
      setClearingCategoryId(null);
    }
  };

  const modalPacks = selectedItem ? unitsByItemId.get(selectedItem.id) ?? [] : [];

  if (!canViewCosts) {
    return null;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-stone-900">
            Costs &amp; Margins
          </h1>
          <p className="text-sm text-stone-500 mt-0.5">
            Ingredient purchase costs, approved dish &amp; platter margins, and target margin settings.
          </p>
        </div>

        {/* Two Sections Tabs */}
        <div
          className="inline-flex rounded-lg border border-stone-200 bg-stone-100 p-1 self-start sm:self-auto"
          role="tablist"
          aria-label="Costs and margins sections"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'ingredients'}
            onClick={() => switchTab('ingredients')}
            className={`min-h-[38px] px-3.5 py-1.5 text-sm font-medium rounded-md transition-colors ${
              activeTab === 'ingredients'
                ? 'bg-white text-stone-900 shadow-xs'
                : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            Ingredient costs
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'margins'}
            onClick={() => switchTab('margins')}
            className={`min-h-[38px] px-3.5 py-1.5 text-sm font-medium rounded-md transition-colors inline-flex items-center gap-1.5 ${
              activeTab === 'margins'
                ? 'bg-white text-stone-900 shadow-xs'
                : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            <span>Margin report</span>
            {marginSummary.belowTarget > 0 && (
              <span className="px-1.5 py-0.5 rounded text-[11px] font-mono font-semibold bg-red-100 text-red-900">
                {marginSummary.belowTarget}
              </span>
            )}
          </button>
        </div>
      </div>

      {actionError && <ErrorBanner message={actionError} />}
      {actionSuccess && <SuccessBanner message={actionSuccess} />}

      {activeTab === 'ingredients' ? (
        <>
          <div className="bg-stone-100 border border-stone-200 rounded-xl px-4 py-3 flex items-start gap-2.5 text-stone-700">
            <Info className="w-4 h-4 text-stone-500 shrink-0 mt-0.5" aria-hidden="true" />
            <p className="text-sm leading-snug">
              Latest unit and usable costs per base unit (and per kg/L for weight and liquid items). Price history is not available in this version.
            </p>
          </div>

          <div className="bg-white border border-stone-200 rounded-xl p-3.5 sm:p-4">
            <div className="relative">
              <Search
                className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search ingredients..."
                aria-label="Search ingredients"
                className="w-full min-h-[44px] pl-10 pr-3.5 py-2 text-sm bg-stone-50 border border-stone-200 rounded-lg text-stone-900 placeholder:text-stone-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
              />
            </div>
          </div>

          {loading ? (
            <LoadingRows rows={6} />
          ) : loadError ? (
            <ErrorBanner message={loadError} onRetry={() => void loadData()} />
          ) : filteredItems.length === 0 ? (
            <EmptyState
              title="No active ingredients found"
              description="Add active ingredients and pack sizes before setting purchase costs."
            />
          ) : (
            <div className="bg-white border border-stone-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-stone-200 bg-stone-50/70 text-xs font-semibold text-stone-600">
                      <th className="py-3 px-4">Ingredient</th>
                      <th className="py-3 px-4">Yield</th>
                      <th className="py-3 px-4 text-right">Unit Cost</th>
                      <th className="py-3 px-4 text-right">Usable Cost</th>
                      <th className="py-3 px-4">Effective From</th>
                      {canEditCosts && <th className="py-3 px-4 text-right">Action</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 text-sm">
                    {filteredItems.map((item) => {
                      const cost = costByItemId.get(item.id);
                      const packs = unitsByItemId.get(item.id) ?? [];
                      const scaledUnit = cost
                        ? formatScaledUnitCost(cost.unit_cost_base, item.base_unit, currencyCode)
                        : null;
                      const scaledUsable = cost
                        ? formatScaledUnitCost(cost.usable_cost_base, item.base_unit, currencyCode)
                        : null;

                      return (
                        <tr key={item.id} className="hover:bg-stone-50/70 transition-colors">
                          <td className="py-3 px-4">
                            <div className="font-medium text-stone-900">{item.name}</div>
                            <div className="text-xs text-stone-500">
                              {item.category} · {item.base_unit}
                            </div>
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-stone-700">
                            {formatPercent(item.yield_pct)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-stone-900">
                            {cost ? (
                              <div>
                                <div>
                                  {formatMoney(cost.unit_cost_base, currencyCode, 4)} / {item.base_unit}
                                </div>
                                {scaledUnit && (
                                  <div className="text-xs text-stone-500">{scaledUnit}</div>
                                )}
                              </div>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-stone-900">
                            {cost ? (
                              <div>
                                <div>
                                  {formatMoney(cost.usable_cost_base, currencyCode, 4)} / {item.base_unit}
                                </div>
                                {scaledUsable && (
                                  <div className="text-xs text-stone-500 font-normal">
                                    {scaledUsable}
                                  </div>
                                )}
                              </div>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-3 px-4 text-xs text-stone-600">
                            {cost
                              ? formatTimestamp(cost.effective_from, orgSettings?.timezone)
                              : 'Not set'}
                          </td>
                          {canEditCosts && (
                            <td className="py-3 px-4 text-right">
                              <button
                                type="button"
                                onClick={() => openSetCost(item)}
                                disabled={packs.length === 0}
                                title={
                                  packs.length === 0
                                    ? 'Add a pack size in Ingredients first'
                                    : undefined
                                }
                                className="min-h-[44px] px-3 py-1.5 text-xs font-medium rounded-lg border border-stone-200 bg-white text-stone-800 hover:bg-stone-50 inline-flex items-center gap-1.5 disabled:opacity-45 whitespace-nowrap"
                              >
                                <Edit3 className="w-3.5 h-3.5 text-stone-500" aria-hidden="true" />
                                <span>{packs.length === 0 ? 'No packs' : 'Set cost'}</span>
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      ) : (
        /* Margin Report Section */
        <div className="space-y-5">
          {marginLoading ? (
            <LoadingRows rows={5} />
          ) : marginError ? (
            <ErrorBanner message={marginError} onRetry={() => void loadMargins()} />
          ) : (
            <>
              {/* Alert Banner when dishes are below target margin */}
              {marginSummary.belowTarget > 0 && (
                <div
                  role="alert"
                  className="bg-red-50 border border-red-200 rounded-xl px-4 py-3.5 flex items-center gap-3 text-red-950"
                >
                  <AlertTriangle className="w-5 h-5 text-red-700 shrink-0" aria-hidden="true" />
                  <p className="text-sm font-semibold">
                    {marginSummary.belowTarget}{' '}
                    {marginSummary.belowTarget === 1 ? 'dish is' : 'dishes are'} below their target margin
                  </p>
                </div>
              )}

              {/* Summary Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="bg-white border border-stone-200 rounded-xl p-4">
                  <div className="text-xs text-stone-500">Approved dishes</div>
                  <div className="text-xl font-semibold font-mono tabular-nums text-stone-900 mt-1">
                    {marginSummary.total}
                  </div>
                </div>
                <div className="bg-white border border-stone-200 rounded-xl p-4">
                  <div className="text-xs text-stone-500">On target</div>
                  <div className="text-xl font-semibold font-mono tabular-nums text-emerald-800 mt-1">
                    {marginSummary.onTarget}
                  </div>
                </div>
                <div className="bg-white border border-stone-200 rounded-xl p-4">
                  <div className="text-xs text-stone-500">Below target</div>
                  <div
                    className={`text-xl font-semibold font-mono tabular-nums mt-1 ${
                      marginSummary.belowTarget > 0 ? 'text-red-700' : 'text-stone-900'
                    }`}
                  >
                    {marginSummary.belowTarget}
                  </div>
                </div>
                <div className="bg-white border border-stone-200 rounded-xl p-4">
                  <div className="text-xs text-stone-500">Cost incomplete</div>
                  <div
                    className={`text-xl font-semibold font-mono tabular-nums mt-1 ${
                      marginSummary.incomplete > 0 ? 'text-amber-800' : 'text-stone-900'
                    }`}
                  >
                    {marginSummary.incomplete}
                  </div>
                </div>
              </div>

              {/* Filter & Search Bar */}
              <div className="bg-white border border-stone-200 rounded-xl p-3.5 sm:p-4 flex flex-col sm:flex-row gap-3">
                <div className="relative flex-1">
                  <Search
                    className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={marginSearch}
                    onChange={(e) => setMarginSearch(e.target.value)}
                    placeholder="Search approved dishes & platters..."
                    aria-label="Search approved dishes"
                    className="w-full min-h-[44px] pl-10 pr-3.5 py-2 text-sm bg-stone-50 border border-stone-200 rounded-lg text-stone-900 placeholder:text-stone-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
                  />
                </div>

                <select
                  value={marginFilter}
                  onChange={(e) => setMarginFilter(e.target.value as MarginFilter)}
                  aria-label="Filter dishes by margin status"
                  className="min-h-[44px] px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg text-stone-800 focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
                >
                  <option value="all">All ({marginSummary.total})</option>
                  <option value="below_target">Below target ({marginSummary.belowTarget})</option>
                  <option value="incomplete">Cost incomplete ({marginSummary.incomplete})</option>
                  <option value="on_target">On target ({marginSummary.onTarget})</option>
                </select>
              </div>

              {filteredMarginDishes.length === 0 ? (
                <EmptyState
                  title={
                    marginDishes.length === 0
                      ? 'No approved dish recipes yet'
                      : 'No dishes match this filter'
                  }
                  description={
                    marginDishes.length === 0
                      ? 'Approve dish or platter recipes first to see cost and margin calculations.'
                      : 'Try clearing your search or switching the status filter.'
                  }
                />
              ) : (
                <div className="space-y-2">
                  <div className="bg-white border border-stone-200 rounded-xl overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-stone-200 bg-stone-50/70 text-xs font-semibold text-stone-600">
                            <th className="py-3 px-4">Dish</th>
                            <th className="py-3 px-4 text-right">Cost</th>
                            <th className="py-3 px-4 text-right">Price</th>
                            <th className="py-3 px-4 text-right">Margin %</th>
                            <th className="py-3 px-4 text-right">Target %</th>
                            <th className="py-3 px-4">Status</th>
                            <th className="py-3 px-4 text-right">Suggested price</th>
                            {canManageOverrides && (
                              <th className="py-3 px-4 text-right">Action</th>
                            )}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-100 text-sm">
                          {filteredMarginDishes.map((dish) => {
                            const targetSource = getTargetSourceLabel(dish);

                            return (
                              <tr
                                key={dish.menu_item_id}
                                onClick={() => void openDishCostingDetail(dish)}
                                className="hover:bg-stone-50/90 transition-colors cursor-pointer"
                              >
                                <td className="py-3 px-4">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-medium text-stone-900">
                                      {dish.name}
                                    </span>
                                    {dish.kind === 'combo' && (
                                      <span className="px-1.5 py-0.5 rounded text-[11px] font-medium bg-emerald-50 text-emerald-900 border border-emerald-200">
                                        Platter
                                      </span>
                                    )}
                                  </div>
                                  {!dish.complete && dish.missing.length > 0 && (
                                    <div className="mt-1 text-xs text-amber-800">
                                      Missing: {dish.missing.join(', ')}
                                    </div>
                                  )}
                                </td>
                                <td className="py-3 px-4 text-right font-mono tabular-nums text-stone-900 whitespace-nowrap">
                                  {dish.complete ? formatMoney(dish.total_cost, currencyCode) : '—'}
                                </td>
                                <td className="py-3 px-4 text-right font-mono tabular-nums text-stone-900 whitespace-nowrap">
                                  {dish.price !== null && dish.price !== undefined
                                    ? formatMoney(dish.price, currencyCode)
                                    : '—'}
                                </td>
                                <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                                  {dish.complete && dish.margin_pct !== null && dish.margin_pct !== undefined ? (
                                    <span
                                      className={`font-semibold ${
                                        dish.below_target ? 'text-red-700' : 'text-emerald-800'
                                      }`}
                                    >
                                      {formatPercent(dish.margin_pct)}
                                    </span>
                                  ) : (
                                    <span className="text-stone-400">—</span>
                                  )}
                                </td>
                                <td className="py-3 px-4 text-right font-mono tabular-nums text-stone-700 whitespace-nowrap">
                                  {dish.target_margin_pct !== null &&
                                  dish.target_margin_pct !== undefined ? (
                                    <div>
                                      <span>{formatPercent(dish.target_margin_pct)}</span>
                                      {targetSource && (
                                        <span className="block text-[11px] font-sans text-stone-500">
                                          {targetSource}
                                        </span>
                                      )}
                                    </div>
                                  ) : (
                                    '—'
                                  )}
                                </td>
                                <td className="py-3 px-4 whitespace-nowrap">
                                  {!dish.complete ? (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium bg-amber-50 text-amber-900 border border-amber-200">
                                      Cost incomplete
                                    </span>
                                  ) : dish.below_target ? (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold bg-red-50 text-red-800 border border-red-200">
                                      <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                                      Below target
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                                      <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                                      On target
                                    </span>
                                  )}
                                </td>
                                <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-stone-900 whitespace-nowrap">
                                  {dish.complete && dish.suggested_price !== null
                                    ? formatMoney(dish.suggested_price, currencyCode)
                                    : '—'}
                                </td>
                                {canManageOverrides && (
                                  <td
                                    className="py-3 px-4 text-right whitespace-nowrap"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => openDishTargetModal(dish)}
                                      className="min-h-[36px] px-2.5 py-1 text-xs font-medium rounded-lg border border-stone-200 bg-white text-stone-800 hover:bg-stone-50"
                                    >
                                      Set target
                                    </button>
                                  </td>
                                )}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                  <p className="text-xs text-stone-500 px-1">
                    Based on current approved recipes and the latest ingredient costs. Tap any row to view its line-by-line costing breakdown.
                  </p>
                </div>
              )}

              {/* Category Target Margins (settings.manage + costs.view) */}
              {canManageOverrides && categories.length > 0 && (
                <section className="bg-white border border-stone-200 rounded-xl overflow-hidden">
                  <div className="px-4 py-3.5 bg-stone-50/70 border-b border-stone-200">
                    <h2 className="text-sm font-semibold text-stone-900">
                      Target margins by menu category
                    </h2>
                    <p className="text-xs text-stone-500 mt-0.5">
                      Business default:{' '}
                      <span className="font-mono font-medium text-stone-800">
                        {orgSettings?.required_margin_pct !== null &&
                        orgSettings?.required_margin_pct !== undefined
                          ? formatPercent(orgSettings.required_margin_pct)
                          : '—'}
                      </span>
                      . Dish targets override category targets; category targets override the business default.
                    </p>
                  </div>

                  <ul className="divide-y divide-stone-100">
                    {categories.map((cat) => {
                      const catOverride = categoryOverrideByCatId.get(cat.id);
                      const effectivePct =
                        catOverride?.required_margin_pct ?? orgSettings?.required_margin_pct ?? null;

                      return (
                        <li
                          key={cat.id}
                          className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-sm"
                        >
                          <div className="min-w-0">
                            <span className="font-medium text-stone-900">{cat.name}</span>
                            <span className="ml-2 text-xs text-stone-500">
                              {catOverride ? 'category' : 'business default'}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-mono font-semibold text-stone-900 mr-1">
                              {effectivePct !== null && effectivePct !== undefined
                                ? formatPercent(effectivePct)
                                : '—'}
                            </span>
                            {catOverride && (
                              <button
                                type="button"
                                disabled={clearingCategoryId === cat.id}
                                onClick={() => void handleUseDefaultCategoryDirect(cat)}
                                className="min-h-[36px] px-2.5 py-1 text-xs font-medium rounded-lg border border-stone-200 bg-white text-stone-700 hover:bg-stone-50 inline-flex items-center gap-1 disabled:opacity-50"
                              >
                                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                                <span>
                                  {clearingCategoryId === cat.id ? 'Resetting...' : 'Use default'}
                                </span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openCategoryTargetModal(cat)}
                              className="min-h-[36px] px-2.5 py-1 text-xs font-medium rounded-lg border border-stone-300 bg-white text-stone-800 hover:bg-stone-50"
                            >
                              Set target
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}
            </>
          )}
        </div>
      )}

      {/* Set Ingredient Cost Modal */}
      <SheetModal
        open={selectedItem !== null}
        onClose={() => setSelectedItem(null)}
        title={selectedItem ? `Set cost — ${selectedItem.name}` : 'Set cost'}
        subtitle="Choose a pack size and enter the purchase price."
      >
        {selectedItem && (
          <form onSubmit={(e) => void handleSaveCost(e)} className="space-y-4">
            {formError && <ErrorBanner message={formError} />}

            {modalPacks.length === 0 ? (
              <div className="bg-stone-50 border border-stone-200 rounded-lg p-4 text-sm text-stone-600">
                This ingredient has no active pack sizes. Add a pack size in Ingredients first.
              </div>
            ) : (
              <>
                <div>
                  <label
                    htmlFor="cost-pack-select"
                    className="block text-sm font-medium text-stone-700 mb-1.5"
                  >
                    Pack size
                  </label>
                  <select
                    id="cost-pack-select"
                    value={selectedUnitId}
                    onChange={(e) => setSelectedUnitId(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
                  >
                    {modalPacks.map((unit) => (
                      <option key={unit.id} value={unit.id}>
                        {unit.unit_name} ({formatQuantityWithUnit(unit.factor_to_base, selectedItem.base_unit)})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="cost-purchase-price"
                    className="block text-sm font-medium text-stone-700 mb-1.5"
                  >
                    Purchase price ({currencyCode})
                  </label>
                  <div className="relative">
                    <Coins
                      className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      id="cost-purchase-price"
                      type="text"
                      inputMode="decimal"
                      required
                      value={purchasePrice}
                      onChange={(e) => setPurchasePrice(e.target.value)}
                      placeholder="0.00"
                      className="w-full min-h-[44px] pl-10 pr-3.5 py-2 text-sm font-mono bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
                    />
                  </div>
                </div>
              </>
            )}

            <div className="pt-2 flex flex-col-reverse sm:flex-row justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                className="min-h-[44px] px-4 py-2 text-sm font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || modalPacks.length === 0}
                className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-emerald-800 text-white hover:bg-emerald-900 disabled:opacity-60"
              >
                {saving ? 'Saving...' : 'Save cost'}
              </button>
            </div>
          </form>
        )}
      </SheetModal>

      {/* Costing Detail Modal (tapped row in Margin report) */}
      <SheetModal
        open={detailDish !== null}
        onClose={() => setDetailDish(null)}
        title={detailDish ? `Costing — ${detailDish.name}` : 'Costing detail'}
        subtitle="Approved recipe cost and margin breakdown."
        maxWidthClass="sm:max-w-2xl"
      >
        {detailDish && (
          <div className="space-y-4">
            {detailLoading ? (
              <LoadingRows rows={4} />
            ) : detailError ? (
              <ErrorBanner
                message={detailError}
                onRetry={() => void openDishCostingDetail(detailDish)}
              />
            ) : detailCosting ? (
              <>
                {!detailCosting.complete && (
                  <div className="rounded-lg bg-amber-50 border border-amber-200 px-3.5 py-3 text-xs sm:text-sm text-amber-950 space-y-1.5">
                    <div className="flex items-center gap-2 font-semibold">
                      <AlertTriangle className="w-4 h-4 text-amber-800 shrink-0" aria-hidden="true" />
                      <span>Cost can&apos;t be calculated yet</span>
                    </div>
                    {detailCosting.missing && detailCosting.missing.length > 0 && (
                      <ul className="list-disc pl-5 space-y-0.5 text-xs text-amber-900">
                        {detailCosting.missing.map((m, idx) => (
                          <li key={idx}>{m}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {detailCosting.complete && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="rounded-lg border border-stone-200 bg-stone-50/60 p-3">
                      <div className="text-[11px] font-medium text-stone-500">Total cost</div>
                      <div className="text-base font-mono font-semibold text-stone-900 mt-0.5">
                        {formatMoney(detailCosting.total_cost, currencyCode)}
                      </div>
                    </div>
                    <div className="rounded-lg border border-stone-200 bg-stone-50/60 p-3">
                      <div className="text-[11px] font-medium text-stone-500">Selling price</div>
                      <div className="text-base font-mono font-semibold text-stone-900 mt-0.5">
                        {formatMoney(detailCosting.price, currencyCode)}
                      </div>
                    </div>
                    <div
                      className={`rounded-lg border p-3 ${
                        detailCosting.below_target
                          ? 'border-red-200 bg-red-50/70'
                          : 'border-emerald-200 bg-emerald-50/60'
                      }`}
                    >
                      <div className="text-[11px] font-medium text-stone-600">
                        Margin (target{' '}
                        {detailCosting.target_margin_pct !== null &&
                        detailCosting.target_margin_pct !== undefined
                          ? formatPercent(detailCosting.target_margin_pct)
                          : '—'}
                        )
                      </div>
                      <div
                        className={`text-base font-mono font-semibold mt-0.5 ${
                          detailCosting.below_target ? 'text-red-800' : 'text-emerald-900'
                        }`}
                      >
                        {detailCosting.margin_pct !== null &&
                        detailCosting.margin_pct !== undefined
                          ? formatPercent(detailCosting.margin_pct)
                          : '—'}
                      </div>
                    </div>
                    <div className="rounded-lg border border-stone-200 bg-stone-50/60 p-3">
                      <div className="text-[11px] font-medium text-stone-500">Suggested price</div>
                      <div className="text-base font-mono font-semibold text-stone-900 mt-0.5">
                        {formatMoney(detailCosting.suggested_price, currencyCode)}
                      </div>
                    </div>
                  </div>
                )}

                {detailCosting.lines && detailCosting.lines.length > 0 && (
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
                        {detailCosting.lines.map((cLine) => (
                          <tr key={`${cLine.line_no}-${cLine.name}`}>
                            <td className="py-2 px-3 font-medium text-stone-900">{cLine.name}</td>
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

                <div className="pt-2 flex flex-col-reverse sm:flex-row justify-between gap-2.5">
                  <Link
                    to={`/recipes/dish/${encodeURIComponent(detailDish.menu_item_id)}`}
                    className="min-h-[44px] px-4 py-2 text-sm font-medium rounded-lg border border-stone-300 bg-white text-emerald-900 hover:bg-emerald-50 inline-flex items-center justify-center gap-1.5"
                  >
                    <span>Open recipe</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </Link>
                  <button
                    type="button"
                    onClick={() => setDetailDish(null)}
                    className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-stone-900 text-white hover:bg-stone-800"
                  >
                    Close
                  </button>
                </div>
              </>
            ) : null}
          </div>
        )}
      </SheetModal>

      {/* Set Target Margin Modal (Dish or Category) */}
      <SheetModal
        open={targetModalOpen}
        onClose={() => setTargetModalOpen(false)}
        title={`Set target — ${targetLabel}`}
        subtitle={
          targetScope === 'dish'
            ? 'Override the target margin % for this dish, or reset to use the category/business default.'
            : 'Override the target margin % for this menu category, or reset to use the business default.'
        }
      >
        <form onSubmit={(e) => void handleSaveTarget(e)} className="space-y-4">
          {targetFormError && <ErrorBanner message={targetFormError} />}

          <div>
            <label
              htmlFor="target-pct-input"
              className="block text-sm font-medium text-stone-700 mb-1.5"
            >
              Target margin (%)
            </label>
            <div className="relative">
              <Percent
                className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="target-pct-input"
                type="text"
                inputMode="decimal"
                required
                value={targetPct}
                onChange={(e) => setTargetPct(e.target.value)}
                placeholder="e.g. 65.00"
                className="w-full min-h-[44px] pl-10 pr-3.5 py-2 text-sm font-mono bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-800/20 focus:border-emerald-800"
              />
            </div>
            <p className="text-xs text-stone-500 mt-1">
              Enter a percentage between 0 and 99.99.
            </p>
          </div>

          <div className="pt-2 flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2.5">
            {targetHasExistingOverride ? (
              <button
                type="button"
                disabled={savingTarget}
                onClick={() => void handleUseDefaultTarget()}
                className="min-h-[44px] px-4 py-2 text-sm font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50 inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
              >
                <RotateCcw className="w-4 h-4" aria-hidden="true" />
                <span>Use default</span>
              </button>
            ) : (
              <span />
            )}

            <div className="flex flex-col-reverse sm:flex-row gap-2.5">
              <button
                type="button"
                onClick={() => setTargetModalOpen(false)}
                className="min-h-[44px] px-4 py-2 text-sm font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingTarget}
                className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-emerald-800 text-white hover:bg-emerald-900 disabled:opacity-60"
              >
                {savingTarget ? 'Saving...' : 'Save target'}
              </button>
            </div>
          </div>
        </form>
      </SheetModal>
    </div>
  );
}
