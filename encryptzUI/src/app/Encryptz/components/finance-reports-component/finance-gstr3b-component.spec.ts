import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { FinanceGstr3bComponent } from './finance-gstr3b-component';
import { amountForm, cards, groups, readAmounts } from './gstr3b-rules';

const F = (taxable: number, igst = 0, cgst = 0, sgst = 0, cess = 0) => ({ taxable, igst, cgst, sgst, cess });
const L = (id: string, table: string, group: string, name: string, documents: number, f: any, x: any = {}) => ({ id, table, group, name, hasValue: true, hasTax: true, typed: false, isTotal: false, documents, ...f, ...x });
const P = (tax: string, x: any) => ({ tax, onSales: 0, reverseCharge: 0, byIgst: 0, byCgst: 0, bySgst: 0, byCess: 0, interest: 0, lateFee: 0, cash: 0, before: 0, ofMonth: 0, used: 0, left: 0, ...x });
const PAY = (x: any = {}) => [P('IGST', { onSales: 9000, byIgst: 9000, used: 12000, ofMonth: 12000 }), P('CGST', { onSales: 5940, reverseCharge: 25, byIgst: 1500, byCgst: 2000, cash: 2465, used: 2000, ofMonth: 2000, ...x }), P('SGST', { onSales: 5940, reverseCharge: 25, byIgst: 1500, bySgst: 2000, cash: 2465, used: 2000, ofMonth: 2000 }), P('Cess', {})];
const CHECK = (x: any) => ({ mustCorrect: false, voucherId: 4, voucherTypeId: 2, transferId: null, voucherNo: 'PI/4', voucherDate: '2026-12-05T00:00:00', partyName: 'Joseph Textiles', partyLedgerId: 41, itemId: null, locationId: 1, branchName: 'Koratty', text: '', fix: null, ...x });
const CHECKS = [CHECK({ mustCorrect: true, voucherId: null, voucherNo: null, text: 'GSTR-1 of this period has 1 thing to correct', fix: 'gstr1' }), CHECK({ text: 'The supplier has no GSTIN.', fix: 'ledger' }), CHECK({ text: 'No supplier bill number', fix: 'voucher' }), CHECK({ voucherId: 7, voucherTypeId: 5, voucherNo: 'JV/7', text: 'A journal on a GST ledger', fix: 'journal' })];
const DATA = (x: any = {}) => ({
  gstins: [{ gstin: '32AABCZ1234F1ZT', state: 'Kerala', branches: ['Koratty', 'Aluva'] }], gstin: '32AABCZ1234F1ZT', locationId: 1, ym: 202612, quarter: false, from: '2026-12-01T00:00:00', to: '2026-12-31T00:00:00',
  lines: [L('out', '3.1 (a)', '3.1 Sales', 'Taxable sales', 3, F(116000, 9000, 5940, 5940)), L('nil', '3.1 (c)', '3.1 Sales', 'Nil rated', 1, F(500), { hasTax: false }), L('rcm', '3.1 (d)', '3.1 Sales', 'Reverse charge', 1, F(1000, 0, 25, 25)),
    L('impg', '4 (A)(1)', '4 Credit', 'Import of goods', 0, F(0), { hasValue: false }), L('oth', '4 (A)(5)', '4 Credit', 'All other', 2, F(0, 12000, 2100, 2100), { hasValue: false }), L('rev1', '4 (B)(1)', '4 Credit', 'Taken back for good', 1, F(0, 0, -100, -100), { hasValue: false }),
    L('net', '4 (C)', '4 Credit', 'Net credit', 0, F(0, 12000, 2000, 2000), { hasValue: false, isTotal: true })],
  pay: PAY(), amounts: [{ kind: 6, igst: 0, cgst: 10.5, sgst: 0, cess: 0 }], checks: [], outsidePurchases: 80, ...x,
});
const DOC = (x: any) => ({ voucherId: 2, voucherTypeId: 2, kind: 1, transferId: null, locationId: 1, branchName: 'Koratty', voucherNo: 'PI/2', voucherDate: '2026-12-02T00:00:00', partyName: 'Joseph Textiles', partyRefNo: 'JT-1', gstin: '32AAKCJ4821M1Z6', placeOfSupply: '', rate: null, note: null, amount: 0, ...F(42000, 0, 3780, 3780), ...x });
const DOCS = { line: DATA().lines[4], rows: [DOC({}), DOC({ voucherId: 9, voucherNo: 'BTI/1', voucherTypeId: 16, transferId: 8, kind: 3, partyName: 'Coimbatore', partyRefNo: null })], count: 3, total: F(66000, 0, 5940, 5940) };

