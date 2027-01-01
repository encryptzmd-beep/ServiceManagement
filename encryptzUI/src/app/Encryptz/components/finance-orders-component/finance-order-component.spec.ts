import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, of, Subject } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { FinanceOrderComponent } from './finance-order-component';
import { applyGst, approvalRule, blankItem, lineTaxable, orderHistory, orderProblem, orderToSave, orderTotals, receivedText, stateClass, stateName } from './order-rules';
import { Order, OrderItem } from '../../Models/OrderModels';

const item = (extra: Partial<OrderItem> = {}): OrderItem => ({ ...blankItem(), itemId: 5, itemName: 'Compressor relay', qty: 20, unitId: 1, rate: 180, discountPct: 5, ...extra });
const order = (items: OrderItem[], extra: Partial<Order> = {}): Order =>
  ({ voucherId: 0, voucherDate: '2026-12-23', dueDate: '2026-12-30', partyLedgerId: 9, amount: 0, status: 1, state: 1, items, ...extra });

describe('order rules', () => {
  it('works out the line and the totals like the server', () => {
    expect(lineTaxable(20, 180, 5)).toBe(3420);
    const items = [item(), item({ itemId: 4, itemName: 'Split AC', qty: 4, rate: 36900, discountPct: 0 })];
    applyGst(items, { taxMode: 'CGST + SGST', taxable: 0, tax: 0, total: 0, lines: [
      { key: '0', gstRate: 18, taxable: 3420, cgst: 307.8, sgst: 307.8, igst: 0, cess: 0, charged: true },
      { key: '1', gstRate: 28, taxable: 147600, cgst: 20664, sgst: 20664, igst: 0, cess: 0, charged: true },
    ] });
    expect(items[0].amount).toBe(4035.6);
    expect(orderTotals(items)).toEqual({ gross: 151200, discount: 180, taxable: 151020, gst: 41943.6, value: 192963.6 });
  });

  it('reverse charge tax is not added to what the supplier is paid', () => {
    const items = [item({ discountPct: 0 })];
    applyGst(items, { taxMode: 'IGST', taxable: 0, tax: 0, total: 0, lines: [{ key: '0', gstRate: 18, taxable: 3600, cgst: 0, sgst: 0, igst: 648, cess: 0, charged: false }] });
    expect(items[0].amount).toBe(3600);
    expect(items[0].gstRate).toBe(18);
  });

  it('refuses before the API', () => {
    expect(orderProblem(order([item()], { partyLedgerId: null }))).toBe('Choose the supplier.');
    expect(orderProblem(order([item()], { dueDate: null }))).toBe('Enter the date the goods are due.');
    expect(orderProblem(order([item()], { dueDate: '2026-12-01' }))).toBe('The due date is before the order date.');
    expect(orderProblem(order([blankItem()]))).toBe('Add at least one item.');
    expect(orderProblem(order([item({ qty: 0, rate: 10 })]))).toBe('Type a quantity above 0 for Compressor relay.');
    expect(orderProblem(order([item({ rate: 0 })]))).toBe('Type the rate of Compressor relay (above 0).');
    expect(orderProblem(order([item({ discountPct: 120 })]))).toBe('The discount of Compressor relay is 0 to 100%.');
    expect(orderProblem(order([item()]))).toBeNull();
  });

  it('sends only the used lines', () => {
    expect(orderToSave(order([item(), blankItem()])).items.length).toBe(1);
  });

  it('names the states and shows what came', () => {
    expect([1, 2, 3, 4, 5, 6].map(stateName)).toEqual(['Open', 'Waiting for approval', 'Cancelled', 'Closed', 'Received', 'Partly received']);
    expect(stateClass(2)).toBe('apr');
    expect(receivedText(22, 24)).toEqual({ text: '22 of 24', pct: 92 });
  });

  it('finds the approval rule of the value at the branch: the highest minimum at or below it', () => {
    const rules = [
      { approvalRuleId: 1, voucherTypeId: 10, locationId: 0, minAmount: 100000, approverRoleId: 2, isActive: true },
      { approvalRuleId: 2, voucherTypeId: 10, locationId: 1, minAmount: 500000, approverRoleId: 1, isActive: true },
      { approvalRuleId: 3, voucherTypeId: 5, locationId: 0, minAmount: 1, approverRoleId: 1, isActive: true },
    ];
    expect(approvalRule(rules, 1, 50000)).toBeNull();
    expect(approvalRule(rules, 1, 192963.6)?.approvalRuleId).toBe(1);
    expect(approvalRule(rules, 1, 600000)?.approvalRuleId).toBe(2);
    expect(approvalRule(rules, 2, 600000)?.approvalRuleId).toBe(1);
  });

  it('history shows approvals and short-close as events with the reason', () => {
    const h = orderHistory([
      { auditId: 1, version: 1, action: 'C', snapshot: JSON.stringify({ voucherNo: 'PO/0001', supplier: 'Kerala Electricals', amount: 4035.6, status: 'Saved', items: [] }), changedByName: 'Leo', changedAt: '2026-12-23T10:00:00' },
      { auditId: 2, version: 2, action: 'U', snapshot: JSON.stringify({ event: 'Sent back', reason: 'Second quote' }), changedByName: 'Anitha', changedAt: '2026-12-23T11:00:00' },
    ]);
    expect(h.items[0].auditId).toBe(2);
    expect(h.changes.get(2)).toEqual([{ field: 'Sent back', old: '', new: 'Second quote' }]);
    expect(h.changes.get(1)!.find(c => c.field === 'Supplier')!.new).toBe('Kerala Electricals');
  });
});

