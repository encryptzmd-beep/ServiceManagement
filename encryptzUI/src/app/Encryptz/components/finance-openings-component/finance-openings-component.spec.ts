import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { FinanceOpeningsComponent } from './finance-openings-component';
import {
  addDays, bandOf, billsProblem, naturalSide, nextBillNo, overdueText, parseAmount, sourceOf, totals,
} from './openings-rules';

describe('opening balances rules', () => {
  it('starts assets and expenses on Dr, liabilities and income on Cr', () => {
    expect(naturalSide(1)).toBe('D');
    expect(naturalSide(4)).toBe('D');
    expect(naturalSide(2)).toBe('C');
    expect(naturalSide(3)).toBe('C');
    expect([2, 1, 3, 4].map(bandOf)).toEqual(['liab', 'asset', 'pl', 'pl']);
  });

  it('knows where an opening comes from', () => {
    expect(sourceOf({ isBillWise: true, trackBy: 2, ledgerKind: 1 })).toBe('bills');
    expect(sourceOf({ isBillWise: false, trackBy: 1, ledgerKind: 0 })).toBe('split');
    expect(sourceOf({ isBillWise: false, trackBy: 0, ledgerKind: 7, systemKey: 'OPENING_STOCK' })).toBe('stock');
    expect(sourceOf({ isBillWise: false, trackBy: 0, ledgerKind: 7, systemKey: 'CLOSING_STOCK' })).toBe('auto');
    expect(sourceOf({ isBillWise: false, trackBy: 0, ledgerKind: 2 })).toBe('typed');
  });

  it('reads amounts typed the Indian way and refuses anything else', () => {
    expect(parseAmount('1,85,000.00')).toBe(185000);
    expect(parseAmount('12400.5')).toBe(12400.5);
    expect(parseAmount('')).toBe(0);
    expect(parseAmount('12a')).toBeNull();
    expect(parseAmount('-5')).toBeNull();
  });

  it('adds up Dr and Cr and shows the difference', () => {
    expect(totals([{ amount: 300000, drCr: 'C' }, { amount: 12400, drCr: 'D' }, { amount: 185000, drCr: 'D' }, { amount: 0.1, drCr: 'D' }, { amount: 0.2, drCr: 'D' }]))
      .toEqual({ dr: 197400.3, cr: 300000, diff: -102599.7 });
  });

  it('dates bills: due after the credit days, overdue on the books start, next number', () => {
    expect(addDays('2026-02-12', 30)).toBe('2026-03-14');
    expect(overdueText({ refType: 1, dueDate: '2026-03-14' }, '2026-04-01')).toEqual({ text: '18 days', late: true });
    expect(overdueText({ refType: 1, dueDate: '2026-04-04' }, '2026-04-01')).toEqual({ text: 'not due', late: false });
    expect(overdueText({ refType: 2, dueDate: null }, '2026-04-01').text).toBe('paid in advance');
    expect(nextBillNo('KES/2025/1184')).toBe('KES/2025/1185');
    expect(nextBillNo('B-009')).toBe('B-010');
    expect(nextBillNo('OB')).toBe('OB-2');
  });

  it('refuses a bill after the books start, a bill number twice and a missing cost centre', () => {
    const b = (o: Record<string, unknown>) => ({ openingBillId: 0, refType: 1, billNo: 'B1', billDate: '2026-03-01', dueDate: null, amount: 100, drCr: 'D', ...o }) as any;
    expect(billsProblem([b({})], 0, '2026-04-01')).toBeNull();
    expect(billsProblem([b({ billDate: '2026-04-02' })], 0, '2026-04-01')).toContain('after the books start');
    expect(billsProblem([b({}), b({ billNo: 'b1' })], 0, '2026-04-01')).toBe('Bill number b1 is used twice.');
    expect(billsProblem([b({ refType: 2, billNo: 'On account' }), b({ refType: 2, billNo: 'On account' })], 0, null)).toBeNull();
    expect(billsProblem([b({})], 1, null)).toContain('cost centre');
    expect(billsProblem([b({ costCentreId: 3 })], 2, null)).toContain('project');
    expect(billsProblem([b({ billNo: '' })], 0, null)).toContain('bill number');
    expect(billsProblem([b({ amount: '', billNo: '' })], 0, null)).toBeNull();   // an empty line is skipped
  });
});

