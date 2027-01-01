import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { DialogService } from '../../Services/dialog-service';
import { FinancePurchaseReturnComponent } from './finance-purchase-return-component';
import { allocationProblem, autoAllocations, lineFromReturnable, overReturnable, returnHistory, returnProblem, returnToSave, withOnAccount } from './purchase-return-rules';
import { blankPurchaseItem } from '../finance-purchase-component/purchase-rules';
import { PurchaseItem } from '../../Models/PurchaseModels';
import { PurchaseReturn, ReturnableLine } from '../../Models/PurchaseReturnModels';
import { OpenBillDto } from '../../Models/FinanceModels';

const LINES: ReturnableLine[] = [
  { billId: 70, billNo: 'PI/0009', billDate: '2026-12-20T00:00:00', partyRefNo: 'JEW/2026/0912', partyRefDate: '2026-12-20T00:00:00', placeOfSupply: '32', isReverseCharge: false,
    itemLedgerId: null, voucherItemId: 91, lineNum: 1, itemId: 4, itemName: 'Split AC 1.5 ton', itemCode: 'SAC-15', itemKind: 1, hsnCode: '8415', trackBatch: false,
    trackSerial: true, trackExpiry: false, maintainStock: true, unitId: 1, unitSymbol: 'NOS', decimals: 0, factor: 1, rate: 31500, discountPct: 0, taxable: 315000,
    gstRate: 18, godownId: 1, godownName: 'Main', batchNo: null, expiryDate: null, billed: 10, returned: 0, returnable: 10, costPerBase: 32140.15 },
  { billId: 70, billNo: 'PI/0009', billDate: '2026-12-20T00:00:00', partyRefNo: 'JEW/2026/0912', partyRefDate: '2026-12-20T00:00:00', placeOfSupply: '32', isReverseCharge: false,
    itemLedgerId: null, voucherItemId: 92, lineNum: 2, itemId: 5, itemName: 'Compressor relay', itemCode: 'CR-220', itemKind: 1, hsnCode: '8536', trackBatch: false,
    trackSerial: false, trackExpiry: false, maintainStock: true, unitId: 1, unitSymbol: 'NOS', decimals: 0, factor: 1, rate: 130, discountPct: 0, taxable: 6500,
    gstRate: 18, godownId: 1, godownName: 'Main', batchNo: null, expiryDate: null, billed: 50, returned: 0, returnable: 50, costPerBase: 130 },
];
const BILLS: OpenBillDto[] = [
  { source: 'V', allocationId: 301, refNo: 'JEW/2026/0912', refDate: '2026-12-20T00:00:00', refKind: 2, voucherNo: 'PI/0009', original: 405920, pending: 1000 },
  { source: 'V', allocationId: 280, refNo: 'JEW/2026/0870', refDate: '2026-12-02T00:00:00', refKind: 2, voucherNo: 'PI/0004', original: 2655, pending: 2655 },
];
const ret = (items: PurchaseItem[], extra: Partial<PurchaseReturn> = {}): PurchaseReturn =>
  ({ voucherId: 0, voucherDate: '2026-12-24', partyLedgerId: 23, noteReason: 1, godownId: 1, amount: 0, status: 1, isReverseCharge: false, items, charges: [], ...extra });
const typed = (extra: Partial<PurchaseItem> = {}): PurchaseItem => ({ ...blankPurchaseItem(), itemId: 6, itemName: 'Fan motor', qty: 4, unitId: 1, rate: 850, ...extra });

