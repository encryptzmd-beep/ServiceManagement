import { CataloguePlan, TenantSubscription } from '../platform-api';
import {
  addBody, changeText, chipLabel, chipTone, needsReason, newAddChange, parseApplications, putOnPlansBody, putOnPlansProblem, putOnPlansStart,
  tierChangeBody, tierChoices,
} from './tenant-applications-helpers';

const plan = (p: Partial<CataloguePlan>): CataloguePlan => ({
  planId: 1, moduleId: 10, planCode: 'P', planName: 'P', sortOrder: 1, description: '', isFree: false, isDefaultTrial: false,
  trialDays: 14, graceDays: 7, showAds: false, isPublic: true, isActive: true, rowVer: 'r', tierId: 1, ...p,
});
const sub = (s: Partial<TenantSubscription>): TenantSubscription => ({
  subscriptionId: 5, moduleId: 10, moduleName: 'CRM', planId: 1, planName: 'CRM Basic', planCode: 'CRMB', isFree: false,
  includedUsers: 5, state: 'Active', billingCycle: 'Yearly', startDate: '2026-04-01', trialEndsOn: null,
  periodEndsOn: '2027-03-31T00:00:00', graceEndsOn: null, rowVer: 'rv', ...s,
});

describe('tenant applications helpers', () => {
  it('reads the applications of a list row', () => {
    expect(parseApplications('CRM~Basic~Active|Sales~Standard~Trial|Operations~~NotBilled')).toEqual([
      { name: 'CRM', tier: 'Basic', state: 'Active' },
      { name: 'Sales', tier: 'Standard', state: 'Trial' },
      { name: 'Operations', tier: '', state: 'NotBilled' },
    ]);
    expect(parseApplications('')).toEqual([]);
    expect(parseApplications(undefined)).toEqual([]);
  });

  it('names each chip and colours trials and unbilled ones', () => {
    const [crm, sales, ops] = parseApplications('CRM~Basic~Active|Sales~Standard~Trial|Operations~~NotBilled');
    expect(chipLabel(crm)).toBe('CRM · Basic');
    expect(chipLabel(sales)).toBe('Sales · Standard trial');
    expect(chipLabel(ops)).toBe('Operations · not billed');
    expect(chipLabel({ name: 'Job Consultancy', tier: 'Enterprise', state: 'Free' } as any)).toBe('Job Consultancy · free (Enterprise menus)');
    expect([chipTone(crm), chipTone(sales), chipTone(ops)]).toEqual(['app', 'trial', 'grey']);
  });

  it('offers only the tiers that have a plan, a paid plan before a free one', () => {
    const plans = [
      plan({ planId: 1, tierId: 1, isFree: true }), plan({ planId: 2, tierId: 1 }), plan({ planId: 3, tierId: 3 }),
      plan({ planId: 4, tierId: 2, isActive: false }), plan({ planId: 9, moduleId: 11, tierId: 2 }),
    ];
    expect(tierChoices(plans, 10).map(t => [t.tierName, t.plan.planId])).toEqual([['Basic', 2], ['Professional', 3]]);
  });

  it('a tier change keeps a paid plan paid, with its cycle and end', () => {
    const body = tierChangeBody(sub({}), plan({ planId: 3, tierId: 2 }), '2026-12-12', '');
    expect(body).toEqual({ moduleId: 10, planId: 3, mode: 'Paid', billingCycle: 'Yearly', endsOn: '2027-03-31', reason: '', rowVer: 'rv', locationId: null });
  });

  it('a tier change keeps a trial to its day, and moving off a free plan starts a trial', () => {
    const trial = tierChangeBody(sub({ state: 'Trial', trialEndsOn: '2026-12-26', periodEndsOn: null }), plan({ planId: 3 }), '2026-12-12', '');
    expect([trial.mode, trial.endsOn, trial.billingCycle]).toEqual(['Trial', '2026-12-26', null]);
    const fromFree = tierChangeBody(sub({ state: 'Free', periodEndsOn: null }), plan({ planId: 3, trialDays: 30 }), '2026-12-12', '');
    expect([fromFree.mode, fromFree.endsOn]).toEqual(['Trial', '2027-01-11']);
    const toFree = tierChangeBody(sub({}), plan({ planId: 3, isFree: true }), '2026-12-12', '');
    expect([toFree.mode, toFree.endsOn, toFree.billingCycle]).toEqual(['Free', null, null]);
  });

  it('a new application starts on its default trial plan', () => {
    const plans = [plan({ planId: 1, isFree: true }), plan({ planId: 2 }), plan({ planId: 3, isDefaultTrial: true, trialDays: 30 })];
    const add = newAddChange(10, 'Operations', plans, '2026-12-12');
    expect([add.planId, add.mode, add.endsOn]).toEqual([3, 'Trial', '2027-01-11']);
    expect(addBody({ ...add, mode: 'Paid', billingCycle: 'Monthly', endsOn: '2027-01-11' }, 'new').billingCycle).toBe('Monthly');
    expect(addBody(add, '').billingCycle).toBeNull();
  });

  it('says each change in plain words and asks a reason only to take away or extend', () => {
    const name = (id: number) => id === 3 ? 'CRM Standard' : 'x';
    const date = (d: string | null) => d ?? '';
    const tier = { kind: 'tier' as const, moduleId: 10, moduleName: 'CRM', sub: sub({}), planId: 3 };
    const remove = { kind: 'remove' as const, moduleId: 10, moduleName: 'CRM', sub: sub({}), userCount: 4 };
    expect(changeText(tier, name, date)).toContain('CRM Basic → CRM Standard');
    expect(changeText(remove, name, date)).toContain('4 users lose it');
    expect(needsReason([tier])).toBe(false);
    expect(needsReason([tier, remove])).toBe(true);
  });
});

