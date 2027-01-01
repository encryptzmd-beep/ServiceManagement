import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { Bom } from '../../Models/BomModels';
import { GodownStockRow } from '../../Models/GodownTransferModels';
import { StockJournal, StockJournalItem } from '../../Models/StockJournalModels';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { fromStock, setQty } from '../finance-godown-transfer-component/godown-transfer-rules';
import { ymd } from '../finance-vouchers-component/voucher-rules';
import { fillExtras, fillMade, fillPlan, fillUsed } from './bom-fill';
import { FinanceStockJournalComponent } from './finance-stock-journal-component';
import { JournalForm, addSerials, journalHistory, journalProblem, journalSum, madeText, newExtra, newMade, parseMoney, removeSerial, savedExtra, savedMade, setExtra, setMadeQty, setRate, toSave, withBlank } from './stock-journal-rules';

const TODAY = '2026-12-27';
const raw = (itemId: number, itemName: string, fromQty: number, extra: Partial<GodownStockRow> = {}): GodownStockRow =>
  ({ itemId, itemName, itemCode: 'C' + itemId, unitSymbol: 'NOS', decimals: 0, fromQty, toQty: 0, unitCost: 100, serials: [], ...extra });
const PIPE = () => raw(1, 'Copper pipe', 120, { unitCost: 285, unitSymbol: 'MTR', decimals: 2, barcode: '890100' });
const BRACKET = () => raw(2, 'Wall bracket', 24, { unitCost: 240 });
const AC = () => raw(3, 'Split AC', 3, { trackSerial: true, unitCost: 33679.96, serials: ['LG1', 'LG2', 'LG3'] });
const item = (itemId: number, itemName: string, extra: Partial<StockJournalItem> = {}): StockJournalItem => ({ itemId, itemName, itemCode: 'M' + itemId, unitSymbol: 'NOS', decimals: 0, ...extra });
const KIT = item(11, 'Installation kit'), SCRAP = item(12, 'Copper scrap', { unitSymbol: 'KGS', decimals: 3 }), SERIAL = item(13, 'Serial kit', { trackSerial: true }), GAS = item(14, 'Gas mix', { trackBatch: true, trackExpiry: true });
const doc = (extra: Partial<StockJournal> = {}): StockJournal => ({ voucherId: 0, voucherDate: TODAY, fromGodownId: 3, toGodownId: 1, status: 1, used: [], made: [], extras: [], ...extra });
const used = (r: GodownStockRow, q: string) => { const l = fromStock(r); setQty(l, q); return l; };
const made = (i: StockJournalItem, q: string, rate = '') => { const l = newMade(i); setMadeQty(l, q); setRate(l, rate); return l; };
const cost = (name: string, text: string) => { const e = newExtra(); e.name = name; setExtra(e, text); return e; };
const form = (extra: Partial<JournalForm> = {}): JournalForm => ({ form: doc(), used: [used(PIPE(), '30'), used(BRACKET(), '10')], made: [made(KIT, '10'), made(SCRAP, '1.5', '610')], extras: [cost('Packing labour', '750')], showValue: true, ...extra });

(globalThis as any).CSS ??= { escape: (t: string) => t.replace(/[^\w-]/g, c => '\\' + c) };   // jsdom has none

