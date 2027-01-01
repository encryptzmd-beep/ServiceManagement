import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { todayIso } from '../shared/hsn/hsn-rules';
import { FinancePriceListsComponent } from './finance-price-lists-component';

const LISTS = [
  { priceListId: 1, name: 'Retail', locationId: null, locationName: null, ratesIncludeGst: false, isDefault: true, isActive: true, rateCount: 2, partyCount: 0, version: 3 },
  { priceListId: 2, name: 'Dealer', locationId: 7, locationName: 'Koratty', ratesIncludeGst: false, isDefault: false, isActive: true, rateCount: 0, partyCount: 1, version: 4 },
];
const PAGE = { lists: LISTS, branches: [{ locationId: 7, locationName: 'Koratty' }], groups: [{ itemGroupId: 1, parentId: null, name: 'Air Conditioners', isActive: true }] };
const r = (itemId: number, name: string, change: object = {}) => ({
  itemId, code: 'C' + itemId, name, kind: 1, groupName: null, unitSymbol: 'NOS', salesRate: 240, rate: null, discountPct: null, fromDate: null, slabList: [], total: 2, ...change,
});
const ROWS = [r(4, 'Split AC', { salesRate: 41000, rate: 39500, fromDate: '2027-01-01', slabList: [{ fromQty: 5, rate: 38900, discountPct: null }] }), r(5, 'Compressor relay')];

