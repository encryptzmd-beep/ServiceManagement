import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { DialogService } from '../../Services/dialog-service';
import { FinanceSalesReturnComponent } from './finance-sales-return-component';
import { lineFromReturnable, overReturnable, returnHistory, returnLineValue, returnProblem, returnToSave } from './sales-return-rules';
import { blankSalesItem } from '../finance-sales-invoice-component/sales-invoice-rules';
import { SalesItem } from '../../Models/SalesInvoiceModels';
import { SalesReturn, SalesReturnableLine } from '../../Models/SalesReturnModels';
import { OpenBillDto } from '../../Models/FinanceModels';

const LINES: SalesReturnableLine[] = [
  { billId: 58, billNo: 'INV/26-27/0003', billDate: '2026-12-24T00:00:00', partyRefNo: null, partyRefDate: null, placeOfSupply: '33', isReverseCharge: false,
    itemLedgerId: null, voucherItemId: 91, lineNum: 1, itemId: 4, itemName: 'Split AC 1.5 ton', itemCode: 'SAC-15', itemKind: 1, hsnCode: '8415', trackBatch: false,
    trackSerial: true, trackExpiry: false, maintainStock: true, unitId: 1, unitSymbol: 'NOS', decimals: 0, factor: 1, rate: 41000, discountPct: 0, taxable: 82000,
    gstRate: 18, godownId: 3, godownName: 'Back store', batchNo: null, expiryDate: null, billed: 2, returned: 0, returnable: 2, costPerBase: 33679.96, rateIncludesGst: false },
  { billId: 60, billNo: 'INV/26-27/0004', billDate: '2026-12-24T00:00:00', partyRefNo: null, partyRefDate: null, placeOfSupply: '33', isReverseCharge: false,
    itemLedgerId: null, voucherItemId: 92, lineNum: 1, itemId: 5, itemName: 'Compressor relay', itemCode: 'CR-220', itemKind: 1, hsnCode: '8536', trackBatch: false,
    trackSerial: false, trackExpiry: false, maintainStock: true, unitId: 1, unitSymbol: 'NOS', decimals: 0, factor: 1, rate: 283.2, discountPct: 0, taxable: 1440,
    gstRate: 18, godownId: 3, godownName: 'Back store', batchNo: null, expiryDate: null, billed: 6, returned: 2, returnable: 4, costPerBase: 235.07, rateIncludesGst: true },
];
const BILLS: OpenBillDto[] = [
  { source: 'V', allocationId: 34, refNo: 'INV/26-27/0003', refDate: '2026-12-24T00:00:00', refKind: 2, voucherNo: 'INV/26-27/0003', original: 97893, pending: 97893 },
];
const ret = (items: SalesItem[], extra: Partial<SalesReturn> = {}): SalesReturn =>
  ({ voucherId: 0, voucherDate: '2026-12-24', partyLedgerId: 38, noteReason: 1, godownId: 3, amount: 0, status: 1, receivedAmount: 0, items, charges: [], ...extra } as SalesReturn);
const typed = (extra: Partial<SalesItem> = {}): SalesItem => ({ ...blankSalesItem(), itemId: 6, itemName: 'Fan motor', qty: 4, unitId: 1, rate: 850, ...extra });

