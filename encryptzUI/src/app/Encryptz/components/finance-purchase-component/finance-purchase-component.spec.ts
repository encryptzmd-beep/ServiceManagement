import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { DialogService } from '../../Services/dialog-service';
import { FinancePurchaseComponent } from './finance-purchase-component';
import { billDifference, blankPurchaseItem, lineFromOpen, lineValue, overOpen, purchaseHistory, purchaseProblem, purchaseToSave } from './purchase-rules';
import { Purchase, PurchaseItem, PurchaseOpenLine } from '../../Models/PurchaseModels';

const line = (extra: Partial<PurchaseItem> = {}): PurchaseItem => ({ ...blankPurchaseItem(), itemId: 5, itemName: 'Compressor relay', qty: 20, unitId: 1, rate: 180, ...extra });
const bill = (items: PurchaseItem[], extra: Partial<Purchase> = {}): Purchase =>
  ({ voucherId: 0, voucherDate: '2026-12-23', partyLedgerId: 23, partyRefNo: 'KES/2026/1412', partyRefDate: '2026-12-21', godownId: 1, amount: 0, status: 1,
    isReverseCharge: false, items, charges: [], ...extra });
const OPEN: PurchaseOpenLine[] = [
  { kind: 12, voucherId: 28, voucherNo: 'GRN/0001', voucherDate: '2026-12-20T00:00:00', voucherItemId: 61, lineNum: 1, itemId: 4, itemName: 'Split AC 1.5 ton', itemCode: 'SAC-15',
    itemKind: 1, hsnCode: '8415', trackBatch: false, trackSerial: true, trackExpiry: false, maintainStock: true, unitId: 1, unitSymbol: 'NOS', decimals: 0, factor: 1,
    rate: 36900, discountPct: 0, godownId: 1, godownName: 'Main', batchNo: null, expiryDate: null, qty: 2, used: 0, openQty: 2 },
  { kind: 10, voucherId: 27, voucherNo: 'PO/0003', voucherDate: '2026-12-18T00:00:00', voucherItemId: 55, lineNum: 2, itemId: 5, itemName: 'Compressor relay', itemCode: 'CR-220',
    itemKind: 1, hsnCode: '8536', trackBatch: false, trackSerial: false, trackExpiry: false, maintainStock: true, unitId: 1, unitSymbol: 'NOS', decimals: 0, factor: 1,
    rate: 130, discountPct: 0, godownId: null, godownName: null, batchNo: null, expiryDate: null, qty: 30, used: 10, openQty: 20 },
];

