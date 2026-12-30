import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { FinanceGstr1Component } from './finance-gstr1-component';
import { checkText, docTarget, monthOf, monthValue, periodName, shippingProblem, stepMonth } from './gstr1-rules';

const F = (taxable: number, igst = 0, cgst = 0, sgst = 0) => ({ taxable, igst, cgst, sgst, cess: 0 });
const S = (id: string, table: string, name: string, documents: number, f: any) => ({ id, table, name, hint: '', documents, ...f });
const CHECK = (x: any) => ({ mustCorrect: false, voucherId: 4, voucherTypeId: 1, transferId: null, voucherNo: 'SI/4', voucherDate: '2026-12-05T00:00:00', partyName: 'Green Valley Builders', partyLedgerId: 41, itemId: null, locationId: 1, branchName: 'Koratty', text: '', fix: null, ...x });
const CHECKS = [CHECK({ mustCorrect: true, text: 'Registered customer without a GSTIN.', fix: 'ledger' }), CHECK({ voucherId: 9, voucherNo: 'SI/9', text: 'Export without a shipping bill.', fix: 'shipping' }), CHECK({ voucherId: null, voucherNo: null, partyName: null, text: 'HSN of 4 digits' })];
const DATA = (x: any = {}) => ({
  gstins: [{ gstin: '32AABCZ1234F1ZT', state: 'Kerala', branches: ['Koratty', 'Aluva'] }, { gstin: '33AABCZ1234F1ZR', state: 'Tamil Nadu', branches: ['Coimbatore'] }],
  gstin: '32AABCZ1234F1ZT', locationId: 1, ym: 202612, quarter: false, from: '2026-12-01T00:00:00', to: '2026-12-31T00:00:00',
  sections: [S('b2b', '4A', 'B2B: registered customers', 2, F(66000, 0, 5940, 5940)), S('exp', '6A', 'Exports', 1, F(90000)), S('cdnr', '9B', 'Credit notes: registered', 1, F(-15000, 0, -1350, -1350))],
  total: S('', '', 'Total', 4, F(141000, 0, 4590, 4590)), salesTaxable: 105000, branchTaxable: 36000, branchDocuments: 1, checks: [], shippingBills: [{ voucherId: 9, voucherNo: 'SI/9', portCode: 'INCOK1', billNo: '4471902', billDate: '2026-12-18T00:00:00' }],
  hsn: [{ registered: true, hsnCode: '84151010', description: 'Split AC', uqc: 'NOS', qty: 9, rate: 18, ...F(51000) }, { registered: false, hsnCode: '998719', description: 'Repair', uqc: 'NA', qty: 0, rate: 18, ...F(90000) }],
  issued: [{ docNum: 1, name: 'Invoices for outward supply', locationId: 1, branchName: 'Koratty', seriesName: 'Main', fromNo: 'SI/1', toNo: 'SI/9', total: 9, cancelled: 2, issued: 7 }], ...x,
});
const DOC = (x: any) => ({ voucherId: 1, voucherTypeId: 1, kind: 1, transferId: null, locationId: 1, branchName: 'Koratty', voucherNo: 'SI/1', voucherDate: '2026-12-02T00:00:00', partyName: 'Joseph Textiles', gstin: '32AAKCJ4821M1Z6', placeOfSupply: '32', rate: 18, note: null, amount: 49560, ...F(42000, 0, 3780, 3780), ...x });
const DOCS = { section: DATA().sections[0], rows: [DOC({}), DOC({ voucherId: 2, voucherNo: 'AL/2', locationId: 2, branchName: 'Aluva' }), DOC({ voucherId: 7, voucherNo: 'BTO/6', kind: 3, voucherTypeId: 15, transferId: 7, partyName: 'Coimbatore' })], count: 5, total: F(66000, 0, 5940, 5940) };

describe('GSTR-1 rules', () => {
  it('months and quarters', () => {
    expect([stepMonth(202612, 1, false), stepMonth(202701, -1, false), stepMonth(202612, 1, true), stepMonth(202602, -1, true)]).toEqual([202701, 202612, 202703, 202511]);
    expect([periodName(202612, false), periodName(202611, true)]).toEqual(['December 2026', 'October – December 2026']);
    expect([monthValue(202603), monthOf('2026-03'), monthOf('')]).toEqual(['2026-03', 202603, 0]);
  });
  it('checks, the page of a document, a shipping bill', () => {
    expect([checkText(CHECKS as any), checkText([])]).toEqual(['1 to correct, 2 to look at', 'All right']);
    expect(docTarget({ voucherId: 9, voucherTypeId: 16, transferId: 7 })).toMatchObject({ path: '/finance/inventory/branch-transfer', id: 7 });
    expect(docTarget({ voucherId: 6, voucherTypeId: 7, transferId: null })).toMatchObject({ path: '/finance/vouchers/sales-return', id: 6 });
    expect(shippingProblem({ portCode: '', billNo: '', billDate: '' })).toBe('');
    expect(shippingProblem({ portCode: 'incok1', billNo: '4471902', billDate: '2026-12-18' })).toBe('');
    for (const bad of [{ portCode: 'COK', billNo: '4471902', billDate: '2026-12-18' }, { portCode: 'INCOK1', billNo: '12', billDate: '2026-12-18' }, { portCode: 'INCOK1', billNo: '4471902', billDate: '' }]) expect(shippingProblem(bad)).not.toBe('');
  });
});

