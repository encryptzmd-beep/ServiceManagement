import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { Bom } from '../../Models/BomModels';
import { GodownDto } from '../../Models/FinanceModels';
import { GodownStockRow } from '../../Models/GodownTransferModels';
import { JobWork, JobWorkLine, JobWorkPendingRow, JobWorkReceipt } from '../../Models/JobWorkModels';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { fromStock, godownOffered, setQty, tickSerial } from '../finance-godown-transfer-component/godown-transfer-rules';
import { FinancePrintService } from '../finance-shell-component/finance-print';
import { newMade, setMadeQty, setRate } from '../finance-stock-journal-component/stock-journal-rules';
import { ymd } from '../finance-vouchers-component/voucher-rules';
import { FinanceJobWorkComponent } from './finance-job-work-component';
import { BACK, LOST, USED, bomNeeds, bomTold, docState, dueOf, dueText, jobHistory, newCost, pendingCards, pendingGroups, pendingRows, receiptText, receiveCosts, receiveMaterial, receiveProblem, receiveSum, returnByOf, rowThere, sendProblem, setPart, setSide, still, toReceive, toSave, workCost } from './job-work-rules';

const TODAY = '2026-12-29';
(globalThis as any).CSS ??= { escape: (t: string) => t.replace(/[^\w-]/g, c => '\\' + c) };   // jsdom has none

const raw = (itemId: number, itemName: string, fromQty: number, unitCost: number, extra: Partial<GodownStockRow> = {}): GodownStockRow =>
  ({ itemId, itemName, itemCode: 'C' + itemId, unitSymbol: 'NOS', decimals: 0, fromQty, toQty: 0, unitCost, serials: [], ...extra });
const ANGLE = () => raw(1, 'Mild steel angle 25 mm', 180, 96, { unitSymbol: 'MTR', decimals: 2 });
const BOLT = () => raw(2, 'Fixing bolt set', 150, 18);
const line = (lineNum: number, r: GodownStockRow, qty: number, extra: Partial<JobWorkLine> = {}): JobWorkLine =>
  ({ ...r, lineNum, qty, rate: r.unitCost, value: qty * r.unitCost!, used: 0, back: 0, lost: 0, pending: qty, serials: [], openSerials: [], ...extra });
const doc = (extra: Partial<JobWork> = {}): JobWork => ({ voucherId: 7, voucherNo: 'JWO/0001', voucherDate: TODAY, workerLedgerId: 24, worker: 'Joseph Coatings', workerGodownId: 4, godownId: 3, godown: 'Back store', makeItemId: 9, makeItem: 'Outdoor unit stand',
  makeQty: 20, makeUnit: 'NOS', madeQty: 0, returnKind: 1, returnBy: '2027-12-29', status: 1, version: 1, showValue: true, lines: [line(1, ANGLE(), 60), line(2, BOLT(), 40)], receipts: [], ...extra });
const STAND = { itemId: 9, itemName: 'Outdoor unit stand', itemCode: 'ODS-1', unitSymbol: 'NOS', decimals: 0 };
const SCRAP = { itemId: 8, itemName: 'Steel scrap', itemCode: 'SCR', unitSymbol: 'KG', decimals: 2 };
const BOM: Bom = { bomId: 1, itemId: 9, itemName: 'Outdoor unit stand', qty: 1, decimals: 0, isActive: true, byProducts: [{ ...SCRAP, qty: 0.1, unitCost: 30 }], extras: [{ name: 'Freight', amount: 12.5 }],
  components: [{ itemId: 1, itemName: 'Mild steel angle 25 mm', unitSymbol: 'MTR', decimals: 2, qty: 2.5 }, { itemId: 2, itemName: 'Fixing bolt set', unitSymbol: 'NOS', decimals: 0, qty: 2 }] };
const recv = (extra = {}) => ({ voucherDate: TODAY, godownId: 1, workerDocNo: '', handledBy: '', note: '', seriesId: 1, manualNo: '', ...extra });

