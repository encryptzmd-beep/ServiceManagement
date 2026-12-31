import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { FinanceGstr2bComponent } from './finance-gstr2b-component';
import { apart, compareLines, contents, findRows, inTab, sectionsOf, stepMonth, totalsOf } from './gstr2b-rules';
import { smoney } from './gst-register-rules';

const F = (taxable: number, igst = 0, cgst = 0) => ({ taxable, igst, cgst, sgst: cgst, cess: 0 });
const D = (number: string, f: any, x: any = {}) => ({ key: `K|${number}`, ym: 202612, kind: 1, number, date: '2026-12-22T00:00:00', amount: 0, reverseCharge: false, creditAvailable: true, inMonth: true, ...f, ...x });
const B = (voucherId: number, number: string | null, f: any, x: any = {}) => ({ voucherId, voucherTypeId: 2, transferId: null, locationId: 1, branchName: 'Koratty', voucherNo: `PI/${voucherId}`, voucherDate: '2026-12-23T00:00:00', number, date: '2026-12-22T00:00:00', amount: 0, reverseCharge: false, credit: 2, inMonth: true, ...f, ...x });
const R = (key: string, state: number, doc: any, bill: any, x: any = {}) => ({ key, state, supplier: `Supplier ${key}`, gstin: '33AAACJ4521K1ZT', doc, bill, text: `See ${key}`, partyLedgerId: 38, decisionId: null, decisionKind: 0, reason: null, byName: null, decidedAt: null, ...x });
const ROWS = () => [R('a', 1, D('JEW/912', F(1000, 180)), B(9, 'JEW/912', F(1100, 198))), R('b', 2, D('65', F(500, 90)), B(18, '55', F(500, 90), { locationId: 2, branchName: 'Aluva' })), R('c', 3, D('MCS/884', F(200, 0, 18)), null),
  R('d', 4, null, B(16, 'JEW/955', F(300, 54))), R('e', 5, D('KES/1', F(100, 0, 9)), B(1, 'KES-1', F(100, 0, 9))), R('f', 6, null, B(3, 'X', F(50, 9)), { decisionId: 7, decisionKind: 3, reason: 'Files in January', byName: 'Nisha', decidedAt: '2026-12-31T10:00:00' }),
  R('g', 5, D('OLD/1', F(70, 0, 0), { ym: 202611, inMonth: false }), B(2, 'OLD/1', F(70, 0, 0)))];
const T = (documents: number, igst: number) => ({ documents, ...F(0, igst) });
const DATA = (x: any = {}) => ({
  gstins: [{ gstin: '32AABCZ1234F1ZT', state: 'Kerala', branches: ['Koratty', 'Aluva'] }, { gstin: '33AABCZ1234F1ZR', state: 'Tamil Nadu', branches: ['Coimbatore'] }], gstin: '32AABCZ1234F1ZT', locationId: 1, ym: 202612, later: false,
  file: { fileId: 4, ym: 202612, generatedOn: '2027-01-14T00:00:00', fileName: 'a.json', documents: 4, taxable: 1800, tax: 324, importedAt: '2026-12-31T10:00:00', importedByName: 'Nisha' },
  rows: ROWS(), inFile: T(4, 324), inBooks: T(6, 378), agreed: T(1, 18), toLookAt: 4, onlyListed: 0, ...x,
});
const PREVIEW = (x: any = {}) => ({ fileName: 'a.json', gstin: '32AABCZ1234F1ZT', state: 'Kerala', ym: 202612, generatedOn: '2027-01-14T00:00:00', invoices: 9, creditNotes: 1, debitNotes: 0, imports: 0, distributed: 0, taxable: 1000, tax: 180, importedBefore: null, notRead: [], ...x });

