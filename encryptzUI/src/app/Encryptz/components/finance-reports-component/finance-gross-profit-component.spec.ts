import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { FinanceGrossProfitComponent } from './finance-gross-profit-component';
import { belowCost, invoiceRows, itemRows, leftOutText, marginText, sumMaterial, sumProfit } from './gross-profit-rules';

const fig = (sales: number, cost: number, noCost = false) => ({ sales, cost, profit: sales - cost, margin: sales > 0 ? Math.round((sales - cost) / sales * 1000) / 10 : null, noCost });
const inv = (voucherId: number, voucherNo: string, partyName: string, f: any, x: any = {}) => ({ voucherId, voucherNo, partyName, voucherTypeId: 1, kind: 1, voucherDate: '2026-12-15T00:00:00', partyLedgerId: 1, projectName: null, salesmanName: null, costUnknown: false, items: 'Compressor relay', ...f, ...x });
/** December 2026, as in the approved mock. */
const INVOICES = [
  inv(31, 'INV/0031', 'Mary Thomas Clinic', fig(84400, 69710), { salesmanName: 'Anil Kumar' }),
  inv(32, 'INV/0032', 'ABC Hospital', fig(126000, 98500), { projectName: 'ABC Hospital AMC' }),
  inv(33, 'INV/0033', 'Joseph Textiles', fig(36000, 37200)),
  inv(34, 'INV/0034', 'ABC Hospital', fig(12000, 0, true), { projectName: 'ABC Hospital AMC', items: 'AC service visit' }),
  inv(6, 'CN/0006', 'Mary Thomas Clinic', fig(-2400, -1500), { voucherTypeId: 7, kind: 2 }),
  inv(35, 'INV/0035', 'Vineeth Stores', fig(9600, 0), { costUnknown: true, items: 'Remote sensor' }),
];
const TOTALS = { ...fig(256000, 203910), margin: 20.3, vouchers: 5, belowCount: 1, belowLoss: 1200 };
const GROUPS = [{ itemGroupId: 4, parentId: null, name: 'Air Conditioners' }, { itemGroupId: 5, parentId: 4, name: 'Split units' }];
const ITEMS = [
  { itemId: 4, name: 'Split AC', code: 'SAC-15', itemGroupId: 5, unitSymbol: 'NOS', decimals: 0, qty: 5, ...fig(195000, 168400) },
  { itemId: 5, name: 'Compressor relay', code: 'CR-220', itemGroupId: null, unitSymbol: 'NOS', decimals: 0, qty: 60, ...fig(22000, 14110) },
  { itemId: null, name: null, code: null, itemGroupId: null, unitSymbol: null, decimals: null, qty: 0, ...fig(-500, 0, true) },
];
const PROJECTS = [{ finProjectId: 3, name: 'ABC Hospital AMC', costCentre: 'Service', vouchers: 2, ...fig(138000, 98500) }, { finProjectId: null, name: null, costCentre: null, vouchers: 3, ...fig(118000, 105410) }];
const LEFT = [{ voucherNo: 'INV/0035', sales: 9600, items: 'Remote sensor', vouchers: 1 }];

describe('Gross Profit rules', () => {
  it('the sum leaves out what has no cost yet; the margin is of the sales', () => {
    expect(sumProfit(INVOICES)).toEqual({ count: 5, sales: 256000, cost: 203910, profit: 52090, margin: 20.3 });
    expect(sumProfit([])).toEqual({ count: 0, sales: 0, cost: 0, profit: 0, margin: null });
    expect([marginText(20.3), marginText(-3.3), marginText(null)]).toEqual(['20.3%', '−3.3%', '—']);
  });
  it('below cost is a sale only, not a return, not one without a cost', () => {
    expect(INVOICES.filter(belowCost).map(r => r.voucherId)).toEqual([33]);
    expect(belowCost({ ...fig(100, 200), kind: 2 })).toBe(false);
  });
  it('filters: below, not known, find in number, customer, project, salesman and items; groups with sub-groups', () => {
    const n = (s: any, f = '') => invoiceRows(INVOICES, s, f).length;
    expect([n('all'), n('below'), n('unknown'), n('all', 'cn/'), n('all', 'hospital'), n('all', 'anil'), n('all', 'remote')]).toEqual([6, 1, 1, 1, 2, 1, 1]);
    const i = (g: number | null, f = '') => itemRows(ITEMS, GROUPS, g, f).length;
    expect([i(null), i(4), i(0), i(null, 'split'), i(null, 'without goods')]).toEqual([3, 1, 2, 1, 1]);
  });
  it('tells which vouchers are not in the totals', () => {
    expect(leftOutText([])).toBe('');
    expect(leftOutText(LEFT)).toBe('INV/0035 (9,600.00) is not in the totals: the cost of Remote sensor is not known yet. It comes in when the purchase is entered.');
    expect(leftOutText([{ ...LEFT[0], vouchers: 9 }, { ...LEFT[0], voucherNo: 'INV/0036', vouchers: 9 }])).toContain('9 vouchers are not in the totals, the cost of their goods is not known yet: INV/0035, INV/0036 …');
  });
});

