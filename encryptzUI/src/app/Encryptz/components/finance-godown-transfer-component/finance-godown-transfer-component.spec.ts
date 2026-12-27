import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { GodownStockRow, GodownTransfer } from '../../Models/GodownTransferModels';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { ymd } from '../finance-vouchers-component/voucher-rules';
import { FinanceGodownTransferComponent } from './finance-godown-transfer-component';
import { after, fromSaved, fromStock, left, mergeStock, parseQty, rowItems, scanned, serialRows, setQty, sumMoves, takeAll, tickSerial, toSave, transferHistory, transferProblem, usable } from './godown-transfer-rules';

const TODAY = '2026-12-27';
const raw = (itemId: number, itemName: string, fromQty: number, extra: Partial<GodownStockRow> = {}): GodownStockRow =>
  ({ itemId, itemName, itemCode: 'C' + itemId, unitSymbol: 'NOS', decimals: 0, fromQty, toQty: 0, unitCost: 100, serials: [], ...extra });
const RELAY = () => raw(1, 'Compressor relay', 141, { unitCost: 235.0651, barcode: '890100', toQty: 5 });
const AC = () => raw(2, 'Split AC', 3, { trackSerial: true, unitCost: 33679.96, serials: ['LG1', 'LG2', 'LG3'] });
const PHONE = () => raw(3, 'Samsung S26', 3, { trackBatch: true, batchNo: 'S26-B1', expiryDate: '2027-12-31T00:00:00', unitCost: 58230 });
const doc = (extra: Partial<GodownTransfer> = {}): GodownTransfer => ({ voucherId: 0, voucherDate: TODAY, fromGodownId: 3, toGodownId: 1, status: 1, lines: [], ...extra });

(globalThis as any).CSS ??= { escape: (t: string) => t.replace(/[^\w-]/g, c => '\\' + c) };   // jsdom has none

