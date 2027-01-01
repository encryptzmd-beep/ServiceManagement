import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { FinanceGstFiledComponent } from './finance-gst-filed-component';
import { GstFiledStripComponent } from './gst-filed-strip-component';
import { cellOf, firstOpen, fyName, markProblem, reportMonths, totals, whatName } from './gst-filed-rules';

const MARK = (type: number, x: any = {}) => ({ filedId: 10 + type, returnType: type, fromDate: '2026-11-01T00:00:00', toDate: '2026-11-30T00:00:00', isQuarter: false, filedOn: '2026-12-11T00:00:00', arn: 'AA3212260098231', note: null, documents: 2, taxable: 3000, tax: 540, credit: type === 3 ? 180 : null, cash: type === 3 ? 360 : null, markedAt: '2026-12-11T10:00:00', markedByName: 'Nisha Varghese', touched: false, changes: 0, ...x });
const PERIOD = (m: number, x: any = {}) => ({ ym: 202600 + m, from: `2026-${m}-01T00:00:00`, to: `2026-${m}-30T00:00:00`, over: true, due1: '2020-01-11T00:00:00', due3: '2099-01-20T00:00:00', gstr1: null, gstr3b: null, ...x });
const CHANGE = (x: any = {}) => ({ key: '11,13:884', returns: [1, 3], fromDate: '2026-11-01T00:00:00', toDate: '2026-11-30T00:00:00', isQuarter: false, voucherId: 884, voucherTypeId: 1, transferId: null, locationId: 1, branchName: 'Koratty', voucherNo: 'SI/131', voucherDate: '2026-11-18T00:00:00', partyName: 'Joseph Textiles', what: 2, cancelled: false, text: 'Taxable 42,000.00, now 45,000.00.', taxable: 3000, tax: 540, purchase: false, goes: 'GSTR-1 of a later month: amended (9A), and its GSTR-3B.', byName: 'Anil Kumar', at: '2026-12-22T11:20:00', reportedYm: null, note: null, canUndo: false, ...x });
const YEAR = (x: any = {}) => ({
  gstins: [{ gstin: '32AABCZ1234F1ZT', state: 'Kerala', branches: ['Koratty', 'Aluva'] }], gstin: '32AABCZ1234F1ZT', locationId: 1, fy: 2026, quarter: false, lastDay: '2027-11-30T00:00:00',
  periods: [PERIOD(12, { over: false }), PERIOD(11, { gstr1: MARK(1, { changes: 1 }), gstr3b: MARK(3) }), PERIOD(10)],
  changes: [CHANGE(), CHANGE({ key: '13:288', returns: [3], voucherId: 288, voucherTypeId: 2, voucherNo: 'PI/288', partyName: 'Vertex Cooling', what: 3, cancelled: true, taxable: -10000, tax: -1800, purchase: true, locationId: 2, branchName: 'Aluva' })],
  reported: [CHANGE({ key: '5,6', voucherId: 700, voucherNo: 'SI/90', reportedYm: 202612, note: 'Table 9A', canUndo: true, taxable: 100, tax: 18 })], ...x,
});

describe('Filed Returns rules', () => {
  it('the state of a return in a period', () => {
    const c = (p: any, type = 1) => { const x = cellOf(p, type, '2026-12-30'); return [x.state, x.text, x.late]; };
    expect(c(PERIOD(11, { gstr1: MARK(1) }))).toEqual(['filed', 'Filed 11-12-2026', false]);
    expect(c(PERIOD(11, { gstr1: MARK(1, { fromDate: '2026-10-01', toDate: '2026-12-31', isQuarter: true }) }))).toEqual(['inside', 'Filed for October – December 2026', false]);
    expect([c(PERIOD(10)), c(PERIOD(10), 3), c(PERIOD(12, { over: false }))]).toEqual([['open', 'Not filed', true], ['open', 'Not filed', false], ['soon', 'The period is not over', false]]);
  });
  it('months, totals, words and what may be marked', () => {
    expect([fyName(2026), fyName(2099)]).toEqual(['FY 2026-27', 'FY 2099-00']);
    expect(reportMonths(CHANGE() as any, '2027-01-05')).toEqual([202701, 202612, 202611]);
    expect(firstOpen(CHANGE() as any, YEAR().periods as any, '2027-02-05')).toBe(202612);
    expect(firstOpen(CHANGE() as any, [PERIOD(12, { gstr1: MARK(1) })] as any, '2027-02-05')).toBe(202701);
    expect(firstOpen(CHANGE({ toDate: '2026-12-31' }) as any, [], '2026-12-31')).toBe(202612);
    expect(totals(YEAR().changes as any)).toEqual([{ name: 'Sales', taxable: 3000, tax: 540 }, { name: 'Purchases', taxable: -10000, tax: -1800 }]);
    expect([1, 2, 3].map(what => whatName({ what, cancelled: false }))).toEqual(['Added later', 'Changed', 'No longer in it']);
    const P = (on: string, arn = '') => markProblem(on, arn, '2026-11-30T00:00:00', '2026-12-30');
    expect([P('2026-12-11'), P('2026-12-11', 'AA3212260098231')]).toEqual(['', '']);
    expect([P(''), P('2026-11-30'), P('2026-12-31'), P('2026-12-11', 'AA1')].every(Boolean)).toBe(true);
  });
});