describe('Job Work rules', () => {
  it('the return date, and when it is told', () => {
    expect([returnByOf(TODAY, 1), returnByOf(TODAY, 2), returnByOf(TODAY, 3), returnByOf('2028-02-29', 1), returnByOf('', 1)]).toEqual(['2027-12-29', '2029-12-29', null, '2029-02-28', null]);
    expect([dueText('2027-02-05', TODAY), dueText('2026-12-30', TODAY), dueText(TODAY, TODAY), dueText('2026-12-27T00:00:00', TODAY), dueText('2027-12-29', TODAY), dueText(null, TODAY)])
      .toEqual(['38 days left', '1 day left', 'today is the last day', '2 days over the time', '', '']);
    expect([dueOf('2027-02-27', TODAY), dueOf('2027-02-28', TODAY), dueOf('2026-12-28', TODAY), dueOf(null, TODAY)]).toEqual(['soon', 'ok', 'over', 'ok']);
  });

  it('the state of a challan', () => {
    const rc = { status: 1 } as JobWorkReceipt;
    expect([docState(doc()), docState(doc({ receipts: [rc] })), docState(doc({ lines: [line(1, ANGLE(), 60, { pending: 0 })], receipts: [rc] })), docState(doc({ status: 3 })), docState(doc({ receipts: [{ ...rc, status: 3 }] }))]).toEqual(['with', 'part', 'done', 'can', 'with']);
    const r = { voucherId: 1, voucherDate: TODAY, workerLedgerId: 1, lines: 2, status: 1, state: 2, openLines: 1, openQty: 6, openUnit: 'NOS' };
    expect([rowThere(r), rowThere({ ...r, openLines: 2 }), rowThere({ ...r, state: 1 })]).toEqual(['6 NOS there', '2 items there', '']);
  });

  it('sending: refuses before the API', () => {
    const l = fromStock(ANGLE()), p = (d: Partial<JobWork>, lines = [l], lock: string | null = null) => sendProblem(doc({ voucherId: 0, ...d }), lines, TODAY, lock, 'Back store');
    expect(p({})).toBe('Type the quantity of Mild steel angle 25 mm.');
    setQty(l, '60.123');
    expect(p({})).toBe('Type the quantity of Mild steel angle 25 mm as a number with at most 2 decimals.');
    setQty(l, '=');
    expect([l.qty, p({})]).toEqual([180, null]);
    expect(p({ workerLedgerId: 0 })).toBe('Choose the job worker.');
    expect(p({ makeQty: null })).toBe('Type the quantity to be made of Outdoor unit stand.');
    expect(p({ makeItemId: 1, makeItem: 'x' })).toContain('is sent itself');
    expect(p({ voucherDate: '2026-12-30' })).toBe('Material cannot be sent on a future date.');
    expect(p({}, [])).toBe('Add at least one item to send.');
    expect(p({}, [l], '2026-12-31')).toContain('31-12-2026');
    expect(toSave(doc({ voucherId: 0, makeItemId: null, workText: ' Weld ' }), [l])).toEqual(expect.objectContaining({ makeItemId: null, makeQty: null, workText: 'Weld', lines: [expect.objectContaining({ itemId: 1, qty: 180 })] }));
  });

  it('receiving: used, back, lost or still there; the cost of the made goods as in the mock', () => {
    const [a, b] = toReceive(doc().lines), stand = newMade(STAND);
    setMadeQty(stand, '12');
    setPart(a, 'used', '31'); setPart(a, 'back', '4'); setPart(b, 'used', '24'); setPart(b, 'lost', '2');
    expect([still(a), still(b)]).toEqual([25, 14]);
    const charge = newCost(1, 'Job work charge'), freight = newCost(2, 'Freight', 150);
    charge.by = 'each'; charge.eachText = '85'; workCost(charge, 12);
    const s = receiveSum([a, b], [stand], [charge, freight]);
    expect([s.used, charge.amount, s.whole, s.values.get(stand), s.back, s.lost, s.there]).toEqual([3408, 1020, 4578, 4578, 384, 36, 2652]);
    expect(receiveProblem(recv(), doc(), [a, b], [stand], [charge, freight], TODAY, null)).toBeNull();
    expect(receiveMaterial([a, b])).toEqual([{ lineNum: 1, used: 31, back: 4, lost: 0, usedSerials: [], backSerials: [], lostSerials: [] }, { lineNum: 2, used: 24, back: 0, lost: 2, usedSerials: [], backSerials: [], lostSerials: [] }]);
    expect(receiveCosts([charge, freight, newCost(2)])).toEqual([{ kind: 1, name: 'Job work charge', amount: 1020 }, { kind: 2, name: 'Freight', amount: 150 }]);
    const needs = bomNeeds(BOM, 12, [a, b]);
    expect([...needs]).toEqual([[1, 30], [2, 24]]);
    expect(bomTold(needs, [a, b])).toBe('Mild steel angle 25 mm: 31 used where the BOM says 30: 1 MTR more');
    setPart(a, 'lost', '=');
    expect([a.lost, a.lostText, still(a)]).toEqual([25, '25', 0]);
  });

  it('receiving: the refusals of the mock', () => {
    const lines = () => toReceive(doc().lines), stand = newMade(STAND), p = (m = lines(), made = [stand], costs = [newCost(1, 'Job work charge')], r = {}) => receiveProblem(recv(r), doc(), m, made, costs, TODAY, null);
    setMadeQty(stand, '12');
    expect(p()).toBe('Outdoor unit stand is received but no material is used. Enter the used material.');
    const over = lines(); setPart(over[0], 'used', '65');
    expect(p(over)).toBe('Mild steel angle 25 mm: 65 MTR entered, only 60 MTR is with Joseph Coatings on JWO/0001.');
    expect(p(lines(), [stand], undefined, { voucherDate: '2026-12-28' })).toBe('The date is before the challan date 29-12-2026.');
    const used = lines(); setPart(used[0], 'used', '1');
    expect(p(used, [])).toBe('Material is used but nothing is received. Enter the finished goods.');
    expect(p(lines(), [])).toBe('Type what was received, used, came back or was lost.');
    const back = lines(); setPart(back[0], 'back', '1');
    expect(p(back, [])).toBeNull();
    expect(p(back, [], [newCost(1, 'Job work charge', 50)])).toContain('go into the finished goods');
    const angle = newMade({ itemId: 1, itemName: 'Mild steel angle 25 mm' }); setMadeQty(angle, '1');
    expect(p(used, [angle])).toContain('goes under Back unused');
    const scrap = newMade(SCRAP); setMadeQty(scrap, '1'); setRate(scrap, '500');
    expect(p(used, [stand, scrap])).toContain('more than the used material');
  });

  it('serial numbers: each on one side', () => {
    const [l] = toReceive([line(1, raw(5, 'Compressor', 3, 900, { trackSerial: true }), 3, { openSerials: ['A', 'B', 'C'] })]);
    setSide(l, 'A', USED); setSide(l, 'B', BACK); setSide(l, 'C', LOST); setSide(l, 'A', LOST);
    expect([l.used, l.back, l.lost, still(l)]).toEqual([0, 1, 2, 0]);
    expect(receiveMaterial([l])[0]).toEqual({ lineNum: 1, used: 0, back: 1, lost: 2, usedSerials: [], backSerials: ['B'], lostSerials: ['A', 'C'] });
  });

  it('the pending report: by job worker and by item, due soon and over the time', () => {
    const row = (voucherId: number, workerLedgerId: number, worker: string, itemId: number, pending: number, value: number, returnBy: string | null): JobWorkPendingRow =>
      ({ voucherId, voucherNo: 'JWO/' + voucherId, voucherDate: TODAY, workerLedgerId, worker, lineNum: itemId, itemId, itemName: 'Item ' + itemId, unitSymbol: 'NOS', sent: pending, used: 0, back: 0, lost: 0, pending, value, days: 0, returnBy, returnKind: 1 });
    const rows = [row(1, 24, 'Joseph', 1, 25, 2400, '2027-12-29'), row(1, 24, 'Joseph', 2, 14, 252, '2027-12-29'), row(2, 30, 'Anand', 1, 6, 7500, '2027-02-05'), row(3, 30, 'Anand', 3, 1, 5, '2026-12-01')];
    expect(pendingGroups(rows, 'challan').map(g => [g.name, g.rows.length, g.value])).toEqual([['Anand', 2, 7505], ['Joseph', 2, 2652]]);
    expect(pendingGroups(rows, 'item')[0]).toEqual(expect.objectContaining({ name: 'Item 1', pending: 31, value: 9900 }));
    expect([pendingRows(rows, '', 'soon', TODAY).length, pendingRows(rows, '', 'over', TODAY)[0].voucherId, pendingRows(rows, 'joseph 2', 'all', TODAY).length]).toEqual([1, 3, 1]);
    expect(pendingCards(rows).map(c => [c.text, c.value])).toEqual([['2 items', 2652], ['Item 1 · 6 NOS', 7500], ['Item 3 · 1 NOS', 5]]);
  });

  it('history of the challan and its receipts together, newest first', () => {
    const h = jobHistory([{ no: 'JWO/0001', receipt: false, rows: [{ auditId: 1, version: 1, action: 'C', changedAt: '2026-12-29T10:05:00', snapshot: JSON.stringify({ voucherDate: '2026-12-29', worker: 'Joseph', items: [{ item: 'Angle', qty: 60, unit: 'MTR' }] }) } as any] },
      { no: 'JWI/0001', receipt: true, rows: [{ auditId: 2, version: 1, action: 'C', changedAt: '2026-12-29T16:20:00', snapshot: JSON.stringify({ items: [{ side: 3, item: 'Angle', qty: 31, unit: 'MTR' }], extras: [{ name: 'Freight', amount: 150 }] }) } as any, { auditId: 3, version: 2, action: 'X', changedAt: '2026-12-29T17:00:00', snapshot: '{"reason":"wrong"}' } as any] }]);
    expect(h.items.map(i => i.auditId)).toEqual([3, 2, 1]);
    expect(h.changes.get(1)).toEqual([{ field: 'Date', old: '—', new: '29-12-2026' }, { field: 'Job worker', old: '—', new: 'Joseph' }, { field: 'Angle', old: '—', new: '60 MTR' }]);
    expect(h.changes.get(2)).toEqual([{ field: 'Used: Angle', old: '—', new: '31 MTR' }, { field: 'Costs', old: '—', new: 'Freight 150.00' }]);
    expect(h.changes.get(3)).toEqual([{ field: 'JWI/0001 cancelled', old: '—', new: 'wrong' }].map(x => ({ ...x, old: '' })));
  });

  it('a job worker godown is not offered on other vouchers, unless it is already on one', () => {
    const g = { godownId: 4, kind: 5, isActive: true } as GodownDto;
    expect([godownOffered(g), godownOffered({ ...g, kind: 1 }), godownOffered(g, { godownId: 4 }), godownOffered(g, { godownId: 1, items: [{ godownId: 4 }] }), godownOffered({ ...g, isActive: false }, { godownId: 4 })]).toEqual([false, true, true, true, false]);
  });
});