describe('Sales return rules', () => {
  it('an invoice line keeps the invoice rate (with GST taken out when the invoice had it in), godown and GST; not more than is left', () => {
    const l = lineFromReturnable(LINES[1]);
    expect(l).toEqual(expect.objectContaining({ sourceItemId: 92, sourceNo: 'INV/26-27/0004', qty: 4, rate: 283.2, rateIncludesGst: true, godownId: 3, gstRate: 18, openQty: 4, freeQty: 0 }));
    expect(l.taxable).toBe(960);
    expect(returnLineValue({ qty: 2, rate: 41000, discountPct: 0, rateIncludesGst: false, gstRate: 18 })).toBe(82000);
    expect(overReturnable({ ...l, qty: 5 }, [{ ...l, qty: 5 }])).toBe(true);
  });

  it('refuses before the API: reason, over what is left, serials to tick, a typed rate of 0, a debit note date without its number', () => {
    const today = '2026-12-24';
    expect(returnProblem(ret([typed()], { noteReason: null }), today)).toBe('Choose the reason for the return.');
    expect(returnProblem(ret([typed()], { voucherDate: '2026-12-25' }), today)).toBe('A sales return cannot be on a future date.');
    const relay = { ...lineFromReturnable(LINES[1]), qty: 5 };
    expect(returnProblem(ret([relay]), today)).toBe('Line 1 returns 5 NOS of Compressor relay but INV/26-27/0004 has only 4 NOS left to return.');
    const ac = { ...lineFromReturnable(LINES[0]), serials: ['SAC15-T2601'] };
    expect(returnProblem(ret([ac]), today)).toBe('Tick one serial number for each piece of Split AC 1.5 ton (1 of 2).');
    expect(returnProblem(ret([typed({ rate: 0 })]), today)).toBe('Type the rate of Fan motor (above 0).');
    expect(returnProblem(ret([typed()], { partyRefDate: '2026-12-24' }), today)).toBe("Type the customer's debit note number with its date.");
    expect(returnProblem(ret([{ ...ac, serials: ['SAC15-T2601', 'SAC15-T2602'] }, typed()]), today)).toBeNull();
  });

  it('sends no charges, money received, salesman, ship-to or due date; auto bills send null', () => {
    const sent = returnToSave(ret([{ ...typed(), freeQty: 2 }, blankSalesItem()],
      { charges: [{ ledgerId: 4, amount: 10 } as any], dueDate: '2026-12-30', receivedAmount: 500, receivedLedgerId: 1, salesmanId: 2, shipToAddressId: 3 }));
    expect(sent.items.length).toBe(1);
    expect(sent.items[0].freeQty).toBe(0);
    expect(sent.charges).toEqual([]);
    expect(sent.dueDate).toBeNull();
    expect(sent.receivedAmount).toBe(0);
    expect(sent.receivedLedgerId).toBeNull();
    expect(sent.salesmanId).toBeNull();
    expect(sent.shipToAddressId).toBeNull();
    expect(sent.allocations).toBeNull();
  });

  it('reads the history with the reason and the customer debit note', () => {
    const h = returnHistory([
      { auditId: 1, version: 1, action: 'C', snapshot: JSON.stringify({ voucherNo: 'CN/0005', customer: 'Joseph Engineering Works', reason: 'Goods returned', debitNoteNo: 'JEW/DN/0012', items: [] }), changedByName: 'Leo', changedAt: '2026-12-24T10:00:00' },
      { auditId: 2, version: 2, action: 'X', snapshot: JSON.stringify({ reason: 'Entered by mistake' }), changedByName: 'Leo', changedAt: '2026-12-24T11:00:00' },
    ]);
    expect(h.changes.get(1)!.find(c => c.field === 'Debit note no')!.new).toBe('JEW/DN/0012');
    expect(h.changes.get(1)!.find(c => c.field === 'Customer')!.new).toBe('Joseph Engineering Works');
    expect(h.changes.get(2)).toEqual([{ field: 'Cancelled', old: '', new: 'Entered by mistake' }]);
  });
});

const NEW_INFO = { voucherTypeId: 7, locationId: 1, seriesId: 7, voucherDate: '2026-12-24T00:00:00', booksStart: '2026-04-01T00:00:00',
  series: [{ seriesId: 7, name: 'Main', method: 1, nextNo: 'CN/0006' }], narrations: [] };
const ROWS = [
  { voucherId: 67, voucherNo: 'CN/0005', voucherDate: '2026-12-24T00:00:00', amount: 97326, status: 1, partyLedgerId: 38, partyName: 'Joseph Engineering Works',
    partyRefNo: null, partyRefDate: null, narration: null, isReverseCharge: false, taxable: 82480, gst: 14846.4, sources: 'INV/26-27/0003', noteReason: 4, hasTyped: true },
];
const PARTY = { ledgerId: 38, name: 'Joseph Engineering Works', isBillWise: true, creditDays: 30, gstin: '33AAACJ4521K1ZT', stateCode: '33', creditLimit: null, creditLimitMode: 0,
  address: null, pin: null, balance: 68400, shipTo: [] };

