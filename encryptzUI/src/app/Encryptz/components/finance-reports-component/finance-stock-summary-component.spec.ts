import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { FinanceStockSummaryComponent } from './finance-stock-summary-component';
import { batchLines, belowZero, filterItems, godownLines, groupLines, goodsPage, movePage, moveMatches, moveRate, qty, sumStock } from './stock-summary-rules';

const item = (itemId: number, name: string, itemGroupId: number | null, x: any = {}) => ({
  itemId, name, code: null, itemGroupId, unitSymbol: 'NOS', decimals: 0, trackBatch: false, trackSerial: false, rate: null,
  openQty: 0, openValue: 0, inQty: 0, inValue: 0, outQty: 0, outValue: 0, closeQty: 0, closeValue: 0, ...x,
});
/** Koratty: the figures of the approved mock. */
const AC = item(4, 'Split AC 1.5 ton', 5, { code: 'SAC-15', openQty: 3, openValue: 110700, inQty: 13, inValue: 428179.32, outQty: 4, outValue: 134719.83, closeQty: 12, closeValue: 404159.49, rate: 33679.96 });
const CAS = item(7, 'Cassette AC 2 ton', 7, { openQty: 2, openValue: 91000, inQty: 4, inValue: 208000, closeQty: 6, closeValue: 299000, rate: 49833.33 });
const REL = item(5, 'Compressor relay', 6, { code: 'CR-220', openQty: 5, openValue: 900, inQty: 161, inValue: 38120.81, outQty: 25, outValue: 5876.63, closeQty: 141, closeValue: 33144.18, rate: 235.07 });
const S26 = item(9, 'Samsung S26', null, { trackBatch: true, inQty: 5, inValue: 291150, closeQty: 5, closeValue: 291150, rate: 58230 });
const GROUPS = [{ itemGroupId: 4, parentId: null, name: 'Air Conditioners' }, { itemGroupId: 7, parentId: 4, name: 'Cassette' }, { itemGroupId: 6, parentId: null, name: 'Spare parts' },
  { itemGroupId: 5, parentId: 4, name: 'Split units' }, { itemGroupId: 8, parentId: null, name: 'Consumables' }];
const DATA = {
  from: '2026-04-01T00:00:00', to: '2027-03-31T00:00:00', godownId: null, showValue: true, items: [CAS, REL, S26, AC], groups: GROUPS,
  godowns: [{ godownId: 3, name: 'Back store' }, { godownId: 1, name: 'Main godown' }, { godownId: 4, name: 'Empty' }],
  byGodown: [{ godownId: 3, itemId: 7, qty: 4, value: 199333.33 }, { godownId: 1, itemId: 7, qty: 2, value: 99666.67 }, { godownId: 3, itemId: 5, qty: 141, value: 33144.18 }],
  batches: [{ itemId: 9, batchNo: 'S26-B1', expiryDate: '2027-12-31', qty: 3, value: 174690 }, { itemId: 9, batchNo: 'S26-DEC26', expiryDate: null, qty: 2, value: 116460 }], updating: [] as string[],
};
const move = (stockMoveId: number, voucherId: number, voucherTypeId: number, voucherNo: string, x: any) => ({ stockMoveId, moveDate: '2026-12-24T00:00:00', voucherId, voucherTypeId, voucherNo, partyName: 'Joseph Engineering Works',
  godownName: 'Back store', batchNo: null, expiryDate: null, serials: null, qtyIn: 0, qtyOut: 0, value: null, balQty: 0, balValue: null, ...x });
const LEDGER = {
  from: DATA.from, to: DATA.to, godownId: null, showValue: true, hasMore: false,
  item: { ...REL, groupName: 'Spare parts', costing: 1, allCount: 2, updating: false },
  rows: [move(59, 58, 1, 'INV/26-27/0003', { qtyOut: 4, value: 940.26, balQty: 150, balValue: 35259.77 }), move(60, 59, 11, 'DC/0002', { qtyOut: 5, value: 1175.33, balQty: 145, balValue: 34084.44, serials: 'LG1, LG2' })],
};

