import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { FinancePrintService } from '../finance-shell-component/finance-print';
import { FinanceOutstandingComponent } from './finance-outstanding-component';
import { ageCols, amt, billWise, partiesShown, partyGroups, phoneNote, statementRows, totalOf } from './outstanding-rules';

const bill = (refNo: string, refDate: string, dueDate: string, pending: number, extra: any = {}) => ({
  kind: 'bill' as const, refNo, refDate, dueDate, voucherId: null, voucherTypeId: null, voucherNo: null, opening: true,
  original: pending, settled: 0, pending, settledBy: null, overdueDays: null, bucket: 0, ...extra,
});
const age = (o: any = {}) => ({ notDue: 0, days30: 0, days60: 0, days90: 0, over90: 0, onAccount: 0, pending: 0, overdue: 0, bills: 0, ...o });

/** Koratty as on 21-12-2026: Mary Thomas Clinic (bill-wise, two bills and 2,500 on account), St. Joseph (not bill-wise); Kerala Electricals payable. */
const MARY = { ledgerId: 39, name: 'Mary Thomas Clinic', groupName: 'Sundry Debtors', isBillWise: true, creditDays: 30, mobile: '9447 112233', balance: 50000,
  ...age({ notDue: 40000, days30: 12500, onAccount: -2500, pending: 50000, overdue: 12500, bills: 2 }),
  lines: [bill('INV-0412', '2026-11-05', '2026-12-05', 12500, { original: 25000, settled: 12500, settledBy: 'RV/0001', overdueDays: 16, bucket: 1 }),
          bill('AMC/1226', '2026-12-21', '2027-01-20', 40000, { opening: false, voucherId: 71, voucherTypeId: 5, voucherNo: 'JV/0004' }),
          { ...bill('On account', '', '', -2500), kind: 'onaccount' as const, refNo: 'On account', refDate: null, dueDate: null, opening: false, original: 0, bucket: -1 }] };
const JOSEPH = { ledgerId: 41, name: 'St. Joseph Diagnostics', groupName: 'Sundry Debtors', isBillWise: false, creditDays: null, mobile: null, balance: 15000,
  ...age({ over90: 15000, pending: 15000, overdue: 15000, bills: 1 }),
  lines: [{ ...bill('Opening balance', '2026-04-01', '2026-04-01', 15000), kind: 'entry' as const, overdueDays: 264, bucket: 4 }] };
const KES = { ledgerId: 52, name: 'Kerala Electricals Supply', groupName: 'Sundry Creditors', isBillWise: true, creditDays: 30, mobile: null, balance: 46000,
  ...age({ days30: 50000, onAccount: -4000, pending: 46000, overdue: 50000, bills: 2 }),
  lines: [bill('KES/2025/1184', '2026-10-01', '2026-10-31', 18500, { overdueDays: 51, bucket: 2 }), bill('KES/2025/1185', '2026-11-01', '2026-12-01', 31500, { overdueDays: 20, bucket: 1 })] };
const REPORT = {
  asOn: '2026-12-21T00:00:00', basis: 'due', branchName: 'Koratty',
  receivables: { side: 'D', parties: [MARY, JOSEPH], advances: 2500, ...age({ notDue: 40000, days30: 12500, over90: 15000, onAccount: -2500, pending: 65000, overdue: 27500, bills: 3 }) },
  payables: { side: 'C', parties: [KES], advances: 4000, ...age({ days30: 31500, days60: 18500, onAccount: -4000, pending: 46000, overdue: 50000, bills: 2 }) },
};

