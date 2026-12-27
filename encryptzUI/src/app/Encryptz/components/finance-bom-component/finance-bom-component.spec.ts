import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { Bom, BomItem } from '../../Models/BomModels';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { FinancePrintService } from '../finance-shell-component/finance-print';
import { newExtra, setExtra } from '../finance-stock-journal-component/stock-journal-rules';
import { BomForm, BomTyped, bomHistory, bomProblem, bomSum, itemLine, refuse, roundDown, roundUp, savedLine, setCost, setLoss, setQty, toSave, withLoss } from './bom-rules';
import { FinanceBomComponent } from './finance-bom-component';

const item = (itemId: number, itemName: string, extra: Partial<BomItem> = {}): BomItem => ({ itemId, itemName, itemCode: 'C' + itemId, unitSymbol: 'NOS', decimals: 0, refuse: 0, ...extra });
const KIT = item(11, 'Installation kit'), PIPE = item(1, 'Copper pipe', { unitSymbol: 'MTR', decimals: 2 }), BRACKET = item(2, 'Wall bracket'), SCRAP = item(12, 'Copper scrap', { unitSymbol: 'KGS', decimals: 3 }), PUMP = item(3, 'Drain pump set', { bomId: 7 }),
  SERVICE = item(6, 'AC service visit', { refuse: 1 }), OLD = item(8, 'Old relay', { refuse: 2 });
const line = (i: BomItem, q: string, cost: number | null = null, loss = ''): BomTyped => { const l = itemLine(i, cost); setQty(l, q); if (loss) setLoss(l, loss); return l; };
const by = (i: BomItem, q: string, cost: string): BomTyped => { const l = line(i, q); setCost(l, cost); return l; };
const extra = (name: string, text: string) => { const e = newExtra(); e.name = name; setExtra(e, text); return e; };
const bom = (x: Partial<Bom> = {}): Bom => ({ bomId: 0, itemId: 11, itemName: 'Installation kit', unitSymbol: 'NOS', decimals: 0, qty: 10, isActive: true, components: [], byProducts: [], extras: [], ...x });
const form = (x: Partial<BomForm> = {}): BomForm => ({ bom: bom(), qtyText: '10', qtyBad: false, comps: [line(PIPE, '30', 285, '3'), line(BRACKET, '10', 240)], bys: [by(SCRAP, '1.5', '610')], extras: [extra('Labour', '750')], showValue: true, ...x });