describe('Stock Summary rules', () => {
  it('groups hold their sub-groups and items, with their totals; empty groups are left out, items without a group come last', () => {
    const l = groupLines(DATA.items as any, GROUPS, new Set());
    expect(l.map(x => [x.depth, x.name])).toEqual([[0, 'Air Conditioners'], [1, 'Cassette'], [2, 'Cassette AC 2 ton'], [1, 'Split units'], [2, 'Split AC 1.5 ton'],
      [0, 'Spare parts'], [1, 'Compressor relay'], [0, 'No group'], [1, 'Samsung S26']]);
    expect(l[0].figures.closeValue).toBe(703159.49);
    expect(l[0].figures.closeQty).toBe(18);
    expect(groupLines(DATA.items as any, GROUPS, new Set(['g4'])).map(x => x.name)).toEqual(['Air Conditioners', 'Spare parts', 'Compressor relay', 'No group', 'Samsung S26']);
  });

  it('quantities of different units are not added; no value stays no value', () => {
    expect(sumStock([AC, CAS] as any).unit).toBe('NOS');
    expect(sumStock([AC, { ...CAS, unitSymbol: 'KGS' }] as any).unit).toBe('');
    expect(sumStock([{ ...AC, closeValue: null }] as any).closeValue).toBeNull();
  });

  it('the chips, the group with its sub-groups and the find box', () => {
    const minus = item(20, 'Copper pipe', 8, { closeQty: -2 }), zero = item(21, 'Tape', 8);
    const all = [...DATA.items, minus, zero] as any;
    expect(filterItems(all, 'stock', '', null, GROUPS)).toHaveLength(4);
    expect(filterItems(all, 'negative', '', null, GROUPS).map(i => i.name)).toEqual(['Copper pipe']);
    // a batch or a godown below zero counts, though the item as a whole is above (issue 19)
    const below = belowZero({ batches: [{ itemId: 5, batchNo: 'B2-06', expiryDate: null, qty: -0.75, value: null }], byGodown: [{ godownId: 2, itemId: 5, qty: -1, value: null }], godowns: [{ godownId: 2, name: 'Shop' }] });
    expect(below.get(5)).toBe('batch B2-06: −0.75, Shop: −1');
    expect(filterItems(all, 'negative', '', null, GROUPS, below).map(i => i.itemId)).toContain(5);
    expect(filterItems(all, 'moved', '', 4, GROUPS).map(i => i.itemId)).toEqual([7, 4]);
    expect(filterItems(all, 'moved', '', 0, GROUPS).map(i => i.itemId)).toEqual([9]);
    expect(filterItems(all, 'moved', 'cr-2', null, GROUPS).map(i => i.itemId)).toEqual([5]);
  });

  it('godowns and batches show the closing stock', () => {
    const g = godownLines(DATA.items as any, DATA, new Set());
    expect(g.map(x => x.name)).toEqual(['Back store', 'Cassette AC 2 ton', 'Compressor relay', 'Main godown', 'Cassette AC 2 ton']);
    expect(g[0].figures.closeValue).toBe(232477.51);
    const b = batchLines(DATA.items as any, DATA.batches, new Set());
    expect(b.map(x => [x.name, x.figures.closeQty])).toEqual([['Samsung S26', 5], ['S26-B1', 3], ['S26-DEC26', 2]]);
  });

  it('a movement: its page, its rate, and what the find box looks in', () => {
    expect(movePage(12)!.path).toBe('/finance/vouchers/goods-received');
    expect(movePage(14)).toEqual(expect.objectContaining({ path: '/finance/inventory/physical-stock', param: 'voucher' }));
    expect([movePage(15)!.path, movePage(16)!.path]).toEqual(['/finance/inventory/branch-transfer', '/finance/inventory/branch-transfer']);
    expect(movePage(20)!.path).toBe('/finance/inventory/godown-transfer');
    expect(movePage(5)).toBeNull();
    // a note without goods opens on the Credit / Debit Note page
    expect(goodsPage({ voucherTypeId: 7 })).toBeNull();
    expect(goodsPage({ voucherTypeId: 8, withItems: true })!.path).toBe('/finance/vouchers/purchase-return');
    expect(goodsPage({ voucherTypeId: 1 })!.path).toBe('/finance/vouchers/sales-invoice');
    expect(moveRate(LEDGER.rows[1] as any)).toBeCloseTo(235.066);
    expect(moveMatches(LEDGER.rows[1] as any, 'lg2')).toBe(true);
    expect(moveMatches(LEDGER.rows[1] as any, 'delivery')).toBe(true);
    expect(moveMatches(LEDGER.rows[0] as any, 'lg2')).toBe(false);
    expect(qty(-1200.5)).toBe('−1,200.5');
  });
});

