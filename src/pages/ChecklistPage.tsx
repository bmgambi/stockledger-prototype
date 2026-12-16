import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  RefreshCw,
} from 'lucide-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { EmptyState, ErrorBanner, LoadingRows } from '../components/StateViews';
import { useAuth } from '../lib/auth';
import { toFriendlyError } from '../lib/errors';
import { formatPercent } from '../lib/format';
import { getSupabaseClient } from '../lib/supabase';
import type { CompletenessCheckResult, CompletenessRecipeRef } from '../lib/types';

export function ChecklistPage() {
  const { organizationId, can } = useAuth();
  const navigate = useNavigate();

  const canViewCosts = can('costs.view');
  const [result, setResult] = useState<CompletenessCheckResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const runCheck = useCallback(async () => {
    if (!organizationId) {
      setError('No active business membership found.');
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const supabase = getSupabaseClient();
      const { data, error: rpcErr } = await supabase.rpc('run_completeness_check', {
        p_org: organizationId,
      });

      if (rpcErr) {
        setError(toFriendlyError(rpcErr, 'Could not run completeness check.'));
        return;
      }

      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        setError('Unexpected completeness check response.');
        return;
      }

      setResult(data as CompletenessCheckResult);
    } catch (err) {
      setError(toFriendlyError(err, 'Could not run completeness check.'));
    } finally {
      setLoading(false);
    }
  }, [organizationId]);

  useEffect(() => {
    void runCheck();
  }, [runCheck]);

  const hasKey = (key: keyof CompletenessCheckResult): boolean =>
    result !== null &&
    Object.prototype.hasOwnProperty.call(result, key) &&
    Array.isArray(result[key]);

  const countIssues = (): number => {
    if (!result) return 0;
    let total = 0;
    if (hasKey('dishes_without_approved_recipe')) {
      total += result.dishes_without_approved_recipe.length;
    }
    if (hasKey('dishes_missing_pos_code')) {
      total += result.dishes_missing_pos_code.length;
    }
    if (hasKey('dishes_missing_price')) {
      total += result.dishes_missing_price.length;
    }
    if (hasKey('duplicate_dish_names')) {
      total += result.duplicate_dish_names.length;
    }
    if (hasKey('recipes_in_draft') && result.recipes_in_draft) {
      total += result.recipes_in_draft.length;
    }
    if (hasKey('recipes_pending_approval') && result.recipes_pending_approval) {
      total += result.recipes_pending_approval.length;
    }
    if (hasKey('ad_hoc_dishes')) {
      total += result.ad_hoc_dishes.length;
    }
    if (canViewCosts && hasKey('ingredients_missing_cost') && result.ingredients_missing_cost) {
      total += result.ingredients_missing_cost.length;
    }
    if (
      canViewCosts &&
      hasKey('dishes_below_target_margin') &&
      result.dishes_below_target_margin
    ) {
      total += result.dishes_below_target_margin.length;
    }
    if (
      canViewCosts &&
      hasKey('dishes_cost_incomplete') &&
      result.dishes_cost_incomplete
    ) {
      total += result.dishes_cost_incomplete.length;
    }
    return total;
  };

  const totalItems = countIssues();
  const canOpenMenu = can('menu.view');
  const canOpenItems = can('items.view');

  const openDishInMenu = (dishId: string) => {
    if (!dishId) return;
    if (canOpenMenu) {
      navigate(`/menu?dish=${encodeURIComponent(dishId)}`);
    } else {
      navigate(`/recipes/dish/${encodeURIComponent(dishId)}`);
    }
  };

  const openRecipeRef = (row: CompletenessRecipeRef) => {
    if (row.kind === 'preparation' || !row.menu_item_id) {
      navigate(`/recipes/prep/${encodeURIComponent(row.recipe_id)}`);
      return;
    }
    openDishInMenu(row.menu_item_id);
  };

  const openIngredientInItems = (itemId: string) => {
    if (!itemId) return;
    if (canOpenItems) {
      navigate(`/ingredients?item=${encodeURIComponent(itemId)}`);
    } else if (canViewCosts) {
      navigate('/costs');
    }
  };

  const formatRecipeRefDetail = (row: CompletenessRecipeRef): string | undefined => {
    if (row.kind === 'preparation' || !row.menu_item_id) return 'Preparation';
    if (row.kind === 'combo') return 'Platter';
    return undefined;
  };

  return (
    <div className="space-y-5 max-w-4xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-stone-900">
            Checklist
          </h1>
          <p className="text-sm text-stone-500 mt-0.5">
            Completeness check across menu dishes, recipes, POS mapping, and costs.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void runCheck()}
          disabled={loading}
          className="min-h-[44px] px-4 py-2.5 rounded-lg bg-emerald-800 text-white text-sm font-medium hover:bg-emerald-900 active:scale-[0.99] inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-60"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>{loading ? 'Refreshing...' : 'Refresh'}</span>
        </button>
      </div>

      {loading ? (
        <LoadingRows rows={5} />
      ) : error ? (
        <ErrorBanner message={error} onRetry={() => void runCheck()} />
      ) : !result ? (
        <EmptyState
          title="No checklist results"
          description="Refresh to check menu and recipe readiness."
        />
      ) : (
        <div className="space-y-4">
          {/* Overall Banner */}
          <div
            className={`rounded-xl border px-4 py-3.5 flex items-center gap-3 ${
              totalItems === 0
                ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                : 'bg-amber-50 border-amber-200 text-amber-950'
            }`}
          >
            {totalItems === 0 ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" aria-hidden="true" />
            ) : (
              <ClipboardCheck className="w-5 h-5 text-amber-800 shrink-0" aria-hidden="true" />
            )}
            <p className="text-sm font-semibold">
              {totalItems === 0
                ? 'Everything is complete'
                : `${totalItems} ${totalItems === 1 ? 'thing needs' : 'things need'} attention`}
            </p>
          </div>

          {/* Dishes without an approved recipe (always present) */}
          {hasKey('dishes_without_approved_recipe') && (
            <ChecklistSection
              title="Dishes without an approved recipe"
              count={result.dishes_without_approved_recipe.length}
            >
              {result.dishes_without_approved_recipe.map((row) => (
                <ChecklistRow
                  key={row.id}
                  label={row.name}
                  onOpen={() => openDishInMenu(row.id)}
                />
              ))}
            </ChecklistSection>
          )}

          {/* Dishes missing a POS code (always present) */}
          {hasKey('dishes_missing_pos_code') && (
            <ChecklistSection
              title="Dishes missing a POS code"
              count={result.dishes_missing_pos_code.length}
            >
              {result.dishes_missing_pos_code.map((row) => (
                <ChecklistRow
                  key={row.id}
                  label={row.name}
                  onOpen={() => openDishInMenu(row.id)}
                />
              ))}
            </ChecklistSection>
          )}

          {/* Dishes missing a selling price (always present) */}
          {hasKey('dishes_missing_price') && (
            <ChecklistSection
              title="Dishes missing a selling price"
              count={result.dishes_missing_price.length}
            >
              {result.dishes_missing_price.map((row) => (
                <ChecklistRow
                  key={row.id}
                  label={row.name}
                  onOpen={() => openDishInMenu(row.id)}
                />
              ))}
            </ChecklistSection>
          )}

          {/* Duplicate dish names (always present) */}
          {hasKey('duplicate_dish_names') && (
            <ChecklistSection
              title="Duplicate dish names"
              count={result.duplicate_dish_names.length}
            >
              {result.duplicate_dish_names.map((row) => (
                <ChecklistRow
                  key={row.name}
                  label={row.name}
                  detail={`${row.count} dishes`}
                  onOpen={row.ids[0] ? () => openDishInMenu(row.ids[0]) : undefined}
                />
              ))}
            </ChecklistSection>
          )}

          {/* Recipes still in draft (only present if user can edit or approve recipes) */}
          {hasKey('recipes_in_draft') && result.recipes_in_draft && (
            <ChecklistSection
              title="Recipes still in draft"
              count={result.recipes_in_draft.length}
            >
              {result.recipes_in_draft.map((row) => (
                <ChecklistRow
                  key={row.version_id}
                  label={row.name}
                  detail={formatRecipeRefDetail(row)}
                  onOpen={() => openRecipeRef(row)}
                />
              ))}
            </ChecklistSection>
          )}

          {/* Recipes waiting for approval (only present if user can edit or approve recipes) */}
          {hasKey('recipes_pending_approval') && result.recipes_pending_approval && (
            <ChecklistSection
              title="Recipes waiting for approval"
              count={result.recipes_pending_approval.length}
            >
              {result.recipes_pending_approval.map((row) => (
                <ChecklistRow
                  key={row.version_id}
                  label={row.name}
                  detail={formatRecipeRefDetail(row)}
                  onOpen={() => openRecipeRef(row)}
                />
              ))}
            </ChecklistSection>
          )}

          {/* Daily specials not yet mapped (always present: ad_hoc_dishes) */}
          {hasKey('ad_hoc_dishes') && (
            <ChecklistSection
              title="Daily specials not yet mapped"
              count={result.ad_hoc_dishes.length}
            >
              {result.ad_hoc_dishes.map((row) => (
                <ChecklistRow
                  key={row.id}
                  label={row.name}
                  onOpen={() => openDishInMenu(row.id)}
                />
              ))}
            </ChecklistSection>
          )}

          {/* Ingredients missing a cost (only present if user has costs.view) */}
          {canViewCosts &&
            hasKey('ingredients_missing_cost') &&
            result.ingredients_missing_cost && (
              <ChecklistSection
                title="Ingredients missing a cost"
                count={result.ingredients_missing_cost.length}
              >
                {result.ingredients_missing_cost.map((row) => (
                  <ChecklistRow
                    key={row.id}
                    label={row.name}
                    onOpen={() => openIngredientInItems(row.id)}
                  />
                ))}
              </ChecklistSection>
            )}

          {/* Dishes below target margin (only present if user has costs.view) */}
          {canViewCosts &&
            hasKey('dishes_below_target_margin') &&
            result.dishes_below_target_margin && (
              <ChecklistSection
                title="Dishes below target margin"
                count={result.dishes_below_target_margin.length}
              >
                {result.dishes_below_target_margin.map((row) => (
                  <ChecklistRow
                    key={row.id}
                    label={row.name}
                    detail={`${formatPercent(row.margin_pct)} vs ${formatPercent(row.target_margin_pct)} target`}
                    onOpen={() => openDishInMenu(row.id)}
                  />
                ))}
              </ChecklistSection>
            )}

          {/* Dishes with incomplete costs (only present if user has costs.view) */}
          {canViewCosts &&
            hasKey('dishes_cost_incomplete') &&
            result.dishes_cost_incomplete && (
              <ChecklistSection
                title="Dishes with incomplete costs"
                count={result.dishes_cost_incomplete.length}
              >
                {result.dishes_cost_incomplete.map((row) => (
                  <ChecklistRow
                    key={row.id}
                    label={row.name}
                    detail={
                      row.missing.length > 0
                        ? `Missing: ${row.missing.join(', ')}`
                        : 'Incomplete cost'
                    }
                    onOpen={() => openDishInMenu(row.id)}
                  />
                ))}
              </ChecklistSection>
            )}
        </div>
      )}
    </div>
  );
}

