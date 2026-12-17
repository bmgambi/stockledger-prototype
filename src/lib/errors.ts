interface ErrorLike {
  code?: string;
  message?: string;
  details?: string;
  hint?: string;
  status?: number;
}

export const SELF_APPROVAL_ERROR_MESSAGE =
  "You can't approve or reject a recipe you created or submitted. Ask another approver.";

export function isSelfApprovalError(err: unknown): boolean {
  if (!err) return false;
  const errorObj: ErrorLike =
    typeof err === 'object' && err !== null
      ? (err as ErrorLike)
      : { message: typeof err === 'string' ? err : '' };

  const message = [errorObj.message, errorObj.details, errorObj.hint]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (message.includes('created or submitted')) {
    return true;
  }

  const mentionsActor =
    message.includes('created') ||
    message.includes('submitted') ||
    message.includes('own') ||
    message.includes('creator') ||
    message.includes('submitter') ||
    message.includes('same user') ||
    message.includes('author');

  const mentionsAction =
    message.includes('approve') ||
    message.includes('reject') ||
    message.includes('decide') ||
    message.includes('review');

  return mentionsActor && mentionsAction;
}

/**
 * Translate Supabase / Postgres / Auth errors into exact plain-language messages.
 * Logs raw error to console only and never shows raw SQL or stack traces in UI.
 */
