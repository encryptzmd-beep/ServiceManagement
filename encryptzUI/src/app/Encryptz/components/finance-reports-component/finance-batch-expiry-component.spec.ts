import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { batchRows, batchTotals, bucketOf, buckets, daysLeft, expiredOn, expiryLines, itemLines, leftText, sumBatches } from './batch-expiry-rules';
import { FinanceBatchExpiryComponent } from './finance-batch-expiry-component';

const item = (itemId: number, name: string, itemGroupId: number | null, code: string | null, rate: number | null = 100) => ({ itemId, name, code, itemGroupId, unitSymbol: 'NOS', decimals: 0, rate });
const row = (itemId: number, batchNo: string, godownId: number, expiryDate: string | null, qty: number, value: number | null, x: any = {}) =>
  ({ itemId, batchNo, godownId, expiryDate, otherExpiry: null, qty, value, inDate: '2026-04-01T00:00:00', inFrom: 'Kerala Electricals Supply', ...x });
/** 29-12-2026, as in the approved mock. */
const DATA = {
  on: '2026-12-29T00:00:00', showValue: true, updating: [] as string[], groups: [{ itemGroupId: 4, parentId: null, name: 'Gas' }, { itemGroupId: 5, parentId: 4, name: 'R32' }],
  godowns: [{ godownId: 3, name: 'Back store' }, { godownId: 1, name: 'Main godown' }],
  items: [item(1, 'Coil cleaner', null, 'CLN-500', 180), item(2, 'R32 gas 10 kg', 5, 'R32-10', 2850), item(3, 'Welding rod', null, null, 420)],
  rows: [row(1, 'CLN-0626', 3, '2026-12-20T00:00:00', 6, 1080, { inFrom: 'Anand Hardware Stores' }), row(1, 'CLN-0726', 1, '2027-01-15T00:00:00', 24, 4320), row(2, 'R32-2511', 1, '2026-11-30T00:00:00', 4, 11400), row(2, 'R32-2511', 3, '2026-11-30T00:00:00', 1, 2850),
    row(2, 'R32-2603', 1, '2027-03-25T00:00:00', 8, 22800), row(2, 'R32-2609', 1, '2028-09-30T00:00:00', 20, 57000), row(2, 'R32-OLD', 1, '2025-01-01T00:00:00', 0, 0), row(3, 'WR-7', 3, null, 5, 2100)],
};
const all = { soon: 30, groupId: null, godownId: null, find: '' };
const DETAIL = {
  on: DATA.on, showValue: true, item: DATA.items[1], batchNo: 'R32-2603', expiryDate: '2027-03-25T00:00:00', otherExpiry: '2027-02-28T00:00:00', inDate: '2026-03-28T00:00:00', inFrom: 'Kerala Electricals Supply',
  rows: [DATA.rows[4]], godowns: DATA.godowns, moves: 3, qtyIn: 13, qtyOut: 5, updating: false,
  lines: [
    { stockMoveId: 1, moveDate: '2026-03-28T00:00:00', voucherId: 0, voucherTypeId: 0, voucherNo: null, partyName: null, godownName: 'Main godown', expiryDate: null, qtyIn: 12, qtyOut: 0, balQty: 12 },
    { stockMoveId: 2, moveDate: '2026-05-14T00:00:00', voucherId: 88, voucherTypeId: 1, voucherNo: 'INV/0088', partyName: 'ABC Hospital', godownName: 'Main godown', expiryDate: null, qtyIn: 0, qtyOut: 5, balQty: 7 },
    { stockMoveId: 3, moveDate: '2026-09-09T00:00:00', voucherId: 90, voucherTypeId: 7, voucherNo: 'CN/0006', partyName: 'ABC Hospital', godownName: 'Main godown', expiryDate: null, qtyIn: 1, qtyOut: 0, balQty: 8 }],
  customers: [{ ledgerId: 41, name: 'ABC Hospital', phone: '0484 270 0000', sold: 5, returned: 1 }],
};

