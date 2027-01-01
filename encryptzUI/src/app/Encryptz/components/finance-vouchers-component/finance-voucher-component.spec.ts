import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { FinanceVoucherComponent } from './finance-voucher-component';

const LEDGERS = [
  { ledgerId: 28, name: 'Federal Bank — Current A/c', groupName: 'Bank Accounts', groupId: 1, ledgerKind: 2, nature: 1, isSystem: false, isActive: true, balance: 185000, trackBy: 0 },
  { ledgerId: 30, name: 'Advance to Contractors', groupName: 'Loans & Advances (Asset)', groupId: 2, ledgerKind: 0, nature: 1, isSystem: false, isActive: true, balance: 60500, trackBy: 2 },
  { ledgerId: 5, name: 'Discount Allowed', groupName: 'Indirect Expenses', groupId: 3, ledgerKind: 0, nature: 4, isSystem: true, isActive: true, balance: 0, trackBy: 0 },
  { ledgerId: 40, name: 'Old Ledger', groupName: 'Indirect Expenses', groupId: 3, ledgerKind: 0, nature: 4, isSystem: false, isActive: false, balance: 0, trackBy: 0 },
];
const STRUCTURE = {
  branches: [{ locationId: 1, locationName: 'Koratty', isActive: true }],
  costCentres: [{ costCentreId: 3, locationId: 1, name: 'Koratty Main', isDefault: true, isActive: true }],
  projects: [{ finProjectId: 7, costCentreId: 3, locationId: 1, name: 'General', status: 1, isDefault: true, isActive: true }],
};
const NEW_INFO = {
  voucherTypeId: 5, locationId: 1, seriesId: 5, voucherDate: '2026-12-20T00:00:00', booksStart: '2026-04-01T00:00:00',
  series: [{ seriesId: 5, name: 'Main', method: 1, nextNo: 'JV/26-27/0012' }], narrations: ['Monthly depreciation', 'Tea and snacks'],
};
const ROWS = [
  { voucherId: 12, voucherDate: '2026-12-20T00:00:00', voucherNo: 'JV/26-27/0012', amount: 29350, status: 1, firstDebit: 'Rent', firstCredit: 'Federal Bank', lineCount: 3, narration: 'Rent and electricity' },
  { voucherId: 11, voucherDate: '2026-12-20T00:00:00', voucherNo: 'JV/26-27/0011', amount: 1800, status: 3, firstDebit: 'Staff Welfare', firstCredit: 'Cash', lineCount: 2, narration: 'Tea' },
];
const SAVED = {
  voucherId: 12, version: 900, voucherTypeId: 5, seriesId: 5, seriesName: 'Main', locationId: 1, locationName: 'Koratty', voucherNo: 'JV/26-27/0012',
  voucherDate: '2026-12-20T00:00:00', reference: 'Rent Dec', narration: 'Rent paid', amount: 5500, status: 1, previousId: 11, nextId: null,
  lines: [
    { lineNum: 1, ledgerId: 30, ledgerName: 'Advance to Contractors', groupName: 'Loans', trackBy: 2, drCr: 'D', amount: 5000, finProjectId: 7, projectName: 'General' },
    { lineNum: 2, ledgerId: 5, ledgerName: 'Discount Allowed', groupName: 'Indirect Expenses', trackBy: 0, drCr: 'D', amount: 500, lineNarration: 'Early payment' },
    { lineNum: 3, ledgerId: 28, ledgerName: 'Federal Bank — Current A/c', groupName: 'Bank Accounts', trackBy: 0, drCr: 'C', amount: 5500 },
  ],
};

