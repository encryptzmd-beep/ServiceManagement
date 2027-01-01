import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { FinanceItemsComponent } from './finance-items-component';
import { blankItem } from './item-rules';

const PAGE = {
  groups: [{ itemGroupId: 1, parentId: null, name: 'Air conditioners', isActive: true }, { itemGroupId: 2, parentId: 1, name: 'Split', isActive: true },
    { itemGroupId: 3, parentId: null, name: 'Spare parts', isActive: true }],
  units: [{ unitId: 4, symbol: 'NOS', name: 'Numbers', uqcCode: 'NOS', decimals: 0, isActive: true }, { unitId: 6, symbol: 'BOX', name: 'Box', uqcCode: 'BOX', decimals: 0, isActive: true },
    { unitId: 9, symbol: 'JOB', name: 'Job', uqcCode: 'OTH', decimals: 0, isActive: true }],
  costing: 'Average', negative: 'Warn', trackingAllowed: true, hsnMode: 'Standard',
};
const row = (itemId: number, name: string, change: object = {}) => ({
  itemId, kind: 1, name, code: 'C' + itemId, barcode: null, itemGroupId: 2, groupName: 'Split', baseUnitId: 4, unitSymbol: 'NOS', hsnCode: '8415',
  taxability: 1, salesRate: 42500, mrp: 48000, productMasterId: null, sparePartId: null, isActive: true, total: 3, gstText: '28%', ...change,
});
const ROWS = [row(11, 'Split AC 1.5 ton', { productMasterId: 5 }), row(12, 'Compressor relay', { sparePartId: 8, groupName: 'Spare parts', gstText: '18%' }),
  row(13, 'AC service visit', { kind: 2, hsnCode: '998719', gstText: '18%', groupName: null, itemGroupId: null })];
const detail = (id: number) => {
  const r = ROWS.find(x => x.itemId === id) ?? row(id, 'Copper pipe 1/4 inch');
  return { item: { ...blankItem(4), ...r, units: [], version: 7, linkName: r.name, linkCode: r.code }, gstText: r.gstText, hsnDescription: 'Air conditioning machines', gstComing: null };
};

