import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { DialogService } from '../../Services/dialog-service';
import { FinanceDeliveryNoteComponent } from './finance-delivery-note-component';
import { blankDcItem, dcHistory, dcProblem, dcSerialsAt, dcStateName, dcToSave, dcTotals } from './dc-rules';
import { DcItem, DeliveryNote } from '../../Models/DeliveryNoteModels';
import { SalesItemInfo } from '../../Models/SalesInvoiceModels';

const line = (extra: Partial<DcItem> = {}): DcItem => ({ ...blankDcItem(), itemId: 5, itemName: 'Compressor relay', qty: 10, unitId: 1, rate: 240, ...extra });
const dc = (items: DcItem[], extra: Partial<DeliveryNote> = {}): DeliveryNote =>
  ({ voucherId: 0, voucherDate: '2026-12-24', partyLedgerId: 38, godownId: 1, amount: 0, status: 1, state: 1, items, ...extra });
const INFO: SalesItemInfo = {
  rate: 41000, source: 'Party', discountPct: null, rateIncludesGst: false, lastRate: null, lastInclGst: null, lastDate: null, lastNo: null,
  batches: [{ godownId: 1, godownName: 'Main', batchNo: null, expiryDate: null, qty: 3 }],
  serials: [{ serialNo: 'LG15IV2603120', godownId: 1, godownName: 'Main' }, { serialNo: 'LG15IV2603121', godownId: 1, godownName: 'Main' },
    { serialNo: 'LG15IV2603122', godownId: 1, godownName: 'Main' }, { serialNo: 'LG24B0101', godownId: 2, godownName: 'Back store' }],
};

describe('Delivery note rules', () => {
  it('refuses before the API: customer, godown, future date, batch, serials', () => {
    const today = '2026-12-24';
    expect(dcProblem(dc([line()], { partyLedgerId: null }), today)).toBe('Choose the customer.');
    expect(dcProblem(dc([line()], { godownId: null }), today)).toBe('Choose the godown the goods go from.');
    expect(dcProblem(dc([line()], { voucherDate: '2026-12-25' }), today)).toBe('A delivery note cannot be on a future date.');
    expect(dcProblem(dc([]), today)).toBe('Add at least one item.');
    expect(dcProblem(dc([line({ itemName: 'Copper pipe', trackBatch: true })]), today)).toBe('Choose the batch of Copper pipe.');
    expect(dcProblem(dc([line({ itemName: 'Split AC', qty: 2, trackSerial: true, serials: ['LG1'] })]), today)).toBe('Tick one serial number for each piece of Split AC (1 of 2).');
    // rate 0 is allowed on a challan
    expect(dcProblem(dc([line({ rate: 0 })]), today)).toBeNull();
  });
  it('the value has no GST; only used lines are sent; serials are those at the godown', () => {
    expect(dcTotals([line({ discountPct: 10 }), blankDcItem()])).toEqual({ lines: 1, qty: 10, value: 2160 });
    const sent = dcToSave(dc([line({ batchNo: ' B1 ', serials: ['A'], sourceItemId: 9 }), blankDcItem()]));
    expect(sent.items.length).toBe(1);
    expect(sent.items[0].batchNo).toBeNull();
    expect(sent.items[0].serials).toEqual([]);
    expect(sent.items[0].sourceItemId).toBeNull();
    expect(dcSerialsAt(INFO, 2)).toEqual(['LG24B0101']);
    expect(dcStateName(6)).toBe('Part invoiced');
  });
  it('a rate that includes GST stays marked on the save and in the history', () => {
    expect(dcToSave(dc([line({ rateIncludesGst: true })])).items[0].rateIncludesGst).toBe(true);
    expect(dcToSave(dc([line({ rateIncludesGst: null })])).items[0].rateIncludesGst).toBe(false);
    const h = dcHistory([{ auditId: 1, version: 1, action: 'C', changedByName: 'Leo', changedAt: '2026-12-24T10:00:00',
      snapshot: JSON.stringify({ items: [{ lineNum: 1, item: 'PVC Insulation Tape', qty: 2, unit: 'NOS', rate: 25, inclGst: true, amount: 50 }] }) }]);
    expect(h.changes.get(1)!.find(c => c.field === 'Line 1')!.new).toContain('25.00 incl. GST = 50.00');
  });
  it('the history shows the stock mode and a cancel reason', () => {
    const h = dcHistory([
      { auditId: 1, version: 1, action: 'C', snapshot: JSON.stringify({ voucherNo: 'DC/0001', customer: 'Joseph Engineering Works', stock: 'Challan only', vehicle: 'KL-64-C-2210', items: [] }), changedByName: 'Leo', changedAt: '2026-12-24T10:00:00' },
      { auditId: 2, version: 2, action: 'X', snapshot: JSON.stringify({ reason: 'Customer cancelled the order' }), changedByName: 'Leo', changedAt: '2026-12-24T11:00:00' },
    ]);
    expect(h.changes.get(1)!.find(c => c.field === 'Stock')!.new).toBe('Challan only');
    expect(h.changes.get(1)!.find(c => c.field === 'Vehicle')!.new).toBe('KL-64-C-2210');
    expect(h.changes.get(2)).toEqual([{ field: 'Cancelled', old: '', new: 'Customer cancelled the order' }]);
  });
});

