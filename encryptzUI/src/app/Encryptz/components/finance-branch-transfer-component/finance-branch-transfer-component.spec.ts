import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { BranchChoice, BranchTransfer, BranchTransferLine } from '../../Models/BranchTransferModels';
import { GodownStockRow } from '../../Models/GodownTransferModels';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { setQty, tickSerial } from '../finance-godown-transfer-component/godown-transfer-rules';
import { FinancePrintService } from '../finance-shell-component/finance-print';
import { ymd } from '../finance-vouchers-component/voucher-rules';
import { FinanceBranchTransferComponent } from './finance-branch-transfer-component';
import {
  LOST, NOT_SENT, RECEIVED, applyPreview, branchHint, checkScan, documentName, fromSaved, fromStock, mergeSend, notSentText, receiveAll, receiveLines, receiveProblem, sendProblem, setOutcome, setRate, setReceived, setShort,
  short, stateNote, stateOf, stillWay, sumReceive, sumSend, sumState, toReceive, toSave, transferHistory,
} from './branch-transfer-rules';

const TODAY = '2026-12-27';
const raw = (itemId: number, itemName: string, fromQty: number, extra: Partial<GodownStockRow> = {}): GodownStockRow =>
  ({ itemId, itemName, itemCode: 'C' + itemId, unitSymbol: 'NOS', decimals: 0, fromQty, toQty: 0, unitCost: 100, serials: [], ...extra });
const RELAY = () => raw(1, 'Compressor relay', 141, { unitCost: 235.0651, barcode: '890100' });
const AC = () => raw(2, 'Split AC', 3, { trackSerial: true, unitCost: 33679.96, serials: ['LG1', 'LG2', 'LG3'] });
const ALUVA: BranchChoice = { locationId: 2, name: 'Aluva', gstin: '32AABCZ1234F1ZT', stateCode: '32', document: 1 };
const KOVAI: BranchChoice = { locationId: 3, name: 'Coimbatore', gstin: '33AABCZ1234F1ZR', stateCode: '33', document: 2 };
const NOGST: BranchChoice = { locationId: 4, name: 'Mysuru', document: 0, problem: 'Mysuru has no GSTIN.' };
const doc = (extra: Partial<BranchTransfer> = {}): BranchTransfer => ({ voucherId: 0, voucherDate: TODAY, fromGodownId: 3, toLocationId: 2, status: 1, lines: [], ...extra });
const sent = (lineNum: number, r: GodownStockRow, qty: number, extra: Partial<BranchTransferLine> = {}): BranchTransferLine =>
  ({ ...r, lineNum, qty, rate: r.unitCost, value: Math.round(qty * r.unitCost! * 100) / 100, received: 0, notSent: 0, lost: 0, takenBack: 0, onTheWay: qty, serials: [], openSerials: [], ...extra });

(globalThis as any).CSS ??= { escape: (t: string) => t.replace(/[^\w-]/g, c => '\\' + c) };   // jsdom has none