describe('outstanding rules', () => {
  it('ageing columns: by bill date there is no Not due; minus amounts in brackets, nothing blank', () => {
    expect(ageCols('due').map(c => c.title)).toEqual(['Not due', '1–30', '31–60', '61–90', 'Over 90']);
    expect(ageCols('bill').map(c => c.title)).toEqual(['0–30', '31–60', '61–90', 'Over 90']);
    expect(amt(-2500)).toBe('(2,500.00)');
    expect(amt(0)).toBe('');
    expect(amt(12500)).toBe('12,500.00');
  });

  it('find, overdue only, the totals and the bill-wise list (oldest due first, bill-wise parties only)', () => {
    const all = REPORT.receivables.parties as any[];
    expect(partiesShown(all, 'joseph', false).map(p => p.name)).toEqual(['St. Joseph Diagnostics']);
    expect(partiesShown(all, '9447112233', false).map(p => p.ledgerId)).toEqual([39]);
    expect(partiesShown(all, '', true).length).toBe(2);
    expect(totalOf(all)).toMatchObject({ pending: 65000, overdue: 27500, onAccount: -2500, bills: 3 });
    expect(billWise(all, false).map(x => x.bill.refNo)).toEqual(['INV-0412', 'AMC/1226']);
    expect(billWise(all, true).map(x => x.bill.refNo)).toEqual(['INV-0412']);
    expect(phoneNote(MARY as any)).toBe('2 bills · 12,500.00 overdue');
    expect(phoneNote(JOSEPH as any)).toBe('not bill-wise · 15,000.00 overdue');
  });

  it('the statement: the bills, then what is held on account, then the total due with the overdue', () => {
    const rows = statementRows(MARY as any);
    expect(rows.map(r => r.cells[0])).toEqual(['05-11-2026', '21-12-2026', 'Less: received on account', 'Total due · of which overdue 12,500.00']);
    expect(rows[0].cells.slice(3)).toEqual(['25,000.00', '12,500.00', '16 days']);
    expect(rows[2].cells[4]).toBe('(2,500.00)');
    expect(rows.at(-1)!.cls).toBe('total');
  });

  it('the group picker: the party groups and their sub-groups, in tree order', () => {
    const g = (groupId: number, name: string, parentGroupId: number | null, ledgerKind: number) => ({ groupId, name, parentGroupId, ledgerKind, nature: 1, isActive: true, sortOrder: 0, affectsGrossProfit: false, isSystem: false, ledgerCount: 0 });
    expect(partyGroups([g(3, 'Current Assets', null, 0), g(27, 'Sundry Debtors', 3, 1), g(60, 'Debtors Kochi', 27, 1), g(26, 'Sundry Creditors', 5, 1)]))
      .toEqual([{ id: 26, name: 'Sundry Creditors', depth: 0 }, { id: 27, name: 'Sundry Debtors', depth: 0 }, { id: 60, name: 'Debtors Kochi', depth: 1 }]);
  });
});

