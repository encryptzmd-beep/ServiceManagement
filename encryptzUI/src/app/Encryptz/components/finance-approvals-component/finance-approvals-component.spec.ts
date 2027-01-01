import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { ApprovalRow } from '../../Models/ApprovalModels';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { sinceText, stateText, voucherText, waitingText } from './approval-rules';
import { FinanceApprovalsComponent } from './finance-approvals-component';

const row = (id: number, x: Partial<ApprovalRow> = {}): ApprovalRow => ({
  kind: 'R', id, locationId: 1, branchName: 'Koratty', voucherTypeId: 4, typeName: 'Payment', voucherId: null, voucherNo: null, isChange: false, voucherDate: '2026-12-31T00:00:00', amount: 185000, oldAmount: null,
  partyName: 'Malabar Cooling Spares', partyRefNo: null, narration: null, roleName: 'Manager', state: 1, reason: null, madeByName: 'Nisha Varghese', madeAt: '2026-12-31T10:42:00', decidedByName: null, decidedAt: null, version: 50 + id, canDecide: true, isMine: false, ...x,
});
const PO = row(42, { kind: 'O', voucherTypeId: 10, typeName: 'Purchase Order', voucherId: 42, voucherNo: 'PO/0004', partyName: 'Periyar Traders' });
const JV = row(9, { voucherTypeId: 5, typeName: 'Journal', voucherId: 12, voucherNo: 'JV/0012', isChange: true, amount: 38000, oldAmount: 32000, locationId: 3, branchName: 'Aluva' });

describe('approval rules', () => {
  it('names the voucher, its state and since when it waits', () => {
    expect([voucherText(row(1)), voucherText(row(1, { partyRefNo: 'MCS/2291' })), voucherText(JV), voucherText(PO), voucherText({ ...JV, state: 3 })]).toEqual(['New', 'New · bill MCS/2291', 'Change of JV/0012', 'PO/0004', 'JV/0012']);
    expect([stateText(row(1)), stateText(JV), stateText({ state: 2, isChange: false })]).toEqual(['Waiting for approval', 'Change waiting', 'Sent back']);
    const now = new Date(2027, 0, 1, 9, 0);
    expect([sinceText('2027-01-01T08:05:00', now), sinceText('2026-12-31T23:59:00', now), sinceText('2026-12-29T10:00:00', now)]).toEqual(['Today 08:05', 'Yesterday 23:59', '3 days ago']);
  });
  it('warns of a payment that waits already', () => {
    const w = { requestId: 1, amount: 185000, voucherDate: '2026-12-31', state: 1 };
    expect(waitingText([], 'X')).toBe('');
    expect(waitingText([w], 'Malabar Cooling Spares')).toBe('1,85,000.00 to Malabar Cooling Spares is waiting for approval already.');
    expect(waitingText([w, { ...w, amount: 5000 }], 'M')).toBe('1,90,000.00 to M is waiting for approval already (2 payments).');
  });
});