describe('Purchase return rules', () => {
  it('a bill line takes what can still go back at the bill rate, godown and GST', () => {
    const l = lineFromReturnable(LINES[0]);
    expect(l).toEqual(expect.objectContaining({ sourceItemId: 91, sourceNo: 'PI/0009', qty: 10, rate: 31500, godownId: 1, gstRate: 18, openQty: 10, freeQty: 0 }));
    expect(overReturnable({ ...l, qty: 11 }, [{ ...l, qty: 11 }])).toBe(true);
  });

  it('refuses before the API: reason, over what is left, serials to tick, a typed rate of 0', () => {
    const today = '2026-12-24';
    expect(returnProblem(ret([typed()], { noteReason: null }), today)).toBe('Choose the reason for the return.');
    const relay = { ...lineFromReturnable(LINES[1]), qty: 60 };
    expect(returnProblem(ret([relay]), today)).toBe('Line 1 returns 60 NOS of Compressor relay but PI/0009 has only 50 NOS left to return.');
    const ac = { ...lineFromReturnable(LINES[0]), qty: 2, serials: ['SAC15-T2603'] };
    expect(returnProblem(ret([ac]), today)).toBe('Tick one serial number for each piece of Split AC 1.5 ton (1 of 2).');
    expect(returnProblem(ret([typed({ rate: 0 })]), today)).toBe('Type the rate of Fan motor (above 0).');
    expect(returnProblem(ret([typed()], { partyRefDate: '2026-12-24' }), today)).toBe("Type the supplier's credit note number with its date.");
    expect(returnProblem(ret([{ ...ac, serials: ['SAC15-T2603', 'SAC15-T2605'] }, typed()]), today)).toBeNull();
  });

  it('sends no charges, free qty or due date; auto bills send null', () => {
    const sent = returnToSave(ret([{ ...typed(), freeQty: 2 }, blankPurchaseItem()], { charges: [{ ledgerId: 4, amount: 10, addToCost: true }], dueDate: '2026-12-30' }));
    expect(sent.items.length).toBe(1);
    expect(sent.items[0].freeQty).toBe(0);
    expect(sent.charges).toEqual([]);
    expect(sent.dueDate).toBeNull();
    expect(sent.allocations).toBeNull();
  });

  it('a return of lines of two bills takes each bill off by its own lines (deep test, issue 9)', () => {
    const bills = BILLS.map(b => ({ ...b, pending: 5000 }));
    const a = { ...lineFromReturnable(LINES[0]), amount: 700 }, b = { ...a, sourceNo: 'PI/0004', amount: 300 };
    const takes = (list: PurchaseItem[], total: number, of = bills) => autoAllocations(list, of, total).map(x => [x.againstAllocationId ?? null, x.amount]);
    expect(takes([a, b], 1000)).toEqual([[301, 700], [280, 300]]);
    expect(takes([a, b], 1010)).toEqual([[301, 710], [280, 300]]);          // a charge or round off: line order
    expect(takes([a, b], 990)).toEqual([[301, 690], [280, 300]]);           // less than its lines: the biggest gives way
    expect(takes([a, b], 1000, [bills[0], { ...bills[1], pending: 100 }])).toEqual([[301, 900], [280, 100]]);
    expect(takes([a, b], 1000, [{ ...bills[0], pending: 500 }, { ...bills[1], pending: 100 }])).toEqual([[301, 500], [280, 100], [null, 400]]);
  });

  it('takes the return off the bill it came from up to its pending, the rest On account', () => {
    const items = [lineFromReturnable(LINES[0]), typed()];
    expect(autoAllocations(items, BILLS, 1500)).toEqual([
      expect.objectContaining({ allocType: 1, againstAllocationId: 301, amount: 1000 }), { allocType: 4, amount: 500 }]);
    expect(autoAllocations([typed()], BILLS, 1500)).toEqual([{ allocType: 4, amount: 1500 }]);
    expect(withOnAccount([{ allocType: 1, againstAllocationId: 280, amount: 1000 }], 1500).map(a => a.amount)).toEqual([1000, 500]);
    expect(allocationProblem([{ allocType: 1, againstAllocationId: 301, amount: 1200 }], BILLS, 1500)).toBe('Bill JEW/2026/0912 has only 1,000.00 pending.');
    expect(allocationProblem([{ allocType: 1, againstAllocationId: 280, amount: 2000 }], BILLS, 1500)).toContain('more than the return');
  });

  it('reads the history with the reason and the credit note', () => {
    const h = returnHistory([
      { auditId: 1, version: 1, action: 'C', snapshot: JSON.stringify({ voucherNo: 'DN/0007', reason: 'Goods returned', creditNoteNo: 'JEW/CN/0044', items: [] }), changedByName: 'Leo', changedAt: '2026-12-24T10:00:00' },
      { auditId: 2, version: 2, action: 'X', snapshot: JSON.stringify({ reason: 'Supplier refused' }), changedByName: 'Leo', changedAt: '2026-12-24T11:00:00' },
    ]);
    expect(h.changes.get(1)!.find(c => c.field === 'Credit note no')!.new).toBe('JEW/CN/0044');
    expect(h.changes.get(2)).toEqual([{ field: 'Cancelled', old: '', new: 'Supplier refused' }]);
  });
});