describe('GSTR-2B rules', () => {
  it('tabs, sections and totals', () => {
    expect([inTab(4, 'look'), inTab(5, 'look'), inTab(6, 'agreed'), inTab(8, 'agreed'), inTab(8, 'all')]).toEqual([true, false, true, false, true]);
    expect(sectionsOf(ROWS() as any, 'look').map(s => [s.state, s.rows.length])).toEqual([[1, 1], [2, 1], [3, 1], [4, 1]]);
    expect(sectionsOf(ROWS() as any, 'all', 3).flatMap(s => s.rows).length).toBe(3);
    const t = totalsOf(ROWS() as any);
    expect([t.doc.documents, t.doc.taxable, t.bill.documents, t.bill.taxable]).toEqual([4, 1800, 6, 2120]);      // the document of November is not in it
    expect(findRows(ROWS() as any, 'pi/16').map(r => r.key)).toEqual(['d']);
  });
  it('words and months', () => {
    expect(apart(T(1, 100), T(1, 150.5), smoney)).toBe('books have 50.50 more GST than GSTR-2B');
    expect(apart(T(1, 100), T(1, 50), smoney)).toContain('less');
    expect(apart(T(1, 100), T(1, 100), smoney)).toBe('the same GST on both sides');
    expect(contents(PREVIEW())).toBe('9 invoices, 1 credit note, 0 imports');
    expect([stepMonth(202612, 1), stepMonth(202601, -1), stepMonth(202611, 1)]).toEqual([202701, 202512, 202612]);
  });
  it('the two sides beside each other', () => {
    const l = compareLines(ROWS()[0] as any, smoney, d => d.slice(0, 10));
    expect(l.find(x => x.name === 'Taxable')).toEqual({ name: 'Taxable', doc: '1,000.00', bill: '1,100.00', diff: '100.00' });
    expect(l.at(-1)).toEqual({ name: 'Credit', doc: 'Available', bill: 'Taken', diff: '' });
    expect(compareLines(ROWS()[2] as any, smoney, d => d).every(x => x.diff === '')).toBe(true);
  });
});

