import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { FinanceRecurringComponent } from './finance-recurring-component';

const RENT = {
  scheduleId: 4, name: 'Office rent', voucherId: 12, voucherNo: 'JV/0012', voucherTypeId: 5, voucherTypeName: 'Journal', voucherAmount: 25000,
  seriesId: 5, seriesName: 'Main', frequency: 3, dayOfMonth: 1, startDate: '2027-01-01T00:00:00', endDate: null, maxRuns: 12, runsDone: 0,
  nextDate: '2027-01-01T00:00:00', autoPost: false, narrationTemplate: 'Rent for {month}', askAmount: false, isActive: true,
  dueDates: ['2027-01-01T00:00:00'], upcoming: ['2027-01-01T00:00:00', '2027-02-01T00:00:00', '2027-03-01T00:00:00'],
};
const POWER = { ...RENT, scheduleId: 5, name: 'Electricity', askAmount: true, dueDates: [], nextDate: '2027-02-05T00:00:00', dayOfMonth: 5, maxRuns: null, endDate: '2027-03-31T00:00:00', isActive: false };
const BATCH = {
  batchId: 3, batchNo: 'B-0003', source: 1, sourceVoucherId: 12, sourceVoucherNo: 'JV/0012', madeAt: '2026-12-21T10:00:00', madeByName: 'Anil', status: 1,
  voucherCount: 2, total: 50000, vouchers: [
    { batchId: 3, voucherId: 13, voucherTypeId: 5, voucherNo: 'JV/0013', voucherDate: '2027-01-01T00:00:00', amount: 25000, status: 1 },
    { batchId: 3, voucherId: 14, voucherTypeId: 5, voucherNo: 'JV/0014', voucherDate: '2027-02-01T00:00:00', amount: 25000, status: 1 },
  ],
};

