import { PLATFORM_NAV } from '../shell/platform-shell';
import { CreateTenant } from '../platform-api';
import {
  addDays, createTenantProblem, cycleEnd, daysLeft, endsOn, flagProblem, licensesProblem, stateLabel, subscriptionProblem, usersLabel,
} from './tenant-helpers';

const today = '2026-12-08';

const tenant = (over: Partial<CreateTenant> = {}): CreateTenant => ({
  requestKey: '00000000-0000-4000-8000-000000000001',
  companyName: 'Malabar Cool Services', companyCode: 'MCS', partnerId: 1,
  ownerEmail: 'anitha.menon@example.invalid', ownerName: 'Anitha Menon', ownerMobile: '',
  products: [{ moduleId: 2, planId: 5, mode: 'Trial', billingCycle: null, endsOn: '2026-12-22' }],
  purchasedUsers: 0, licenseValidUntil: null, firstBranchName: 'Main', dbServerId: null,
  ...over,
} as CreateTenant);

describe('tenant subscriptions', () => {
  it('reads the end of the current state', () => {
    const s = { trialEndsOn: '2026-12-20T00:00:00', periodEndsOn: '2027-01-31T00:00:00', graceEndsOn: '2026-12-15T00:00:00' };
    expect(endsOn({ ...s, state: 'Trial' })).toBe('2026-12-20');
    expect(endsOn({ ...s, state: 'Active' })).toBe('2027-01-31');
    expect(endsOn({ ...s, state: 'Grace' })).toBe('2026-12-15');
    expect(endsOn({ ...s, state: 'Free' })).toBeNull();
    expect(daysLeft('2026-12-20', today)).toBe(12);
    expect(stateLabel('Active')).toBe('Paid');
    expect(usersLabel(3, 5)).toBe('3 of 5');
    expect(usersLabel(3, null)).toBe('3 (no limit)');
  });

  it('works out the end of a billing cycle', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(cycleEnd('2026-01-01', 'Monthly')).toBe('2026-01-31');
    expect(cycleEnd('2026-01-31', 'Monthly')).toBe('2026-02-27');
    expect(cycleEnd('2026-04-01', 'Yearly')).toBe('2027-03-31');
  });

  it('checks the plan and licence forms as the API does', () => {
    const base = { moduleId: 2, planId: 5, mode: 'Paid' as const, billingCycle: 'Monthly' as const, endsOn: '2027-01-07', reason: '', rowVer: null };
    expect(subscriptionProblem(base as any, today)).toBeNull();
    expect(subscriptionProblem({ ...base, endsOn: today } as any, today)).toContain('after today');
    expect(subscriptionProblem({ ...base, billingCycle: null } as any, today)).toContain('billing cycle');
    expect(subscriptionProblem({ ...base, mode: 'Trial', endsOn: '2028-01-01' } as any, today)).toContain('year');
    expect(subscriptionProblem({ ...base, mode: 'Free', endsOn: null } as any, today)).toBeNull();
    expect(licensesProblem({ purchasedUsers: 2, validUntil: null } as any, today)).toContain('valid-until');
    expect(licensesProblem({ purchasedUsers: 0, validUntil: null } as any, today)).toBeNull();
  });

  it('finds the first wrong step of the Create Tenant wizard', () => {
    expect(createTenantProblem(tenant(), today)).toBeNull();
    expect(createTenantProblem(tenant({ companyCode: 'm' }), today)?.step).toBe(0);
    expect(createTenantProblem(tenant({ partnerId: 0 }), today)?.step).toBe(1);
    expect(createTenantProblem(tenant({ ownerEmail: 'anitha' }), today)?.step).toBe(2);
    expect(createTenantProblem(tenant({ products: [] }), today)?.step).toBe(3);
    expect(createTenantProblem(tenant({ purchasedUsers: 3 }), today)?.step).toBe(4);
  });

  it('checks a feature flag', () => {
    expect(flagProblem({ flagKey: 'crm.whatsapp', name: 'WhatsApp in CRM', description: '' } as any)).toBeNull();
    expect(flagProblem({ flagKey: 'x', name: 'X', description: '' } as any)).toContain('key');
    expect(flagProblem({ flagKey: 'crm.whatsapp', name: ' ', description: '' } as any)).toContain('name');
  });

  it('lists Subscriptions and Feature flags in the console', () => {
    expect(PLATFORM_NAV.find(n => n.path === '/platform/tenants')).toMatchObject({ permission: 'tenants.view', group: 'Tenants' });
    expect(PLATFORM_NAV.find(n => n.path === '/platform/flags')).toMatchObject({ permission: 'settings.manage', group: 'Platform' });
  });
});