describe('FinanceGstr2bComponent', () => {
  const ok = (data: any, message = '') => of({ success: true, message, data }), no = (message: string) => of({ success: false, message, data: null });
  const ALL = { gstr2b: { view: true, create: true, edit: true }, purchase: { view: true } };
  let api: any;
  const settle = async (f: any) => { await new Promise(r => setTimeout(r, 10)); f.detectChanges(); };
  const create = async (query = '', rights: any = ALL) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, ...rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [FinanceGstr2bComponent], providers: [provideRouter([{ path: '**', component: FinanceGstr2bComponent }]), { provide: FinanceService, useValue: api }] });
    const router = TestBed.inject(Router);
    await router.navigateByUrl(`/finance/gst/gstr2b${query}`);
    const fixture = TestBed.createComponent(FinanceGstr2bComponent);
    fixture.detectChanges();
    await settle(fixture);
    return { fixture, c: fixture.componentInstance, router, el: fixture.nativeElement as HTMLElement };
  };
  const text = (el: HTMLElement, sel: string) => el.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const button = (el: HTMLElement, sel: string, name: string) => Array.from(el.querySelectorAll<HTMLButtonElement>(`${sel} button`)).find(b => b.textContent!.trim().startsWith(name));
  const key = (k: string, x: any = {}) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...x }));

  beforeEach(() => { api = { gstr2b: vi.fn(() => ok(DATA())), gstr2bPreview: vi.fn(() => ok(PREVIEW())), gstr2bImport: vi.fn(() => ok(202612, 'Imported.')), gstr2bDecide: vi.fn(() => ok(1)), gstr2bUndo: vi.fn(() => ok(1)), gstr2bChoices: vi.fn(() => ok([{ voucherId: 16, voucherNo: 'PI/16', voucherDate: '2026-12-24', number: 'JEW/955', partyName: 'J', taxable: 300, tax: 54 }])) }; });

  it('what is to be looked at, under its headings, with its buttons', async () => {
    const { fixture, c, el } = await create();
    expect(api.gstr2b).toHaveBeenCalledWith(null, 0);
    expect(text(el, '.antabs .on')).toBe('To look at 4');
    expect(text(el, '.gpk')).toContain('books have 54.00 more GST than GSTR-2B');
    expect(Array.from(el.querySelectorAll('tr.sec')).map(x => x.textContent!.trim())).toHaveLength(4);
    expect(Array.from(el.querySelectorAll('tr.mo')).map(r => Array.from(r.querySelectorAll('button')).map(b => b.textContent!.trim()).join('|'))).toEqual(['Open the bill|Accept', 'Same bill|Open the bill', 'Enter the purchase|Not ours', 'Open the bill|Accept']);
    c.setTab('agreed'); fixture.detectChanges();
    expect(text(el, 'tr.tot')).toBe('Total agreed100.0018.00170.0018.00');
    expect(text(el, '.foot')).toContain('Grey: of another month');
    expect(el.textContent).toContain('Accepted by Nisha, 31-12-2026: Files in January');
    button(el, 'tr.mo', 'Undo')!.click(); await settle(fixture);
    expect(api.gstr2bUndo).toHaveBeenCalledWith('32AABCZ1234F1ZT', 7);
  });

  it('who may only look has no buttons that change', async () => {
    const { el, c } = await create('', { gstr2b: { view: true }, purchase: { view: true } });
    expect(button(el, '.g2bar', 'Import')).toBeUndefined();
    expect(Array.from(el.querySelectorAll('tr.mo button')).map(b => b.textContent!.trim())).toEqual(['Open the bill', 'Open the bill', 'Enter the purchase', 'Open the bill']);
    c.openImport(); expect(c.importing()).toBeNull();
    const none = await create('', {});
    expect(text(none.el, '.denied')).toContain('GSTR-2B Reconciliation');
  });

  it('Enter compares; accept needs a reason; the next row is chosen', async () => {
    const { fixture, c, el } = await create();
    key('Enter'); await settle(fixture);
    expect(text(el, '.cmpbox h3')).toBe('JEW/912 · Supplier a');
    button(el, '.cmpbox', 'Accept')!.click(); fixture.detectChanges();
    expect(text(el, '.cmpbox .hint')).toBe('Type the reason.');
    expect(api.gstr2bDecide).not.toHaveBeenCalled();
    c.reason.set('He will correct it'); button(el, '.cmpbox', 'Accept')!.click(); await settle(fixture);
    expect(api.gstr2bDecide.mock.calls[0][0]).toEqual({ gstin: '32AABCZ1234F1ZT', ym: 202612, kind: 3, docKey: 'K|JEW/912', voucherId: 9, reason: 'He will correct it' });
    expect([c.comparing(), c.cur()]).toEqual([null, 'b']);
    key('ArrowDown'); key('Enter'); await settle(fixture);
    expect(text(el, '.cmpbox select')).toContain('PI/16 · JEW/955');
    c.choice.set(16); c.matchChosen(c.comparing()!); await settle(fixture);
    expect(api.gstr2bDecide.mock.calls[1][0]).toMatchObject({ kind: 1, docKey: 'K|MCS/884', voucherId: 16 });
    api.gstr2bDecide = vi.fn(() => no('Load it again.'));
    c.compare(c.data()!.rows[0]); c.notSame(c.comparing()!); await settle(fixture);
    expect(text(el, '.cmpbox .hint')).toBe('Load it again.');
    key('Escape'); expect(c.comparing()).toBeNull();
  });

  it('same bill at once; not ours after a question', async () => {
    const { fixture, c, el } = await create();
    button(el, 'tr.mo', 'Same bill')!.click(); await settle(fixture);
    expect(api.gstr2bDecide.mock.calls[0][0]).toMatchObject({ kind: 1, docKey: 'K|65', voucherId: 18 });
    const ask = vi.spyOn(TestBed.inject(DialogService), 'confirm').mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    c.reason.set('Typed for another row');
    await c.notOurs(c.data()!.rows[2]); expect(api.gstr2bDecide).toHaveBeenCalledTimes(1);
    await c.notOurs(c.data()!.rows[2]); expect(ask).toHaveBeenCalledTimes(2);
    expect(api.gstr2bDecide.mock.calls[1][0]).toEqual({ gstin: '32AABCZ1234F1ZT', ym: 202612, kind: 4, docKey: 'K|MCS/884', voucherId: null, reason: null });
  });

  it('import: what is in the file first, then saved; a refusal is shown', async () => {
    api.gstr2b = vi.fn(() => ok(DATA({ file: null, rows: [], ym: 202611, inFile: T(0, 0), inBooks: T(0, 0), toLookAt: 0 })));
    const { fixture, c, el } = await create();
    expect(text(el, '.g2none')).toContain('GSTR-2B of November 2026 is not imported.');
    expect(c.canPrint()).toBe(false);
    key('i', { altKey: true }); fixture.detectChanges();
    const file = new File(['{"data":1}'], 'a.json');
    api.gstr2bPreview = vi.fn(() => no('This is not a GSTR-2B file'));
    await c.choose([file]); fixture.detectChanges();
    expect(text(el, '.sb .hint')).toContain('not a GSTR-2B');
    api.gstr2bPreview = vi.fn(() => ok(PREVIEW({ importedBefore: '2027-01-12T00:00:00', notRead: ['newthing'] })));
    await c.choose([file]); fixture.detectChanges();
    expect(api.gstr2bPreview.mock.calls[0][0]).toEqual({ gstin: '32AABCZ1234F1ZT', files: [{ name: 'a.json', content: '{"data":1}' }] });
    expect(text(el, '.sb')).toContain('9 invoices, 1 credit note');
    expect(Array.from(el.querySelectorAll('.g2note')).map(n => n.textContent!.trim().slice(0, 30))).toEqual(['December 2026 was imported bef', 'The page is on November 2026; ', 'Not read from the file: newthi']);
    await c.saveImport(); await settle(fixture);
    expect(api.gstr2b.mock.calls.at(-1)).toEqual(['32AABCZ1234F1ZT', 202612]);
    expect(c.importing()).toBeNull();
    const big = { name: 'b.json', size: 21_000_000 } as File;
    c.openImport(); await c.choose([big]);
    expect(c.importing()!.problem).toContain('20 MB');
  });

  it('to the vouchers and back', async () => {
    const { c, router } = await create('?v=all');
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    c.openBill(c.data()!.rows[0]);
    expect(nav.mock.calls[0][0]).toEqual(['/finance/vouchers/purchase']);
    expect(nav.mock.calls[0][1]!.queryParams).toMatchObject({ open: 9, backName: 'GSTR-2B Reconciliation' });
    expect(nav.mock.calls[0][1]!.queryParams!['back']).toContain('row=a');
    c.openBill(c.data()!.rows[1]);                                                 // a bill of Aluva
    expect(nav).toHaveBeenCalledTimes(1);
    c.enterBill(c.data()!.rows[2]);
    expect(nav.mock.calls[1][1]!.queryParams).toMatchObject({ open: 'new', party: 38, ref: 'MCS/884', refDate: '2026-12-22' });
  });

  it('print has the sections and the totals', async () => {
    const { c } = await create('?v=all');
    const doc = await c.printDoc(), table = doc.blocks.find(b => b.kind === 'table') as any;
    expect(doc.title).toBe('GSTR-2B Reconciliation: All');
    expect(table.rows.filter((r: any) => r.cls === 'group')).toHaveLength(6);
    expect(table.rows.at(-1).cells).toEqual(['Total', '', '', '', '1,800.00', '324.00', '', '', '2,120.00', '369.00', '']);
  });
});
