import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { FinanceProfitLossComponent } from './finance-profit-loss-component';
import { PlLine, plAmount, plMatches, plSides, plTreeOf, plVertical } from './profit-loss-rules';

/** closing: debit balance positive, credit balance negative (as the Trial Balance rows). */
const row = (kind: 'G' | 'L', id: number, parentGroupId: number | null, level: number, name: string, closing: number, nature: number) =>
  ({ kind, id, parentGroupId, level, name, nature, isActive: true, opening: 0, debit: Math.max(closing, 0), credit: Math.max(-closing, 0), closing });

/** Koratty, FY 2026-27: stock 50,000 → 70,000; purchases 3,00,000; sales 6,00,000; rent and printing; a discount received. */
const PL = {
  from: '2026-04-01T00:00:00', to: '2027-03-31T00:00:00', booksStart: '2026-04-01T00:00:00', branchName: 'Koratty',
  tradingDr: [row('G', 20, null, 0, 'Purchase Accounts', 300000, 4), row('L', 60, 20, 1, 'Purchases', 300000, 4)],
  tradingCr: [row('G', 21, null, 0, 'Sales Accounts', -600000, 3), row('L', 61, 21, 1, 'Sales', -600000, 3)],
  plDr: [row('G', 8, null, 0, 'Indirect Expenses', 210000, 4), row('L', 37, 8, 1, 'Rent Koratty', 200000, 4),
         row('G', 9, 8, 1, 'Office Expenses', 10000, 4), row('L', 40, 9, 2, 'Printing and Stationery', 10000, 4)],
  plCr: [row('G', 12, null, 0, 'Indirect Incomes', -5000, 3), row('L', 50, 12, 1, 'Discount Received', -5000, 3)],
  stock: [{ ledgerId: 70, name: 'Stock of Spare Parts', opening: 50000, closing: 70000 }],
  openingStock: 50000, closingStock: 70000, sales: 600000, directCost: 300000, grossProfit: 320000,
  indirectExpenses: 210000, indirectIncomes: 5000, nettProfit: 115000, tradingTotal: 670000, plTotal: 325000, margin: 19.17,
};
/** Indirect only, a loss: no Trading part. */
const LOSS = {
  ...PL, tradingDr: [], tradingCr: [], stock: [], openingStock: 0, closingStock: 0, sales: 0, directCost: 0, grossProfit: 0,
  plCr: [], indirectIncomes: 0, nettProfit: -210000, tradingTotal: 0, plTotal: 210000, margin: null,
};
const names = (ls: PlLine[]) => ls.map(l => l.kind === 'gap' ? '-' : l.kind === 'sum' ? '=' : l.name);

describe('profit & loss rules', () => {
  it('horizontal: Trading on top with Gross Profit c/o and b/f, both sides level, the same totals', () => {
    const { left, right } = plSides(PL as any, false);
    expect(left.length).toBe(right.length);
    expect(names(left)).toEqual(['Opening Stock', 'Purchase Accounts', 'Gross Profit c/o', '=', 'Indirect Expenses', 'Nett Profit', 'Total']);
    expect(names(right)).toEqual(['Sales Accounts', 'Closing Stock', '-', '=', 'Gross Profit b/f', 'Indirect Incomes', 'Total']);
    expect(left.find(l => l.kind === 'sum')!.amount).toBe(670000);
    expect(left.at(-1)!.amount).toBe(325000);
    expect(right.find(l => l.kind === 'gp')!.amount).toBe(320000);
    expect(right[0].amount).toBe(600000);                                  // income shown positive on its own side
  });

  it('Detailed puts ledgers, sub-groups and stock ledgers in the inner column; a loss goes to the right', () => {
    const { left } = plSides(PL as any, true);
    const ie = left.findIndex(l => l.name === 'Indirect Expenses');
    expect(left.slice(ie, ie + 4).map(l => [l.name, l.inner])).toEqual([
      ['Indirect Expenses', false], ['Rent Koratty', true], ['Office Expenses', true], ['Printing and Stationery', true]]);
    expect(left.some(l => l.kind === 'S' && l.name === 'Stock of Spare Parts' && l.amount === 50000)).toBe(true);
    const loss = plSides(LOSS as any, false);
    expect(names(loss.left)).toEqual(['Indirect Expenses', 'Total']);
    expect(names(loss.right)).toEqual(['Nett Loss', 'Total']);
    expect(loss.right[0].loss).toBe(true);
  });

  it('vertical: incomes first, deductions in brackets, Gross and Nett Profit', () => {
    const v = plVertical(PL as any, false);
    expect(names(v)).toEqual(['Trading', 'Sales Accounts', 'Closing Stock', 'Less: Opening Stock', 'Less: Purchase Accounts', 'Gross Profit',
                              'Profit & Loss', 'Indirect Incomes', 'Less: Indirect Expenses', 'Nett Profit']);
    expect(plAmount(v.find(l => l.name === 'Less: Indirect Expenses')!)).toBe('(2,10,000.00)');
    expect(plAmount(v.find(l => l.name === 'Sales Accounts')!)).toBe('6,00,000.00');
    const lv = plVertical(LOSS as any, false);
    expect(lv.some(l => l.kind === 'sec' && l.name === 'Trading')).toBe(false);
    expect(plAmount(lv.at(-1)!)).toBe('(2,10,000.00)');
    expect(lv.at(-1)!.name).toBe('Nett Loss');
  });

  it('finds the tree of a group; the find matches names and amounts of lines that open', () => {
    expect(plTreeOf(PL as any, 9)?.income).toBe(false);
    expect(plTreeOf(PL as any, 12)?.income).toBe(true);
    expect(plTreeOf(PL as any, 99)).toBeNull();
    const v = plVertical(PL as any, true);
    expect(v.filter(l => plMatches(l, 'rent')).map(l => l.name)).toEqual(['Rent Koratty']);
    expect(v.filter(l => plMatches(l, '10,000')).map(l => l.name)).toEqual(['Office Expenses', 'Printing and Stationery']);
    expect(v.filter(l => plMatches(l, 'gross')).length).toBe(0);           // Gross Profit does not open
  });
});

