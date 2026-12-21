import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { FinanceCashBankComponent } from './finance-cash-bank-component';
import { belowText, cbFind, monthKey, monthName, neighbour } from './cash-bank-rules';
import { tbMatches } from './trial-balance-rules';

const g = (id: number, parentGroupId: number | null, level: number, name: string, opening: number, debit: number, credit: number) =>
  ({ kind: 'G' as const, id, parentGroupId, level, name, nature: 1, isActive: true, opening, debit, credit, closing: opening + debit - credit });
const l = (id: number, parentGroupId: number, level: number, name: string, opening: number, debit = 0, credit = 0) =>
  ({ kind: 'L' as const, id, parentGroupId, level, name, nature: 1, isActive: true, opening, debit, credit, closing: opening + debit - credit });

/** Koratty, FY 2026-27: an OD, a bank and two cash ledgers; the petty cash went below zero on 14-12-2026. */
const ROWS = [
  g(17, null, 0, 'Bank OD A/c', -48500, 0, 0), l(42, 17, 1, 'SBI OD Account', -48500),
  g(16, null, 0, 'Bank Accounts', 185000, 15000, 36500), l(28, 16, 1, 'Federal Bank - Current A/c', 185000, 15000, 36500),
  g(18, null, 0, 'Cash-in-Hand', 12400, 5350, 5100), l(1, 18, 1, 'Main Cash', 12400, 5000, 4750), l(7, 18, 1, 'Petty Cash - Service Van', 0, 350, 350),
];
const CB = {
  from: '2026-04-01T00:00:00', to: '2027-03-31T00:00:00', booksStart: '2026-04-01T00:00:00', branchName: 'Koratty', rows: ROWS,
  belowZero: [{ ledgerId: 7, date: '2026-12-14T00:00:00', balance: -350 }],
  opening: 148900, debit: 20350, credit: 41600, closing: 127650, ledgers: 4,
};
const month = (m: number, y: number, debit = 0, credit = 0, closing = 185000) => {
  const last = new Date(y, m, 0).getDate();
  return { from: `${y}-${String(m).padStart(2, '0')}-01T00:00:00`, to: `${y}-${String(m).padStart(2, '0')}-${last}T00:00:00`, debit, credit, closing };
};
const MONTHS = {
  from: '2026-04-01T00:00:00', to: '2027-03-31T00:00:00', branchName: 'Koratty', ledgerId: 28, name: 'Federal Bank - Current A/c', groupName: 'Bank Accounts', kind: 2,
  opening: 185000, debit: 15000, credit: 36500, closing: 163500,
  months: [4, 5, 6, 7, 8, 9, 10, 11].map(m => month(m, 2026)).concat([month(12, 2026, 15000, 36500, 163500), month(1, 2027, 0, 0, 163500), month(2, 2027, 0, 0, 163500), month(3, 2027, 0, 0, 163500)]),
};

describe('cash / bank book rules', () => {
  it('month names, cut months, keys; the below-zero text', () => {
    expect(monthName({ from: '2026-12-01T00:00:00', to: '2026-12-31T00:00:00' })).toBe('December 2026');
    expect(monthName({ from: '2026-12-15', to: '2026-12-31' })).toBe('15 – 31 December 2026');
    expect(monthName({ from: '2027-02-01', to: '2027-02-10' })).toBe('1 – 10 February 2027');
    expect(monthKey({ from: '2026-12-01T00:00:00' })).toBe(202612);
    expect(belowText(CB.belowZero[0])).toBe('below zero on 14-12-2026 (−350.00)');
    expect(belowText(undefined)).toBe('');
  });

  it('previous / next ledger in list order; the find keeps the groups of what it matches', () => {
    expect(neighbour(ROWS, 28, 1)?.name).toBe('Main Cash');
    expect(neighbour(ROWS, 28, -1)?.name).toBe('SBI OD Account');
    expect(neighbour(ROWS, 42, -1)).toBeNull();
    expect(neighbour(ROWS, 7, 1)).toBeNull();
    expect(cbFind(ROWS, 'petty', r => tbMatches(r, 'petty')).map(r => r.name)).toEqual(['Cash-in-Hand', 'Petty Cash - Service Van']);
    expect(cbFind(ROWS, '', () => false).length).toBe(ROWS.length);
  });
});

