import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { FinanceBalanceSheetComponent } from './finance-balance-sheet-component';
import { FinanceProfitLossComponent } from './finance-profit-loss-component';
import { bsSides, bsTreeOf, bsVertical } from './balance-sheet-rules';
import { PlLine, plAmount, plMatches } from './profit-loss-rules';

/** closing: debit balance positive, credit balance negative (as the Trial Balance rows). */
const row = (kind: 'G' | 'L', id: number, parentGroupId: number | null, level: number, name: string, closing: number, nature: number, opening = closing) =>
  ({ kind, id, parentGroupId, level, name, nature, isActive: true, opening, debit: Math.max(closing - opening, 0), credit: Math.max(opening - closing, 0), closing });

/** Koratty as at 31-03-2027: capital, an OD, creditors; a van, the bank and a debtor; profit 45,670. */
const BS = {
  from: '2026-04-01T00:00:00', to: '2027-03-31T00:00:00', booksStart: '2026-04-01T00:00:00', branchName: 'Koratty',
  liabilities: [row('G', 2, null, 0, 'Capital Account', -500000, 2), row('L', 29, 2, 1, 'Capital - Leo Joseph', -500000, 2),
                row('G', 11, null, 0, 'Loans (Liability)', -48500, 2), row('G', 17, 11, 1, 'Bank OD A/c', -48500, 2), row('L', 42, 17, 2, 'SBI OD Account', -48500, 2),
                row('G', 4, null, 0, 'Current Liabilities', -112680, 2, -50000), row('L', 24, 4, 1, 'Kerala Electricals Supply', -112680, 2, -50000)],
  assets: [row('G', 7, null, 0, 'Fixed Assets', 285000, 1), row('L', 70, 7, 1, 'Service Van KL-08-BX-4521', 285000, 1),
           row('G', 3, null, 0, 'Current Assets', 421850, 1, 305000), row('L', 28, 3, 1, 'Federal Bank - Current A/c', 163500, 1, 185000), row('L', 39, 3, 1, 'Mary Thomas Clinic', 258350, 1, 120000)],
  plOpening: 0, plCurrent: 45670, plTransferred: 0, plTotal: 45670, difference: 0, openingDifference: 0,
  total: 706850, totalAssets: 706850, totalLiabilities: 706850,
  ownFunds: 545670, otherLiabilities: 161180, currentAssets: 421850, currentLiabilities: 112680, workingCapital: 309170, currentRatio: 3.74,
};
/** The openings are 26,000 more Dr and the period made a loss. */
const DIFF = { ...BS, plCurrent: -20000, plTotal: -20000, difference: 26000 + 0, totalLiabilities: 706850, totalAssets: 706850 };
const names = (ls: PlLine[]) => ls.map(l => l.kind === 'gap' ? '-' : l.name);

describe('balance sheet rules', () => {
  it('horizontal: liabilities with the Profit & Loss A/c on the left, assets on the right, level, the same Total', () => {
    const { left, right } = bsSides(BS as any, false);
    expect(left.length).toBe(right.length);
    expect(names(left)).toEqual(['Capital Account', 'Loans (Liability)', 'Current Liabilities', 'Profit & Loss A/c', 'Total']);
    expect(names(right)).toEqual(['Fixed Assets', 'Current Assets', '-', '-', 'Total']);
    expect(left[0].amount).toBe(500000);                                   // a credit shown positive on its own side
    expect(left[3].note).toBe('Opening 0.00 · this period 45,670.00');
    expect(left.at(-1)!.amount).toBe(706850);
    expect(right.at(-1)!.amount).toBe(706850);
  });

  it('Detailed shows the sub-groups, ledgers and the parts of the profit line; a difference and a loss are marked', () => {
    const { left } = bsSides({ ...BS, plOpening: 10000, plCurrent: 40670, plTransferred: -5000, plTotal: 45670 } as any, true);
    const loans = left.findIndex(l => l.name === 'Loans (Liability)');
    expect(left.slice(loans, loans + 3).map(l => [l.name, l.inner])).toEqual([['Loans (Liability)', false], ['Bank OD A/c', true], ['SBI OD Account', true]]);
    const pl = left.findIndex(l => l.kind === 'pl');
    expect(left.slice(pl + 1, pl + 4).map(l => [l.name, l.amount, l.kind])).toEqual([['Opening Balance', 10000, 'part'], ['Current Period', 40670, 'part'], ['Transferred', -5000, 'part']]);
    const d = bsSides(DIFF as any, false);
    expect(names(d.left)).toContain('Difference in opening balances');
    expect(names(d.right)).not.toContain('Difference in opening balances');
    const plLine = d.left.find(l => l.kind === 'pl')!;
    expect(plLine.loss).toBe(true);
    expect(plAmount(plLine)).toBe('(20,000.00)');
    const onRight = bsSides({ ...DIFF, difference: -4330 } as any, false);
    expect(onRight.right.find(l => l.kind === 'diff')!.amount).toBe(4330);
  });

  it('vertical: Capital and Liabilities with their total, then Assets with theirs; the tree of a group; find', () => {
    const v = bsVertical(BS as any, false);
    expect(names(v)).toEqual(['Capital and Liabilities', 'Capital Account', 'Loans (Liability)', 'Current Liabilities', 'Profit & Loss A/c', 'Total',
                              'Assets', 'Fixed Assets', 'Current Assets', 'Total']);
    expect(bsTreeOf(BS as any, 17)?.credit).toBe(true);
    expect(bsTreeOf(BS as any, 3)?.credit).toBe(false);
    expect(bsTreeOf(BS as any, 99)).toBeNull();
    expect(bsVertical(BS as any, true).filter(l => plMatches(l, 'federal')).map(l => l.name)).toEqual(['Federal Bank - Current A/c']);
    expect(v.filter(l => plMatches(l, 'profit')).map(l => l.kind)).toEqual(['pl']);   // the profit line opens
  });
});