describe('FinanceSalesReturnComponent', () => {
  const ok = (data: any, message = '') => of({ success: true, message, data });
  let api: any;
  let params: BehaviorSubject<any>;
  let confirm: any;

  const create = async (rights: any = { view: true, create: true, edit: true, delete: true }) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, salesReturn: rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceSalesReturnComponent],
      providers: [provideRouter([]), { provide: FinanceService, useValue: api }, { provide: DialogService, useValue: { confirm } },
        { provide: ActivatedRoute, useValue: { snapshot: { data: {} }, queryParamMap: params } }],
    });
    const fixture = TestBed.createComponent(FinanceSalesReturnComponent);
    fixture.detectChanges();
    await new Promise(r => setTimeout(r));
    fixture.detectChanges();
    return fixture;
  };
  const el = (f: any) => f.nativeElement as HTMLElement;
  const tick = () => new Promise(r => setTimeout(r, 10));

  beforeEach(() => {
    params = new BehaviorSubject(convertToParamMap({}));
    confirm = vi.fn(async () => true);
    api = {
      newSalesReturn: vi.fn(() => ok(NEW_INFO)),
      listSalesReturns: vi.fn(() => ok({ allCount: 1, total: 97326, rows: ROWS, hasMore: false })),
      salesReturnHistory: vi.fn(() => ok([])),
      salesParty: vi.fn(() => ok(PARTY)),
      salesReturnable: vi.fn(() => ok({ lines: LINES, serials: [{ voucherItemId: 91, serialNo: 'SAC15-T2601' }, { voucherItemId: 91, serialNo: 'SAC15-T2602' }] })),
      salesReturnOpenBills: vi.fn(() => ok({ ledgerId: 38, isBillWise: true, overdue: 0, bills: BILLS })),
      computeSalesReturn: vi.fn(() => ok(null)),
      listLedgers: vi.fn(() => ok({ rows: [
        { ledgerId: 38, name: 'Joseph Engineering Works', groupName: 'Sundry Debtors', groupId: 1, ledgerKind: 1, nature: 1, isSystem: false, isActive: true, balance: 68400 },
        { ledgerId: 45, name: 'Sales Accounts', groupName: 'Sales Accounts', groupId: 2, ledgerKind: 0, nature: 3, isSystem: true, isActive: true, balance: 0 },
      ], hasMore: false })),
      getGodowns: () => ok({ multipleGodowns: true, branches: [], godowns: [{ godownId: 3, locationId: 1, locationName: 'Koratty', name: 'Back store', kind: 1, isDefault: true, isSystem: false, isActive: true }] }),
      itemList: () => ok({ counts: {}, rows: [{ itemId: 6, kind: 1, name: 'Fan motor', code: 'FM-025', baseUnitId: 1, unitSymbol: 'NOS', isActive: true, gstText: '18%' }], total: 1 }),
      itemGet: (id: number) => ok({ item: { itemId: id, kind: 1, baseUnitId: 1, unitSymbol: 'NOS', salesRate: 850, units: [], trackSerial: id === 4, trackBatch: false, trackExpiry: false, maintainStock: true } }),
      itemStock: () => ok({ total: 12, rows: [] }),
      saveSalesReturn: vi.fn(() => ok({ voucherId: 68, voucherNo: 'CN/0006', needsConfirm: false, warnings: [] }, 'CN/0006 saved.')),
    };
  });

  it('lists the returns with the invoice, the reason and the GST', async () => {
    const f = await create();
    const text = el(f).textContent ?? '';
    expect(text).toContain('CN/0005');
    expect(text).toContain('INV/26-27/0003');
    expect(text).toContain('Damaged / short');
    expect(text).toContain('14,846.40');
  });

  it('without View it says so', async () => {
    const f = await create({ view: false });
    expect(el(f).textContent).toContain('You do not have View on Finance › Sales Return');
  });

  it('Return goods from an invoice (?party&invoice) fills the customer and only that invoice\'s lines; the customer strip shows the balance', async () => {
    params.next(convertToParamMap({ open: 'new', party: '38', invoice: '60' }));
    const f = await create();
    const c = f.componentInstance;
    await tick();
    f.detectChanges();
    const p = c.form()!;
    expect(p.partyLedgerId).toBe(38);
    expect(p.items.filter(i => i.itemId).map(i => i.sourceItemId)).toEqual([92]);
    expect(api.salesReturnable).toHaveBeenCalledWith(38, 0);
    expect(el(f).querySelector('.who .av')?.textContent?.trim()).toBe('JE');
    expect(el(f).querySelector('.sum-card .sum-big')).not.toBeNull();
  });

  it('an invoice line ticks only the serials sold on it; the save sends them, the reason and auto bills', async () => {
    params.next(convertToParamMap({ open: 'new', party: '38', invoice: '58' }));
    const f = await create();
    const c = f.componentInstance;
    await tick();
    const p = c.form()!;
    p.items = p.items.filter(i => i.sourceItemId === 91);
    c.cur.set(0);
    c.touch();
    expect(c.serialChoices()).toEqual(['SAC15-T2601', 'SAC15-T2602']);
    c.tickSerial('SAC15-T2601');
    c.onSave();
    await tick();
    expect(api.saveSalesReturn).not.toHaveBeenCalled();   // 1 of 2 ticked
    c.tickSerial('SAC15-T2602');
    c.onSave();
    await tick();
    expect(api.saveSalesReturn).toHaveBeenCalledTimes(1);
    const body = api.saveSalesReturn.mock.calls[0][0];
    expect(body.items[0].serials).toEqual(['SAC15-T2601', 'SAC15-T2602']);
    expect(body.allocations).toBeNull();
    expect(body.noteReason).toBe(1);
    expect(body.receivedAmount).toBe(0);
  });

  it('refuses a save without the reason', async () => {
    params.next(convertToParamMap({ open: 'new' }));
    const f = await create();
    const c = f.componentInstance;
    c.form()!.noteReason = null;
    c.onSave();
    expect(api.saveSalesReturn).not.toHaveBeenCalled();
  });
});