describe('Branch Transfer rules', () => {
  it('the status: what was not sent waits at the sender only', () => {
    const t = (onTheWay: number, toTakeBack: number, status = 1) => ({ status, onTheWay, toTakeBack });
    expect([stateOf(t(5, 0), true), stateOf(t(5, 1), true), stateOf(t(5, 1), false), stateOf(t(0, 1), false), stateOf(t(0, 0), true), stateOf(t(5, 0, 3), true)]).toEqual(['way', 'back', 'way', 'done', 'done', 'can']);
    const row = (voucherDate: string, onTheWay = 5, toTakeBack = 0) => ({ voucherId: 1, voucherDate, document: 1, status: 1, lines: 1, qty: 5, onTheWay, toTakeBack });
    expect([stateNote(row(TODAY), true, TODAY), stateNote(row('2026-12-26T00:00:00'), true, TODAY), stateNote(row('2026-12-20', 2), true, TODAY), stateNote(row(TODAY, 0, 1), true, TODAY), stateNote(row(TODAY, 0), true, TODAY)])
      .toEqual(['since today', 'since yesterday', '2 of 5, 7 days', '1 not sent', '']);
    expect([documentName({ document: 1 }), documentName({ document: 2, gstDocKind: 1 }), documentName({ document: 2, gstDocKind: 2 })]).toEqual(['Delivery challan', 'Tax invoice', 'Bill of supply']);
    expect([branchHint(ALUVA), branchHint(KOVAI), branchHint(NOGST)]).toEqual(['Same GSTIN: delivery challan, no GST', 'Tamil Nadu · 33AABCZ1234F1ZR', 'Mysuru has no GSTIN.']);
  });

  it('a line goes at cost until a value is typed; an empty box is the cost again; the stock read again keeps it', () => {
    const l = fromStock(RELAY());
    setQty(l, '20');
    expect(sumSend([l], false)).toEqual({ lines: 1, qty: '20 NOS', value: 4701.3, tax: 0 });
    setRate(l, '1,250.50');
    expect(sumSend([l], false).value).toBe(25010);
    const [m] = mergeSend([l], [{ ...RELAY(), fromQty: 10 }]);
    expect([m.fromQty, m.qty, m.rate, m.rateText]).toEqual([10, 20, 1250.5, '1,250.50']);
    setRate(l, 'x');
    expect(sendProblem(doc(), [l], ALUVA, TODAY, null, 'Back store')).toBe('Type the value of Compressor relay as a number.');
    setRate(l, '');
    expect([l.rate, l.rateBad]).toEqual([null, false]);
    expect(toSave(doc({ vehicleNo: ' KL-64 ' }), [l])).toEqual(expect.objectContaining({ vehicleNo: 'KL-64', toLocationId: 2, lines: [expect.objectContaining({ itemId: 1, qty: 20, rate: null })] }));
    expect(fromSaved(sent(1, RELAY(), 2, { igst: 84.62, gstRate: 18 }))).toEqual(expect.objectContaining({ rate: 235.0651, tax: 84.62, gstRate: 18 }));
  });

  it('refuses before the API', () => {
    const l = fromStock(AC());
    const p = (d: Partial<BranchTransfer>, to: BranchChoice | undefined = ALUVA, lines = [l], lock: string | null = null) => sendProblem(doc(d), lines, to, TODAY, lock, 'Back store');
    expect(p({})).toBe('Tick the serial numbers of Split AC that go.');
    tickSerial(l, 'LG1');
    expect(p({})).toBeNull();
    expect(p({ toLocationId: 0 }, undefined)).toBe('Choose the branch the goods go to.');
    expect(p({ toLocationId: 4 }, NOGST)).toBe('Mysuru has no GSTIN.');
    expect(p({ voucherDate: '2026-12-28' })).toBe('Goods cannot be sent on a future date.');
    expect(p({}, ALUVA, [l], '2026-12-31')).toContain('31-12-2026');
    expect(p({}, ALUVA, [])).toBe('Add at least one item to send.');
  });

  it('puts the GST of the server on its lines; a rate that is no longer offered is dropped', () => {
    const a = fromStock(RELAY()), b = fromStock(AC());
    a.gstRateChoice = 28;
    applyPreview([a, b], { document: 2, taxMode: 'IGST', gstDocKind: 1, lines: [{ itemId: 1, hsnCode: '8536', rates: [18, 5], gstRate: 18, tax: 846.23 }, { itemId: 2, hsnCode: '8415', rates: [], gstRate: 18, tax: 100 }], problems: [], warnings: [], showValue: true });
    expect([a.hsnCode, a.rates, a.gstRateChoice, a.tax, b.gstRate]).toEqual(['8536', [18, 5], null, 846.23, 18]);
    applyPreview([a], null);
    expect([a.hsnCode, a.tax, a.gstRate]).toEqual([null, 0, null]);
  });

  it('receiving: all is filled as received; the short ones are not sent, lost, or stay on the way', () => {
    const [l] = toReceive([sent(1, RELAY(), 20), sent(2, AC(), 1, { onTheWay: 0 })]);
    expect([l.qty, l.text, short(l)]).toEqual([20, '20', 0]);
    setReceived(l, '17');
    setShort(l, 'notSent', '1'); setShort(l, 'lost', '1');
    expect([short(l), stillWay(l)]).toEqual([3, 1]);
    expect(sumReceive([l])).toEqual({ received: '17 NOS', notSent: '1 NOS', lost: '1 NOS', way: '1 NOS', value: 3996.11 });
    const p = (d = TODAY) => receiveProblem({ voucherDate: d, godownId: 5 }, TODAY, [l], '2026-12-28', null);
    expect(p()).toBeNull();
    expect(p('2026-12-26')).toBe('The goods were sent on 27-12-2026. They cannot be received before that.');
    setShort(l, 'lost', '4');
    expect(p()).toContain('more than was sent');
    setReceived(l, '21');
    expect(p()).toContain('More of Compressor relay than was sent');
    receiveAll(l);
    expect([l.qty, l.notSent, l.lost, l.notSentText]).toEqual([20, 0, 0, '']);
    setReceived(l, '0');
    expect(p()).toBe('Type what was received.');
  });

  it('receiving serial numbers: each unticked one says what became of it; a scan finds it', () => {
    const lines = toReceive([sent(1, RELAY(), 5), sent(2, AC(), 3, { openSerials: ['LG1', 'LG2', 'LG3'] })]), ac = lines[1];
    setOutcome(ac, 'LG1', NOT_SENT); setOutcome(ac, 'LG2', LOST);
    expect(receiveLines(lines)[1]).toEqual({ lineNum: 2, received: 1, notSent: 1, lost: 1, receivedSerials: ['LG3'], notSentSerials: ['LG1'], lostSerials: ['LG2'] });
    setOutcome(ac, 'LG2', 0);
    expect(stillWay(ac)).toBe(1);
    expect(checkScan(lines, 'lg3')!.serial!.outcome).toBe(RECEIVED);
    expect(checkScan(lines, '890100')!.line).toBe(lines[0]);
    expect(checkScan(lines, 'LG9')).toBeNull();
  });

  it('what became of a transfer, in words', () => {
    const lines = [fromSaved(sent(1, RELAY(), 20, { received: 18, notSent: 1, lost: 1, onTheWay: 0 })), fromSaved(sent(2, AC(), 2, { received: 2, onTheWay: 0 }))];
    expect(sumState(lines)).toEqual({ received: '20 NOS', notSent: '1 NOS', lost: '1 NOS', onTheWay: '0', toTakeBack: '1 NOS', any: true, left: false, back: true });
    expect(notSentText(lines, 'Aluva')).toBe('Aluva says 1 NOS of Compressor relay was not sent.');
    lines[0].takenBack = 1;
    expect(notSentText(lines, 'Aluva')).toBe('');
  });

  it('history: the transfer and its receipts together, newest first', () => {
    const row = (auditId: number, version: number, action: string, snapshot: any) => ({ auditId, version, action, snapshot: JSON.stringify(snapshot), changedByName: 'Leo', changedAt: '2026-12-27T10:00:00' }) as any;
    const h = transferHistory([
      { no: 'BTO/0001', rows: [row(1, 1, 'C', { voucherNo: 'BTO/0001', toBranch: 'Aluva', vehicle: 'KL-1', items: [{ item: 'Relay', qty: 20, unit: 'NOS' }] }), row(2, 2, 'U', { voucherNo: 'BTO/0001', toBranch: 'Aluva', vehicle: 'KL-2', items: [{ item: 'Relay', qty: 15, unit: 'NOS' }] })] },
      { no: 'BTI/0001', rows: [row(3, 1, 'C', { voucherNo: 'BTI/0001', toGodown: 'Main godown', items: [{ item: 'Relay', outcome: 'Received', qty: 14, unit: 'NOS' }, { item: 'Relay', outcome: 'Not sent', qty: 1, unit: 'NOS' }] }), row(4, 2, 'X', { reason: 'Typed twice' })] }]);
    expect(h.items.map(i => i.auditId)).toEqual([4, 3, 2, 1]);
    expect(h.changes.get(2)).toEqual([{ field: 'Relay', old: '20 NOS', new: '15 NOS' }, { field: 'Vehicle', old: 'KL-1', new: 'KL-2' }]);
    expect(h.changes.get(3)!.map(c => c.field)).toEqual(['Number', 'To', 'Relay', 'Relay: not sent']);
    expect(h.changes.get(4)).toEqual([{ field: 'Cancelled', old: '', new: 'BTI/0001' }, { field: 'Reason', old: '', new: 'Typed twice' }]);
  });
});

