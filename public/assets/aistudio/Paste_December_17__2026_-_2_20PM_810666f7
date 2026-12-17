# StockLedger — CONTRACT.md (Module 1: `menu_core`)

Version: 1.6 · Status: Locked for Module 1 build
This file is the single source of truth for table names, columns, permission keys and RPC signatures.
**Rule for humans and AI tools:** if code and this file disagree, this file wins. To change anything here, edit this file first, in its own commit, then change the code.

---

## 1. Global conventions

| Topic | Rule |
|---|---|
| Primary keys | `id uuid primary key default gen_random_uuid()` |
| Tenant column | Every business table has `organization_id uuid not null references organizations(id)` and a nullable `branch_id uuid` |
| Timestamps | `created_at timestamptz not null default now()`; mutable tables also have `updated_at timestamptz` |
| Quantities | `numeric(14,3)` in base units (`g`, `ml`, `pcs`) |
| Unit costs | `numeric(18,6)` per base unit |
| Money | `numeric(14,2)` |
| Percentages | `numeric(5,2)` (e.g. `60.00`) |
| Deletes | Never hard-delete master data. Use `active boolean not null default true` |
| Append-only tables | `item_costs`, `menu_item_prices`, `audit_log`, `export_log` — no UPDATE or DELETE (enforced by trigger and no RLS policy for them) |
| RLS | Enabled on every table. Default deny. Access only through `has_permission()` |
| Frontend math | `decimal.js` only. Never native JS floats for quantities, costs or money |
| Naming | Tables and columns `snake_case`; permission keys `domain.action` |

---

## 2. Enums and fixed values

**role_key:** `owner`, `admin`, `head_chef`, `storekeeper`, `chef`, `viewer`

**base_unit:** `g`, `ml`, `pcs`

**item_type:** `ingredient` (Module 1), `beverage` (reserved for Module 6)

**item category:** Meat, Poultry, Fish, Vegetables, Fruit, Dairy & Eggs, Grains & Flour, Oils, Spices & Sauces, Other

**recipe kind:** `dish`, `preparation`, `combo`

**recipe version status:** `draft`, `pending_approval`, `approved`, `rejected`, `superseded`

**recipe line type:** `ingredient`, `preparation`, `component_dish`

**module keys:** `menu_core`, `stock_core`, `counts_variance`, `pos_deduction`, `waste_ops`, `bar_utensils`

**export_type:** `kitchen_menu_index_pdf`, `blank_count_sheet_pdf`, `recipe_breakdown_csv`, `ingredients_master_csv`

**import_type:** `ingredients`, `dishes_recipes`

---

## 3. Tables

### 3.1 Access, settings and audit

**organizations**
`id`, `name text not null`, `active boolean default true`, `created_at`

**org_modules** — PK `(organization_id, module_key)`
`organization_id`, `module_key text not null`, `enabled boolean not null default false`, `enabled_at timestamptz`
Seed on org creation: `menu_core = true`, all others `false`.

**org_settings** — PK `organization_id` (one row per org)
- `business_name text not null`
- `currency_code text not null default 'KES'`
- `timezone text not null default 'Africa/Nairobi'`
- `required_margin_pct numeric(5,2) not null default 60.00` (check 0–99.99)
- `price_rounding numeric(10,2) not null default 10.00` (check > 0)
- `business_day_cutoff_hour smallint not null default 4` (check 0–23)
- `require_mfa_for_admins boolean not null default true`
- `updated_at`, `updated_by uuid`
- **Access:** no direct table access for any app role. Read with `get_org_settings()` (margin target and rounding step come back null without `costs.view`); write with `update_org_settings()`.

**memberships** — unique `(organization_id, user_id)`
`id`, `organization_id`, `user_id uuid references auth.users(id)`, `role role_key not null`, `active boolean default true`, `invited_by uuid`, `created_at`
Trigger: block removing, deactivating or demoting the last active `owner` of an org.

**role_permissions** — PK `(organization_id, role, permission_key)`
`organization_id`, `role role_key`, `permission_key text`
Seeded per organization from the matrix in section 4.