describe('Godown Transfer rules', () => {
  it('reads a quantity: = is all of it, decimals follow the unit; what is left and what the other godown has', () => {
    expect([parseQty('', 0, 5), parseQty('=', 0, 5), parseQty('=', 0, -2), parseQty('1,250.5', 2, 5)]).toEqual([0, 5, 0, 1250.5]);
    expect([parseQty('1.5', 0, 5), parseQty('-3', 0, 5), parseQty('x', 0, 5)]).toEqual([undefined, undefined, undefined]);
    const l = fromStock(RELAY());
    setQty(l, '20');
    expect([left(l), after(l)]).toEqual([121, 25]);
    setQty(l, '=');
    expect([l.text, left(l)]).toEqual(['141', 0]);
  });

  it('the ticked serial numbers are the quantity; one that left the godown is shown and refused', () => {
    const l = fromStock(AC());
    tickSerial(l, 'LG1'); tickSerial(l, 'LG2'); tickSerial(l, 'lg1');
    expect([l.qty, l.serials]).toEqual([1, ['LG2']]);
    takeAll(l);
    expect(l.qty).toBe(3);
    const [m] = mergeStock([l], [{ ...AC(), fromQty: 2, serials: ['LG1', 'LG2'] }]);
    expect(serialRows(m).find(s => s.gone)!.no).toBe('LG3');
    expect(transferProblem(doc(), [m], TODAY, null, 'Back store')).toBe('Serial number LG3 of Split AC is not in Back store.');
  });

  it('keeps what is typed when the stock is read again; a line no longer there has 0', () => {
    const a = fromStock(RELAY()), b = fromStock(PHONE());
    setQty(a, '20'); setQty(b, '1');
    const m = mergeStock([a, b], [{ ...RELAY(), fromQty: 10 }]);
    expect(m.map(l => [l.fromQty, l.qty, left(l)])).toEqual([[10, 20, -10], [0, 1, -1]]);
  });

  it('finds what is scanned: a serial number, a barcode, a batch', () => {
    const rows = [RELAY(), AC(), PHONE()];
    expect(scanned(rows, 'lg2')).toEqual({ row: rows[1], serialNo: 'LG2' });
    expect(scanned(rows, '890100')!.row).toBe(rows[0]);
    expect(scanned(rows, 's26-b1')!.row).toBe(rows[2]);
    expect(scanned(rows, 'nothing')).toBeNull();
  });

  it('refuses before the API', () => {
    const l = fromStock(RELAY());
    const p = (d: Partial<GodownTransfer>, lines = [l], lock: string | null = null) => transferProblem(doc(d), lines, TODAY, lock, 'Back store');
    expect(p({})).toBe('Type the quantity of Compressor relay.');
    setQty(l, '2');
    expect(p({})).toBeNull();
    expect(p({ toGodownId: 3 })).toBe('Choose two different godowns.');
    expect(p({ toGodownId: 0 })).toBe('Choose the godown the goods go into.');
    expect(p({ voucherDate: '2026-12-28' })).toBe('Goods cannot be moved on a future date.');
    expect(p({}, [l], '2026-12-31')).toContain('31-12-2026');
    expect(p({}, [])).toBe('Add at least one item to move.');
    setQty(l, 'x');
    expect(p({})).toBe('Type the quantity of Compressor relay as a number.');
    expect(p({}, [fromStock(AC())])).toBe('Tick the serial numbers of Split AC that move.');
  });

  it('sums by unit, sends only what is needed, never offers In transit or a job worker', () => {
    const a = fromStock(RELAY()), b = fromStock({ ...raw(9, 'Gas', 10), unitSymbol: 'KG', decimals: 2 });
    setQty(a, '20'); setQty(b, '1.5');
    expect(sumMoves([a, b], false)).toEqual({ lines: 2, qty: '20 NOS, 1.5 KG', value: 4851.3 });
    expect(sumMoves([fromSaved({ ...RELAY(), qty: 2, value: 470.13 })], true).value).toBe(470.13);
    expect(toSave(doc({ movedBy: ' Ramesh ' }), [a])).toEqual(expect.objectContaining({ movedBy: 'Ramesh', lines: [{ itemId: 1, itemName: 'Compressor relay', batchNo: null, qty: 20, serials: [] }] }));
    const g = (kind: number, isActive = true) => usable({ kind, isActive } as any);
    expect([g(1), g(9), g(5), g(2, false)]).toEqual([true, false, false, false]);
    expect(rowItems({ firstItem: 'Relay', lines: 4 } as any)).toBe('Relay + 3 more');
  });

  it('history says what changed', () => {
    const h = transferHistory([
      { auditId: 1, version: 1, action: 'C', snapshot: JSON.stringify({ voucherNo: 'GT/0001', fromGodown: 'Back store', items: [{ item: 'Relay', qty: 20, unit: 'NOS' }] }), changedByName: 'Leo', changedAt: '2026-12-27T10:00:00' },
      { auditId: 2, version: 2, action: 'U', snapshot: JSON.stringify({ voucherNo: 'GT/0001', fromGodown: 'Back store', items: [{ item: 'Relay', qty: 15, unit: 'NOS' }] }), changedByName: 'Leo', changedAt: '2026-12-27T11:00:00' }] as any);
    expect(h.changes.get(2)).toEqual([{ field: 'Relay', old: '20 NOS', new: '15 NOS' }]);
  });
});

