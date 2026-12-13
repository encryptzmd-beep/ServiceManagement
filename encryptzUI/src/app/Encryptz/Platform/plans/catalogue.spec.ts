import { PriceRow, SavePlan, SaveSalesPartner } from '../platform-api';
import { PLATFORM_NAV } from '../shell/platform-shell';
import {
  tierLabel, visibleFeatures, featureProblem, featureValueLabel, indiaToday, nextPrice, partnerProblem, planProblem, priceOn, priceProblem, referralLink, rupees,
} from './catalogue-helpers';

const row = (price: number, from: string, to: string | null, cycle: PriceRow['billingCycle'] = 'Monthly'): PriceRow =>
  ({ planId: 1, billingCycle: cycle, price, gstPercent: 18, effectiveFrom: from + 'T00:00:00', effectiveTo: to ? to + 'T00:00:00' : null, isCurrent: false });

const plan = (change: Partial<SavePlan> = {}): SavePlan => ({
  planId: 0, moduleId: 1, planCode: 'pro', planName: 'Professional', sortOrder: 1, description: '', isFree: false,
  isDefaultTrial: false, trialDays: 0, graceDays: 7, tierId: 4, showAds: false, isPublic: true, isActive: true,
  rowVer: null, features: [], ...change,
});

const partner = (change: Partial<SaveSalesPartner> = {}): SaveSalesPartner => ({
  partnerId: 0, partnerCode: 'tcr-01', partnerName: 'Thrissur Systems', contactPerson: 'Joseph Varghese', mobile: '',
  email: 'joseph@example.invalid', gstin: '32ABCDE1234F1Z5', address: '', city: 'Thrissur', state: 'Kerala', isActive: true, rowVer: null, ...change,
});