function ChecklistSection({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children: ReactNode;
}) {
  return (
    <section className="bg-white border border-stone-200 rounded-xl overflow-hidden">
      <div className="px-4 py-3.5 bg-stone-50/70 border-b border-stone-100 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-stone-900">{title}</h2>
        <span
          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-mono font-semibold border shrink-0 ${
            count === 0
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : 'bg-amber-50 text-amber-900 border-amber-200'
          }`}
        >
          {count === 0 ? (
            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
          ) : (
            <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          <span>{count}</span>
        </span>
      </div>

      {count === 0 ? (
        <div className="px-4 py-3 flex items-center gap-2 text-xs font-medium text-emerald-800">
          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
          <span>All good</span>
        </div>
      ) : (
        <ul className="divide-y divide-stone-100">{children}</ul>
      )}
    </section>
  );
}

function ChecklistRow({
  label,
  detail,
  onOpen,
}: {
  label: string;
  detail?: string;
  onOpen?: () => void;
}) {
  return (
    <li className="px-4 py-2.5 flex items-center justify-between gap-3">
      {onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          className="w-full text-left flex items-center justify-between gap-3 group min-h-[36px]"
        >
          <span className="min-w-0">
            <span className="text-sm font-medium text-stone-900 group-hover:text-emerald-800 group-hover:underline">
              {label}
            </span>
            {detail && (
              <span className="ml-2 text-xs font-mono text-stone-500">{detail}</span>
            )}
          </span>
          <ArrowRight
            className="w-4 h-4 text-stone-400 group-hover:text-emerald-800 shrink-0 transition-colors"
            aria-hidden="true"
          />
        </button>
      ) : (
        <div className="min-w-0">
          <span className="text-sm font-medium text-stone-900">{label}</span>
          {detail && <span className="ml-2 text-xs font-mono text-stone-500">{detail}</span>}
        </div>
      )}
    </li>
  );
}