const NEW_INFO = { voucherTypeId: 11, locationId: 1, seriesId: 1, voucherDate: '2026-12-24T00:00:00', booksStart: '2026-04-01T00:00:00',
  series: [{ seriesId: 1, name: 'Main', method: 1, nextNo: 'DC/26-27/0001' }], narrations: [], stockOut: false };
const ROWS = [
  { voucherId: 90, voucherNo: 'DC/26-27/0001', voucherDate: '2026-12-24T00:00:00', amount: 86350, status: 1, partyLedgerId: 38, partyName: 'Joseph Engineering Works',
    partyRefNo: 'JEW/PO/412', reference: 'KL-64-C-2210', narration: null, stockOut: true, state: 1, qty: 27 },
];
const PARTY = { ledgerId: 38, name: 'Joseph Engineering Works', isBillWise: true, creditDays: 30, gstin: '32AAEFJ4821K1Z6', stateCode: '32', creditLimit: null, creditLimitMode: 1,
  address: 'Market Road, Chalakudy', pin: '680307', balance: 68400, shipTo: [{ addressId: 3, label: 'Site', address: 'Mala, Thrissur', pin: '680732', stateCode: '32', gstin: null, isDefault: true }] };
const SAVED = { voucherId: 90, voucherNo: 'DC/26-27/0001', voucherDate: '2026-12-24T00:00:00', amount: 82000, status: 1, state: 6, stockOut: true, partyLedgerId: 38,
  partyName: 'Joseph Engineering Works', godownId: 1, godownName: 'Main', invoices: [{ voucherId: 61, voucherNo: 'INV/0012', voucherDate: '2026-12-24T00:00:00' }],
  items: [{ voucherItemId: 501, itemId: 4, itemName: 'Split AC 1.5 ton', godownId: 1, qty: 2, unitId: 1, unitSymbol: 'NOS', factor: 1, rate: 41000, discountPct: 0,
    taxable: 82000, amount: 82000, invoiced: 1, serials: ['LG15IV2603120', 'LG15IV2603121'] }] };