describe('FinanceBalanceSheetComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  let api: any;
  const all = { view: true, create: true, edit: true, delete: true };
  const rights = { balanceSheet: { view: true }, profitLoss: { view: true }, ledgerReport: { view: true }, receipt: all, payment: all, journal: all, contra: all };

  const create = async (query = '', r: any = rights) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, ...r });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceBalanceSheetComponent],
      providers: [provideRouter([{ path: '**', component: FinanceBalanceSheetComponent }]), { provide: FinanceService, useValue: api }],
    });
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/finance/reports/balance-sheet' + query);
    const fixture = TestBed.createComponent(FinanceBalanceSheetComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise(res => setTimeout(res));
    fixture.detectChanges();
    return { fixture, router, c: fixture.componentInstance, text: () => (fixture.nativeElement as HTMLElement).textContent! };
  };
  const key = (k: string, extra: KeyboardEventInit = {}) => { const e = new KeyboardEvent('keydown', { key: k, cancelable: true, bubbles: true, ...extra }); document.dispatchEvent(e); return e; };

  beforeEach(() => { api = { balanceSheet: vi.fn(() => ok(BS)), profitLoss: vi.fn(() => ok(null)) }; });

  it('opens This FY as at the year end with the two sides, the strip and the first group selected', async () => {
    const { c, text } = await create();
    const q = api.balanceSheet.mock.calls[0][0];
    expect(q.from).toMatch(/-04-01$/);
    expect(q.to).toMatch(/-03-31$/);
    const t = text();
    expect(t).toContain('Capital and Liabilities');
    expect(t).toContain('7,06,850.00');
    expect(t).toContain('3,09,170.00');
    expect(t).toContain('3.74');
    expect(c.selected()?.name).toBe('Capital Account');
    expect(c.sm(-2500)).toBe('(2,500.00)');
  });

  it('arrows move in a side and across; Alt+F5 Detailed and Ctrl+V vertical keep the selection', async () => {
    const { c } = await create();
    key('ArrowDown'); key('ArrowDown'); key('ArrowDown');
    expect(c.selected()?.kind).toBe('pl');
    key('ArrowRight');
    expect(c.selected()?.name).toBe('Current Assets');
    key('F5', { altKey: true });
    expect(c.detailed()).toBe(true);
    expect(c.sides().right.some(l => l.name === 'Federal Bank - Current A/c')).toBe(true);
    key('v', { ctrlKey: true });
    expect(c.isVertical()).toBe(true);
    expect(c.selected()?.name).toBe('Current Assets');
  });

  it('Enter opens the Group Summary, a sub-group in place, then a ledger with the way back; Esc goes up', async () => {
    const { c, router } = await create();
    c.selKey.set('G11');
    key('Enter');
    expect(c.group()).toBe(11);
    expect(c.grows().map(x => x.row.name)).toEqual(['Bank OD A/c', 'SBI OD Account']);
    key('Enter');
    expect(c.group()).toBe(17);
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    key('Enter');
    const [path, extras] = nav.mock.calls.find(x => x[0]?.[0] === '/finance/reports/ledger')!;
    expect(path).toEqual(['/finance/reports/ledger']);
    expect(extras!.queryParams).toMatchObject({ ledger: 42, p: 'range' });
    expect(String(extras!.queryParams!['backName'])).toBe('Balance Sheet › Bank OD A/c: as at 31-03-2027');
    nav.mockRestore();
    key('Escape');
    expect(c.group()).toBe(11);
    key('Escape');
    expect(c.group()).toBeNull();
    expect(c.selected()?.name).toBe('Loans (Liability)');
  });

  it('Enter on the Profit & Loss A/c opens the Profit & Loss of the period; back there selects the line (at=pl) or the ledger (row)', async () => {
    const { c, router } = await create();
    c.selKey.set('pl');
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    key('Enter');
    const [path, extras] = nav.mock.calls.find(x => x[0]?.[0] === '/finance/reports/profit-loss')!;
    expect(path).toEqual(['/finance/reports/profit-loss']);
    expect(extras!.queryParams).toMatchObject({ p: 'range', from: '2026-04-01' });
    expect(String(extras!.queryParams!['back'])).toContain('/finance/reports/balance-sheet');
    nav.mockRestore();
    expect((await create('?at=pl')).c.selected()?.kind).toBe('pl');
    expect((await create('?row=24')).c.selected()?.name).toBe('Current Liabilities');
    expect((await create('?g=3&row=39')).c.gselected()?.name).toBe('Mary Thomas Clinic');
  });

  it('the entered closing stock under Stock-in-Hand opens the Closing Stock page, and back selects it', async () => {
    const stock = { ...BS, closingStockOn: '2026-12-31T00:00:00',
      assets: [...BS.assets, row('G', 25, 3, 1, 'Stock-in-Hand', 90000, 1), row('L', -1, 25, 2, 'Closing Stock', 90000, 1)] };
    api.balanceSheet = vi.fn(() => ok(stock));
    const { c, router, text, fixture } = await create('?g=3&row=-1', { ...rights, closingStock: all });
    expect(c.gselected()!.name).toBe('Closing Stock');
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    c.openRow();
    c.openRow(stock.assets.find(x => x.id === 25) as any);
    for (const call of nav.mock.calls) {
      expect(call[0]).toEqual(['/finance/inventory/closing-stock']);
      expect(call[1]!.queryParams!['on']).toBe('2026-12-31');
      expect(call[1]!.queryParams!['back']).toContain('row=-1');
    }
    expect(nav).toHaveBeenCalledTimes(2);
    c.openGroup(null); fixture.detectChanges();
    expect(text()).toContain('closing stock as entered by the user, 31-12-2026');
    fixture.destroy();
  });

  it('F7 makes a journal with the way back; without the rights nothing opens; without View nothing loads', async () => {
    const { router } = await create();
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    expect(key('F7').defaultPrevented).toBe(true);
    const [path, extras] = nav.mock.calls.find(x => String(x[0]?.[0]).startsWith('/finance/vouchers'))!;
    expect(path).toEqual(['/finance/vouchers/journal']);
    expect(String(extras!.queryParams!['back'])).toContain('/finance/reports/balance-sheet');
    nav.mockRestore();
    const a = await create('', { balanceSheet: { view: true } });
    const nav2 = vi.spyOn(a.router, 'navigate').mockResolvedValue(true);
    a.c.selKey.set('pl');
    key('Enter');
    a.c.selKey.set('G7');
    key('Enter');
    key('Enter');
    expect(nav2.mock.calls.some(x => x[0]?.[0] === '/finance/reports/profit-loss' || x[0]?.[0] === '/finance/reports/ledger')).toBe(false);
    const b = await create('', { balanceSheet: { view: false } });
    expect(b.text()).toContain('You do not have View on Finance › Balance Sheet');
    expect(api.balanceSheet.mock.calls.length).toBe(2);
  });
});