**audit_log** (append-only)
`id`, `organization_id`, `actor_user_id uuid`, `action text` (e.g. `recipe.approve`), `entity_table text`, `entity_id uuid`, `before jsonb`, `after jsonb`, `created_at`

**export_log** (append-only)
`id`, `organization_id`, `user_id uuid`, `export_type text`, `scope text`, `format text` (`pdf` or `csv`), `include_costs boolean not null`, `created_at`

### 3.2 Ingredients

**items** — unique `(organization_id, lower(name))`; also unique `(id, organization_id)` so child tables can enforce same-tenant links; `name` must have no leading/trailing spaces
- `id`, `organization_id`, `branch_id`
- `name text not null`
- `category text not null` (see section 2)
- `item_type text not null default 'ingredient'`
- `base_unit text not null` (`g`, `ml`, `pcs`)
- `yield_pct numeric(5,2) not null default 100.00` (check 1.00–100.00)
- `supplier text`
- `active boolean not null default true`
- `created_at`, `updated_at`
Rule: cannot set `active = false` while the item is used in any recipe line of a non-superseded version (enforced from migration 0003, when recipe lines exist).
Rule: `base_unit` cannot change once any pack unit exists for the item.

**item_units** (purchase pack conversions)
`id`, `organization_id`, `item_id`, `unit_name text not null` (e.g. "50 kg sack"), `factor_to_base numeric(14,3) not null` (check > 0; 50 kg sack = 50000), `active boolean default true`

**item_costs** (append-only, costs.view only)
`id`, `organization_id`, `item_id`, `item_unit_id`, `purchase_price numeric(14,2) not null`, `pack_factor_to_base numeric(14,3) not null`, `unit_cost_base numeric(18,6) not null`, `effective_from timestamptz not null default now()`, `created_by`, `created_at`
- `unit_cost_base = purchase_price / pack_factor_to_base`
- Usable cost per base unit (calculated, not stored) = `unit_cost_base / (yield_pct / 100)`
- Current cost = latest row by `effective_from` for the item.

### 3.3 Menu

**menu_categories**
`id`, `organization_id`, `name`, `sort_order int default 0`, `active`

**menu_items**
- `id`, `organization_id`, `branch_id`, `category_id`
- `name text not null`, `portion_label text`
- `pos_code text` — unique per org (case-insensitive) among rows where not null
- `is_ad_hoc boolean not null default false`
- `allergens text[] default '{}'`, `notes text`
- `active`, `created_at`, `updated_at`

**menu_item_aliases** — unique `(organization_id, lower(alias))`
`id`, `organization_id`, `menu_item_id`, `alias text not null`

**v_menu_items** (view, `security_invoker`) — dishes plus `current_price` (latest row of `menu_item_prices`). Use it for lists and printing.

**menu_item_prices** (append-only)
`id`, `organization_id`, `menu_item_id`, `price numeric(14,2) not null` (check >= 0), `effective_from timestamptz default now()`, `created_by`

### 3.4 Recipes

**recipes**
- `id`, `organization_id`
- `kind text not null` (`dish`, `preparation`, `combo`)
- `menu_item_id uuid` — required for `dish` and `combo`; null allowed for `preparation`
- `name text not null` (preparation name, e.g. "Stew Base", "Staff Lunch Batch")
- `yield_qty numeric(14,3)` and `yield_unit text` — used by `preparation` (e.g. 35 pcs)
- `active`, `created_at`
- One recipe per menu item (unique on `menu_item_id`).
- A `preparation` must have `yield_qty > 0` and `yield_unit` in (`g`, `ml`, `pcs`); preparation names are unique per organization (case-insensitive). A bulk staff meal is a preparation (e.g. Staff Lunch Batch, yield 35 pcs).

**recipe_versions**
`id`, `organization_id`, `recipe_id`, `version_no int not null`, `status text not null default 'draft'`, `created_by`, `submitted_by`, `submitted_at`, `decided_by`, `decided_at`, `rejection_reason text`, `created_at`
- unique `(recipe_id, version_no)`
- partial unique index: only one row per `recipe_id` where `status = 'approved'`
- Trigger: rows with `status in ('approved','superseded')` are immutable except the `approved → superseded` transition.
- Trigger: `decided_by` must differ from `created_by` and `submitted_by` (no self-approval).
- `rejection_reason` required when status becomes `rejected`.
- Migration 0003 ships the table, the one-approved index and the draft-only line lock. Migration 0004 ships the status-transition trigger (allowed moves only: draft → pending_approval → approved | rejected, approved → superseded), the no-self-approval rule, the no-delete rule, and the submit/approve/reject functions.