describe('Stock Journal rules', () => {
  it('the made goods cost what was used and the extra costs; a typed cost is taken off first', () => {
    const j = form(), s = journalSum(j.used, j.made, j.extras, false);
    expect([s.used, s.extra, s.whole, s.typed, s.values.get(j.made[0]), s.made]).toEqual([10950, 750, 11700, 915, 10785, 11700]);
  });

  it('shares by quantity to the last paisa; typed costs only say what is left over', () => {
    const a = made(KIT, '1'), b = made(SERIAL, '2');
    const s = journalSum([], [a, b], [cost('x', '100')], false);
    expect([s.values.get(a), s.values.get(b)]).toEqual([33.33, 66.67]);
    expect(journalSum([used(BRACKET(), '1')], [made(SCRAP, '1', '200')], [], false).difference).toBe(40);
    expect(journalSum([], [savedMade({ ...KIT, qty: 2, value: 50, serials: [] })], [], true).made).toBe(50);
  });

  it('reads costs: empty is worked out, 0 is a cost', () => {
    expect([parseMoney('', 4), parseMoney('0', 4), parseMoney('1,250.5', 2), parseMoney('1.234', 2), parseMoney('x', 2)]).toEqual([null, 0, 1250.5, undefined, undefined]);
  });

  it('new serial numbers are typed or pasted, once each; they are the quantity', () => {
    const l = newMade(SERIAL);
    expect(addSerials(l, 'K1\nK2, k1')).toEqual(['k1']);
    expect([l.qty, l.serials]).toEqual([2, ['K1', 'K2']]);
    removeSerial(l, 'K1');
    expect([l.qty, l.text]).toEqual([1, '1']);
  });

  it('refuses before the API', () => {
    const p = (x: Partial<JournalForm>, d: Partial<StockJournal> = {}, lock: string | null = null) => journalProblem({ ...form(x), form: doc(d) }, TODAY, lock, 'Back store');
    expect(p({})).toBeNull();
    expect(p({}, { voucherDate: '2026-12-28' })).toContain('future');
    expect(p({}, {}, '2026-12-31')).toContain('31-12-2026');
    expect(p({ used: [], made: [] })).toBe('Add at least one item that is used or made.');
    expect(p({ made: [], extras: [] })).toBe('Add what was made, or choose what the goods are used for.');
    expect(p({ made: [], extras: [] }, { purpose: 2 })).toBeNull();
    expect(p({ made: [made(item(1, 'Copper pipe'), '1')] })).toBe('Copper pipe is on both sides. An item is either used or made.');
    expect(p({ made: [made(KIT, '')] })).toBe('Type the quantity of Installation kit.');
    expect(p({ made: [made(KIT, '1.5')] })).toBe('Type the quantity of Installation kit as a number.');
    expect(p({ made: [made(KIT, '1', 'x')] })).toBe('Type the cost of Installation kit as an amount.');
    expect(p({ made: [made(GAS, '1')] })).toBe('Type the batch of Gas mix.');
    expect(p({ made: [newMade(SERIAL)] })).toContain('one for each piece made');
    expect(p({ used: [fromStock(AC())] })).toBe('Tick the serial numbers of Split AC that are used.');
    expect(p({ used: [], extras: [] })).toBe('Type the cost of Installation kit: nothing is used, so it cannot be worked out.');
    expect(p({ used: [], extras: [], showValue: false })).toContain('Finance Stock Value');
    expect(p({ extras: [cost('', '5')] })).toContain('extra cost');
    expect(p({ made: [made(SCRAP, '1', '99999')] })).toContain('more than the used goods');
  });

  it('sends what is needed: no godown for an empty side, no empty extra row', () => {
    const s = toSave(form({ extras: withBlank([cost(' Labour ', '10')]) }));
    expect(s.extras).toEqual([{ name: 'Labour', amount: 10 }]);
    expect(s.made.map(l => l.typedRate)).toEqual([null, 610]);
    const only = toSave({ ...form({ made: [] }), form: doc({ purpose: 1 }) });
    expect([only.toGodownId, only.purpose, only.extras]).toEqual([0, 1, []]);
    expect(toSave({ ...form(), form: doc({ purpose: 1 }) }).purpose).toBeNull();
    expect(withBlank([savedExtra({ name: 'a', amount: 1 })]).length).toBe(2);
    expect(madeText({ madeItem: 'Kit', madeLines: 2 } as any)).toBe('Kit + 1 more');
  });

  it('history says what changed on which side', () => {
    const snap = (qty: number) => JSON.stringify({ voucherNo: 'SJ/0001', items: [{ side: 1, item: 'Pipe', qty, unit: 'MTR' }, { side: 2, item: 'Kit', qty: 1, unit: 'NOS' }] });
    const h = journalHistory([{ auditId: 1, version: 1, action: 'C', snapshot: snap(30), changedByName: 'Leo', changedAt: '' }, { auditId: 2, version: 2, action: 'U', snapshot: snap(28), changedByName: 'Leo', changedAt: '' }] as any);
    expect(h.changes.get(2)).toEqual([{ field: 'Used: Pipe', old: '30 MTR', new: '28 MTR' }]);
    const cost = (amount: number, rate: number) => JSON.stringify({ items: [{ side: 2, item: 'Scrap', qty: 1, unit: 'KGS', rate }], extras: [{ name: 'Labour', amount }] });
    const c = journalHistory([{ auditId: 1, version: 1, action: 'C', snapshot: cost(500, 100) }, { auditId: 2, version: 2, action: 'U', snapshot: cost(1600, 90) }] as any);
    expect(c.changes.get(2)).toEqual([{ field: 'Made: Scrap', old: '1 KGS at 100.00', new: '1 KGS at 90.00' }, { field: 'Extra costs', old: 'Labour 500.00', new: 'Labour 1,600.00' }]);
  });
});