describe('Purchase rules', () => {
  it('a GRV line keeps its godown and takes the open quantity; an order line takes the bill godown', () => {
    const g = lineFromOpen(OPEN[0]), o = lineFromOpen(OPEN[1]);
    expect(g).toEqual(expect.objectContaining({ sourceItemId: 61, sourceNo: 'GRN/0001', sourceType: 12, qty: 2, godownId: 1, amount: 73800 }));
    expect(o).toEqual(expect.objectContaining({ sourceItemId: 55, sourceType: 10, qty: 20, godownId: null, rate: 130 }));
    expect(lineValue(20, 180, 5)).toBe(3420);
  });

  it('refuses before the API: bill number, bill date, over the open quantity, serials, charges', () => {
    const today = '2026-12-23';
    expect(purchaseProblem(bill([line()], { partyRefNo: ' ' }), today)).toBe("Type the supplier's bill number and date.");
    expect(purchaseProblem(bill([line()], { partyRefDate: '2026-12-24', voucherDate: '2026-12-23' }), today)).toBe('The bill date cannot be after the voucher date.');
    const over = { ...lineFromOpen(OPEN[1]), qty: 25 };
    expect(overOpen(over, [over])).toBe(true);
    expect(purchaseProblem(bill([over]), today)).toContain('is more than pending on PO/0003 (20)');
    const g = { ...lineFromOpen(OPEN[0]), qty: 2, freeQty: 1 };
    expect(purchaseProblem(bill([g]), today)).toBe('Line 1 bills 3 of Split AC 1.5 ton but GRN/0001 has only 2 not billed.');
    // a GRV line needs no serial numbers: they came in on the GRV
    expect(purchaseProblem(bill([lineFromOpen(OPEN[0])]), today)).toBeNull();
    expect(purchaseProblem(bill([line({ itemName: 'Split AC', qty: 2, trackSerial: true, serials: ['LG1'] })]), today)).toBe('Type one serial number for each piece of Split AC (1 of 2).');
    expect(purchaseProblem(bill([line()], { charges: [{ ledgerId: 0, amount: 100, addToCost: true }] }), today)).toBe('Charge 1: choose a ledger.');
    expect(purchaseProblem(bill([line()]), today)).toBeNull();
  });

  it('sends only the used lines; a GRV line sends no serial numbers', () => {
    const g = { ...lineFromOpen(OPEN[0]), serials: ['X'] };
    const sent = purchaseToSave(bill([g, blankPurchaseItem()], { charges: [{ ledgerId: 41, amount: 100.004, addToCost: true }] }));
    expect(sent.items.length).toBe(1);
    expect(sent.items[0].serials).toEqual([]);
    expect(sent.charges[0].amount).toBe(100);
  });

  it('checks the typed bill total and reads the history', () => {
    expect(billDifference(null, 100)).toBeNull();
    expect(billDifference(105300, 105222)).toBe(78);
    const h = purchaseHistory([
      { auditId: 1, version: 1, action: 'C', snapshot: JSON.stringify({ voucherNo: 'PI/0001', supplier: 'Kerala Electricals Supply', billNo: 'KES/2026/1412', items: [] }), changedByName: 'Leo', changedAt: '2026-12-23T10:00:00' },
      { auditId: 2, version: 2, action: 'X', snapshot: JSON.stringify({ reason: 'Wrong bill' }), changedByName: 'Leo', changedAt: '2026-12-23T11:00:00' },
      { auditId: 3, version: 3, action: 'U', snapshot: JSON.stringify({ event: 'Approved' }), changedByName: 'Leo', changedAt: '2026-12-23T11:00:00' },
    ]);
    expect(h.changes.get(3)).toEqual([{ field: 'Approved', old: '', new: '' }]);
    expect(h.changes.get(2)).toEqual([{ field: 'Cancelled', old: '', new: 'Wrong bill' }]);
    expect(h.changes.get(1)!.find(c => c.field === 'Bill no')!.new).toBe('KES/2026/1412');
  });
});

const NEW_INFO = { voucherTypeId: 2, locationId: 1, seriesId: 2, voucherDate: '2026-12-23T00:00:00', booksStart: '2026-04-01T00:00:00',
  series: [{ seriesId: 2, name: 'Main', method: 1, nextNo: 'PI/0001' }], narrations: [] };
const ROWS = [
  { voucherId: 50, voucherNo: 'PI/0001', voucherDate: '2026-12-23T00:00:00', amount: 105222, status: 1, partyLedgerId: 23, partyName: 'Kerala Electricals Supply',
    partyRefNo: 'KES/2026/1412', partyRefDate: '2026-12-21T00:00:00', narration: null, isReverseCharge: false, taxable: 82920, gst: 22302, sources: 'GRN/0001' },
];

