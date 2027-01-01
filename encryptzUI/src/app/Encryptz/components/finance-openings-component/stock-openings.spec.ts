import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { DialogService } from '../../Services/dialog-service';
import { StockOpeningItem } from '../../Models/StockOpeningModels';
import { FinanceStockOpeningsComponent } from './stock-openings';
import { needsPanel, nextBatchNo, panelLabel, parseQty, rowsProblem, serialsFrom, spareSummary, trackTag, valueOf } from './stock-opening-rules';

const item = (o: Partial<StockOpeningItem>): StockOpeningItem => ({
  itemId: 1, name: 'Copper pipe 1/4"', code: 'CP-14', itemGroupId: 6, groupName: 'Spare parts', groupPath: 'Spare parts', unitSymbol: 'MTR', decimals: 2,
  trackBatch: false, trackExpiry: false, trackSerial: false, purchaseRate: 210, isActive: true, qty: 0, amount: 0, rowsCount: 0, godownCount: 0,
  batchCount: 0, serialCount: 0, godownId: null, godownName: null, rate: null, version: 0, total: 3, ...o,
});

describe('stock opening rules', () => {
  it('reads quantities and serial numbers', () => {
    expect(parseQty('1,200.5')).toBe(1200.5);
    expect(parseQty('')).toBe(0);
    expect(parseQty('12x')).toBeNull();
    expect(serialsFrom(' LG1\nLG2\t LG3 ,\n\n')).toEqual(['LG1', 'LG2', 'LG3']);
    expect(valueOf(3.5, 78.5714)).toBe(275);
    expect(nextBatchNo('R32-2511')).toBe('R32-2512');
    expect(nextBatchNo('B-009')).toBe('B-010');
    expect(nextBatchNo('X')).toBe('X');
  });

  it('opens the panel for batch, serial and many-godown items', () => {
    expect(needsPanel(item({}))).toBe(false);
    expect(needsPanel(item({ trackBatch: true }))).toBe(true);
    expect(needsPanel(item({ rowsCount: 2 }))).toBe(true);
    expect(panelLabel(item({ trackSerial: true, serialCount: 3 }))).toBe('3 serials ›');
    expect(panelLabel(item({ trackBatch: true, batchCount: 1 }))).toBe('1 batch ›');
    expect(panelLabel(item({ trackBatch: true }))).toBe('Add batches ›');
    expect(panelLabel(item({ rowsCount: 2, godownCount: 2 }))).toBe('2 godowns ›');
    expect(trackTag(item({ trackBatch: true, trackExpiry: true }))).toBe('Batch · expiry');
  });

  it('checks rows like the server: decimals, batches, expiry, serials', () => {
    const row = (o: Record<string, unknown>) => ({ godownId: 1, batchNo: null, mfgDate: null, expiryDate: null, qty: 1, rate: 1, serials: [], ...o }) as any;
    expect(rowsProblem(item({}), [row({ qty: 1.234 })], false)).toBe('Copper pipe 1/4": MTR takes 2 decimal(s).');
    expect(rowsProblem(item({}), [row({}), row({})], false)).toContain('a godown is used twice');
    const gas = item({ name: 'R32', trackBatch: true, trackExpiry: true, decimals: 3 });
    expect(rowsProblem(gas, [row({})], false)).toContain('type the batch number');
    expect(rowsProblem(gas, [row({ batchNo: 'B1' })], false)).toContain('expiry date of batch B1');
    expect(rowsProblem(gas, [row({ batchNo: 'B1', mfgDate: '2026-02-01', expiryDate: '2026-01-01' })], false)).toContain('expires before it was made');
    const ac = item({ name: 'Split AC', trackSerial: true, decimals: 0 });
    expect(rowsProblem(ac, [row({ qty: 2, serials: ['A1'] })], false)).toContain('2 piece(s) need 2 serial number(s); 1 typed');
    expect(rowsProblem(ac, [row({ qty: 1, serials: ['A1'] }), row({ godownId: 2, qty: 1, serials: ['a1'] })], true)).toBe('Serial number a1 is typed twice.');
    expect(rowsProblem(ac, [row({ qty: 2, serials: ['A1', 'A2'] })], false)).toBeNull();
    expect(rowsProblem(item({}), [row({ godownId: 0 })], true)).toContain('choose the godown');
  });

  it('sorts spare parts stock into ready, no rate and tracked', () => {
    const s = (o: Record<string, unknown>) => ({ itemId: 1, name: 'x', code: null, qty: 2, purchaseRate: 10, trackBatch: false, trackSerial: false, ...o }) as any;
    const r = spareSummary([s({}), s({ itemId: 2, purchaseRate: null }), s({ itemId: 3, trackSerial: true })]);
    expect([r.ready.length, r.noRate.length, r.tracked.length]).toEqual([1, 1, 1]);
  });
});