const BOM = (): Bom => ({ bomId: 5, itemId: 11, itemName: 'Installation kit', itemCode: 'M11', unitSymbol: 'NOS', decimals: 0, qty: 10, isActive: true, itemUsable: true,
  components: [{ itemId: 1, itemName: 'Copper pipe', unitSymbol: 'MTR', decimals: 2, qty: 30, lossPct: 3 }, { itemId: 2, itemName: 'Wall bracket', unitSymbol: 'NOS', decimals: 0, qty: 10, lossPct: 0 }],
  byProducts: [{ itemId: 12, itemName: 'Copper scrap', unitSymbol: 'KGS', decimals: 3, qty: 1.5, unitCost: 610 }], extras: [{ name: 'Packing labour', amount: 750 }] });

describe('Fill from BOM', () => {
  it('for 20: twice as much, with the loss; how many the stock is enough for', () => {
    const p = fillPlan(BOM(), 20, [PIPE(), BRACKET()]);
    expect(p.rows.map(r => [r.needed, r.have, r.left])).toEqual([[61.8, 120, 58.2], [20, 24, 4]]);
    expect([p.enough, p.byProducts[0].qty, p.extras]).toEqual([24, 3, [{ name: 'Packing labour', amount: 1500 }]]);
    const short = fillPlan(BOM(), 30, [BRACKET()]);
    expect([short.enough, short.rows[0].left, short.rows[1].left]).toEqual([0, -92.7, -6]);
    expect(fillPlan(BOM(), 1, []).rows[0].needed).toBe(3.09);
  });

  it('the batch that expires first is used first; what is short stays on the last batch', () => {
    const bom: Bom = { ...BOM(), components: [{ itemId: 9, itemName: 'Gas', decimals: 0, qty: 10 }], byProducts: [], extras: [] };
    const rows = [raw(9, 'Gas', 3, { batchNo: 'B1', trackBatch: true }), raw(9, 'Gas', 4, { batchNo: 'B2', trackBatch: true })];
    const used = (n: number) => fillUsed(fillPlan(bom, n, rows), rows).map(l => [l.batchNo, l.qty]);
    expect([used(2), used(5), used(9)]).toEqual([[['B1', 2]], [['B1', 3], ['B2', 2]], [['B1', 3], ['B2', 6]]]);
  });

  it('serial numbers are left to the person, with how many; an item not in stock is a line that is short', () => {
    const bom: Bom = { ...BOM(), components: [{ itemId: 3, itemName: 'Split AC', trackSerial: true, qty: 10 }, { itemId: 7, itemName: 'Relay', decimals: 0, qty: 10 }], trackSerial: true };
    const plan = fillPlan(bom, 2, [AC()]), l = fillUsed(plan, [AC()]);
    expect(l.map(x => [x.itemName, x.qty, x.need, x.fromQty])).toEqual([['Split AC', 0, 2, 3], ['Relay', 2, undefined, 0]]);
    const m = fillMade(bom, 2, plan);
    expect(m.map(x => [x.itemId, x.qty, x.need, x.typedRate])).toEqual([[11, 0, 2, null], [12, 0.3, undefined, 610]]);
    expect(fillExtras(plan)[0]).toEqual(expect.objectContaining({ name: 'Packing labour', amount: 150 }));
  });
});