describe('GSTR-3B rules', () => {
  it('the typed amounts: a form and back, wrong ones are refused', () => {
    const f = amountForm(DATA().amounts as any);
    expect([f['a6-cgst'], f['a6-igst'], 'a1-cgst' in f, 'a8-igst' in f]).toEqual(['10.5', '', false, false]);
    expect(readAmounts(f)).toEqual({ amounts: [{ kind: 6, igst: 0, cgst: 10.5, sgst: 0, cess: 0 }], problem: '' });
    expect(readAmounts({ 'a1-igst': '1,250.50' }).amounts[0].igst).toBe(1250.5);
    for (const bad of ['-5', '1.234', 'abc', '12345678901']) expect(readAmounts({ 'a3-cgst': bad }).problem).toContain('Taken back for good');
  });
  it('cards and headings', () => {
    expect(cards(DATA() as any)).toEqual({ sales: 20880, credit: 16000, back: 200, cash: 4930, reverse: 50 });
    expect(groups(DATA().lines as any).map(g => [g.name, g.lines.length])).toEqual([['3.1 Sales', 3], ['4 Credit', 4]]);
  });
});

describe('FinanceGstr3bComponent', () => {
  const ok = (data: any, message = '') => of({ success: true, message, data });
  const RIGHTS = { gstr3b: { view: true, edit: true }, gstr1: { view: true }, purchase: { view: true }, branchTransfer: { view: true }, ledgers: { view: true }, journal: { view: true } };
  let api: any;
  const settle = async (f: any) => { await new Promise(r => setTimeout(r, 10)); f.detectChanges(); };
  const create = async (query = '', rights: any = RIGHTS) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, ...rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [FinanceGstr3bComponent], providers: [provideRouter([{ path: '**', component: FinanceGstr3bComponent }]), { provide: FinanceService, useValue: api }] });
    const router = TestBed.inject(Router);
    await router.navigateByUrl(`/finance/gst/gstr3b${query}`);
    const fixture = TestBed.createComponent(FinanceGstr3bComponent);
    fixture.detectChanges();
    await settle(fixture);
    return { fixture, c: fixture.componentInstance, router };
  };
  const text = (f: any, sel: string) => (f.nativeElement.querySelector(sel) as HTMLElement | null)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const key = (k: string, x: any = {}) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...x }));

  beforeEach(() => {
    api = { gstr3b: vi.fn(() => ok(DATA())), gstr3bDocuments: vi.fn(() => ok(DOCS)), gstr3bLeft: vi.fn(() => ok({ igst: 0, cgst: 77, sgst: 88.5, cess: 0 })), saveGstr3bAmounts: vi.fn(() => ok(1, 'Saved.')) };
  });

  it('the return: lines under their tables, cards, what is not in it', async () => {
    const { fixture } = await create();
    expect(text(fixture, '.gpk')).toContain('Input tax credit16,000.00after 200.00 taken back');
    expect(text(fixture, '.gpk')).toContain('To pay in cash4,930.0050.00 of it reverse charge');
    expect([fixture.nativeElement.querySelectorAll('table.st tr.sec').length, fixture.nativeElement.querySelectorAll('tr.mo').length]).toEqual([2, 7]);
    expect(text(fixture, 'tr.net')).toBe('4 (C) Net credit 12,000.002,000.002,000.00—');
    expect(text(fixture, '.foot')).toContain('suppliers without a GSTIN, 80.00, are not in the return');
  });

  it('Enter: documents, then the bill with a way back; the total opens nothing; a typed line opens the amounts', async () => {
    const { fixture, c, router } = await create('?s=oth');
    expect(text(fixture, 'table.st')).toContain('Supplier bill');
    expect(text(fixture, 'table.st')).toContain('CoimbatoreBranch transfer');
    const go = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    key('Enter');
    expect(go.mock.lastCall![0]).toEqual(['/finance/vouchers/purchase']);
    expect((go.mock.lastCall![1] as any).queryParams).toMatchObject({ open: 2, backName: 'GSTR-3B' });
    c.up(); c.openSection('net');
    expect(c.section()).toBeNull();
    c.openSection('impg');
    await settle(fixture);
    expect(c.section()).toBeNull();
    expect(text(fixture, '.oa h3')).toBe('Other amounts of December 2026');
    expect((document.activeElement as HTMLInputElement | null)?.name ?? 'a1-igst').toBe('a1-igst');
  });

  it('To pay: how the credit is used and what is left; interest only when there is one', async () => {
    const { fixture, c } = await create('?v=pay');
    expect(text(fixture, 'table.pay tr.tot')).toBe('Total20,880.0050.0012,000.002,000.002,000.00—4,930.00');
    expect(text(fixture, 'table.pay thead')).not.toContain('Interest');
    expect(text(fixture, '.g3 + .g3 .foot')).toContain('A proposal');
    api.gstr3b = vi.fn(() => ok(DATA({ pay: PAY({ interest: 12 }) })));
    c.load(); await settle(fixture);
    expect(text(fixture, 'table.pay thead')).toContain('Interest');
  });

  it('Other amounts: Alt+O, the credit of the period before, saved with the period; not without Edit', async () => {
    const { fixture, c } = await create();
    key('o', { altKey: true });
    await settle(fixture);
    expect(fixture.nativeElement.querySelectorAll('.oa input')).toHaveLength(2 + 6 * 4 + 2);
    c.takeLeft();
    c.setAmount(3, 'cgst', '-1'); c.saveAmounts();
    expect(api.saveGstr3bAmounts).not.toHaveBeenCalled();
    expect(c.formError()).toContain('not below 0');
    c.setAmount(3, 'cgst', ''); c.saveAmounts();
    expect(api.saveGstr3bAmounts).toHaveBeenCalledWith({ gstin: '32AABCZ1234F1ZT', ym: 202612, quarter: false, amounts: [{ kind: 6, igst: 0, cgst: 77, sgst: 88.5, cess: 0 }] });
    expect(c.form()).toBeNull();
    expect(api.gstr3b).toHaveBeenCalledTimes(2);
    const { c: c2 } = await create('', { ...RIGHTS, gstr3b: { view: true, edit: false } });
    c2.openAmounts();
    expect(c2.form()).toBeNull();
  });

  it('each check opens what corrects it', async () => {
    api.gstr3b = vi.fn(() => ok(DATA({ checks: CHECKS })));
    const { fixture, c, router } = await create('?v=checks');
    expect([...fixture.nativeElement.querySelectorAll('table.chk .btn')].map((b: any) => b.textContent.trim())).toEqual(['Open GSTR-1', 'Open the ledger', 'Open the bill', 'Open the voucher']);
    const go = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const paths = [0, 1, 2, 3].map(i => { c.enter(`${i}`); return go.mock.lastCall![0][0]; });
    expect(paths).toEqual(['/finance/gst/gstr1', '/finance/masters/ledgers', '/finance/vouchers/purchase', '/finance/vouchers/journal']);
  });

  it('the line about GSTR-2B opens the reconciliation of the month', async () => {
    api.gstr3b = vi.fn(() => ok(DATA({ checks: [CHECK({ voucherId: null, voucherNo: null, text: 'The books take 15.00 GST that is not in GSTR-2B.', fix: 'gstr2b' })] })));
    const { fixture, c, router } = await create('?v=checks', { ...RIGHTS, gstr2b: { view: true } });
    expect(fixture.nativeElement.querySelector('table.chk .btn').textContent.trim()).toBe('Open GSTR-2B Reconciliation');
    const go = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    c.enter('0');
    expect(go.mock.lastCall).toEqual([['/finance/gst/gstr2b'], { queryParams: { g: '32AABCZ1234F1ZT', m: 202612 } }]);
  });

  it('print and Excel rows are those of the page', async () => {
    const { c } = await create();
    let doc = await c.printDoc();
    expect([doc.title, doc.subtitle]).toEqual(['GSTR-3B', 'December 2026 · 32AABCZ1234F1ZT']);
    const rows = (doc.blocks[1] as any).rows;
    expect([rows[0], rows[2].cells]).toEqual([{ cls: 'group', cells: ['3.1 Sales', '', '', '', '', '', ''] }, ['3.1 (c)', 'Nil rated', '500.00', ' ', ' ', ' ', ' ']]);
    c.setTab('pay');
    doc = await c.printDoc();
    expect((doc.blocks[1] as any).rows.at(-1).cells.slice(0, 3)).toEqual(['Total', '20,880.00', '50.00']);
    c.setTab('return'); c.openSection('oth');
    doc = await c.printDoc();
    expect(api.gstr3bDocuments.mock.lastCall[0].all).toBe(true);
    expect((doc.blocks[1] as any).rows).toHaveLength(3);
  });

  it('without the right the page is closed', async () => {
    const { fixture } = await create('', { gstr3b: { view: false } });
    expect(text(fixture, '.denied')).toContain('GSTR-3B');
    expect(api.gstr3b).not.toHaveBeenCalled();
  });
});
