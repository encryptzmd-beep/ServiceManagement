import { PaymentLine, PriceRow, RecordPayment } from '../platform-api';
import { PLATFORM_NAV } from '../shell/platform-shell';
import { upgradeProblem } from '../../Auth/company-entitlement';
import {
  TILES, amountInWords, extendProblem, isGstin, lineAmount, lineGst, nextPeriodStart, paymentProblem, paymentTotals, periodEnd,
  profileProblem, stateName,
} from './billing-helpers';

const line = (change: Partial<PaymentLine> = {}): PaymentLine => ({
  kind: 'Plan', moduleId: 1, planId: 2, users: null, billingCycle: 'Yearly', periods: 1, fromDate: '2026-12-08', toDate: '2027-12-07',
  description: 'Service Management Professional plan', taxable: 12000, gstPercent: 18, ...change,
});

const payment = (change: Partial<RecordPayment> = {}): RecordPayment => ({
  requestKey: '7d1c3a52-1f0e-4c55-9b4a-2b8f7c3e9a10', companyId: 4, mode: 'UPI', reference: 'UTR 4211 0098', paidOn: '2026-12-08',
  notes: '', buyerName: 'Thrissur Cool Services', buyerGstin: '32AAPFU0939F1Z4', buyerStateCode: '32', buyerAddress: 'Round North, Thrissur',
  upgradeRequestId: null, lines: [line()], ...change,
});

describe('GSTIN', () => {
  it('accepts real GSTINs and checks the last character', () => {
    expect(isGstin('27AAPFU0939F1ZV')).toBe(true);
    expect(isGstin('29AAGCB7383J1Z4')).toBe(true);
    expect(isGstin('33aaach7409r1z8')).toBe(true);           // lower case is read as upper case
    expect(isGstin('27AAPFU0939F1ZA')).toBe(false);          // wrong check character
    expect(isGstin('99AAPFU0939F1ZV')).toBe(false);          // no such state
    expect(isGstin('27AAPFU0939F1Z')).toBe(false);
    expect(isGstin('')).toBe(false);
  });

  it('names the state of a code', () => {
    expect(stateName('32')).toBe('Kerala');
    expect(stateName('29')).toBe('Karnataka');
  });
});

describe('GST of a line', () => {
  it('splits CGST and SGST within the state and rounds each to the paisa', () => {
    expect(lineGst(999.99, 18, false)).toEqual({ cgst: 90, sgst: 90, igst: 0, total: 1179.99 });
    expect(lineGst(10000, 18, false)).toEqual({ cgst: 900, sgst: 900, igst: 0, total: 11800 });
  });

  it('charges IGST outside the state', () => {
    expect(lineGst(10000, 18, true)).toEqual({ cgst: 0, sgst: 0, igst: 1800, total: 11800 });
    expect(lineGst(0.05, 18, true).igst).toBe(0.01);         // 0.009 rounds up to a paisa
  });

  it('adds the lines in paise', () => {
    const t = paymentTotals([{ taxable: 0.1, gstPercent: 18 }, { taxable: 0.2, gstPercent: 18 }], false);
    expect(t.taxable).toBe(0.3);
    expect(t.total).toBe(0.36);
  });
});

describe('periods', () => {
  it('ends the day before the same day of the next period', () => {
    expect(periodEnd('2026-01-01', 'Monthly', 2)).toBe('2026-02-28');
    expect(periodEnd('2026-12-08', 'Yearly', 1)).toBe('2027-12-07');
    expect(periodEnd('2026-01-31', 'Monthly', 1)).toBe('2026-02-27');
    expect(periodEnd('2026-04-01', 'Quarterly', 1)).toBe('2026-06-30');
  });

  it('continues a paid period of the same plan, else starts today', () => {
    const sub = { state: 'Active' as const, planId: 2, periodEndsOn: '2027-03-31T00:00:00' };
    expect(nextPeriodStart(sub, 2, '2026-12-08')).toBe('2027-04-01');
    expect(nextPeriodStart(sub, 3, '2026-12-08')).toBe('2026-12-08');
    expect(nextPeriodStart({ ...sub, state: 'Trial' }, 2, '2026-12-08')).toBe('2026-12-08');
    expect(nextPeriodStart(null, 2, '2026-12-08')).toBe('2026-12-08');
  });

  it('prices some periods from the price of the day', () => {
    const prices: PriceRow[] = [{ planId: 2, billingCycle: 'Yearly', price: 12000, gstPercent: 18, effectiveFrom: '2026-01-01T00:00:00', effectiveTo: null, isCurrent: true }];
    expect(lineAmount(prices, 'Yearly', '2026-12-08', 2)).toEqual({ taxable: 24000, gstPercent: 18 });
    expect(lineAmount(prices, 'Yearly', '2026-12-08', 1, 3)).toEqual({ taxable: 36000, gstPercent: 18 });
    expect(lineAmount(prices, 'Monthly', '2026-12-08', 1)).toBeNull();
  });
});