describe('Plans and prices, sales partners', () => {
  it('takes today in India time, not the browser time', () => {
    // 20:00 UTC on 7 Dec is 01:30 on 8 Dec in India
    expect(indiaToday(new Date(Date.UTC(2026, 11, 7, 20, 0)))).toBe('2026-12-08');
  });

  it('finds the price of a day and the next one', () => {
    const rows = [row(1149, '2026-12-17', null), row(999, '2026-12-07', '2026-12-16'), row(500, '2026-12-07', null, 'Yearly')];
    expect(priceOn(rows, 'Monthly', '2026-12-08')?.price).toBe(999);
    expect(priceOn(rows, 'Monthly', '2026-12-17')?.price).toBe(1149);
    expect(nextPrice(rows, 'Monthly', '2026-12-08')?.price).toBe(1149);
    expect(nextPrice(rows, 'Monthly', '2026-12-20')).toBeNull();
    expect(priceOn(rows, 'Quarterly', '2026-12-08')).toBeNull();
  });

  it('shows rupees with Indian grouping', () => {
    expect(rupees(123456)).toBe('₹1,23,456');
    expect(rupees(999.5)).toBe('₹999.50');
  });

  it('labels feature values: switch, limit, no limit, missing', () => {
    expect(featureValueLabel({ valueType: 'Flag' }, 1)).toBe('On');
    expect(featureValueLabel({ valueType: 'Flag' }, undefined)).toBe('Off');
    expect(featureValueLabel({ valueType: 'Limit' }, -1)).toBe('No limit');
    expect(featureValueLabel({ valueType: 'Limit' }, 5)).toBe('5');
    expect(featureValueLabel({ valueType: 'Limit' }, undefined)).toBe('0');
  });

  it('checks the plan form', () => {
    expect(planProblem(plan())).toBeNull();
    expect(planProblem(plan({ planCode: 'x' }))).not.toBeNull();
    expect(planProblem(plan({ planName: ' ' }))).not.toBeNull();
    expect(planProblem(plan({ tierId: 0 }))).toBe('Choose a tier from Basic to Enterprise.');
    expect(planProblem(plan({ tierId: 5 }))).not.toBeNull();
    expect(planProblem(plan({ includedUsers: undefined }))).toBeNull();   // users are no longer part of a plan
    expect(planProblem(plan({ isDefaultTrial: true, trialDays: 0 }))).not.toBeNull();
    expect(planProblem(plan({ isDefaultTrial: true, trialDays: 14 }))).toBeNull();
    expect(planProblem(plan({ features: [{ featureKey: 'MaxBranches', value: -2 }] }))).not.toBeNull();
    expect(planProblem(plan({ features: [{ featureKey: 'MaxBranches', value: -1 }] }))).toBeNull();
  });

  it('checks the price form: today or later, a price only when setting', () => {
    const today = '2026-12-08';
    const p = { planId: 1, billingCycle: 'Monthly' as const, price: 9.99, gstPercent: 18, effectiveFrom: today };
    expect(priceProblem(p, today)).toBeNull();
    expect(priceProblem({ ...p, effectiveFrom: '2026-12-07' }, today)).not.toBeNull();
    expect(priceProblem({ ...p, price: NaN }, today)).not.toBeNull();
    expect(priceProblem({ ...p, price: 1.005 }, today)).not.toBeNull();
    expect(priceProblem({ ...p, gstPercent: 40 }, today)).not.toBeNull();
    expect(priceProblem({ ...p, price: null }, today)).toBeNull();   // ending
  });

  it('checks the feature and partner forms', () => {
    expect(featureProblem({ moduleId: 1, featureKey: 'CustomerPortal', name: 'Customer portal', valueType: 'Flag', description: '', sortOrder: 0, isActive: true })).toBeNull();
    expect(featureProblem({ moduleId: 1, featureKey: 'Customer portal', name: 'x', valueType: 'Flag', description: '', sortOrder: 0, isActive: true })).not.toBeNull();
    expect(partnerProblem(partner())).toBeNull();
    expect(partnerProblem(partner({ gstin: '32ABC' }))).not.toBeNull();
    expect(partnerProblem(partner({ email: 'not-an-email' }))).not.toBeNull();
    expect(partnerProblem(partner({ partnerName: '' }))).not.toBeNull();
  });

  it('hides the obsolete MaxBranches feature', () => {
    expect(visibleFeatures([{ featureKey: 'MaxBranches' }, { featureKey: 'Contacts' }])).toEqual([{ featureKey: 'Contacts' }]);
  });

  it('names the tier of a plan instead of its users', () => {
    expect(tierLabel(3)).toBe('Professional');
    expect(tierLabel(undefined)).toBe('');
  });

  it('builds the sign-up link of a partner', () => {
    expect(referralLink('https://serviceapp.encryptz.in/', { referralCode: '43B7JG6AR4' }))
      .toBe('https://serviceapp.encryptz.in/register?partner=43B7JG6AR4');
  });

  it('lists the two screens in the console under Catalogue, each behind its permission', () => {
    const plans = PLATFORM_NAV.find(n => n.path === '/platform/plans');
    const partners = PLATFORM_NAV.find(n => n.path === '/platform/partners');
    expect(plans).toMatchObject({ permission: 'plans.manage', group: 'Catalogue' });
    expect(partners).toMatchObject({ permission: 'partners.manage', group: 'Catalogue' });
  });
});

describe('plan names in a plan list', () => {
  it('says a free plan costs nothing and which menus it gives', async () => {
    const { planOptionLabel, onlyFreePlans } = await import('./catalogue-helpers');
    expect(planOptionLabel({ planName: 'Free', tierId: 4, isFree: true })).toBe('Free — no charge (Enterprise menus)');
    expect(planOptionLabel({ planName: 'CRM Basic', tierId: 1, isFree: false })).toBe('CRM Basic · Basic');
    expect(onlyFreePlans([{ isFree: true }])).toBe(true);
    expect(onlyFreePlans([{ isFree: true }, { isFree: false }])).toBe(false);
    expect(onlyFreePlans([])).toBe(false);
  });
});
