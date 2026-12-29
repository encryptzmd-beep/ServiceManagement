import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { ProjectMaterial, ProjectMaterialOpen } from '../../Models/ProjectMaterialModels';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { fromStock, setQty, tickSerial } from '../finance-godown-transfer-component/godown-transfer-rules';
import { FinancePrintService } from '../finance-shell-component/finance-print';
import { pageOwnsKey } from '../finance-shell-component/finance-menu';
import { movePage } from '../finance-reports-component/stock-summary-rules';
import { ymd } from '../finance-vouchers-component/voucher-rules';
import { FinanceProjectMaterialComponent } from './finance-project-material-component';
import { byProject, materialHistory, materialKey, materialProblem, materialToSave, mergeOpen, openLine, statusText, sumUse, usedQty } from './project-material-rules';

const TODAY = '2026-12-29';
const raw = (itemId: number, itemName: string, fromQty: number, extra: any = {}) => ({ itemId, itemName, itemCode: 'C' + itemId, unitSymbol: 'NOS', decimals: 0, fromQty, toQty: 0, unitCost: 100, serials: [], ...extra });
const RELAY = () => raw(1, 'Compressor relay', 141, { unitCost: 235.07, barcode: '890100' });
const AC = () => raw(2, 'Split AC', 3, { trackSerial: true, unitCost: 33680, serials: ['SN1', 'SN2', 'SN3'] });
const open = (issueLineId: number, issueNo: string, itemId: number, itemName: string, pending: number, extra: any = {}): ProjectMaterialOpen =>
  ({ issueLineId, issueId: issueLineId + 100, issueNo, issueDate: '2026-12-03T00:00:00', itemId, itemName, unitSymbol: 'NOS', decimals: 0, issued: pending, back: 0, pending, unitCost: 235.07, serials: [], ...extra });
const OPEN = () => [open(11, 'PMI/0001', 1, 'Compressor relay', 12), open(12, 'PMI/0002', 1, 'Compressor relay', 6), open(13, 'PMI/0002', 2, 'Split AC', 1, { trackSerial: true, serials: ['SN9'], unitCost: 33680 })];
const doc = (extra: Partial<ProjectMaterial> = {}): ProjectMaterial => ({ voucherId: 0, kind: 1, voucherDate: TODAY, finProjectId: 3, godownId: 1, status: 1, lines: [], ...extra });
const use = (finProjectId: number, projectName: string, itemId: number, itemName: string, issued: number, back: number, issuedValue: number, backValue: number, extra: any = {}) =>
  ({ finProjectId, projectName, customerName: 'Kerala Electricals Supply', costCentre: 'Service', itemId, itemName, unitSymbol: 'NOS', decimals: 0, issued, back, issuedValue, backValue, noCost: false, ...extra });
const USE = [use(3, 'ABC Hospital AMC', 1, 'Compressor relay', 18, 2, 4231.26, 470.14), use(3, 'ABC Hospital AMC', 2, 'Split AC', 1, 0, 33680, 0), use(4, 'Joseph Textiles fit-out', 5, 'Copper pipe', 25, 0, 5350, 0)];

(globalThis as any).CSS ??= { escape: (t: string) => t.replace(/[^\w-]/g, c => '\\' + c) };   // jsdom has none