describe('FinanceGodownTransferComponent', () => {
  const ok = (data: any, message = '') => of({ success: true, message, data });
  const today = ymd(new Date());
  const ALL = { view: true, create: true, edit: true, delete: true };
  const GODOWNS = [[1, 'Main godown', 1, true], [2, 'In transit', 9, false], [3, 'Back store', 2, false], [4, 'Joseph', 5, false]].map(([godownId, name, kind, isDefault]) => ({ godownId, name, kind, isDefault, isActive: true, locationId: 1, locationName: 'Koratty' }));
  let api: any;
  let params: BehaviorSubject<any>;
  const saved = (extra: any = {}) => ({ ...doc({ voucherId: 9, voucherNo: 'GT/0001', voucherDate: today + 'T00:00:00', version: 4, showValue: true }), lines: [{ ...RELAY(), qty: 20, value: 4701.3 }], ...extra });

  const create = async (rights: any = ALL) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, godownTransfer: rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceGodownTransferComponent],
      providers: [provideRouter([]), { provide: FinanceService, useValue: api }, { provide: DialogService, useValue: { confirm: async () => true } },
        { provide: ActivatedRoute, useValue: { snapshot: { data: {} }, queryParamMap: params } }],
    });
    vi.spyOn(TestBed.inject(Router), 'navigate').mockImplementation(async (_c: any, x: any) => { const q = x.queryParams; params.next(convertToParamMap(q.open ? { open: String(q.open) } : {})); return true; });
    const f = TestBed.createComponent(FinanceGodownTransferComponent);
    await settle(f);
    return f;
  };
  const settle = async (f: any) => { f.detectChanges(); await new Promise(r => setTimeout(r)); f.detectChanges(); };
  const text = (f: any) => ((f.nativeElement as HTMLElement).textContent ?? '').replace(/\s+/g, ' ');
  const put = (f: any, label: string, v: string) => { const b = f.nativeElement.querySelector(`[aria-label^="${label}"]`) as HTMLInputElement; b.value = v; b.dispatchEvent(new Event('input')); f.detectChanges(); };

  beforeEach(() => {
    params = new BehaviorSubject(convertToParamMap({}));
    api = {
      newGodownTransfer: vi.fn(() => ok({ voucherTypeId: 20, locationId: 1, seriesId: 20, voucherDate: today, series: [{ seriesId: 20, name: 'Main', method: 1 }], narrations: [] })),
      getGodowns: () => ok({ multipleGodowns: true, branches: [], godowns: GODOWNS }),
      listGodownTransfers: vi.fn(() => ok({ showValue: true, hasMore: false, rows: [{ voucherId: 9, voucherNo: 'GT/0001', voucherDate: today, fromGodown: 'Back store', toGodown: 'Main godown', status: 1, userName: 'Leo', lines: 4, firstItem: 'Compressor relay', value: 238354.55 }] })),
      godownStock: vi.fn(() => ok({ showValue: true, rows: [RELAY(), AC(), PHONE()] })),
      getGodownTransfer: vi.fn(() => ok(saved())),
      godownTransferHistory: () => ok([]),
      saveGodownTransfer: vi.fn(() => ok({ voucherId: 9, voucherNo: 'GT/0001', warnings: ['Not enough stock of Compressor relay'] }, 'GT/0001 saved.')),
      cancelGodownTransfer: vi.fn(() => ok({ voucherId: 9, warnings: [] }, 'Cancelled.')),
    };
  });

  it('lists the transfers; the value only with the right; without View it says so', async () => {
    const f = await create();
    expect(text(f)).toContain('Compressor relay + 3 more');
    expect(text(f)).toContain('2,38,354.55');
    api.listGodownTransfers = () => ok({ showValue: false, hasMore: false, rows: [] });
    expect(text(await create())).not.toContain('Value at cost');
    expect(text(await create({ view: false }))).toContain('You do not have View on Finance › Godown Transfer');
  });

  it('with one godown there is nothing to move between: it says where to add another', async () => {
    api.getGodowns = () => ok({ godowns: GODOWNS.filter(g => g.godownId !== 3) });
    const f = await create();
    expect(text(f)).toContain('This branch has one godown. Add another in Masters › Godowns');
    expect(f.componentInstance.canAdd()).toBe(false);
  });

  it('a new transfer: an item added, its quantity, the other godown; saved as typed, the warning shown', async () => {
    params.next(convertToParamMap({ open: 'new' }));
    const f = await create(), c = f.componentInstance;
    expect([c.form()!.fromGodownId, c.form()!.toGodownId]).toEqual([1, 3]);      // the default godown, and the only other one
    expect(c.choices().map(g => g.name)).toEqual(['Main godown', 'Back store']);
    c.patch({ fromGodownId: 3, toGodownId: 1 });
    expect(api.godownStock).toHaveBeenLastCalledWith({ asOn: today, fromGodownId: 3, toGodownId: 1, voucherId: null });
    c.onAddText('rel'); f.detectChanges();
    expect(c.offered().map(r => r.itemName)).toEqual(['Compressor relay']);
    c.add(c.offered()[0]); f.detectChanges();
    put(f, 'Move Compressor relay', '20');
    expect(text(f)).toContain('121 NOS');
    expect(text(f)).toContain('25 NOS');
    expect(c.dirty()).toBe(true);
    c.onAddText(''); expect(c.offered().length).toBe(2);                          // not the one on a line
    c.onSave();
    await settle(f);
    expect(api.saveGodownTransfer.mock.calls[0][0]).toEqual(expect.objectContaining({ fromGodownId: 3, toGodownId: 1, seriesId: 20, lines: [expect.objectContaining({ itemId: 1, qty: 20 })] }));
    expect(c.mode()).toBe('view');
    expect(text(f)).toContain('Not enough stock of Compressor relay');
    expect(text(f)).toContain('Back store → Main godown');
  });

  it('a scan ticks a serial number, adds one of an item, and refuses what is not there', async () => {
    params.next(convertToParamMap({ open: 'new' }));
    const c = (await create()).componentInstance;
    const scan = (t: string) => { c.scanText.set(t); c.scan(new Event('x')); };
    scan('LG2'); scan('890100'); scan('890100'); scan('ZZ');
    expect(c.lines().map(l => [l.itemId, l.qty, l.serials])).toEqual([[2, 1, ['LG2']], [1, 2, []]]);
  });

  it('Pick from stock: ticking takes all of it, unticking takes the line away, the rest keeps its place', async () => {
    params.next(convertToParamMap({ open: 'new' }));
    const f = await create(), c = f.componentInstance;
    c.scanText.set('890100'); c.scan(new Event('x'));
    c.openPick(); f.detectChanges();
    expect(text(f)).toContain('1 line ticked');
    const pick = (id: number) => c.picks()!.find(l => l.itemId === id)!;
    c.tickPick(pick(3));
    c.tickPick(pick(2));
    expect(c.serialLine()).toBe(pick(2));                                          // pieces are chosen
    c.tick('LG3'); c.closeSerials();
    c.addPicked(); f.detectChanges();
    expect(c.lines().map(l => [l.itemId, l.qty])).toEqual([[1, 1], [2, 1], [3, 3]]);
    c.openPick(); c.tickPick(pick(1)); c.addPicked();
    expect(c.lines().map(l => l.itemId)).toEqual([2, 3]);
  });

  it('Edit reads the stock without this transfer; a stale copy offers Reload; Cancel needs a reason', async () => {
    params.next(convertToParamMap({ open: '9' }));
    const f = await create(), c = f.componentInstance;
    expect(c.mode()).toBe('view');
    c.onEdit(); f.detectChanges();
    expect(api.godownStock).toHaveBeenLastCalledWith(expect.objectContaining({ voucherId: 9 }));
    expect(c.dirty()).toBe(false);
    api.saveGodownTransfer = vi.fn(() => of({ success: false, message: 'Changed by Leo at 10:00. Reload to see the latest.', data: null }));
    c.onSave(); f.detectChanges();
    expect(c.conflict()).toContain('Reload');
    c.reload();
    c.onCancelDoc(); c.confirmCancel();
    expect(api.cancelGodownTransfer).not.toHaveBeenCalled();
    c.reason.set('Wrong godown'); c.confirmCancel();
    expect(api.cancelGodownTransfer).toHaveBeenCalledWith(9, { version: 4, reason: 'Wrong godown' });
  });

  it('View only: no New, Edit or Cancel; without the value right no cost column', async () => {
    api.getGodownTransfer = () => ok(saved({ showValue: false, lines: [{ ...RELAY(), qty: 20, unitCost: null, value: null }] }));
    params.next(convertToParamMap({ open: '9' }));
    const f = await create({ view: true }), c = f.componentInstance;
    expect([c.canAdd(), c.canEdit(), c.canCancel(), c.canSave()]).toEqual([false, false, false, false]);
    expect(f.nativeElement.querySelector('.ct.val')).toBeNull();
    expect(text(f)).not.toContain('Value at cost');
  });
});
