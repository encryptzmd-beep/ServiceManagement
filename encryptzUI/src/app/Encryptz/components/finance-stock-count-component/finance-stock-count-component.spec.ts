import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { StockCount, StockCountLine } from '../../Models/StockCountModels';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { ymd } from '../finance-vouchers-component/voucher-rules';
import { FinanceStockCountComponent } from './finance-stock-count-component';
import { addSerial, clearSerials, countHistory, countProblem, countSerials, difference, filterLines, isDifferent, lineNet, mergeSheet, parseCount, scanned, serialsIn, serialsOut, setCount, signed, sumCount, toLine, toSave } from './stock-count-rules';

const raw = (itemId: number, itemName: string, bookQty: number, extra: Partial<StockCountLine> = {}): StockCountLine =>
  ({ itemId, itemName, itemCode: 'C' + itemId, unitSymbol: 'NOS', decimals: 0, bookQty, countedQty: null, unitCost: 100, serials: [], ...extra });
const RELAY = () => raw(1, 'Compressor relay', 141, { unitCost: 235.0651, barcode: '890100' });
const AC = () => raw(2, 'Split AC', 2, { trackSerial: true, unitCost: 33679.9575, serials: ['LG1', 'LG2'].map(serialNo => ({ serialNo, inBook: true, found: false })) });
const PHONE = () => raw(3, 'Samsung S26', 3, { trackBatch: true, trackExpiry: true, batchNo: 'S26-B1', unitCost: 58230 });
const TODAY = '2026-12-27';
const count = (extra: Partial<StockCount> = {}): StockCount => ({ stockCountId: 0, asOn: TODAY, godownId: 3, allItems: false, status: 1, lines: [], ...extra });

(globalThis as any).CSS ??= { escape: (t: string) => t.replace(/[^\w-]/g, c => '\\' + c) };   // jsdom has none