describe('FinanceRecurringComponent', () => {
  const ok = (data: any, message = '') => of({ success: true, message, data });
  let api: any;
  let query: BehaviorSubject<any>;

  const create = async (recurring: any = { view: true, create: true, edit: true, delete: true }, journal: any = { create: true }) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, recurring, journal });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceRecurringComponent],
      providers: [provideRouter([]), { provide: FinanceService, useValue: api },
        { provide: ActivatedRoute, useValue: { snapshot: { data: {} }, queryParamMap: query } }],
    });
    const f = TestBed.createComponent(FinanceRecurringComponent);
    f.detectChanges();
    await new Promise(r => setTimeout(r));
    f.detectChanges();
    return f;
  };
  const el = (f: any) => f.nativeElement as HTMLElement;

  beforeEach(() => {
    query = new BehaviorSubject(convertToParamMap({}));
    api = {
      recurringList: vi.fn(() => ok({ schedules: structuredClone([RENT, POWER]), dueCount: 1, today: '2027-01-02T00:00:00' })),
      batches: vi.fn(() => ok(structuredClone([BATCH]))),
      recurringPost: vi.fn(() => ok({ batchId: 4, count: 1, voucherNos: ['JV/0015'] }, 'JV/0015 posted.')),
      recurringActive: vi.fn(() => ok(4, 'Office rent paused.')),
      recurringNew: vi.fn(() => ok({ ...structuredClone(RENT), scheduleId: 0, name: 'JV/0012 every month', dueDates: [], upcoming: [] })),
      recurringGet: vi.fn(() => ok(structuredClone(RENT))),
      recurringSave: vi.fn(() => ok(4, 'Schedule saved.')),
      undoBatch: vi.fn(() => ok(3, 'B-0003 undone: 2 vouchers cancelled.')),
      newVoucher: vi.fn(() => ok({ series: [{ seriesId: 5, name: 'Main', method: 1 }] })),
      listVouchers: vi.fn(() => ok({ rows: [], hasMore: false })),
    };
  });

  it('lists the schedules with how often, the next date and the state; the Due bar counts the due ones', async () => {
    const f = await create();
    const text = el(f).textContent!;
    expect(text).toContain('Office rent');
    expect(text).toContain('Month, day 1');
    expect(text).toContain('Paused');
    expect(f.componentInstance.due().map(s => s.scheduleId)).toEqual([4]);
  });

  it('without View on Recurring the page says so', async () => {
    const f = await create({ view: false });
    expect(el(f).textContent).toContain('You do not have View on Finance › Recurring');
    expect(api.recurringList).not.toHaveBeenCalled();
  });

  it('posts a due schedule; one that asks for its amount waits for it', async () => {
    const f = await create();
    const c = f.componentInstance;
    expect(await c.post(c.schedules()[0])).toBe(true);
    expect(api.recurringPost).toHaveBeenCalledWith(4, null);
    expect(await c.post(c.schedules()[1])).toBe(false);              // asks the amount
    c.setAmount(5, 1840);
    expect(await c.post(c.schedules()[1])).toBe(true);
    expect(api.recurringPost).toHaveBeenLastCalledWith(5, 1840);
  });

  it('refuses to post without Edit on Recurring or Create on the voucher type', async () => {
    let f = await create({ view: true, edit: false });
    expect(await f.componentInstance.post(f.componentInstance.schedules()[0])).toBe(false);
    f = await create(undefined, { create: false });
    expect(await f.componentInstance.post(f.componentInstance.schedules()[0])).toBe(false);
    expect(api.recurringPost).not.toHaveBeenCalled();
  });

  it('a new schedule from a voucher: the form, the next three dates, saved', async () => {
    query.next(convertToParamMap({ from: '12' }));
    const f = await create();
    const c = f.componentInstance;
    expect(api.recurringNew).toHaveBeenCalledWith(12);
    expect(c.view()).toBe('form');
    expect(c.upcomingText()).toBe('01-01-2027 · 01-02-2027 · 01-03-2027');
    expect(c.narrationOn(c.form()!)).toBe('Rent for January 2027');
    c.form()!.name = '  '; c.onSave();
    expect(api.recurringSave).not.toHaveBeenCalled();
    c.form()!.name = 'Office rent'; c.onSave();
    expect(api.recurringSave).toHaveBeenCalledWith(expect.objectContaining({ scheduleId: 0, name: 'Office rent', voucherId: 12, autoPost: false }));
  });

  it('Alt+X pauses the selected schedule; 3 shows the batches', async () => {
    const f = await create();
    expect(el(f).querySelector('[data-tb="cancel"]')!.textContent).toContain('Alt+X');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', altKey: true }));
    expect(api.recurringActive).toHaveBeenCalledWith(4, false);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '3' }));
    f.detectChanges();
    expect(f.componentInstance.tab()).toBe('batches');
    expect(el(f).textContent).toContain('B-0003');
  });

  it('undo a batch asks the reason; without Delete it is refused', async () => {
    let f = await create();
    const c = f.componentInstance;
    c.askUndo(c.batches()[0]);
    expect(c.undoOf()?.batchId).toBe(3);
    expect(c.liveVouchers(c.batches()[0])).toBe('JV/0013 and JV/0014');
    const three = { ...c.batches()[0], vouchers: [13, 14, 15].map(n => ({ ...c.batches()[0].vouchers[0], voucherNo: `JV/00${n}` })) };
    expect(c.liveVouchers(three)).toBe('JV/0013, JV/0014 and JV/0015');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', altKey: true }));
    expect(api.recurringActive).not.toHaveBeenCalled();             // not while the undo box is open
    const held = { ...c.batches()[0], vouchers: [], waiting: 2 };
    expect(c.canUndo(held)).toBe(true); expect(c.canUndo({ ...held, waiting: 0 })).toBe(false);   // copies waiting for approval can be undone too
    expect(c.batchVouchers(held)).toBe('2 waiting for approval');
    c.confirmUndo();
    expect(api.undoBatch).not.toHaveBeenCalled();                    // no reason yet
    c.undoReason.set('Wrong month'); c.confirmUndo();
    expect(api.undoBatch).toHaveBeenCalledWith(3, 'Wrong month');

    f = await create({ view: true, create: true, edit: true, delete: false });
    f.componentInstance.askUndo(f.componentInstance.batches()[0]);
    expect(f.componentInstance.undoOf()).toBeNull();
  });
});