describe('FinancePriceListsComponent', () => {
  const ok = (data: any, message = '') => of({ success: true, message, data });
  let api: any;
  let dialog: any;

  const create = (rights = { create: true, edit: true }) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, priceLists: rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinancePriceListsComponent],
      providers: [provideRouter([]), { provide: FinanceService, useValue: api }, { provide: DialogService, useValue: dialog }, { provide: ToastService, useValue: { flash: vi.fn() } }],
    });
    const fixture = TestBed.createComponent(FinancePriceListsComponent);
    fixture.detectChanges();
    return fixture;
  };
  const el = (f: any) => f.nativeElement as HTMLElement;

  beforeEach(() => {
    dialog = { confirm: vi.fn(async () => true) };
    api = {
      priceListPage: vi.fn(() => ok(PAGE)),
      priceRates: vi.fn(() => ok({ rows: ROWS, total: 2 })),
      getAudit: () => ok([]),
      priceListSave: vi.fn(() => ok(3)),
      priceRatesSave: vi.fn(() => ok(2, '2 rates saved.')),
      priceFill: vi.fn(() => ok([{ itemId: 5, name: 'Compressor relay', oldRate: null, newRate: 220 }])),
      priceImport: vi.fn(),
    };
  });

  it('shows the lists as cards on top with the default and the branch, and the rates of the first list', () => {
    const f = create();
    const lists = [...el(f).querySelectorAll('.strip .lc .nm')].map(n => n.textContent!.replace(/\s+/g, ' ').trim());
    expect(lists).toEqual(['Retail Default', 'Dealer Koratty']);
    expect(el(f).querySelector('.strip .lc.on .meta')!.textContent).toContain('2 rates · all branches · rates without GST');
    expect(el(f).querySelector('.strip .lc.add')).toBeTruthy();
    expect(api.priceRates).toHaveBeenCalledWith(1, expect.objectContaining({ skip: 0, take: 200 }));
    expect(api.priceRates.mock.calls[0][1].withRate).toBeUndefined();
    // slabs: a count that opens the slab rows; the vs-sales column
    const slabBtn = el(f).querySelector('.c-slab .link') as HTMLButtonElement;
    expect(slabBtn.textContent).toContain('1 slab');
    expect(el(f).querySelector('.r.srow')).toBeNull();
    slabBtn.click(); f.detectChanges();
    expect(el(f).querySelector('.r.srow')!.textContent).toContain('5 NOS or more');
    expect((el(f).querySelector('.r.srow input.sin') as HTMLInputElement).value).toBe('38900');
    expect(el(f).querySelector('.c-vs')!.textContent!.trim()).toBe('−3.7%');
    expect((el(f).querySelectorAll('input.rin')[1] as HTMLInputElement).placeholder).toBe('sales rate');
    expect(el(f).querySelector('.save')).toBeNull();
  });

  it('Only items with a list rate asks the API for them; History opens as a side panel', () => {
    const f = create();
    const c = f.componentInstance;
    c.setWithRate(true);
    expect(api.priceRates).toHaveBeenLastCalledWith(1, expect.objectContaining({ withRate: true }));
    c.historyOpen.set(true); f.detectChanges();
    expect(el(f).querySelector('.drawer h2')!.textContent).toContain('History · Retail');
    c.onKey(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(c.historyOpen()).toBe(false);
  });

  it('looking at a later date: new rates count from that date; back to an earlier date: from today', async () => {
    const f = create();
    const c = f.componentInstance;
    await c.setAsOn('2099-01-01');
    expect(c.fromDate()).toBe('2099-01-01');
    await c.setAsOn('2020-01-01');
    expect(c.fromDate()).toBe(todayIso());
  });

  it('a slab rate typed in its row is a change; the same rate again is not', () => {
    const f = create();
    const c = f.componentInstance;
    c.setSlab(ROWS[0] as any, 5, '38500', null);
    expect(c.changeCount()).toBe(1);
    expect(c.isRateChanged(ROWS[0] as any)).toBe(false);
    c.setSlab(ROWS[0] as any, 5, '38900', null);
    expect(c.changeCount()).toBe(0);
    c.setSlab(ROWS[0] as any, 5, '', null);
    expect(c.saveError()).toContain('remove it');
    c.openSlab(ROWS[1] as any);
    expect(c.isOpen(ROWS[1] as any)).toBe(true);
  });

  it('typed rates are marked changed and saved from the chosen date; the same value again is no change', () => {
    const f = create();
    const c = f.componentInstance;
    c.setRate(ROWS[0] as any, '39500');
    expect(c.changeCount()).toBe(0);
    c.setRate(ROWS[1] as any, '215');
    c.setDisc(ROWS[1] as any, '2');
    c.slabFor.set({ itemId: 4, fromQty: '10', rate: '38000', discountPct: '' });
    c.addSlab(ROWS[0] as any);
    expect(c.changeCount()).toBe(2);
    expect(c.netOf(ROWS[1] as any)).toBe(210.7);
    f.detectChanges();
    expect(el(f).querySelector('.save')!.textContent).toContain('2 rates changed');
    expect(el(f).querySelector('.save')!.textContent).toContain('New rates count from');
    c.fromDate.set('2027-04-01');
    c.onSave();
    expect(api.priceRatesSave).toHaveBeenCalledWith(1, '2027-04-01', [
      { itemId: 5, fromQty: 0, rate: 215, discountPct: 2 }, { itemId: 4, fromQty: 10, rate: 38000, discountPct: null },
    ]);
    expect(c.changeCount()).toBe(0);
  });

  it('a cleared rate goes back to the item rate; Fill rates marks the rates it suggests', () => {
    const f = create();
    const c = f.componentInstance;
    c.clearRate(ROWS[0] as any);
    expect(c.netOf(ROWS[0] as any)).toBe(41000);
    c.openFill();
    c.patchFill({ percent: 10, sign: -1, round: 10 });
    c.runFill();
    expect(api.priceFill).toHaveBeenCalledWith(1, expect.objectContaining({ sourceListId: null, percent: -10, round: 10 }));
    expect(c.rateOf(ROWS[1] as any)).toBe(220);
    expect(c.changeCount()).toBe(2);
  });

  it('a new list for one branch cannot be the default; changing list asks before dropping changes', async () => {
    const f = create();
    const c = f.componentInstance;
    c.onNew();
    c.patchList({ name: 'Wholesale' });
    c.setOneBranch(true);
    expect(c.listForm()!.locationId).toBe(7);
    expect(c.listForm()!.isDefault).toBe(false);
    c.onSave();
    expect(api.priceListSave).toHaveBeenCalledWith(expect.objectContaining({ name: 'Wholesale', locationId: 7, isDefault: false }));
    c.listForm.set(null);
    c.setRate(ROWS[1] as any, '200');
    dialog.confirm = vi.fn(async () => false);
    await c.pickList(2);
    expect(c.listId()).toBe(1);
    expect(c.changeCount()).toBe(1);
  });

  it('read only without the Edit right', () => {
    const f = create({ create: false, edit: false });
    expect(f.componentInstance.canFill()).toBe(false);
    expect((el(f).querySelector('input.rin') as HTMLInputElement).readOnly).toBe(true);
    expect(el(f).textContent).toContain('Read only');
  });
});
