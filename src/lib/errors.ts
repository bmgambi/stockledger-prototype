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
  if (message.includes('cannot be deactivated') || message.includes('used in a recipe')) {
    return "This ingredient is used in a recipe, so it can't be switched off. Remove it from those recipes first.";
  }

  if (message.includes('base_unit cannot be changed')) {
    return "The unit can't be changed after pack sizes exist.";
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
    return 'Add at least one ingredient before submitting.';
  }

  if (
    message.includes('no ingredient') ||
    message.includes('without ingredient') ||
    message.includes('empty recipe') ||
    message.includes('at least one line') ||
    message.includes('at least one ingredient')
  ) {
    return 'Add at least one ingredient before submitting.';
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
    return fallback ?? 'An entry with that name or code already exists.';
  }

  // Check constraint violations (23514)
  if (code === '23514' || message.includes('check constraint')) {
    return 'One of the values is not allowed. Quantities must be above 0 and yield between 1 and 100.';
  }

  // Unexpected error: log raw error to console only
  console.warn('[StockLedger Kitchen]', err);
  return fallback ?? 'Something went wrong. Please try again.';
}
