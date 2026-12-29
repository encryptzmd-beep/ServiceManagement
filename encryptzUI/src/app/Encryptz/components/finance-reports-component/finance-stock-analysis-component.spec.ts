import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { inUnit, wantedLines } from '../finance-orders-component/order-rules';
import { FinanceStockAnalysisComponent } from './finance-stock-analysis-component';
import { ageSums, filterAnalysis, lastText, levelOf, movementOrder, orderLinesParam, ordersOf, reorderRows, suppliersOf } from './stock-analysis-rules';

const it0 = (itemId: number, name: string, code: string | null, itemGroupId: number | null, qty: number) => ({ itemId, name, code, itemGroupId, unitSymbol: 'NOS', decimals: 0, qty });
const GROUPS = [{ itemGroupId: 4, parentId: null, name: 'Gas' }, { itemGroupId: 5, parentId: 4, name: 'R32' }];
const mv = (i: any, moves: number, wentOut: number, inMonth: number, lasts: number | null, lastOut: string | null, value: number | null, firstIn: string | null = null) => ({ ...i, moves, wentOut, inMonth, lasts, lastOut, firstIn, value });
/** 29-12-2026, as in the approved mock. */
const MOVEMENT = {
  from: '2026-10-01T00:00:00', on: '2026-12-29T00:00:00', days: 90, asked: 90, showValue: true, updating: [] as string[], groups: GROUPS,
  rows: [mv(it0(4, 'Cassette AC 2 ton', 'CAS-2', null, 6), 3, 2, 0.67, 270, '2026-11-05T00:00:00', 312000), mv(it0(5, 'Coil cleaner', 'CLN-500', null, 24), 4, 0, 0, null, '2026-06-14T00:00:00', 4320), mv(it0(3, 'Compressor relay', 'CR-220', null, 46), 2, 120, 40, 34, '2026-12-27T00:00:00', 11040),
    mv(it0(1, 'Copper pipe', 'CU-14', null, 0), 5, 60, 20, null, '2026-12-18T00:00:00', 0), mv(it0(2, 'R32 gas 10 kg', 'R32-10', 5, 12), 1, 45, 15, 24, '2026-12-28T00:00:00', 34200), mv(it0(6, 'Welding rod', null, null, 5), 4, 0, 0, null, null, 2100, '2026-12-24T00:00:00')],
};
const ro = (i: any, x: any) => ({ ...i, onOrder: 0, onTheWay: 0, wentOut: 0, inMonth: 0, itemLevel: null, branchLevel: null, minOrderQty: null, toOrder: 0, supplierId: null, supplierName: null, lastDate: null, lastRate: null, amount: null, ...x });
const REORDER = {
  on: '2026-12-29T00:00:00', showRate: true, groups: GROUPS,
  rows: [ro(it0(3, 'Compressor relay', 'CR-220', null, 46), { itemLevel: 50, minOrderQty: 25, toOrder: 25, supplierId: 41, supplierName: 'Joseph Engineering Works', lastRate: 240, amount: 6000 }),
    ro(it0(1, 'Copper pipe', 'CU-14', null, 0), { itemLevel: 20, toOrder: 20, supplierId: 40, supplierName: 'Kerala Electricals Supply', lastDate: '2026-11-20T00:00:00', lastRate: 640, amount: 12800 }),
    ro(it0(2, 'R32 gas 10 kg', 'R32-10', 5, 12), { itemLevel: 10, branchLevel: 25, onOrder: 5, toOrder: 8, supplierId: 40, supplierName: 'Kerala Electricals Supply', lastRate: 2850, amount: 22800 }),
    ro(it0(7, 'Outdoor stand', null, null, 90), { itemLevel: 10 }), ro(it0(6, 'Welding rod', null, null, 5), {}), ro(it0(8, 'New filter', null, null, 0), { itemLevel: 4, toOrder: 4 })],
};
const AGEING = {
  on: '2026-12-29T00:00:00', showValue: true, updating: [] as string[], groups: GROUPS, belowZero: 1, belowZeroValue: -300,
  rows: [{ ...it0(5, 'Coil cleaner', 'CLN-500', null, 24), value: 4320, ages: [0, 0, 0, 0, 24], ageValues: [0, 0, 0, 0, 4320], oldest: '2026-04-01T00:00:00', opening: true },
    { ...it0(3, 'Compressor relay', 'CR-220', null, 46), value: 11040, ages: [20, 26, 0, 0, 0], ageValues: [4800, 6240, 0, 0, 0], oldest: '2026-11-20T00:00:00', opening: false }],
};
const d = (s: string) => s.slice(0, 10);

