import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { boxesOf, chequeRange, findCheques, statusText } from './cheque-rules';
import { FinanceChequeRegisterComponent } from './finance-cheque-register-component';

const C = (id: number, x: any = {}) => ({ voucherId: id, lineNum: 1, voucherTypeId: 3, voucherNo: `RV/${id}`, voucherDate: '2026-12-14T00:00:00', locationId: 1, branchName: 'Koratty', ledgerId: 28, bankName: 'Federal Bank', amount: 100, chequeNo: `00023${id}`, chequeDate: '2026-12-14T00:00:00', drawnOn: 'Canara Bank',
  party: `Party ${id}`, others: 0, clearDate: null, bounceId: null, bounceDate: null, reason: null, note: null, bounceVoucherId: null, bounceVoucherNo: null, bounceVoucherTypeId: null, bouncedBy: null, status: 'open', ...x });
const BOUNCED = { status: 'bounced', bounceId: 4, bounceDate: '2026-12-17T00:00:00', reason: 1, bounceVoucherId: 90, bounceVoucherNo: 'PV/18', bounceVoucherTypeId: 4 };
const ROWS = () => [C(1), C(2, { status: 'later', chequeDate: '2027-01-15T00:00:00', others: 2 }), C(3, { status: 'cleared', clearDate: '2026-12-20T00:00:00', locationId: 2, branchName: 'Aluva' }), C(4, { ...BOUNCED, amount: 28500 }), C(5, { status: 'old', chequeDate: '2026-08-01T00:00:00' })];
const DATA = (x: any = {}) => ({ from: '2026-04-01T00:00:00', to: '2027-03-31T00:00:00', today: '2026-12-31T00:00:00', locationId: 1, branches: [{ id: 1, name: 'Koratty' }, { id: 2, name: 'Aluva' }], banks: [{ id: 28, name: 'Federal Bank' }, { id: 42, name: 'State Bank' }], rows: ROWS(), cut: false, ...x });
const PLAN = (x: any = {}) => ({ voucherId: 1, lineNum: 1, voucherNo: 'RV/1', voucherDate: '2020-12-14T00:00:00', chequeNo: '000231', amount: 100, version: 77, newTypeId: 4, nextNo: 'PV/19', numberByHand: false, lines: [{ name: 'Party 1', drCr: 'D', amount: 100 }, { name: 'Federal Bank', drCr: 'C', amount: 100 }],
  bills: [{ party: 'Party 1', bill: 'INV/0412', backAs: 'INV/0412/B1', dueDate: '2026-11-30T00:00:00', amount: 60, kind: 'back' }, { party: 'Party 1', bill: null, backAs: null, dueDate: null, amount: 30, kind: 'account' }, { party: 'Party 1', bill: 'ADV/1', backAs: null, dueDate: null, amount: 10, kind: 'closed' }], ...x });

const ok = (data: any, message = '') => of({ success: true, message, data }), no = (message: string) => of({ success: false, message, data: null });
const ALL = { cheques: { view: true, create: true, edit: true, delete: true }, receipt: { view: true }, payment: { view: true } };
let api: any;
const settle = async (f: any, ms = 15) => { await new Promise(r => setTimeout(r, ms)); f.detectChanges(); };
const page = async (query = '', rights: any = ALL) => {
  api.me = () => ok({ userId: 1, isOwner: false, enabled: true, ...rights });
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ imports: [FinanceChequeRegisterComponent], providers: [provideRouter([{ path: '**', component: FinanceChequeRegisterComponent }]), { provide: FinanceService, useValue: api }] });
  const router = TestBed.inject(Router);
  await router.navigateByUrl(`/finance/banking/cheques${query}`);
  const fixture = TestBed.createComponent<any>(FinanceChequeRegisterComponent);
  fixture.detectChanges();
  await settle(fixture);
  const go = vi.spyOn(router, 'navigate').mockResolvedValue(true);
  return { fixture, c: fixture.componentInstance as any, go, el: fixture.nativeElement as HTMLElement };
};
const text = (el: HTMLElement, sel: string) => el.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const button = (el: HTMLElement, sel: string, name: string) => Array.from(el.querySelectorAll<HTMLButtonElement>(`${sel} button`)).find(b => b.textContent!.trim().startsWith(name));
const key = (k: string, x: any = {}) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...x }));