describe('Project Material rules', () => {
  it('refuses an issue before the API', () => {
    const l = fromStock(RELAY());
    const p = (d: Partial<ProjectMaterial>, lines: any[] = [l], lock: string | null = null) => materialProblem(doc(d), lines, TODAY, lock, 'Main godown');
    expect(p({})).toBe('Type the quantity of Compressor relay.');
    setQty(l, '6');
    expect(p({})).toBeNull();
    expect(p({ finProjectId: 0 })).toBe('Choose the project.');
    expect(p({ voucherDate: '2026-12-30' })).toBe('Goods cannot be issued on a future date.');
    expect(p({ godownId: 0 })).toBe('Choose the godown the goods leave.');
    expect(p({}, [])).toBe('Add at least one item to issue.');
    expect(p({}, [l], '2026-12-31')).toContain('31-12-2026');
    expect(p({}, [fromStock(AC())])).toBe('Tick the serial numbers of Split AC that go out.');
    setQty(l, 'x');
    expect(p({})).toBe('Type the quantity of Compressor relay as a number.');
  });

  it('a return comes off its own issue line: no more than is there, not before the issue; only what is typed is sent', () => {
    const lines = OPEN().map(openLine), p = (d: Partial<ProjectMaterial> = {}) => materialProblem(doc({ kind: 2, ...d }), lines, TODAY, null, '');
    expect(new Set(lines.map(materialKey)).size).toBe(3);                          // the same item on two issues
    expect(p()).toBe('Type the quantity of what came back.');
    setQty(lines[1], '7');
    expect(p()).toBe('Compressor relay: only 6 NOS of PMI/0002 can still come back.');
    setQty(lines[1], '2'); tickSerial(lines[2], 'SN9');
    expect(p()).toBeNull();
    expect(p({ voucherDate: '2026-12-02' })).toContain('it cannot come back before that');
    expect(p({ godownId: 0 })).toBe('Choose the godown the goods go into.');
    expect(materialToSave(doc({ kind: 2, handledBy: ' Anil ' }), lines)).toEqual(expect.objectContaining({ handledBy: 'Anil', lines: [expect.objectContaining({ issueLineId: 12, qty: 2 }), expect.objectContaining({ issueLineId: 13, qty: 1, serials: ['SN9'] })] }));
    expect(mergeOpen(lines, [open(12, 'PMI/0002', 1, 'Compressor relay', 1)]).map(l => [l.fromQty, l.qty])).toEqual([[1, 2]]);
  });

  it('adds up by project; a find by project keeps its items, by item only that item', () => {
    const all = byProject(USE, '');
    expect(all.map(p => [p.name, p.items.length, p.issued, p.back, p.used])).toEqual([['ABC Hospital AMC', 2, 37911.26, 470.14, 37441.12], ['Joseph Textiles fit-out', 1, 5350, 0, 5350]]);
    expect(sumUse(all)).toEqual({ issued: 43261.26, back: 470.14, used: 42791.12 });
    expect(usedQty(USE[0])).toBe(16);
    expect(byProject(USE, 'abc')[0].items.length).toBe(2);
    expect(byProject(USE, 'relay').map(p => [p.id, p.items.length])).toEqual([[3, 1]]);
  });

  it('says what a voucher is and what changed on it; the menus and reports know the page', () => {
    expect([[1, 1, false], [1, 1, true], [1, 2, false], [3, 1, false]].map(([status, kind, partBack]) => statusText({ status, kind, partBack } as any))).toEqual(['Issued', 'Part taken back', 'Taken back', 'Cancelled']);
    const h = materialHistory([[1, 'C', { project: 'ABC', items: [{ item: 'Relay', qty: 6, unit: 'NOS' }] }], [2, 'U', { project: 'Joseph', items: [{ item: 'Relay', qty: 4, unit: 'NOS' }] }], [3, 'X', { reason: 'Wrong' }]]
      .map(([v, action, s]: any) => ({ auditId: v, version: v, action, snapshot: JSON.stringify(s), changedByName: 'Leo', changedAt: TODAY })) as any);
    expect(h.changes.get(2)).toEqual([{ field: 'Project', old: 'ABC', new: 'Joseph' }, { field: 'Relay', old: '6 NOS', new: '4 NOS' }]);
    expect(h.changes.get(3)![0].new).toBe('Wrong');
    expect([21, 22].map(t => movePage(t)?.right)).toEqual(['projectMaterial', 'projectMaterial']);
    expect(['Alt+O', 'Alt+R', 'Alt+B'].map(k => pageOwnsKey('/finance/inventory/project-material?open=new', k))).toEqual([true, true, false]);
  });
});