const NEW_INFO = { voucherTypeId: 8, locationId: 1, seriesId: 9, voucherDate: '2026-12-24T00:00:00', booksStart: '2026-04-01T00:00:00',
  series: [{ seriesId: 9, name: 'Main', method: 1, nextNo: 'DN/0007' }], narrations: [] };
const ROWS = [
  { voucherId: 80, voucherNo: 'DN/0006', voucherDate: '2026-12-22T00:00:00', amount: 2655, status: 1, partyLedgerId: 23, partyName: 'Joseph Engineering Works',
    partyRefNo: null, partyRefDate: null, narration: null, isReverseCharge: false, taxable: 2250, gst: 405, sources: 'PI/0004', noteReason: 4, hasTyped: true },
];

describe('FinancePurchaseReturnComponent', () => {
  const ok = (data: any, message = '') => of({ success: true, message, data });
  let api: any;
  let params: BehaviorSubject<any>;
  let confirm: any;

  const create = async (rights: any = { view: true, create: true, edit: true, delete: true }) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, purchaseReturn: rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinancePurchaseReturnComponent],
      providers: [provideRouter([]), { provide: FinanceService, useValue: api }, { provide: DialogService, useValue: { confirm } },
        { provide: ActivatedRoute, useValue: { snapshot: { data: {} }, queryParamMap: params } }],
    });
    const fixture = TestBed.createComponent(FinancePurchaseReturnComponent);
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
      newPurchaseReturn: vi.fn(() => ok(NEW_INFO)),
      listPurchaseReturns: vi.fn(() => ok({ allCount: 1, total: 2655, rows: ROWS, hasMore: false })),
      purchaseReturnHistory: vi.fn(() => ok([])),
      purchaseReturnable: vi.fn(() => ok({ lines: LINES, serials: [{ voucherItemId: 91, serialNo: 'SAC15-T2603', godownId: 1, godownName: 'Main' }, { voucherItemId: 91, serialNo: 'SAC15-T2605', godownId: 1, godownName: 'Main' }] })),
      purchaseReturnOpenBills: vi.fn(() => ok({ ledgerId: 23, isBillWise: true, overdue: 0, bills: BILLS })),
      computePurchaseReturn: vi.fn(() => ok(null)),
      listLedgers: vi.fn(() => ok({ rows: [
        { ledgerId: 23, name: 'Joseph Engineering Works', groupName: 'Sundry Creditors', groupId: 1, ledgerKind: 1, nature: 2, isSystem: false, isActive: true, balance: -405920 },
      ], hasMore: false })),
      getGodowns: () => ok({ multipleGodowns: true, branches: [], godowns: [{ godownId: 1, locationId: 1, locationName: 'Koratty', name: 'Main', kind: 1, isDefault: true, isSystem: false, isActive: true }] }),
      itemList: () => ok({ counts: {}, rows: [{ itemId: 6, kind: 1, name: 'Fan motor', code: 'FM-025', baseUnitId: 1, unitSymbol: 'NOS', isActive: true, gstText: '18%' }], total: 1 }),
      itemGet: (id: number) => ok({ item: { itemId: id, kind: 1, baseUnitId: 1, unitSymbol: 'NOS', purchaseRate: 850, units: [], trackSerial: id === 4, trackBatch: false, trackExpiry: false, maintainStock: true } }),
      itemStock: () => ok({ total: 8, rows: [] }),
      savePurchaseReturn: vi.fn(() => ok({ voucherId: 81, voucherNo: 'DN/0007', needsConfirm: false, warnings: [] }, 'DN/0007 saved.')),
    };
  });

  it('lists the returns with the bill, the reason and the GST', async () => {
    const f = await create();
    const text = el(f).textContent ?? '';
    expect(text).toContain('DN/0006');
    expect(text).toContain('PI/0004');
    expect(text).toContain('+ typed');
    expect(text).toContain('Damaged / short');
    expect(text).toContain('405.00');
  });

  it('without View it says so', async () => {
    const f = await create({ view: false });
    expect(el(f).textContent).toContain('You do not have View on Finance › Purchase Return');
  });

  it('Return goods from a bill fills the supplier, that bill\'s lines and its place of supply; the bill is taken off first', async () => {
    params.next(convertToParamMap({ open: 'new', party: '23', bill: '70' }));
    const f = await create();
    const c = f.componentInstance;
    const p = c.form()!;
    expect(p.partyLedgerId).toBe(23);
    expect(p.items.filter(i => i.itemId).map(i => i.sourceItemId)).toEqual([91, 92]);
    expect(p.placeOfSupply).toBe('32');
    expect(api.purchaseReturnable).toHaveBeenCalledWith(23, 0);
    expect(c.allocations()[0]).toEqual(expect.objectContaining({ allocType: 1, againstAllocationId: 301 }));
  });

  it('a bill line ticks only the serials that came on it; the save sends them and auto bills', async () => {
    params.next(convertToParamMap({ open: 'new', party: '23', bill: '70' }));
    const f = await create();
    const c = f.componentInstance;
    const p = c.form()!;
    p.items = p.items.filter(i => i.sourceItemId === 91);
    p.items[0].qty = 2;
    c.cur.set(0);
    c.touch();
    expect(c.serialChoices().map(s => s.serialNo)).toEqual(['SAC15-T2603', 'SAC15-T2605']);
    c.tickSerial('SAC15-T2603');
    c.onSave();
    await new Promise(r => setTimeout(r));
    expect(api.savePurchaseReturn).not.toHaveBeenCalled();   // 1 of 2 ticked
    c.tickSerial('SAC15-T2605');
    c.onSave();
    await new Promise(r => setTimeout(r));
    expect(api.savePurchaseReturn).toHaveBeenCalledTimes(1);
    const body = api.savePurchaseReturn.mock.calls[0][0];
    expect(body.items[0].serials).toEqual(['SAC15-T2603', 'SAC15-T2605']);
    expect(body.allocations).toBeNull();
    expect(body.noteReason).toBe(1);
  });

  it('Alt+B bills chosen by hand go with the save', async () => {
    params.next(convertToParamMap({ open: 'new', party: '23', bill: '70' }));
    const f = await create();
    const c = f.componentInstance;
    const p = c.form()!;
    p.items = p.items.filter(i => i.sourceItemId === 92);
    p.items[0].qty = 5;
    c.changed();
    c.showBills();
    expect(c.billDraft()).toEqual({ a301: 650 });   // starts as the save would do it
    c.setBillAmount(BILLS[0], null);
    c.setBillAmount(BILLS[1], 600);
    c.billsDone();
    expect(p.allocations).toEqual([expect.objectContaining({ againstAllocationId: 280, amount: 600 })]);
    c.onSave();
    await new Promise(r => setTimeout(r));
    expect(api.savePurchaseReturn.mock.calls[0][0].allocations).toEqual([expect.objectContaining({ againstAllocationId: 280, amount: 600 })]);
  });

  it('refuses a save without the reason', async () => {
    params.next(convertToParamMap({ open: 'new' }));
    const f = await create();
    const c = f.componentInstance;
    c.form()!.noteReason = null;
    c.onSave();
    expect(api.savePurchaseReturn).not.toHaveBeenCalled();
  });
});
