import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { newTemplate } from './bank-statement-rules';
import { FinanceBankRecComponent } from './finance-bank-rec-component';
import { FinanceBankTemplatesComponent } from './finance-bank-templates-component';

const E = (id: number, x: any = {}) => ({ key: `v:${id}`, voucherId: id, oldEntryId: 0, voucherTypeId: 4, voucherNo: `PV/${id}`, date: '2026-12-01T00:00:00', locationId: 1, branchName: 'Koratty', party: `Party ${id}`, refType: 1, refNo: '000231', paid: 100, received: 0, clearDate: null, ...x });
const L = (lineId: number, x: any = {}) => ({ lineId, date: '2026-12-08T00:00:00', text: `LINE ${lineId}`, refNo: null, withdrawn: 590, deposited: 0, perhaps: null, others: 0, ...x });
const BANKS = [{ ledgerId: 28, name: 'Federal Bank', accountNo: '10020034567', templateId: 3 }, { ledgerId: 42, name: 'State Bank', accountNo: null, templateId: null }];
const DATA = (x: any = {}) => ({ banks: BANKS, ledgerId: 28, locationId: 1, to: '2026-12-31T00:00:00', booksStart: '2026-04-01T00:00:00', bookBalance: 1000, paidCount: 2, paid: 105, receivedCount: 1, received: 250, ahead: 0, shouldBe: 855, bankBalance: 265, bankDate: '2026-12-30T00:00:00', lastLine: '2026-12-30T00:00:00',
  difference: -590, linesNet: -690, notExplained: 100, sure: 0, entries: [E(1), E(2, { voucherTypeId: 3, voucherNo: 'RV/2', paid: 0, received: 250, locationId: 2, branchName: 'Aluva' }), E(0, { key: 'o:9', oldEntryId: 9, voucherNo: null, party: 'Paul Mathew', paid: 5 })], entryCount: 3, aheadEntries: [],
  lines: [L(7), L(8, { withdrawn: 100, perhaps: E(1), others: 1 })], lineCount: 2, ...x });
const TEMPLATE = { ...newTemplate(), templateId: 3, name: 'Federal Bank', colDate: 'Date', colText: 'Particulars', colOut: 'Withdrawals', colIn: 'Deposits', accounts: [28] };
const CSV = () => [new File(['Date,Particulars,Withdrawals,Deposits\n01-12-2026,CHARGES,5,\n02-12-2026,CASH,,20'], 'dec.csv')];

const ok = (data: any, message = '') => of({ success: true, message, data }), no = (message: string) => of({ success: false, message, data: null });
const ALL = { bankRec: { view: true, create: true, edit: true }, payment: { view: true, create: true }, receipt: { view: true, create: true }, contra: { view: true } };
let api: any;
const settle = async (f: any, ms = 15) => { await new Promise(r => setTimeout(r, ms)); f.detectChanges(); };
const create = async (type: any, url: string, rights: any = ALL) => {
  api.me = () => ok({ userId: 1, isOwner: false, enabled: true, ...rights });
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ imports: [type], providers: [provideRouter([{ path: '**', component: type }]), { provide: FinanceService, useValue: api }] });
  const router = TestBed.inject(Router);
  await router.navigateByUrl(url);
  const fixture = TestBed.createComponent<any>(type);
  fixture.detectChanges();
  await settle(fixture);
  const go = vi.spyOn(router, 'navigate').mockResolvedValue(true);
  return { fixture, c: fixture.componentInstance as any, go, el: fixture.nativeElement as HTMLElement };
};
const page = (query = '', rights?: any) => create(FinanceBankRecComponent, `/finance/banking/reconciliation${query}`, rights);
const text = (el: HTMLElement, sel: string) => el.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const button = (el: HTMLElement, sel: string, name: string) => Array.from(el.querySelectorAll<HTMLButtonElement>(`${sel} button`)).find(b => b.textContent!.trim().startsWith(name));
const key = (k: string, x: any = {}) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...x }));