describe('FinanceGrossProfitComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  const RIGHTS = { grossProfit: { view: true }, salesInvoice: { view: true } };
  let api: any;
  const create = async (query = '', rights: any = RIGHTS) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, ...rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [FinanceGrossProfitComponent], providers: [provideRouter([{ path: '**', component: FinanceGrossProfitComponent }]), { provide: FinanceService, useValue: api }] });
    const router = TestBed.inject(Router);
    await router.navigateByUrl(`/finance/reports/gross-profit${query}`);
    const fixture = TestBed.createComponent(FinanceGrossProfitComponent);
    fixture.detectChanges();
    await settle(fixture);
    return { fixture, c: fixture.componentInstance, router };
  };
  const settle = async (f: any) => { await new Promise(r => setTimeout(r, 10)); f.detectChanges(); };
  const text = (f: any, sel: string) => (f.nativeElement.querySelector(sel) as HTMLElement | null)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const key = (k: string, x: any = {}) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...x }));

  beforeEach(() => {
    api = {
      grossProfit: vi.fn((q: any) => ok({ from: q.from, to: q.to, totals: TOTALS, invoices: q.view === 'invoice' ? INVOICES : null, items: q.view === 'item' ? ITEMS : null, projects: q.view === 'project' ? PROJECTS : null, leftOut: LEFT, groups: GROUPS, updating: [] })),
      grossProfitLines: vi.fn(() => ok([{ lineNum: 1, itemId: 4, name: 'Split AC', unitSymbol: 'NOS', qty: 1, costUnknown: false, ...fig(34000, 35860) }, { lineNum: 2, itemId: 5, name: 'Compressor relay', unitSymbol: 'NOS', qty: 5, costUnknown: false, ...fig(2000, 1340) }])),
    };
  });

  it('by invoice: the cards, the rows, red only below cost, the total and what is left out', async () => {
    const { fixture } = await create();
    expect(text(fixture, '.gpk')).toContain('Gross profit52,090.0020.3% of sales');
    expect(text(fixture, '.gpk')).toContain('1 invoiceloss 1,200.00');
    const rows = [...fixture.nativeElement.querySelectorAll('table.st tbody tr.mo')] as HTMLElement[];
    expect(rows).toHaveLength(6);
    expect(rows.map(r => !!r.querySelector('td.loss'))).toEqual([false, false, true, false, false, false]);
    expect(rows[4].textContent).toContain('Return');
    expect(rows[5].textContent).toContain('not known');
    expect(text(fixture, 'tr.tot')).toBe('Total of 5 vouchers2,56,000.002,03,910.0052,090.0020.3%');
    expect(text(fixture, '.upd')).toContain('INV/0035 (9,600.00) is not in the totals');
    expect(text(fixture, 'thead')).toContain('Project');
  });

  it('Space opens and closes the lines, each with its profit', async () => {
    const { fixture, c } = await create();
    c.pick(2);
    key(' ');
    await settle(fixture);
    expect(api.grossProfitLines).toHaveBeenCalledWith(33);
    const lines = [...fixture.nativeElement.querySelectorAll('tr.inl')] as HTMLElement[];
    expect(lines.map(l => l.textContent?.includes('−1,860.00') || l.textContent?.includes('-1,860.00'))).toEqual([true, false]);
    key(' ');
    await settle(fixture);
    expect(fixture.nativeElement.querySelectorAll('tr.inl')).toHaveLength(0);
  });

  it('Enter opens the invoice with a way back to the row; without its right it says so', async () => {
    const { c, router } = await create();
    const go = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    key('Enter');
    expect(go.mock.calls[0][0]).toEqual(['/finance/vouchers/sales-invoice']);
    const q = go.mock.calls[0][1]!.queryParams!;
    expect(q['open']).toBe(31);
    expect(q['back']).toContain('row=31');
    go.mockClear();
    c.openVoucher(INVOICES[4]);      // a return, no right to Sales Return
    expect(go).not.toHaveBeenCalled();
  });

  it('by item: Enter lists the invoices of the item, Esc comes back to its row', async () => {
    const { fixture, c } = await create('?v=item');
    expect(text(fixture, 'tr.tot')).toContain('Total of 3 items');
    expect(text(fixture, 'table.st')).toContain('Credit and debit notes without goods');
    c.pick(1);
    key('Enter');
    await settle(fixture);
    expect(api.grossProfit.mock.lastCall[0]).toEqual(expect.objectContaining({ view: 'invoice', itemId: 5 }));
    expect(text(fixture, '.only')).toContain('Compressor relay');
    key('Escape');
    await settle(fixture);
    expect(api.grossProfit.mock.lastCall[0]).toEqual(expect.objectContaining({ view: 'item', itemId: null }));
    expect(c.cursor()).toBe(1);
  });

  it('by project: the material stands beside the profit, in the table, the total and the print; without material no column', async () => {
    const rows = [{ ...fig(1000, 400), finProjectId: 3, name: 'ABC Hospital AMC', costCentre: 'Service', vouchers: 2, material: 150, afterMaterial: 450, afterMargin: 45 }, { ...fig(0, 0, true), finProjectId: 4, name: 'New job', costCentre: 'Service', vouchers: 0, material: 80, afterMaterial: -80, afterMargin: null }];
    expect(sumMaterial(rows as any)).toEqual({ material: 230, after: 370, margin: 37 });
    expect(text((await create('?v=project')).fixture, 'table.st')).not.toContain('Material');
    api.grossProfit = vi.fn((q: any) => ok({ from: q.from, to: q.to, totals: TOTALS, invoices: null, items: null, projects: rows, leftOut: [], groups: [], updating: [] }));
    const { fixture, c } = await create('?v=project');
    expect(text(fixture, 'table.st')).toContain('After material');
    expect(text(fixture, 'table.st')).toContain('450.00');
    const table = c.printDoc().blocks[1] as any;
    expect(table.columns.length).toBe(9);
    expect(table.rows.at(-1).cells.slice(-3)).toEqual(['230.00', '370.00', '37.0%']);
  });

  it('by project: no project is a line too, and opens with 0', async () => {
    const { fixture, c } = await create('?v=project');
    expect(text(fixture, 'table.st')).toContain('No project');
    c.enter(1);
    await settle(fixture);
    expect(api.grossProfit.mock.lastCall[0]).toEqual(expect.objectContaining({ view: 'invoice', projectId: 0 }));
  });

  it('the period: this month at first, Alt+F2 for two dates', async () => {
    const { fixture, c } = await create();
    const first = api.grossProfit.mock.calls[0][0];
    expect(first.from.slice(8)).toBe('01');
    expect(first.from.slice(0, 7)).toBe(first.to.slice(0, 7));
    key('F2', { altKey: true });
    c.setRange('from', '2026-10-01');
    await settle(fixture);
    expect(api.grossProfit.mock.lastCall[0].from).toBe('2026-10-01');
    expect(fixture.nativeElement.querySelectorAll('.dates input')).toHaveLength(2);
  });

  it('the print has the rows and total of the tab and names what is left out', async () => {
    const { c } = await create();
    const d = c.printDoc(), table = d.blocks[1] as any;
    expect(d.title).toBe('Gross Profit by invoice');
    expect(table.rows.at(-1).cells).toEqual(['Total of 5 vouchers', '', '', '', '', '2,56,000.00', '2,03,910.00', '52,090.00', '20.3%']);
    expect(JSON.stringify(d.blocks[0])).toContain('INV/0035');
    expect(table.rows.every((r: any) => r.cells.length === table.columns.length)).toBe(true);
  });

  it('without the right nothing is asked for', async () => {
    const { fixture } = await create('', { salesInvoice: { view: true } });
    expect(text(fixture, '.denied')).toContain('You do not have View on Finance › Gross Profit');
    expect(api.grossProfit).not.toHaveBeenCalled();
  });
});