beforeEach(() => { api = { cheques: vi.fn(() => ok(DATA())), chequePlan: vi.fn(() => ok(PLAN())), chequeBounce: vi.fn(() => ok({ voucherId: 90, voucherNo: 'PV/19' }, 'PV/19 saved.')), chequeUndo: vi.fn(() => ok(90, 'PV/18 cancelled.')) }; });

describe('cheque rules', () => {
  it('the periods', () => {
    const r = (p: any) => Object.values(chequeRange(p, new Date(2027, 0, 9), { from: 'a', to: 'b' })).join(' ');
    expect([r('month'), r('last'), r('quarter'), r('fy'), r('range')]).toEqual(['2027-01-01 2027-01-31', '2026-12-01 2026-12-31', '2027-01-01 2027-03-31', '2026-04-01 2027-03-31', 'a b']);
  });
  it('what became of a cheque, the boxes and Find', () => {
    const rows = ROWS() as any[];
    expect(rows.map(c => statusText(c, '2026-12-31'))).toEqual(['17 days', 'due in 15 days', '20-12-2026', '17-12-2026 · Funds insufficient · PV/18', 'older than 3 months: the bank does not pay it']);
    expect(statusText(C(1, { chequeDate: '2026-12-31' }) as any, '2026-12-31')).toBe('today');
    expect(boxesOf(rows).map(b => `${b.name} ${b.amount} ${b.text}`)).toEqual(['All 28900 5 cheques', 'Not cleared 200 2 cheques, 1 older than 3 months', 'Post-dated 100 1 cheque', 'Cleared 100 1 cheque', 'Bounced 28500 1 cheque']);
    expect(findCheques(rows, '28,500').map(c => c.voucherId)).toEqual([4]);
    expect(findCheques(rows, 'party 2')).toHaveLength(1); expect(findCheques(rows, '000233')).toHaveLength(1); expect(findCheques(rows, 'PV/18')).toHaveLength(1);
  });
});

