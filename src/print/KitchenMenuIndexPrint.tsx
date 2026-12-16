import {
  formatMoney,
  formatQuantityNumber,
  formatQuantityWithUnit,
  formatTimestamp,
} from '../lib/format';
import type {
  ItemRow,
  MenuCategoryRow,
  MenuItemViewRow,
  RecipeLineRow,
  RecipeRow,
  RecipeVersionRow,
} from '../lib/types';

export interface KitchenMenuIndexPrintProps {
  businessName: string;
  currencyCode: string;
  timezone?: string;
  generatedAtIso: string;
  showSellingPrices: boolean;
  includeDishesWithoutRecipes: boolean;
  includeUnapprovedDrafts: boolean;
  categories: MenuCategoryRow[];
  dishes: MenuItemViewRow[];
  recipes: RecipeRow[];
  approvedVersionByRecipeId: Map<string, RecipeVersionRow>;
  draftOrPendingVersionByRecipeId: Map<string, RecipeVersionRow>;
  linesByVersionId: Map<string, RecipeLineRow[]>;
  itemById: Map<string, ItemRow>;
  prepById: Map<string, RecipeRow>;
  dishById: Map<string, MenuItemViewRow>;
}

export function KitchenMenuIndexPrint({
  businessName,
  currencyCode,
  timezone,
  generatedAtIso,
  showSellingPrices,
  includeDishesWithoutRecipes,
  includeUnapprovedDrafts,
  categories,
  dishes,
  recipes,
  approvedVersionByRecipeId,
  draftOrPendingVersionByRecipeId,
  linesByVersionId,
  itemById,
  prepById,
  dishById,
}: KitchenMenuIndexPrintProps) {
  const recipeByMenuId = new Map<string, RecipeRow>();
  for (const r of recipes) {
    if (r.menu_item_id && (r.kind === 'dish' || r.kind === 'combo')) {
      recipeByMenuId.set(r.menu_item_id, r);
    }
  }

  const resolvePrintableVersion = (
    recipe: RecipeRow | undefined,
  ): {
    recipe: RecipeRow | undefined;
    lines: RecipeLineRow[];
    isDraft: boolean;
    hasVersion: boolean;
  } => {
    if (!recipe) {
      return { recipe: undefined, lines: [], isDraft: false, hasVersion: false };
    }

    const approvedVer = approvedVersionByRecipeId.get(recipe.id);
    const draftOrPendingVer = draftOrPendingVersionByRecipeId.get(recipe.id);

    if (
      includeUnapprovedDrafts &&
      draftOrPendingVer &&
      (!approvedVer || draftOrPendingVer.version_no > approvedVer.version_no)
    ) {
      return {
        recipe,
        lines: linesByVersionId.get(draftOrPendingVer.id) ?? [],
        isDraft: true,
        hasVersion: true,
      };
    }

    if (approvedVer) {
      return {
        recipe,
        lines: linesByVersionId.get(approvedVer.id) ?? [],
        isDraft: false,
        hasVersion: true,
      };
    }

    return { recipe, lines: [], isDraft: false, hasVersion: false };
  };

  const getDishPrintRecipe = (dishId: string) =>
    resolvePrintableVersion(recipeByMenuId.get(dishId));

  const orderedCategories: Array<{ id: string | null; name: string }> = [
    ...categories
      .filter((c) => c.active)
      .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name))
      .map((c) => ({ id: c.id, name: c.name })),
    { id: null, name: 'Uncategorized' },
  ];

  const dishesByCatId = new Map<string | null, MenuItemViewRow[]>();
  const activeCatSet = new Set(categories.filter((c) => c.active).map((c) => c.id));

  for (const dish of dishes.filter((d) => d.active)) {
    const { lines } = getDishPrintRecipe(dish.id);
    if (!includeDishesWithoutRecipes && lines.length === 0) {
      continue;
    }
    const key = dish.category_id && activeCatSet.has(dish.category_id) ? dish.category_id : null;
    const list = dishesByCatId.get(key) ?? [];
    list.push(dish);
    dishesByCatId.set(key, list);
  }

  const visibleCategoryBlocks = orderedCategories.filter(
    (cat) => (dishesByCatId.get(cat.id) ?? []).length > 0,
  );

  const visiblePreparations = recipes
    .filter((r) => r.kind === 'preparation' && r.active)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((prep) => ({
      prep,
      ...resolvePrintableVersion(prep),
    }))
    .filter((entry) => entry.hasVersion && entry.lines.length > 0);

  const renderLinesTable = (lines: RecipeLineRow[]) => (
    <table className="w-full mt-2 text-xs border border-black">
      <thead>
        <tr className="border-b border-black bg-stone-100">
          <th className="py-1 px-2 text-left font-semibold border-r border-black">
            Item
          </th>
          <th className="py-1 px-2 text-right font-semibold border-r border-black w-28">
            Quantity
          </th>
          <th className="py-1 px-2 text-left font-semibold">
            Note
          </th>
        </tr>
      </thead>
      <tbody className="divide-y divide-stone-300">
        {lines.map((line) => {
          if (line.line_type === 'preparation') {
            const prep = line.preparation_recipe_id
              ? prepById.get(line.preparation_recipe_id)
              : undefined;
            const unit = prep?.yield_unit ?? 'g';
            const prepText = `${prep?.name ?? 'Unknown preparation'} — ${formatQuantityWithUnit(line.quantity_base, unit)}`;

            return (
              <tr key={line.id}>
                <td
                  colSpan={2}
                  className="py-1 px-2 text-black font-medium border-r border-stone-300"
                >
                  {prepText}
                </td>
                <td className="py-1 px-2 text-black">{line.notes || ''}</td>
              </tr>
            );
          }

          if (line.line_type === 'component_dish') {
            const compDish = line.component_menu_item_id
              ? dishById.get(line.component_menu_item_id)
              : undefined;
            const componentText = `${formatQuantityNumber(line.quantity_base)} × ${compDish?.name ?? 'Unknown dish'}`;

            return (
              <tr key={line.id}>
                <td
                  colSpan={2}
                  className="py-1 px-2 text-black font-medium border-r border-stone-300"
                >
                  {componentText}
                </td>
                <td className="py-1 px-2 text-black">{line.notes || ''}</td>
              </tr>
            );
          }

          const item = line.item_id ? itemById.get(line.item_id) : undefined;
          const label = item?.name ?? 'Unknown ingredient';
          const unit = item?.base_unit ?? 'g';

          return (
            <tr key={line.id}>
              <td className="py-1 px-2 text-black border-r border-stone-300">
                {label}
              </td>
              <td className="py-1 px-2 text-right font-mono tabular-nums text-black border-r border-stone-300">
                {formatQuantityWithUnit(line.quantity_base, unit)}
              </td>
              <td className="py-1 px-2 text-black">{line.notes || ''}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );

  return (
    <div className="print-document bg-white border border-stone-300 rounded-md p-6 sm:p-10 text-black shadow-xs max-w-[210mm] mx-auto">
      <div className="border-b-2 border-black pb-3 mb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-2">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider text-black">
            {businessName}
          </div>
          <h2 className="text-xl font-bold tracking-tight text-black mt-0.5">
            Kitchen Menu Index
          </h2>
        </div>
        <div className="text-xs font-mono text-black sm:text-right">
          Generated {formatTimestamp(generatedAtIso, timezone)}
        </div>
      </div>

      {visibleCategoryBlocks.length === 0 && visiblePreparations.length === 0 ? (
        <p className="text-sm text-black py-6">
          No dishes or preparations match the selected print options.
        </p>
      ) : (
        <div className="space-y-6">
          {visibleCategoryBlocks.map((cat, catIdx) => {
            const catDishes = (dishesByCatId.get(cat.id) ?? []).sort((a, b) =>
              a.name.localeCompare(b.name),
            );
            const startOnNewPage = catIdx > 0 && catDishes.length >= 6;

            return (
              <section
                key={cat.id ?? 'uncategorized'}
                className="print-category-section space-y-3"
                style={startOnNewPage ? { breakBefore: 'page', pageBreakBefore: 'always' } : undefined}
              >
                <h3 className="text-sm font-bold uppercase tracking-wide text-black border-b border-black pb-1">
                  {cat.name}
                </h3>

                <div className="divide-y divide-stone-400">
                  {catDishes.map((dish) => {
                    const { recipe, lines, isDraft, hasVersion } = getDishPrintRecipe(dish.id);

                    return (
                      <div key={dish.id} className="print-dish-block py-3">
                        <div className="flex items-baseline justify-between gap-4">
                          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                            <span className="font-bold text-sm text-black">
                              {dish.name}
                            </span>
                            {recipe?.kind === 'combo' && (
                              <span className="inline-block px-1.5 py-0.5 text-[10px] font-mono font-bold uppercase tracking-wider border border-black text-black">
                                PLATTER
                              </span>
                            )}
                            {isDraft && (
                              <span className="inline-block px-1.5 py-0.5 text-[10px] font-mono font-bold uppercase tracking-wider border border-black text-black">
                                DRAFT
                              </span>
                            )}
                            {dish.portion_label && (
                              <span className="text-xs text-black">
                                ({dish.portion_label})
                              </span>
                            )}
                            {dish.pos_code && (
                              <span className="text-xs font-mono text-black">
                                [{dish.pos_code}]
                              </span>
                            )}
                          </div>

                          {showSellingPrices && (
                            <div className="font-mono tabular-nums text-sm font-semibold text-black shrink-0">
                              {formatMoney(dish.current_price, currencyCode)}
                            </div>
                          )}
                        </div>

                        {dish.allergens && dish.allergens.length > 0 && (
                          <div className="text-xs text-black mt-1">
                            <strong>Allergens:</strong> {dish.allergens.join(', ')}
                          </div>
                        )}

                        {hasVersion && lines.length > 0 ? (
                          renderLinesTable(lines)
                        ) : (
                          <p className="text-xs text-black mt-1 italic">
                            Recipe awaiting approval
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}

          {visiblePreparations.length > 0 && (
            <section
              className="print-category-section space-y-3 pt-2"
              style={
                visibleCategoryBlocks.length > 0
                  ? { breakBefore: 'page', pageBreakBefore: 'always' }
                  : undefined
              }
            >
              <h3 className="text-sm font-bold uppercase tracking-wide text-black border-b border-black pb-1">
                Preparations
              </h3>

              <div className="divide-y divide-stone-400">
                {visiblePreparations.map(({ prep, lines, isDraft }) => (
                  <div key={prep.id} className="print-dish-block py-3">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                      <span className="font-bold text-sm text-black">
                        {prep.name}
                      </span>
                      {isDraft && (
                        <span className="inline-block px-1.5 py-0.5 text-[10px] font-mono font-bold uppercase tracking-wider border border-black text-black">
                          DRAFT
                        </span>
                      )}
                      {prep.yield_qty !== null && prep.yield_qty !== undefined && prep.yield_unit && (
                        <span className="text-xs font-mono text-black">
                          (makes {formatQuantityWithUnit(prep.yield_qty, prep.yield_unit)})
                        </span>
                      )}
                    </div>

                    {renderLinesTable(lines)}
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
