import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { DialogService } from '../../Services/dialog-service';
import { FinanceSalesInvoiceComponent } from './finance-sales-invoice-component';
import { batchQty, blankSalesItem, lineFromDc, payState, rateOf, salesHistory, salesProblem, salesToSave, serialsAt, upiPayLink } from './sales-invoice-rules';
import { SalesInvoice, SalesItem, SalesItemInfo } from '../../Models/SalesInvoiceModels';

const line = (extra: Partial<SalesItem> = {}): SalesItem => ({ ...blankSalesItem(), itemId: 5, itemName: 'Compressor relay', qty: 10, unitId: 1, rate: 260, ...extra });
const inv = (items: SalesItem[], extra: Partial<SalesInvoice> = {}): SalesInvoice =>
  ({ voucherId: 0, voucherDate: '2026-12-24', partyLedgerId: 38, godownId: 1, amount: 0, status: 1, receivedAmount: 0, items, charges: [], ...extra });
const INFO: SalesItemInfo = {
  rate: 45000, source: 'Item', discountPct: null, rateIncludesGst: false, lastRate: 44500, lastInclGst: false, lastDate: '2026-11-02T00:00:00', lastNo: 'INV/0004',
  batches: [{ godownId: 1, godownName: 'Main', batchNo: null, expiryDate: null, qty: 5 }, { godownId: 2, godownName: 'Back store', batchNo: 'R32-2512', expiryDate: null, qty: 18 }],
  serials: [{ serialNo: 'LG15IV2612201', godownId: 1, godownName: 'Main' }, { serialNo: 'LG15IV2612202', godownId: 1, godownName: 'Main' }, { serialNo: 'LG24B0101', godownId: 2, godownName: 'Back store' }],
};