describe('Batch / Expiry rules', () => {
  it('days left, and the group of each', () => {
    expect(['2026-11-30', '2026-12-29', '2027-01-15', null].map(d => leftText(daysLeft(d, DATA.on)))).toEqual(['29 days ago', 'expires today', '17 days left', 'no date']);
    expect(leftText(-1)).toBe('1 day ago');
    expect([-1, 0, 30, 31, 90, 91, null].map(d => bucketOf(d, 30))).toEqual(['expired', 'soon', 'soon', 'mid', 'mid', 'later', 'none']);
    expect(buckets(60).map(b => b.name)).toEqual(['Expired', 'Next 60 days', '61 to 90 days', 'Later', 'No expiry date']);
    expect(buckets(90).map(b => b.id)).toEqual(['expired', 'soon', 'later', 'none']);
  });

  it('by expiry: the first to expire first; a batch in two godowns is one batch, a used up one is not counted', () => {
    const rows = batchRows(DATA, all);
    expect(rows.map(r => r.batchNo)).toEqual(['R32-OLD', 'R32-2511', 'R32-2511', 'CLN-0626', 'CLN-0726', 'R32-2603', 'R32-2609', 'WR-7']);
    expect(sumBatches(rows)).toEqual({ batches: 6, value: 101550 });
    const l = expiryLines(rows, 30);
    expect(l.filter(x => x.head).map(x => [x.name, x.sum!.batches, x.sum!.value])).toEqual([['Expired', 2, 15330], ['Next 30 days', 1, 4320], ['31 to 90 days', 1, 22800], ['Later', 1, 57000], ['No expiry date', 1, 2100]]);
  });

  it('by item, and the filters: group with its sub-groups, no group, godown, find', () => {
    const l = itemLines(batchRows(DATA, all), new Set(['i2']));
    expect(l.map(x => x.name)).toEqual(['Coil cleaner', 'CLN-0626', 'CLN-0726', 'R32 gas 10 kg', 'Welding rod', 'WR-7']);
    expect(l[3].qty).toBe(33);
    expect(batchRows(DATA, { ...all, groupId: 4 })).toHaveLength(5);
    expect(batchRows(DATA, { ...all, groupId: 0 })).toHaveLength(3);
    expect(batchRows(DATA, { ...all, godownId: 3 }).map(r => r.batchNo)).toEqual(['R32-2511', 'CLN-0626', 'WR-7']);
    expect(['anand', 'cln-5', '2603', 'zzz'].map(find => batchRows(DATA, { ...all, find }).length)).toEqual([1, 2, 1, 0]);
  });

  it('one batch: stock, value and what the customers have', () => {
    expect(batchTotals(DETAIL)).toEqual({ stock: 8, value: 22800, out: 4 });
    expect(batchTotals({ ...DETAIL, showValue: false }).value).toBeNull();
  });

  it('a batch on a voucher line has expired only after its date; without a date it never does', () => {
    const b = [{ batchNo: 'B1', expiryDate: '2026-12-20T00:00:00' }, { batchNo: 'B1', expiryDate: '2026-12-25T00:00:00' }, { batchNo: 'B2', expiryDate: null }];
    expect(expiredOn(b, 'B1', '2026-12-26')).toBe('2026-12-25T00:00:00');
    expect([expiredOn(b, 'B1', '2026-12-25'), expiredOn(b, 'B2', '2026-12-26'), expiredOn(b, null, '2026-12-26'), expiredOn(undefined, 'B1', '2026-12-26'), expiredOn(b, 'B1', '')]).toEqual([null, null, null, null, null]);
  });
});

