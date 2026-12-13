import { TenantBranch, TenantSubscription } from '../platform-api';

/**
 * Application subscriptions per branch (MainDB 75). Each branch has its own plan for each application;
 * plans without a branch (locationId null) belong to the Head Office, the first branch of the company.
 */

/** The head office: the one MainDB pinned, else the first branch (lowest id); null without branches. */
export function headOfficeOf(pinned: number | null | undefined, branches: Pick<TenantBranch, 'locationId'>[] | null): number | null {
  if (pinned) return pinned;
  const ids = (branches ?? []).map(b => b.locationId).filter(id => id > 0);
  return ids.length ? Math.min(...ids) : null;
}

/** The branch a plan works at (the Head Office plan at the head office). */
export function branchOfSub(s: Pick<TenantSubscription, 'locationId'>, headOffice: number | null): number | null {
  return s.locationId ?? headOffice;
}

/** One branch with its open plans. locationId null: the branches are not known (one group, as before branches). */
export interface BranchPlans {
  locationId: number | null;
  name: string;
  code: string;
  isActive: boolean;
  isHead: boolean;
  subs: TenantSubscription[];
}

/**
 * The open plans grouped by branch: the head office first, then the other branches by id (inactive ones
 * only when they still have a plan). Without the branch list everything is one "Head Office" group.
 */
export function plansByBranch(branches: TenantBranch[] | null, openSubs: TenantSubscription[], headOffice: number | null): BranchPlans[] {
  if (!branches || branches.length === 0 || headOffice === null) {
    return [{ locationId: null, name: 'Head Office', code: '', isActive: true, isHead: true, subs: openSubs }];
  }
  const ordered = [...branches].sort((a, b) => (a.locationId === headOffice ? -1 : b.locationId === headOffice ? 1 : a.locationId - b.locationId));
  return ordered
    .map(b => ({
      locationId: b.locationId,
      name: b.locationName || (b.locationId === headOffice ? 'Head Office' : 'Branch ' + b.locationId),
      code: b.locationCode ?? '',
      isActive: b.isActive,
      isHead: b.locationId === headOffice,
      subs: openSubs.filter(s => branchOfSub(s, headOffice) === b.locationId),
    }))
    .filter(g => g.isActive || g.subs.length > 0);
}

/** Applications other branches have a plan for and this branch has not: "Sales and Operations". */
export function missingAt(group: BranchPlans, all: BranchPlans[]): string[] {
  const here = new Set(group.subs.map(s => s.moduleId));
  const names = new Map<number, string>();
  for (const g of all) for (const s of g.subs) if (!here.has(s.moduleId)) names.set(s.moduleId, s.moduleName);
  return [...names.values()];
}

/** Active branches (not the head office) without any plan: their users get nothing once plans are enforced. */
export function bareBranches(groups: BranchPlans[]): BranchPlans[] {
  return groups.filter(g => !g.isHead && g.isActive && g.locationId !== null && g.subs.length === 0);
}

/** "Sales and Operations", "Sales, CRM and Operations". */
export function andList(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The location a plan of a branch is saved with: null for the head office (the Head Office plan). */
export function storedLocation(locationId: number | null, headOffice: number | null): number | null {
  return locationId !== null && locationId !== headOffice ? locationId : null;
}

/** The users the licenses allow: 1 + one free for each active branch after the first + the extra bought. */
export function allowedUsers(freeBranchUsers: number | undefined, purchasedUsers: number | undefined): number {
  return 1 + Math.max(freeBranchUsers ?? 0, 0) + Math.max(purchasedUsers ?? 0, 0);
}