describe('FinanceProfitLossComponent opened from the Balance Sheet', () => {
  it('shows the back bar and Esc goes back to the Balance Sheet on its Profit & Loss A/c line', async () => {
    const PL = { from: '2026-04-01T00:00:00', to: '2027-03-31T00:00:00', booksStart: '2026-04-01T00:00:00', branchName: 'Koratty',
      tradingDr: [], tradingCr: [], plDr: [row('G', 8, null, 0, 'Indirect Expenses', 25000, 4)], plCr: [], stock: [], openingStock: 0, closingStock: 0,
      sales: 0, directCost: 0, grossProfit: 0, indirectExpenses: 25000, indirectIncomes: 0, nettProfit: -25000, tradingTotal: 0, plTotal: 25000, margin: null };
    const api = { me: () => of({ success: true, message: '', data: { userId: 1, isOwner: false, enabled: true, profitLoss: { view: true } } }), profitLoss: vi.fn(() => of({ success: true, message: '', data: PL })) };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [FinanceProfitLossComponent], providers: [provideRouter([{ path: '**', component: FinanceProfitLossComponent }]), { provide: FinanceService, useValue: api }] });
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/finance/reports/profit-loss?p=range&from=2026-04-01&to=2027-03-31&back=' + encodeURIComponent('/finance/reports/balance-sheet?d=1') + '&backName=' + encodeURIComponent('Balance Sheet: as at 31-03-2027'));
    const fixture = TestBed.createComponent(FinanceProfitLossComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise(res => setTimeout(res));
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.backbar')?.textContent).toContain('Balance Sheet: as at 31-03-2027');
    const nav = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true }));
    expect(String(nav.mock.calls[0][0])).toBe('/finance/reports/balance-sheet?d=1&at=pl');
  });
});
