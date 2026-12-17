export const ITEM_CATEGORIES = [
  'Meat',
  'Poultry',
  'Fish',
  'Vegetables',
  'Fruit',
  'Dairy & Eggs',
  'Grains & Flour',
  'Oils',
  'Spices & Sauces',
  'Other',
] as const;

export type ItemCategory = (typeof ITEM_CATEGORIES)[number];

export const BASE_UNITS = ['g', 'ml', 'pcs'] as const;
export type BaseUnit = (typeof BASE_UNITS)[number];

export const ROLE_NAMES = [
  'owner',
  'admin',
  'head_chef',
  'storekeeper',
  'chef',
  'viewer',
] as const;

export type RoleName = (typeof ROLE_NAMES)[number];

export type ExportType =
  | 'kitchen_menu_index_pdf'
  | 'blank_count_sheet_pdf'
  | 'ingredients_master_csv'
  | 'recipe_breakdown_csv';

export type ExportFormat = 'pdf' | 'csv';

export type ImportType = 'ingredients' | 'dishes_recipes';

export type ImportJobStatus = 'validated' | 'failed' | 'committed';

export interface ImportValidationError {
  row: number;
  column: string;
  message: string;
}

export interface IngredientsImportSummary {
  ingredients: number;
  pack_sizes: number;
}

export interface DishesImportSummary {
  dishes: number;
  recipe_lines: number;
  new_categories: string[];
}

export interface ValidateImportResponse {
  job_id: string;
  status: 'validated' | 'failed';
  row_count: number;
  error_count: number;
  truncated?: boolean;
  errors: ImportValidationError[];
  summary?: IngredientsImportSummary | DishesImportSummary | null;
}

export interface CommitImportResponse {
  ingredients?: number;
  pack_sizes?: number;
  dishes?: number;
  recipe_lines?: number;
  new_categories?: number | string[];
}

export interface ImportJobRow {
  id: string;
  import_type: ImportType;
  status: ImportJobStatus;
  row_count: number;
  error_count: number;
  created_at: string;
  committed_at: string | null;
}

export interface MembershipRow {
  organization_id: string;
  role: RoleName;
  active: boolean;
}

export interface RolePermissionRow {
  permission_key: string;
}

export interface OrgSettings {
  business_name: string;
  currency_code: string;
  timezone: string;
  required_margin_pct?: number | null;
  price_rounding?: number | null;
  business_day_cutoff_hour: number;
  require_mfa_for_admins?: boolean;
}

export interface ItemRow {
  id: string;
  organization_id: string;
  name: string;
  category: ItemCategory;
  item_type: 'ingredient';
  base_unit: BaseUnit;
  yield_pct: number;
  supplier: string | null;
  active: boolean;
}

export interface ItemUnitRow {
  id: string;
  organization_id: string;
  item_id: string;
  unit_name: string;
  factor_to_base: number;
  active: boolean;
}

export interface MenuCategoryRow {
  id: string;
  organization_id: string;
  name: string;
  sort_order: number;
  active: boolean;
}

export interface MenuItemViewRow {
  id: string;
  organization_id: string;
  category_id: string | null;
  name: string;
  portion_label: string | null;
  pos_code: string | null;
  is_ad_hoc: boolean;
  allergens: string[] | null;
  notes: string | null;
  active: boolean;
  current_price: number | null;
}

export type RecipeKind = 'dish' | 'preparation' | 'combo';

export interface RecipeRow {
  id: string;
  organization_id: string;
  kind: RecipeKind;
  menu_item_id: string | null;
  name: string;
  yield_qty: number | null;
  yield_unit: BaseUnit | null;
  active: boolean;
}

export type RecipeVersionStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'rejected'
  | 'superseded';

export interface RecipeVersionRow {
  id: string;
  recipe_id: string;
  version_no: number;
  status: RecipeVersionStatus;
  rejection_reason: string | null;
  submitted_at: string | null;
  decided_at: string | null;
  created_at: string;
}

export type RecipeLineType = 'ingredient' | 'preparation' | 'component_dish';