describe('FinanceBranchTransferComponent', () => {
  const ok = (data: any, message = '') => of({ success: true, message, data });
  const today = ymd(new Date());
  const ALL = { view: true, create: true, edit: true, delete: true };
  const GODOWNS = [[1, 'Main godown', 1, true], [2, 'In transit', 9, false], [3, 'Back store', 2, false]].map(([godownId, name, kind, isDefault]) => ({ godownId, name, kind, isDefault, isActive: true, locationId: 1, locationName: 'Koratty' }));
  const series = (voucherTypeId: number) => ({ voucherTypeId, locationId: 1, seriesId: voucherTypeId, voucherDate: today, series: [{ seriesId: voucherTypeId, name: 'Main', method: 1 }], narrations: [] });
  let api: any;
  let print: any;
  let params: BehaviorSubject<any>;
  const saved = (extra: any = {}) => ({ ...doc({ voucherId: 9, voucherNo: 'BTO/0001', voucherDate: today + 'T00:00:00', version: 4, showValue: true, isSender: true, document: 1, fromBranch: 'Koratty', toBranch: 'Aluva', receipts: [], ledger: [] }), lines: [sent(1, RELAY(), 20)], ...extra });
  const shortOne = (extra: any = {}) => saved({ lines: [sent(1, RELAY(), 20, { received: 19, notSent: 1, onTheWay: 0 })],
    receipts: [{ voucherId: 12, voucherNo: 'BTI/0001', voucherDate: today + 'T00:00:00', kind: 1, locationId: 2, branch: 'Aluva', godown: 'Main godown', status: 1, version: 1, lines: [{ voucherId: 12, lineNum: 1, outcome: 1, qty: 19, value: 4466.24 }, { voucherId: 12, lineNum: 1, outcome: 2, qty: 1, value: 235.06 }] }], ...extra });

  const create = async (rights: any = ALL) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, branchTransfer: rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceBranchTransferComponent],
      providers: [provideRouter([]), { provide: FinanceService, useValue: api }, { provide: DialogService, useValue: { confirm: async () => true } }, { provide: FinancePrintService, useValue: print },
        { provide: ActivatedRoute, useValue: { snapshot: { data: {} }, queryParamMap: params } }],
    });
    vi.spyOn(TestBed.inject(Router), 'navigate').mockImplementation(async (_c: any, x: any) => { const q = x.queryParams; params.next(convertToParamMap(q.open ? { open: String(q.open) } : {})); return true; });
    const f = TestBed.createComponent(FinanceBranchTransferComponent);
    await settle(f);
    return f;
  };
  const settle = async (f: any, ms = 0) => { f.detectChanges(); await new Promise(r => setTimeout(r, ms)); f.detectChanges(); };
  const text = (f: any) => ((f.nativeElement as HTMLElement).textContent ?? '').replace(/\s+/g, ' ');
  const key = (f: any, k: string) => { f.componentInstance.onKey(new KeyboardEvent('keydown', { key: k, altKey: true })); f.detectChanges(); };

  beforeEach(() => {
    params = new BehaviorSubject(convertToParamMap({}));
    print = { print: vi.fn() };
    api = {
      newBranchTransfer: vi.fn(() => ok({ voucher: series(15), branch: { locationId: 1, name: 'Koratty', gstin: '32AABCZ1234F1ZT', document: 0 }, others: [ALUVA, KOVAI, NOGST] })),
      newBranchReceipt: vi.fn(() => ok(series(16))),
      getGodowns: () => ok({ godowns: GODOWNS }),
      listBranchTransfers: vi.fn(() => ok({ showValue: true, hasMore: false, coming: 2, rows: [{ voucherId: 9, voucherNo: 'BTO/0001', voucherDate: today, otherBranch: 'Aluva', document: 1, status: 1, userName: 'Leo', lines: 3, firstItem: 'Compressor relay', qty: 24, onTheWay: 24, toTakeBack: 0, value: 188521.22, gst: 0 }] })),
      branchStock: vi.fn(() => ok({ showValue: true, rows: [RELAY(), AC()] })),
      previewBranchTransfer: vi.fn(() => ok({ document: 2, taxMode: 'IGST', gstDocKind: 1, goodsValue: 2350.65, igst: 423.12, cgst: 0, roundOff: 0.23, total: 2774, lines: [{ itemId: 1, hsnCode: '8536', rates: [18, 5], gstRate: 18, tax: 423.12 }], problems: [], warnings: [], showValue: true })),
      getBranchTransfer: vi.fn(() => ok(saved())),
      printBranchTransfer: vi.fn(() => ok(saved())),
      branchTransferHistory: vi.fn(() => ok([])),
      saveBranchTransfer: vi.fn(() => ok({ voucherId: 9, voucherNo: 'BTO/0001', warnings: ['No e-way bill number typed.'] }, 'BTO/0001 saved.')),
      receiveBranchTransfer: vi.fn(() => ok({ voucherId: 12, warnings: [] }, 'BTI/0001 saved.')),
      takeBackBranchTransfer: vi.fn(() => ok({ voucherId: 13, warnings: [] }, 'BTI/0002 saved.')),
      cancelBranchTransfer: vi.fn(() => ok({ voucherId: 9, warnings: [] }, 'Cancelled.')),
    };
  });

  it('two lists: sent by the branch and coming to it, with Receive on what is on the way', async () => {
    const f = await create(), c = f.componentInstance;
    expect(text(f)).toContain('Compressor relay + 2 more');
    expect(text(f)).toContain('1,88,521.22');
    expect(text(f)).toContain('Coming to Koratty 2');
    expect(f.nativeElement.querySelector('.rcv')).toBeNull();
    c.setSide(2); f.detectChanges();
    expect(api.listBranchTransfers).toHaveBeenLastCalledWith(expect.objectContaining({ side: 2 }));
    expect(f.nativeElement.querySelector('.rcv')).not.toBeNull();
    expect(c.canEdit()).toBe(false);
    expect(text(await create({ view: false }))).toContain('You do not have View on Finance › Branch Transfer');
  });

  it('from the Stock Summary it opens on what is coming and on the way', async () => {
    params.next(convertToParamMap({ side: 'coming' }));
    await create();
    expect(api.listBranchTransfers).toHaveBeenLastCalledWith(expect.objectContaining({ side: 2, state: 1 }));
  });

  it('with one branch there is nowhere to send', async () => {
    api.newBranchTransfer = () => ok({ voucher: series(15), branch: ALUVA, others: [] });
    const f = await create();
    expect(text(f)).toContain('You have one branch. Goods can be sent when a second branch is there.');
    expect(f.componentInstance.canAdd()).toBe(false);
  });

  it('a challan: value at cost, no GST asked; sent as typed', async () => {
    params.next(convertToParamMap({ open: 'new' }));
    const f = await create(), c = f.componentInstance;
    c.patch({ fromGodownId: 3, toLocationId: 2 });
    expect(api.branchStock).toHaveBeenLastCalledWith({ asOn: today, fromGodownId: 3, voucherId: null });
    c.add(c.stock()[0]); c.type(c.lines()[0], '20');
    await settle(f, 300);
    expect(text(f)).toContain('4,701.30');
    expect(c.docPill()).toBe('Delivery challan');
    expect(api.previewBranchTransfer).not.toHaveBeenCalled();
    c.onSave(); await settle(f);
    expect(api.saveBranchTransfer.mock.calls[0][0]).toEqual(expect.objectContaining({ fromGodownId: 3, toLocationId: 2, seriesId: 15, lines: [expect.objectContaining({ itemId: 1, qty: 20, rate: null })] }));
    expect(c.mode()).toBe('view');
    expect(text(f)).toContain('No e-way bill number typed.');
  });

  it('a tax invoice: the GST comes from the server, the line chooses the rate', async () => {
    params.next(convertToParamMap({ open: 'new' }));
    const f = await create(), c = f.componentInstance;
    c.patch({ toLocationId: 3 }); c.add(c.stock()[0]); c.type(c.lines()[0], '10');
    await settle(f, 300);
    expect(c.docPill()).toBe('Tax invoice · IGST');
    expect(text(f)).toContain('2,774.00');
    expect(text(f)).toContain('Koratty has to pay goes up by 423.12.');
    c.chooseRate(c.lines()[0], 5);
    await settle(f, 300);
    expect(api.previewBranchTransfer.mock.calls.at(-1)[0].lines[0].gstRateChoice).toBe(5);
    c.patch({ toLocationId: 2 });
    await settle(f, 300);
    expect([c.preview(), c.lines()[0].tax]).toEqual([null, 0]);
  });

  it('Receive (Alt+R): filled as received; the short ones named; sent with the version of the transfer', async () => {
    api.getBranchTransfer = vi.fn(() => ok(saved({ isSender: false })));
    params.next(convertToParamMap({ open: '9' }));
    const f = await create(), c = f.componentInstance;
    expect([c.canEdit(), c.canCancel(), c.canReceive()]).toEqual([false, false, true]);
    key(f, 'r');
    expect([c.receiving(), c.recv()!.godownId, c.recvLines()[0].qty]).toEqual([true, 1, 20]);
    const box = { value: '' } as HTMLInputElement, l = c.recvLines()[0];
    c.typeReceived(l, '18', box); c.typeShort(l, 'notSent', '1', box); f.detectChanges();
    expect(text(f)).toContain('Not sent by Koratty');
    expect(c.dirty()).toBe(true);
    c.onSave(); await settle(f);
    expect(api.receiveBranchTransfer).toHaveBeenCalledWith(9, expect.objectContaining({ version: 4, voucherDate: today, godownId: 1, seriesId: 16, lines: [expect.objectContaining({ lineNum: 1, received: 18, notSent: 1, lost: 0 })] }));
    expect(c.receiving()).toBe(false);
  });

  it('Take back (Alt+B): only the sender, only what was not sent', async () => {
    api.getBranchTransfer = vi.fn(() => ok(shortOne()));
    params.next(convertToParamMap({ open: '9' }));
    const f = await create(), c = f.componentInstance;
    expect(text(f)).toContain('Aluva says 1 NOS of Compressor relay was not sent.');
    expect([c.canTakeBack(), c.canEdit(), c.canCancel(), c.canReceive()]).toEqual([true, false, false, false]);
    expect(c.canCancelReceipt(c.receipts()[0])).toBe(false);             // Aluva's receipt is cancelled in Aluva
    key(f, 'b');
    expect([c.backAsk(), c.recv()!.godownId]).toEqual([true, 3]);        // the godown they left
    c.confirmTakeBack(); await settle(f);
    expect(api.takeBackBranchTransfer).toHaveBeenCalledWith(9, expect.objectContaining({ version: 4, godownId: 3, lines: [] }));
  });

  it('a receipt is cancelled in its own branch, with its own version', async () => {
    const t = shortOne({ isSender: false }); t.receipts[0].locationId = 1;
    api.getBranchTransfer = vi.fn(() => ok(t));
    params.next(convertToParamMap({ open: '9' }));
    const f = await create(), c = f.componentInstance;
    expect(c.canCancelReceipt(c.receipts()[0])).toBe(true);
    c.askCancelReceipt(c.receipts()[0]);
    c.confirmCancel();
    expect(api.cancelBranchTransfer).not.toHaveBeenCalled();
    c.reason.set('Counted again'); c.confirmCancel();
    expect(api.cancelBranchTransfer).toHaveBeenCalledWith(12, { version: 1, reason: 'Counted again' });
  });

  it('Alt+V shows the ledger entries of the branch, only with the value right', async () => {
    const entry = { voucherId: 9, voucherNo: 'BTO/0001', ledgerId: 1, ledger: 'Aluva (branch)', groupName: 'Branch / Divisions', drCr: 'D', amount: 4701.3 };
    api.getBranchTransfer = vi.fn(() => ok(saved({ ledger: [entry] })));
    params.next(convertToParamMap({ open: '9' }));
    const f = await create();
    key(f, 'v');
    expect(text(f)).toContain('Aluva (branch)');
    api.getBranchTransfer = vi.fn(() => ok(saved({ showValue: false, lines: [{ ...sent(1, RELAY(), 20), rate: null, value: null, unitCost: null }] })));
    const g = await create();
    key(g, 'v');
    expect(g.componentInstance.ledgerOn()).toBe(false);
    expect(text(g)).not.toContain('Show ledger entries');
  });

  it('prints are read again with their values: challan, tax invoice with its GST, credit note of what was taken back', async () => {
    api.printBranchTransfer = vi.fn(() => ok(shortOne({ document: 2, gstDocKind: 1, placeOfSupply: '33', igst: 846.23, goodsValue: 4701.3, roundOff: 0.47, total: 5548, lines: [sent(1, RELAY(), 20, { igst: 846.23, gstRate: 18, hsnCode: '8536' })],
      receipts: [{ voucherId: 13, voucherNo: 'BTI/0002', voucherDate: today, kind: 2, locationId: 1, branch: 'Koratty', godown: 'Back store', status: 1, version: 1, total: 277.38, lines: [{ voucherId: 13, lineNum: 1, outcome: 4, qty: 1, value: 235.07, igst: 42.31 }] }] })));
    params.next(convertToParamMap({ open: '9' }));
    const c = (await create()).componentInstance;
    c.onPrint();
    const inv = await print.print.mock.calls[0][0](), table = inv.blocks.find((b: any) => b.kind === 'table');
    expect(inv.title).toBe('Tax invoice · BTO/0001');
    expect(table.rows.every((r: any) => r.cells.length === table.columns.length)).toBe(true);
    expect(table.rows.at(-1).cells).toEqual(['', 'Total', '', '20 NOS', '', '4,701.30', '846.23', '5,548.00']);
    expect(JSON.stringify(inv.blocks[0])).toContain('Tamil Nadu (33)');
    c.printReceipt({ voucherId: 13 } as any);
    const note = await print.print.mock.calls[1][0]();
    expect(note.title).toBe('Credit note · BTI/0002');
    expect(note.blocks[1].rows.at(-1).cells).toEqual(['', 'Total', '', '1 NOS', '235.07', '42.31', '277.38']);
    api.printBranchTransfer = vi.fn(() => ok(saved()));
    c.onPrint();
    const challan = await print.print.mock.calls[2][0]();
    expect([challan.title, challan.blocks[1].columns.length]).toEqual(['Delivery challan · BTO/0001', 6]);
    expect(JSON.stringify(challan.blocks[0])).toContain('Branch transfer, not a sale');
  });

  it('View only: no New, Edit, Receive or Cancel; without the value right no value column', async () => {
    api.getBranchTransfer = vi.fn(() => ok(saved({ isSender: false, showValue: false, lines: [{ ...sent(1, RELAY(), 20), rate: null, value: null, unitCost: null }] })));
    params.next(convertToParamMap({ open: '9' }));
    const f = await create({ view: true }), c = f.componentInstance;
    expect([c.canAdd(), c.canEdit(), c.canCancel(), c.canReceive(), c.canSave()]).toEqual([false, false, false, false, false]);
    expect(f.nativeElement.querySelector('.c-vl')).toBeNull();
  });
});