describe('FinanceGstFiledComponent', () => {
  const ok = (data: any, message = '') => of({ success: true, message, data });
  const RIGHTS = { gstFiled: { view: true, edit: true }, gstr1: { view: true }, salesInvoice: { view: true }, purchase: { view: true } };
  let api: any;
  const settle = async (f: any) => { await new Promise(r => setTimeout(r, 10)); f.detectChanges(); };
  const create = async (query = '', rights: any = RIGHTS) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, ...rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [FinanceGstFiledComponent], providers: [provideRouter([{ path: '**', component: FinanceGstFiledComponent }]), { provide: FinanceService, useValue: api }] });
    const router = TestBed.inject(Router);
    await router.navigateByUrl(`/finance/gst/filed${query}`);
    const fixture = TestBed.createComponent(FinanceGstFiledComponent);
    fixture.detectChanges();
    await settle(fixture);
    return { fixture, c: fixture.componentInstance, router };
  };
  const text = (f: any, sel: string) => (f.nativeElement.querySelector(sel) as HTMLElement | null)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const key = (k: string, x: any = {}) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...x }));

  beforeEach(() => {
    api = {
      gstFiled: vi.fn(() => ok(YEAR())), markGstFiled: vi.fn(() => ok(1, 'Marked.')), undoGstFiled: vi.fn(() => ok(1)), reportGstChange: vi.fn(() => ok(1)), undoGstChange: vi.fn(() => ok(1)),
      gstFiledStatus: vi.fn(() => ok({ gstin: '32AABCZ1234F1ZT', ym: 202610, quarter: false, from: '2026-10-01T00:00:00', to: '2026-10-31T00:00:00', due: '2026-11-11T00:00:00', over: true, filed: null, now: { documents: 2, taxable: 3000, tax: 540, credit: null, cash: null, musts: 1 } })),
    };
  });

  it('the returns of a year; the keys choose a return, Enter opens it', async () => {
    const { fixture, c, router } = await create();
    expect(fixture.nativeElement.querySelectorAll('table.st tr.mo').length).toBe(3);
    expect(text(fixture, 'tbody tr:nth-child(2)')).toContain('Filed 11-12-20261 change sinceARN AA3212260098231 · Nisha VargheseUndo');
    expect(c.cur()).toBe('202612-1');
    key('ArrowDown'); key('ArrowRight'); expect(c.cur()).toBe('202611-3');
    key('Enter'); await settle(fixture);
    expect(router.url).toContain('/finance/gst/filed');                          // no right on GSTR-3B
    key('ArrowLeft'); key('Enter'); await settle(fixture);
    expect(router.url).toContain('/finance/gst/gstr1?g=32AABCZ1234F1ZT&m=202611');
  });

  it('Alt+M marks what is not filed: the figures, the note on Checks, a wrong date', async () => {
    const { fixture, c } = await create();
    key('m', { altKey: true }); expect(c.marking()).toBeNull();                   // the month is not over
    c.pick('202610-1'); key('m', { altKey: true }); await settle(fixture); await settle(fixture);
    expect(api.gstFiledStatus).toHaveBeenCalledWith(expect.objectContaining({ ym: 202610, type: 1, figures: true }));
    expect(text(fixture, '.mf')).toContain('GSTR-1 of October 2026 is filed32AABCZ1234F1ZT · Koratty, Aluva. Taxable 3,000.00, GST 540.00.');
    expect(text(fixture, '.mf .note')).toContain('1 thing to correct');
    const on = fixture.nativeElement.querySelector('input[name=filedOn]') as HTMLInputElement, press = () => { (fixture.nativeElement.querySelector('.mf .btn.navy') as HTMLElement).click(); fixture.detectChanges(); };
    on.value = '2026-10-31'; on.dispatchEvent(new Event('input')); press();
    expect(api.markGstFiled).not.toHaveBeenCalled(); expect(text(fixture, '.mf .hint.e')).toContain('after the period was over');
    on.value = '2026-11-09'; on.dispatchEvent(new Event('input')); press();
    expect(api.markGstFiled).toHaveBeenCalledWith({ gstin: '32AABCZ1234F1ZT', returnType: 1, ym: 202610, quarter: false, filedOn: '2026-11-09', arn: '', note: '' });
    expect(c.marking()).toBeNull(); expect(api.gstFiled).toHaveBeenCalledTimes(2);
  });

  it('Undo needs a reason', async () => {
    const { fixture, c } = await create();
    const ask = vi.spyOn(TestBed.inject(DialogService), 'prompt').mockResolvedValue(null), cell = c.rows()[1].cells[0];
    await c.undo(cell); expect(api.undoGstFiled).not.toHaveBeenCalled();
    ask.mockResolvedValue('Wrong month'); await c.undo(cell); await settle(fixture);
    expect(api.undoGstFiled).toHaveBeenCalledWith({ gstin: '32AABCZ1234F1ZT', filedId: 11, reason: 'Wrong month' });
  });

  it('changes: totals apart, filters, the document with a way back, another branch', async () => {
    const { fixture, c, router } = await create('?v=changes&row=884');
    expect(c.cur()).toBe('c11,13:884');
    expect(Array.from(fixture.nativeElement.querySelectorAll('table tr.tot')).map((r: any) => r.textContent.replace(/\s+/g, ' ').trim())).toEqual(['Total difference, sales3,000.00540.00', 'Total difference, purchases−10,000.00−1,800.00']);
    c.setFilter('all'); expect(c.list().length).toBe(3);
    c.setFilter('done'); fixture.detectChanges(); expect(text(fixture, 'tr.mo')).toContain('Reported in December 2026Table 9A');
    c.setFilter('open'); c.find.set('vertex'); expect(c.list().map(x => x.voucherNo)).toEqual(['PI/288']);
    c.enter(); expect(router.url).toContain('/finance/gst/filed');                  // of Aluva: opens there only
    c.find.set(''); c.pick('c11,13:884'); key('Enter'); await settle(fixture);
    expect(router.url).toContain('/finance/vouchers/sales-invoice?'); expect(decodeURIComponent(router.url)).toContain('row=884');
  });

  it('Reported: the month and the note go with the change; a refusal stays in the box', async () => {
    const { fixture, c } = await create('?v=changes');
    c.report(c.list()[0]); c.setReport({ ym: 202612, note: ' Table 9A ' }); fixture.detectChanges();
    expect(text(fixture, '.rd')).toContain('Changed after GSTR-1, GSTR-3B of November 2026: taxable 3,000.00, GST 540.00.');
    api.reportGstChange.mockReturnValueOnce(of({ success: false, message: 'Load the page again.' }));
    c.saveReport(); fixture.detectChanges(); expect(text(fixture, '.rd .hint.e')).toBe('Load the page again.');
    c.saveReport(); expect(api.reportGstChange).toHaveBeenLastCalledWith({ gstin: '32AABCZ1234F1ZT', key: '11,13:884', reportedYm: 202612, note: 'Table 9A' });
    expect(c.reporting()).toBeNull();
  });

  it('View without Edit has no buttons; without the right the page says so; print of both tabs', async () => {
    let x = await create('', { ...RIGHTS, gstFiled: { view: true } });
    expect(x.fixture.nativeElement.querySelector('td.act button')).toBeNull();
    x.c.mark(202610, 1); expect(x.c.marking()).toBeNull();
    const table = async () => ((await x.c.printDoc()).blocks[1] as any).rows;
    expect((await table()).length).toBe(6);
    x.c.setTab('changes'); expect((await table()).map((r: any) => r.cells[0])).toEqual(['SI/131', 'PI/288', 'Total sales', 'Total purchases']);
    x = await create('', {}); expect(text(x.fixture, '.denied')).toContain('Filed Returns'); expect(api.gstFiled).toHaveBeenCalledTimes(1);
  });

  it('the strip on a return: not filed, filed and changed, filed for the quarter', async () => {
    const show = async (s: any, edit = true) => {
      api.gstFiledStatus = vi.fn(() => ok({ gstin: 'G', ym: 202611, quarter: false, from: '2026-11-01T00:00:00', to: '2026-11-30T00:00:00', due: '2026-12-11T00:00:00', over: true, filed: null, now: null, ...s }));
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({ imports: [GstFiledStripComponent], providers: [provideRouter([]), { provide: FinanceService, useValue: api }] });
      const f = TestBed.createComponent(GstFiledStripComponent);
      for (const [k, v] of Object.entries({ gstin: 'G', ym: 202611, type: 1, canEdit: edit })) f.componentRef.setInput(k, v);
      f.detectChanges(); await settle(f);
      return text(f, '.fs');
    };
    expect(await show({})).toBe('Not filed GSTR-1 of this period is not marked as filed; it is usually due 11-12-2026. Mark filed');
    expect(await show({}, false)).not.toContain('Mark filed');
    expect(await show({ over: false })).toBe('');
    expect(await show({ filed: MARK(1) })).toContain('ARN AA3212260098231. As filed: taxable 3,000.00, GST 540.00. Nothing changed since.');
    expect(await show({ filed: MARK(1, { changes: 2 }), now: { taxable: 4000, tax: 720 } })).toContain('2 documents changed since. As filed: taxable 3,000.00, GST 540.00. Now: taxable 4,000.00, GST 720.00. See the changes');
    expect(await show({ filed: MARK(1, { fromDate: '2026-10-01', toDate: '2026-12-31', isQuarter: true }) })).toContain('filed for October – December 2026');
  });
});