describe('FinanceBatchExpiryComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  let api: any;
  const create = async (query = '', rights: any = { batchExpiry: { view: true }, salesInvoice: { view: true } }) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, ...rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [FinanceBatchExpiryComponent], providers: [provideRouter([{ path: '**', component: FinanceBatchExpiryComponent }]), { provide: FinanceService, useValue: api }] });
    const router = TestBed.inject(Router);
    await router.navigateByUrl(`/finance/reports/batches${query}`);
    const fixture = TestBed.createComponent(FinanceBatchExpiryComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise(r => setTimeout(r));
    fixture.detectChanges();
    return { fixture, router, c: fixture.componentInstance, text: () => (fixture.nativeElement as HTMLElement).textContent! };
  };
  const key = (k: string) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, cancelable: true, bubbles: true }));
  beforeEach(() => { api = { stockBatches: vi.fn(() => ok(DATA)), stockBatch: vi.fn(() => ok(DETAIL)) }; });

  it('opens by expiry with the cards; a card shows its batches only, pressed again all', async () => {
    const { c, fixture, text } = await create('?on=2026-12-29');
    expect(api.stockBatches).toHaveBeenCalledWith('2026-12-29', false);
    expect(text()).toContain('Total of 6 batches');
    expect(text()).toContain('15,330.00');
    (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.bc')[1].click();
    fixture.detectChanges();
    expect(c.rows().map(r => r.batchNo)).toEqual(['CLN-0726']);
    expect(c.cards()[0].batches).toBe(2);           // the cards keep their figures
    c.setCard('soon');
    expect(c.rows()).toHaveLength(8);
  });

  it('Enter opens the batch with its customers and both dates; Esc comes back to its row', async () => {
    const { c, fixture, text } = await create('?on=2026-12-29');
    c.cursor.set(c.lines().findIndex(l => l.name === 'R32-2603'));
    key('Enter');
    fixture.detectChanges();
    expect(api.stockBatch).toHaveBeenCalledWith(2, 'R32-2603', '2026-12-29');
    for (const t of ['ABC Hospital', '0484 270 0000', 'Opening stock', 'INV/0088', 'two expiry dates: 28-02-2027 and 25-03-2027', '22,800.00']) expect(text()).toContain(t);
    key('Escape');
    expect(c.open()).toBeNull();
    expect(c.lines()[c.cursor()].name).toBe('R32-2603');
  });

  it('Enter on a movement opens its voucher with a way back; opening stock and a missing right do not', async () => {
    const { c, router } = await create('?on=2026-12-29&item=2&batch=R32-2603&row=88');
    expect(c.cursor()).toBe(1);                     // the row it came back to
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    c.openDoc(DETAIL.lines[0]);
    c.openDoc(DETAIL.lines[2]);                     // no Sales Return right
    expect(nav).not.toHaveBeenCalled();
    c.openDoc(DETAIL.lines[1]);
    const [to, x] = nav.mock.calls[0] as any;
    expect(to).toEqual(['/finance/vouchers/sales-invoice']);
    expect(x.queryParams).toMatchObject({ open: 88, backName: 'Batch R32-2603' });
    expect(x.queryParams.back).toContain('row=88');
  });

  it('without the value right no cost shows, on the page or in print', async () => {
    api.stockBatches = vi.fn(() => ok({ ...DATA, showValue: false, items: DATA.items.map(i => ({ ...i, rate: null })), rows: DATA.rows.map(r => ({ ...r, value: null })) }));
    const { c, text } = await create('?on=2026-12-29');
    expect(text()).not.toContain('Cost each');
    expect(JSON.stringify(c.listPrint())).not.toMatch(/Value|\.\d\d"/);
  });

  it('the prints hold every batch and end with the totals', async () => {
    const { c, fixture } = await create('?on=2026-12-29&v=item');
    c.toggle(c.lines()[0]);
    const t = c.listPrint().blocks[1] as any;
    expect(t.rows).toHaveLength(12);                // 3 items, 8 rows, the total
    expect(t.rows.every((r: any) => r.cells.length === t.columns.length)).toBe(true);
    expect(t.rows.at(-1).cells.at(-1)).toBe('1,01,550.00');
    c.openLine(c.lines().find(l => l.name === 'R32-2603'));
    fixture.detectChanges();
    const p = c.batchPrint();
    expect((p.blocks[1] as any).rows.at(-1).cells).toEqual(['In stock on 29-12-2026', '', '', '', '', '13', '5', '8 NOS']);
    expect((p.blocks[2] as any).rows[0].cells).toEqual(['ABC Hospital', '0484 270 0000', '5', '1', '4 NOS']);
  });

  it('asks for the right', async () => {
    const { text } = await create('', {});
    expect(text()).toContain('You do not have View on Finance › Batch Expiry');
    expect(api.stockBatches).not.toHaveBeenCalled();
  });
});