describe('FinanceProjectMaterialComponent', () => {
  const ok = (data: any, message = '') => of({ success: true, message, data });
  const today = ymd(new Date());
  const ALL = { view: true, create: true, edit: true, delete: true };
  const GODOWNS = [[1, 'Main godown', 1, true], [2, 'In transit', 9, false], [3, 'Back store', 2, false]].map(([godownId, name, kind, isDefault]) => ({ godownId, name, kind, isDefault, isActive: true, locationId: 1, locationName: 'Koratty' }));
  const PROJECTS = [{ finProjectId: 3, name: 'ABC Hospital AMC', costCentre: 'Service', customerName: 'Kerala Electricals Supply', isOpen: true, value: 11380.84, hasMaterial: true }, { finProjectId: 4, name: 'Joseph Textiles fit-out', costCentre: 'Service', isOpen: true, value: 0, hasMaterial: false },
    { finProjectId: 5, name: 'Old job', costCentre: 'Service', isOpen: false, value: 50, hasMaterial: true }];
  const row = (voucherId: number, x: any = {}) => ({ voucherId, kind: 1, voucherNo: 'PMI/000' + voucherId, voucherDate: today, finProjectId: 3, projectName: 'ABC Hospital AMC', godown: 'Main godown', handledBy: 'Anil Kumar', status: 1, lines: 2, items: 'Split AC, Compressor relay', qty: 7, unit: null, value: 35090.42, partBack: false, ...x });
  const info = (voucherTypeId: number) => ok({ voucherTypeId, locationId: 1, seriesId: voucherTypeId, voucherDate: today, series: [{ seriesId: voucherTypeId, name: 'Main', method: 1 }], narrations: [] });
  let api: any, params: BehaviorSubject<any>, prints: any[];
  const saved = (x: any = {}) => ({ ...doc({ voucherId: 9, voucherNo: 'PMI/0009', voucherDate: today + 'T00:00:00', version: 2, showValue: true, projectName: 'ABC Hospital AMC' }), returns: [], lines: [{ ...RELAY(), lineId: 11, qty: 6, back: 0, value: 1410.42 }], ...x });

  const settle = async (f: any) => { f.detectChanges(); await new Promise(r => setTimeout(r)); f.detectChanges(); };
  const create = async (query: any = {}, rights: any = ALL) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, projectMaterial: rights });
    params = new BehaviorSubject(convertToParamMap(query));
    prints = [];
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceProjectMaterialComponent],
      providers: [provideRouter([]), { provide: FinanceService, useValue: api }, { provide: DialogService, useValue: { confirm: async () => true } },
        { provide: FinancePrintService, useValue: { print: async (d: any) => prints.push(typeof d === 'function' ? await d() : d) } },
        { provide: ActivatedRoute, useValue: { snapshot: { data: {} }, queryParamMap: params } }],
    });
    vi.spyOn(TestBed.inject(Router), 'navigate').mockImplementation(async (_c: any, x: any) => {
      const now = params.value, q: any = Object.fromEntries(now.keys.map((k: string) => [k, now.get(k)]));
      for (const [k, v] of Object.entries(x.queryParams)) if (v === null) delete q[k]; else q[k] = String(v);
      params.next(convertToParamMap(q)); return true;
    });
    const f = TestBed.createComponent(FinanceProjectMaterialComponent);
    await settle(f);
    return f;
  };
  const text = (f: any, sel = '') => (((sel ? f.nativeElement.querySelector(sel) : f.nativeElement) as HTMLElement)?.textContent ?? '').replace(/\s+/g, ' ');
  const put = (f: any, label: string, v: string) => { const b = f.nativeElement.querySelector(`[aria-label^="${label}"]`) as HTMLInputElement; b.value = v; b.dispatchEvent(new Event('input')); f.detectChanges(); };
  const press = (f: any, key: string, x: any = {}) => { document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...x })); f.detectChanges(); };

  beforeEach(() => {
    api = {
      newProjectMaterial: vi.fn((back = false) => info(back ? 22 : 21)),
      getGodowns: () => ok({ godowns: GODOWNS }),
      projectMaterialProjects: vi.fn(() => ok(PROJECTS)),
      listProjectMaterial: vi.fn((q: any) => ok({ showValue: true, hasMore: false, vouchers: 2, value: 46471.26, rows: q.kind === 0 ? [row(2, { qty: 6, unit: 'NOS', value: 1410.42 }), row(8, { kind: 2, voucherNo: 'PMR/0001', qty: 2, unit: 'NOS', value: 470.14 })] : q.kind === 2 ? [] : [row(2), row(1, { partBack: true, value: 11380.84 })] })),
      projectMaterialStock: vi.fn(() => ok({ showValue: true, rows: [RELAY(), AC()] })),
      projectMaterialOpen: vi.fn(() => ok(OPEN())),
      projectMaterialReport: vi.fn((from: string, to: string) => ok({ from, to, showValue: true, issues: 3, returns: 1, rows: USE, updating: [] })),
      getProjectMaterial: vi.fn(() => ok(saved())),
      projectMaterialHistory: () => ok([]),
      saveProjectMaterial: vi.fn(() => ok({ voucherId: 9, voucherNo: 'PMI/0009', warnings: [] }, 'PMI/0009 saved.')),
      returnProjectMaterial: vi.fn(() => ok({ voucherId: 10, voucherNo: 'PMR/0002', warnings: [] }, 'PMR/0002 saved.')),
      cancelProjectMaterial: vi.fn(() => ok({ voucherId: 9, warnings: [] }, 'Cancelled.')),
    };
  });

  it('lists the issues with their total; one that came back in part cannot be changed; without rights no cost and no page', async () => {
    const f = await create(), c = f.componentInstance;
    expect(text(f, '.list-table')).toContain('2 issues');
    expect(text(f, '.list-table')).toContain('46,471.26');
    expect(text(f, '.list-table')).toContain('Part taken back');
    expect([c.canEdit(), c.canCancel()]).toEqual([true, true]);
    c.cursor.set(1);
    expect([c.canEdit(), c.canCancel()]).toEqual([false, false]);
    c.setTab('back'); await settle(f);
    expect(api.listProjectMaterial).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 2 }));
    api.listProjectMaterial = () => ok({ showValue: false, hasMore: false, vouchers: 1, value: null, rows: [row(2, { value: null })] });
    expect(text(await create(), '.list-table')).not.toContain('Cost');
    expect(text(await create({}, { view: false }))).toContain('You do not have View on Finance › Project Material');
  });

  it('a new issue: open projects only, the cost and the project before and after; saved as typed', async () => {
    const f = await create({ open: 'new', project: '3' }), c = f.componentInstance;
    expect(c.projectChoices().map(p => p.name)).toEqual(['ABC Hospital AMC', 'Joseph Textiles fit-out']);
    expect(c.form()!.godownId).toBe(1);
    c.onAddText('rel'); c.add(c.offered()[0]); f.detectChanges();
    put(f, 'Issue Compressor relay', '6');
    expect(text(f, '.bigv')).toBe('1,410.42');
    expect(c.projectCost()).toEqual({ before: 11380.84, now: 1410.42, after: 12791.26 });
    expect(text(f, '.side')).toContain('the stock would go out twice');
    c.scanText.set('SN2'); c.scan(new Event('x'));
    c.onSave(); await settle(f);
    expect(api.saveProjectMaterial.mock.calls[0][0]).toEqual(expect.objectContaining({ finProjectId: 3, godownId: 1, seriesId: 21, lines: [expect.objectContaining({ itemId: 1, qty: 6 }), expect.objectContaining({ itemId: 2, serials: ['SN2'] })] }));
    expect(c.mode()).toBe('view');
  });

  it('Pick from stock ticks one piece, not the whole stock', async () => {
    const f = await create({ open: 'new' }), c = f.componentInstance;
    press(f, 'o', { altKey: true });
    c.tickPick(c.picks()![0]); c.addPicked();
    expect(c.lines().map(l => [l.itemId, l.qty])).toEqual([[1, 1]]);
    c.onSave();
    expect(api.saveProjectMaterial).not.toHaveBeenCalled();                          // no project yet
  });

  it('Alt+R takes back from the project of the selected issue, also a closed one; typed lines go to the return', async () => {
    const f = await create(), c = f.componentInstance;
    press(f, 'r', { altKey: true }); await settle(f);
    expect(params.value.get('project')).toBe('3');
    expect(api.projectMaterialOpen).toHaveBeenCalledWith(3);
    expect(c.projectChoices().map(p => p.name)).toEqual(['ABC Hospital AMC', 'Old job']);
    expect(text(f, '.pb')).toContain('PMI/0001');
    put(f, 'Comes back Compressor relay of PMI/0002', '2');
    expect(c.projectCost()!.after).toBe(10910.7);
    c.scanText.set('sn9'); c.scan(new Event('x'));
    c.onSave(); await settle(f);
    expect(api.returnProjectMaterial.mock.calls[0][0].lines).toEqual([expect.objectContaining({ issueLineId: 12, qty: 2 }), expect.objectContaining({ issueLineId: 13, serials: ['SN9'] })]);
    expect(api.saveProjectMaterial).not.toHaveBeenCalled();
  });

  it('a saved issue: Edit does not count its own cost twice; with a return it is fixed and names it; Cancel needs a reason', async () => {
    let f = await create({ open: '9' }), c = f.componentInstance;
    c.onEdit(); f.detectChanges();
    expect(api.projectMaterialStock).toHaveBeenLastCalledWith(expect.objectContaining({ voucherId: 9 }));
    expect(c.projectCost()).toEqual({ before: 9970.42, now: 1410.42, after: 11380.84 });
    expect(c.dirty()).toBe(false);
    c.mode.set('view');
    c.onCancelDoc(); c.confirmCancel();
    expect(api.cancelProjectMaterial).not.toHaveBeenCalled();
    c.reason.set('Wrong project'); c.confirmCancel();
    expect(api.cancelProjectMaterial).toHaveBeenCalledWith(9, { version: 2, reason: 'Wrong project' });
    api.getProjectMaterial = () => ok(saved({ returns: [{ voucherId: 10, voucherNo: 'PMR/0002', voucherDate: today }] }));
    f = await create({ open: '9' }); c = f.componentInstance;
    expect([c.canEdit(), c.canCancel(), c.canTakeBack()]).toEqual([false, false, true]);
    expect(text(f, '.side')).toContain('PMR/0002');
    c.onPrint();
    expect(JSON.stringify(prints[0])).not.toMatch(/1,410|cost/i);                    // the slip goes with the goods
    expect(prints[0].title).toBe('Project Material Issue · PMI/0009');
  });

  it('By project: cards, items with Space, the issues and returns of an item with Enter; a voucher and Back keep what was open', async () => {
    const f = await create({ tab: 'project' }), c = f.componentInstance;
    await settle(f);
    expect(text(f, '.pmk')).toContain('42,791.12');
    expect(text(f, '.use-t')).not.toContain('Split AC');
    press(f, ' ');
    expect(text(f, '.use-t')).toContain('Split AC');
    press(f, 'ArrowDown'); press(f, 'Enter'); await settle(f);
    expect(api.listProjectMaterial).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 0, projectId: 3, itemId: 1 }));
    expect(text(f, '.mv')).toContain('−2 NOS');
    (f.nativeElement.querySelector('.mv button') as HTMLElement).click(); await settle(f);
    expect(c.view()).toBe('form');
    c.goBack(); await settle(f); await settle(f);
    expect([text(f, '.use-t').includes('Split AC'), !!f.nativeElement.querySelector('.mv')]).toEqual([true, true]);
    press(f, 'Escape');
    const excel = vi.spyOn(c.report()!, 'onExcel').mockResolvedValue(undefined);
    press(f, 'e', { altKey: true });
    expect(excel).toHaveBeenCalledTimes(1);                                          // the toolbar's Edit is off here and must not swallow the key
    c.onPrint(); await settle(f);
    expect(prints[0].blocks[0].rows.at(-1).cells.at(-1)).toBe('42,791.12');
  });
});