export function toFriendlyError(err: unknown, fallback?: string): string {
  if (!err) {
    return fallback ?? 'Something went wrong. Please try again.';
  }

  const errorObj: ErrorLike =
    typeof err === 'object' && err !== null
      ? (err as ErrorLike)
      : { message: typeof err === 'string' ? err : '' };

  const code = (errorObj.code ?? '').toString().toUpperCase();
  const rawMessage = [errorObj.message, errorObj.details, errorObj.hint]
    .filter(Boolean)
    .join(' ');
  const message = rawMessage.toLowerCase();

  // Auth invalid credentials
  if (
    message.includes('invalid login credentials') ||
    message.includes('invalid_credentials') ||
    code === 'INVALID_CREDENTIALS'
  ) {
    return 'Wrong email or password';
  }

  // Specific business-logic database trigger/function messages
  if (
    message.includes('cycle') ||
    message.includes('loop') ||
    message.includes('contain itself') ||
    message.includes('max depth') ||
    message.includes('nesting')
  ) {
    return 'This would make a recipe contain itself, directly or through another preparation. Remove that line.';
  }

  if (message.includes('preparation used in this recipe has no approved version')) {
    return 'Approve the preparation first, then approve this recipe.';
  }

  if (message.includes('dish used in this platter has no approved recipe')) {
    return 'Approve the dish recipes used in this platter first.';
  }

  if (message.includes('ingredient that is switched off')) {
    return 'This recipe uses an ingredient that is switched off. Replace it or switch the ingredient back on.';
  }

  if (
    message.includes('preparation is used in another recipe') ||
    (message.includes('preparation') &&
      (message.includes('cannot be deactivated') || message.includes('used in')))
  ) {
    return "This preparation is used in other recipes, so it can't be switched off.";
  }

  if (
    message.includes('dish is used in a platter') ||
    ((message.includes('dish') || message.includes('menu_item') || message.includes('platter component')) &&
      (message.includes('cannot be deactivated') || message.includes('used in')))
  ) {
    return "This dish is part of a platter, so it can't be switched off.";
  }

  if (
    message.includes('only platters can contain component dishes') ||
    message.includes('platters can only contain dishes and ingredients')
  ) {
    return "That item can't be added to this kind of recipe.";
  }

  if (
    message.includes('preparation not found') ||
    message.includes('component dish not found')
  ) {
    return 'That item is no longer available. Refresh and try again.';
  }

  if (message.includes('margin must be between')) {
    return 'Margin must be between 0 and 99.99.';
  }

  if (message.includes('cannot be deactivated') || message.includes('used in a recipe') || message.includes('used in any recipe')) {
    return "This ingredient is used in a recipe, so it can't be switched off. Remove it from those recipes first.";
  }

  if (message.includes('base_unit cannot be changed')) {
    return "The unit can't be changed after pack sizes exist.";
  }

  if (message.includes('kind') && (message.includes('cannot change') || message.includes('immutable') || message.includes('cannot be changed'))) {
    return 'Recipe type (Dish vs Platter) cannot be changed after creation.';
  }

  if (
    (message.includes('approved') || message.includes('not ready')) &&
    (message.includes('preparation') ||
      message.includes('component') ||
      message.includes('uses') ||
      message.includes('references') ||
      message.includes('sub-recipe'))
  ) {
    return 'Cannot approve yet: every preparation and component dish used in this recipe must have an approved version first.';
  }

  if (
    message.includes('platter') ||
    message.includes('combo') ||
    (message.includes('component_dish') && (message.includes('only') || message.includes('not allowed') || message.includes('never')))
  ) {
    return "That item can't be added to this kind of recipe.";
  }

  if (message.includes('only change while the version is a draft')) {
    return 'This recipe version is locked. Saving will create a new draft.';
  }

  if (isSelfApprovalError(err)) {
    return SELF_APPROVAL_ERROR_MESSAGE;
  }

  if (message.includes('rejection reason')) {
    return 'Please enter a reason for rejecting.';
  }

  if (message.includes('only a draft can be submitted')) {
    return 'This recipe is already waiting for approval.';
  }

  if (message.includes('only a version waiting for approval')) {
    return 'This recipe has already been approved or rejected. Refresh the page.';
  }

  if (message.includes('invalid recipe version status change')) {
    return "That change isn't allowed.";
  }

  if (message.includes('no ingredients')) {
    return 'Add at least one line before submitting.';
  }

  if (
    message.includes('no ingredient') ||
    message.includes('without ingredient') ||
    message.includes('empty recipe') ||
    message.includes('at least one line') ||
    message.includes('at least one ingredient')
  ) {
    return 'Add at least one line before submitting.';
  }

  if (message.includes('reason') && (message.includes('required') || message.includes('empty') || message.includes('blank') || message.includes('reject'))) {
    return 'Please enter a reason for rejecting.';
  }

  // Permission / RLS errors
  if (
    code === '42501' ||
    code === 'PGRST301' ||
    errorObj.status === 403 ||
    message.includes('permission denied') ||
    message.includes('row-level security')
  ) {
    return "You don't have permission to do that.";
  }

  // Unique constraint violations (23505)
  if (code === '23505' || message.includes('duplicate key') || message.includes('already exists')) {
    if (message.includes('items_name_uq')) {
      return 'An ingredient with this name already exists.';
    }
    if (message.includes('menu_items_pos_uq') || message.includes('pos_code')) {
      return 'This POS code is already used by another dish.';
    }
    if (message.includes('menu_categories_name_uq')) {
      return 'A category with this name already exists.';
    }
    if (message.includes('item_units_name_uq')) {
      return 'This ingredient already has a pack size with that name.';
    }
    if (message.includes('recipes') && message.includes('name')) {
      return 'A preparation with this name already exists.';
    }
    return fallback ?? 'An entry with that name or code already exists.';
  }

  // Check constraint violations (23514)
  if (code === '23514' || message.includes('check constraint')) {
    if (!message.includes('yield_pct') && message.includes('yield')) {
      return 'A preparation needs a yield above 0 in g, ml or pcs.';
    }
    if (message.includes('margin')) {
      return 'Margin must be between 0 and 99.99.';
    }
    if (message.includes('price_rounding')) {
      return 'Price rounding step must be above 0.';
    }
    return 'One of the values is not allowed. Quantities must be above 0 and yield between 1 and 100.';
  }

  // Team management rules
  if (message.includes('own role') || message.includes('cannot change your own role')) {
    return 'You cannot change your own role.';
  }

  if (
    message.includes('switch off yourself') ||
    message.includes('deactivate yourself') ||
    message.includes('own account')
  ) {
    return 'You cannot switch off your own account.';
  }

  if (message.includes('last active owner') || message.includes('last owner')) {
    return 'There must always be at least one active owner.';
  }

  if (message.includes('member not found')) {
    return 'That person is no longer on your team. Refresh the list.';
  }

  // Password update rules
  if (message.includes('new password should be different')) {
    return 'Choose a new password that is different from your temporary password.';
  }

  if (
    message.includes('password') &&
    (message.includes('at least') ||
      message.includes('10') ||
      message.includes('72') ||
      message.includes('length') ||
      message.includes('weak') ||
      message.includes('character'))
  ) {
    return 'Password must be 10 to 72 characters.';
  }

  // MFA errors
  if (message.includes('authenticator code')) {
    return 'Confirm your sign-in code first, then try again.';
  }

  if (
    message.includes('invalid totp') ||
    message.includes('mfa_verification_failed') ||
    message.includes('invalid mfa') ||
    (message.includes('totp') && message.includes('invalid')) ||
    (message.includes('code') && (message.includes('invalid') || message.includes('expired')))
  ) {
    return 'That code is wrong or has expired. Try the new code.';
  }

  if (message.includes('aal2') || message.includes('assurance level')) {
    return 'Verify with your 6-digit authenticator code first.';
  }

  if (errorObj.status === 429 || message.includes('too many requests') || message.includes('rate limit')) {
    return 'Too many attempts. Wait a moment and try again.';
  }

  // Unexpected error: log raw error message only (never raw objects that might carry sensitive fields)
  console.warn('[StockLedger Kitchen]', rawMessage || 'Unexpected error');
  return fallback ?? 'Something went wrong. Please try again.';
}