describe('Stock Analysis rules', () => {
  it('movement: wanted and none left first, then the first to run out, then what lies the longest', () => {
    expect(movementOrder(MOVEMENT.rows).map(r => r.name)).toEqual(['Copper pipe', 'R32 gas 10 kg', 'Compressor relay', 'Cassette AC 2 ton', 'Welding rod', 'Coil cleaner']);
    expect([MOVEMENT.rows[1], MOVEMENT.rows[5]].map(r => lastText(r, d))).toEqual(['2026-06-14', 'never · here since 2026-12-24']);
  });
  it('filters: a group with its sub-groups, no group, name, code, group name, supplier', () => {
    const n = (g: number | null, f = '') => filterAnalysis(REORDER.rows, GROUPS, g, f).length;
    expect([n(null), n(4), n(0), n(null, 'cr-2'), n(null, 'r32'), n(null, 'kerala'), n(null, 'zz')]).toEqual([6, 1, 5, 1, 1, 2, 0]);
  });
  it('reorder: what to order, all with a level, no level; the level of the branch counts first', () => {
    expect(reorderRows(REORDER.rows, 'order', null).map(r => r.itemId)).toEqual([3, 1, 2, 8]);
    expect(reorderRows(REORDER.rows, 'order', 0).map(r => r.itemId)).toEqual([8]);
    expect(reorderRows(REORDER.rows, 'level', null)).toHaveLength(5);
    expect(reorderRows(REORDER.rows, 'none', null).map(r => r.itemId)).toEqual([6]);
    expect(levelOf(REORDER.rows[2])).toBe(25);
    expect(levelOf({ ...REORDER.rows[2], branchLevel: 0 })).toBe(0);
    expect(suppliersOf(reorderRows(REORDER.rows, 'order', null)).map(s => s.name)).toEqual(['Joseph Engineering Works', 'Kerala Electricals Supply', 'No supplier yet']);
  });
  it('one order for each supplier, and the Purchase Order reads its lines back', () => {
    const o = ordersOf(reorderRows(REORDER.rows, 'order', null));
    expect(o.map(x => [x.supplierId, x.lines.length, x.amount])).toEqual([[41, 1, 6000], [40, 2, 35600], [0, 1, null]]);
    expect(orderLinesParam(o[1].lines)).toBe('1:20:640,2:8:2850');
    expect(wantedLines('1:20:640,2:8:2850,2:9:1,x:1:1,3:-1:2,4:2.5')).toEqual([{ itemId: 1, qty: 20, rate: 640 }, { itemId: 2, qty: 8, rate: 2850 }, { itemId: 4, qty: 2.5, rate: 0 }]);
    expect([inUnit(25, 10), inUnit(20, 10), inUnit(2.5, 1), inUnit(0.3, 0.1)]).toEqual([3, 2, 2.5, 3]);
  });
  it('ages: value and share, or only the items without the value right', () => {
    expect(ageSums(AGEING.rows).map(s => [s.value, s.items, s.share])).toEqual([[4800, 1, 31], [6240, 1, 41], [0, 0, 0], [0, 0, 0], [4320, 1, 28]]);
    expect(ageSums(AGEING.rows.map(r => ({ ...r, ageValues: null })))[4]).toEqual({ value: null, items: 1, share: 0 });
  });
});