describe('FinanceChequeRegisterComponent', () => {
  it('shows the cheques received this year with their status', async () => {
    const { el } = await page();
    expect(api.cheques.mock.calls[0][0]).toMatchObject({ issued: false, ledgerId: null, locationId: null });
    expect(el.querySelectorAll('tr.mo')).toHaveLength(5);
    expect(text(el, 'tr.tot')).toBe('5 cheques28,900.00');
    expect(text(el, 'tr.mo:nth-child(2)')).toContain('Party 2 + 2 more');
    expect(text(el, 'tr.mo:nth-child(4)')).toContain('17-12-2026 · Funds insufficient · PV/18');
    expect(el.querySelector('tr.mo:nth-child(4) .pill')!.className).toContain('bad');
    expect(text(el, 'tr.mo:nth-child(4) .act')).toBe('Undo'); expect(text(el, 'tr.mo:nth-child(1) .act')).toBe('Bounced…');
  });
  it('the boxes filter, the other tab asks again and has no Drawn on', async () => {
    const { fixture, c, el } = await page('?s=bounced');
    expect(el.querySelectorAll('tr.mo')).toHaveLength(1);
    button(el, '.ckb', 'Not cleared')!.click(); await settle(fixture);
    expect(el.querySelectorAll('tr.mo')).toHaveLength(2);
    button(el, '.antabs', 'Issued')!.click(); await settle(fixture);
    expect(api.cheques.mock.calls.at(-1)[0].issued).toBe(true);
    expect(text(el, 'thead')).toContain('Paid to'); expect(text(el, 'thead')).not.toContain('Drawn on');
    c.setPeriod('last'); c.setBank('42'); c.setBranch('2');
    expect(api.cheques.mock.calls.at(-1)[0]).toMatchObject({ ledgerId: 42, locationId: 2 });
  });
  it('without the right the page is closed; with View only nothing can be marked', async () => {
    let p = await page('', {}); expect(text(p.el, '.denied')).toContain('Cheque Register'); expect(api.cheques).not.toHaveBeenCalled();
    p = await page('', { cheques: { view: true } });
    expect(p.el.querySelectorAll('td.act button')).toHaveLength(0);
    key(' '); expect(api.chequePlan).not.toHaveBeenCalled();
  });
  it('Space opens the bounce: what is entered and what is owed again; it is checked and saved', async () => {
    const { fixture, c, el } = await page();
    key(' '); await settle(fixture);
    expect(api.chequePlan).toHaveBeenCalledWith(1, 1);
    const box = text(el, '.sb');
    expect(box).toContain('Cheque 000231 bounced'); expect(box).toContain('Party 1 Dr100.00'); expect(box).toContain('INV/0412INV/0412/B130-11-202660.00'); expect(box).toContain('On accountOn account30.00'); expect(box).toContain('ADV/1Closed10.00');
    button(el, '.sb', 'Save')!.click(); await settle(fixture);
    expect(text(el, '.hint.e')).toBe('Choose the reason.');
    c.set({ reason: 9 }); key('a', { ctrlKey: true }); await settle(fixture); expect(text(el, '.hint.e')).toContain('in the note');
    c.set({ reason: 1, date: '2020-12-13' }); await c.saveBounce(); expect(c.formError()).toContain('before 14-12-2020');
    c.set({ date: '2999-01-01' }); await c.saveBounce(); expect(c.formError()).toContain('after today');
    expect(api.chequeBounce).not.toHaveBeenCalled();
    c.set({ date: '2026-12-17', note: 'memo 8841' }); key('a', { ctrlKey: true }); await settle(fixture);
    expect(api.chequeBounce).toHaveBeenCalledWith({ voucherId: 1, lineNum: 1, version: 77, date: '2026-12-17', reason: 1, note: 'memo 8841', manualNo: '' });
    expect(el.querySelector('.sb')).toBeNull(); expect(api.cheques).toHaveBeenCalledTimes(2);
  });
  it('a refusal stays in the box; a series numbered by hand asks for the number', async () => {
    const { fixture, c, el } = await page();
    api.chequePlan = vi.fn(() => ok(PLAN({ numberByHand: true })));
    api.chequeBounce = vi.fn(() => no('Books are locked up to 31-12-2026.'));
    await c.openBounce(c.shown()[0]); c.set({ reason: 1 }); await c.saveBounce(); fixture.detectChanges();
    expect(text(el, '.hint.e')).toContain('number'); expect(el.querySelector('[name=manualNo]')).not.toBeNull();
    c.set({ manualNo: 'PV-7' }); await c.saveBounce(); fixture.detectChanges();
    expect(text(el, '.sb .hint.e')).toBe('Books are locked up to 31-12-2026.');
    key('Escape'); fixture.detectChanges(); expect(el.querySelector('.sb')).toBeNull();
    api.chequePlan = vi.fn(() => no('as a Journal')); await c.openBounce(c.shown()[0]); expect(c.bouncing()).toBeNull();
  });
  it('undo needs a reason', async () => {
    const { fixture, c, el } = await page('?s=bounced');
    key(' '); await settle(fixture);
    expect(text(el, '.sb')).toContain('PV/18 is cancelled (its number is kept), and what RV/4 settled is settled again.');
    await c.saveUndo(); expect(c.formError()).toContain('why');
    c.setUndo(' Wrong cheque '); await c.saveUndo();
    expect(api.chequeUndo).toHaveBeenCalledWith(4, 'Wrong cheque'); expect(c.undoing()).toBeNull();
  });
  it('Enter opens the voucher and comes back; one of another branch does not open', async () => {
    const { c, go } = await page();
    key('Enter');
    expect(go).toHaveBeenLastCalledWith(['/finance/vouchers/receipt'], { queryParams: expect.objectContaining({ open: 1, back: '/finance/banking/cheques?at=1-1', backName: 'Cheque Register' }) });
    go.mockClear(); c.openVoucher(c.shown()[2]); expect(go).not.toHaveBeenCalled();
    c.openVoucher(c.shown()[3], true); expect(go).toHaveBeenLastCalledWith(['/finance/vouchers/payment'], expect.anything());
  });
  it('prints what is shown, with the total', async () => {
    const { c } = await page('?s=open&q=party');
    const d = c.printDoc(), t = d.blocks[0];
    expect(d.title).toBe('Cheque Register: received'); expect(d.subtitle).toContain('Not cleared · "party"');
    expect(t.rows).toHaveLength(3); expect(t.rows.at(-1).cells[0]).toBe('2 cheques'); expect(t.rows.at(-1).cells.at(-1)).toBe('200.00');
    expect(t.rows.every((r: any) => r.cells.length === t.columns.length)).toBe(true);
  });
});