describe('FinanceStockJournalComponent', () => {
  const ok = (data: any, message = '') => of({ success: true, message, data });
  const today = ymd(new Date());
  const ALL = { view: true, create: true, edit: true, delete: true };
  const GODOWNS = [[1, 'Main godown', 1, false], [2, 'In transit', 9, false], [3, 'Back store', 2, true], [4, 'Joseph', 5, false]].map(([godownId, name, kind, isDefault]) => ({ godownId, name, kind, isDefault, isActive: true, locationId: 1, locationName: 'Koratty' }));
  let api: any;
  let params: BehaviorSubject<any>;
  const saved = (extra: any = {}) => ({ ...doc({ voucherId: 9, voucherNo: 'SJ/0001', voucherDate: today + 'T00:00:00', version: 4, showValue: true }),
    used: [{ ...PIPE(), qty: 30, value: 8550 }], made: [{ ...KIT, qty: 10, value: 8385, unitCost: 838.5, serials: [], typedRate: null }, { ...SCRAP, qty: 1.5, value: 915, unitCost: 610, typedRate: 610, serials: [] }], extras: [{ name: 'Labour', amount: 750 }], ...extra });

  const create = async (rights: any = ALL) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, stockJournal: rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceStockJournalComponent],
      providers: [provideRouter([]), { provide: FinanceService, useValue: api }, { provide: DialogService, useValue: { confirm: async () => true } },
        { provide: ActivatedRoute, useValue: { snapshot: { data: {} }, queryParamMap: params } }],
    });
    vi.spyOn(TestBed.inject(Router), 'navigate').mockImplementation(async (_c: any, x: any) => { const q = x.queryParams; params.next(convertToParamMap(q.open ? { open: String(q.open) } : {})); return true; });
    const f = TestBed.createComponent(FinanceStockJournalComponent);
    await settle(f);
    return f;
  };
  const settle = async (f: any) => { f.detectChanges(); await new Promise(r => setTimeout(r)); f.detectChanges(); };
  const text = (f: any) => ((f.nativeElement as HTMLElement).textContent ?? '').replace(/\s+/g, ' ');
  const put = (f: any, label: string, v: string) => { const b = f.nativeElement.querySelector(`[aria-label^="${label}"]`) as HTMLInputElement; b.value = v; b.dispatchEvent(new Event('input')); f.detectChanges(); };

  beforeEach(() => {
    params = new BehaviorSubject(convertToParamMap({}));
    api = {
      newStockJournal: vi.fn(() => ok({ voucherTypeId: 13, locationId: 1, seriesId: 13, voucherDate: today, series: [{ seriesId: 13, name: 'Main', method: 1 }], narrations: [] })),
      getGodowns: () => ok({ multipleGodowns: true, branches: [], godowns: GODOWNS }),
      listStockJournals: vi.fn(() => ok({ showValue: true, hasMore: false, rows: [{ voucherId: 9, voucherNo: 'SJ/0001', voucherDate: today, kind: 1, status: 1, userName: 'Leo', usedLines: 5, usedItem: 'Copper pipe', madeLines: 2, madeItem: 'Installation kit', value: 27015 }, { voucherId: 8, voucherNo: 'SJ/0002', voucherDate: today, kind: 2, purpose: 1, status: 1, usedLines: 1, usedItem: 'Relay', madeLines: 0, value: 470.13 }] })),
      stockJournalStock: vi.fn(() => ok({ showValue: true, rows: [PIPE(), AC(), BRACKET()] })),
      stockJournalItems: vi.fn(() => ok([GAS, SCRAP, KIT, SERIAL, item(1, 'Copper pipe')])),
      stockJournalBoms: vi.fn(() => ok([{ ...BOM(), components: 2, byProducts: 1 }])),
      stockJournalBom: vi.fn(() => ok(BOM())),
      getStockJournal: vi.fn(() => ok(saved())),
      stockJournalHistory: () => ok([]),
      saveStockJournal: vi.fn(() => ok({ voucherId: 9, voucherNo: 'SJ/0001', warnings: ['Not enough stock of Copper pipe'] }, 'SJ/0001 saved.')),
      cancelStockJournal: vi.fn(() => ok({ voucherId: 9, warnings: [] }, 'Cancelled.')),
    };
  });

  it('lists the journals by kind; the value only with the right; without View it says so', async () => {
    const f = await create();
    expect(text(f)).toContain('Copper pipe + 4 more');
    expect(text(f)).toContain('Installation kit + 1 more');
    expect(text(f)).toContain('Own use');
    f.componentInstance.setKind(2);
    expect(api.listStockJournals).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 2 }));
    expect(text(await create({ view: false }))).toContain('You do not have View on Finance › Stock Journal');
  });

  it('used and made: the cost is worked out as it is typed; saved as typed, the warning shown', async () => {
    params.next(convertToParamMap({ open: 'new' }));
    const f = await create(), c = f.componentInstance;
    expect([c.form()!.fromGodownId, c.form()!.toGodownId]).toEqual([3, 3]);
    expect(c.choices().map(g => g.name)).toEqual(['Main godown', 'Back store']);
    c.onAddText('pipe'); c.add(c.offered()[0]); f.detectChanges();
    put(f, 'Used Copper pipe', '30');
    expect(text(f)).toContain('90 MTR');
    c.onMakeText('');
    expect(c.makeable().map(i => i.itemId)).toEqual([14, 12, 11, 13]);              // not what is used
    c.onMakeText('kit'); c.make(c.makeable()[0]); f.detectChanges();
    put(f, 'Made Installation kit', '10');
    c.onMakeText('scrap'); c.make(c.makeable()[0]); f.detectChanges();
    put(f, 'Made Copper scrap', '1.5'); put(f, 'Cost of one Copper scrap', '610');
    put(f, 'Extra cost 1', 'Labour'); put(f, 'Amount of extra cost 1', '750');
    expect(f.nativeElement.querySelectorAll('.xr').length).toBe(2);                  // and an empty row after it
    expect(text(f)).toContain('Cost of one Installation kit838.50');                 // (8,550 + 750 - 915) / 10
    c.onAddText(''); expect(c.offered().map(r => r.itemId)).toEqual([3, 2]);
    c.onSave();
    await settle(f);
    expect(api.saveStockJournal.mock.calls[0][0]).toEqual(expect.objectContaining({ purpose: null, seriesId: 13, extras: [{ name: 'Labour', amount: 750 }],
      used: [expect.objectContaining({ itemId: 1, qty: 30 })], made: [expect.objectContaining({ itemId: 11, qty: 10, typedRate: null }), expect.objectContaining({ itemId: 12, qty: 1.5, typedRate: 610 })] }));
    expect(c.mode()).toBe('view');
    expect(text(f)).toContain('Not enough stock of Copper pipe');
  });

  it('used only: what for is chosen, the made side closes and says about the GST credit', async () => {
    params.next(convertToParamMap({ open: 'new' }));
    const f = await create(), c = f.componentInstance;
    c.scanText.set('890100'); c.scan(new Event('x'));
    c.setPurpose(1); f.detectChanges();
    expect(text(f)).toContain('nothing made: the goods only go out of stock');
    expect(text(f)).toContain('GST credit may have to be reversed');
    expect(f.nativeElement.querySelector('[name="toGodownId"]')).toBeNull();
    c.onSave();
    expect(api.saveStockJournal.mock.calls[0][0]).toEqual(expect.objectContaining({ purpose: 1, toGodownId: 0, made: [] }));
  });

  it('serial numbers of a made item: pasted from a sheet, one removed', async () => {
    params.next(convertToParamMap({ open: 'new' }));
    const f = await create(), c = f.componentInstance;
    c.onMakeText('serial'); c.make(c.makeable()[0]); f.detectChanges();
    expect(c.madeSerial()).not.toBeNull();
    c.pasteSerials({ clipboardData: { getData: () => 'K1\r\nK2\r\nK3' }, preventDefault: () => {} } as any);
    c.dropSerial('K2');
    c.serialText.set('K9'); c.closeMadeSerials();                                    // typed and not added yet: not lost
    expect(c.made()[0].serials).toEqual(['K1', 'K3', 'K9']);
    expect(c.made()[0].qty).toBe(3);
  });

  it('Edit changes nothing by itself; a stale copy offers Reload; Cancel needs a reason', async () => {
    params.next(convertToParamMap({ open: '9' }));
    const f = await create(), c = f.componentInstance;
    expect(text(f)).toContain('cost typed');
    expect(text(f)).toContain('Made total');
    c.onEdit(); f.detectChanges();
    expect(api.stockJournalStock).toHaveBeenLastCalledWith(expect.objectContaining({ voucherId: 9 }));
    expect(c.dirty()).toBe(false);
    // goods that came later that day changed the average: a saved line keeps its cost, another date does not
    const cost = c.lines()[0].unitCost;
    api.stockJournalStock = vi.fn(() => ok({ showValue: true, rows: [{ ...PIPE(), unitCost: 999 }] }));
    c.loadStock();
    expect(c.lines()[0].unitCost).toBe(cost);
    c.patch({ voucherDate: '2026-12-01' });
    expect(c.lines()[0].unitCost).toBe(999);
    c.patch({ voucherDate: today });
    api.saveStockJournal = vi.fn(() => of({ success: false, message: 'Changed by Leo at 10:00. Reload to see the latest.', data: null }));
    c.onSave(); f.detectChanges();
    expect(c.conflict()).toContain('Reload');
    c.reload();
    c.onCancelDoc(); c.confirmCancel();
    expect(api.cancelStockJournal).not.toHaveBeenCalled();
    c.reason.set('Typed twice'); c.confirmCancel();
    expect(api.cancelStockJournal).toHaveBeenCalledWith(9, { version: 4, reason: 'Typed twice' });
  });

  it('a cancelled journal shows no costs: its goods have not moved', async () => {
    api.getStockJournal = () => ok(saved({ status: 3 }));
    params.next(convertToParamMap({ open: '9' }));
    const f = await create();
    expect(f.componentInstance.showValue()).toBe(false);
    expect(text(f)).toContain('The stock is as it was before it.');
    expect(text(f)).not.toContain('To be shared');
  });

  it('Make this item: the dialog opens for it; Fill puts the lines, by-product and labour in, and asks before replacing', async () => {
    params.next(convertToParamMap({ open: 'new', bom: '11' }));
    const f = await create(), c = f.componentInstance;
    expect(c.fill()?.row?.itemId).toBe(11);
    c.typeFill('20'); f.detectChanges();
    expect(text(f)).toContain('The stock of Back store is enough for 24 NOS. Also filled: Copper scrap 3 KGS at 610.00, Packing labour 1,500.00.');
    await c.fillNow(); f.detectChanges();
    expect([c.lines().map(l => l.qty), c.made().map(l => l.qty), c.extras()[0].amount, c.fill()]).toEqual([[61.8, 20], [20, 3], 1500, null]);
    const ask = vi.spyOn(TestBed.inject(DialogService), 'confirm').mockResolvedValue(false);
    c.openFill(11); c.typeFill('5');
    await c.fillNow();
    expect(ask).toHaveBeenCalled();
    expect(c.made()[0].qty).toBe(20);                                                // kept
    c.fill.set(null);
    c.onSave();
    expect(api.saveStockJournal.mock.calls[0][0].bomItemId).toBeUndefined();
  });

  it('filled without the value right: the server is told which BOM the costs come from', async () => {
    api.stockJournalStock = () => ok({ showValue: false, rows: [PIPE(), BRACKET()].map(r => ({ ...r, unitCost: null })) });
    api.stockJournalBom = () => ok({ ...BOM(), extras: [], byProducts: [{ ...BOM().byProducts[0], unitCost: null }] });
    params.next(convertToParamMap({ open: 'new', bom: '11' }));
    const f = await create(), c = f.componentInstance;
    expect(text(f)).toContain('Also filled: Copper scrap 1.5 KGS.');
    await c.fillNow();
    c.onSave();
    expect(api.saveStockJournal.mock.calls[0][0]).toEqual(expect.objectContaining({ bomItemId: 11, extras: [] }));
  });

  it('View only: no New, Edit or Cancel; without the value right no cost anywhere', async () => {
    api.getStockJournal = () => ok(saved({ showValue: false, used: [{ ...PIPE(), qty: 30, unitCost: null }], made: [{ ...KIT, qty: 10, serials: [] }], extras: [] }));
    params.next(convertToParamMap({ open: '9' }));
    const f = await create({ view: true }), c = f.componentInstance;
    expect([c.canAdd(), c.canEdit(), c.canCancel(), c.canSave()]).toEqual([false, false, false, false]);
    expect(f.nativeElement.querySelector('.ct.val')).toBeNull();
    expect(text(f)).not.toContain('Extra costs');
    expect(text(f)).not.toContain('Used goods');
  });
});