describe('FinanceVoucherComponent (Journal)', () => {
  const ok = (data: any, message = '') => of({ success: true, message, data });
  let api: any;

  const create = async (rights: any = { view: true, create: true, edit: true, delete: true }, ledgers: any = { create: true }, lockedUpTo: string | null = null) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, journal: rights, ledgers, lockedUpTo });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceVoucherComponent],
      providers: [provideRouter([]), { provide: FinanceService, useValue: api }],
    });
    const fixture = TestBed.createComponent(FinanceVoucherComponent);
    fixture.detectChanges();
    await new Promise(r => setTimeout(r));   // the ledger list loads page by page (async)
    fixture.detectChanges();
    return fixture;
  };
  const el = (f: any) => f.nativeElement as HTMLElement;

  beforeEach(() => {
    api = {
      getStructure: () => ok(STRUCTURE),
      newVoucher: vi.fn(() => ok(NEW_INFO)),
      listVouchers: vi.fn(() => ok({ rows: ROWS, hasMore: false })),
      listLedgers: vi.fn(() => ok({ rows: LEDGERS, hasMore: false })),
      approvalsWaiting: vi.fn(() => ok([])),
      getVoucher: vi.fn(() => ok(structuredClone(SAVED))),
      saveVoucher: vi.fn(() => ok({ voucherId: 13, voucherNo: 'JV/26-27/0013' }, 'JV/26-27/0013 saved.')),
      cancelVoucher: vi.fn(() => ok(12, 'JV/26-27/0012 cancelled.')),
      voucherHistory: () => ok([]),
      ledgerBalance: vi.fn((id: number) => ok({ ledgerId: id, balance: id === 28 ? 185000 : 0, trackBy: 0, isActive: true })),
    };
  });

  it('lists the vouchers of this month, newest first, with the cancelled one struck through', async () => {
    const f = await create();
    expect(api.listVouchers).toHaveBeenCalledWith(expect.objectContaining({ type: 5, cancelled: false, skip: 0 }));
    const text = el(f).textContent!;
    expect(text).toContain('JV/26-27/0012');
    expect(text).toContain('Rent → Federal Bank');
    expect(text).toContain('+ 1 more');
    expect(el(f).querySelector('tr.cx')!.textContent).toContain('Cancelled');
  });

  it('without View on Journal the page says so', async () => {
    const f = await create({ view: false, create: false, edit: false });
    expect(el(f).textContent).toContain('You do not have View on Finance › Journal');
  });

  it('a new journal: picker leaves out inactive ledgers; a tracked ledger takes the project; the next line offers the difference; saves only Dr = Cr', async () => {
    const f = await create();
    const c = f.componentInstance;
    (c as any).openFromRoute('new'); f.detectChanges();
    expect(c.form()!.seriesId).toBe(5);
    expect(c.form()!.voucherDate).toBe('2026-12-20');
    expect(el(f).textContent).toContain('next: JV/26-27/0012');
    c.pickText.set('ledger');
    expect(c.pickMatches().map(m => m.name)).toEqual([]);   // Old Ledger is inactive
    c.pickLedger(0, c.ledgers().find(l => l.ledgerId === 30)!);
    expect(c.form()!.lines[0].finProjectId).toBe(7);       // the only open project of the branch
    c.setAmount(0, 'D', 5000);
    c.pickLedger(1, c.ledgers().find(l => l.ledgerId === 28)!);
    c.setAmount(1, 'C', 5500);
    expect(c.sum()).toEqual({ dr: 5000, cr: 5500, diff: -500 });
    c.onSave();
    expect(api.saveVoucher).not.toHaveBeenCalled();
    c.addLine();
    expect(c.form()!.lines[2]).toEqual(expect.objectContaining({ drCr: 'D', amount: 500 }));
    c.pickLedger(2, c.ledgers().find(l => l.ledgerId === 5)!);
    c.form()!.narration = ' Advance to the contractor ';
    c.onSave();
    expect(api.saveVoucher).toHaveBeenCalledWith(expect.objectContaining({
      voucherId: 0, seriesId: 5, voucherDate: '2026-12-20', narration: 'Advance to the contractor',
      lines: [
        expect.objectContaining({ lineNum: 1, ledgerId: 30, drCr: 'D', amount: 5000, finProjectId: 7 }),
        expect.objectContaining({ lineNum: 2, ledgerId: 28, drCr: 'C', amount: 5500 }),
        expect.objectContaining({ lineNum: 3, ledgerId: 5, drCr: 'D', amount: 500 }),
      ],
    }));
  });

  it('the side panel: balance without this voucher, this voucher, after saving', async () => {
    const f = await create();
    const c = f.componentInstance;
    (c as any).openFromRoute('12'); f.detectChanges();
    expect(api.ledgerBalance).toHaveBeenCalledWith(28, 12);
    c.focusOn(2); f.detectChanges();
    expect(c.panel()).toEqual(expect.objectContaining({ name: 'Federal Bank — Current A/c', balance: 185000, mine: -5500, after: 179500 }));
    expect(el(f).querySelector('.side .bal')!.textContent).toContain('1,79,500.00 Dr');
    expect(el(f).textContent).toContain('Early payment');
    expect(el(f).textContent).toContain('General');
  });

  it('a conflict on save shows who changed it, with Reload', async () => {
    api.saveVoucher = vi.fn(() => of({ success: false, message: 'Changed by Anu Thomas at 15:20. Reload to see the latest.', data: null }));
    const f = await create();
    const c = f.componentInstance;
    (c as any).openFromRoute('12'); f.detectChanges();
    c.onEdit();
    c.setAmount(0, 'D', 5000);
    c.onSave(); f.detectChanges();
    expect(api.saveVoucher).toHaveBeenCalledWith(expect.objectContaining({ voucherId: 12, version: 900 }));
    expect(el(f).querySelector('.banner.warn')!.textContent).toContain('Changed by Anu Thomas at 15:20');
  });

  it('a voucher in the locked period is read only and a locked date is refused on save', async () => {
    api.saveVoucher = vi.fn();
    const f = await create(undefined, undefined, '2026-12-20T00:00:00');
    const c = f.componentInstance;
    (c as any).openFromRoute('12'); f.detectChanges();
    expect(c.locked()).toBe(true);
    expect(c.canEdit()).toBe(false);
    expect(c.canCancel()).toBe(false);
    expect(el(f).querySelector('.banner.lockb')!.textContent).toContain('books locked up to 20-12-2026');
    expect(el(f).textContent).toContain('🔒 Locked');

    const g = await create(undefined, undefined, '2026-12-19T00:00:00');
    const d = g.componentInstance;
    (d as any).openFromRoute('12'); g.detectChanges();
    expect(d.locked()).toBe(false);
    d.onEdit();
    d.dateChanged('2026-12-19');
    d.onSave();
    expect(api.saveVoucher).not.toHaveBeenCalled();
  });

  it('cancel needs the Cancel right and a reason', async () => {
    let f = await create({ view: true, create: true, edit: true, delete: false });
    let c = f.componentInstance;
    (c as any).openFromRoute('12'); f.detectChanges();
    expect(c.canCancel()).toBe(false);

    f = await create();
    c = f.componentInstance;
    (c as any).openFromRoute('12'); f.detectChanges();
    expect(c.canCancel()).toBe(true);
    c.onCancelDoc(); f.detectChanges();
    expect(el(f).querySelector('.ask')).toBeTruthy();
    c.confirmCancel();
    expect(api.cancelVoucher).not.toHaveBeenCalled();
    c.cancelReason.set('Entered twice');
    c.confirmCancel();
    expect(api.cancelVoucher).toHaveBeenCalledWith(12, { version: 900, reason: 'Entered twice' }, 5);
  });

  it('a cancelled voucher shows the banner and cannot be changed', async () => {
    api.getVoucher = vi.fn(() => ok({ ...structuredClone(SAVED), status: 3, cancelReason: 'Entered twice', cancelledByName: 'Leo Joseph', cancelledAt: '2026-12-20T14:05:00' }));
    const f = await create();
    const c = f.componentInstance;
    (c as any).openFromRoute('12'); f.detectChanges();
    expect(el(f).querySelector('.banner')!.textContent).toContain('Cancelled by Leo Joseph');
    expect(c.canEdit()).toBe(false);
    expect(c.canCancel()).toBe(false);
  });
  it('Alt+C on a ledger box opens the new-ledger popup with the typed name; the saved ledger lands on that line and the voucher is kept', async () => {
    const f = await create();
    const c = f.componentInstance;
    (c as any).openFromRoute('new'); f.detectChanges();
    c.pickLedger(0, c.ledgers().find(l => l.ledgerId === 28)!);
    c.setAmount(0, 'C', 1200);
    c.pickLine.set(1); c.pickText.set('Water Charges');
    c.ledgerKey(1, new KeyboardEvent('keydown', { key: 'c', altKey: true }));
    expect(c.ledgerAsk()).toEqual({ line: 1, req: { name: 'Water Charges', from: 'Journal · line 2', bank: false } });
    c.onLedgerCreated({ ledgerId: 77, name: 'Water Charges', groupId: 3, groupName: 'Indirect Expenses', ledgerKind: 0, nature: 4, isSystem: false, isActive: true, balance: 0, trackBy: 0 } as any);
    expect(c.ledgerAsk()).toBeNull();
    expect(c.ledgers().some(l => l.ledgerId === 77)).toBe(true);
    expect(c.form()!.lines[1].ledgerId).toBe(77);
    expect(c.form()!.lines[0]).toEqual(expect.objectContaining({ ledgerId: 28, amount: 1200 }));
    expect(api.saveVoucher).not.toHaveBeenCalled();
  });

  it('Alt+C without Create on Finance Ledgers opens nothing', async () => {
    const f = await create(undefined, { create: false });
    const c = f.componentInstance;
    (c as any).openFromRoute('new'); f.detectChanges();
    c.pickLine.set(0); c.pickText.set('Water Charges');
    c.ledgerKey(0, new KeyboardEvent('keydown', { key: 'c', altKey: true }));
    expect(c.ledgerAsk()).toBeNull();
  });

  describe('as Contra', () => {
    const BANKS = [
      { ledgerId: 28, name: 'Federal Bank — Current A/c', groupName: 'Bank Accounts', groupId: 16, ledgerKind: 2, nature: 1, isSystem: false, isActive: true, balance: 185000, trackBy: 0 },
      { ledgerId: 1, name: 'Main Cash', groupName: 'Cash-in-Hand', groupId: 18, ledgerKind: 3, nature: 1, isSystem: true, isActive: true, balance: 12400, trackBy: 0 },
    ];
    const contra = async (rights: any = { view: true, create: true, edit: true, delete: true }) => {
      api.me = () => ok({ userId: 1, isOwner: false, enabled: true, journal: { view: true, create: true, edit: true, delete: true }, contra: rights, ledgers: { create: true } });
      api.listLedgers = vi.fn(() => ok({ rows: BANKS, hasMore: false }));
      api.newVoucher = vi.fn(() => ok({ ...NEW_INFO, voucherTypeId: 6, series: [{ seriesId: 6, name: 'Main', method: 1, nextNo: 'CV/0001' }], seriesId: 6 }));
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        imports: [FinanceVoucherComponent],
        providers: [provideRouter([]), { provide: FinanceService, useValue: api },
          { provide: ActivatedRoute, useValue: { snapshot: { data: { voucherType: 6, typeName: 'Contra' } }, queryParamMap: of(convertToParamMap({})) } }],
      });
      const fixture = TestBed.createComponent(FinanceVoucherComponent);
      fixture.detectChanges();
      await new Promise(r => setTimeout(r));
      fixture.detectChanges();
      return fixture;
    };

    it('lists contras, offers only cash and bank, and saves a self cheque on the bank line', async () => {
      const f = await contra();
      const c = f.componentInstance;
      expect(api.newVoucher).toHaveBeenCalledWith(6);
      expect(api.listVouchers).toHaveBeenCalledWith(expect.objectContaining({ type: 6 }));
      expect(api.listLedgers).toHaveBeenCalledWith(expect.objectContaining({ filter: 'bank' }));
      expect(c.newKey).toBe('F4');
      (c as any).openFromRoute('new'); f.detectChanges();
      expect(el(f).textContent).toContain('Cash / bank ledger');
      c.pickLedger(0, c.ledgers().find(l => l.ledgerId === 1)!);
      c.setAmount(0, 'D', 5000);
      c.pickLedger(1, c.ledgers().find(l => l.ledgerId === 28)!);
      c.setAmount(1, 'C', 5000);
      f.detectChanges();
      // the instrument boxes are on the bank line only
      expect(el(f).querySelector('[name="insNo1"]')).not.toBeNull();
      expect(el(f).querySelector('[name="insNo0"]')).toBeNull();
      c.setInstrument(1, { instrumentNo: '000231' });
      expect(c.form()!.lines[1].instrumentDate).toBe('2026-12-20');   // the voucher date
      c.setInstrument(1, { instrumentType: 1 });
      c.onSave();
      expect(api.saveVoucher).toHaveBeenCalledWith(expect.objectContaining({ voucherTypeId: 6, lines: [
        expect.objectContaining({ ledgerId: 1, instrumentNo: null, instrumentType: null }),
        expect.objectContaining({ ledgerId: 28, instrumentType: 1, instrumentNo: '000231', instrumentDate: '2026-12-20' }),
      ] }));
    });

    it('opens and cancels through the Contra calls and shows the cheque', async () => {
      const saved = { ...structuredClone(SAVED), voucherTypeId: 6, voucherNo: 'CV/0001', lines: [
        { lineNum: 1, ledgerId: 1, ledgerName: 'Main Cash', groupName: 'Cash-in-Hand', ledgerKind: 3, trackBy: 0, drCr: 'D', amount: 5000 },
        { lineNum: 2, ledgerId: 28, ledgerName: 'Federal Bank — Current A/c', groupName: 'Bank Accounts', ledgerKind: 2, trackBy: 0, drCr: 'C', amount: 5000,
          instrumentType: 1, instrumentNo: '000231', instrumentDate: '2026-12-20T00:00:00' },
      ] };
      api.getVoucher = vi.fn(() => ok(saved));
      const f = await contra();
      const c = f.componentInstance;
      (c as any).openFromRoute('12'); f.detectChanges();
      expect(api.getVoucher).toHaveBeenCalledWith(12, 6);
      expect(el(f).querySelector('.ins')!.textContent).toContain('CHEQUE');
      expect(el(f).querySelector('.ins')!.textContent).toContain('000231 · 20-12-2026');
    });

    it('a new ledger from Alt+C starts in Bank Accounts, and one that is not cash or bank is not put on the line', async () => {
      const f = await contra();
      const c = f.componentInstance;
      (c as any).openFromRoute('new'); f.detectChanges();
      c.pickLine.set(0); c.pickText.set('SBI Current');
      c.ledgerKey(0, new KeyboardEvent('keydown', { key: 'c', altKey: true }));
      expect(c.ledgerAsk()!.req).toEqual(expect.objectContaining({ name: 'SBI Current', bank: true }));
      c.onLedgerCreated({ ledgerId: 90, name: 'Rent', groupName: 'Indirect Expenses', ledgerKind: 0 } as any);
      expect(c.form()!.lines[0].ledgerId).toBe(0);
      c.openCreate(0);
      c.onLedgerCreated({ ledgerId: 91, name: 'SBI Current', groupName: 'Bank Accounts', ledgerKind: 2 } as any);
      expect(c.form()!.lines[0].ledgerId).toBe(91);
    });

    it('without View on Finance Contra the page says so', async () => {
      const f = await contra({ view: false, create: false, edit: false, delete: false });
      expect(el(f).textContent).toContain('You do not have View on Finance › Contra');
    });
  });

  describe('as Receipt', () => {
    const RLEDGERS = [
      { ledgerId: 28, name: 'Federal Bank — Current A/c', groupName: 'Bank Accounts', groupId: 16, ledgerKind: 2, nature: 1, isSystem: false, isActive: true, balance: 128500, trackBy: 0 },
      { ledgerId: 1, name: 'Main Cash', groupName: 'Cash-in-Hand', groupId: 18, ledgerKind: 3, nature: 1, isSystem: true, isActive: true, balance: 12400, trackBy: 0 },
      { ledgerId: 60, name: 'Ravi Traders', groupName: 'Sundry Debtors', groupId: 20, ledgerKind: 1, nature: 1, isSystem: false, isActive: true, balance: 37500, trackBy: 0 },
      { ledgerId: 61, name: 'Interest Received', groupName: 'Indirect Incomes', groupId: 21, ledgerKind: 0, nature: 3, isSystem: false, isActive: true, balance: -3240, trackBy: 0 },
    ];
    const BILLS = { ledgerId: 60, name: 'Ravi Traders', isBillWise: true, creditDays: 30, overdue: 27500, bills: [
      { source: 'O', openingBillId: 4, refNo: 'INV-0412', refDate: '2026-09-12T00:00:00', dueDate: '2026-10-12T00:00:00', refKind: 1, original: 12500, pending: 12500 },
      { source: 'O', openingBillId: 5, refNo: 'INV-0448', refDate: '2026-11-02T00:00:00', dueDate: '2026-12-02T00:00:00', refKind: 1, original: 15000, pending: 15000 },
    ] };
    const receipt = async (rights: any = { view: true, create: true, edit: true, delete: true }) => {
      api.me = () => ok({ userId: 1, isOwner: false, enabled: true, receipt: rights, ledgers: { create: true } });
      api.listLedgers = vi.fn(() => ok({ rows: RLEDGERS, hasMore: false }));
      api.openBills = vi.fn(() => ok(structuredClone(BILLS)));
      api.newVoucher = vi.fn(() => ok({ ...NEW_INFO, voucherTypeId: 3, series: [{ seriesId: 3, name: 'Main', method: 1, nextNo: 'RV/0007' }], seriesId: 3 }));
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        imports: [FinanceVoucherComponent],
        providers: [provideRouter([]), { provide: FinanceService, useValue: api },
          { provide: ActivatedRoute, useValue: { snapshot: { data: { voucherType: 3, typeName: 'Receipt' } }, queryParamMap: of(convertToParamMap({})) } }],
      });
      const fixture = TestBed.createComponent(FinanceVoucherComponent);
      fixture.detectChanges();
      await new Promise(r => setTimeout(r));
      fixture.detectChanges();
      return fixture;
    };
    beforeEach(() => localStorage.removeItem('fin.receipt.in.1'));

    it('Received in offers only cash and bank, the lines anything else; a cheque with drawn on; bills settled and the rest on account', async () => {
      const f = await receipt();
      const c = f.componentInstance;
      expect(c.newKey).toBe('F6');
      expect(api.listLedgers).toHaveBeenCalledWith(expect.objectContaining({ filter: null }));
      (c as any).openFromRoute('new'); f.detectChanges();
      expect(el(f).textContent).toContain('Received in');
      c.pickLine.set(0);
      expect(c.pickMatches().map(m => m.ledgerId)).toEqual([28, 1]);
      c.pickLine.set(1);
      expect(c.pickMatches().map(m => m.ledgerId)).toEqual([60, 61]);

      c.pickLedger(0, RLEDGERS[0] as any);
      expect(localStorage.getItem('fin.receipt.in.1')).toBe('28');
      f.detectChanges();
      expect(el(f).querySelector('[name="drawnOn0"]')).not.toBeNull();
      c.setInstrument(0, { instrumentType: 1, instrumentNo: '458812' });
      c.form()!.lines[0].drawnOn = 'South Indian Bank'; c.touch();

      c.pickLedger(1, RLEDGERS[2] as any);
      expect(api.openBills).toHaveBeenCalledWith(3, 60, null);
      c.setAmount(1, 'C', 15000);
      c.amountEnter(1, new Event('keydown'));                       // a bill-wise party: Enter opens its bills
      f.detectChanges();
      expect(c.allocLine()).toBe(1);
      expect(el(f).querySelector('.alloc')!.textContent).toContain('INV-0412');
      expect(el(f).querySelector('.alloc')!.textContent).toContain('days');
      c.toggleBill(1, c.billsOf(c.form()!.lines[1])[0]);
      expect(c.form()!.lines[1].allocations![0]).toEqual(expect.objectContaining({ allocType: 1, openingBillId: 4, amount: 12500 }));
      c.allocEnter(1, new Event('keydown'));                        // the rest on account
      expect(c.form()!.lines[1].allocations![1]).toEqual(expect.objectContaining({ allocType: 4, amount: 2500 }));
      c.allocEnter(1, new Event('keydown'));                        // nothing left: closes
      expect(c.allocLine()).toBe(-1);

      c.addLine();
      c.pickLedger(2, RLEDGERS[3] as any);
      c.setAmount(2, 'C', 350);
      expect(c.form()!.lines[0].amount).toBe(15350);               // the Received in carries the total
      c.onSave();
      expect(api.saveVoucher).toHaveBeenCalledWith(expect.objectContaining({ voucherTypeId: 3, lines: [
        expect.objectContaining({ ledgerId: 28, drCr: 'D', amount: 15350, instrumentType: 1, instrumentNo: '458812', drawnOn: 'South Indian Bank', allocations: [] }),
        expect.objectContaining({ ledgerId: 60, drCr: 'C', amount: 15000, allocations: [
          { allocType: 1, amount: 12500, refNo: null, dueDate: null, openingBillId: 4, againstAllocationId: null },
          { allocType: 4, amount: 2500, refNo: null, dueDate: null, openingBillId: null, againstAllocationId: null },
        ] }),
        expect.objectContaining({ ledgerId: 61, drCr: 'C', amount: 350 }),
      ] }));
    });

    it('refuses an amount above a bill\'s pending and a line that is not fully allocated', async () => {
      const f = await receipt();
      const c = f.componentInstance;
      (c as any).openFromRoute('new'); f.detectChanges();
      c.pickLedger(0, RLEDGERS[1] as any);
      c.pickLedger(1, RLEDGERS[2] as any);
      c.setAmount(1, 'C', 15000);
      c.openAlloc(1);
      c.toggleBill(1, c.billsOf(c.form()!.lines[1])[0]);
      const a = c.form()!.lines[1].allocations![0];
      c.setAllocAmount(1, a, 18000, 12500);
      expect(a.amount).toBe(12500);                                 // cut to the pending
      c.onSave();
      expect(api.saveVoucher).not.toHaveBeenCalled();
      expect((c as any).toasts.items?.() ?? true).toBeTruthy();
    });

    it('the list shows who paid and where it was received, with the cheque', async () => {
      api.listVouchers = vi.fn(() => ok({ rows: [{ voucherId: 6, voucherDate: '2026-12-21T00:00:00', voucherNo: 'RV/0006', amount: 15350, status: 1,
        firstDebit: 'Federal Bank', firstCredit: 'Ravi Traders', lineCount: 3, instrumentType: 1, instrumentNo: '458812' }], hasMore: false }));
      const f = await receipt();
      expect(el(f).textContent).toContain('Received from');
      expect(el(f).textContent).toContain('Ravi Traders + 1 more');
      expect(el(f).textContent).toContain('CHQ 458812');
    });

    it('without View on Finance Receipt the page says so', async () => {
      const f = await receipt({ view: false, create: false, edit: false, delete: false });
      expect(el(f).textContent).toContain('You do not have View on Finance › Receipt');
    });
  });

  describe('as Payment', () => {
    const PLEDGERS = [
      { ledgerId: 28, name: 'Federal Bank — Current A/c', groupName: 'Bank Accounts', groupId: 16, ledgerKind: 2, nature: 1, isSystem: false, isActive: true, balance: 163500, trackBy: 0 },
      { ledgerId: 1, name: 'Main Cash', groupName: 'Cash-in-Hand', groupId: 18, ledgerKind: 3, nature: 1, isSystem: true, isActive: true, balance: 12400, trackBy: 0 },
      { ledgerId: 70, name: 'Kerala Electricals Supply', groupName: 'Sundry Creditors', groupId: 22, ledgerKind: 1, nature: 2, isSystem: false, isActive: true, balance: -50000, trackBy: 0 },
      { ledgerId: 71, name: 'Bank Charges', groupName: 'Indirect Expenses', groupId: 23, ledgerKind: 0, nature: 4, isSystem: false, isActive: true, balance: 1240, trackBy: 0 },
    ];
    const BILLS = { ledgerId: 70, name: 'Kerala Electricals Supply', isBillWise: true, creditDays: 30, overdue: 50000, bills: [
      { source: 'O', openingBillId: 1, refNo: 'KES/2025/1184', refDate: '2026-02-12T00:00:00', dueDate: '2026-03-14T00:00:00', refKind: 1, original: 18500, pending: 18500 },
      { source: 'O', openingBillId: 2, refNo: 'KES/2025/1185', refDate: '2026-03-05T00:00:00', dueDate: '2026-04-04T00:00:00', refKind: 1, original: 31500, pending: 31500 },
    ] };
    const payment = async (rights: any = { view: true, create: true, edit: true, delete: true }) => {
      api.me = () => ok({ userId: 1, isOwner: false, enabled: true, payment: rights, ledgers: { create: true } });
      api.listLedgers = vi.fn(() => ok({ rows: PLEDGERS, hasMore: false }));
      api.openBills = vi.fn(() => ok(structuredClone(BILLS)));
      api.newVoucher = vi.fn(() => ok({ ...NEW_INFO, voucherTypeId: 4, series: [{ seriesId: 4, name: 'Main', method: 1, nextNo: 'PV/0004' }], seriesId: 4 }));
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        imports: [FinanceVoucherComponent],
        providers: [provideRouter([]), { provide: FinanceService, useValue: api },
          { provide: ActivatedRoute, useValue: { snapshot: { data: { voucherType: 4, typeName: 'Payment' } }, queryParamMap: of(convertToParamMap({})) } }],
      });
      const fixture = TestBed.createComponent(FinanceVoucherComponent);
      fixture.detectChanges();
      await new Promise(r => setTimeout(r));
      fixture.detectChanges();
      return fixture;
    };
    beforeEach(() => { localStorage.removeItem('fin.payment.from.1'); localStorage.removeItem('fin.receipt.in.1'); });

    const WAITS = (x: any = {}) => ({ row: { kind: 'R', id: 31, voucherTypeId: 4, typeName: 'Payment', locationId: 1, state: 1, isChange: false, version: 77, isMine: true, canDecide: false, roleName: 'Manager', amount: 185000, ...x },
      voucher: { ...structuredClone(SAVED), voucherId: 0, version: null, voucherNo: null, voucherTypeId: 4, seriesId: 4, lines: [
        { lineNum: 1, ledgerId: 28, ledgerName: 'Federal Bank — Current A/c', ledgerKind: 2, trackBy: 0, drCr: 'C', amount: 185000, allocations: [] }, { lineNum: 2, ledgerId: 70, ledgerName: 'Kerala Electricals Supply', ledgerKind: 1, trackBy: 0, drCr: 'D', amount: 185000, allocations: [] }] }, fields: [], bills: [] });

    it('a payment that waits for approval is shown as such: no number, no cancel, only the person who entered it corrects it', async () => {
      api.approval = vi.fn(() => ok(WAITS()));
      const f = await payment(), c = f.componentInstance as any;
      c.openFromRoute('approval31'); f.detectChanges();
      const text = el(f).textContent!;
      expect(text).toContain('Waiting for approval by Manager.'); expect(text).toContain('On approval');
      expect([c.isNew(), c.canCancel(), c.canEdit(), c.label()]).toEqual([false, false, true, 'Payment']);
      expect(c.voucherPrint().blocks[0].text).toContain('WAITING FOR APPROVAL');
      // corrected: the request goes with it, and it waits again
      c.onEdit(); c.setAmount(1, 'D', 150000);
      api.saveVoucher = vi.fn(() => ok({ voucherId: 0, approvalId: 31 }, 'The payment is waiting for approval by Manager.'));
      c.onSave();
      expect(api.saveVoucher.mock.calls[0][0]).toMatchObject({ voucherId: 0, approvalId: 31, approvalVersion: 77 });
      expect(api.approval).toHaveBeenCalledTimes(2); expect(c.mode()).toBe('view');
      // someone else's
      api.approval = vi.fn(() => ok(WAITS({ isMine: false, state: 2, reason: 'Pay less', decidedByName: 'Leo Joseph', decidedAt: '2027-01-01T11:15:00' })));
      c.openFromRoute('approval31'); f.detectChanges();
      expect(c.canEdit()).toBe(false); expect(el(f).textContent).toContain('Sent back by Leo Joseph, 01-01-2027 11:15: Pay less');
    });

    it('a saved payment that needs approval opens as waiting; once approved it opens from the books', async () => {
      const f = await payment(), c = f.componentInstance as any, nav = vi.spyOn(c.router, 'navigate');
      c.openFromRoute('new');
      c.pickLedger(0, c.ledgers().find((l: any) => l.ledgerId === 1)); c.pickLedger(1, c.ledgers().find((l: any) => l.ledgerId === 71)); c.setAmount(1, 'D', 90000);
      api.saveVoucher = vi.fn(() => ok({ voucherId: 0, approvalId: 32 }, 'Waiting.'));
      c.onSave();
      expect(nav.mock.calls.at(-1)).toMatchObject([[], { queryParams: { open: null, approval: 32 } }]);
      api.approval = vi.fn(() => ok(WAITS({ state: 3, voucherId: 88 }))); c.openFromRoute('approval32');
      expect(nav.mock.calls.at(-1)).toMatchObject([[], { queryParams: { open: 88, approval: null } }]);
    });

    it('warns when a payment to the same supplier is waiting already', async () => {
      api.approvalsWaiting = vi.fn(() => ok([{ requestId: 31, amount: 185000, voucherDate: '2026-12-31', state: 1 }]));
      const f = await payment(), c = f.componentInstance as any;
      c.openFromRoute('new'); c.pickLedger(1, c.ledgers().find((l: any) => l.ledgerId === 70)); f.detectChanges();
      expect(api.approvalsWaiting).toHaveBeenCalledWith(4, 70, 0);
      expect(el(f).textContent).toContain('1,85,000.00 to Kerala Electricals Supply is waiting for approval already.');
    });

    it('from the ledger report: the ledger is filled where it belongs, and Esc goes back to the report on the same row', async () => {
      const f = await payment();
      const c = f.componentInstance as any;
      const back = '/finance/reports/ledger?ledger=28&p=fy';
      // the bank goes in Paid from
      c.readFrom(convertToParamMap({ open: 'new', ledger: '28', date: '2026-12-20', back, backName: 'Ledger: Federal Bank' }));
      c.openFromRoute('new'); f.detectChanges();
      expect(c.form().lines[0].ledgerId).toBe(28);
      expect(c.dirty()).toBe(false);
      expect(el(f).querySelector('.backbar')!.textContent).toContain('Ledger: Federal Bank');
      // a supplier goes on the first Paid to line
      c.readFrom(convertToParamMap({ open: 'new', ledger: '70', back }));
      c.openFromRoute('new');
      expect(c.form().lines[1].ledgerId).toBe(70);
      // only a path of this app is a way back
      c.readFrom(convertToParamMap({ open: 'new', back: 'https://example.com/x' }));
      expect(c.backTo()).toBeNull();
      c.readFrom(convertToParamMap({ open: 'new', back }));
      const nav = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
      c.goBack(12);
      expect(String(nav.mock.calls[0][0])).toBe('/finance/reports/ledger?ledger=28&p=fy&mark=12&row=12');
    });

    it('from a line of the bank statement: the bank, the number, both amounts and the narration are filled', async () => {
      const f = await payment();
      const c = f.componentInstance as any;
      c.readFrom(convertToParamMap({ open: 'new', ledger: '28', date: '2026-12-08', amount: '590.00', side: 'C', ins: '2', insNo: 'SBIN0026123456', narr: 'BANK CHARGES DEC' }));
      c.openFromRoute('new'); f.detectChanges();
      expect(c.form().lines[0]).toMatchObject({ ledgerId: 28, drCr: 'C', amount: 590, instrumentType: 2, instrumentNo: 'SBIN0026123456' });
      expect(c.form().lines[1]).toMatchObject({ drCr: 'D', amount: 590 });
      expect(c.form().narration).toBe('BANK CHARGES DEC');
      // a side or an amount that cannot be is left out
      c.readFrom(convertToParamMap({ open: 'new', ledger: '28', amount: '-5', side: 'X' }));
      c.openFromRoute('new');
      expect(+(c.form().lines[0].amount || 0)).toBe(0);
    });

    it('Paid from is cash or bank (Cr) with no drawn on; the lines are debits; a supplier\'s bills settled in part', async () => {
      const f = await payment();
      const c = f.componentInstance;
      expect(c.newKey).toBe('F5');
      (c as any).openFromRoute('new'); f.detectChanges();
      expect(el(f).textContent).toContain('Paid from');
      expect(el(f).textContent).toContain('Paid to');
      c.pickLine.set(0);
      expect(c.pickMatches().map(m => m.ledgerId)).toEqual([28, 1]);
      c.pickLine.set(1);
      expect(c.pickMatches().map(m => m.ledgerId)).toEqual([70, 71]);

      c.pickLedger(0, PLEDGERS[0] as any);
      expect(localStorage.getItem('fin.payment.from.1')).toBe('28');
      expect(localStorage.getItem('fin.receipt.in.1')).toBeNull();     // a receipt keeps its own
      f.detectChanges();
      expect(el(f).querySelector('[name="insType0"]')).not.toBeNull();
      expect(el(f).querySelector('[name="drawnOn0"]')).toBeNull();
      c.setInstrument(0, { instrumentType: 2, instrumentNo: 'FDRLN26355018842' });

      c.pickLedger(1, PLEDGERS[2] as any);
      expect(api.openBills).toHaveBeenCalledWith(4, 70, null);
      c.setAmount(1, 'D', 25000);
      c.amountEnter(1, new Event('keydown'));
      f.detectChanges();
      expect(c.allocLine()).toBe(1);
      expect(el(f).querySelector('.alloc')!.textContent).toContain('This payment');
      const bills = c.billsOf(c.form()!.lines[1]);
      c.toggleBill(1, bills[0]);
      c.toggleBill(1, bills[1]);                                        // what is left of the line: 6,500
      f.detectChanges();
      // ↑ ↓ go from amount to amount and from tick to tick, and change nothing
      const box = el(f).querySelector('.alloc') as HTMLElement, amounts = [...box.querySelectorAll<HTMLInputElement>('input[type=number]')], ticks = [...box.querySelectorAll<HTMLElement>('.tk')];
      const moved = (at: HTMLElement, key: string) => { let to: unknown = null; [...amounts, ...ticks].forEach(x => (x.focus = () => { to = x; })); const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }); at.dispatchEvent(e); expect(e.defaultPrevented).toBe(true); return to; };
      const before = JSON.stringify(c.form()!.lines[1].allocations);
      expect(moved(amounts[0], 'ArrowDown')).toBe(amounts[1]);
      expect(moved(amounts[1], 'ArrowUp')).toBe(amounts[0]);
      expect(moved(amounts[0], 'ArrowUp')).toBeNull();
      expect(moved(ticks[0], 'ArrowDown')).toBe(ticks[1]);
      expect(JSON.stringify(c.form()!.lines[1].allocations)).toBe(before);
      expect(c.form()!.lines[1].allocations!.map(a => a.amount)).toEqual([18500, 6500]);
      c.allocEnter(1, new Event('keydown'));
      expect(c.allocLine()).toBe(-1);

      c.addLine();
      c.pickLedger(2, PLEDGERS[3] as any);
      c.setAmount(2, 'D', 5.9);
      expect(c.form()!.lines[0]).toEqual(expect.objectContaining({ drCr: 'C', amount: 25005.9 }));
      const pf = c.receivedIn()!;
      expect(pf.after).toBe(Math.round((pf.balance! - 25005.9) * 100) / 100);   // the bank goes down
      c.onSave();
      expect(api.saveVoucher).toHaveBeenCalledWith(expect.objectContaining({ voucherTypeId: 4, lines: [
        expect.objectContaining({ ledgerId: 28, drCr: 'C', amount: 25005.9, instrumentType: 2, instrumentNo: 'FDRLN26355018842', drawnOn: null }),
        expect.objectContaining({ ledgerId: 70, drCr: 'D', amount: 25000, allocations: [
          expect.objectContaining({ allocType: 1, amount: 18500, openingBillId: 1 }),
          expect.objectContaining({ allocType: 1, amount: 6500, openingBillId: 2 }),
        ] }),
        expect.objectContaining({ ledgerId: 71, drCr: 'D', amount: 5.9 }),
      ] }));
    });

    it('the list shows who was paid and where it was paid from, with the UTR', async () => {
      api.listVouchers = vi.fn(() => ok({ rows: [{ voucherId: 9, voucherDate: '2026-12-21T00:00:00', voucherNo: 'PV/0003', amount: 25005.9, status: 1,
        firstDebit: 'Kerala Electricals Supply', firstCredit: 'Federal Bank', lineCount: 3, instrumentType: 2, instrumentNo: 'FDRLN26355018842' }], hasMore: false }));
      const f = await payment();
      const rows = el(f).querySelector('tbody tr')!.textContent!;
      expect(el(f).textContent).toContain('Paid to');
      expect(rows).toContain('Kerala Electricals Supply + 1 more');
      expect(rows).toContain('Federal Bank · NEFT FDRLN26355018842');
    });

    it('without View on Finance Payment the page says so', async () => {
      const f = await payment({ view: false, create: false, edit: false, delete: false });
      expect(el(f).textContent).toContain('You do not have View on Finance › Payment');
    });
  });
  describe('as Credit Note', () => {
    const NLEDGERS = [
      { ledgerId: 28, name: 'Federal Bank — Current A/c', groupName: 'Bank Accounts', groupId: 16, ledgerKind: 2, nature: 1, isSystem: false, isActive: true, balance: 128500, trackBy: 0 },
      { ledgerId: 60, name: 'AMC Hospital', groupName: 'Sundry Debtors', groupId: 20, ledgerKind: 1, nature: 1, isSystem: false, isActive: true, balance: 40000, trackBy: 0 },
      { ledgerId: 62, name: 'Sales Returns', groupName: 'Sales Accounts', groupId: 24, ledgerKind: 5, nature: 3, isSystem: false, isActive: true, balance: 0, trackBy: 0 },
    ];
    const BILLS = { ledgerId: 60, name: 'AMC Hospital', isBillWise: true, creditDays: 30, overdue: 0, bills: [
      { source: 'O', openingBillId: 9, refNo: 'AMC/1226', refDate: '2026-12-01T00:00:00', dueDate: '2026-12-31T00:00:00', refKind: 1, original: 40000, pending: 40000 },
    ] };
    const creditNote = async (me: any = { creditNote: { view: true, create: true, edit: true, delete: true }, recurring: { create: true } }) => {
      api.me = () => ok({ userId: 1, isOwner: false, enabled: true, ledgers: { create: true }, ...me });
      api.listLedgers = vi.fn(() => ok({ rows: NLEDGERS, hasMore: false }));
      api.openBills = vi.fn(() => ok(structuredClone(BILLS)));
      api.newVoucher = vi.fn(() => ok({ ...NEW_INFO, voucherTypeId: 7, series: [{ seriesId: 7, name: 'CN', method: 1, nextNo: 'CN/0001' }], seriesId: 7 }));
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        imports: [FinanceVoucherComponent],
        providers: [provideRouter([]), { provide: FinanceService, useValue: api },
          { provide: ActivatedRoute, useValue: { snapshot: { data: { voucherType: 7, typeName: 'Credit Note' } }, queryParamMap: of(convertToParamMap({})) } }],
      });
      const fixture = TestBed.createComponent(FinanceVoucherComponent);
      fixture.detectChanges();
      await new Promise(r => setTimeout(r));
      fixture.detectChanges();
      return fixture;
    };

    it('Ctrl+F8; the party is a customer or supplier, the lines not cash or bank; the reason is asked; the total settles the bill', async () => {
      const f = await creditNote();
      const c = f.componentInstance;
      expect(c.newKey).toBe('Ctrl+F8');
      (c as any).openFromRoute('new'); f.detectChanges();
      expect(el(f).textContent).toContain('Party');
      expect(el(f).querySelector('[name="noteReason"]')).not.toBeNull();
      c.pickLine.set(0);
      expect(c.pickMatches().map(m => m.ledgerId)).toEqual([60]);
      c.pickLedger(0, NLEDGERS[1] as any);
      c.pickLine.set(1);
      expect(c.pickMatches().map(m => m.ledgerId)).toEqual([62]);    // not the bank, not the party itself
      expect(api.openBills).toHaveBeenCalledWith(7, 60, null);
      c.pickLedger(1, NLEDGERS[2] as any);
      c.setAmount(1, 'D', 5900);
      c.onSave();
      expect(api.saveVoucher).not.toHaveBeenCalled();                // no reason yet
      c.setReason(1);
      c.openAlloc(1);                                                  // a note always allocates its party line
      expect(c.allocLine()).toBe(0);
      c.toggleBill(0, c.billsOf(c.form()!.lines[0])[0]);
      c.onSave();
      expect(api.saveVoucher).toHaveBeenCalledWith(expect.objectContaining({ voucherTypeId: 7, noteReason: 1, lines: [
        expect.objectContaining({ ledgerId: 60, drCr: 'C', amount: 5900, allocations: [expect.objectContaining({ allocType: 1, openingBillId: 9, amount: 5900 })] }),
        expect.objectContaining({ ledgerId: 62, drCr: 'D', amount: 5900 }),
      ] }));
    });

    it('a saved voucher offers Duplicate to dates only with Create on Recurring', async () => {
      api.getVoucher = vi.fn(() => ok({ ...structuredClone(SAVED), voucherTypeId: 7, noteReason: 1, voucherNo: 'CN/0001', lines: [
        { lineNum: 1, ledgerId: 60, ledgerName: 'AMC Hospital', ledgerKind: 1, drCr: 'C', amount: 5900, allocations: [] },
        { lineNum: 2, ledgerId: 62, ledgerName: 'Sales Returns', drCr: 'D', amount: 5900 },
      ] }));
      let f = await creditNote();
      (f.componentInstance as any).openFromRoute('12'); f.detectChanges();
      expect(f.componentInstance.canDuplicate()).toBe(true);
      f.componentInstance.openDuplicate();
      expect(f.componentInstance.dupOpen()).toBe(true);

      f = await creditNote({ creditNote: { view: true, create: true, edit: true, delete: true }, recurring: { create: false } });
      (f.componentInstance as any).openFromRoute('12'); f.detectChanges();
      f.componentInstance.openDuplicate();
      expect(f.componentInstance.dupOpen()).toBe(false);
    });

    it('without View on Finance Credit Note the page says so', async () => {
      const f = await creditNote({ creditNote: { view: false, create: false, edit: false, delete: false } });
      expect(el(f).textContent).toContain('You do not have View on Finance › Credit Note');
    });
  });
});