describe('the question before a save in a filed period', () => {
  const INVOICE = { voucherId: 5, voucherDate: '2026-11-18' } as any;
  let api: FinanceService, http: HttpTestingController, dialog: any;
  const isAsk = (r: any) => r.url.endsWith('/gst-filed/ask'), tick = () => new Promise(r => setTimeout(r));
  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    api = TestBed.inject(FinanceService); http = TestBed.inject(HttpTestingController);
    dialog = vi.spyOn(TestBed.inject(DialogService), 'confirm');
  });

  it('asks with the voucher and its day', () => {
    let r: any; api.saveSalesInvoice(INVOICE).subscribe(x => r = x);
    const q = http.expectOne(isAsk).request.params; expect([q.get('voucherId'), q.get('date'), q.get('inward'), q.get('what')]).toEqual(['5', '2026-11-18', null, 'save']);
  });
  it('an empty answer or a failure goes on', () => {
    for (const how of ['empty', 'fail']) {
      let r: any; api.savePurchase({ voucherId: 0, voucherDate: '2026-11-18' } as any).subscribe(x => r = x);
      const a = http.expectOne(isAsk); expect(a.request.params.get('inward')).toBe('true');
      if (how === 'empty') a.flush({ success: true, data: '' }); else a.flush('', { status: 500, statusText: 'x' });
      http.expectOne(x => x.method === 'POST').flush({ success: true }); expect(r.success).toBe(true);
    }
    expect(dialog).not.toHaveBeenCalled();
  });
  it('Cancel saves nothing; Save goes on, and the second try of the same save does not ask again', async () => {
    let r: any; dialog.mockResolvedValue(false);
    api.saveSalesInvoice(INVOICE).subscribe(x => r = x); http.expectOne(isAsk).flush({ success: true, data: 'Filed.' }); await tick();
    http.expectNone(x => x.method === 'POST'); expect(r).toEqual({ success: false, message: 'Not saved.' });
    dialog.mockResolvedValue(true);
    api.saveSalesInvoice(INVOICE).subscribe(x => r = x); http.expectOne(isAsk).flush({ success: true, data: 'Filed.' }); await tick();
    http.expectOne(x => x.method === 'POST').flush({ success: false, data: { needsConfirm: true } });
    api.saveSalesInvoice({ ...INVOICE, confirmDuplicate: true }).subscribe(x => r = x); http.expectNone(isAsk);
    http.expectOne(x => x.method === 'POST').flush({ success: true }); expect(r.success).toBe(true);
    api.saveSalesInvoice(INVOICE).subscribe(); http.expectOne(isAsk);                 // the next save asks again
  });
});