beforeEach(() => {
  api = { bankRec: vi.fn(() => ok(DATA())), bankRecCleared: vi.fn(() => ok({ total: 1, rows: [{ ...E(5), matchId: 11, clearDate: '2026-12-09', how: 2, byName: 'Nisha', lineText: 'CHQ' }] })), bankRecChoices: vi.fn(() => ok([E(1), E(3, { paid: 490 }), E(4, { paid: 90 })])),
    bankStatements: vi.fn(() => ok([{ statementId: 6, fileName: 'nov.csv', fromDate: '2026-11-01', toDate: '2026-11-30', lines: 9, matched: 4, byName: 'Nisha' }])), bankTemplates: vi.fn(() => ok({ banks: BANKS, templates: [TEMPLATE] })), bankImportPreview: vi.fn(() => ok({ from: '2026-12-01', to: '2026-12-02', lines: 2, before: 0 })),
    bankImport: vi.fn(() => ok({ lines: 2, matched: 1, to: '2026-12-02T00:00:00' })) };
  for (const m of ['bankRecClear', 'bankRecClearOlder', 'bankRecSame', 'bankRecMatch', 'bankRecUndo', 'bankRecOldSave', 'bankRecOldRemove', 'bankImportTakeBack', 'bankTemplateSave', 'bankTemplateRemove']) api[m] = vi.fn(() => ok(3));
});

