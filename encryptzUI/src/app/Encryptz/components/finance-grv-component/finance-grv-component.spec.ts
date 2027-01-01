import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { FinanceGrvComponent } from './finance-grv-component';
import { blankGrvItem, grvHistory, grvProblem, grvStateClass, grvStateName, grvToSave, grvTotals, lineFromOrder, overPending } from './grv-rules';
import { Grv, GrvItem, OrderLine } from '../../Models/GrvModels';

const line = (extra: Partial<GrvItem> = {}): GrvItem => ({ ...blankGrvItem(), itemId: 5, itemName: 'Compressor relay', qty: 20, unitId: 1, rate: 171, ...extra });
const grv = (items: GrvItem[], extra: Partial<Grv> = {}): Grv =>
  ({ voucherId: 0, voucherDate: '2026-12-20', partyLedgerId: 9, godownId: 3, amount: 0, status: 1, state: 1, items, ...extra });
const ORDER_LINES: OrderLine[] = [
  { voucherId: 12, voucherNo: 'PO/0012', voucherDate: '2026-12-15T00:00:00', partyLedgerId: 9, partyName: 'Kerala Electricals Supply', voucherItemId: 31, lineNum: 1, itemId: 5,
    itemName: 'Compressor relay', unitId: 1, unitSymbol: 'NOS', factor: 1, rate: 180, discountPct: 5, godownId: null, dueDate: '2026-12-30T00:00:00', qty: 20, received: 0, pending: 20 },
  { voucherId: 12, voucherNo: 'PO/0012', voucherDate: '2026-12-15T00:00:00', partyLedgerId: 9, partyName: 'Kerala Electricals Supply', voucherItemId: 32, lineNum: 2, itemId: 4,
    itemName: 'Split AC 1.5 ton', unitId: 1, unitSymbol: 'NOS', factor: 1, rate: 36900, discountPct: 0, godownId: null, dueDate: '2027-01-05T00:00:00', qty: 4, received: 0, pending: 4 },
];

describe('GRV rules', () => {
  it('a line from an order takes the pending quantity at the order rate', () => {
    const l = lineFromOrder(ORDER_LINES[0]);
    expect(l).toEqual(expect.objectContaining({ sourceItemId: 31, orderNo: 'PO/0012', qty: 20, pending: 20, rate: 180, discountPct: 5, amount: 3420 }));
    expect(grvTotals([l, lineFromOrder(ORDER_LINES[1]), blankGrvItem()])).toEqual({ lines: 2, qty: 24, value: 151020 });
  });

  it('refuses before the API: over pending, serial count, batch, future date', () => {
    const today = '2026-12-23';
    expect(grvProblem(grv([line()], { voucherDate: '2026-12-24' }), today)).toBe('Goods cannot be received on a future date.');
    expect(grvProblem(grv([line()], { godownId: null }), today)).toBe('Choose the godown the goods go into.');
    const over = { ...lineFromOrder(ORDER_LINES[1]), qty: 6, itemName: 'Split AC 1.5 ton' };
    expect(overPending(over, [over])).toBe(true);
    expect(grvProblem(grv([over]), today)).toBe('Received 6 of Split AC 1.5 ton is more than pending on PO/0012 (4). Take the extra on a line without the order.');
    expect(grvProblem(grv([line({ itemName: 'Split AC', qty: 2, trackSerial: true, serials: ['LG1'] })]), today)).toBe('Split AC needs 2 serial numbers (1 typed).');
    expect(grvProblem(grv([line({ itemName: 'Copper pipe', trackBatch: true })]), today)).toBe('Copper pipe needs a batch.');
    expect(grvProblem(grv([line({ trackSerial: true, qty: 1, serials: ['A'] }), line({ trackSerial: true, qty: 1, serials: ['a'] })]), today)).toBe('Serial number a is typed twice.');
    expect(grvProblem(grv([line()]), today)).toBeNull();
  });

  it('sends only the used lines, serial numbers only for serial items', () => {
    const sent = grvToSave(grv([line({ serials: ['X'] }), blankGrvItem()]));
    expect(sent.items.length).toBe(1);
    expect(sent.items[0].serials).toEqual([]);
  });

  it('names the states and reads the history', () => {
    expect([1, 3, 5, 6].map(grvStateName)).toEqual(['Not billed', 'Cancelled', 'Billed', 'Partly billed']);
    expect(grvStateClass(5)).toBe('done');
    const h = grvHistory([
      { auditId: 1, version: 1, action: 'C', snapshot: JSON.stringify({ voucherNo: 'GRV/0001', supplier: 'Kerala Electricals', challan: 'KES/DC/7781', items: [] }), changedByName: 'Leo', changedAt: '2026-12-20T10:00:00' },
      { auditId: 2, version: 2, action: 'X', snapshot: JSON.stringify({ reason: 'Wrong supplier' }), changedByName: 'Leo', changedAt: '2026-12-21T10:00:00' },
    ]);
    expect(h.changes.get(2)).toEqual([{ field: 'Cancelled', old: '', new: 'Wrong supplier' }]);
    expect(h.changes.get(1)!.find(c => c.field === 'Challan')!.new).toBe('KES/DC/7781');
  });
});

const NEW_INFO = { voucherTypeId: 12, locationId: 1, seriesId: 12, voucherDate: '2026-12-20T00:00:00', booksStart: '2026-04-01T00:00:00',
  series: [{ seriesId: 12, name: 'Main', method: 1, nextNo: 'GRN/0001' }], narrations: [] };