describe('FinanceProfitLossComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  let api: any;
  const all = { view: true, create: true, edit: true, delete: true };

  const create = async (query = '', rights: any = { profitLoss: { view: true }, ledgerReport: { view: true }, receipt: all, payment: all, journal: all, contra: all }) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, ...rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceProfitLossComponent],
      providers: [provideRouter([{ path: '**', component: FinanceProfitLossComponent }]), { provide: FinanceService, useValue: api }],
    });
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/finance/reports/profit-loss' + query);
    const fixture = TestBed.createComponent(FinanceProfitLossComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise(r => setTimeout(r));
    fixture.detectChanges();
    return { fixture, router, c: fixture.componentInstance, text: () => (fixture.nativeElement as HTMLElement).textContent! };
  };
  const key = (k: string, extra: KeyboardEventInit = {}) => { const e = new KeyboardEvent('keydown', { key: k, cancelable: true, bubbles: true, ...extra }); document.dispatchEvent(e); return e; };

  beforeEach(() => { api = { profitLoss: vi.fn(() => ok(PL)) }; });

  it('opens This FY with the account, the figures and the first line selected', async () => {
    const { c, text } = await create();
    const q = api.profitLoss.mock.calls[0][0];
    expect(q.from).toMatch(/-04-01$/);
    expect(q.to).toMatch(/-03-31$/);
    const t = text();
    expect(t).toContain('Gross Profit c/o');
    expect(t).toContain('3,20,000.00');
    expect(t).toContain('1,15,000.00');
    expect(t).toContain('19.17');
    expect(c.selected()?.name).toBe('Opening Stock');
  });

  it('arrows move in a side and across; Alt+F5 Detailed and Ctrl+V vertical', async () => {
    const { c } = await create();
    key('ArrowDown');
    expect(c.selected()?.name).toBe('Purchase Accounts');
    key('ArrowDown');
    expect(c.selected()?.name).toBe('Indirect Expenses');
    key('ArrowRight');
    expect(c.selected()?.name).toBe('Indirect Incomes');
    key('ArrowUp');
    expect(c.selected()?.name).toBe('Closing Stock');
    key('ArrowUp');
    expect(c.selected()?.name).toBe('Sales Accounts');
    key('F5', { altKey: true });
    expect(c.detailed()).toBe(true);
    expect(c.sides().left.some(l => l.name === 'Rent Koratty')).toBe(true);
    key('v', { ctrlKey: true });
    expect(c.isVertical()).toBe(true);
    expect(c.selected()?.name).toBe('Sales Accounts');                     // the selection is kept
  });

  it('Enter opens the Group Summary, then a ledger with the way back; Esc goes up a level', async () => {
    const { c, router } = await create();
    c.selKey.set('G8');
    key('Enter');
    expect(c.group()).toBe(8);
    expect(c.grows().map(x => x.row.name)).toEqual(['Rent Koratty', 'Office Expenses', 'Printing and Stationery']);
    key('ArrowDown');
    key('Enter');
    expect(c.group()).toBe(9);                                             // a sub-group opens in place
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    key('Enter');
    const [path, extras] = nav.mock.calls.find(x => x[0]?.[0] === '/finance/reports/ledger')!;
    expect(path).toEqual(['/finance/reports/ledger']);
    expect(extras!.queryParams).toMatchObject({ ledger: 40, p: 'range' });
    expect(String(extras!.queryParams!['backName'])).toContain('Profit & Loss › Office Expenses');
    nav.mockRestore();
    key('Escape');
    expect(c.group()).toBe(8);
    expect(c.gselected()?.name).toBe('Office Expenses');
    key('Escape');
    expect(c.group()).toBeNull();
    expect(c.selected()?.name).toBe('Indirect Expenses');
  });

  it('back from a ledger selects it: in its Group Summary (g), or its top group when only groups are shown', async () => {
    const a = await create('?g=8&row=37');
    expect(a.c.gselected()?.name).toBe('Rent Koratty');
    const b = await create('?row=40');
    expect(b.c.selected()?.name).toBe('Indirect Expenses');
    const d = await create('?d=1&row=40');
    expect(d.c.selected()?.name).toBe('Printing and Stationery');
  });

  it('F7 makes a journal with the way back; F8 is not built; without the rights nothing opens', async () => {
    const { router } = await create();
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    expect(key('F7').defaultPrevented).toBe(true);
    const [path, extras] = nav.mock.calls.find(x => String(x[0]?.[0]).startsWith('/finance/vouchers'))!;
    expect(path).toEqual(['/finance/vouchers/journal']);
    expect(extras!.queryParams).toMatchObject({ open: 'new' });
    expect(String(extras!.queryParams!['back'])).toContain('/finance/reports/profit-loss');
    nav.mockClear();
    key('F8');
    expect(nav.mock.calls.some(x => String(x[0]?.[0]).startsWith('/finance/vouchers'))).toBe(false);
    nav.mockRestore();
    const a = await create('', { profitLoss: { view: true } });
    const nav2 = vi.spyOn(a.router, 'navigate').mockResolvedValue(true);
    a.c.selKey.set('G8');
    key('Enter');
    key('Enter');
    expect(nav2.mock.calls.some(x => x[0]?.[0] === '/finance/reports/ledger')).toBe(false);
    const b = await create('', { profitLoss: { view: false } });
    expect(b.text()).toContain('You do not have View on Finance › Profit Loss');
    expect(api.profitLoss.mock.calls.length).toBe(2);                      // not loaded without View
  });

  it('an entered closing stock: its date on the line, no stock ledgers, Enter opens the Closing Stock page and back selects the line', async () => {
    const entered = { ...PL, closingStock: 90000, closingStockOn: '2026-12-31T00:00:00', openingStockOn: null, closingStockMissing: false };
    api.profitLoss = vi.fn(() => ok(entered));
    const { c, router, text, fixture } = await create('?d=1&at=stock-closing', { profitLoss: { view: true }, closingStock: all });
    expect(c.selKey()).toBe('stock-closing');
    expect(c.selected()!.note).toBe('Entered as on 31-12-2026');
    expect(c.sides().right.some(l => l.kind === 'S')).toBe(false);
    expect(c.sides().left.some(l => l.kind === 'S')).toBe(true);               // the opening is still the ledgers'
    expect(c.sides().left[0].note).toBe('Stock openings, 01-04-2026');
    expect(text()).toContain('closing stock as entered by the user');
    expect(text()).not.toContain('is not entered for this period');
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    key('Enter');
    expect(nav.mock.calls[0][0]).toEqual(['/finance/inventory/closing-stock']);
    const q = nav.mock.calls[0][1]!.queryParams!;
    expect(q['on']).toBe('2026-12-31');
    expect(q['back']).toContain('at=stock-closing');
    fixture.destroy();
  });

  it('nothing entered in the period: says so and offers the entry; without the right the line does not open', async () => {
    api.profitLoss = vi.fn(() => ok({ ...PL, closingStockMissing: true }));
    const { fixture, router, text } = await create('', { profitLoss: { view: true }, closingStock: all });
    expect(text()).toContain('Closing stock is not entered for this period');
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    ((fixture.nativeElement as HTMLElement).querySelector('.csn .lnk') as HTMLButtonElement).click();
    expect(nav.mock.calls[0][1]!.queryParams!['new']).toBe(1);
    fixture.destroy();
    const no = await create('', { profitLoss: { view: true } });
    expect((no.fixture.nativeElement as HTMLElement).querySelector('.csn .lnk')).toBeNull();
    const nav2 = vi.spyOn(no.router, 'navigate').mockResolvedValue(true);
    no.c.openStock();
    expect(nav2).not.toHaveBeenCalled();
    no.fixture.destroy();
  });
});