describe('Sales invoice rules', () => {
  it('the UPI QR carries the payee, name, amount left and the invoice number', () => {
    expect(upiPayLink('zelova@federal', 'Zelova Technologies', 50536, 'INV/26-27/0001'))
      .toBe('upi://pay?pa=zelova%40federal&pn=Zelova%20Technologies&am=50536.00&cu=INR&tn=INV%2F26-27%2F0001');
    expect(upiPayLink(' zelova@federal ', null, 10.5, null)).toBe('upi://pay?pa=zelova%40federal&am=10.50&cu=INR');
  });
  it('the rate is per base unit times the unit factor; batches and serials are those at the godown', () => {
    expect(rateOf(INFO, 1)).toBe(45000);
    expect(rateOf({ ...INFO, rate: 13 }, 15)).toBe(195);
    expect(rateOf({ ...INFO, rate: null }, 1)).toBe(0);
    expect(batchQty(INFO, 2, 'R32-2512')).toBe(18);
    expect(batchQty(INFO, 1, 'R32-2512')).toBe(0);
    expect(batchQty(INFO, null, 'R32-2512')).toBeNull();
    expect(serialsAt(INFO, 1)).toEqual(['LG15IV2612201', 'LG15IV2612202']);
  });

  it('refuses before the API: customer, rate, serials, batch, received now', () => {
    const today = '2026-12-24';
    expect(salesProblem(inv([line()], { partyLedgerId: null }), today, 0)).toBe('Choose the customer.');
    expect(salesProblem(inv([line()], { voucherDate: '2026-12-25' }), today, 0)).toBe('An invoice cannot be on a future date.');
    expect(salesProblem(inv([line({ rate: 0 })]), today, 0)).toBe('Line 1 rate 0.00: type the selling rate of Compressor relay.');
    expect(salesProblem(inv([line({ itemName: 'Split AC', qty: 2, trackSerial: true, serials: ['LG1'] })]), today, 0)).toBe('Tick one serial number for each piece of Split AC (1 of 2).');
    expect(salesProblem(inv([line({ itemName: 'Copper pipe', trackBatch: true })]), today, 0)).toBe('Choose the batch of Copper pipe.');
    // a service keeps no stock: no batch or serial asked
    expect(salesProblem(inv([line({ itemKind: 2, trackSerial: true })]), today, 0)).toBeNull();
    expect(salesProblem(inv([line()], { receivedAmount: 100 }), today, 3068)).toBe('Received now: choose the cash or bank ledger it went into.');
    expect(salesProblem(inv([line()], { receivedAmount: 4000, receivedLedgerId: 1 }), today, 3068)).toBe('Received now (4,000.00) is more than the invoice amount (3,068.00).');
    expect(salesProblem(inv([line()], { receivedAmount: 3068, receivedLedgerId: 1 }), today, 3068)).toBeNull();
  });

  it('sends only the used lines; no money now sends no receipt ledger', () => {
    const sent = salesToSave(inv([line({ batchNo: ' X ', serials: ['A'] }), blankSalesItem()], { receivedAmount: 0, receivedLedgerId: 1, receivedInstrument: 5, receivedRef: 'U1',
      charges: [{ ledgerId: 41, amount: 800.004, addToCost: true }] }));
    expect(sent.items.length).toBe(1);
    expect(sent.items[0].batchNo).toBeNull();
    expect(sent.items[0].serials).toEqual([]);
    expect(sent.receivedLedgerId).toBeNull();
    expect(sent.receivedInstrument).toBeNull();
    expect(sent.charges[0]).toEqual(expect.objectContaining({ amount: 800, addToCost: false }));
  });

  it('paid, part paid, to receive; the history shows the money received', () => {
    expect(payState(100, 0)).toBe('paid');
    expect(payState(100, 40)).toBe('part');
    expect(payState(100, 100)).toBe('open');
    expect(payState(100, null)).toBeNull();
    const h = salesHistory([
      { auditId: 1, version: 1, action: 'C', snapshot: JSON.stringify({ voucherNo: 'INV/0012', customer: 'Joseph Engineering Works', received: { receipt: 'RV/0031', amount: 50000, ledger: 'Federal Bank' }, items: [] }), changedByName: 'Leo', changedAt: '2026-12-24T10:00:00' },
      { auditId: 2, version: 2, action: 'X', snapshot: JSON.stringify({ reason: 'Wrong customer' }), changedByName: 'Leo', changedAt: '2026-12-24T11:00:00' },
    ]);
    expect(h.changes.get(2)).toEqual([{ field: 'Cancelled', old: '', new: 'Wrong customer' }]);
    expect(h.changes.get(1)!.find(c => c.field === 'Received now')!.new).toBe('50,000.00 · Federal Bank · RV/0031');
  });
});

const NEW_INFO = { voucherTypeId: 1, locationId: 1, seriesId: 1, voucherDate: '2026-12-24T00:00:00', booksStart: '2026-04-01T00:00:00',
  series: [{ seriesId: 1, name: 'Main', method: 1, nextNo: 'INV/0012' }, { seriesId: 7, name: 'Counter', method: 1, nextNo: 'CS/0001' }], narrations: [] };
const ROWS = [
  { voucherId: 60, voucherNo: 'INV/0011', voucherDate: '2026-12-24T00:00:00', amount: 125360, status: 1, partyLedgerId: 38, partyName: 'Joseph Engineering Works',
    partyGstin: '32AAEFJ4821K1Z6', seriesId: 1, seriesName: 'Main', salesmanName: 'Rahul Menon', narration: null, taxable: 98610, gst: 26749.8, toReceive: 75360, receivedNow: 50000 },
];
const PARTY = { ledgerId: 38, name: 'Joseph Engineering Works', isBillWise: true, creditDays: 30, gstin: '32AAEFJ4821K1Z6', stateCode: '32', creditLimit: 150000, creditLimitMode: 1,
  address: 'Market Road, Chalakudy', pin: '680307', balance: 68400, shipTo: [{ addressId: 3, label: 'Site', address: 'Mala, Thrissur', pin: '680732', stateCode: '32', gstin: null, isDefault: true }] };