**recipe_lines**
- `id`, `organization_id`, `recipe_version_id`, `line_no int`
- `line_type text not null` (`ingredient`, `preparation`, `component_dish`)
- `item_id uuid` (for `ingredient`)
- `preparation_recipe_id uuid` (for `preparation`)
- `component_menu_item_id uuid` (for `component_dish`, used by combos)
- `quantity_base numeric(14,3) not null` (check > 0; for `component_dish` it means number of portions)
- `notes text`
- Check: exactly one of the three reference columns is set, matching `line_type`.
- Line types by recipe kind: `dish` and `preparation` accept `ingredient` and `preparation` lines; `combo` (platter) accepts `ingredient` and `component_dish` lines only. A component dish must be a dish whose recipe kind is `dish` (platters cannot nest).
- Meaning of `quantity_base`: for `ingredient` the amount in the ingredient's base unit; for `preparation` the amount in that preparation's yield unit; for `component_dish` the number of portions.
- Trigger (0005): cycle detection — a preparation may not contain itself directly or indirectly (draft, pending and approved versions all count).
- Lines of a version that is not `draft` cannot be inserted, updated or deleted.

### 3.5 Margin overrides (costs.view only)

**margin_overrides** — exactly one of `menu_item_id` or `category_id` is set; unique per dish and per category
`id`, `organization_id`, `menu_item_id`, `category_id`, `required_margin_pct numeric(5,2)` (0–99.99), `updated_by`, `updated_at`
Target margin for a dish = dish override, else its category override, else `org_settings.required_margin_pct`. Read with `costs.view`; written only by `set_margin_override()`.

### 3.6 Import

**import_jobs**
`id`, `organization_id`, `import_type text`, `status text` (`validated`, `failed`, `committed`), `row_count int`, `error_count int`, `errors jsonb` (first 1000 errors), `payload jsonb` (the submitted rows), `created_by`, `created_at`, `committed_at`
Readable with `import.run`; written only by `validate_import()` and `commit_import()`.

**Import file formats** (the browser parses the CSV and sends rows as JSON objects with text values; at most 2000 rows):
- `ingredients` keys: `name, category, base_unit, yield_pct, supplier, pack_name, pack_size`. One row per ingredient, optionally with one pack size (both `pack_name` and `pack_size`, in base units, or neither). Blank `yield_pct` = 100. Category matching is case-insensitive.
- `dishes_recipes` keys: `category, dish, portion, pos_code, price, allergens, ingredient, quantity, unit, notes`. One row per recipe line; the dish name is repeated on every row; dish-level fields go on the first row of a dish (later rows leave them empty or repeat the same value). `allergens` are separated by `;`. `unit` is one of `g, kg, ml, l, pcs` and must match the ingredient's base unit dimension (kg and l are converted to g and ml). A dish row with no ingredient creates a dish without a recipe.
- Import only creates: an existing ingredient name, dish name or POS code is an error. Ingredients must exist before the dishes that use them. Unknown menu categories are created. Imported recipes are drafts created by the importing user.
- Numbers use a dot for decimals, no thousands separators.

---

## 4. Permission keys and role matrix

Y = allowed. Seeded into `role_permissions` for every new organization.

| Permission key | owner | admin | head_chef | storekeeper | chef | viewer |
|---|---|---|---|---|---|---|
| users.manage | Y | | | | | |
| settings.manage | Y | Y | | | | |
| items.view | Y | Y | Y | Y | Y | Y |
| items.edit | Y | Y | Y | | | |
| items.cost.edit | Y | Y | | | | |
| menu.view | Y | Y | Y | Y | Y | Y |
| menu.edit | Y | Y | Y | | | |
| recipes.view | Y | Y | Y | | Y | Y |
| recipes.edit | Y | Y | Y | | | |
| recipes.approve | Y | Y | | | | |
| costs.view | Y | Y | | | | |
| import.run | Y | Y | | | | |
| export.kitchen | Y | Y | Y | Y | Y | |
| export.full | Y | Y | | | | |
| audit.view | Y | | | | | |