describe('FinanceBankRecComponent', () => {
  it('what is not cleared, the balances and what is not explained', async () => {
    const { el } = await page('?b=28&d=2026-12-31');
    expect(api.bankRec).toHaveBeenCalledWith(28, '2026-12-31');
    expect(text(el, '.gpk')).toContain('590.00 less: 2 lines to look at, 100.00 not explained');
    expect(text(el, '.bn')).toContain('100.00 is not explained');
    expect(el.querySelectorAll('tr.mo .cd')).toHaveLength(3);
    expect(text(el, 'tr.tot')).toBe('Not cleared105.00250.00');
    expect(api.bankRecMatch).not.toHaveBeenCalled();
  });
  it('a date typed is saved; Space gives the same date to the next', async () => {
    const { fixture, c, el } = await page();
    const box = el.querySelector<HTMLInputElement>('tr.mo .cd')!;
    box.value = '0202-12-08'; box.dispatchEvent(new Event('change')); await settle(fixture);
    expect(api.bankRecClear).not.toHaveBeenCalled();                                    // the year is still typed
    box.value = '2026-12-08'; box.dispatchEvent(new Event('change')); await settle(fixture);
    expect(api.bankRecClear).toHaveBeenLastCalledWith(28, 'v:1', '2026-12-08');
    expect(c.cur()).toBe('v:2');
    key(' '); await settle(fixture);
    expect(api.bankRecClear).toHaveBeenLastCalledWith(28, 'v:2', '2026-12-08');
    api.bankRecClear = vi.fn(() => no('Too early.')); box.value = '2026-01-01'; box.dispatchEvent(new Event('change')); await settle(fixture);
    expect(box.value).toBe('');
  });
  it('lines and entries with the same number are matched when the page opens, by who may edit', async () => {
    api.bankRec = vi.fn().mockReturnValueOnce(ok(DATA({ sure: 2 }))).mockReturnValue(ok(DATA()));
    await page();
    expect(api.bankRecMatch).toHaveBeenCalledTimes(1);
    expect(api.bankRec).toHaveBeenCalledTimes(2);
    api.bankRec = vi.fn(() => ok(DATA({ sure: 2 })));
    await page('', { bankRec: { view: true } });
    expect(api.bankRecMatch).toHaveBeenCalledTimes(1);
  });
  it('the lines of the statement: Same, choose several, enter the payment', async () => {
    const { fixture, c, el, go } = await page('?v=lines');
    expect(Array.from(el.querySelectorAll('tr.mo')).map(r => Array.from(r.querySelectorAll('button')).map(b => b.textContent!.trim()).join('|'))).toEqual(['Same|Choose', 'Enter the payment|Choose']);
    button(el, 'tr.mo', 'Same')!.click(); await settle(fixture);
    expect(api.bankRecSame).toHaveBeenLastCalledWith(28, 8, ['v:1']);
    c.openChoose(DATA().lines[0]); await settle(fixture);
    c.togglePick('v:3'); fixture.detectChanges();
    expect(text(el, '.sumr')).toContain('100.00 apart from the statement');
    expect(button(el, '.ch', 'Same')!.disabled).toBe(true);
    c.togglePick('v:1'); fixture.detectChanges();
    expect(text(el, '.sumr')).toContain('Same as the statement');
    button(el, '.ch', 'Same')!.click(); await settle(fixture);
    expect(api.bankRecSame).toHaveBeenLastCalledWith(28, 7, ['v:3', 'v:1']);
    expect(c.choosing()).toBeNull();
    c.enter(DATA().lines[0]);
    const [path, extras] = go.mock.calls.at(-1)! as any;
    expect(path).toEqual(['/finance/vouchers/payment']);
    expect(extras.queryParams).toMatchObject({ open: 'new', ledger: 28, date: '2026-12-08', amount: '590.00', side: 'C', narr: 'LINE 7', backName: 'Bank Reconciliation' });
    expect(extras.queryParams.back).toContain('line=7');
    go.mockClear(); c.enter(DATA().lines[0], true);                                     // no Create on Contra
    expect(go).not.toHaveBeenCalled();
  });
  it('back from the voucher that was entered for a line: they are matched', async () => {
    api.bankRecChoices = vi.fn(() => ok([E(12, { paid: 590 })]));
    await page('?v=lines&line=7&mark=12');
    expect(api.bankRecSame).toHaveBeenCalledWith(28, 7, ['v:12']);
    api.bankRecSame.mockClear(); api.bankRecChoices = vi.fn(() => ok([E(12, { paid: 500 })]));
    await page('?v=lines&line=7&mark=12');                                              // another amount
    expect(api.bankRecSame).not.toHaveBeenCalled();
  });
  it('a file is read with the template of the account and imported; the import can be taken back', async () => {
    const { fixture, c, el } = await page();
    await c.openImport(); await settle(fixture);
    expect(text(el, '.fls')).toContain('nov.csv');
    const print = vi.spyOn(c, 'onPrint'); key('p', { altKey: true }); expect(print).not.toHaveBeenCalled();      // the page behind a box waits
    expect(el.querySelector('.tb.ribbon')).not.toBeNull();
    await c.choose(CSV()); await settle(fixture);
    expect(api.bankImportPreview.mock.calls[0][0]).toMatchObject({ ledgerId: 28, templateId: 3, fileName: 'dec.csv', lines: [{ date: '2026-12-01', withdrawn: 5 }, { date: '2026-12-02', deposited: 20 }] });
    button(el, '.im', 'Import 2 lines')!.click(); await settle(fixture);
    expect([api.bankImport.mock.calls.length, c.importing(), c.tab()]).toEqual([1, null, 'lines']);
    vi.spyOn(TestBed.inject(DialogService), 'confirm').mockResolvedValue(true);
    await c.openImport(); await settle(fixture);
    button(el, '.fls', 'Take back')!.click(); await settle(fixture);
    expect(api.bankImportTakeBack).toHaveBeenCalledWith(28, 6);
  });
  it('the file of another bank, and an account without a template', async () => {
    const { fixture, c, el } = await page();
    await c.openImport(); await c.choose([new File(['a,b,c\n1,2,3'], 'x.csv')]); await settle(fixture);
    expect(text(el, '.im .hint.e')).toContain('the file of another bank');
    expect(button(el, '.im', 'Import 2')).toBeUndefined();
    api.bankTemplates = vi.fn(() => ok({ banks: BANKS, templates: [] }));
    await c.openImport(); await c.choose(CSV()); await settle(fixture);
    button(el, '.im', 'New template from this file')!.click(); await settle(fixture);
    expect(el.querySelector<HTMLSelectElement>('[name=colOut]')!.value).toBe('Withdrawals');
    expect(text(el, '.hint.ok')).toContain('2 lines read');
    expect(Array.from(el.querySelectorAll<HTMLInputElement>('.tf .acc input')).map(x => x.checked)).toEqual([true, false]);      // the account that is imported
  });
  it('an entry from before the books, older entries together, undo', async () => {
    const { fixture, c, el } = await page();
    c.openOld(); fixture.detectChanges(); await c.saveOld();
    expect(c.formError()).toBe('Enter the date.');
    c.setOld({ date: '2026-03-28', party: 'Paul Mathew', refNo: '000199', amount: '1,500' }); await c.saveOld();
    expect(api.bankRecOldSave).toHaveBeenCalledWith({ ledgerId: 28, date: '2026-03-28', received: false, party: 'Paul Mathew', refNo: '000199', amount: 1500 });
    c.openOlder(); await c.setUpTo('2026-11-30'); await settle(fixture);
    expect(api.bankRecClearOlder).toHaveBeenLastCalledWith(28, '2026-11-30', null);
    button(el, '.sb', 'Clear 3 entries')!.click(); await settle(fixture);
    expect(api.bankRecClearOlder).toHaveBeenLastCalledWith(28, '2026-11-30', 3);
    c.setTab('cleared'); await settle(fixture);
    expect(text(el, 'tr.mo')).toContain('statement, by number');
    button(el, 'tr.mo', 'Undo')!.click(); await settle(fixture);
    expect(api.bankRecUndo).toHaveBeenCalledWith(28, 11);
  });
  it('a voucher of another branch is not opened, one of this branch is', async () => {
    const { c, go } = await page();
    c.openEntry(DATA().entries[1], 'v:2'); expect(go).not.toHaveBeenCalled();
    c.openEntry(DATA().entries[0], 'v:1');
    expect(go.mock.calls[0]).toMatchObject([['/finance/vouchers/payment'], { queryParams: { open: 1 } }]);
  });
  it('who may only look changes nothing; without View there is no page; a refusal is shown', async () => {
    const { el, c, fixture } = await page('', { bankRec: { view: true } });
    expect(el.querySelector('.cd, .fb, .g2bar .navy')).toBeNull();
    c.setTab('lines'); fixture.detectChanges();
    expect(el.querySelectorAll('tr.mo button')).toHaveLength(0);
    await c.openImport(); expect(c.importing()).toBeNull();
    expect(text((await page('', {})).el, '.denied')).toContain('Bank Reconciliation');
    api.bankRec = vi.fn(() => no('Federal Bank is also used in Aluva.'));
    expect(text((await page()).el, '.ref')).toContain('also used in Aluva');
  });
  it('the print has the statement from the books to the bank', async () => {
    const { c } = await page();
    const doc = await c.printDoc();
    expect(doc.title).toBe('Bank Reconciliation Statement');
    expect(doc.blocks[0].rows.map((r: any) => r.cells[1])).toContain('855.00');
    expect(doc.blocks.slice(1).map((b: any) => b.heading)).toEqual(['Not cleared (3)', 'In the statement, not in the books or not matched (2)']);
  });
});

