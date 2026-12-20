import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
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

  const create = async (rights: any = { view: true, create: true, edit: true, delete: true }, ledgers: any = { create: true }) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, journal: rights, ledgers });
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
    expect(api.cancelVoucher).toHaveBeenCalledWith(12, { version: 900, reason: 'Entered twice' });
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
    expect(c.ledgerAsk()).toEqual({ line: 1, req: { name: 'Water Charges', from: 'Journal · line 2' } });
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
});
