import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { FinanceNumberGapsComponent } from './finance-number-gaps-component';
import { findSeries, gapBoxes, gapPeriod, gapStatus, gapStatusText, yearName } from './number-gap-rules';

const V = (no: string, x: any = {}) => ({ voucherId: 7, voucherNo: no, date: '2026-08-12T00:00:00', withItems: false, ...x });
const G = (from: number, to: number, x: any = {}) => ({ from, to, fromNo: `INV/00${from}`, toNo: `INV/00${to}`, count: to - from + 1, kind: 'missing', before: V(`INV/00${from - 1}`), after: V(`INV/00${to + 1}`, { voucherId: 8 }), reason: null, writtenBy: null, writtenAt: null, ...x });
const S = (id: number, x: any = {}) => ({ seriesId: id, periodKey: '2026-27', stem: '', voucherTypeId: 1, typeName: 'Sales Invoice', seriesName: 'Main', locationId: 1, branchName: 'Koratty', firstNo: 'INV/0001', lastNo: 'INV/0048', used: 45, cancelled: 0, missing: 0, toCome: 0, gaps: [], cancelledNos: [], others: [], otherCount: 0, ...x });
const ROWS = () => [
  S(1, { missing: 3, gaps: [G(17, 17), G(31, 32)], cancelled: 1, cancelledNos: [{ voucherId: 9, voucherNo: 'INV/0009', voucherDate: '2026-07-02T00:00:00', cancelReason: 'Wrong customer', cancelledAt: '2026-07-03T10:42:00', cancelledBy: 'Anitha Joseph', withItems: true }] }),
  S(2, { voucherTypeId: 3, typeName: 'Receipt', stem: 'CB-', missing: 1, gaps: [G(14, 14, { reason: 'Page torn', writtenBy: 'Anitha Joseph', writtenAt: '2026-11-20T09:05:00' })] }),
  S(3, { voucherTypeId: 2, typeName: 'Purchase', toCome: 7, gaps: [G(23, 29, { kind: 'later' })], otherCount: 1, others: ['ABC'] }),
  S(4, { voucherTypeId: 4, typeName: 'Payment', locationId: 2, branchName: 'Aluva', periodKey: '2026-12' }),
];
const DATA = (x: any = {}) => ({ year: 2026, from: '2026-04-01T00:00:00', to: '2027-03-31T00:00:00', locationId: 1, years: [2026, 2025], branches: [{ locationId: 1, name: 'Koratty' }, { locationId: 2, name: 'Aluva' }], rows: ROWS(), cut: false, ...x });
const ok = (data: any, message = '') => of({ success: true, message, data }), no = (message: string) => of({ success: false, message, data: null });
const ALL = { numberGaps: { view: true, create: true }, salesInvoice: { view: true } };
let api: any;
const settle = async (f: any, ms = 15) => { await new Promise(r => setTimeout(r, ms)); f.detectChanges(); };
const page = async (query = '', rights: any = ALL) => {
  api.me = () => ok({ userId: 1, isOwner: false, enabled: true, ...rights });
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ imports: [FinanceNumberGapsComponent], providers: [provideRouter([{ path: '**', component: FinanceNumberGapsComponent }]), { provide: FinanceService, useValue: api }] });
  const router = TestBed.inject(Router);
  await router.navigateByUrl(`/finance/audit/number-gaps${query}`);
  const fixture = TestBed.createComponent<any>(FinanceNumberGapsComponent);
  fixture.detectChanges();
  await settle(fixture);
  const go = vi.spyOn(router, 'navigate').mockResolvedValue(true);
  return { fixture, c: fixture.componentInstance as any, go, el: fixture.nativeElement as HTMLElement };
};
const text = (el: HTMLElement, sel: string) => el.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const key = (k: string, x: any = {}) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...x }));

beforeEach(() => { api = { numberGaps: vi.fn(() => ok(DATA())), numberGapReason: vi.fn(() => ok(1, 'Reason saved.')) }; });

describe('number gap rules', () => {
  it('status, period, boxes and Find', () => {
    const rows = ROWS() as any[];
    expect([yearName(2026), yearName(2099)]).toEqual(['2026-27', '2099-00']);
    expect(rows.map(gapStatus)).toEqual(['missing', 'written', 'later', 'none']);
    expect(rows.map(gapStatusText)).toEqual(['3 missing', 'Reason written', '7 still to come', 'No gaps']);
    expect(rows.map(s => gapPeriod(s, 2026))).toEqual(['', 'CB-…', '', 'December 2026']);
    expect(gapPeriod(S(1, { periodKey: '2011-12' }) as any, 2011)).toBe('');
    expect(gapBoxes(rows, 2026).map(b => `${b.name} ${b.figure} ${b.text}`)).toEqual(['All series 4 2026-27', 'Missing 4 in 2 series', 'Still to come 7 in 1 series', 'Cancelled 1 numbers kept', 'No gaps 1 series in order']);
    expect(findSeries(rows, 'torn').map(s => s.seriesId)).toEqual([2]); expect(findSeries(rows, 'anitha').map(s => s.seriesId)).toEqual([1]);
  });
});

