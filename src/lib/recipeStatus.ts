import type { RecipeVersionStatus } from './types';

export function formatRecipeStatus(status?: RecipeVersionStatus | string | null): string {
  if (!status) return 'No recipe';
  switch (status) {
    case 'draft':
      return 'Draft';
    case 'pending_approval':
      return 'Waiting for approval';
    case 'approved':
      return 'Approved';
    case 'rejected':
      return 'Rejected';
    case 'superseded':
      return 'Superseded';
    default:
      return status;
  }
}

export function getRecipeStatusBadgeClass(status?: RecipeVersionStatus | string | null): string {
  if (!status) return 'bg-stone-100 text-stone-600 border-stone-200';
  switch (status) {
    case 'approved':
      return 'bg-emerald-50 text-emerald-900 border-emerald-200';
    case 'pending_approval':
      return 'bg-amber-50 text-amber-900 border-amber-200';
    case 'rejected':
      return 'bg-red-50 text-red-900 border-red-200';
    case 'superseded':
      return 'bg-stone-100 text-stone-500 border-stone-200';
    case 'draft':
    default:
      return 'bg-stone-100 text-stone-700 border-stone-200';
  }
}

export const APPROVALS_UPDATED_EVENT = 'stockledger:approvals-updated';

export function notifyApprovalsUpdated(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(APPROVALS_UPDATED_EVENT));
  }
}