const DC_LINES = [
  { voucherItemId: 501, sourceId: 90, sourceNo: 'DC/0001', sourceDate: '2026-12-24T00:00:00', stockOut: true, lineNum: 1, itemId: 4, itemName: 'Split AC 1.5 ton', itemCode: 'SAC-15',
    itemKind: 1, hsnCode: '8415', trackBatch: false, trackSerial: true, trackExpiry: false, maintainStock: true, godownId: 2, godownName: 'Back store', qty: 2, unitId: 1,
    unitSymbol: 'NOS', decimals: 0, factor: 1, rate: 41000, discountPct: 0, batchNo: null, openQty: 2, serials: ['LG15IV2603120', 'LG15IV2603121'] },
  { voucherItemId: 502, sourceId: 91, sourceNo: 'DC/0002', sourceDate: '2026-12-24T00:00:00', stockOut: false, lineNum: 1, itemId: 5, itemName: 'Compressor relay', itemCode: 'CR-220',
    itemKind: 1, hsnCode: '8536', trackBatch: false, trackSerial: false, trackExpiry: false, maintainStock: true, godownId: 1, godownName: 'Main', qty: 10, unitId: 1,
    unitSymbol: 'NOS', decimals: 0, factor: 1, rate: 240, discountPct: 0, batchNo: null, openQty: 6, serials: [] },
];

describe('Sales invoice lines from a delivery note', () => {
  it('a DC line keeps its godown, unit and rate without GST; all its serials when all that is left is taken; not more than is left', () => {
    const l = lineFromDc(DC_LINES[0] as any);
    expect(l).toEqual(expect.objectContaining({ sourceItemId: 501, sourceNo: 'DC/0001', godownId: 2, qty: 2, rate: 41000, rateIncludesGst: false, sourceStockOut: true, amount: 82000 }));
    expect(l.serials).toEqual(['LG15IV2603120', 'LG15IV2603121']);
    expect(lineFromDc({ ...DC_LINES[1], rateIncludesGst: true } as any).rateIncludesGst).toBe(true);
    const r = lineFromDc(DC_LINES[1] as any);
    r.qty = 7;
    expect(salesProblem(inv([r]), '2026-12-24', 0)).toBe('Compressor relay: 7 is more than is left on DC/0002 (6).');
    r.qty = 6;
    expect(salesProblem(inv([r]), '2026-12-24', 0)).toBeNull();
  });
});