describe('FinanceGstr1Component', () => {
  const ok = (data: any, message = '') => of({ success: true, message, data });
  const RIGHTS = { gstr1: { view: true, edit: true }, salesInvoice: { view: true }, branchTransfer: { view: true }, ledgers: { view: true } };
  let api: any;
  const settle = async (f: any) => { await new Promise(r => setTimeout(r, 10)); f.detectChanges(); };
  const create = async (query = '', rights: any = RIGHTS) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, ...rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [FinanceGstr1Component], providers: [provideRouter([{ path: '**', component: FinanceGstr1Component }]), { provide: FinanceService, useValue: api }] });
    const router = TestBed.inject(Router);
    await router.navigateByUrl(`/finance/gst/gstr1${query}`);
    const fixture = TestBed.createComponent(FinanceGstr1Component);
    fixture.detectChanges();
    await settle(fixture);
    return { fixture, c: fixture.componentInstance, router };
  };
  const text = (f: any, sel: string) => (f.nativeElement.querySelector(sel) as HTMLElement | null)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const key = (k: string, x: any = {}) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...x }));

  beforeEach(() => {
    api = { gstr1: vi.fn(() => ok(DATA())), gstr1Documents: vi.fn(() => ok(DOCS)), gstr1File: vi.fn(() => ok({ fileName: 'GSTR1_32AABCZ1234F1ZT_122026.json', json: '{}' })), saveShippingBill: vi.fn(() => ok(9, 'Saved')) };
  });

  it('the return of the month: tables, total, branches; minus is not red', async () => {
    const { fixture } = await create();
    expect(api.gstr1.mock.calls[0][0]).toMatchObject({ gstin: null, ym: null });
    expect(text(fixture, '.g1bar')).toContain('Branches: Koratty, Aluva');
    expect(text(fixture, '.gpk')).toContain('GST9,180.00');
    expect(text(fixture, '.gpk')).toContain('Ready');
    expect(fixture.nativeElement.querySelectorAll('tr.mo')).toHaveLength(3);
    expect(text(fixture, 'tr.tot')).toBe('Total41,41,000.00—4,590.004,590.00—');
    expect(text(fixture, '.foot')).toContain('In the Sales Registers 1,05,000.00, tax invoices between branches 36,000.00 (1)');
    expect(fixture.nativeElement.querySelector('.must, .loss, .bad')).toBeNull();
  });

  it('Enter opens the documents, Enter again the document with a way back; a document of another branch does not open here', async () => {
    const { fixture, c, router } = await create();
    key('Enter');
    await settle(fixture);
    expect(api.gstr1Documents.mock.lastCall[0]).toMatchObject({ gstin: '32AABCZ1234F1ZT', ym: 202612, section: 'b2b', skip: 0 });
    expect(text(fixture, 'table.st')).toContain('CoimbatoreBranch transfer');
    expect(text(fixture, '.more')).toBe('Show more (3 of 5)');
    const go = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    key('Enter');
    expect(go.mock.lastCall![0]).toEqual(['/finance/vouchers/sales-invoice']);
    expect((go.mock.lastCall![1] as any).queryParams).toMatchObject({ open: 1, backName: 'GSTR-1' });
    expect((go.mock.lastCall![1] as any).queryParams.back).toContain('s=b2b');
    go.mockClear();
    key('ArrowDown'); key('Enter');
    expect(go).not.toHaveBeenCalled();
    key('ArrowDown'); key('Enter');
    expect(go.mock.lastCall![0]).toEqual(['/finance/inventory/branch-transfer']);
    c.loadDocs(true);
    expect(api.gstr1Documents.mock.lastCall[0].skip).toBe(3);
    key('Escape');
    await settle(fixture);
    expect(c.level()).toBe('return');
    expect(c.cur()).toBe('b2b');
  });

  it('something to correct: no file, the checks open; each check opens what corrects it', async () => {
    api.gstr1 = vi.fn(() => ok(DATA({ checks: CHECKS })));
    const { fixture, c, router } = await create();
    expect(text(fixture, '.must')).toContain('1 thing to correct before the JSON file. SI/4: Registered customer without a GSTIN.');
    key('j', { altKey: true });
    await settle(fixture);
    expect(api.gstr1File).not.toHaveBeenCalled();
    expect(c.level()).toBe('checks');
    expect([...fixture.nativeElement.querySelectorAll('table.chk .btn')].map((b: any) => b.textContent.trim())).toEqual(['Open the ledger', 'Shipping bill']);
    const go = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    key('Enter');
    expect(go.mock.lastCall).toEqual([['/finance/masters/ledgers'], { queryParams: { open: 41 } }]);
  });

  it('the file comes when nothing is to be corrected', async () => {
    const { c } = await create();
    const url = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x'), click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    c.onJson();
    expect(url).toHaveBeenCalledTimes(1);
    expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('GSTR1_32AABCZ1234F1ZT_122026.json');
    url.mockRestore(); click.mockRestore();
  });

  it('a shipping bill is typed, checked and saved; not without Edit', async () => {
    api.gstr1 = vi.fn(() => ok(DATA({ checks: CHECKS })));
    const { fixture, c } = await create('?v=checks');
    c.openBill(9, 'SI/9');
    fixture.detectChanges();
    expect((fixture.nativeElement.querySelector('input[name=billDate]') as HTMLInputElement).value).toBe('2026-12-18');
    c.setBill('billNo', '12'); c.saveBill();
    expect(api.saveShippingBill).not.toHaveBeenCalled();
    expect(c.billError()).toContain('3 to 7 digits');
    c.setBill('billNo', '4471903'); c.saveBill();
    expect(api.saveShippingBill).toHaveBeenCalledWith({ voucherId: 9, portCode: 'INCOK1', billNo: '4471903', billDate: '2026-12-18' });
    expect(api.gstr1).toHaveBeenCalledTimes(2);
    const { fixture: f2, c: c2 } = await create('?v=checks', { ...RIGHTS, gstr1: { view: true, edit: false } });
    expect(f2.nativeElement.querySelectorAll('table.chk .btn')).toHaveLength(1);
    c2.openBill(9, 'SI/9');
    expect(c2.bill()).toBeNull();
  });

  it('the address keeps the GSTIN, month, quarter and table; another month loads again', async () => {
    api.gstr1 = vi.fn((q: any) => ok(DATA({ ym: q.ym, quarter: !!q.quarter })));
    const { c, router } = await create('?g=32AABCZ1234F1ZT&m=202612&q=1&s=b2b&row=2-18-');
    expect(api.gstr1.mock.calls[0][0]).toEqual({ gstin: '32AABCZ1234F1ZT', ym: 202612, quarter: true });
    expect(c.cur()).toBe('2-18-');
    expect((await create('?g=32AABCZ1234F1ZT&m=202612&s=b2b&row=7')).c.cur()).toBe('7-18-');   // as the Back button of a voucher gives it
    c.up(); c.step(-1);
    expect(api.gstr1.mock.lastCall[0].ym).toBe(202609);
    c.setMonth('2026-11'); c.setQuarter(false);
    expect(api.gstr1.mock.lastCall[0]).toMatchObject({ ym: 202611, quarter: undefined });
    expect(router.url).toContain('g=32AABCZ1234F1ZT');
  });

  it('HSN and documents issued; print and Excel rows are those of the page, all of them', async () => {
    const { fixture, c } = await create('?v=hsn');
    expect(text(fixture, 'table.st')).toContain('Table 12: to others (B2C)998719RepairNA—18%');
    c.setTab('issued');
    fixture.detectChanges();
    expect(text(fixture, 'table.st tbody')).toBe('Invoices for outward supplyKoratty · MainSI/1SI/9927');
    c.setTab('return');
    let doc = await c.printDoc();
    expect([doc.title, doc.subtitle]).toEqual(['GSTR-1', 'December 2026 · 32AABCZ1234F1ZT']);
    expect((doc.blocks[1] as any).rows.at(-1).cells).toEqual(['', 'Total', '4', '1,41,000.00', '—', '4,590.00', '4,590.00', '—']);
    c.openSection('b2b');
    doc = await c.printDoc();
    expect(api.gstr1Documents.mock.lastCall[0].all).toBe(true);
    expect((doc.blocks[1] as any).rows).toHaveLength(4);
  });

  it('why there is no return is said; without the right the page is closed', async () => {
    api.gstr1 = vi.fn(() => of({ success: false, message: 'This return also has the documents of Aluva, a branch you cannot open.', data: null }));
    const { fixture } = await create();
    expect(text(fixture, '.ref')).toContain('Aluva, a branch you cannot open');
    const { fixture: f } = await create('', { gstr1: { view: false } });
    expect(text(f, '.denied')).toContain('GSTR-1');
  });
});