describe('FinanceApprovalsComponent', () => {
  const ok = (data: any, message = '') => of({ success: true, message, data });
  let api: any, toasts: any, confirm: any, rows: ApprovalRow[];
  const page = (x: any = {}) => ({ locationId: 1, counts: { waiting: 3, sentBack: 1, approved: 2, total: 6, forMe: 3, forMeAmount: 408000, oldest: '2026-12-29T10:00:00', enabled: true }, rows, hasMore: false, branches: [{ id: 1, name: 'Koratty' }, { id: 3, name: 'Aluva' }], people: [{ id: 3, name: 'Nisha Varghese' }], ...x });
  const create = async (params: Record<string, string> = {}) => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [FinanceApprovalsComponent], providers: [provideRouter([]), { provide: FinanceService, useValue: api }, { provide: ToastService, useValue: toasts }, { provide: DialogService, useValue: { confirm } },
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(params) }, queryParamMap: of(convertToParamMap(params)) } }] });
    const f = TestBed.createComponent(FinanceApprovalsComponent);
    f.detectChanges(); await f.whenStable(); await new Promise(r => setTimeout(r)); f.detectChanges();
    return f;
  };
  const el = (f: any) => f.nativeElement as HTMLElement;
  const text = (f: any, s: string) => (el(f).querySelector(s)?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const button = (f: any, name: string) => [...el(f).querySelectorAll('.side .btns button')].find(b => b.textContent!.trim() === name) as HTMLButtonElement | undefined;
  const key = (k: string, x: KeyboardEventInit = {}) => { const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...x }); document.dispatchEvent(e); return e; };

  beforeEach(() => {
    rows = [row(1), JV, PO];
    toasts = { flash: vi.fn() };
    confirm = vi.fn(async () => true);
    api = {
      me: () => ok({ userId: 1, enabled: true, payment: { view: true }, journal: { view: true }, purchaseOrder: { view: true } }),
      approvals: vi.fn(() => ok(page())),
      approval: vi.fn((kind: string, id: number) => { const r = rows.find(x => x.kind === kind && x.id === id)!; return ok({ row: r, partyBalance: r.id === 1 ? -231400 : null, voucher: {},
        fields: r.isChange ? [{ field: 'Amount', old: '32,000.00', new: '38,000.00' }] : [{ field: 'Paid to', old: '', new: 'Malabar Cooling Spares' }], bills: r.id === 1 ? [{ refNo: 'MCS/2180', billDate: '2026-12-04T00:00:00', pending: 140000, paid: 140000 }] : [] }); }),
      approvalApprove: vi.fn(() => ok(77, 'PV/0008 approved and entered in the books.')), approvalSendBack: vi.fn(() => ok(1, 'Sent back to Nisha Varghese.')), approvalWithdraw: vi.fn(() => ok(1, 'Withdrawn.')), approvalCount: vi.fn(() => ok(2)),
    };
  });

  it('lists what waits with the counts, and opens the first one with its bills', async () => {
    const f = await create();
    expect(api.approvals.mock.calls[0][0]).toEqual({ state: 1, type: null, branch: null, madeBy: null, search: null, skip: 0, take: 100 });
    expect(text(f, '.kp')).toContain('Waiting for me34,08,000.00'); expect(text(f, '.tb-chips')).toContain('3 waiting for you');
    expect([...el(f).querySelectorAll('.r .c-no')].map(n => n.textContent!.trim())).toEqual(['Payment · New', 'Journal · Change of JV/0012', 'Purchase Order · PO/0004']);
    const side = text(f, '.side');
    for (const t of ['Waiting for approval', 'They are owed today2,31,400.00', 'MCS/2180 · 04-12-2026', 'Not in the books yet']) expect(side).toContain(t);
  });

  it('a change shows what the books say beside what was typed', async () => {
    const f = await create({ at: 'R9' });
    expect(text(f, '.side h2')).toBe('JV/0012 JournalChange waiting'); expect(text(f, '.cmp')).toBe('FieldIn the booksAfter approvalAmount32,000.0038,000.00');
    expect(text(f, '.note')).toBe('The books keep 32,000.00 until the change is approved.');
  });

  it('Alt+O approves the one that is open, then the next one is chosen and the menu number is asked again', async () => {
    const f = await create();
    key('o', { altKey: true });
    expect(api.approvalApprove).toHaveBeenCalledWith('R', 1, 51);
    expect(toasts.flash.mock.calls[0][0]).toBe('PV/0008 approved and entered in the books.');
    expect(api.approvalCount).toHaveBeenCalled(); expect(f.componentInstance.selectedKey()).toBe('R9');
  });

  it('a refusal is shown and the voucher stays chosen', async () => {
    api.approvalApprove = vi.fn(() => of({ success: false, message: 'Not approved: the books are locked.', data: 0 }));
    const f = await create();
    button(f, 'Approve')!.click();
    expect(toasts.flash).toHaveBeenCalledWith('Not approved: the books are locked.', 'error'); expect(f.componentInstance.selectedKey()).toBe('R1');
  });

  it('nothing is approved before the voucher is shown', async () => {
    const f = await create();
    f.componentInstance.detail.set(null); f.componentInstance.approve();
    expect(api.approvalApprove).not.toHaveBeenCalled();
  });

  it('Send back asks for the reason', async () => {
    const f = await create();
    key('b', { altKey: true }); f.detectChanges();
    expect(text(f, '.side h2')).toBe('Send back the payment');
    button(f, 'Send back')!.click(); f.detectChanges();
    expect(api.approvalSendBack).not.toHaveBeenCalled(); expect(text(f, '.err-t')).toBe('Type why it is sent back.');
    f.componentInstance.reason.set(' Pay only MCS/2180 now '); button(f, 'Send back')!.click();
    expect(api.approvalSendBack).toHaveBeenCalledWith('R', 1, 51, 'Pay only MCS/2180 now');
    f.detectChanges(); key('b', { altKey: true }); key('Escape'); expect(f.componentInstance.asking()).toBe(false);
  });

  it('the person who entered it sees the reason, corrects or withdraws it, and cannot approve it', async () => {
    rows = [row(1, { state: 2, reason: 'Pay only MCS/2180 now', decidedByName: 'Leo Joseph', decidedAt: '2027-01-01T11:15:00', canDecide: false, isMine: true })];
    const f = await create({ s: '2' }), nav = vi.spyOn(TestBed.inject(Router), 'navigate');
    expect(text(f, '.strip')).toContain('Leo Joseph, 01-01-2027 11:15: Pay only MCS/2180 now'); expect(button(f, 'Approve')).toBeUndefined();
    button(f, 'Correct')!.click();
    expect(nav.mock.calls.at(-1)![0]).toEqual(['/finance/vouchers/payment']); expect(nav.mock.calls.at(-1)![1]!.queryParams).toMatchObject({ approval: 1, edit: 1, backName: 'Approvals' });
    button(f, 'Withdraw')!.click(); await new Promise(r => setTimeout(r));
    expect(confirm.mock.calls[0][0]).toContain('It will not be entered in the books'); expect(api.approvalWithdraw).toHaveBeenCalledWith(1, 51);
  });

  it('opens an order on its page; another branch and a missing right are refused', async () => {
    const f = await create(), c = f.componentInstance, nav = vi.spyOn(TestBed.inject(Router), 'navigate');
    c.openVoucher(PO); expect(nav.mock.calls.at(-1)![1]!.queryParams).toMatchObject({ open: 42 });
    const n = nav.mock.calls.length;
    c.openVoucher(JV); expect(toasts.flash.mock.calls.at(-1)[0]).toContain('JV/0012 is of Aluva');
    c.openVoucher(row(5, { voucherTypeId: 2 })); expect(toasts.flash.mock.calls.at(-1)[0]).toBe('You do not have View on Finance › Purchase.');
    expect(nav.mock.calls.length).toBe(n);
  });

  it('the filters ask again and stay in the address; a switched-off Approvals says so', async () => {
    api.approvals = vi.fn(() => ok(page({ rows: [], counts: { waiting: 0, sentBack: 0, approved: 0, total: 0, forMe: 0, forMeAmount: 0, oldest: null, enabled: false } })));
    const f = await create(), c = f.componentInstance, nav = vi.spyOn(TestBed.inject(Router), 'navigate');
    expect(text(f, '.offn')).toContain('Approvals is switched off'); expect(text(f, '.none')).toBe('No voucher is waiting for approval.');
    c.setState(0); c.setType(4); c.setBranch(3); c.setMadeBy(3);
    expect(api.approvals.mock.calls.at(-1)[0]).toMatchObject({ state: 0, type: 4, branch: 3, madeBy: 3 }); expect(nav.mock.calls.at(-1)![1]!.queryParams).toMatchObject({ s: 0, v: 4, l: 3, u: 3 });
  });

  it('prints every voucher with its state and the total', async () => {
    const f = await create(), d = f.componentInstance.printDoc(rows), t = d.blocks[0] as any;
    expect(d.subtitle).toBe('Waiting · 3 vouchers'); expect(t.rows[1].cells[1]).toBe('Change of JV/0012'); expect(t.rows.at(-1).cells[5]).toBe('4,08,000.00');
  });
});
