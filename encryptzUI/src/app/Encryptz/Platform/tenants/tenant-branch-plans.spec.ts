import { TenantBranch, TenantSubscription } from '../platform-api';
import { allowedUsers, andList, bareBranches, headOfficeOf, missingAt, plansByBranch, storedLocation } from './tenant-branch-plans';

const branch = (locationId: number, locationName: string, isActive = true): TenantBranch =>
  ({ locationId, locationName, locationCode: '', address: '', city: '', isActive });
const sub = (subscriptionId: number, moduleId: number, moduleName: string, locationId: number | null = null): TenantSubscription => ({
  subscriptionId, moduleId, moduleName, planId: 1, planName: 'Basic', planCode: 'B', isFree: false, includedUsers: 1, state: 'Trial',
  billingCycle: '', startDate: '2026-12-01', trialEndsOn: '2026-12-26', periodEndsOn: null, graceEndsOn: null, rowVer: '0x1', locationId,
});

describe('Plans per branch helpers', () => {
  it('takes the pinned head office, else the first branch', () => {
    expect(headOfficeOf(7, [branch(3, 'A')])).toBe(7);
    expect(headOfficeOf(null, [branch(5, 'B'), branch(3, 'A')])).toBe(3);
    expect(headOfficeOf(undefined, [])).toBeNull();
  });

  it('groups the plans by branch, Head Office plans at the head office', () => {
    const groups = plansByBranch([branch(4, 'Kunnamkulam'), branch(3, 'Head Office')],
      [sub(1, 10, 'Sales'), sub(2, 11, 'Operations'), sub(3, 10, 'Sales', 4)], 3);
    expect(groups.map(g => [g.locationId, g.isHead, g.subs.map(s => s.subscriptionId)])).toEqual([[3, true, [1, 2]], [4, false, [3]]]);
    expect(missingAt(groups[1], groups)).toEqual(['Operations']);
  });

  it('keeps one group when the branches are not known', () => {
    const groups = plansByBranch(null, [sub(1, 10, 'Sales')], null);
    expect(groups.length).toBe(1);
    expect(groups[0].locationId).toBeNull();
  });

  it('hides inactive branches without plans and names bare active branches', () => {
    const groups = plansByBranch([branch(3, 'HO'), branch(4, 'Old', false), branch(5, 'New')], [sub(1, 10, 'Sales')], 3);
    expect(groups.map(g => g.locationId)).toEqual([3, 5]);
    expect(bareBranches(groups).map(g => g.name)).toEqual(['New']);
  });

  it('stores the head office plan without a branch', () => {
    expect(storedLocation(3, 3)).toBeNull();
    expect(storedLocation(4, 3)).toBe(4);
    expect(storedLocation(null, 3)).toBeNull();
  });

  it('counts one free user for each branch after the first', () => {
    expect(allowedUsers(1, 0)).toBe(2);
    expect(allowedUsers(undefined, 3)).toBe(4);
    expect(andList(['Sales', 'CRM', 'Operations'])).toBe('Sales, CRM and Operations');
  });
});