const ROWS = [
  { voucherId: 40, voucherNo: 'GRN/0001', voucherDate: '2026-12-20T00:00:00', amount: 78645, status: 1, partyLedgerId: 9, partyName: 'Kerala Electricals Supply', partyRefNo: 'KES/DC/7781', narration: null, state: 1, qty: 37, orders: 'PO/0012' },
];

describe('FinanceGrvComponent', () => {
  const ok = (data: any, message = '') => of({ success: true, message, data });
  let api: any;
  let params: BehaviorSubject<any>;

  const create = async (rights: any = { view: true, create: true, edit: true, delete: true }) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, goodsReceived: rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceGrvComponent],
      providers: [provideRouter([]), { provide: FinanceService, useValue: api },
        { provide: ActivatedRoute, useValue: { snapshot: { data: {} }, queryParamMap: params } }],
    });
    const fixture = TestBed.createComponent(FinanceGrvComponent);
    fixture.detectChanges();
    await new Promise(r => setTimeout(r));
    fixture.detectChanges();
    return fixture;
  };
  const el = (f: any) => f.nativeElement as HTMLElement;

  beforeEach(() => {
    params = new BehaviorSubject(convertToParamMap({}));
    api = {
      newGrv: vi.fn(() => ok(NEW_INFO)),
      listGrvs: vi.fn(() => ok({ counts: { notBilledCount: 1, billedCount: 0, allCount: 1 }, rows: ROWS, hasMore: false })),
      grvHistory: vi.fn(() => ok([])),
      grvOrderLines: vi.fn(() => ok(ORDER_LINES)),
      listLedgers: vi.fn(() => ok({ rows: [{ ledgerId: 9, name: 'Kerala Electricals Supply', groupName: 'Sundry Creditors', groupId: 1, ledgerKind: 1, nature: 2, isSystem: false, isActive: true, balance: 0 }], hasMore: false })),
      getGodowns: () => ok({ multipleGodowns: true, branches: [], godowns: [{ godownId: 3, locationId: 1, locationName: 'Koratty', name: 'Back store', kind: 1, isDefault: true, isSystem: false, isActive: true }] }),
      itemList: () => ok({ counts: {}, rows: [{ itemId: 5, kind: 1, name: 'Compressor relay', code: 'CR-220', baseUnitId: 1, unitSymbol: 'NOS', isActive: true, gstText: '18%' }], total: 1 }),
      itemGet: (id: number) => ok({ item: { itemId: id, baseUnitId: 1, unitSymbol: 'NOS', purchaseRate: 171, units: [], trackSerial: id === 4, trackBatch: false, trackExpiry: false, maintainStock: true } }),
      itemStock: () => ok({ total: 3, rows: [] }),
      saveGrv: vi.fn(() => ok({ voucherId: 41, voucherNo: 'GRN/0002', warnings: [] }, 'GRN/0002 saved: the stock is in.')),
    };
  });

  it('lists the goods received with the challan, the orders and the state', async () => {
    const f = await create();
    const text = el(f).textContent ?? '';
    expect(text).toContain('GRN/0001');
    expect(text).toContain('KES/DC/7781');
    expect(text).toContain('PO/0012');
    expect(text).toContain('Not billed');
    expect(api.listGrvs).toHaveBeenCalledWith(expect.objectContaining({ chip: 0, showCancelled: false }));
  });

  it('without View it says so', async () => {
    const f = await create({ view: false });
    expect(el(f).textContent).toContain('You do not have View on Finance › Goods Received');
  });

  it('picking the supplier offers its open order lines; serial numbers are typed per line before the save', async () => {
    params.next(convertToParamMap({ open: 'new' }));
    const f = await create();
    const c = f.componentInstance;
    expect(c.form()!.godownId).toBe(3);
    await c.pickSupplier(c.suppliers()[0]);
    expect(api.grvOrderLines).toHaveBeenCalledWith(9);
    expect(c.orderPick()).toBe(true);
    expect(c.ticked().size).toBe(2);
    c.tick(32);
    c.addTicked();
    let g = c.form()!;
    expect(g.items.filter(i => i.itemId).map(i => i.sourceItemId)).toEqual([31]);
    // the AC line: 2 received, 2 serial numbers
    c.openOrderPick();
    expect(c.freeOrderLines().map(o => o.voucherItemId)).toEqual([32]);
    c.addTicked();
    g = c.form()!;
    const at = g.items.findIndex(i => i.sourceItemId === 32);
    g.items[at].qty = 2;
    c.lineChanged();
    c.onSave();
    expect(api.saveGrv).not.toHaveBeenCalled();   // serial numbers missing
    c.focusLine(at);
    for (const s of ['LG24A0091', 'LG24A0092']) { c.serialText.set(s); c.addSerial(); }
    expect(g.items[at].serials).toEqual(['LG24A0091', 'LG24A0092']);
    c.onSave();
    const sent = api.saveGrv.mock.calls[0][0];
    expect(sent.items.length).toBe(2);
    expect(sent.items[1]).toEqual(expect.objectContaining({ sourceItemId: 32, qty: 2, serials: ['LG24A0091', 'LG24A0092'] }));
  });

  it('Receive from the order page fills the supplier and the open lines of that order', async () => {
    params.next(convertToParamMap({ open: 'new', party: '9', order: '12' }));
    const f = await create();
    const g = f.componentInstance.form()!;
    expect(g.partyLedgerId).toBe(9);
    expect(g.items.filter(i => i.itemId).length).toBe(2);
  });

  it('refuses a save without the supplier', async () => {
    params.next(convertToParamMap({ open: 'new' }));
    const f = await create();
    f.componentInstance.onSave();
    expect(api.saveGrv).not.toHaveBeenCalled();
  });
});