export interface RecipeLineRow {
  id: string;
  recipe_version_id: string;
  line_no: number;
  line_type: RecipeLineType;
  item_id: string | null;
  preparation_recipe_id: string | null;
  component_menu_item_id: string | null;
  quantity_base: number;
  notes: string | null;
}

export type RecipeLineInput =
  | {
      line_type: 'ingredient';
      item_id: string;
      quantity_base: number;
      notes: string | null;
    }
  | {
      line_type: 'preparation';
      preparation_recipe_id: string;
      quantity_base: number;
      notes: string | null;
    }
  | {
      line_type: 'component_dish';
      component_menu_item_id: string;
      quantity_base: number;
      notes: string | null;
    };

export interface ItemCostRow {
  item_id: string;
  unit_cost_base: number;
  usable_cost_base: number;
  effective_from: string;
}

export interface RecipeCostingLine {
  line_no: number;
  line_type: RecipeLineType;
  name: string;
  quantity_base: number;
  unit: string;
  line_cost: number | null;
}

export interface RecipeCostingResult {
  version_id: string;
  recipe_id: string;
  kind: RecipeKind;
  name: string;
  status: RecipeVersionStatus;
  complete: boolean;
  missing: string[];
  lines: RecipeCostingLine[];
  total_cost: number | null;
  yield_qty?: number | null;
  yield_unit?: BaseUnit | null;
  cost_per_yield_unit?: number | null;
  price?: number | null;
  margin_pct?: number | null;
  target_margin_pct?: number | null;
  below_target?: boolean | null;
  suggested_price?: number | null;
}

export interface MarginReportDish {
  menu_item_id: string;
  name: string;
  kind: 'dish' | 'combo';
  version_id: string;
  complete: boolean;
  missing: string[];
  total_cost: number | null;
  price: number | null;
  margin_pct: number | null;
  target_margin_pct: number | null;
  below_target: boolean | null;
  suggested_price: number | null;
}

export interface MarginReportResult {
  generated_at: string;
  dishes: MarginReportDish[];
}

export interface MarginOverrideRow {
  id: string;
  organization_id: string;
  menu_item_id: string | null;
  category_id: string | null;
  required_margin_pct: number;
  updated_at?: string;
}

export interface CompletenessNamedRef {
  id: string;
  name: string;
}

export interface CompletenessDuplicateDish {
  name: string;
  count: number;
  ids: string[];
}

export interface CompletenessRecipeRef {
  version_id: string;
  recipe_id: string;
  menu_item_id: string | null;
  kind?: RecipeKind;
  name: string;
}

export interface CompletenessBelowMarginRef {
  id: string;
  name: string;
  margin_pct: number;
  target_margin_pct: number;
}

export interface CompletenessCostIncompleteRef {
  id: string;
  name: string;
  missing: string[];
}

export interface CompletenessCheckResult {
  dishes_without_approved_recipe: CompletenessNamedRef[];
  dishes_missing_pos_code: CompletenessNamedRef[];
  dishes_missing_price: CompletenessNamedRef[];
  duplicate_dish_names: CompletenessDuplicateDish[];
  ad_hoc_dishes: CompletenessNamedRef[];
  recipes_in_draft?: CompletenessRecipeRef[];
  recipes_pending_approval?: CompletenessRecipeRef[];
  ingredients_missing_cost?: CompletenessNamedRef[];
  dishes_below_target_margin?: CompletenessBelowMarginRef[];
  dishes_cost_incomplete?: CompletenessCostIncompleteRef[];
}

export interface TeamMemberRow {
  user_id: string;
  email: string;
  role: RoleName;
  active: boolean;
  invited_by: string | null;
  created_at: string;
  last_sign_in_at: string | null;
}

export interface InviteUserResponse {
  user_id: string;
  email: string;
  role: RoleName;
}

export interface ResetPasswordResponse {
  user_id: string;
}

export interface AuditLogRow {
  id: string;
  created_at: string;
  actor_user_id: string | null;
  actor_email: string | null;
  action: string;
  entity_table: string | null;
  entity_id: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

export interface ExportLogRow {
  id: string;
  created_at: string;
  user_id: string | null;
  user_email: string | null;
  export_type: string;
  scope: string;
  format: string;
  include_costs: boolean;
}