describe('BOM rules', () => {
  it('adds the loss and rounds up to the unit', () => {
    expect([withLoss(line(PIPE, '30', 1, '3')), withLoss(line(BRACKET, '10', 1, '3')), withLoss(line(BRACKET, '10'))]).toEqual([30.9, 11, 10]);
    expect([roundUp(61.8, 2), roundUp(0.1 + 0.2, 1), roundDown(2.9999999, 0), roundDown(24.9, 0)]).toEqual([61.8, 0.3, 3, 24]);
  });

  it('estimates the cost: components and extra costs, less the by-products', () => {
    const f = form(), s = bomSum(f.comps, f.bys, f.extras, 10);
    expect([s.components, s.extra, s.less, s.whole, s.one]).toEqual([11206.5, 750, 915, 11041.5, 1104.15]);
    expect(bomSum(f.comps, [], [], 0).one).toBe(0);
  });

  it('refuses before the API', () => {
    const p = (x: Partial<BomForm>) => bomProblem(form(x));
    expect(p({})).toBeNull();
    expect(p({ bom: bom({ itemId: 0 }) })).toBe('Choose the item made.');
    expect(p({ bom: bom({ qty: 0 }) })).toContain('how many Installation kit');
    expect(p({ comps: [] })).toBe('Add at least one component.');
    expect(p({ comps: [line(KIT, '1')] })).toBe('Installation kit cannot be a component of itself.');
    expect(p({ comps: [line(BRACKET, '1.5')] })).toBe('Type the quantity of Wall bracket as a number.');
    expect(p({ comps: [line(BRACKET, '')] })).toBe('Type the quantity of Wall bracket.');
    expect(p({ comps: [line(BRACKET, '1', 1, '101')] })).toBe('The loss of Wall bracket is between 0 and 100 %.');
    expect(p({ bys: [by(PIPE, '1', '5')] })).toContain('component and a by-product');
    expect(p({ bys: [by(SCRAP, '1', '')] })).toBe('Type the cost of one Copper scrap, or 0 when it is worth nothing.');
    expect(p({ bys: [by(SCRAP, '1', '')], showValue: false })).toBeNull();
    expect(p({ extras: [extra('', '5')] })).toContain('extra cost');
    expect([refuse(PIPE), refuse(SERVICE), refuse(OLD)]).toEqual([null, expect.stringContaining('service'), 'Old relay is inactive. Choose another item or activate it in Masters › Items.']);
  });

  it('sends the lines without the stock cost; a saved line is typed as it was', () => {
    const s = toSave(form({ extras: [extra(' Labour ', '10'), newExtra()] }));
    expect(s.components[0]).toEqual({ itemId: 1, itemName: 'Copper pipe', qty: 30, lossPct: 3, unitCost: null });
    expect(s.byProducts[0]).toEqual({ itemId: 12, itemName: 'Copper scrap', qty: 1.5, lossPct: 0, unitCost: 610 });
    expect(s.extras).toEqual([{ name: 'Labour', amount: 10 }]);
    expect(savedLine({ itemId: 1, qty: 30, lossPct: 0 }).lossText).toBe('');
  });

  it('history reads the change', () => {
    const h = (changes: string) => bomHistory({ changes } as any);
    expect(h('[{"field":"Copper pipe","old":"30 MTR","new":"31 MTR"},{"field":"Active","old":"1","new":"0"}]')).toEqual([{ field: 'Copper pipe', old: '30 MTR', new: '31 MTR' }, { field: 'Active', old: 'Yes', new: 'No' }]);
    expect(h('x')).toEqual([]);
  });
});

