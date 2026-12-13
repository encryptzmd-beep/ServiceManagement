import type { BranchApplications, TenantBranch } from '../platform-api';
import { appsBody, appsChanged, branchApps, branchForm, branchProblem, branchesAllowed } from './tenant-branch-helpers';

const data: BranchApplications = {
  applications: [
    { moduleId: 1, moduleKey: 'CRM', moduleName: 'CRM', planName: 'CRM Basic', tierName: 'Basic' },
    { moduleId: 2, moduleKey: 'SALES', moduleName: 'Sales', planName: '', tierName: '' },
    { moduleId: 3, moduleKey: 'OPS', moduleName: 'Operations', planName: '', tierName: '' },
  ],
  rules: [{ locationId: 11, moduleId: 3, moduleKey: 'OPS', moduleName: 'Operations' }],
};
const head: TenantBranch = { locationId: 10, locationName: 'Head Office', locationCode: 'HO', address: 'Round South', city: 'Thrissur', isActive: true };
const kkm: TenantBranch = { locationId: 11, locationName: 'Kunnamkulam', locationCode: 'KKM', address: 'Guruvayur Road', city: 'Kunnamkulam', isActive: true };

describe('branch applications', () => {
  it('a branch without rules uses all; one with rules only those', () => {
    expect(branchApps(data, 10)).toEqual({ all: true, names: ['CRM', 'Sales', 'Operations'], ids: [] });
    expect(branchApps(data, 11)).toEqual({ all: false, names: ['Operations'], ids: [3] });
  });

  it('the box starts from what is stored', () => {
    expect(branchForm(head, data)).toMatchObject({ locationId: 10, mode: 'all', moduleIds: [], startMode: 'all' });
    expect(branchForm(kkm, data)).toMatchObject({ mode: 'only', moduleIds: [3], startIds: [3] });
    expect(branchForm(null, data)).toMatchObject({ locationId: 0, locationName: '', isActive: true, mode: 'all' });
  });

  it('knows when the applications changed', () => {
    const f = branchForm(kkm, data);
    expect(appsChanged(f)).toBe(false);
    expect(appsChanged({ ...f, moduleIds: [3, 1] })).toBe(true);
    expect(appsChanged({ ...f, mode: 'all' })).toBe(true);
    const h = branchForm(head, data);
    expect(appsChanged({ ...h, locationName: 'Main office' })).toBe(false);
    expect(appsChanged({ ...h, mode: 'only', moduleIds: [1] })).toBe(true);
  });

  it('checks the name, at least one application and the reason', () => {
    const h = branchForm(head, data);
    expect(branchProblem({ ...h, locationName: ' ' })).toBe('Give the branch name.');
    expect(branchProblem({ ...h, mode: 'only', moduleIds: [] })).toBe('Tick at least one application, or choose all of them.');
    expect(branchProblem({ ...h, mode: 'only', moduleIds: [1] })).toBe('Give the reason for the change of applications.');
    expect(branchProblem({ ...h, mode: 'only', moduleIds: [1], reason: 'Service only' })).toBe('');
    expect(branchProblem({ ...h, city: 'Thrissur East' })).toBe('');     // no reason needed without an application change
  });

  it('sends [] for all', () => {
    expect(appsBody({ ...branchForm(kkm, data), mode: 'all' })).toEqual([]);
    expect(appsBody(branchForm(kkm, data))).toEqual([3]);
  });

  it('branches allowed only when plans are enforced on a Managed tenant', () => {
    expect(branchesAllowed({ billingState: 'Managed', enforced: true, purchasedBranches: 1 })).toBe(2);
    expect(branchesAllowed({ billingState: 'Unassigned', enforced: true, purchasedBranches: 1 })).toBeNull();
    expect(branchesAllowed({ billingState: 'Managed', enforced: false })).toBeNull();
  });
});