describe('Physical Stock rules', () => {
  it('reads a count: empty is not counted, 0 is none there, = is the book, decimals follow the unit', () => {
    expect(parseCount('', 0, 5)).toBeNull();
    expect(parseCount('0', 0, 5)).toBe(0);
    expect(parseCount('=', 0, 5)).toBe(5);
    expect(parseCount('=', 0, -2)).toBe(0);
    expect(parseCount('1,250.5', 2, 5)).toBe(1250.5);
    expect(parseCount('1.5', 0, 5)).toBeUndefined();
    expect(parseCount('-3', 0, 5)).toBeUndefined();
  });

  it('sums short, extra and net; a line not counted is left out', () => {
    const a = toLine(RELAY()), b = toLine(PHONE()), c = toLine(raw(9, 'Pipe', 4));
    setCount(a, '139'); a.reason = 2; setCount(b, '4');
    expect(difference(a)).toBe(-2);
    expect(sumCount([a, b, c], false)).toEqual({ lines: 3, counted: 2, open: 1, agree: 0, different: 2, short: 470.13, extra: 58230, net: 57759.87, reasons: [{ name: 'Wastage', value: 470.13 }] });
    expect(signed(-2, String)).toBe('−2');
    // once adjusted, the values are those of the movements
    expect(lineNet({ ...a, outValue: 469, inValue: 0 }, true)).toBe(-469);
  });

  it('serial numbers decide the count: one missing and another found is a difference though the quantity agrees', () => {
    const l = toLine(AC());
    l.serials[0].found = true; countSerials(l);
    expect(addSerial(l, 'NEW9', [l])).toBeNull();
    expect(addSerial(l, 'new9', [l])).toContain('already ticked');
    expect(difference(l)).toBe(0);
    expect(isDifferent(l)).toBe(true);
    expect([serialsOut(l), serialsIn(l)]).toEqual([['LG2'], ['NEW9']]);
    clearSerials(l);
    expect([l.countedQty, l.serials.length]).toEqual([null, 2]);
  });

  it('finds what is scanned: a serial number, a code, a barcode', () => {
    const lines = [RELAY(), AC(), PHONE()].map(toLine);
    expect(scanned(lines, 'lg2')).toEqual({ line: lines[1], serialNo: 'LG2' });
    expect(scanned(lines, '890100')!.line).toBe(lines[0]);
    expect(scanned(lines, 'nothing')).toBeNull();
    setCount(lines[0], '=');
    expect(filterLines(lines, 'open', '').length).toBe(2);
    expect(filterLines(lines, 'diff', '').length).toBe(0);
  });

  it('keeps what is counted when the books are read again', () => {
    const a = toLine(RELAY()), s = toLine(AC()), gone = toLine(PHONE());
    setCount(a, '139'); s.serials[1].found = true; countSerials(s); setCount(gone, '1');
    const m = mergeSheet([a, s, gone], [raw(1, 'Compressor relay', 138), AC(), raw(7, 'New item', 6)]);
    const by = (id: number) => m.find(l => l.itemId === id)!;
    expect([by(1).bookQty, by(1).countedQty]).toEqual([138, 139]);
    expect(serialsOut(by(2))).toEqual(['LG1']);
    expect([by(3).bookQty, by(3).countedQty]).toEqual([0, 1]);
    expect(by(7).countedQty).toBeNull();
  });

  it('refuses before the API: lock, year end, a future adjust, batch, a bad number, nothing counted', () => {
    const l = toLine(RELAY());
    expect(countProblem(count(), [l], TODAY, null, false)).toBeNull();
    expect(countProblem(count(), [l], TODAY, null, true)).toBe('Count at least one item first.');
    expect(countProblem(count(), [l], TODAY, '2026-12-31', false)).toContain('31-12-2026');
    expect(countProblem(count({ asOn: '2027-04-01' }), [l], TODAY, null, false)).toBe('The date is after this financial year.');
    expect(countProblem(count({ asOn: '2026-12-31' }), [l], TODAY, null, false)).toBeNull();
    expect(countProblem(count({ asOn: '2026-12-31' }), [l], TODAY, null, true)).toContain('can be adjusted from that day on');
    setCount(l, 'x');
    expect(countProblem(count(), [l], TODAY, null, false)).toBe('Type the counted quantity of Compressor relay as a number.');
    const p = toLine({ ...PHONE(), batchNo: null }); setCount(p, '1');
    expect(countProblem(count(), [p], TODAY, null, false)).toBe('Type the batch number of Samsung S26.');
  });

  it('sends the reason only of a shortage, serial numbers only when counted; history reads the snapshots', () => {
    const a = toLine(RELAY()), b = toLine(PHONE()), s = toLine(AC());
    setCount(a, '139'); setCount(b, '4'); b.reason = 3;
    expect(toSave(count(), [a, b, s]).lines.map(l => [l.countedQty, l.reason, l.serials.length])).toEqual([[139, 1, 0], [4, null, 0], [null, null, 0]]);
    expect(toSave(count(), [{ ...toLine(PHONE()), added: true }]).lines).toEqual([]);   // added and left empty
    const h = countHistory([
      { auditId: 1, version: 1, action: 'C', snapshot: JSON.stringify({ voucherNo: 'PS/0001', items: [{ item: 'Compressor relay', book: 141, counted: 139, reason: 'Wastage' }] }), changedByName: 'Leo', changedAt: '2026-12-27T10:00:00' },
      { auditId: 2, version: 2, action: 'X', snapshot: JSON.stringify({ reason: 'Counted twice' }), changedByName: 'Leo', changedAt: '2026-12-27T11:00:00' }]);
    expect(h.changes.get(1)).toContainEqual({ field: 'Compressor relay', old: '—', new: '141 → 139 · Wastage' });
    expect(h.changes.get(2)).toEqual([{ field: 'Cancelled', old: '', new: 'Counted twice' }]);
  });
});