const NEW_INFO = { voucherTypeId: 10, locationId: 1, seriesId: 10, voucherDate: '2026-12-23T00:00:00', booksStart: '2026-04-01T00:00:00',
  series: [{ seriesId: 10, name: 'Main', method: 1, nextNo: 'PO/0003' }], narrations: [] };
const ROWS = [
  { voucherId: 24, voucherNo: 'PO/0001', voucherDate: '2026-12-23T00:00:00', dueDate: '2026-12-23T00:00:00', amount: 134661.6, status: 1, partyLedgerId: 9, partyName: 'Kerala Electricals Supply', partyRefNo: null, narration: null, state: 6, ordered: 23, received: 22, pending: 1, nextDue: '2026-12-23T00:00:00', daysLate: 0 },
  { voucherId: 25, voucherNo: 'PO/0002', voucherDate: '2026-12-15T00:00:00', dueDate: '2026-12-20T00:00:00', amount: 9440, status: 1, partyLedgerId: 9, partyName: 'Kerala Electricals Supply', partyRefNo: 'Q-4471', narration: null, state: 1, ordered: 40, received: 0, pending: 40, nextDue: '2026-12-20T00:00:00', daysLate: 3 },
];
const WAITING = {
  voucherId: 24, locationId: 1, locationName: 'Koratty', voucherTypeId: 10, seriesId: 10, voucherNo: 'PO/0001', voucherDate: '2026-12-23T00:00:00', amount: 178203.6, status: 2,
  version: 900, partyLedgerId: 9, partyName: 'Kerala Electricals Supply', dueDate: '2026-12-30T00:00:00', approvalRoleName: 'Accounts Manager', state: 2, canApprove: true,
  items: [{ voucherItemId: 1, itemId: 5, itemName: 'Compressor relay', qty: 20, unitId: 1, unitSymbol: 'NOS', factor: 1, rate: 180, discountPct: 5, taxable: 3420, gstRate: 18, cgst: 307.8, sgst: 307.8, igst: 0, cess: 0, amount: 4035.6, received: 0, pending: 20 }],
};