describe('FinanceOutstandingComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  let api: any;
  let printer: any;
  const all = { view: true, create: true, edit: true, delete: true };

  const create = async (query = '', rights: any = { outstanding: { view: true }, ledgerReport: { view: true }, receipt: all, payment: all, journal: all, contra: all }) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, ...rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceOutstandingComponent],
      providers: [provideRouter([{ path: '**', component: FinanceOutstandingComponent }]), { provide: FinanceService, useValue: api }, { provide: FinancePrintService, useValue: printer }],
    });
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/finance/reports/outstanding' + query);
    const fixture = TestBed.createComponent(FinanceOutstandingComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise(r => setTimeout(r));
    fixture.detectChanges();
    return { fixture, router, c: fixture.componentInstance, text: () => (fixture.nativeElement as HTMLElement).textContent! };
  };
  const key = (k: string, extra: KeyboardEventInit = {}) => { const e = new KeyboardEvent('keydown', { key: k, cancelable: true, bubbles: true, ...extra }); document.dispatchEvent(e); return e; };

  beforeEach(() => {
    api = { outstanding: vi.fn(() => ok(REPORT)), getGroups: vi.fn(() => ok([])) };
    printer = { print: vi.fn(async (make: any) => { printer.doc = await make(); }) };
  });

  it('opens Receivables as on today, ageing by due date, with the strip and the parties', async () => {
    const { text } = await create();
    const q = api.outstanding.mock.calls[0][0];
    expect(q.basis).toBe('due');
    expect(q.asOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const t = text();
    expect(t).toContain('Mary Thomas Clinic');
    expect(t).toContain('(2,500.00)');
    expect(t).toContain('65,000.00');
    expect(t).not.toContain('Kerala Electricals');
  });

  it('F5 / F6 switch to payables and back; Alt+F5 the bill-wise list; Ctrl+O overdue only', async () => {
    const { c, fixture, text } = await create();
    expect(key('F5').defaultPrevented).toBe(true);
    fixture.detectChanges();
    expect(c.side()).toBe('C');
    expect(text()).toContain('Kerala Electricals Supply');
    key('F6');
    expect(c.side()).toBe('D');
    key('F5', { altKey: true });
    fixture.detectChanges();
    expect(c.mode()).toBe('bills');
    expect(c.bills().map(b => b.bill.refNo)).toEqual(['INV-0412', 'AMC/1226']);
    key('o', { ctrlKey: true });
    expect(c.bills().map(b => b.bill.refNo)).toEqual(['INV-0412']);
  });

  it('Enter opens the party\'s bills, Enter on a bill its voucher with the way back; F6 there a Receipt for the party; Esc back', async () => {
    const { c, router, fixture, text } = await create();
    key('Enter');
    fixture.detectChanges();
    expect(c.partyId()).toBe(39);
    expect(text()).toContain('INV-0412');
    expect(text()).toContain('RV/0001');
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    c.cursor.set(1);
    key('Enter');
    const [path, extras] = nav.mock.calls.find(x => String(x[0]?.[0]).startsWith('/finance/vouchers'))!;
    expect(path).toEqual(['/finance/vouchers/journal']);
    expect(extras!.queryParams).toMatchObject({ open: 71 });
    expect(String(extras!.queryParams!['backName'])).toContain('Outstanding · Receivables › Mary Thomas Clinic');
    nav.mockClear();
    expect(key('F6').defaultPrevented).toBe(true);
    const [p2, e2] = nav.mock.calls.find(x => String(x[0]?.[0]).startsWith('/finance/vouchers'))!;
    expect(p2).toEqual(['/finance/vouchers/receipt']);
    expect(e2!.queryParams).toMatchObject({ open: 'new', ledger: 39 });
    expect(c.side()).toBe('D');
    nav.mockRestore();
    key('Escape');
    expect(c.partyId()).toBeNull();
    expect(c.selParty()?.ledgerId).toBe(39);
  });

  it('Ctrl+L opens the party\'s Ledger report; Ctrl+P prints its statement in the letterhead', async () => {
    const { router } = await create();
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    key('l', { ctrlKey: true });
    const [path, extras] = nav.mock.calls.find(x => x[0]?.[0] === '/finance/reports/ledger')!;
    expect(path).toEqual(['/finance/reports/ledger']);
    expect(extras!.queryParams).toMatchObject({ ledger: 39, p: 'range' });
    expect(key('p', { ctrlKey: true }).defaultPrevented).toBe(true);
    await new Promise(r => setTimeout(r));
    expect(printer.doc.title).toBe('Statement of account · Mary Thomas Clinic');
    expect(printer.doc.blocks[0].text).toContain('Kindly arrange payment');
  });

  it('coming back from a voucher selects the bill; Bill date ageing asks again', async () => {
    const { c } = await create('?pty=39&row=71');
    expect(c.mode()).toBe('lines');
    expect(c.cursor()).toBe(1);
    c.setBasis('bill');
    expect(api.outstanding.mock.calls.at(-1)[0].basis).toBe('bill');
  });

  it('without View the Outstanding is not loaded', async () => {
    const { text } = await create('', { outstanding: { view: false } });
    expect(api.outstanding).not.toHaveBeenCalled();
    expect(text()).toContain('You do not have View on Finance › Outstanding');
  });
});