describe('FinanceDeliveryNoteComponent', () => {
  const ok = (data: any, message = '') => of({ success: true, message, data });
  let api: any;
  let params: BehaviorSubject<any>;

  const create = async (rights: any = { view: true, create: true, edit: true, delete: true }, invoice = true) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, deliveryNote: rights, salesInvoice: { view: true, create: invoice, edit: true, delete: true } });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceDeliveryNoteComponent],
      providers: [provideRouter([]), { provide: FinanceService, useValue: api }, { provide: DialogService, useValue: { confirm: vi.fn(async () => true) } },
        { provide: ActivatedRoute, useValue: { snapshot: { data: {} }, queryParamMap: params } }],
    });
    const fixture = TestBed.createComponent(FinanceDeliveryNoteComponent);
    fixture.detectChanges();
    await new Promise(r => setTimeout(r));
    fixture.detectChanges();
    return fixture;
  };
  const el = (f: any) => f.nativeElement as HTMLElement;
  const tick = () => new Promise(r => setTimeout(r, 10));

  beforeEach(() => {
    params = new BehaviorSubject(convertToParamMap({}));
    api = {
      newDeliveryNote: vi.fn(() => ok(NEW_INFO)),
      listDeliveryNotes: vi.fn(() => ok({ counts: { notInvoicedCount: 1, partCount: 0, invoicedCount: 0, allCount: 1 }, rows: ROWS, hasMore: false })),
      deliveryNoteHistory: vi.fn(() => ok([])),
      dcPending: vi.fn(() => ok({ count: 1, value: 2400 })),
      salesInvoiceSalesmen: vi.fn(() => ok([{ salesmanId: 2, name: 'Rahul Menon', code: 'RM' }])),
      salesParty: vi.fn(() => ok(PARTY)),
      salesItemInfo: vi.fn(() => ok(INFO)),
      listLedgers: vi.fn(() => ok({ rows: [
        { ledgerId: 38, name: 'Joseph Engineering Works', groupName: 'Sundry Debtors', groupId: 1, ledgerKind: 1, nature: 1, isSystem: false, isActive: true, balance: 68400 },
      ], hasMore: false })),
      getGodowns: () => ok({ multipleGodowns: true, branches: [], godowns: [{ godownId: 1, locationId: 1, locationName: 'Koratty', name: 'Main', kind: 1, isDefault: true, isSystem: false, isActive: true }] }),
      itemList: () => ok({ counts: {}, rows: [{ itemId: 4, kind: 1, name: 'Split AC 1.5 ton', code: 'SAC-15', baseUnitId: 1, unitSymbol: 'NOS', isActive: true }], total: 1 }),
      itemGet: (id: number) => ok({ item: { itemId: id, kind: 1, baseUnitId: 1, unitSymbol: 'NOS', units: [], trackSerial: true, trackBatch: false, trackExpiry: false, maintainStock: true } }),
      getDeliveryNote: vi.fn(() => ok(SAVED)),
      saveDeliveryNote: vi.fn(() => ok({ voucherId: 90, voucherNo: 'DC/26-27/0001', stockOut: false, warnings: [] }, 'DC/26-27/0001 saved.')),
    };
  });

  it('lists the DCs with the customer order, vehicle, stock mode and status', async () => {
    const f = await create();
    const text = el(f).textContent ?? '';
    expect(text).toContain('DC/26-27/0001');
    expect(text).toContain('KL-64-C-2210');
    expect(text).toContain('Out');
    expect(text).toContain('Not invoiced');
    f.componentInstance.setChip(1);
    expect(api.listDeliveryNotes.mock.calls.at(-1)[0].chip).toBe(1);
  });

  it('without View it says so', async () => {
    const f = await create({ view: false });
    expect(el(f).textContent).toContain('You do not have View on Finance › Delivery Note');
  });

  it('a new DC follows the setting: Invoice = a challan only', async () => {
    params.next(convertToParamMap({ open: 'new' }));
    const f = await create();
    f.detectChanges();
    expect(f.componentInstance.stockOut()).toBe(false);
    expect(el(f).textContent).toContain('Stock reduces on Invoice');
  });

  it('picking the customer takes the ship-to; an item takes the party rate; serials are ticked from stock; save sends the lines', async () => {
    params.next(convertToParamMap({ open: 'new' }));
    const f = await create();
    const c = f.componentInstance;
    c.pickCustomer(c.customers()[0]);
    await tick();
    expect(c.form()!.shipToAddressId).toBe(3);
    expect(c.pending()).toEqual({ count: 1, value: 2400 });
    c.pickItem(0, c.items()[0]);
    await tick();
    const l = c.form()!.items[0];
    expect(l.rate).toBe(41000);
    expect(l.rateSource).toBe('Party');
    l.qty = 2;
    c.cur.set(0);
    c.lineChanged();
    expect(c.serialChoices()).toEqual(['LG15IV2603120', 'LG15IV2603121', 'LG15IV2603122']);
    c.tickSerial('LG15IV2603120');
    c.tickSerial('LG15IV2603121');
    c.onSave();
    expect(api.saveDeliveryNote).toHaveBeenCalled();
    const body = api.saveDeliveryNote.mock.calls[0][0];
    expect(body.items.length).toBe(1);
    expect(body.items[0].serials).toEqual(['LG15IV2603120', 'LG15IV2603121']);
    expect(body.amount).toBe(0);
  });

  it('a part invoiced DC is read only, shows its invoice and offers Make invoice', async () => {
    params.next(convertToParamMap({ open: '90' }));
    const f = await create();
    const c = f.componentInstance;
    f.detectChanges();
    const text = el(f).textContent ?? '';
    expect(text).toContain('INV/0012');
    expect(text).toContain('Stock out');
    expect(c.canEdit()).toBe(false);
    expect(c.canCancel()).toBe(false);
    expect(c.invoiceable()).toBe(true);
    const nav = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    c.makeInvoice();
    expect(nav).toHaveBeenCalledWith(['/finance/vouchers/sales-invoice'], { queryParams: { open: 'new', party: 38, dc: 90 } });
  });

  it('without Create on Sales Invoice there is no Make invoice', async () => {
    params.next(convertToParamMap({ open: '90' }));
    const f = await create(undefined, false);
    expect(f.componentInstance.invoiceable()).toBe(false);
  });

  it('issue 16: on a phone one line is open as a form, the others are cards', async () => {
    const real = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes('600px'), media: q, addEventListener() {}, removeEventListener() {} })) as any;
    try {
      params.next(convertToParamMap({ open: 'new' }));
      const f = await create();
      const c = f.componentInstance;
      const one = { ...blankDcItem(), itemId: 5, itemName: 'Compressor relay', qty: 2, unitId: 1, unitSymbol: 'NOS', rate: 260 };
      c.form()!.items = [one, { ...one, itemName: 'Split AC' }, blankDcItem()];
      c.touch();
      f.detectChanges();
      expect(el(f).querySelectorAll('.pl-o').length).toBe(1);
      expect(el(f).querySelector('.pl-o')!.textContent).toContain('Rate includes GST');
      expect(el(f).querySelectorAll('.pl-c').length).toBe(1);
      expect(el(f).querySelector('.pl-c')!.textContent).toContain('2 · Split AC');
      (el(f).querySelector('.pl-add') as HTMLButtonElement).click(); f.detectChanges();
      expect(el(f).querySelector('.pl-o')!.textContent).toContain('Line 3');
    } finally { window.matchMedia = real; }
  });
});