describe('FinanceStockCountComponent', () => {
  const ok = (data: any, message = '') => of({ success: true, message, data });
  const today = ymd(new Date());
  let api: any;
  let params: BehaviorSubject<any>;
  const ALL = { view: true, create: true, edit: true, delete: true };
  const saved = (extra: Partial<StockCount> = {}): StockCount => ({ ...count({ stockCountId: 5, asOn: today + 'T00:00:00', godownName: 'Back store', version: 7, showValue: true }), lines: [{ ...RELAY(), countedQty: 139 }, AC(), PHONE()], ...extra });

  const create = async (rights: any = ALL) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, physicalStock: rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceStockCountComponent],
      providers: [provideRouter([]), { provide: FinanceService, useValue: api }, { provide: DialogService, useValue: { confirm: async () => true } },
        { provide: ActivatedRoute, useValue: { snapshot: { data: {} }, queryParamMap: params } }],
    });
    vi.spyOn(TestBed.inject(Router), 'navigate').mockImplementation(async (_c: any, x: any) => { const q = x.queryParams; params.next(convertToParamMap(q.open ? { open: String(q.open) } : {})); return true; });
    const f = TestBed.createComponent(FinanceStockCountComponent);
    await settle(f);
    return f;
  };
  const settle = async (f: any) => { f.detectChanges(); await new Promise(r => setTimeout(r)); f.detectChanges(); };
  const text = (f: any) => ((f.nativeElement as HTMLElement).textContent ?? '').replace(/\s+/g, ' ');
  const box = (f: any, name: string) => f.nativeElement.querySelector(`[aria-label^="Counted ${name}"]`) as HTMLInputElement;
  const put = (f: any, name: string, v: string) => { const b = box(f, name); b.value = v; b.dispatchEvent(new Event('input')); f.detectChanges(); };

  beforeEach(() => {
    params = new BehaviorSubject(convertToParamMap({}));
    api = {
      newStockCount: vi.fn(() => ok({ voucherTypeId: 14, locationId: 1, seriesId: 14, voucherDate: today, booksStart: '2026-04-01', series: [{ seriesId: 14, name: 'Main', method: 1 }], narrations: [] })),
      getGodowns: () => ok({ multipleGodowns: true, branches: [], godowns: [{ godownId: 3, locationId: 1, locationName: 'Koratty', name: 'Back store', isDefault: true, isActive: true }, { godownId: 8, locationId: 2, locationName: 'Kochi', name: 'Kochi store', isDefault: true, isActive: true }] }),
      itemPage: () => ok({ groups: [{ itemGroupId: 1, parentId: null, name: 'Spares' }], units: [{ unitId: 1, decimals: 0 }] }),
      listStockCounts: vi.fn(() => ok({ allCount: 2, countingCount: 1, adjustedCount: 1, showValue: true, hasMore: false, rows: [
        { stockCountId: 5, voucherNo: null, asOn: today, godownName: 'Back store', status: 1, userName: 'Leo', lines: 3, counted: 1, different: 1, shortValue: 470.13, extraValue: 0 },
        { stockCountId: 4, voucherNo: 'PS/0001', asOn: today, godownName: 'Main godown', status: 2, userName: 'Leo', lines: 7, counted: 6, different: 2, shortValue: 100, extraValue: 58230 }] })),
      stockCountSheet: vi.fn((q: any) => ok({ updating: 0, showValue: true, lines: [q.id ? { ...RELAY(), countedQty: 139 } : RELAY(), AC(), PHONE()] })),
      getStockCount: vi.fn(() => ok(saved())),
      stockCountOfVoucher: vi.fn(() => ok(saved({ status: 2, voucherId: 77, voucherNo: 'PS/0001', changedItems: 1 }))),
      stockCountHistory: () => ok([]),
      saveStockCount: vi.fn(() => ok({ stockCountId: 5, warnings: [], bookChanged: false }, 'Count saved.')),
      adjustStockCount: vi.fn(() => ok({ stockCountId: 5, voucherId: 77, voucherNo: 'PS/0001', warnings: [], bookChanged: false }, 'PS/0001: stock adjusted.')),
      cancelStockCount: vi.fn(() => ok({ stockCountId: 5, warnings: [], bookChanged: false }, 'Cancelled.')),
    };
  });

  it('lists the counts; a count without its number says when it gets one; values only with the right', async () => {
    const f = await create();
    expect(text(f)).toContain('given on Adjust');
    expect(text(f)).toContain('PS/0001');
    expect(text(f)).toContain('6 of 7');
    expect(text(f)).toContain('+58,130.00');
    api.listStockCounts = vi.fn(() => ok({ allCount: 0, countingCount: 0, adjustedCount: 0, showValue: false, hasMore: false, rows: [] }));
    expect(text(await create())).not.toContain('Net value');
  });

  it('without View it says so', async () => {
    expect(text(await create({ view: false }))).toContain('You do not have View on Finance › Physical Stock');
  });

  it('a new count reads the branch godown; typing, = and the difference; saved, not adjusted', async () => {
    params.next(convertToParamMap({ open: 'new' }));
    const f = await create(), c = f.componentInstance;
    expect(api.stockCountSheet).toHaveBeenCalledWith(expect.objectContaining({ godownId: 3, asOn: today, id: null }));
    expect(c.branchGodowns().map(g => g.name)).toEqual(['Back store']);
    expect(c.dirty()).toBe(false);
    put(f, 'Compressor relay', '139'); put(f, 'Samsung', '=');
    expect(box(f, 'Samsung').value).toBe('3');
    expect(c.sum()).toEqual(expect.objectContaining({ counted: 2, open: 1, agree: 1, different: 1, net: -470.13 }));
    expect(text(f)).toContain('1 line is not counted: it stays as in the books.');
    c.onSave();
    expect(api.saveStockCount.mock.calls[0][0].lines.map((l: any) => l.countedQty)).toEqual([139, null, 3]);
    expect(api.adjustStockCount).not.toHaveBeenCalled();
    await settle(f);
    expect(c.mode()).toBe('edit');                 // the saved count is open to go on counting
    expect(c.form()!.stockCountId).toBe(5);
  });

  it('changing only the reason of a shortage is a change', async () => {
    params.next(convertToParamMap({ open: '5' }));
    const c = (await create()).componentInstance;
    expect(c.dirty()).toBe(false);
    c.setReason(c.lines().find(l => l.itemId === 1)!, 2);
    expect(c.dirty()).toBe(true);
  });

  it('Hide book quantity hides book, difference and value', async () => {
    params.next(convertToParamMap({ open: '5' }));
    const f = await create();
    f.componentInstance.hideBook.set(true); f.detectChanges();
    expect(f.nativeElement.querySelector('.ct.blind')).not.toBeNull();
    expect(text(f)).not.toContain('Net change of the stock value');
    expect(text(f)).not.toContain('Different 1');
  });

  it('Adjust asks first, saves a new count, then adjusts that version', async () => {
    params.next(convertToParamMap({ open: 'new' }));
    const f = await create(), c = f.componentInstance;
    put(f, 'Compressor relay', '139');
    c.onAdjust(); f.detectChanges();
    expect(text(f)).toContain('Adjust the stock of Back store');
    expect(api.saveStockCount).not.toHaveBeenCalled();
    await c.confirmAdjust();
    expect(api.saveStockCount).toHaveBeenCalledTimes(1);
    expect(api.adjustStockCount.mock.calls[0][0]).toEqual(expect.objectContaining({ stockCountId: 5, version: 7, seriesId: 14 }));
  });

  it('books that moved meanwhile are read again, the count stays', async () => {
    params.next(convertToParamMap({ open: '5' }));
    const f = await create(), c = f.componentInstance;
    api.adjustStockCount = vi.fn(() => of({ success: false, message: 'The book stock has changed.', data: { stockCountId: 5, warnings: [], bookChanged: true } }));
    api.stockCountSheet = vi.fn(() => ok({ updating: 0, showValue: true, lines: [raw(1, 'Compressor relay', 140, { countedQty: 139 }), AC(), PHONE()] }));
    c.onAdjust();
    await c.confirmAdjust();
    const relay = c.lines().find(l => l.itemId === 1)!;
    expect([relay.bookQty, relay.countedQty]).toEqual([140, 139]);
    expect(c.notice()).toBe('The book stock has changed.');
  });

  it('from the item ledger an adjusted count opens in view, says the books changed, and only adjusts when edited', async () => {
    params.next(convertToParamMap({ voucher: '77' }));
    const f = await create(), c = f.componentInstance;
    expect(api.stockCountOfVoucher).toHaveBeenCalledWith(77);
    expect(c.mode()).toBe('view');
    expect(text(f)).toContain('The book stock of 1 item has changed since this count.');
    await c.workOutAgain(); f.detectChanges();
    expect(text(f)).not.toContain('Save count');
    c.onSave();
    expect(c.adjustAsk()).toBe(true);
    expect(api.saveStockCount).not.toHaveBeenCalled();
  });

  it('with Create only the count is saved, not adjusted; without Delete there is no Cancel', async () => {
    params.next(convertToParamMap({ open: 'new' }));
    const c = (await create({ view: true, create: true, edit: false, delete: false })).componentInstance;
    expect([c.canSave(), c.canAdjust(), c.canCancel()]).toEqual([true, false, false]);
  });

  it('Cancel needs a reason', async () => {
    params.next(convertToParamMap({ open: '5' }));
    const c = (await create()).componentInstance;
    c.onCancelDoc();
    c.confirmCancel();
    expect(api.cancelStockCount).not.toHaveBeenCalled();
    c.reason.set('Counted twice'); c.confirmCancel();
    expect(api.cancelStockCount).toHaveBeenCalledWith(5, { version: 7, reason: 'Counted twice' });
  });
});