describe('FinanceOrderComponent', () => {
  const ok = (data: any, message = '') => of({ success: true, message, data });
  let api: any;
  let params: BehaviorSubject<any>;

  const create = async (rights: any = { view: true, create: true, edit: true, delete: true }) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, purchaseOrder: rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceOrderComponent],
      providers: [provideRouter([]), { provide: FinanceService, useValue: api },
        { provide: ActivatedRoute, useValue: { snapshot: { data: {} }, queryParamMap: params } }],
    });
    const fixture = TestBed.createComponent(FinanceOrderComponent);
    fixture.detectChanges();
    await new Promise(r => setTimeout(r));
    fixture.detectChanges();
    return fixture;
  };
  const el = (f: any) => f.nativeElement as HTMLElement;

  beforeEach(() => {
    params = new BehaviorSubject(convertToParamMap({}));
    api = {
      newOrder: vi.fn(() => ok(NEW_INFO)),
      listOrders: vi.fn(() => ok({ counts: { openCount: 2, approvalCount: 0, overdueCount: 1, closedCount: 0, allCount: 2 }, rows: ROWS, hasMore: false })),
      getOrder: vi.fn(() => ok(WAITING)),
      orderHistory: vi.fn(() => ok([])),
      listLedgers: vi.fn(() => ok({ rows: [{ ledgerId: 9, name: 'Kerala Electricals Supply', groupName: 'Sundry Creditors', groupId: 1, ledgerKind: 1, nature: 2, isSystem: false, isActive: true, balance: -42500 }], hasMore: false })),
      getGodowns: () => ok({ multipleGodowns: true, branches: [], godowns: [{ godownId: 3, locationId: 1, locationName: 'Koratty', name: 'Back store', kind: 1, isDefault: true, isSystem: false, isActive: true }] }),
      getApprovalRules: () => ok([]),
      itemList: () => ok({ counts: {}, rows: [{ itemId: 5, kind: 1, name: 'Compressor relay', code: 'CR-220', baseUnitId: 1, unitSymbol: 'NOS', isActive: true, gstText: '18%' }], total: 1 }),
      itemGet: () => ok({ item: { itemId: 5, baseUnitId: 1, unitSymbol: 'NOS', purchaseRate: 180, reorderLevel: 10, units: [] } }),
      itemStock: () => ok({ total: 5, rows: [] }),
      ledgerBalance: () => ok({ ledgerId: 9, balance: -42500, trackBy: 0, isActive: true }),
      gstPreview: vi.fn(() => ok({ taxMode: 'CGST + SGST', taxable: 0, tax: 0, total: 0, lines: [] })),
      saveOrder: vi.fn(() => ok({ voucherId: 26, voucherNo: 'PO/0003', status: 1 }, 'PO/0003 saved.')),
      approveOrder: vi.fn(() => ok(24, 'PO/0001 approved.')),
    };
  });

  it('lists the orders with the chips, the received share and the late days', async () => {
    const f = await create();
    const text = el(f).textContent ?? '';
    expect(text).toContain('PO/0001');
    expect(text).toContain('22 of 23');
    expect(text).toContain('3 days late');
    expect(text).toContain('Partly received');
    expect(api.listOrders).toHaveBeenCalledWith(expect.objectContaining({ chip: 0 }));
  });

  it('a new order with the lines of Reorder: the supplier, the purchase unit with whole boxes, and the last rate', async () => {
    api.itemGet = () => ok({ item: { itemId: 5, baseUnitId: 1, unitSymbol: 'NOS', purchaseRate: 180, reorderLevel: 10, units: [{ unitId: 2, unitSymbol: 'BOX', factor: 10, isPurchaseDefault: true }] } });
    api.itemStock = () => ok({ total: 5, rows: [], branchLevel: 25 });
    params.next(convertToParamMap({ open: 'new', supplier: '9', lines: '5:25:175,77:3:10', back: '/finance/reports/stock-analysis?v=reorder', backName: 'Reorder' }));
    const c = (await create()).componentInstance, o = c.form()!;
    expect([o.partyLedgerId, o.godownId, o.items.length]).toEqual([9, 3, 2]);          // item 77 is not in the list
    expect([o.items[0].itemId, o.items[0].unitSymbol, o.items[0].qty, o.items[0].rate]).toEqual([5, 'BOX', 3, 1750]);
    c.cur.set(0);
    expect(c.itemPanel()!.reorder).toBe(25);                                            // the level of this branch
    expect(c.dirty()).toBe(true);
    expect(c.backTo()!.name).toBe('Reorder');
  });

  it('without View it says so', async () => {
    const f = await create({ view: false, create: false, edit: false });
    expect(el(f).textContent).toContain('You do not have View on Finance › Purchase Order');
  });

  it('a waiting order shows Approve to its approver, and approves', async () => {
    params.next(convertToParamMap({ open: '24' }));
    const f = await create();
    const c = f.componentInstance;
    expect(el(f).textContent).toContain('needs approval by');
    expect(el(f).textContent).toContain('Accounts Manager');
    expect(c.canApprove()).toBe(true);
    c.approve();
    expect(api.approveOrder).toHaveBeenCalledWith(24, { version: 900 });
  });

  it('a new order fills the default godown, picks the item at its purchase rate and saves the used lines', async () => {
    params.next(convertToParamMap({ open: 'new' }));
    const f = await create();
    const c = f.componentInstance;
    const o = c.form()!;
    expect(o.godownId).toBe(3);
    c.pickSupplier(c.suppliers()[0]);
    c.pickItem(0, c.items()[0]);
    expect(o.items[0].rate).toBe(180);
    expect(o.items.length).toBe(2);
    c.onSave();
    expect(api.saveOrder).toHaveBeenCalled();
    const sent = api.saveOrder.mock.calls[0][0];
    expect(sent.items.length).toBe(1);
    expect(sent.partyLedgerId).toBe(9);
  });

  it('a rate typed before the item details arrive stays: the late purchase rate fills only an untouched rate', async () => {
    params.next(convertToParamMap({ open: 'new' }));
    const late = new Subject<any>();
    api.itemGet = () => late;
    const f = await create();
    const c = f.componentInstance;
    const o = c.form()!;
    c.pickItem(0, c.items()[0]);
    o.items[0].rate = 0;
    (c as any).picked.rateTyped(o.items[0]);
    late.next({ success: true, message: '', data: { item: { itemId: 5, baseUnitId: 1, unitSymbol: 'NOS', purchaseRate: 180, reorderLevel: 10, units: [] } } });
    late.complete();
    expect(o.items[0].rate).toBe(0);
  });

  it('refuses a save without the supplier', async () => {
    params.next(convertToParamMap({ open: 'new' }));
    const f = await create();
    f.componentInstance.onSave();
    expect(api.saveOrder).not.toHaveBeenCalled();
  });
});