**Dependency rules**
- `items.cost.edit`, `export.full` and `import.run` (for cost columns) only work if the user also has `costs.view`.
- `recipes.view`: users without `recipes.edit` or `recipes.approve` see approved versions only.

**Seeded now, inactive until their module is enabled:**
`stock.receive`, `stock.issue`, `stock.count`, `stock.requisition`, `waste.log`, `staff_food.log`, `utensils.handover`

---

## 5. Cost masking (database-enforced)

1. `item_costs`: SELECT policy requires `has_permission(organization_id, 'costs.view')`.
2. `menu_item_prices` stays readable with `menu.view` (selling price is not a cost).
3. No view or RPC may return `unit_cost_base`, recipe cost, margin or suggested price unless the caller has `costs.view`.
4. Non-cost views (`v_items`, `v_recipe_lines`) must never join cost tables.
5. Acceptance test: a `chef`, `storekeeper` and `viewer` session returns zero cost fields in every network response.

---

## 6. RPC and function signatures

All functions are `security definer`, set `search_path = public`, and check `has_permission()` first.

| Signature | Returns | Permission | Notes |
|---|---|---|---|
| `has_permission(p_org uuid, p_key text)` | `boolean` | any member | Core check used by every RLS policy |
| `current_org_ids()` | `setof uuid` | any member | Orgs where the caller has an active membership |
| `create_organization_with_owner(p_name text, p_owner_user_id uuid)` | `uuid` | service role only | Seeds settings, modules, role_permissions |
| `get_org_settings(p_org uuid)` | `setof org_settings` | any member | `required_margin_pct` and `price_rounding` are null unless caller has `costs.view` |
| `update_org_settings(p_org uuid, p_business_name text, p_currency_code text, p_timezone text, p_required_margin_pct numeric, p_price_rounding numeric, p_business_day_cutoff_hour integer, p_require_mfa_for_admins boolean)` | `void` | settings.manage (+ costs.view to change margin fields) | Null parameter = unchanged; writes audit_log |
| `set_item_cost(p_item_id uuid, p_item_unit_id uuid, p_purchase_price numeric)` | `uuid` | items.cost.edit + costs.view | Appends to `item_costs`; computes `unit_cost_base`; same error for "not found" and "not allowed" |
| `get_item_costs(p_org uuid)` | `table(item_id, unit_cost_base, usable_cost_base, effective_from)` | costs.view | Latest cost per item; usable cost applies yield %; raises permission denied otherwise |
| `save_recipe_draft(p_recipe_id uuid, p_lines jsonb)` | `uuid` (version id) | recipes.edit | Replaces the lines of the latest draft, or creates a new draft if the latest version is not a draft. Accepts `ingredient`, `preparation` and `component_dish` lines as allowed by the recipe kind. Lines: `[{line_type, item_id | preparation_recipe_id | component_menu_item_id, quantity_base, notes}]` |
| `submit_recipe_version(p_version_id uuid)` | `void` | recipes.edit | `draft → pending_approval`; blocks recipes with no lines |
| `approve_recipe_version(p_version_id uuid)` | `void` | recipes.approve | Rejects if caller created or submitted it; supersedes old approved version in the same transaction |
| `reject_recipe_version(p_version_id uuid, p_reason text)` | `void` | recipes.approve | Reason required |
| `get_recipe_costing(p_version_id uuid)` | `jsonb` | costs.view | Keys: `version_id, recipe_id, kind, name, status, complete, missing[], lines[{line_no,line_type,name,quantity_base,unit,line_cost}], total_cost`; preparations add `yield_qty, yield_unit, cost_per_yield_unit`; dishes and platters add `price, margin_pct, target_margin_pct, below_target, suggested_price`. Margin = (price − cost) / price × 100 and is null when the cost is incomplete or the price is 0. Suggested price rounds UP to `price_rounding`. Ingredients use the latest cost with yield applied; preparations and component dishes use their current approved version |
| `get_margin_report(p_org uuid)` | `jsonb` | costs.view | `{generated_at, dishes:[{menu_item_id,name,kind,version_id,complete,missing,total_cost,price,margin_pct,target_margin_pct,below_target,suggested_price}]}` for every active dish or platter with an approved recipe |
| `set_margin_override(p_org uuid, p_menu_item_id uuid, p_category_id uuid, p_pct numeric)` | `void` | settings.manage + costs.view | Exactly one of dish or category; `p_pct` null removes the override |
| `run_completeness_check(p_org uuid)` | `jsonb` | menu.view | Always: `dishes_without_approved_recipe`, `dishes_missing_pos_code` (ad-hoc dishes excluded), `dishes_missing_price`, `duplicate_dish_names`, `ad_hoc_dishes`. Only with recipes.edit or recipes.approve: `recipes_in_draft`, `recipes_pending_approval`. Only with costs.view: `ingredients_missing_cost`, `dishes_below_target_margin` `[{id,name,margin_pct,target_margin_pct}]`, `dishes_cost_incomplete` `[{id,name,missing}]` |
| `validate_import(p_org uuid, p_type text, p_rows jsonb)` | `jsonb` | import.run | Returns `{job_id, status ('validated'|'failed'), row_count, error_count, truncated, errors:[{row, column, message}], summary}`; `row` is the 1-based data row (the file line is row + 1). Writes only the import job, no business data |
| `commit_import(p_import_job_id uuid)` | `jsonb` | import.run | Only for a `validated` job, once. Re-checks all rows against current data and refuses if anything changed; then creates everything in one transaction and returns the counts created |
| `log_export(p_org uuid, p_export_type text, p_scope text, p_format text, p_include_costs boolean)` | `uuid` | export.kitchen or export.full; with costs: export.full + costs.view; the blank count sheet can never include costs | Must be called and succeed **before** the file is generated |