describe('Put on plans helpers', () => {
  const mods = [
    { moduleId: 10, moduleName: 'CRM', isEnabled: true, userCount: 3 },
    { moduleId: 11, moduleName: 'Sales', isEnabled: true, userCount: 1 },
    { moduleId: 12, moduleName: 'Payroll', isEnabled: true, userCount: 2 },
    { moduleId: 13, moduleName: 'Supply Chain', isEnabled: false, userCount: 0 },
    { moduleId: 14, moduleName: 'Operations', isEnabled: true, userCount: 4 },
  ];
  const plans = [
    plan({ planId: 1, moduleId: 10, tierId: 1 }), plan({ planId: 2, moduleId: 10, isFree: true, tierId: 4 }),
    plan({ planId: 3, moduleId: 11, isDefaultTrial: true, trialDays: 30 }),
    plan({ planId: 4, moduleId: 13, isFree: true }), plan({ planId: 5, moduleId: 14, isFree: true }),
  ];

  it('starts on the Free plan, else the default trial; no plan means Switch off; an open plan and an unused application are left', () => {
    const c = putOnPlansStart(mods, [{ moduleId: 14 }], plans, '2026-12-12');
    expect(c[10]).toMatchObject({ kind: 'add', planId: 2, mode: 'Free', endsOn: null });
    expect(c[11]).toMatchObject({ kind: 'add', planId: 3, mode: 'Trial', endsOn: '2027-01-11' });
    expect(c[12]).toEqual({ kind: 'off', moduleId: 12, moduleName: 'Payroll', userCount: 2 });
    expect(c[13]).toBeUndefined();
    expect(c[14]).toBeUndefined();
  });

  it('builds one body: plans, the switched-off ids and the reason', () => {
    const c = putOnPlansStart(mods, [{ moduleId: 14 }], plans, '2026-12-12');
    const body = putOnPlansBody(Object.values(c), 'Old tenant');
    expect(body.switchOff).toEqual([12]);
    expect(body.reason).toBe('Old tenant');
    expect(body.plans.map(p => [p.moduleId, p.planId, p.mode, p.endsOn])).toEqual([[10, 2, 'Free', null], [11, 3, 'Trial', '2027-01-11']]);
  });

  it('refuses an application without a plan or Switch off, and a save without any plan', () => {
    const c = putOnPlansStart(mods, [], plans, '2026-12-12');
    expect(putOnPlansProblem(mods, [], c)).toBeNull();
    const { 10: _crm, ...rest } = c;
    expect(putOnPlansProblem(mods, [], rest)).toBe('Choose a plan or Switch off for: CRM.');
    expect(putOnPlansProblem([mods[2]], [], { 12: c[12] })).toBe('Choose a plan for at least one application.');
  });

  it('says what Switch off costs', () => {
    expect(changeText({ kind: 'off', moduleId: 12, moduleName: 'Payroll', userCount: 2 }, () => '', () => ''))
      .toBe('Payroll: switched off, no plan. 2 users lose it.');
  });
});