export async function extractEdgeFunctionError(
  error: unknown,
  permissionDeniedMessage = "You don't have permission to manage users.",
): Promise<string> {
  try {
    const errObj = error as {
      status?: number;
      context?: { status?: number; json?: () => Promise<unknown> };
    } | null;
    const ctx = errObj?.context;
    const status = ctx?.status ?? errObj?.status;

    if (status === 403) {
      return permissionDeniedMessage;
    }

    if (ctx && typeof ctx.json === 'function') {
      const body = await ctx.json();
      if (body && typeof body === 'object') {
        const record = body as { error?: unknown; message?: unknown };
        if (typeof record.error === 'string' && record.error.trim().length > 0) {
          return record.error.trim();
        }
        if (typeof record.message === 'string' && record.message.trim().length > 0) {
          return record.message.trim();
        }
      }
    }
  } catch {
    // Fall back to generic message below
  }
  return 'Something went wrong. Please try again.';
}

export function toFriendlyCommitImportError(err: unknown): string {
  if (!err) {
    return 'Something went wrong. Nothing was imported.';
  }

  const errorObj: ErrorLike =
    typeof err === 'object' && err !== null
      ? (err as ErrorLike)
      : { message: typeof err === 'string' ? err : '' };

  const code = (errorObj.code ?? '').toString().toUpperCase();
  const message = [errorObj.message, errorObj.details, errorObj.hint]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (message.includes('changed since it was validated')) {
    return 'Something changed while you were importing. Check the file again.';
  }
  if (message.includes('already been committed')) {
    return 'This import was already done.';
  }
  if (message.includes('only a validated import')) {
    return 'This file has problems. Fix it and check again.';
  }
  if (
    code === '42501' ||
    code === 'PGRST301' ||
    errorObj.status === 403 ||
    message.includes('permission denied')
  ) {
    return "You don't have permission to import.";
  }

  console.warn('[StockLedger Kitchen]', err);
  return 'Something went wrong. Nothing was imported.';
}

export function toFriendlySettingsError(err: unknown): string {
  if (!err) {
    return 'Something went wrong. Please try again.';
  }

  const errorObj: ErrorLike =
    typeof err === 'object' && err !== null
      ? (err as ErrorLike)
      : { message: typeof err === 'string' ? err : '' };

  const code = (errorObj.code ?? '').toString().toUpperCase();
  const rawMessage = [errorObj.message, errorObj.details, errorObj.hint]
    .filter(Boolean)
    .join(' ');
  const message = rawMessage.toLowerCase();

  if (message.includes('authenticator code')) {
    return 'Confirm your sign-in code first, then try again.';
  }

  if (message.includes('unknown timezone')) {
    return 'Choose a time zone from the list.';
  }

  if (code === '23514' || message.includes('check constraint')) {
    return 'One of the values is not allowed (cutoff hour 0–23, margin 0–99.99, currency 3 letters).';
  }

  if (
    code === '42501' ||
    code === 'PGRST301' ||
    errorObj.status === 403 ||
    message.includes('permission denied') ||
    message.includes('row-level security')
  ) {
    return "You don't have permission to change settings.";
  }

  return toFriendlyError(err);
}