describe('FinanceStockSummaryComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  let api: any;

  const create = async (query = '', rights: any = { stockSummary: { view: true }, stockValue: { view: true }, salesInvoice: { view: true } }) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, ...rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [FinanceStockSummaryComponent], providers: [provideRouter([{ path: '**', component: FinanceStockSummaryComponent }]), { provide: FinanceService, useValue: api }] });
    const router = TestBed.inject(Router);
    await router.navigateByUrl(`/finance/reports/stock-summary${query}`);
    const fixture = TestBed.createComponent(FinanceStockSummaryComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise(r => setTimeout(r));
    fixture.detectChanges();
    return { fixture, router, c: fixture.componentInstance, text: () => (fixture.nativeElement as HTMLElement).textContent! };
  };
  const key = (k: string) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, cancelable: true, bubbles: true }));

  beforeEach(() => { api = { stockSummary: vi.fn(() => ok(DATA)), stockLedger: vi.fn(() => ok(LEDGER)) }; });

  it('opens on the groups of this FY with the closing value of the branch', async () => {
    const { c, text } = await create();
    expect(api.stockSummary.mock.calls[0][0]).toMatchObject({ godownId: null, all: false });
    expect(c.viewTotals()).toBe(1027453.67);
    expect(text()).toContain('10,27,453.67');
    expect(text()).toContain('Air Conditioners');
  });

  it('the arrows close and open a group; Enter on an item opens its ledger, Esc comes back to it', async () => {
    const { c, fixture, text } = await create();
    key('ArrowLeft');
    expect(c.lines()).toHaveLength(5);
    key('ArrowRight');
    expect(c.lines()).toHaveLength(9);
    c.cursor.set(6);
    key('Enter');
    fixture.detectChanges();
    expect(api.stockLedger.mock.calls[0][0]).toBe(5);
    expect(text()).toContain('INV/26-27/0003');
    expect(text()).toContain('35,259.77');
    key('Escape');
    expect(c.itemId()).toBeNull();
    expect(c.shown()[c.cursor()].name).toBe('Compressor relay');
  });

  it('Enter on a movement opens its voucher with a way back; without its View right it is refused', async () => {
    const { c, router } = await create('?item=5&row=59');
    expect(c.rows()[c.cursor()].voucherNo).toBe('DC/0002');         // the row it came back to
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    c.openDoc(c.rows()[1]);                                          // no Delivery Note right
    expect(nav).not.toHaveBeenCalled();
    c.openDoc(c.rows()[0]);
    const [path, extras] = nav.mock.calls.at(-1) as any[];
    expect(path).toEqual(['/finance/vouchers/sales-invoice']);
    expect(extras.queryParams).toMatchObject({ open: 58, backName: 'Stock: Compressor relay' });
    expect(extras.queryParams.back).toContain('item=5');
    expect(extras.queryParams.back).toContain('row=58');
  });

  it('without the Stock Value right there is no value on the page or in print', async () => {
    const bare = (i: any) => ({ ...i, rate: null, openValue: null, inValue: null, outValue: null, closeValue: null });
    api.stockSummary = vi.fn(() => ok({ ...DATA, showValue: false, items: DATA.items.map(bare) }));
    const { c, text } = await create('', { stockSummary: { view: true } });
    expect(text()).not.toContain('Value');
    expect(text()).not.toContain('cost');
    const t = c.summaryPrint().blocks[1] as any;
    expect(t.columns.map((x: any) => x.title)).toEqual(['Group / item', 'Opening', 'Inward', 'Outward', 'Closing']);
    expect(t.rows.every((r: any) => r.cells.length === 5)).toBe(true);
  });

  it('print has every line, also of closed groups, and as many cells as columns in each view', async () => {
    const { c } = await create();
    key('ArrowLeft');
    for (const v of ['groups', 'items', 'godowns', 'batches'] as const) {
      c.setView(v);
      const t = c.summaryPrint().blocks[1] as any;
      expect(t.rows.every((r: any) => r.cells.length === t.columns.length)).toBe(true);
    }
    c.setView('groups');
    expect((c.summaryPrint().blocks[1] as any).rows).toHaveLength(10);
  });

  it('a godown and All items ask again; the other chips do not', async () => {
    const { c, fixture, text } = await create();
    c.setShow('stock'); c.setView('items');
    expect(api.stockSummary).toHaveBeenCalledTimes(1);
    c.setShow('all');
    expect(api.stockSummary.mock.calls.at(-1)[0].all).toBe(true);
    c.setGodown('1');
    expect(api.stockSummary.mock.calls.at(-1)[0].godownId).toBe(1);
    fixture.detectChanges();
    expect(text()).not.toContain('Opening value');
  });

  it('says when values are still being worked out', async () => {
    api.stockSummary = vi.fn(() => ok({ ...DATA, updating: ['Compressor relay'] }));
    expect((await create()).text()).toContain('the value of Compressor relay may still change');
  });

  it('goods on the way from other branches stand under the table, in no total', async () => {
    expect((await create()).text()).not.toContain('On the way');
    api.stockSummary = vi.fn(() => ok({ ...DATA, onTheWay: { transfers: 1, qty: 24, value: 188521.22 } }));
    const f = (await create()).text();
    expect(f).toContain('On the way from other branches');
    expect(f).toContain('1 transfer');
    expect(f).toContain('1,88,521.22');
  });

  it('without View the report is not loaded', async () => {
    const { text } = await create('', {});
    expect(api.stockSummary).not.toHaveBeenCalled();
    expect(text()).toContain('You do not have View on Finance › Stock Summary');
  });

  it('a ledger opened from another report goes back there, also after a filter', async () => {
    const back = '/finance/reports/stock-analysis?v=ageing&row=5';
    const { c, router, fixture } = await create('?item=5&backName=Stock%20Analysis&back=' + encodeURIComponent(back));
    c.setGodown('');
    await fixture.whenStable();
    expect(router.url).toContain('backName=Stock%20Analysis');
    const go = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
    c.closeLedger();
    expect(go).toHaveBeenCalledWith(back);
  });
});
