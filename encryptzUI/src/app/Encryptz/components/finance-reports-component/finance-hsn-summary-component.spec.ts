import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { FinanceHsnSummaryComponent } from './finance-hsn-summary-component';
import { codesOf, datesOf, findRows, firstMonth, nameOf, periodChoices, rowKey, stepPeriod, totalOf, withGst } from './hsn-summary-rules';

const F = (taxable: number, igst = 0, cgst = 0) => ({ taxable, igst, cgst, sgst: cgst, cess: 0 });
const R = (hsnCode: string, rate: number, f: any, x: any = {}) => ({ registered: null, hsnCode, description: `Name ${hsnCode}`, uqc: 'NOS', qty: 4, rate, reverseCharge: false, documents: 2, ...f, ...x });
const ROWS = [R('8415', 18, F(1000, 180)), R('8536', 0, F(50)), R('8536', 18, F(500, 0, 45)), R('998719', 18, F(100, 0, 9), { uqc: 'NA', qty: 0, reverseCharge: true })];
const DATA = (x: any = {}) => ({
  gstins: [{ gstin: '32AABCZ1234F1ZT', state: 'Kerala', branches: ['Koratty', 'Aluva'] }, { gstin: '33AABCZ1234F1ZR', state: 'Tamil Nadu', branches: ['Coimbatore'] }], gstin: '32AABCZ1234F1ZT',
  branches: [{ locationId: 1, name: 'Koratty' }, { locationId: 2, name: 'Aluva' }], mayAll: true, shownLocationId: 0, locationId: 1, leftOut: [], from: '2026-12-01T00:00:00', to: '2026-12-31T00:00:00',
  rows: ROWS, total: R('', 0, F(1650, 180, 54)), itemsWithoutCode: 0, withoutTax: [], ...x,
});
const DOC = (x: any) => ({ voucherId: 1, voucherTypeId: 1, transferId: null, locationId: 1, branchName: 'Koratty', voucherNo: 'SI/1', voucherDate: '2026-12-02T00:00:00', refNo: null, partyName: 'Joseph Textiles', gstin: null, itemId: 5, itemName: 'Relay', qty: 5, ...F(600, 0, 54), ...x });
const DOCS = { rows: [DOC({}), DOC({ voucherId: 2, voucherTypeId: 7, voucherNo: 'CN/2', qty: -1, ...F(-100, 0, -9) }), DOC({ voucherId: 3, voucherNo: 'AL/3', locationId: 2, branchName: 'Aluva' })], count: 4, total: R('', 0, F(500, 0, 45)) };

describe('HSN Summary rules', () => {
  it('periods: month, quarter, April to March', () => {
    expect([firstMonth(202612, 'quarter'), firstMonth(202702, 'year'), firstMonth(202604, 'year')]).toEqual([202610, 202604, 202604]);
    expect(datesOf(202402, 'month')).toEqual({ from: '2024-02-01', to: '2024-02-29' });
    expect(datesOf(202612, 'quarter')).toEqual({ from: '2026-10-01', to: '2026-12-31' });
    expect(datesOf(202701, 'year')).toEqual({ from: '2026-04-01', to: '2027-03-31' });
    expect([nameOf(202612, 'month'), nameOf(202612, 'quarter'), nameOf(202701, 'year'), nameOf(209912, 'year')]).toEqual(['December 2026', 'October – December 2026', '2026-27', '2099-00']);
    expect([stepPeriod(202612, 1, 'month'), stepPeriod(202612, -1, 'quarter'), stepPeriod(202612, 1, 'year')]).toEqual([202701, 202609, 202712]);
    expect(periodChoices(202612, 'year', 202612).slice(0, 2).map(c => c.name)).toEqual(['2026-27', '2025-26']);
    expect(periodChoices(201808, 'quarter', 202612).some(c => c.id === 201807)).toBe(true);
    expect(periodChoices(202712, 'year', 202612)[0].name).toBe('2027-28');
  });
  it('rows: find, total, codes', () => {
    expect(findRows(ROWS, '8536')).toHaveLength(2);
    expect(findRows(ROWS, 'name 99')).toHaveLength(1);
    expect(totalOf(ROWS)).toMatchObject({ taxable: 1650, igst: 180, cgst: 54 });
    expect(withGst(ROWS[2])).toBe(590);
    expect(codesOf(ROWS)).toEqual({ count: 3, text: '2 goods, 1 service' });
    expect(new Set(ROWS.map(rowKey)).size).toBe(4);
  });
});