describe('FinanceCashBankComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  let api: any;
  const all = { view: true, create: true, edit: true, delete: true };

  const create = async (query = '', rights: any = { cashBank: { view: true }, ledgerReport: { view: true }, receipt: all, payment: all, journal: all, contra: all }) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, ...rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceCashBankComponent],
      providers: [provideRouter([{ path: '**', component: FinanceCashBankComponent }]), { provide: FinanceService, useValue: api }],
    });
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/finance/reports/cash-bank' + query);
    const fixture = TestBed.createComponent(FinanceCashBankComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise(r => setTimeout(r));
    fixture.detectChanges();
    return { fixture, router, c: fixture.componentInstance, text: () => (fixture.nativeElement as HTMLElement).textContent! };
  };
  const key = (k: string, extra: KeyboardEventInit = {}) => { const e = new KeyboardEvent('keydown', { key: k, cancelable: true, bubbles: true, ...extra }); document.dispatchEvent(e); return e; };

  beforeEach(() => { api = { cashBank: vi.fn(() => ok(CB)), cashBankMonths: vi.fn(() => ok(MONTHS)) }; });

  it('opens This FY with every cash and bank ledger, the totals and the cash below zero mark', async () => {
    const { c, text } = await create();
    const q = api.cashBank.mock.calls[0][0];
    expect(q.from).toMatch(/-04-01$/);
    expect(q.to).toMatch(/-03-31$/);
    expect(q.zero).toBe(false);
    const t = text();
    expect(t).toContain('Federal Bank - Current A/c');
    expect(t).toContain('48,500.00 Cr');
    expect(t).toContain('1,27,650.00 Dr');
    expect(t).toContain('below zero on 14-12-2026 (−350.00)');
    expect(t).toContain('1 ledger');
    expect(c.selected()?.name).toBe('SBI OD Account');                 // the first ledger, not a group
    c.toggleZero();
    expect(api.cashBank.mock.calls.at(-1)[0].zero).toBe(true);
  });

  it('Enter shows the month summary; Enter on a month opens its Ledger report with the way back to that month; Esc goes back', async () => {
    const { c, fixture, router, text } = await create();
    c.cursor.set(3);                                                      // Federal Bank
    key('Enter');
    fixture.detectChanges();
    expect(api.cashBankMonths).toHaveBeenCalledWith(28, expect.objectContaining({ from: expect.stringMatching(/-04-01$/) }));
    expect(c.ledger()).toBe(28);
    expect(c.selectedMonth()?.from).toContain('2026-12-01');           // the first month with entries
    expect(text()).toContain('December 2026');
    expect(text()).toContain('1,63,500.00 Dr');
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    key('Enter');
    const [path, extras] = nav.mock.calls.find(x => x[0]?.[0] === '/finance/reports/ledger')!;
    expect(path).toEqual(['/finance/reports/ledger']);
    expect(extras!.queryParams).toMatchObject({ ledger: 28, p: 'range', from: '2026-12-01', to: '2026-12-31' });
    expect(String(extras!.queryParams!['back'])).toContain('m=202612');
    expect(String(extras!.queryParams!['backName'])).toBe('Cash / Bank book: Federal Bank - Current A/c');
    nav.mockRestore();
    key('Escape');
    expect(c.ledger()).toBeNull();
    expect(c.selected()?.name).toBe('Federal Bank - Current A/c');
  });

  it('PgDn on the month summary opens the next ledger; coming back selects the month (m) or the ledger (at)', async () => {
    const a = await create('?l=28&m=202701');
    expect(a.c.selectedMonth()?.from).toContain('2027-01-01');
    key('PageDown');
    expect(a.c.ledger()).toBe(1);
    expect(api.cashBankMonths.mock.calls.at(-1)[0]).toBe(1);
    const b = await create('?at=1');
    expect(b.c.selected()?.name).toBe('Main Cash');
  });

  it('F5 makes a payment from the selected ledger with the way back to its row; F8 is not built', async () => {
    const { c, router } = await create();
    c.cursor.set(c.rows().findIndex(x => x.id === 1));
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    expect(key('F5').defaultPrevented).toBe(true);
    const [path, extras] = nav.mock.calls.find(x => String(x[0]?.[0]).startsWith('/finance/vouchers'))!;
    expect(path).toEqual(['/finance/vouchers/payment']);
    expect(extras!.queryParams).toMatchObject({ open: 'new', ledger: 1 });
    expect(String(extras!.queryParams!['back'])).toContain('at=1');
    nav.mockClear();
    key('F8');
    expect(nav.mock.calls.some(x => String(x[0]?.[0]).startsWith('/finance/vouchers'))).toBe(false);
  });

  it('without the Ledger report right a month does not open; without View the book is not loaded', async () => {
    const a = await create('?l=28', { cashBank: { view: true } });
    const nav = vi.spyOn(a.router, 'navigate').mockResolvedValue(true);
    key('Enter');
    expect(nav.mock.calls.some(x => x[0]?.[0] === '/finance/reports/ledger')).toBe(false);
    nav.mockRestore();
    const b = await create('', { cashBank: { view: false } });
    expect(b.text()).toContain('You do not have View on Finance › Cash Bank Book');
  });
});
