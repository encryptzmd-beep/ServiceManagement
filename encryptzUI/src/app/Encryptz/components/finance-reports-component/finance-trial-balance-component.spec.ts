import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { FinanceTrialBalanceComponent } from './finance-trial-balance-component';
import { closingCols, drcr, tbCrumbs, tbMatches, tbVisible } from './trial-balance-rules';

const g = (id: number, parentGroupId: number | null, level: number, name: string, opening: number, debit: number, credit: number) =>
  ({ kind: 'G' as const, id, parentGroupId, level, name, nature: 1, isActive: true, opening, debit, credit, closing: opening + debit - credit });
const l = (id: number, parentGroupId: number, level: number, name: string, opening: number, debit = 0, credit = 0) =>
  ({ kind: 'L' as const, id, parentGroupId, level, name, nature: 1, isActive: true, opening, debit, credit, closing: opening + debit - credit });

/** Koratty, FY 2026-27: capital, a bank and a debtor under Current Assets, rent; openings 26,000 short on the credit side. */
const ROWS = [
  g(2, null, 0, 'Capital Account', -257900, 0, 0), l(29, 2, 1, 'Capital - Leo Joseph', -257900),
  g(3, null, 0, 'Current Assets', 260500, 15000, 51500),
  g(16, 3, 1, 'Bank Accounts', 185000, 15000, 36500), l(28, 16, 2, 'Federal Bank - Current A/c', 185000, 15000, 36500),
  g(27, 3, 1, 'Sundry Debtors', 75500, 0, 15000), l(39, 27, 2, 'Mary Thomas Clinic', 27500, 0, 15000), l(33, 27, 2, 'ABC HOSPITAL', 48000),
  g(8, null, 0, 'Indirect Expenses', 0, 25000, 0), l(37, 8, 1, 'Rent Koratty', 0, 25000),
];
const TB = {
  from: '2026-04-01T00:00:00', to: '2027-03-31T00:00:00', booksStart: '2026-04-01T00:00:00', fyStart: '2026-04-01T00:00:00', branchName: 'Koratty', rows: ROWS,
  openingDifference: 2600, openingsDebit: 260500, openingsCredit: 257900, periodDebit: 40000, periodCredit: 40000,
  closingDebit: 249000, closingCredit: 249000, ledgers: 6,
};

describe('trial balance rules', () => {
  it('condensed shows the first level; Detailed the whole tree; inside a group its own rows, indented from there', () => {
    expect(tbVisible(ROWS, null, false).map(x => x.row.name)).toEqual(['Capital Account', 'Current Assets', 'Indirect Expenses']);
    expect(tbVisible(ROWS, null, true).length).toBe(ROWS.length);
    expect(tbVisible(ROWS, 3, false).map(x => x.row.name)).toEqual(['Bank Accounts', 'Sundry Debtors']);
    expect(tbVisible(ROWS, 3, true).map(x => [x.row.name, x.indent])).toEqual([
      ['Bank Accounts', 0], ['Federal Bank - Current A/c', 1], ['Sundry Debtors', 0], ['Mary Thomas Clinic', 1], ['ABC HOSPITAL', 1]]);
    expect(tbVisible(ROWS, 99, true)).toEqual([]);
  });

  it('the crumb runs from the top to the opened group; Dr / Cr text and columns; find by name or amount', () => {
    expect(tbCrumbs(ROWS, 27).map(x => x.name)).toEqual(['Current Assets', 'Sundry Debtors']);
    expect(tbCrumbs(ROWS, null)).toEqual([]);
    expect(drcr(163500)).toBe('1,63,500.00 Dr');
    expect(drcr(-257900)).toBe('2,57,900.00 Cr');
    expect(drcr(0)).toBe('');
    expect(closingCols(-46000)).toEqual({ debit: null, credit: 46000 });
    expect(closingCols(0)).toEqual({ debit: null, credit: null });
    expect(tbMatches(ROWS[4], 'federal')).toBe(true);
    expect(tbMatches(ROWS[4], '1,63,500')).toBe(true);
    expect(tbMatches(ROWS[4], 'clinic')).toBe(false);
  });
});