describe('FinanceHsnSummaryComponent', () => {
  const ok = (data: any, message = '') => of({ success: true, message, data });
  const RIGHTS = { hsnSummary: { view: true }, salesInvoice: { view: true } };
  let api: any;
  const settle = async (f: any) => { await new Promise(r => setTimeout(r, 10)); f.detectChanges(); };
  const create = async (query = '', rights: any = RIGHTS) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, ...rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [FinanceHsnSummaryComponent], providers: [provideRouter([{ path: '**', component: FinanceHsnSummaryComponent }]), { provide: FinanceService, useValue: api }] });
    const router = TestBed.inject(Router);
    await router.navigateByUrl(`/finance/gst/hsn-summary${query}`);
    const fixture = TestBed.createComponent(FinanceHsnSummaryComponent);
    fixture.detectChanges();
    await settle(fixture);
    return { fixture, c: fixture.componentInstance, router };
  };
  const text = (f: any, sel: string) => (f.nativeElement.querySelector(sel) as HTMLElement | null)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const key = (k: string, x: any = {}) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...x }));

  beforeEach(() => { api = { hsnSummary: vi.fn(() => ok(DATA())), hsnSummaryDocuments: vi.fn(() => ok(DOCS)) }; });

  it('the sales of the month, with a total and the note about GSTR-1', async () => {
    const { fixture, c } = await create();
    expect(api.hsnSummary.mock.calls[0][0]).toMatchObject({ gstin: null, locationId: 0, from: null, purchases: false, digits: 0 });
    expect(text(fixture, '.gpk')).toContain('GST288.00');
    expect(text(fixture, '.gpk')).toContain('2 goods, 1 service');
    expect(fixture.nativeElement.querySelectorAll('tr.mo')).toHaveLength(4);
    expect(text(fixture, 'tr.tot')).toBe('Total1,650.00180.0054.0054.001,938.00');
    expect(text(fixture, '.foot')).toContain('Same figures as HSN in GSTR-1 of December 2026');
    c.find.set('8536'); fixture.detectChanges();
    expect(text(fixture, 'tr.tot')).toBe('Total550.00—45.0045.00640.00');
    c.setBranch('2');
    expect(api.hsnSummary.mock.lastCall[0]).toMatchObject({ locationId: 2, from: '2026-12-01', to: '2026-12-31' });
  });

  it('periods, digits, B2B and B2C apart', async () => {
    const { fixture, c } = await create();
    c.setMode('year');
    expect(api.hsnSummary.mock.lastCall[0]).toMatchObject({ from: '2026-04-01', to: '2027-03-31' });
    fixture.detectChanges();
    expect(text(fixture, '.foot')).not.toContain('GSTR-1');
    c.setMode('range');
    expect([c.from(), c.to()]).toEqual(['2026-12-01', '2026-12-31']);
    c.setDate('from', '2026-12-10');
    expect(api.hsnSummary.mock.lastCall[0]).toMatchObject({ from: '2026-12-10', to: '2026-12-31' });
    const n = api.hsnSummary.mock.calls.length;
    c.setDate('to', '2026-12-01');
    expect(api.hsnSummary).toHaveBeenCalledTimes(n);
    c.setDate('to', '2026-12-20');
    c.setMode('month');
    expect(api.hsnSummary.mock.lastCall[0]).toMatchObject({ from: '2026-12-01', to: '2026-12-31' });
    c.setDigits(4);
    expect(api.hsnSummary.mock.lastCall[0].digits).toBe(4);
    api.hsnSummary = vi.fn(() => ok(DATA({ rows: [R('8415', 18, F(1000), { registered: true }), R('8415', 18, F(400), { registered: false })] })));
    c.setSplit(true);
    await settle(fixture);
    expect([...fixture.nativeElement.querySelectorAll('tr.sec, tr.sub')].map((x: any) => x.textContent.trim().slice(0, 12))).toEqual(['B2B: registe', 'B2B1,000.00—', 'B2C: unregis', 'B2C400.00———']);
    c.setTab(true);
    expect(api.hsnSummary.mock.lastCall[0]).toMatchObject({ purchases: true, split: false });
  });

  it('Enter opens the documents, Enter again the document with a way back; another branch does not open here', async () => {
    const { fixture, c, router } = await create();
    key('ArrowDown'); key('ArrowDown'); key('Enter');
    await settle(fixture);
    expect(api.hsnSummaryDocuments.mock.lastCall[0]).toMatchObject({ code: '8536', rate: 18, uqc: 'NOS', reverseCharge: false, registered: null, skip: 0 });
    expect(text(fixture, '.ttl')).toContain('8536 · 18%');
    expect(text(fixture, '.more')).toBe('Show more (3 of 4)');
    const go = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    key('Enter');
    expect(go.mock.lastCall![0]).toEqual(['/finance/vouchers/sales-invoice']);
    expect((go.mock.lastCall![1] as any).queryParams).toMatchObject({ open: 1, backName: 'HSN Summary' });
    const back = (go.mock.lastCall![1] as any).queryParams.back;
    expect(back).toContain('row=1-5');
    go.mockClear();
    key('ArrowDown'); key('Enter');                 // no right on Sales Return
    key('ArrowDown'); key('Enter');                 // of Aluva
    expect(go).not.toHaveBeenCalled();
    go.mockRestore();
    key('Escape');
    expect(c.open()).toBeNull();
    const again = await create(back.slice(back.indexOf('?')));
    expect(again.c.row()?.hsnCode).toBe('8536');
    expect(again.c.cur()).toBe('1-5');
  });

  it('purchases: the code bought at 0% too, reverse charge; a person of one branch', async () => {
    api.hsnSummary = vi.fn(() => ok(DATA({ mayAll: false, shownLocationId: 1, withoutTax: [{ hsnCode: '8536', rate: 18, documents: 1, taxable: 50 }] })));
    const { fixture, c } = await create('?v=purchases');
    expect(text(fixture, '.hsn-note')).toContain('8536 was bought at 0% and at 18%. 1 bill at 0% (50.00)');
    expect(text(fixture, 'table.st')).toContain('Reverse charge');
    expect(text(fixture, 'select[name=branch]')).not.toContain('All branches');
    (fixture.nativeElement.querySelector('.hsn-note .link') as HTMLElement).click();
    expect(api.hsnSummaryDocuments.mock.lastCall[0]).toMatchObject({ code: '8536', rate: 0, purchases: true });
    await settle(fixture);
    const p = await c.printDoc();
    expect(p.title).toBe('HSN 8536 · 0%');
    expect(api.hsnSummaryDocuments.mock.lastCall[0].all).toBe(true);
    expect((await create('?m=202612')).c.asGstr1()).toBe(false);        // the sales of one branch are not the whole return
  });

  it('a branch that may no longer be opened gives the others', async () => {
    api.hsnSummary = vi.fn((x: any) => x.locationId === 9 ? of({ success: false, message: 'That branch is not one of yours with this GSTIN.', data: null }) : ok(DATA()));
    const { c } = await create('?m=202612&b=9');
    expect([api.hsnSummary.mock.calls.length, c.branch(), c.refused(), c.rows().length]).toEqual([2, 0, '', 4]);
  });

  it('print of the summary; a code gone from the period; no right', async () => {
    const { c } = await create();
    const t = (await c.printDoc()).blocks[1] as any;
    expect(t.rows.map((r: any) => r.cells.join('|'))).toEqual(['8415|Name 8415|NOS|4|18|1,000.00|180.00|—|—|1,180.00', '8536|Name 8536|NOS|4|0|50.00|—|—|—|50.00', '8536|Name 8536|NOS|4|18|500.00|—|45.00|45.00|590.00', '998719|Name 998719 (reverse charge)|||18|100.00|—|9.00|9.00|118.00', 'Total|||||1,650.00|180.00|54.00|54.00|1,938.00']);
    expect((await create('?m=202612&k=~9999~5~NOS~')).c.open()).toBeNull();
    api.hsnSummary.mockClear();
    const no = await create('', { gstr1: { view: true } });
    expect(text(no.fixture, '.denied')).toContain('HSN Summary');
    expect(api.hsnSummary).not.toHaveBeenCalled();
  });
});