describe('FinanceBankTemplatesComponent', () => {
  const list = (rights?: any) => create(FinanceBankTemplatesComponent, '/finance/banking/templates?b=28', rights);
  it('the templates, and the accounts that use them; copy, edit, delete', async () => {
    const { fixture, c, el, go } = await list();
    expect(text(el, 'tr.mo')).toContain('Withdrawn and Deposited apartDay, month, year (31-12-2026)Federal Bank');
    button(el, 'tr.mo', 'Copy')!.click(); fixture.detectChanges();
    expect(c.form().template).toMatchObject({ templateId: 0, name: 'Federal Bank (copy)', accounts: [] });
    button(el, '.tf', 'Save')!.click(); await settle(fixture);
    expect(api.bankTemplateSave.mock.calls[0][0]).toMatchObject({ templateId: 0, colOut: 'Withdrawals' });
    expect(c.form()).toBeNull();
    key('Enter'); expect(c.form().template.templateId).toBe(3);
    fixture.detectChanges(); key('Escape'); expect(c.form()).toBeNull(); fixture.detectChanges();
    vi.spyOn(TestBed.inject(DialogService), 'confirm').mockResolvedValue(true);
    button(el, 'tr.mo', 'Delete')!.click(); await settle(fixture);
    expect(api.bankTemplateRemove).toHaveBeenCalledWith(3);
    key('Escape'); expect(go).toHaveBeenCalledWith(['/finance/banking/reconciliation'], { queryParams: { b: '28' } });
  });
  it('a new one needs a name and its columns; who may only look has no buttons', async () => {
    const { fixture, c, el } = await list();
    c.add(); fixture.detectChanges();
    button(el, '.tf', 'Save')!.click(); fixture.detectChanges();
    expect(text(el, '.tf .hint.e')).toBe('Enter a name for the template.');
    expect(api.bankTemplateSave).not.toHaveBeenCalled();
    const v = await list({ bankRec: { view: true } });
    expect(v.el.querySelectorAll('tr.mo button')).toHaveLength(0);
    v.c.add(); expect(v.c.form()).toBeNull();
  });
});