**Team and audit functions (0007):**

| Signature | Returns | Permission | Notes |
|---|---|---|---|
| `list_members(p_org uuid)` | `table(user_id, email, role, active, invited_by, created_at, last_sign_in_at)` | users.manage | Joins the login email; includes switched-off members |
| `set_member_role(p_org uuid, p_user_id uuid, p_role role_key)` | `void` | users.manage | Cannot change your own role; the last-owner trigger applies; writes `memberships.role_change` to the audit log |
| `set_member_active(p_org uuid, p_user_id uuid, p_active boolean)` | `void` | users.manage | Cannot switch off yourself; access ends immediately; writes `memberships.active_change` |
| `add_member(p_org uuid, p_user_id uuid, p_role role_key, p_invited_by uuid)` | `uuid` | service role only | Checks that `p_invited_by` holds `users.manage` in that business; writes `memberships.invite` |
| `list_audit_log(p_org uuid, p_limit int = 50, p_offset int = 0, p_action text = null)` | `table(id, created_at, actor_user_id, actor_email, action, entity_table, entity_id, before, after)` | audit.view | Newest first; `p_action` filters by prefix (no wildcards); limit capped at 200 |
| `list_export_log(p_org uuid, p_limit int = 50, p_offset int = 0)` | `table(id, created_at, user_id, user_email, export_type, scope, format, include_costs)` | audit.view | Newest first; limit capped at 200 |

**Edge Functions (service role, never in the browser).** Both verify the caller's own token and check `users.manage` in the given business before doing anything. Accounts use a TEMPORARY password chosen by the inviter; the person must change it at first sign-in (`user_metadata.must_change_password = true`). Passwords are never returned, logged or written to the audit log.
- `invite-user` — input `{ organization_id, email, role, temp_password }` (password 10-72 characters). Creates a confirmed login and links it with `add_member`; if linking fails the new login is removed again. An email that already has an account gets a generic refusal (switch the existing member back on instead).
- `reset-password` — input `{ organization_id, user_id, temp_password }`. Target must be a member of that business and not the caller. Sets a new temporary password, forces a change, and writes `memberships.password_reset` to the audit log.

---

## 7. Business rules (testable)