describe('FinanceStockAnalysisComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  const RIGHTS = { stockAnalysis: { view: true, edit: true }, stockSummary: { view: true }, purchaseOrder: { view: true, create: true } };
  let api: any;
  const create = async (query = '', rights: any = RIGHTS) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, ...rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [FinanceStockAnalysisComponent], providers: [provideRouter([{ path: '**', component: FinanceStockAnalysisComponent }]), { provide: FinanceService, useValue: api }] });
    const router = TestBed.inject(Router);
    await router.navigateByUrl(`/finance/reports/stock-analysis${query}`);
    const fixture = TestBed.createComponent(FinanceStockAnalysisComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise(r => setTimeout(r));
    fixture.detectChanges();
    return { fixture, router, c: fixture.componentInstance, el: fixture.nativeElement as HTMLElement, text: () => (fixture.nativeElement as HTMLElement).textContent! };
  };
  const key = (k: string, x: KeyboardEventInit = {}) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, cancelable: true, bubbles: true, ...x }));
  beforeEach(() => { api = { stockMovement: vi.fn(() => ok(MOVEMENT)), stockReorder: vi.fn(() => ok(REORDER)), stockAgeing: vi.fn(() => ok(AGEING)), setReorderLevel: vi.fn(() => ok(true)) }; });

  it('opens on Movement with the cards and the number to order on the Reorder tab; a card shows its items', async () => {
    const { c, el, fixture, text } = await create('?on=2026-12-29');
    expect(api.stockMovement).toHaveBeenCalledWith('2026-12-29', 90);
    expect(el.querySelector('.antabs .cnt')!.textContent).toBe('4');
    expect(text()).toContain('3,63,660.00');
    el.querySelectorAll<HTMLButtonElement>('.bc')[3].click();
    fixture.detectChanges();
    expect(c.moved().map(r => r.name)).toEqual(['Welding rod', 'Coil cleaner']);
    expect(c.moveCards()[0].items).toBe(1);        // the cards keep their figures
    expect(api.stockAgeing).not.toHaveBeenCalled();
  });

  it('tells when the books are younger than the period', async () => {
    api.stockMovement = vi.fn(() => ok({ ...MOVEMENT, from: '2026-12-10T00:00:00', days: 20 }));
    expect((await create()).text()).toContain('starts on 10-12-2026: the pace is of 20 days');
  });

  it('reorder: Space ticks, a button for each supplier opens its Purchase Order with the lines and a way back', async () => {
    const { c, router, fixture, text } = await create('?v=reorder');
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    key('o', { altKey: true });
    expect(nav).not.toHaveBeenCalled();            // nothing ticked
    key(' ');
    expect([...c.ticked()]).toEqual([3]);
    key(' ');
    c.tickAll(true);
    fixture.detectChanges();
    expect(c.orders()).toHaveLength(3);
    expect(text()).toContain('4 ticked');
    expect(text()).toContain('Kerala Electricals Supply (2)');
    c.order(c.orders()[1]);
    const [to, x] = nav.mock.calls[0] as any;
    expect(to).toEqual(['/finance/vouchers/purchase-order']);
    expect(x.queryParams).toMatchObject({ open: 'new', supplier: 40, lines: '1:20:640,2:8:2850', backName: 'Reorder' });
    expect(x.queryParams.back).toContain('v=reorder');
  });

  it('the level of the branch: typed, emptied, refused; without Edit it is only shown', async () => {
    const { c, el } = await create('?v=reorder');
    const box = el.querySelector<HTMLInputElement>('table .lvl')!;
    expect([box.value, box.placeholder]).toEqual(['', '50']);
    box.value = '60';
    box.dispatchEvent(new Event('change'));
    expect(api.setReorderLevel).toHaveBeenCalledWith(3, 60);
    expect(api.stockReorder).toHaveBeenCalledTimes(2);
    const gas = REORDER.rows[2], b = document.createElement('input');
    c.setLevel(gas, b);
    expect(api.setReorderLevel).toHaveBeenLastCalledWith(2, null);
    b.value = '-3';
    c.setLevel(gas, b);
    expect(api.setReorderLevel).toHaveBeenCalledTimes(2);
    expect(b.value).toBe('25');
    expect((await create('?v=reorder', { ...RIGHTS, stockAnalysis: { view: true } })).el.querySelector('.lvl')).toBeNull();
  });

  it('without Create on Purchase Order there is no order; without the rate right no rate', async () => {
    api.stockReorder = vi.fn(() => ok({ ...REORDER, showRate: false, rows: REORDER.rows.map(r => ({ ...r, lastRate: null, amount: null })) }));
    const { c, el, text } = await create('?v=reorder', { stockAnalysis: { view: true } });
    c.tickAll(true);
    expect(el.querySelector('.mk')).toBeNull();
    expect(text()).not.toContain('Last rate');
    expect(JSON.stringify(c.printDoc())).not.toMatch(/Amount|\.\d\d"/);
  });

  it('Enter opens the Stock Item Ledger with a way back to the row, and the cursor is there again', async () => {
    const { c, router } = await create('?v=ageing&row=3');
    expect(c.cursor()).toBe(1);
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    key('Enter');
    const [to, x] = nav.mock.calls[0] as any;
    expect(to).toEqual(['/finance/reports/stock-summary']);
    expect(x.queryParams).toMatchObject({ item: 3, backName: 'Stock Analysis' });
    expect(x.queryParams.back).toContain('row=3');
  });

  it('ageing: quantity or value, and what is below zero is told', async () => {
    const { c, fixture, text } = await create('?v=ageing');
    expect(c.agesOf(AGEING.rows[1])).toEqual(['20', '26', '', '', '']);
    c.setInValue(true);
    fixture.detectChanges();
    expect(c.agesOf(AGEING.rows[1])[1]).toBe('6,240.00');
    for (const t of ['1 item below zero is not here', '01-04-2026 · opening', '15,360.00']) expect(text()).toContain(t);
  });

  it('every print has a cell for each column and ends with the total', async () => {
    for (const [v, total] of [['movement', '3,63,660.00'], ['reorder', '41,600.00'], ['ageing', '15,360.00']]) {
      const t = (await create(`?v=${v}`)).c.printDoc().blocks[1] as any;
      expect(t.rows.every((r: any) => r.cells.length === t.columns.length)).toBe(true);
      expect(t.rows.at(-1).cells.at(-1)).toBe(total);
    }
  });

  it('asks for the right', async () => {
    const { text } = await create('', {});
    expect(text()).toContain('You do not have View on Finance › Stock Analysis');
    expect(api.stockMovement).not.toHaveBeenCalled();
  });
});