describe('FinanceBomComponent', () => {
  const ok = (data: any, message = '') => of({ success: true, message, data });
  const ALL = { view: true, create: true, edit: true, delete: true };
  let api: any, params: BehaviorSubject<any>, asked: string[], printed: any;
  const saved = (x: Partial<Bom> = {}): Bom => bom({ bomId: 5, itemCode: 'KIT-3M', itemUsable: true, version: 44, showValue: true, previousId: null, nextId: 7, note: 'Standard kit',
    components: [{ ...PIPE, qty: 30, lossPct: 3, unitCost: 285 }, { ...PUMP, qty: 10, lossPct: 0, unitCost: 0, hasBom: true }], byProducts: [{ ...SCRAP, qty: 1.5, unitCost: 610 }], extras: [{ name: 'Labour', amount: 750 }], ...x });

  const create = async (rights: any = ALL, me: any = {}) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, bom: rights, stockValue: { view: true }, stockJournal: ALL, ...me });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceBomComponent],
      providers: [provideRouter([]), { provide: FinanceService, useValue: api }, { provide: DialogService, useValue: { confirm: async (t: string) => { asked.push(t); return true; } } },
        { provide: FinancePrintService, useValue: { print: async (d: any) => { printed = typeof d === 'function' ? await d() : d; } } },
        { provide: ActivatedRoute, useValue: { snapshot: { data: {} }, queryParamMap: params } }],
    });
    vi.spyOn(TestBed.inject(Router), 'navigate').mockImplementation(async (c: any, x: any) => { const q = x.queryParams; if (!c.length) params.next(convertToParamMap(q.open ? { open: String(q.open) } : {})); return true; });
    const f = TestBed.createComponent(FinanceBomComponent);
    await settle(f);
    return f;
  };
  const settle = async (f: any) => { f.detectChanges(); await new Promise(r => setTimeout(r)); f.detectChanges(); };
  const text = (f: any) => ((f.nativeElement as HTMLElement).textContent ?? '').replace(/\s+/g, ' ');
  const put = (f: any, label: string, v: string) => { const b = f.nativeElement.querySelector(`[aria-label^="${label}"]`) as HTMLInputElement; b.value = v; b.dispatchEvent(new Event('input')); f.detectChanges(); };

  beforeEach(() => {
    asked = []; printed = null;
    params = new BehaviorSubject(convertToParamMap({}));
    api = {
      listBoms: vi.fn(() => ok({ showValue: true, hasMore: false, rows: [{ bomId: 5, itemId: 11, itemName: 'Installation kit', itemCode: 'KIT-3M', unitSymbol: 'NOS', qty: 10, isActive: true, components: 5, byProducts: 2, byProduct: 'Copper scrap', costOfOne: 2684.18, changedAt: '2026-12-27T22:40:00', changedBy: 'Nisha Varghese' }] })),
      bomItems: vi.fn(() => ok([SERVICE, PIPE, SCRAP, PUMP, KIT, OLD, BRACKET])),
      bomCost: vi.fn((itemId: number) => ok({ itemId, unitCost: 285 })),
      getBom: vi.fn(() => ok(saved())),
      bomHistory: () => ok([]),
      saveBom: vi.fn(() => ok(5, 'BOM of Installation kit saved.')),
      setBomActive: vi.fn(() => ok(5, 'BOM of Installation kit deactivated.')),
    };
  });

  it('lists the BOMs with the cost of one; without View it says so', async () => {
    const f = await create();
    for (const t of ['Installation kit', '10 NOS', 'Copper scrap + 1 more', '2,684.18', '27-12-2026', 'Nisha Varghese']) expect(text(f)).toContain(t);
    f.componentInstance.toggleInactive();
    expect(api.listBoms).toHaveBeenLastCalledWith(expect.objectContaining({ showInactive: true }));
    expect(text(await create({ view: false }))).toContain('You do not have View on Finance › BOM');
  });

  it('a new BOM: only goods kept in stock, and not an item that has a BOM', async () => {
    params.next(convertToParamMap({ open: 'new' }));
    const f = await create(), c = f.componentInstance, toast = vi.spyOn(TestBed.inject(ToastService), 'flash');
    c.openPick('made');
    expect(c.offered().map(i => i.itemId)).toEqual([1, 12, 3, 11, 2]);                 // no service, nothing inactive
    c.onPickText('made', 'pump'); c.choose('made', c.offered()[0]);
    expect(toast).toHaveBeenLastCalledWith('Drain pump set already has a BOM. Open it and change it.', 'error');
    c.onPickText('made', 'kit'); c.choose('made', c.offered()[0]); f.detectChanges();
    expect(c.form()!.itemId).toBe(11);
    expect((f.nativeElement.querySelector('[name="made"]') as HTMLInputElement).value).toBe('Installation kit · C11');
  });

  it('says why an item is not offered', async () => {
    params.next(convertToParamMap({ open: 'new' }));
    const f = await create(), c = f.componentInstance, toast = vi.spyOn(TestBed.inject(ToastService), 'flash');
    c.onPickText('made', 'kit'); c.choose('made', c.offered()[0]);
    const why = (box: 'comp' | 'by', t: string) => { c.onPickText(box, t); c.choose(box, c.offered()[0]); return toast.mock.lastCall![0]; };
    expect(why('comp', 'service')).toContain('only goods kept in stock');
    expect(why('comp', 'old relay')).toContain('is inactive');
    expect(why('comp', 'installation')).toBe('Installation kit cannot be a component of itself.');
    expect(why('by', 'installation')).toContain('is the item made');
    expect(why('comp', 'zzz')).toContain('Add it in Masters › Items first');
  });

  it('typed, summed and saved; then shown as saved', async () => {
    params.next(convertToParamMap({ open: 'new' }));
    const f = await create(), c = f.componentInstance;
    c.onPickText('made', 'kit'); c.choose('made', c.offered()[0]);
    c.typeFor('10');
    c.onPickText('comp', 'pipe'); c.choose('comp', c.offered()[0]); f.detectChanges();
    expect(api.bomCost).toHaveBeenCalledWith(1);
    put(f, 'Quantity of Copper pipe', '30'); put(f, 'Loss % of Copper pipe', '3');
    c.onPickText('by', 'scrap'); c.choose('by', c.offered()[0]); f.detectChanges();
    put(f, 'Quantity of Copper scrap', '1.5'); put(f, 'Cost of one Copper scrap', '610');
    put(f, 'Extra cost 1', 'Labour'); put(f, 'Amount of extra cost 1', '750');
    expect(text(f)).toContain('30.9 MTR');
    expect(text(f)).toContain('Cost of one864.15');                                   // (8,806.50 + 750 - 915) / 10
    c.onSave();
    await settle(f);
    expect(api.saveBom.mock.calls[0][0]).toEqual(expect.objectContaining({ bomId: 0, itemId: 11, qty: 10, extras: [{ name: 'Labour', amount: 750 }] }));
    expect(c.mode()).toBe('view');
    expect(text(f)).toContain('has its own BOM');
  });

  it('Edit changes nothing by itself; a stale copy offers Reload; Deactivate asks', async () => {
    params.next(convertToParamMap({ open: '5' }));
    const f = await create(), c = f.componentInstance;
    expect(c.position()).toEqual({ prev: null, next: 7 });
    c.onEdit(); f.detectChanges();
    expect(c.dirty()).toBe(false);
    api.saveBom = vi.fn(() => of({ success: false, message: 'This BOM was changed by someone else. Reload to see the latest.', data: null }));
    c.onSave(); f.detectChanges();
    expect(text(f)).toContain('changed by someone else');
    c.reload(); f.detectChanges();
    expect(c.switchLabel()).toBe('Deactivate');
    await c.onSwitch();
    expect(asked.at(-1)).toContain('Deactivate the BOM of Installation kit?');
    expect(api.setBomActive).toHaveBeenCalledWith(5, false, 44);
  });

  it('Make this item opens a new stock journal for it; not for an inactive BOM or without Create there', async () => {
    params.next(convertToParamMap({ open: '5' }));
    let f = await create();
    f.componentInstance.makeItem();
    expect(TestBed.inject(Router).navigate).toHaveBeenLastCalledWith(['/finance/inventory/stock-journal'], { queryParams: { open: 'new', bom: 11, back: '/finance/masters/bom?open=5', backName: 'BOM' } });
    f = await create(ALL, { stockJournal: { view: true } });
    expect(f.componentInstance.canMake()).toBe(false);
    api.getBom = () => ok(saved({ isActive: false }));
    f = await create();
    expect(f.componentInstance.canMake()).toBe(false);
    expect(f.componentInstance.switchLabel()).toBe('Activate');
  });

  it('prints without cost', async () => {
    params.next(convertToParamMap({ open: '5' }));
    const f = await create();
    f.componentInstance.onPrint();
    expect(printed.title).toBe('Bill of Materials · Installation kit (KIT-3M)');
    const t = JSON.stringify(printed);
    expect(t).toContain('Also made: Copper scrap 1.5 KGS');
    expect(t).not.toMatch(/610|285|750/);
  });

  it('View only, without the value right: no buttons and no cost', async () => {
    api.getBom = () => ok(saved({ showValue: false, components: [{ ...PIPE, qty: 30 }], byProducts: [{ ...SCRAP, qty: 1 }], extras: [] }));
    params.next(convertToParamMap({ open: '5' }));
    const f = await create({ view: true }, { stockValue: { view: false }, stockJournal: undefined }), c = f.componentInstance;
    expect([c.canAdd(), c.canEdit(), c.canSwitch(), c.canSave(), c.canMake()]).toEqual([false, false, false, false, false]);
    expect(f.nativeElement.querySelector('.ct.val')).toBeNull();
    expect(text(f)).not.toContain('Cost of one');
  });
});
