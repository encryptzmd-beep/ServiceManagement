import type { BranchApplications, TenantBranch } from '../platform-api';

/** The New branch / Edit branch box. */
export interface BranchForm extends TenantBranch {
  /** 'all': the company's applications (also later ones); 'only': moduleIds. */
  mode: 'all' | 'only';
  moduleIds: number[];
  reason: string;
  /** What was stored when the box opened (to know whether the applications changed). */
  startMode: 'all' | 'only';
  startIds: number[];
}

/** The applications a branch uses: all of them, or the names of "Only these". */
export function branchApps(data: BranchApplications | null, locationId: number): { all: boolean; names: string[]; ids: number[] } {
  const mine = (data?.rules ?? []).filter(r => r.locationId === locationId);
  if (mine.length === 0) return { all: true, names: (data?.applications ?? []).map(a => a.moduleName), ids: [] };
  return { all: false, names: mine.map(r => r.moduleName), ids: mine.map(r => r.moduleId) };
}

/** The box filled from a branch (null = a new branch). */
export function branchForm(branch: TenantBranch | null, data: BranchApplications | null): BranchForm {
  const apps = branch ? branchApps(data, branch.locationId) : { all: true, ids: [] as number[] };
  const mode = apps.all ? 'all' : 'only';
  return {
    locationId: branch?.locationId ?? 0, locationName: branch?.locationName ?? '', locationCode: branch?.locationCode ?? '',
    address: branch?.address ?? '', city: branch?.city ?? '', isActive: branch?.isActive ?? true,
    mode, moduleIds: [...apps.ids], reason: '', startMode: mode, startIds: [...apps.ids],
  };
}

/** The applications part changed (it needs a reason and the e-mailed code). */
export function appsChanged(f: BranchForm): boolean {
  if (f.mode !== f.startMode) return f.mode === 'all' ? f.startIds.length > 0 : true;
  if (f.mode === 'all') return false;
  const a = [...f.moduleIds].sort((x, y) => x - y).join(','), b = [...f.startIds].sort((x, y) => x - y).join(',');
  return a !== b;
}

/** Why the box cannot be saved, or ''. */
export function branchProblem(f: BranchForm): string {
  if (!f.locationName.trim()) return 'Give the branch name.';
  if (f.mode === 'only' && f.moduleIds.length === 0) return 'Tick at least one application, or choose all of them.';
  if (appsChanged(f) && !f.reason.trim()) return 'Give the reason for the change of applications.';
  return '';
}

/** The module ids to send: [] means all. */
export function appsBody(f: BranchForm): number[] { return f.mode === 'all' ? [] : [...f.moduleIds]; }

/** Branches allowed: 1 included + extra bought; null = not limited (Unassigned, or plans not enforced). */
export function branchesAllowed(c: { billingState: string; enforced: boolean; purchasedBranches?: number }): number | null {
  return c.billingState === 'Managed' && c.enforced ? 1 + (c.purchasedBranches ?? 0) : null;
}