describe('FinanceStockOpeningsComponent', () => {
  const ok = (data: any) => of({ success: true, message: 'Opening stock of 1 item saved.', data });
  let api: any;
  const ROWS = () => [
    item({ itemId: 1, name: 'Copper pipe 1/4"', qty: 40, amount: 8400, rowsCount: 1, godownCount: 1, godownId: 3, godownName: 'Main godown', rate: 210, version: 77 }),
    item({ itemId: 2, name: 'Run capacitor 45 uF', code: 'CAP-45', unitSymbol: 'NOS', decimals: 0, purchaseRate: 55 }),
    item({ itemId: 3, name: 'Refrigerant R32', code: 'GAS-R32', unitSymbol: 'KGS', decimals: 3, trackBatch: true, trackExpiry: true, qty: 8.5, amount: 650, rowsCount: 2, batchCount: 2, godownCount: 1, version: 80 }),
    item({ itemId: 4, name: 'Split AC 1.5 T', itemGroupId: 5, groupName: 'Split units', groupPath: 'Air Conditioners › Split units', unitSymbol: 'NOS', decimals: 0, trackSerial: true, purchaseRate: 36900 }),
  ];

  const create = async (editable = true, branch = 5) => {
    api = {
      itemGroupTree: () => ok({ groups: [{ itemGroupId: 4, parentId: null, name: 'Air Conditioners', isActive: true }, { itemGroupId: 5, parentId: 4, name: 'Split units', isActive: true },
        { itemGroupId: 6, parentId: null, name: 'Spare parts', isActive: true }], primaryCount: 0 }),
      stockOpenings: vi.fn(() => ok({ booksStart: '2026-04-01T00:00:00', multipleGodowns: false, itemCount: 4, withStock: 2, value: 9050, branchValue: 9050,
        godowns: [{ godownId: 3, name: 'Main godown', isDefault: true }], rows: ROWS() })),
      stockOpeningRows: vi.fn(() => ok([
        { stockOpeningId: 1, godownId: 3, batchNo: 'R32-2511', mfgDate: '2025-11-01T00:00:00', expiryDate: '2028-10-01T00:00:00', qty: 5, rate: 75, amount: 375, serials: [] },
      ])),
      saveStockOpenings: vi.fn(() => ok(1)),
      spareStock: vi.fn(() => ok([{ itemId: 2, name: 'Run capacitor 45 uF', code: 'CAP-45', qty: 12, purchaseRate: 55, trackBatch: false, trackSerial: false },
        { itemId: 4, name: 'Split AC 1.5 T', code: null, qty: 2, purchaseRate: 36900, trackBatch: false, trackSerial: true }])),
    };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceStockOpeningsComponent],
      providers: [{ provide: FinanceService, useValue: api }, { provide: DialogService, useValue: { confirm: () => Promise.resolve(true) } }],
    });
    const f = TestBed.createComponent(FinanceStockOpeningsComponent);
    f.componentRef.setInput('branchId', branch);
    f.componentRef.setInput('branchName', 'Koratty');
    f.componentRef.setInput('editable', editable);
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
    return f;
  };

  it('lists the items of the branch by group with qty, rate and value', async () => {
    const f = await create();
    const c = f.componentInstance;
    expect(api.stockOpenings).toHaveBeenCalledWith({ locationId: 5, take: 5000 });
    expect(c.bands().map(b => b.name)).toEqual(['Spare parts', 'Air Conditioners › Split units']);
    expect(c.totals()).toEqual({ value: 9050, withStock: 2 });
    const text = f.nativeElement.textContent as string;
    expect(text).toContain('2 batches ›');
    expect(text).toContain('Add serials ›');
    c.chip.set(1);
    expect(c.shown().map(r => r.itemId)).toEqual([1, 3]);
    c.chip.set(0);
    c.groupId.set(4);
    expect(c.shown().map(r => r.itemId)).toEqual([4]);
  });

  it('types qty and rate in the grid and saves only the changed items (empty rate = purchase rate)', async () => {
    const c = (await create()).componentInstance;
    const cap = c.rows().find(r => r.itemId === 2)!;
    c.setDraft(cap, { qty: '12' });
    expect(c.rowValue(cap)).toBe(660);
    expect(c.changed().map(r => r.itemId)).toEqual([2]);
    c.save();
    expect(api.saveStockOpenings).toHaveBeenCalledWith(5, [{ itemId: 2, version: 0, rows: [{ godownId: 3, batchNo: null, mfgDate: null, expiryDate: null, qty: 12, rate: 55, serials: [] }] }]);
    expect(c.drafts()).toEqual({});
  });

  it('a plain item goes into the panel with Godowns › to use more than one godown (not with an unsaved change)', async () => {
    const f = await create();
    const c = f.componentInstance;
    c.multipleGodowns.set(true);
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Godowns ›');
    const cap = c.rows().find(r => r.itemId === 2)!;
    c.setDraft(cap, { qty: '3' });
    c.openGodowns(cap);
    expect(api.stockOpeningRows).not.toHaveBeenCalled();
    c.drafts.set({});
    c.openGodowns(cap);
    await f.whenStable();
    expect(api.stockOpeningRows).toHaveBeenCalledWith(2, 5);
    expect(c.panelFor()?.itemId).toBe(2);
  });

  it('a qty of 0 removes the opening; a wrong number is refused', async () => {
    const c = (await create()).componentInstance;
    const pipe = c.rows().find(r => r.itemId === 1)!;
    c.setDraft(pipe, { qty: '0' });
    c.save();
    expect(api.saveStockOpenings).toHaveBeenCalledWith(5, [{ itemId: 1, version: 77, rows: [] }]);
    c.setDraft(c.rows().find(r => r.itemId === 2)!, { qty: '1.5' });
    api.saveStockOpenings.mockClear();
    c.save();
    expect(api.saveStockOpenings).not.toHaveBeenCalled();
  });

  it('opens the batches of a batch item and saves the panel rows', async () => {
    const f = await create();
    const c = f.componentInstance;
    await c.openPanel(c.rows().find(r => r.itemId === 3)!);
    f.detectChanges();
    expect(api.stockOpeningRows).toHaveBeenCalledWith(3, 5);
    expect(c.lines()[0]).toEqual({ godownId: 3, batchNo: 'R32-2511', mfgDate: '2025-11-01', expiryDate: '2028-10-01', qty: '5.000', rate: '75.00', serialText: '' });
    c.addLine(true);
    expect(c.lines()[1].batchNo).toBe('R32-2512');
    c.lines()[1].qty = '3.5';
    c.lines()[1].rate = '78.5714';
    c.touch();
    expect(c.panelTotal()).toEqual({ qty: 8.5, value: 650 });
    c.savePanel();
    expect(api.saveStockOpenings).toHaveBeenCalledWith(5, [{ itemId: 3, version: 80, rows: [
      { godownId: 3, batchNo: 'R32-2511', mfgDate: '2025-11-01', expiryDate: '2028-10-01', qty: 5, rate: 75, serials: [] },
      { godownId: 3, batchNo: 'R32-2512', mfgDate: '2025-11-01', expiryDate: '2028-10-01', qty: 3.5, rate: 78.5714, serials: [] },
    ] }]);
  });

  it('a serial item counts its serial numbers as the qty', async () => {
    const c = (await create()).componentInstance;
    api.stockOpeningRows = vi.fn(() => ok([]));
    await c.openPanel(c.rows().find(r => r.itemId === 4)!);
    const l = c.lines()[0];
    c.serialsTyped(l, 'LG15IV2603118\nLG15IV2603119\n');
    expect(l.qty).toBe('2');
    c.savePanel();
    expect(api.saveStockOpenings).toHaveBeenCalledWith(5, [{ itemId: 4, version: 0, rows: [
      { godownId: 3, batchNo: null, mfgDate: null, expiryDate: null, qty: 2, rate: 36900, serials: ['LG15IV2603118', 'LG15IV2603119'] },
    ] }]);
  });

  it('takes spare parts stock: fills plain items, leaves serial items, saves nothing yet', async () => {
    const c = (await create()).componentInstance;
    c.takeFromSpares();
    expect(c.spare()!.ready.length).toBe(1);
    expect(c.spare()!.tracked.length).toBe(1);
    c.fillFromSpares();
    expect(c.changed().map(r => r.itemId)).toEqual([2]);
    expect(api.saveStockOpenings).not.toHaveBeenCalled();
  });

  it('all branches and view only are read only', async () => {
    const f = await create(true, 0);
    expect(f.componentInstance.canEdit()).toBe(false);
    expect(api.stockOpenings).toHaveBeenCalledWith({ locationId: null, take: 5000 });
    const g = await create(false);
    expect(g.componentInstance.canEdit()).toBe(false);
    expect((g.nativeElement as HTMLElement).querySelector('[data-sqty="2"]')!.hasAttribute('disabled')).toBe(true);
    expect(g.nativeElement.textContent).not.toContain('Take from spare parts stock');
  });

  it('prints the items with stock and the total', async () => {
    const c = (await create()).componentInstance;
    const doc = c.printDoc();
    expect(doc.title).toBe('Opening stock');
    expect(doc.subtitle).toContain('Koratty');
    const rows = (doc.blocks[0] as any).rows;
    expect(rows.length).toBe(3);
    expect(rows[2].cells).toEqual(['Total', '2 items', '', '', '', '9,050.00']);
    expect(rows[1].cells[4]).toBe('');            // two batches: no one rate
  });

  it('prints the rate of a serial or batch item that has one row', async () => {
    const c = (await create()).componentInstance;
    c.rows.update(rs => rs.map(r => r.itemId === 4 ? { ...r, qty: 3, amount: 110700, rowsCount: 1, serialCount: 3, godownCount: 1, rate: 36900 } : r));
    const rows = (c.printDoc().blocks[0] as any).rows;
    const split = rows.find((x: any) => String(x.cells[1]).startsWith('Split AC'));
    expect(split.cells[4]).toBe('36,900.00');
  });
});