describe('FinanceItemsComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  let api: any;
  let dialog: any;

  const create = (rights = { create: true, edit: true }, query: Record<string, string> = {}) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, items: rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceItemsComponent],
      providers: [provideRouter([]), { provide: FinanceService, useValue: api }, { provide: DialogService, useValue: dialog },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(query) } } }],
    });
    const fixture = TestBed.createComponent(FinanceItemsComponent);
    fixture.detectChanges();
    return fixture;
  };
  const el = (f: any) => f.nativeElement as HTMLElement;
  const names = (f: any) => [...el(f).querySelectorAll('.r .c-name b')].map(n => n.textContent!.trim());

  beforeEach(() => {
    dialog = { confirm: vi.fn(async () => true) };
    api = {
      itemPage: () => ok(PAGE),
      itemList: vi.fn(() => ok({ counts: { allCount: 3, goods: 2, services: 1, fromProducts: 1, fromSpareParts: 1, financeOnly: 1 }, rows: ROWS, total: 3 })),
      itemGet: vi.fn((id: number) => ok(detail(id))),
      getAudit: () => ok([]),
      itemSave: vi.fn(() => ok(14)),
      itemGroupSave: vi.fn(() => ok(20)),
      hsnList: vi.fn(() => ok({ rows: [{ code: '841510', description: 'Split-system air conditioners', minRate: 28, rateText: '28%' }], total: 1 })),
    };
  });

  it('lists the items with group, HSN, GST today and where each comes from; the first is opened', () => {
    const f = create();
    expect(names(f)).toEqual(['Split AC 1.5 ton', 'Compressor relay', 'AC service visit']);
    const text = el(f).textContent!;
    expect(text).toContain('From products 1');
    expect(text).toContain('Finance only 1');
    expect([...el(f).querySelectorAll('.r .c-src')].map(n => n.textContent!.trim())).toEqual(['Product', 'Spare part', 'Finance']);
    expect(el(f).querySelector('.r:nth-child(3) .c-grp')!.textContent).toContain('Primary');
    expect(el(f).querySelector('.sd h2')!.textContent).toContain('Split AC 1.5 ton');
    expect(el(f).querySelector('.side2')!.textContent).toContain('Product');
  });

  it('each row carries its group under the name and the full name as a tooltip, for a narrow list', () => {
    const f = create();
    const r = el(f).querySelector('.r:nth-child(3) .c-name')! as HTMLElement;
    expect(r.querySelector('.grp-s')!.textContent).toBe('Primary');
    expect(r.title).toBe('AC service visit');
    // the heading and the rows leave out the same columns: they carry the same class names
    const cls = (q: string) => [...el(f).querySelectorAll(q)].map(n => [...n.classList].find(c => c.startsWith('c-')));
    expect(cls('.head > span')).toEqual(cls('.r:nth-child(1) > span'));
  });

  it('the chips, the group and find ask the API again', async () => {
    const f = create();
    const c = f.componentInstance;
    c.setKind(2);
    expect(api.itemList).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 2, skip: 0, take: 100 }));
    c.setSource('S');
    c.setGroup('0');
    expect(api.itemList).toHaveBeenLastCalledWith(expect.objectContaining({ source: 'S', groupId: 0 }));
  });

  it('opens the item given in ?id= (Open in Finance)', () => {
    create(undefined, { id: '12' });
    expect(api.itemGet).toHaveBeenCalledWith(12);
  });

  it('a new item: checks on screen, then saves it cleaned', () => {
    const f = create();
    const c = f.componentInstance;
    c.onNew(); f.detectChanges();
    expect(c.form()!.baseUnitId).toBe(4);
    c.onSave(); f.detectChanges();
    expect(el(f).querySelector('.hint.e')!.textContent).toContain('Enter the item name.');
    expect(api.itemSave).not.toHaveBeenCalled();
    c.patch({ name: ' Copper pipe 1/4" ', code: ' ' });
    c.pickHsn({ code: '741110', description: 'Copper tubes', minRate: 18, rateText: '18%' } as any);
    f.detectChanges();
    expect(el(f).textContent).toContain('GST today: 18% (CGST 9 + SGST 9)');
    c.onSave();
    expect(api.itemSave).toHaveBeenCalledWith(expect.objectContaining({ name: 'Copper pipe 1/4"', code: null, hsnCode: '741110', itemId: 0 }));
  });

  it('a code with more than one rate today: the item chooses its rate, and saves it', () => {
    api.itemGstOptions = vi.fn(() => ok([{ rate: 5, text: 'As described in 9/2025-CT(R) Sch I S.No 437', isVerified: true },
      { rate: 18, text: 'As described in 9/2025-CT(R) Sch II S.No 387', isVerified: false }]));
    const f = create();
    const c = f.componentInstance;
    c.onNew(); f.detectChanges();
    c.patch({ name: 'Compressor relay' });
    c.pickHsn({ code: '8536', description: 'Switches and relays', minRate: 5, maxRate: 18, rateText: '5% / 18%' } as any);
    f.detectChanges();
    expect(api.itemGstOptions).toHaveBeenCalledWith('8536');
    const sel = el(f).querySelector('#it-rate') as HTMLSelectElement;
    expect(sel).toBeTruthy();
    expect(sel.textContent).toContain('18% · As described in 9/2025-CT(R) Sch II S.No 387 (not verified)');
    expect(el(f).textContent).toContain('every voucher line will ask for the rate');
    c.patch({ gstRateChoice: 18 }); f.detectChanges();
    expect(el(f).textContent).toContain('GST today: 18% (CGST 9 + SGST 9)');
    expect(el(f).textContent).not.toContain('every voucher line will ask for the rate');
    c.onSave();
    expect(api.itemSave).toHaveBeenCalledWith(expect.objectContaining({ hsnCode: '8536', gstRateChoice: 18 }));
  });

  it('another code clears the rate choice; a code with one rate shows no choice', () => {
    api.itemGstOptions = vi.fn(() => ok([{ rate: 5, text: 'A', isVerified: true }, { rate: 18, text: 'B', isVerified: true }]));
    const f = create();
    const c = f.componentInstance;
    c.onNew(); f.detectChanges();
    c.pickHsn({ code: '8536', description: 'Switches and relays', minRate: 5, maxRate: 18, rateText: '5% / 18%' } as any);
    c.patch({ gstRateChoice: 18 }); f.detectChanges();
    c.pickHsn({ code: '741110', description: 'Copper tubes', minRate: 18, maxRate: 18, rateText: '18%' } as any);
    f.detectChanges();
    expect(c.form()!.gstRateChoice ?? null).toBeNull();
    expect(el(f).querySelector('#it-rate')).toBeNull();
  });

  it('a service: unit JOB, no stock section, SAC asked', () => {
    const f = create();
    const c = f.componentInstance;
    c.onNew();
    c.setFormKind(2); f.detectChanges();
    expect(c.form()!.baseUnitId).toBe(9);
    expect(c.form()!.maintainStock).toBe(false);
    expect(el(f).textContent).not.toContain('Maintain stock');
    expect((el(f).querySelector('#it-hsn') as HTMLInputElement).placeholder).toContain('SAC');
  });

  it('marks the shared fields on a linked item and keeps the link on save', () => {
    const f = create();
    const c = f.componentInstance;
    c.onEdit(); f.detectChanges();
    expect(el(f).querySelectorAll('.edit-panel .shared').length).toBeGreaterThanOrEqual(5);
    c.patch({ salesRate: 41000 });
    c.onSave();
    expect(api.itemSave).toHaveBeenCalledWith(expect.objectContaining({ itemId: 11, productMasterId: 5, salesRate: 41000, version: 7 }));
  });

  it('an HSN typed in full is taken; one that is not in the list is refused (deep test, issue 7)', async () => {
    const f = create();
    const c = f.componentInstance;
    c.onEdit();
    c.hsnText.set(' 8415 99 ');
    await c.onSave();
    expect(api.itemSave).not.toHaveBeenCalled();
    expect(c.formError()).toBe('HSN "8415 99" is not in your HSN list. Pick one from the list, or clear it.');
    c.hsnText.set('8415.10');
    await c.onSave();
    expect(api.itemSave).toHaveBeenCalledWith(expect.objectContaining({ itemId: 11, hsnCode: '841510' }));
  });

  it('Deactivate asks first and says the product goes too', async () => {
    const f = create();
    api.itemInUse = vi.fn(() => ok('It still has stock: 5 NOS in Aluva.'));
    await f.componentInstance.onCancelDoc();
    expect(dialog.confirm).toHaveBeenCalledWith('Deactivate Split AC 1.5 ton? The product is deactivated too. It still has stock: 5 NOS in Aluva.');
    expect(api.itemSave).toHaveBeenCalledWith(expect.objectContaining({ itemId: 11, isActive: false }));
  });

  it('+ New group adds it under the chosen parent and picks it', () => {
    const f = create();
    const c = f.componentInstance;
    c.onNew(); c.openGroup();
    c.groupAsk.set({ name: 'split', parentId: 1 });
    c.saveGroup();
    expect(c.groupError()).toBe('"split" is already an item group.');
    c.groupAsk.set({ name: 'Cassette', parentId: 1 });
    c.saveGroup();
    expect(api.itemGroupSave).toHaveBeenCalledWith(expect.objectContaining({ name: 'Cassette', parentId: 1 }));
    expect(c.form()!.itemGroupId).toBe(20);
    expect(c.tree().map(t => t.group.name)).toEqual(['Air conditioners', 'Cassette', 'Split', 'Spare parts']);
  });

  it('read only without rights: no New, no Edit', () => {
    const f = create({ create: false, edit: false });
    const c = f.componentInstance;
    expect(c.canNew()).toBe(false);
    expect(c.canEdit()).toBe(false);
    expect(el(f).textContent).toContain('Read only');
  });
});