describe('FinanceTrialBalanceComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  let api: any;
  const all = { view: true, create: true, edit: true, delete: true };

  const create = async (query = '', rights: any = { trialBalance: { view: true }, ledgerReport: { view: true }, receipt: all, payment: all, journal: all, contra: all }) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, ...rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceTrialBalanceComponent],
      providers: [provideRouter([{ path: '**', component: FinanceTrialBalanceComponent }]), { provide: FinanceService, useValue: api }],
    });
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/finance/reports/trial-balance' + query);
    const fixture = TestBed.createComponent(FinanceTrialBalanceComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise(r => setTimeout(r));
    fixture.detectChanges();
    return { fixture, router, c: fixture.componentInstance, text: () => (fixture.nativeElement as HTMLElement).textContent! };
  };
  const key = (k: string, extra: KeyboardEventInit = {}) => { const e = new KeyboardEvent('keydown', { key: k, cancelable: true, bubbles: true, ...extra }); document.dispatchEvent(e); return e; };

  beforeEach(() => { api = { trialBalance: vi.fn(() => ok(TB)) }; });

  it('opens This FY with the top groups, the difference row and the Grand Total', async () => {
    const { text } = await create();
    const q = api.trialBalance.mock.calls[0][0];
    expect(q.from).toMatch(/-04-01$/);
    expect(q.to).toMatch(/-03-31$/);
    expect(q.zero).toBe(false);
    const t = text();
    expect(t).toContain('Capital Account');
    expect(t).not.toContain('Federal Bank');
    expect(t).toContain('Difference in opening balances');
    expect(t).toContain('2,600.00 Cr');
    expect(t).toContain('Grand Total');
    expect(t).toContain('2,49,000.00');
  });

  it('Alt+F5 shows the ledgers, Ctrl+B the opening and period columns; Show zero balances asks again', async () => {
    const { c, fixture, text } = await create();
    expect(key('F5', { altKey: true }).defaultPrevented).toBe(true);
    expect(key('b', { ctrlKey: true }).defaultPrevented).toBe(true);
    fixture.detectChanges();
    expect(c.detailed()).toBe(true);
    expect(c.opening()).toBe(true);
    expect(text()).toContain('Federal Bank - Current A/c');
    expect(text()).toContain('1,85,000.00 Dr');
    c.toggleZero();
    expect(api.trialBalance.mock.calls.at(-1)[0].zero).toBe(true);
  });

  it('Enter opens a group, Esc goes back up onto it; Enter on a ledger opens its Ledger report with the way back', async () => {
    const { c, router } = await create();
    c.cursor.set(1);                                                      // Current Assets
    key('Enter');
    expect(c.group()).toBe(3);
    expect(c.rows().map(x => x.row.name)).toEqual(['Bank Accounts', 'Sundry Debtors']);
    key('Enter');                                                         // Bank Accounts
    expect(c.group()).toBe(16);
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    key('Enter');                                                         // Federal Bank
    const [path, extras] = nav.mock.calls.find(x => x[0]?.[0] === '/finance/reports/ledger')!;
    expect(path).toEqual(['/finance/reports/ledger']);
    expect(extras!.queryParams).toMatchObject({ ledger: 28, p: 'range', from: '2026-04-01', to: '2027-03-31' });
    expect(String(extras!.queryParams!['backName'])).toContain('Trial Balance › Bank Accounts');
    nav.mockRestore();
    key('Escape');
    expect(c.group()).toBe(3);
    expect(c.selected()?.name).toBe('Bank Accounts');
    key('Escape');
    expect(c.group()).toBeNull();
    expect(c.selected()?.name).toBe('Current Assets');
  });

  it('coming back from a ledger selects its row (or its top group in the condensed view)', async () => {
    const a = await create('?g=27&row=33');
    expect(a.c.selected()?.name).toBe('ABC HOSPITAL');
    const b = await create('?row=33');
    expect(b.c.selected()?.name).toBe('Current Assets');
  });

  it('F5 makes a payment with the way back; without the Ledger report right a ledger does not open', async () => {
    const { c, router } = await create('?d=1', { trialBalance: { view: true }, payment: all });
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    expect(key('F5').defaultPrevented).toBe(true);
    const [path, extras] = nav.mock.calls.find(x => String(x[0]?.[0]).startsWith('/finance/vouchers'))!;
    expect(path).toEqual(['/finance/vouchers/payment']);
    expect(extras!.queryParams).toMatchObject({ open: 'new' });
    expect(String(extras!.queryParams!['back'])).toContain('/finance/reports/trial-balance');
    nav.mockClear();
    c.cursor.set(c.rows().findIndex(x => x.row.id === 28 && x.row.kind === 'L'));
    key('Enter');
    expect(nav.mock.calls.some(x => x[0]?.[0] === '/finance/reports/ledger')).toBe(false);
  });

  it('without View the Trial Balance is not loaded', async () => {
    const { text } = await create('', { trialBalance: { view: false } });
    expect(api.trialBalance).not.toHaveBeenCalled();
    expect(text()).toContain('You do not have View on Finance › Trial Balance');
  });
});

describe('FinanceTrialBalanceComponent as Accounts › Group Summary', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  it('uses the Accounts right and its own endpoint, opening columns on; Alt+F1 opens the Group Vouchers of the group', async () => {
    const { RouterTestingHarness } = await import('@angular/router/testing');
    const api: any = { groupSummary: vi.fn(() => ok(TB)), trialBalance: vi.fn(), me: () => ok({ userId: 1, isOwner: false, enabled: true, accounts: { view: true } }) };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [provideRouter([{ path: 'finance/reports/accounts/group-summary', component: FinanceTrialBalanceComponent, data: { groupSummary: true } }, { path: '**', children: [] }]),
                  { provide: FinanceService, useValue: api }],
    });
    const harness = await RouterTestingHarness.create();
    const c = await harness.navigateByUrl('/finance/reports/accounts/group-summary?g=27', FinanceTrialBalanceComponent);
    await new Promise(r => setTimeout(r));
    harness.detectChanges();
    expect(api.groupSummary).toHaveBeenCalled();
    expect(api.trialBalance).not.toHaveBeenCalled();
    expect(c.opening()).toBe(true);
    expect(harness.routeNativeElement!.textContent).toContain('Group Summary');
    const router = TestBed.inject(Router);
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const e = new KeyboardEvent('keydown', { key: 'F1', altKey: true, cancelable: true, bubbles: true });
    document.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    const [path, extras] = nav.mock.calls.find(x => x[0]?.[0] === '/finance/reports/accounts/group-vouchers')!;
    expect(path).toEqual(['/finance/reports/accounts/group-vouchers']);
    expect(extras!.queryParams).toMatchObject({ g: 27, p: 'range' });
  });
});