describe('FinancePurchaseComponent', () => {
  const ok = (data: any, message = '') => of({ success: true, message, data });
  let api: any;
  let params: BehaviorSubject<any>;
  let confirm: any;

  const create = async (rights: any = { view: true, create: true, edit: true, delete: true }) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, purchase: rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinancePurchaseComponent],
      providers: [provideRouter([]), { provide: FinanceService, useValue: api }, { provide: DialogService, useValue: { confirm } },
        { provide: ActivatedRoute, useValue: { snapshot: { data: {} }, queryParamMap: params } }],
    });
    const fixture = TestBed.createComponent(FinancePurchaseComponent);
    fixture.detectChanges();
    await new Promise(r => setTimeout(r));
    fixture.detectChanges();
    return fixture;
  };
  const el = (f: any) => f.nativeElement as HTMLElement;

  beforeEach(() => {
    params = new BehaviorSubject(convertToParamMap({}));
    confirm = vi.fn(async () => true);
    api = {
      newPurchase: vi.fn(() => ok(NEW_INFO)),
      purchaseProjects: vi.fn(() => ok([])),
      listPurchases: vi.fn(() => ok({ allCount: 1, total: 105222, rows: ROWS, hasMore: false })),
      purchaseHistory: vi.fn(() => ok([])),
      purchaseOpenLines: vi.fn(() => ok(OPEN)),
      computePurchase: vi.fn(() => ok(null)),
      listLedgers: vi.fn(() => ok({ rows: [
        { ledgerId: 23, name: 'Kerala Electricals Supply', groupName: 'Sundry Creditors', groupId: 1, ledgerKind: 1, nature: 2, isSystem: false, isActive: true, balance: -42500 },
        { ledgerId: 41, name: 'Courier Charges', groupName: 'Direct Expenses', groupId: 2, ledgerKind: 0, nature: 4, isSystem: false, isActive: true, balance: 0 },
      ], hasMore: false })),
      getGodowns: () => ok({ multipleGodowns: true, branches: [], godowns: [{ godownId: 1, locationId: 1, locationName: 'Koratty', name: 'Main', kind: 1, isDefault: true, isSystem: false, isActive: true }] }),
      itemList: () => ok({ counts: {}, rows: [{ itemId: 5, kind: 1, name: 'Compressor relay', code: 'CR-220', baseUnitId: 1, unitSymbol: 'NOS', isActive: true, gstText: '18%' }], total: 1 }),
      itemGet: (id: number) => ok({ item: { itemId: id, kind: 1, baseUnitId: 1, unitSymbol: 'NOS', purchaseRate: 171, units: [], trackSerial: id === 4, trackBatch: false, trackExpiry: false, maintainStock: true } }),
      itemStock: () => ok({ total: 3, rows: [] }),
      savePurchase: vi.fn(() => ok({ voucherId: 51, voucherNo: 'PI/0002', needsConfirm: false, warnings: [] }, 'PI/0002 saved.')),
    };
  });

  it('lists the bills with the supplier bill number, the source and the GST', async () => {
    const f = await create();
    const text = el(f).textContent ?? '';
    expect(text).toContain('PI/0001');
    expect(text).toContain('KES/2026/1412');
    expect(text).toContain('GRN/0001');
    expect(text).toContain('22,302.00');
  });

  it('a bill that waits for approval: shown from Approvals, corrected with its request, no stock counted as brought in', async () => {
    const wait = { row: { kind: 'R', id: 40, voucherTypeId: 2, typeName: 'Purchase', state: 1, isChange: false, version: 9, isMine: true, roleName: 'Manager' },
      voucher: { voucherId: 0, voucherNo: null, voucherDate: '2026-12-30T00:00:00', amount: 404, status: 1, partyLedgerId: 23, partyName: 'Kerala Electricals Supply', partyRefNo: 'MCS/2291', partyRefDate: '2026-12-30T00:00:00', godownId: 1, isReverseCharge: false, items: [line({ qty: 2, rate: 171, gstRate: 18 })], charges: [] }, fields: [], bills: [] };
    api.approval = vi.fn(() => ok(structuredClone(wait)));
    params.next(convertToParamMap({ approval: '40' }));
    const f = await create(), c = f.componentInstance as any;
    expect(el(f).textContent).toContain('Waiting for approval by Manager.'); expect([c.isNew(), c.canCancel(), c.canReturnGoods(), c.canEdit(), c.savedBase().size]).toEqual([false, false, false, true, 0]);
    c.onEdit(); c.form().narration = 'Rate agreed'; c.touch();
    api.savePurchase = vi.fn(() => ok({ voucherId: 0, voucherNo: null, needsConfirm: false, warnings: [], approvalId: 40 }, 'Waiting.'));
    c.onSave();
    expect(api.savePurchase.mock.calls[0][0]).toMatchObject({ approvalId: 40, approvalVersion: 9 }); expect(api.approval).toHaveBeenCalledTimes(2); expect(c.mode()).toBe('view');
  });

  it('the Project box shows only when the branch has a project; it says which lines are for it, and is saved', async () => {
    params.next(convertToParamMap({ open: 'new', party: '23', grv: '28' }));
    expect(el(await create()).querySelector('[name=finProjectId]')).toBeNull();
    api.purchaseProjects = vi.fn(() => ok([{ finProjectId: 3, name: 'ABC Hospital AMC', costCentre: 'Service', customerLedgerId: null }]));
    const f = await create(), c = f.componentInstance;
    expect(el(f).querySelector('[name=finProjectId]')!.textContent).toContain('ABC Hospital AMC');
    const goods = c.form()!.items[0], service = { ...goods, itemKind: 2, maintainStock: false };
    expect(c.projectNote(goods)).toBe('');
    c.form()!.finProjectId = 3;
    expect([c.projectNote(goods), c.projectNote(service), c.projectNote({ ...goods, itemId: 0 })]).toEqual([' · into stock', ' · to the project', '']);
    c.form()!.partyRefNo = 'KES/9'; c.form()!.partyRefDate = '2026-12-21';
    c.onSave();
    await new Promise(r => setTimeout(r));
    expect(api.savePurchase.mock.calls[0][0].finProjectId).toBe(3);
    const h = purchaseHistory([{ auditId: 1, version: 1, action: 'C', snapshot: JSON.stringify({ voucherNo: 'PI/1' }), changedByName: 'Leo', changedAt: '2026-12-23T10:00:00' }, { auditId: 2, version: 2, action: 'U', snapshot: JSON.stringify({ voucherNo: 'PI/1', project: 'ABC Hospital AMC' }), changedByName: 'Leo', changedAt: '2026-12-23T11:00:00' }]);
    expect(h.changes.get(2)).toEqual([{ field: 'Project', old: '—', new: 'ABC Hospital AMC' }]);
  });

  it('from GSTR-2B Reconciliation: a new bill with the supplier, its number and date', async () => {
    params.next(convertToParamMap({ open: 'new', party: '23', ref: 'MCS/884', refDate: '2026-12-18' }));
    const c = (await create()).componentInstance, f = c.form()!;
    expect([f.partyLedgerId, f.partyRefNo, f.partyRefDate]).toEqual([23, 'MCS/884', '2026-12-18']);
    expect(c.dirty()).toBe(false);
  });

  it('without View it says so', async () => {
    const f = await create({ view: false });
    expect(el(f).textContent).toContain('You do not have View on Finance › Purchase');
  });

  it('Make bill from a GRV fills the supplier and the GRV lines only; the expense ledgers are the charge choices', async () => {
    params.next(convertToParamMap({ open: 'new', party: '23', grv: '28' }));
    const f = await create();
    const c = f.componentInstance;
    const p = c.form()!;
    expect(p.partyLedgerId).toBe(23);
    expect(p.items.filter(i => i.itemId).map(i => i.sourceItemId)).toEqual([61]);
    expect(c.costLedgers().map(l => l.ledgerId)).toEqual([41]);
  });

  it('a duplicate bill number asks, then saves with the confirmation', async () => {
    params.next(convertToParamMap({ open: 'new', party: '23', grv: '28' }));
    const f = await create();
    const c = f.componentInstance;
    c.form()!.partyRefNo = 'KES/2026/1412';
    c.form()!.partyRefDate = '2026-12-21';
    api.savePurchase = vi.fn()
      .mockReturnValueOnce(of({ success: false, message: 'Bill KES/2026/1412 of Kerala Electricals Supply is already entered as PI/0001 on 23-12-2026. Save anyway?', data: { voucherId: 0, voucherNo: null, needsConfirm: true, warnings: [] } }))
      .mockReturnValueOnce(ok({ voucherId: 51, voucherNo: 'PI/0002', needsConfirm: false, warnings: [] }, 'PI/0002 saved.'));
    c.onSave();
    await new Promise(r => setTimeout(r));
    expect(confirm).toHaveBeenCalled();
    expect(api.savePurchase).toHaveBeenCalledTimes(2);
    expect(api.savePurchase.mock.calls[0][0].confirmDuplicate).toBe(false);
    expect(api.savePurchase.mock.calls[1][0].confirmDuplicate).toBe(true);
  });

  it('a typed supplier bill total that differs asks before the save: No keeps it unsaved, Yes saves', async () => {
    params.next(convertToParamMap({ open: 'new', party: '23', grv: '28' }));
    const f = await create();
    const c = f.componentInstance;
    c.form()!.partyRefNo = 'KES/2026/1500';
    c.form()!.partyRefDate = '2026-12-21';
    c.billTotal.set(c.total() + 3);
    confirm.mockResolvedValueOnce(false);
    c.onSave();
    await new Promise(r => setTimeout(r));
    expect(confirm.mock.calls[0][0]).toContain('differs from this bill');
    expect(api.savePurchase).not.toHaveBeenCalled();
    c.onSave();
    await new Promise(r => setTimeout(r));
    expect(api.savePurchase).toHaveBeenCalledTimes(1);
  });

  it('Save right after a change works the bill out first, then checks the typed total against it', async () => {
    params.next(convertToParamMap({ open: 'new', party: '23', grv: '28' }));
    const f = await create();
    const c = f.componentInstance;
    c.form()!.partyRefNo = 'KES/2026/1501';
    c.form()!.partyRefDate = '2026-12-21';
    c.billTotal.set(c.total());
    api.computePurchase.mockClear();
    c.changed();
    c.onSave();
    await new Promise(r => setTimeout(r));
    expect(api.computePurchase).toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(api.savePurchase).toHaveBeenCalledTimes(1);
  });

  it('refuses a save without the bill number', async () => {
    params.next(convertToParamMap({ open: 'new' }));
    const f = await create();
    f.componentInstance.onSave();
    expect(api.savePurchase).not.toHaveBeenCalled();
  });

  it('a bill with returns shows them, cannot be changed or cancelled, and Return goods opens a new return', async () => {
    api.getPurchase = vi.fn(() => ok({ voucherId: 50, voucherNo: 'PI/0001', voucherDate: '2026-12-23T00:00:00', amount: 105222, status: 1, partyLedgerId: 23,
      partyName: 'Kerala Electricals Supply', partyRefNo: 'KES/2026/1412', partyRefDate: '2026-12-21T00:00:00', godownId: 1, isReverseCharge: false,
      items: [], charges: [], returns: [{ voucherId: 80, voucherNo: 'DN/0007', voucherDate: '2026-12-24T00:00:00' }] }));
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, purchase: { view: true, create: true, edit: true, delete: true }, purchaseReturn: { view: true, create: true } });
    params.next(convertToParamMap({ open: '50' }));
    const f = await create({ view: true, create: true, edit: true, delete: true });
    const c = f.componentInstance;
    expect(c.returnsText()).toBe('DN/0007');
    expect(c.canEdit()).toBe(false);
    expect(c.canCancel()).toBe(false);
    expect(el(f).textContent).toContain('Part returned');
  });

  it('issue 16: on a phone one line is open as a form, the others are cards', async () => {
    const real = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes('600px'), media: q, addEventListener() {}, removeEventListener() {} })) as any;
    try {
      params.next(convertToParamMap({ open: 'new' }));
      const f = await create();
      const c = f.componentInstance;
      const one = { ...blankPurchaseItem(), itemId: 5, itemName: 'Compressor relay', qty: 2, unitId: 1, unitSymbol: 'NOS', rate: 260 };
      c.form()!.items = [one, { ...one, itemName: 'Split AC' }, blankPurchaseItem()];
      c.touch();
      f.detectChanges();
      expect(el(f).querySelectorAll('.pl-o').length).toBe(1);
      expect(el(f).querySelector('.pl-o')!.textContent).toContain('Free quantity');
      expect(el(f).querySelectorAll('.pl-c').length).toBe(1);
      expect(el(f).querySelector('.pl-c')!.textContent).toContain('2 · Split AC');
      (el(f).querySelector('.pl-add') as HTMLButtonElement).click(); f.detectChanges();
      expect(el(f).querySelector('.pl-o')!.textContent).toContain('Line 3');
    } finally { window.matchMedia = real; }
  });
});