describe('FinanceSalesInvoiceComponent', () => {
  const ok = (data: any, message = '') => of({ success: true, message, data });
  let api: any;
  let params: BehaviorSubject<any>;
  let confirm: any;

  const create = async (rights: any = { view: true, create: true, edit: true, delete: true }) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, salesInvoice: rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceSalesInvoiceComponent],
      providers: [provideRouter([]), { provide: FinanceService, useValue: api }, { provide: DialogService, useValue: { confirm } },
        { provide: ActivatedRoute, useValue: { snapshot: { data: {} }, queryParamMap: params } }],
    });
    const fixture = TestBed.createComponent(FinanceSalesInvoiceComponent);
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
      newSalesInvoice: vi.fn(() => ok(NEW_INFO)),
      listSalesInvoices: vi.fn(() => ok({ allCount: 1, total: 125360, rows: ROWS, hasMore: false })),
      salesInvoiceHistory: vi.fn(() => ok([])),
      salesInvoiceProjects: vi.fn(() => ok([])),
      salesInvoiceSalesmen: vi.fn(() => ok([{ salesmanId: 2, name: 'Rahul Menon', code: 'RM' }])),
      salesParty: vi.fn(() => ok(PARTY)),
      salesItemInfo: vi.fn(() => ok(INFO)),
      salesDcLines: vi.fn(() => ok([])),
      computeSalesInvoice: vi.fn(() => ok(null)),
      listLedgers: vi.fn(() => ok({ rows: [
        { ledgerId: 38, name: 'Joseph Engineering Works', groupName: 'Sundry Debtors', groupId: 1, ledgerKind: 1, nature: 1, isSystem: false, isActive: true, balance: 68400 },
        { ledgerId: 45, name: 'Freight Outward', groupName: 'Direct Incomes', groupId: 2, ledgerKind: 0, nature: 3, isSystem: false, isActive: true, balance: 0 },
        { ledgerId: 41, name: 'Courier Charges', groupName: 'Direct Expenses', groupId: 3, ledgerKind: 0, nature: 4, isSystem: false, isActive: true, balance: 0 },
        { ledgerId: 1, name: 'Main Cash', groupName: 'Cash-in-hand', groupId: 4, ledgerKind: 3, nature: 1, isSystem: true, isActive: true, balance: 0 },
        { ledgerId: 28, name: 'Federal Bank', groupName: 'Bank Accounts', groupId: 5, ledgerKind: 2, nature: 1, isSystem: false, isActive: true, balance: 0 },
      ], hasMore: false })),
      getGodowns: () => ok({ multipleGodowns: true, branches: [], godowns: [{ godownId: 1, locationId: 1, locationName: 'Koratty', name: 'Main', kind: 1, isDefault: true, isSystem: false, isActive: true }] }),
      itemList: () => ok({ counts: {}, rows: [{ itemId: 4, kind: 1, name: 'Split AC 1.5 ton', code: 'SAC-15', baseUnitId: 1, unitSymbol: 'NOS', isActive: true, gstText: '28%' }], total: 1 }),
      itemGet: (id: number) => ok({ item: { itemId: id, kind: 1, baseUnitId: 1, unitSymbol: 'NOS', salesRate: 45000, units: [], trackSerial: id === 4, trackBatch: false, trackExpiry: false, maintainStock: true } }),
      saveSalesInvoice: vi.fn(() => ok({ voucherId: 61, voucherNo: 'INV/0012', receiptNo: null, needsConfirm: false, warnings: [] }, 'INV/0012 saved.')),
    };
  });

  it('lists the invoices with the salesman, what is left to receive and the status; series chips filter', async () => {
    const f = await create();
    const text = el(f).textContent ?? '';
    expect(text).toContain('INV/0011');
    expect(text).toContain('Rahul Menon');
    expect(text).toContain('75,360.00');
    expect(text).toContain('Part paid');
    f.componentInstance.setSeriesFilter(7);
    expect(api.listSalesInvoices.mock.calls.at(-1)[0].seriesId).toBe(7);
  });

  it('the fresh layout: Back in the toolbar, the customer strip, the summary with words, the Received now switch', async () => {
    params.next(convertToParamMap({ open: 'new' }));
    const f = await create();
    const c = f.componentInstance;
    expect(el(f).querySelector('.link.back')).toBeNull();
    expect(el(f).querySelector('[data-tb="back"]')).not.toBeNull();
    c.pickCustomer(c.customers()[0]);
    await tick();
    f.detectChanges();
    expect(el(f).querySelector('.who .av')?.textContent?.trim()).toBe('JE');
    expect(el(f).querySelector('.sum-card .sum-big')).not.toBeNull();
    expect(c.initials('Joseph Engineering Works')).toBe('JE');
    expect(c.initials('  abc ')).toBe('A');
    expect(c.initials('')).toBe('?');
    expect(c.creditPct(68000, 100000)).toBe(68);
    expect(c.creditPct(150000, 100000)).toBe(100);
    expect(c.creditPct(-5000, 100000)).toBe(0);
    // the switch: on opens Received now with the cash ledger; off takes the money out
    c.toggleReceived();
    expect(c.showReceived()).toBe(true);
    expect(c.form()!.receivedLedgerId).toBe(1);
    c.form()!.receivedAmount = 500;
    c.touch();
    c.toggleReceived();
    expect(c.showReceived()).toBe(false);
    expect(c.form()!.receivedAmount).toBe(0);
  });

  it('Back (Alt+←) goes to the list', async () => {
    params.next(convertToParamMap({ open: 'new' }));
    const f = await create();
    const spy = vi.spyOn(f.componentInstance, 'backToList').mockResolvedValue();
    (el(f).querySelector('[data-tb="back"]') as HTMLButtonElement).click();
    expect(spy).toHaveBeenCalled();
  });

  it('without View it says so', async () => {
    const f = await create({ view: false });
    expect(el(f).textContent).toContain('You do not have View on Finance › Sales Invoice');
  });

  it('customers, income ledgers and cash/bank are the choices; picking the customer takes the default ship-to', async () => {
    params.next(convertToParamMap({ open: 'new' }));
    const f = await create();
    const c = f.componentInstance;
    expect(c.customers().map(l => l.ledgerId)).toEqual([38]);
    expect(c.incomeLedgers().map(l => l.ledgerId)).toEqual([45]);
    expect(c.cashBank().map(l => l.ledgerId)).toEqual([1, 28]);
    c.pickCustomer(c.customers()[0]);
    await tick();
    expect(api.salesParty).toHaveBeenCalledWith(38, 0);
    expect(c.form()!.shipToAddressId).toBe(3);
    expect(c.form()!.shipTo).toBe('Site · Mala, Thrissur · 680732');
  });

  it('picking an item takes the sale rate; serials are ticked from those in stock at the godown', async () => {
    params.next(convertToParamMap({ open: 'new' }));
    const f = await create();
    const c = f.componentInstance;
    c.pickCustomer(c.customers()[0]);
    c.pickItem(0, c.items()[0]);
    await tick();
    const l = c.form()!.items[0];
    expect(l.rate).toBe(45000);
    expect(l.rateSource).toBe('Item');
    l.qty = 2;
    c.cur.set(0);
    c.touch();
    expect(c.serialChoices()).toEqual(['LG15IV2612201', 'LG15IV2612202']);
    c.tickSerial('LG15IV2612201');
    c.tickSerial('LG15IV2612202');
    expect(l.serials.length).toBe(2);
    expect(c.itemPanel()!.lastRate).toBe(44500);
  });

  it('a credit warning asks, then saves with the confirmation', async () => {
    params.next(convertToParamMap({ open: 'new' }));
    const f = await create();
    const c = f.componentInstance;
    c.pickCustomer(c.customers()[0]);
    c.pickItem(0, c.items()[0]);
    await tick();
    const l = c.form()!.items[0];
    l.qty = 1; l.serials = ['LG15IV2612201'];
    api.saveSalesInvoice = vi.fn()
      .mockReturnValueOnce(of({ success: false, message: 'Joseph Engineering Works goes over the credit limit of 1,50,000.00 by 8,600.00. Save anyway?', data: { voucherId: 0, voucherNo: null, receiptNo: null, needsConfirm: true, warnings: [] } }))
      .mockReturnValueOnce(ok({ voucherId: 61, voucherNo: 'INV/0012', receiptNo: null, needsConfirm: false, warnings: [] }, 'INV/0012 saved.'));
    c.onSave();
    await tick();
    expect(confirm).toHaveBeenCalled();
    expect(api.saveSalesInvoice).toHaveBeenCalledTimes(2);
    expect(api.saveSalesInvoice.mock.calls[0][0].confirmCredit).toBe(false);
    expect(api.saveSalesInvoice.mock.calls[1][0].confirmCredit).toBe(true);
  });

  it('Received now (Alt+R) starts with the cash ledger; a bank ledger takes UPI', async () => {
    params.next(convertToParamMap({ open: 'new' }));
    const f = await create();
    const c = f.componentInstance;
    c.openReceived();
    expect(c.form()!.receivedLedgerId).toBe(1);
    expect(c.receivedIsBank()).toBe(false);
    c.setReceivedLedger(28);
    expect(c.form()!.receivedInstrument).toBe(5);
    c.setReceivedLedger(1);
    expect(c.form()!.receivedInstrument).toBeNull();
  });

  it('a saved invoice with money received shows its receipt and cannot be cancelled while other receipts settle it', async () => {
    api.getSalesInvoice = vi.fn(() => ok({ voucherId: 60, voucherNo: 'INV/0011', voucherDate: '2026-12-24T00:00:00', amount: 125360, status: 1, partyLedgerId: 38,
      partyName: 'Joseph Engineering Works', godownId: 1, receiptId: 70, receiptNo: 'RV/0031', receivedAmount: 50000, receivedLedgerId: 28, receivedLedgerName: 'Federal Bank',
      receivedInstrument: 5, receivedRef: '436512998801', settled: 10000, items: [], charges: [] }));
    params.next(convertToParamMap({ open: '60' }));
    const f = await create();
    const c = f.componentInstance;
    f.detectChanges();
    const text = el(f).textContent ?? '';
    expect(text).toContain('RV/0031');
    expect(text).toContain('UPI');
    expect(c.toReceive()).toBe(65360);
    expect(c.canCancel()).toBe(false);
    expect(c.canEdit()).toBe(true);
  });

  it('an invoice with returns shows Part returned and its returns, cannot be changed or cancelled; Return goods (Alt+U) opens a new return', async () => {
    api.getSalesInvoice = vi.fn(() => ok({ voucherId: 60, voucherNo: 'INV/0011', voucherDate: '2026-12-24T00:00:00', amount: 3115, status: 1, partyLedgerId: 38,
      partyName: 'Joseph Engineering Works', godownId: 1, receivedAmount: 0, settled: 0, items: [], charges: [],
      returns: [{ voucherId: 67, voucherNo: 'CN/0005', voucherDate: '2026-12-24T00:00:00', amount: 566.4 }] }));
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, salesInvoice: { view: true, create: true, edit: true, delete: true }, salesReturn: { view: true, create: true } });
    params.next(convertToParamMap({ open: '60' }));
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceSalesInvoiceComponent],
      providers: [provideRouter([]), { provide: FinanceService, useValue: api }, { provide: DialogService, useValue: { confirm } },
        { provide: ActivatedRoute, useValue: { snapshot: { data: {} }, queryParamMap: params } }],
    });
    const f = TestBed.createComponent(FinanceSalesInvoiceComponent);
    f.detectChanges();
    await tick();
    f.detectChanges();
    const c = f.componentInstance;
    const text = el(f).textContent ?? '';
    expect(text).toContain('Part returned');
    expect(text).toContain('CN/0005');
    expect(c.canEdit()).toBe(false);
    expect(c.canCancel()).toBe(false);
    expect(c.canReturnGoods()).toBe(true);
    const nav = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    c.returnGoods();
    expect(nav).toHaveBeenCalledWith(['/finance/vouchers/sales-return'], { queryParams: { open: 'new', party: 38, invoice: 60 } });
  });

  it('Make invoice from a DC (?party&dc) brings the customer and the lines of that DC; Alt+O offers the rest', async () => {
    api.salesDcLines = vi.fn(() => ok(DC_LINES));
    params.next(convertToParamMap({ open: 'new', party: '38', dc: '90' }));
    const f = await create();
    const c = f.componentInstance;
    await tick();
    expect(c.form()!.partyLedgerId).toBe(38);
    const used = c.form()!.items.filter(i => i.itemId);
    expect(used.map(i => i.sourceItemId)).toEqual([501]);
    expect(c.freeDcLines().map(o => o.voucherItemId)).toEqual([502]);
    // the serial choices of a DC line are the DC's serial numbers
    c.cur.set(0);
    c.touch();
    expect(c.serialChoices()).toEqual(['LG15IV2603120', 'LG15IV2603121']);
    c.openDcPick();
    expect(c.dcPick()).toBe(true);
    c.addTickedDc();
    expect(c.form()!.items.filter(i => i.itemId).map(i => i.sourceItemId)).toEqual([501, 502]);
  });

  it('Project: the box shows only when the branch has projects, the customer\'s first', async () => {
    params.next(convertToParamMap({ open: 'new' }));
    let f = await create();
    expect(el(f).querySelector('[name=partyRefNo]')).not.toBeNull();
    expect(el(f).querySelector('[name=finProjectId]')).toBeNull();
    api.salesInvoiceProjects = vi.fn(() => ok([{ finProjectId: 3, name: 'ABC Hospital AMC', costCentre: 'Service', customerLedgerId: 9 }, { finProjectId: 4, name: 'Joseph site', costCentre: 'Projects', customerLedgerId: 38 }]));
    f = await create();
    const box = () => el(f).querySelector('[name=finProjectId]') as HTMLSelectElement;
    expect([...box().options].map(o => o.text.trim())).toEqual(['—', 'ABC Hospital AMC · Service', 'Joseph site · Projects']);
    f.componentInstance.form()!.partyLedgerId = 38; f.componentInstance.touch(); f.detectChanges();
    expect(f.componentInstance.projectList().map(p => p.finProjectId)).toEqual([4, 3]);
    f.componentInstance.form()!.finProjectId = 8; f.componentInstance.form()!.projectName = 'Closed one'; f.componentInstance.touch();
    expect(f.componentInstance.projectList().map(p => p.name)).toContain('Closed one');       // a closed project already on it stays
    const h = salesHistory([{ auditId: 1, version: 1, action: 'C', snapshot: JSON.stringify({ project: 'ABC Hospital AMC', items: [] }), changedByName: 'Leo', changedAt: '2026-12-24T10:00:00' }]);
    expect(h.changes.get(1)!.find(c => c.field === 'Project')!.new).toBe('ABC Hospital AMC');
  });

  it('issue 6: a line whose HSN has two rates gets a box, the save is refused until a rate is chosen, and the rate is sent', async () => {
    api.computeSalesInvoice = vi.fn((b: any) => ok({ items: b.items.map((i: any) => ({ ...i, gstRates: [{ rate: 5, text: 'as described', isVerified: true }, { rate: 18, text: '', isVerified: false }], gstRate: i.gstRateChoice ?? null, taxable: 0, amount: 0 })), warnings: [], problems: [], postings: [], hsn: [], total: 0 }));
    params.next(convertToParamMap({ open: 'new' }));
    const f = await create();
    const c = f.componentInstance;
    c.form()!.partyLedgerId = 38;
    c.form()!.items = [line({ itemName: 'Knitted jacket', hsnCode: '6109', qty: 1, rate: 3200 }), blankSalesItem()];
    c.changed();
    await new Promise(r => setTimeout(r, 400));
    f.detectChanges();
    expect(el(f).querySelector('.c-g button.need')?.textContent).toContain('Choose');
    expect(el(f).textContent).toContain('5% / 18%');
    c.onSave();
    expect(api.saveSalesInvoice).not.toHaveBeenCalled();
    c.chooseRate(c.form()!.items[0], 5);
    c.onSave();
    expect(api.saveSalesInvoice.mock.calls[0][0].items[0].gstRateChoice).toBe(5);
  });

  it('issue 16: on a phone one line is open as a form, the others are cards; Add line opens the empty one', async () => {
    const real = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes('600px'), media: q, addEventListener() {}, removeEventListener() {} })) as any;
    try {
      params.next(convertToParamMap({ open: 'new' }));
      const f = await create();
      const c = f.componentInstance;
      c.form()!.items = [line({ itemName: 'Cassette AC', unitSymbol: 'NOS' }), line({ itemName: 'Relay' }), blankSalesItem()];
      c.focusLine(1);
      c.touch();
      f.detectChanges();
      expect(el(f).querySelector('table.si:not(.chg)')).toBeNull();
      expect(el(f).querySelectorAll('.pl-o').length).toBe(1);
      expect(el(f).querySelector('.pl-o')!.textContent).toContain('Line 2');
      const card = el(f).querySelector('.pl-c') as HTMLButtonElement;
      expect(card.textContent).toContain('1 · Cassette AC');
      card.click(); f.detectChanges();
      expect(el(f).querySelector('.pl-o')!.textContent).toContain('Line 1');
      (el(f).querySelector('.pl-add') as HTMLButtonElement).click(); f.detectChanges();
      expect(el(f).querySelector('.pl-o')!.textContent).toContain('Line 3');
      expect(el(f).querySelector('.pl-add')).toBeNull();
      expect(el(f).querySelector('.sticky-tot button')?.textContent).toContain('Save');
    } finally { window.matchMedia = real; }
  });
});