describe('Job Work page', () => {
  const now = ymd(new Date()), ok = (data: unknown, message = '') => of({ success: true, message, data });
  const params = new BehaviorSubject(convertToParamMap({}));
  let api: Record<string, ReturnType<typeof vi.fn>>, saved: JobWork;
  const printer = { print: vi.fn() };
  const row = { voucherId: 7, voucherNo: 'JWO/0001', voucherDate: TODAY, workerLedgerId: 24, worker: 'Joseph Coatings', lines: 2, firstItem: 'Mild steel angle 25 mm', makeItem: 'Outdoor unit stand', makeQty: 20, makeUnit: 'NOS', value: 6480, returnBy: '2099-01-01', status: 1, state: 1, openLines: 2, openQty: 100 };

  function setup(open: string | null = null, rights = { view: true, create: true, edit: true, delete: true }, showValue = true) {
    params.next(convertToParamMap(open ? { open } : {}));
    saved = doc({ voucherDate: now, showValue });
    if (!showValue) saved.lines.forEach(l => { l.rate = l.value = null; });
    const g = (godownId: number, name: string, kind: number, extra = {}) => ({ godownId, name, kind, locationId: 1, locationName: 'Koratty', isActive: true, isDefault: godownId === 1, ...extra });
    const cost = (r: GodownStockRow) => showValue ? r : { ...r, unitCost: null };
    api = {
      me: vi.fn(() => ok({ jobWork: rights, ledgers: { create: true }, lockedUpTo: null })), newJobWork: vi.fn(() => ok({ locationId: 1, seriesId: 1, series: [{ seriesId: 1, name: 'Main', method: 1 }] })),
      getGodowns: vi.fn(() => ok({ godowns: [g(1, 'Main godown', 1), g(3, 'Back store', 2), g(4, 'Joseph Coatings', 5, { ledgerId: 24, ledgerName: 'Joseph Coatings' })] })),
      listJobWork: vi.fn(() => ok({ showValue, hasMore: false, openChallans: 1, rows: [row] })), jobWorkPending: vi.fn(() => ok({ showValue, asOn: now, rows: [{ ...row, lineNum: 1, itemId: 1, itemName: 'Mild steel angle 25 mm', unitSymbol: 'MTR', sent: 60, used: 0, back: 0, lost: 0, pending: 60, value: 5760, days: 0, returnKind: 1 }] })),
      jobWorkStock: vi.fn(() => ok({ showValue, rows: [cost(ANGLE()), cost(BOLT())] })), jobWorkItems: vi.fn(() => ok([STAND, SCRAP])), jobWorkBoms: vi.fn(() => ok([{ ...BOM, components: 2 }])), jobWorkBom: vi.fn(() => ok(BOM)),
      getJobWork: vi.fn(() => ok(saved)), printJobWork: vi.fn(() => ok(saved)), jobWorkHistory: vi.fn(() => ok([])), listLedgers: vi.fn(() => ok({ rows: [{ ledgerId: 24, name: 'Joseph Coatings', groupName: 'Sundry Creditors', gstin: '32AAJFJ4821K1Z6' }] })),
      sendJobWork: vi.fn(() => ok({ voucherId: 7, voucherNo: 'JWO/0001', warnings: ['No e-way bill number typed.'] })), receiveJobWork: vi.fn(() => ok({ voucherId: 8, warnings: [] })), cancelJobWork: vi.fn(() => ok({ voucherId: 7, warnings: [] })),
    };
    TestBed.configureTestingModule({ imports: [FinanceJobWorkComponent], providers: [provideRouter([]), { provide: FinanceService, useValue: api }, { provide: FinancePrintService, useValue: printer },
      { provide: DialogService, useValue: { confirm: vi.fn(async () => true) } }, { provide: ActivatedRoute, useValue: { queryParamMap: params } }] });
    vi.spyOn(TestBed.inject(Router), 'navigate').mockImplementation(async (_: unknown, x: any) => { if (x?.queryParams && 'open' in x.queryParams) params.next(convertToParamMap(x.queryParams.open ? { open: String(x.queryParams.open) } : {})); return true; });
    const f = TestBed.createComponent(FinanceJobWorkComponent);
    f.detectChanges();
    return { f, c: f.componentInstance, el: f.nativeElement as HTMLElement };
  }
  const key = (k: string, o = {}) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...o }));
  beforeEach(() => vi.clearAllMocks());

  it('lists the open challans of all years; the pending report has its total', () => {
    const { f, c, el } = setup();
    expect(api['listJobWork']).toHaveBeenLastCalledWith(expect.objectContaining({ side: 1, state: 1, from: null, to: null }));
    expect(el.textContent).toContain('Outdoor unit stand · 20 NOS');
    expect(el.querySelector('.tcn')?.textContent).toBe('1');
    c.setState(2);
    expect(api['listJobWork'].mock.lastCall![0].from).toBeTruthy();
    c.setTab('pending');
    f.detectChanges();
    expect(el.textContent).toContain('Total with job workers');
    expect(el.textContent).toContain('5,760.00');
    f.destroy();
  });

  it('sends: job worker, Fill from BOM, save; the warnings stay on the opened challan', async () => {
    const { f, c, el } = setup('new');
    c.workerBox.type('jos'); c.workerBox.pick(c.parties()[0]);
    expect(api['jobWorkStock']).toHaveBeenLastCalledWith(expect.objectContaining({ fromGodownId: 1, toGodownId: 4 }));
    key('b', { altKey: true });
    c.chooseBom(c.boms()![0]); c.typeFill('20');
    await c.fillNow();
    f.detectChanges();
    expect(c.lines().map(l => l.qty)).toEqual([50, 40]);
    expect(el.textContent).toContain('GSTIN 32AAJFJ4821K1Z6');
    c.onSave();
    f.detectChanges();
    expect(api['sendJobWork']).toHaveBeenCalledWith(expect.objectContaining({ workerLedgerId: 24, makeItemId: 9, makeQty: 20, returnKind: 1, lines: [expect.objectContaining({ itemId: 1, qty: 50 }), expect.objectContaining({ itemId: 2, qty: 40 })] }));
    expect(el.textContent).toContain('No e-way bill number typed.');
    f.destroy();
  });

  it('receives: Alt+R, Alt+B fills the used material, a cost for each follows the quantity, the body', () => {
    const { f, c, el } = setup('7');
    key('r', { altKey: true });
    expect(c.receiving()).toBe(true);
    f.detectChanges();
    c.typeMade(c.made()[0], '10');
    f.detectChanges();
    expect(el.textContent).toContain('10 of 20 NOS');   // read before it was typed: the quantity must not stay the old one
    c.typeCost(c.costs()[0], { each: '85' });
    c.typeMade(c.made()[0], '12');
    expect(c.costs()[0].amount).toBe(1020);
    key('b', { altKey: true });
    f.detectChanges();
    expect(c.mats().map(l => l.used)).toEqual([30, 24]);
    expect(c.made().map(l => [l.itemName, l.qty, l.typedRate])).toEqual([['Outdoor unit stand', 12, null], ['Steel scrap', 1.2, 30]]);
    expect(el.textContent).toContain('8 NOS of JWO/0001 still to be made');
    c.onSave();
    expect(api['receiveJobWork']).toHaveBeenCalledWith(7, expect.objectContaining({ version: 1, godownId: 1, bomItemId: 9, costs: [{ kind: 1, name: 'Job work charge', amount: 1020 }, { kind: 2, name: 'Freight', amount: 150 }],
      material: [expect.objectContaining({ lineNum: 1, used: 30 }), expect.objectContaining({ lineNum: 2, used: 24 })] }));
    f.destroy();
  });

  it('only material back: the empty line of the finished item is left out', () => {
    const { f, c } = setup('7');
    c.startReceive();
    c.typePart(c.mats()[0], 'back', '5', document.createElement('input'));
    c.onSave();
    expect(api['receiveJobWork']).toHaveBeenCalledWith(7, expect.objectContaining({ made: [], costs: [], bomItemId: null }));
    f.destroy();
  });

  it('no Edit or Cancel after a receipt; the last receipt is cancelled first', () => {
    const { f, c } = setup();
    const rc = (voucherId: number): JobWorkReceipt => ({ voucherId, voucherNo: 'JWI/' + voucherId, voucherDate: now, godownId: 1, status: 1, version: 1, costs: [], lines: [{ lineNum: 1, side: 2, itemId: 9, itemName: 'Outdoor unit stand', qty: 5, unitSymbol: 'NOS' }] });
    saved.receipts = [rc(8), rc(9)];
    c.open(7);
    expect([c.canEdit(), c.canCancel(), c.canCancelReceipt(c.receipts()[0]), c.canCancelReceipt(c.receipts()[1])]).toEqual([false, false, false, true]);
    expect(receiptText(c.receipts()[0])).toBe('Outdoor unit stand · 5 NOS');
    c.askCancelReceipt(c.receipts()[1]); c.reason.set('Wrong'); c.confirmCancel();
    expect(api['cancelJobWork']).toHaveBeenCalledWith(9, { version: 1, reason: 'Wrong' });
    f.destroy();
  });

  it('View only: nothing to press; without the cost right no money is shown', () => {
    const { f, c, el } = setup('7', { view: true, create: false, edit: false, delete: false }, false);
    expect([c.canAdd(), c.canReceive(), c.canEdit(), c.canCancel()]).toEqual([false, false, false, false]);
    expect(el.textContent).not.toContain('Value sent');
    key('r', { altKey: true });
    expect(c.receiving()).toBe(false);
    f.destroy();
  });

  it('serial numbers sent are ticked in the godown', () => {
    const l = fromStock(raw(5, 'Compressor', 2, 900, { trackSerial: true, serials: ['A', 'B'] }));
    expect(sendProblem(doc(), [l], TODAY, null, 'Back store')).toBe('Tick the serial numbers of Compressor that go.');
    tickSerial(l, 'A');
    expect(sendProblem(doc(), [l], TODAY, null, 'Back store')).toBeNull();
  });
});