describe('FinanceOpeningsComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  let api: any;

  const r = (o: Record<string, unknown>) => ({
    ledgerId: 1, name: 'x', groupId: 1, groupName: 'g', nature: 1, ledgerKind: 0, isBillWise: false, trackBy: 0, creditDays: null,
    systemKey: null, isActive: true, amount: 0, drCr: 'D', billCount: 0, splitCount: 0, ...o,
  });
  const ROWS = [
    r({ ledgerId: 10, name: 'Capital — Leo Joseph', groupName: 'Capital Account', nature: 2, amount: 300000, drCr: 'C' }),
    r({ ledgerId: 11, name: 'Kerala Electricals Supply', groupName: 'Sundry Creditors', nature: 2, ledgerKind: 1, isBillWise: true, creditDays: 30, amount: 45000, drCr: 'C', billCount: 2 }),
    r({ ledgerId: 12, name: 'Cash', groupName: 'Cash-in-Hand', ledgerKind: 3, amount: 12400 }),
    r({ ledgerId: 13, name: 'Federal Bank', groupName: 'Bank Accounts', ledgerKind: 2 }),
    r({ ledgerId: 14, name: 'Advance to Contractors', groupName: 'Loans & Advances (Asset)', trackBy: 2, amount: 60500, splitCount: 3 }),
    r({ ledgerId: 15, name: 'Opening Stock', groupName: 'Stock-in-Hand', ledgerKind: 7, systemKey: 'OPENING_STOCK' }),
    r({ ledgerId: 16, name: 'Office Rent', groupName: 'Indirect Expenses', nature: 4 }),
  ];

  const create = async (edit = true, query = '') => {
    api = {
      me: () => ok({ userId: 1, isOwner: false, enabled: true, openings: { create: false, edit }, ledgers: { create: edit } }),
      getGroups: () => ok([]),
      getStructure: () => ok({
        branches: [{ locationId: 5, locationName: 'Koratty', isActive: true, isHeadOffice: true }, { locationId: 6, locationName: 'Chalakudy', isActive: true, isHeadOffice: false }],
        costCentres: [{ costCentreId: 1, locationId: 5, name: 'General', isDefault: true, isActive: true }, { costCentreId: 2, locationId: 5, name: 'Projects', isDefault: false, isActive: true },
          { costCentreId: 9, locationId: 6, name: 'Other branch', isDefault: true, isActive: true }],
        projects: [{ finProjectId: 1, costCentreId: 1, locationId: 5, name: 'General', isDefault: true, isActive: true, status: 1 },
          { finProjectId: 2, costCentreId: 2, locationId: 5, name: 'Lakeshore Mall wiring', isDefault: false, isActive: true, status: 1 }],
      }),
      getOpenings: vi.fn(() => ok({ booksStart: '2026-04-01T00:00:00', rows: ROWS.map(x => ({ ...x })) })),
      saveOpenings: vi.fn(() => ok(2)),
      getOpeningSplits: vi.fn(() => ok([{ openingSplitId: 1, costCentreId: 1, finProjectId: 1, amount: 8000, drCr: 'D' }])),
      saveOpeningSplits: vi.fn(() => ok(14)),
      getOpeningBills: vi.fn(() => ok([{ openingBillId: 1, refType: 1, billNo: 'KES/2025/1184', billDate: '2026-02-12T00:00:00', dueDate: '2026-03-14T00:00:00', amount: 18500, drCr: 'C' }])),
      saveOpeningBills: vi.fn(() => ok(11)),
      itemGroupTree: () => ok({ groups: [], primaryCount: 0 }),
      stockOpenings: vi.fn(() => ok({ booksStart: null, multipleGodowns: false, itemCount: 0, withStock: 0, value: 0, branchValue: 0, godowns: [], rows: [] })),
    };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceOpeningsComponent],
      providers: [provideRouter([{ path: 'finance/masters/openings', component: FinanceOpeningsComponent }]), { provide: FinanceService, useValue: api }],
    });
    await TestBed.inject(Router).navigateByUrl('/finance/masters/openings' + query);
    const fixture = TestBed.createComponent(FinanceOpeningsComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  };

  it('shows the books start, the head office and the totals with the difference', async () => {
    const f = await create();
    const c = f.componentInstance;
    expect(c.branchId()).toBe(5);
    expect(api.getOpenings).toHaveBeenCalledWith(5);
    expect(c.sums()).toEqual({ dr: 72900, cr: 345000, diff: -272100 });
    const text = f.nativeElement.textContent as string;
    expect(text).toContain('01-04-2026');
    expect(text).toContain('Dr side is short');
    // liabilities first, then assets; P&L ledgers folded
    expect(c.bands().map(b => b.id)).toEqual(['liab', 'asset', 'pl']);
    expect(text).not.toContain('Office Rent');
  });

  it('types an amount, D / C set the side, Ctrl+A saves only the changed rows', async () => {
    const f = await create();
    const c = f.componentInstance;
    const bank = c.rows().find(x => x.ledgerId === 13)!;
    c.type(bank, '1,85,000');
    c.amountKey(new KeyboardEvent('keydown', { key: 'd' }), bank);
    const cash = c.rows().find(x => x.ledgerId === 12)!;
    c.type(cash, '12,400.00');                       // same as saved: not a change
    c.setSide(c.rows().find(x => x.ledgerId === 10)!, 'D');
    expect(c.changed().map(x => x.ledgerId)).toEqual([10, 13]);
    expect(c.sums().dr).toBe(72900 + 185000 + 300000);
    c.onSave();
    expect(api.saveOpenings).toHaveBeenCalledWith(5, [{ ledgerId: 10, amount: 300000, drCr: 'D' }, { ledgerId: 13, amount: 185000, drCr: 'D' }]);
  });

  it('never sends a bill-wise party, a split ledger or stock as typed', async () => {
    const c = (await create()).componentInstance;
    c.setSide(c.rows().find(x => x.ledgerId === 11)!, 'D');
    c.setSide(c.rows().find(x => x.ledgerId === 14)!, 'C');
    expect(c.changed()).toEqual([]);
  });

  it('Esc discards the typed changes', async () => {
    const c = (await create()).componentInstance;
    c.type(c.rows().find(x => x.ledgerId === 13)!, '500');
    expect(c.dirty()).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(c.dirty()).toBe(false);
  });

  it('opens the split rows of a project ledger and saves them for the branch', async () => {
    const f = await create();
    const c = f.componentInstance;
    c.openRow(c.rows().find(x => x.ledgerId === 14)!);
    f.detectChanges();
    expect(api.getOpeningSplits).toHaveBeenCalledWith(14, 5);
    // only the projects of this branch's cost centres, the default first
    expect(c.splitOptions().map(o => o.key)).toEqual(['1:1', '2:2']);
    c.addSplit();
    c.splitLines()[1].amount = '12,500';
    c.splitTouch();
    expect(c.splitTotal().diff).toBe(20500);
    c.onSave();
    expect(api.saveOpeningSplits).toHaveBeenCalledWith(14, 5, [
      { openingSplitId: 0, costCentreId: 1, finProjectId: 1, amount: 8000, drCr: 'D' },
      { openingSplitId: 0, costCentreId: 2, finProjectId: 2, amount: 12500, drCr: 'D' },
    ]);
  });

  it('opens a party from ?ledger=, adds a bill due after its credit days and saves the bills', async () => {
    const f = await create(true, '?ledger=11');
    const c = f.componentInstance;
    expect(c.tab()).toBe('bills');
    expect(api.getOpeningBills).toHaveBeenCalledWith(11, 5);
    expect(c.bills()[0].billDate).toBe('2026-02-12');
    expect(c.overdue(c.bills()[0])).toEqual({ text: '18 days', late: true });
    c.addBill(true);                                   // Ctrl+D: copy line above, next number
    const b = c.bills()[1];
    expect(b.billNo).toBe('KES/2025/1185');
    c.billDate(b, '2026-03-05');
    expect(b.dueDate).toBe('2026-04-04');
    b.amount = '31,500';
    c.billsTouch();
    expect(c.billTotal().diff).toBe(-50000);
    c.onSave();
    expect(api.saveOpeningBills).toHaveBeenCalledWith(11, 5, [
      expect.objectContaining({ billNo: 'KES/2025/1184', amount: 18500, drCr: 'C' }),
      expect.objectContaining({ billNo: 'KES/2025/1185', billDate: '2026-03-05', dueDate: '2026-04-04', amount: 31500, drCr: 'C' }),
    ]);
  });

  it('refuses a bill dated after the books start before sending it', async () => {
    const c = (await create(true, '?ledger=11')).componentInstance;
    c.billDate(c.bills()[0], '2026-04-10');
    c.onSave();
    expect(api.saveOpeningBills).not.toHaveBeenCalled();
  });

  it('all branches and a user without the Edit right are read only', async () => {
    const f = await create(false);
    expect(f.componentInstance.editable()).toBe(false);
    expect((f.nativeElement.querySelector('.amt-in') as HTMLInputElement).disabled).toBe(true);
    const g = await create(true);
    await g.componentInstance.setBranch(0);
    expect(api.getOpenings).toHaveBeenLastCalledWith(null);
    expect(g.componentInstance.editable()).toBe(false);
  });
  it('Alt+C opens the new-ledger popup; the saved ledger joins the grid and is shown, and the amounts typed so far stay', async () => {
    const f = await create();
    const c = f.componentInstance;
    const bank = c.rows().find((x: any) => x.ledgerId === 13)!;
    c.type(bank, '1,85,000');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', altKey: true, bubbles: true }));
    expect(c.ledgerAsk()).toEqual({ name: '', from: 'Opening Balances' });
    api.getOpenings = vi.fn(() => ok({ booksStart: '2026-04-01T00:00:00', rows: [...ROWS.map(x => ({ ...x })), r({ ledgerId: 17, name: 'Courier Charges', groupName: 'Indirect Expenses', nature: 4 })] }));
    c.onLedgerCreated({ ledgerId: 17, name: 'Courier Charges' } as any);
    expect(c.ledgerAsk()).toBeNull();
    expect(c.plOpen()).toBe(true);
    expect(c.search()).toBe('Courier Charges');
    expect(c.changed().map((x: any) => x.ledgerId)).toEqual([13]);
  });

  it('Alt+C does nothing for someone who cannot change openings or create ledgers', async () => {
    const c = (await create(false)).componentInstance;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', altKey: true, bubbles: true }));
    expect(c.ledgerAsk()).toBeNull();
  });
});