describe('amount in words', () => {
  it('writes rupees and paise the Indian way', () => {
    expect(amountInWords(1651.99)).toBe('Rupees One Thousand Six Hundred Fifty One and Ninety Nine Paise Only');
    expect(amountInWords(11800)).toBe('Rupees Eleven Thousand Eight Hundred Only');
    expect(amountInWords(12345678)).toBe('Rupees One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight Only');
    expect(amountInWords(0)).toBe('Rupees Zero Only');
  });
});

describe('forms', () => {
  it('checks a payment as the API does', () => {
    const today = '2026-12-08';
    expect(paymentProblem(payment(), today)).toBeNull();
    expect(paymentProblem(payment({ paidOn: '2026-12-09' }), today)).toContain('future');
    expect(paymentProblem(payment({ buyerGstin: '27AAPFU0939F1ZV' }), today)).toContain('state');
    expect(paymentProblem(payment({ buyerGstin: '32AAPFU0939F1ZA' }), today)).toContain('not valid');
    expect(paymentProblem(payment({ lines: [] }), today)).toContain('at least one');
    expect(paymentProblem(payment({ lines: [line(), line()] }), today)).toContain('once');
    expect(paymentProblem(payment({ lines: [line({ kind: 'Users', moduleId: null, planId: null, users: 0 })] }), today)).toContain('extra users');
    expect(paymentProblem(payment({ lines: [line({ taxable: 10.005 })] }), today)).toContain('two decimals');
    expect(paymentProblem(payment({ lines: [line({ toDate: '2026-12-01' })] }), today)).toContain('dates');
  });

  it('checks the seller details', () => {
    const p = { sellerName: 'Encryptz Technologies', sellerGstin: '29AAGCB7383J1Z4', sellerStateCode: '29', sellerAddress: 'Bengaluru',
      sellerEmail: null, sellerPhone: null, sacCode: '997331', invoicePrefix: 'EZ', rowVer: '0x01' };
    expect(profileProblem(p)).toBeNull();
    expect(profileProblem({ ...p, sellerStateCode: '32' })).toContain('state');
    expect(profileProblem({ ...p, sacCode: '99' })).toContain('SAC');
    expect(profileProblem({ ...p, invoicePrefix: 'EZ/1' })).toContain('prefix');
  });

  it('checks an extension', () => {
    expect(extendProblem({ newEndsOn: '2026-12-20', reason: 'Payment promised' }, '2026-12-15', false, '2026-12-08')).toBeNull();
    expect(extendProblem({ newEndsOn: '2026-12-10', reason: 'x' }, '2026-12-15', false, '2026-12-08')).toContain('after');
    expect(extendProblem({ newEndsOn: '2026-12-10', reason: 'x' }, '2026-12-15', true, '2026-12-08')).toBeNull();   // from grace
    expect(extendProblem({ newEndsOn: '2026-12-01', reason: 'x' }, null, false, '2026-12-08')).toContain('past');
    expect(extendProblem({ newEndsOn: '2026-12-20', reason: ' ' }, null, false, '2026-12-08')).toContain('reason');
  });

  it('checks an upgrade request of a company', () => {
    expect(upgradeProblem({ kind: 'Users', moduleKey: null, wantedPlanId: null, wantedUsers: 3, note: '' })).toBeNull();
    expect(upgradeProblem({ kind: 'Users', moduleKey: null, wantedPlanId: null, wantedUsers: 0, note: '' })).toContain('users');
    expect(upgradeProblem({ kind: 'Plan', moduleKey: null, wantedPlanId: null, wantedUsers: null, note: '' })).toContain('plan');
  });
});

describe('console', () => {
  it('has one tile for each count of the dashboard', () => {
    expect(TILES.map(t => t.key)).toEqual(
      ['ActiveTenants', 'TrialsEnding', 'InGrace', 'DroppedToFree', 'DueThisMonth', 'Unassigned', 'Suspended', 'ProvisionFailed', 'UpgradeRequests']);
  });

  it('lists the billing screens with the permission the API asks for', () => {
    const perm = (key: string) => PLATFORM_NAV.find(n => n.key === key)?.permission;
    // the billing dashboard and Payments and invoices are off the sidebar since 2026-12-13 (they still open from their address)
    expect(perm('/platform/dashboard')).toBeUndefined();
    expect(perm('/platform/invoices')).toBeUndefined();
    expect(perm('/platform/upgrade-requests')).toBe('tenants.view');
  });
});