1. Sessions expire after 30 minutes of inactivity.
2. MFA (TOTP) required for `owner` and `admin` when `require_mfa_for_admins = true`.
3. Public sign-ups are disabled in Supabase Auth.
4. The last active owner cannot be removed, deactivated or demoted.
5. Nobody approves or rejects a recipe version they created or submitted.
6. Approved versions are locked; edits create a new draft.
7. Only one approved version per recipe at any time.
8. Ingredient names are unique per organization, case-insensitive.
9. POS codes and aliases are unique per organization, case-insensitive.
10. An ingredient used in a non-superseded recipe cannot be deactivated.
11. Costs and prices are append-only; the current value is the latest row.
12. Every export writes to `export_log` first, then generates the file.
13. CSV exports are UTF-8 with BOM and keep exact decimals.
14. An ingredient's `base_unit` cannot change once it has pack units.
15. Cost rows can only be created through `set_item_cost()`; the pack unit must belong to the item and be active.
16. `organization_id` can never be changed on an existing row.
17. A dish has at most one recipe.
18. Recipe lines can only be inserted, changed or deleted while their version is a `draft`.
19. Editing a recipe whose latest version is not a draft always creates a new draft version; approved versions are never overwritten.
20. Recipe version status can only move: draft → pending_approval → approved or rejected; approved → superseded. Versions are never deleted.
21. The person who created or submitted a version can never approve or reject it, enforced both in the functions and by a table trigger. A rejection needs a reason.
22. Approving a version supersedes the previous approved version in the same transaction.
23. A version can only be approved when everything it references is ready: each preparation line needs an approved version of that preparation, each component dish needs an approved dish recipe, and each ingredient must be active.
24. A preparation used in a non-superseded version of another recipe cannot be deactivated; a dish used as a platter component cannot be deactivated.
25. Costing never guesses: any missing ingredient cost or unapproved sub-recipe makes the result `complete = false` and the total and margin null.
26. Costing follows the CURRENT approved version of every preparation and component dish, so a new approval or a new supplier price changes parent costs and margin alerts automatically.
27. Cost, margin, suggested price and margin overrides are visible only with `costs.view`.
28. Platters cannot contain preparations or other platters; dishes and preparations cannot contain component dishes; preparation nesting is limited to depth 10.
29. An import is two steps: validate (nothing is created, errors are reported by row and column), then commit (all rows or none). A failed job can never be committed, and a validated job can be committed only once.
30. Import never overwrites or updates existing data.
31. Nobody can change their own role or switch off their own account.
32. Switching a member off removes all access immediately, even if they are still signed in.
33. Only an owner (`users.manage`) can create accounts, reset passwords or change roles; every such action is audited with the actor's email.
34. New and reset accounts carry a temporary password and must set their own at first sign-in.

---

## 8. Open decisions (resolve before Step 5)

- Longer session timeout or quick PIN re-entry for shared kitchen screens.
- Whether chefs need `recipes.edit` for prep notes once Module 4 starts.
- Paid Supabase/Vercel tiers before real clients rely on the live project.

---

## 9. Change log

| Date | Change |
|---|---|
| 2026-12-14 | v1.0 created from PRD v1.0 for Module 1 |
| 2026-12-14 | v1.1 added settings RPCs, `get_item_costs`, rules 14-16 for migration 0002 |
| 2026-12-14 | v1.2 menu + draft recipes + export log (migration 0003); `log_export` takes `p_org`; margin override column deferred; rules 17-19 |
| 2026-12-15 | v1.3 approval workflow + completeness check (migration 0004); `run_completeness_check` takes `p_org`; rules 20-22 |
| 2026-12-16 | v1.4 preparations, platters, costing, margin overrides and margin alerts (migration 0005); margin override moved from a `menu_items` column to the `margin_overrides` table; `get_recipe_costing` returns jsonb; rules 23-28 |
| 2026-12-16 | v1.5 CSV import (migration 0006): `validate_import(p_org, p_type, p_rows)` returns jsonb, `commit_import` returns jsonb; file formats and rules 29-30 |
| 2026-12-17 | v1.6 team management and audit/export viewers (migration 0007) plus the `invite-user` and `reset-password` Edge Functions; rules 31-34 |