describe('FinanceOpeningsComponent › Stock tab', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  it('Alt+3 opens the Stock tab for the branch; the Opening Stock row shows its value read only', async () => {
    const api: any = {
      me: () => ok({ userId: 1, isOwner: false, enabled: true, openings: { create: false, edit: true }, ledgers: { create: false } }),
      getGroups: () => ok([]),
      getStructure: () => ok({ branches: [{ locationId: 5, locationName: 'Koratty', isActive: true, isHeadOffice: true }], costCentres: [], projects: [] }),
      getOpenings: vi.fn(() => ok({ booksStart: '2026-04-01T00:00:00', rows: [
        { ledgerId: 15, name: 'Opening Stock', groupId: 1, groupName: 'Stock-in-Hand', nature: 1, ledgerKind: 7, isBillWise: false, trackBy: 0, creditDays: null,
          systemKey: 'OPENING_STOCK', isActive: true, amount: 9050, drCr: 'D', billCount: 0, splitCount: 0 }] })),
      itemGroupTree: () => ok({ groups: [], primaryCount: 0 }),
      stockOpenings: vi.fn(() => ok({ booksStart: null, multipleGodowns: false, itemCount: 0, withStock: 0, value: 0, branchValue: 0, godowns: [], rows: [] })),
    };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceOpeningsComponent],
      providers: [provideRouter([{ path: 'finance/masters/openings', component: FinanceOpeningsComponent }]), { provide: FinanceService, useValue: api }],
    });
    await TestBed.inject(Router).navigateByUrl('/finance/masters/openings');
    const f = TestBed.createComponent(FinanceOpeningsComponent);
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
    expect(f.componentInstance.sums().dr).toBe(9050);
    expect(f.nativeElement.textContent).toContain('from the Stock tab ›');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '3', altKey: true }));
    await f.whenStable();
    f.detectChanges();
    expect(f.componentInstance.tab()).toBe('stock');
    expect(api.stockOpenings).toHaveBeenCalledWith({ locationId: 5, take: 5000 });
    expect(f.nativeElement.querySelector('app-finance-stock-openings')).not.toBeNull();
  });
});