describe('FinanceNumberGapsComponent', () => {
  it('lists the series; a click opens what is missing and what was cancelled', async () => {
    const { fixture, el } = await page();
    expect(api.numberGaps).toHaveBeenCalledWith(null);
    expect(el.querySelectorAll('tr.mo')).toHaveLength(4); expect(el.querySelector('tr.det')).toBeNull();
    (el.querySelector('tr.mo') as HTMLElement).click(); await settle(fixture);
    const d = text(el, 'tr.det');
    expect(d).toContain('INV/0031 to INV/0032'); expect(d).toContain('after INV/0016, 12-08-2026'); expect(d).toContain('Reason not written yet'); expect(d).toContain('Anitha Joseph03-07-2026 10:42'); expect(d).toContain('Wrong customer');
    key('ArrowDown'); key('Enter'); await settle(fixture);
    expect(text(el, 'tr.det')).toContain('Page torn'); expect(text(el, 'tr.det button')).toBe('Change…');
    key('ArrowDown'); key('Enter'); await settle(fixture);
    expect(text(el, 'tr.det')).toContain('INV/0030 was typed by hand'); expect(text(el, 'tr.det')).toContain('do not follow the seriesABC');
  });
  it('filters by type, branch and box; the year asks again', async () => {
    const { fixture, c, el } = await page('?s=missing');
    expect(el.querySelectorAll('tr.mo')).toHaveLength(2);
    c.setType('3'); await settle(fixture); expect(el.querySelectorAll('tr.mo')).toHaveLength(1);
    c.setType('0'); c.setBranch('2'); await settle(fixture); expect(text(el, '.list .none')).toBe('No number is missing in 2026-27.');
    expect(api.numberGaps).toHaveBeenCalledTimes(1);
    c.setYear('2025'); expect(api.numberGaps).toHaveBeenLastCalledWith(2025);
  });
  it('without the right the page is closed; with View only no reason can be written', async () => {
    let p = await page('', {}); expect(text(p.el, '.denied')).toContain('Voucher Number Gaps'); expect(api.numberGaps).not.toHaveBeenCalled();
    p = await page('', { numberGaps: { view: true } }); key('Enter'); await settle(p.fixture);
    expect(p.el.querySelector('tr.det')).not.toBeNull(); expect(p.el.querySelector('tr.det button')).toBeNull();
  });
  it('writes a reason; a refusal stays in the box', async () => {
    const { fixture, c, el } = await page();
    c.write(c.rows()[0], c.rows()[0].gaps[1]); await settle(fixture);
    expect(text(el, '.sb h3')).toBe('Reason for INV/0031 to INV/0032');
    key('a', { ctrlKey: true }); await settle(fixture); expect(text(el, '.hint.e')).toBe('Type the reason.'); expect(api.numberGapReason).not.toHaveBeenCalled();
    api.numberGapReason = vi.fn(() => no('These numbers are not missing any more.'));
    c.setReason(' Old software '); await c.save(); fixture.detectChanges(); expect(text(el, '.sb .hint.e')).toContain('not missing any more');
    api.numberGapReason = vi.fn(() => ok(1)); await c.save(); fixture.detectChanges();
    expect(api.numberGapReason).toHaveBeenCalledWith({ year: 2026, seriesId: 1, periodKey: '2026-27', stem: '', from: 31, to: 32, reason: 'Old software' });
    expect(el.querySelector('.sb')).toBeNull(); expect(api.numberGaps).toHaveBeenCalledTimes(2);
  });
  it('opens a voucher on its page and comes back; not one of another branch or without its right', async () => {
    const { c, go } = await page(); const s = c.rows()[0];
    c.open(s, s.cancelledNos[0]);
    expect(go).toHaveBeenLastCalledWith(['/finance/vouchers/sales-invoice'], { queryParams: expect.objectContaining({ open: 9, back: '/finance/audit/number-gaps?at=1%7C2026-27%7C', backName: 'Voucher Number Gaps' }) });
    go.mockClear(); c.open({ ...s, locationId: 2 }, V('x')); c.open({ ...s, voucherTypeId: 3 }, V('x')); expect(go).not.toHaveBeenCalled();
  });
  it('prints what is shown', async () => {
    const { c } = await page('?s=missing'); const d = c.printDoc(), t = d.blocks[0];
    expect(d.subtitle).toBe('2026-27 · all voucher types · all branches · Missing'); expect(t.rows).toHaveLength(2);
    expect(t.rows[1].cells[8]).toBe('INV/0014: Page torn (Anitha Joseph, 20-11-2026)'); expect(t.rows[0].cells[9]).toBe('INV/0009 (Anitha Joseph, 03-07-2026, Wrong customer)');
    expect(t.rows.every((r: any) => r.cells.length === t.columns.length)).toBe(true);
  });
});
