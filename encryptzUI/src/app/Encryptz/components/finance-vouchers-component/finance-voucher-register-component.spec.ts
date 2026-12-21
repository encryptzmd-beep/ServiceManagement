import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { FinancePrintService } from '../finance-shell-component/finance-print';
import { FinanceVoucherRegisterComponent } from './finance-voucher-register-component';
import { lettersText, monthLines, monthName, otherSideText, outOfOrderText, refText, regMatches, tickedTotal } from './voucher-register-rules';
import { voucherPrintDoc } from './voucher-print';

const line = (voucherId: number, lineNum: number, ledgerId: number, ledgerName: string, drCr: 'D' | 'C', amount: number, extra: any = {}) =>
  ({ voucherId, lineNum, ledgerId, ledgerName, ledgerKind: 0, drCr, amount, lineNarration: null, instrumentType: null, instrumentNo: null, instrumentDate: null, ...extra });
const row = (o: any) => ({
  rowNo: 1, voucherTypeName: 'Receipt', reference: null, narration: null, status: 1, cancelReason: null, enteredBy: 'Leo Joseph', enteredAt: '2026-12-16T11:42:00',
  side: 'C', more: 0, allocations: [], seriesId: 3, seriesName: 'Main', prevNo: null, prevDate: null, outOfOrder: false, instrumentNo: null, ...o,
});

/** Koratty, December: two receipts from Mary Thomas Clinic (the second dated before the first), a journal and a cancelled receipt. */
const RV1 = row({ voucherId: 7, voucherTypeId: 3, voucherNo: 'RV/0001', voucherDate: '2026-12-16T00:00:00', amount: 15000, mainLedgerId: 39, mainLedger: 'Mary Thomas Clinic', otherSide: 'Federal Bank - Current A/c',
  lines: [line(7, 1, 28, 'Federal Bank - Current A/c', 'D', 15000, { ledgerKind: 2, instrumentType: 1, instrumentNo: '458812', instrumentDate: '2026-12-16' }), line(7, 2, 39, 'Mary Thomas Clinic', 'C', 15000)] });
const RV2 = row({ voucherId: 8, voucherTypeId: 3, voucherNo: 'RV/0002', voucherDate: '2026-12-15T00:00:00', amount: 8000, mainLedgerId: 39, mainLedger: 'Mary Thomas Clinic', otherSide: 'Main Cash',
  prevNo: 'RV/0001', prevDate: '2026-12-16T00:00:00', outOfOrder: true, lines: [line(8, 1, 1, 'Main Cash', 'D', 8000, { ledgerKind: 3 }), line(8, 2, 39, 'Mary Thomas Clinic', 'C', 8000)] });
const JV = row({ voucherId: 15, voucherTypeId: 5, voucherTypeName: 'Journal', voucherNo: 'JV/0004', voucherDate: '2026-12-20T00:00:00', amount: 40000, side: 'D', mainLedgerId: 39, mainLedger: 'Mary Thomas Clinic',
  otherSide: 'Sales', reference: 'AMC December', seriesId: 5, lines: [line(15, 1, 39, 'Mary Thomas Clinic', 'D', 40000), line(15, 2, 19, 'Sales', 'C', 40000)] });
const RVX = row({ voucherId: 9, voucherTypeId: 3, voucherNo: 'RV/0003', voucherDate: '2026-12-21T00:00:00', amount: 12000, status: 3, cancelReason: 'Wrong party', mainLedgerId: 39, mainLedger: 'Mary Thomas Clinic',
  otherSide: 'Main Cash', lines: [line(9, 1, 1, 'Main Cash', 'D', 12000), line(9, 2, 39, 'Mary Thomas Clinic', 'C', 12000)] });

const month = (ym: number, from: string, to: string, byType: any[] = []) => ({
  ym, from, to, byType, vouchers: byType.reduce((s, t) => s + t.vouchers, 0), cancelled: byType.reduce((s, t) => s + t.cancelled, 0), amount: byType.reduce((s, t) => s + t.amount, 0),
});
const MONTHS = {
  from: '2026-04-01T00:00:00', to: '2027-03-31T00:00:00', branchName: 'Koratty', outOfOrder: 1, vouchers: 3, cancelled: 1, amount: 63000,
  types: [{ voucherTypeId: 3, voucherTypeName: 'Receipt' }, { voucherTypeId: 5, voucherTypeName: 'Journal' }],
  months: [
    month(202604, '2026-04-01', '2026-04-30'), month(202605, '2026-05-01', '2026-05-31'), month(202611, '2026-11-01', '2026-11-30'),
    month(202612, '2026-12-01', '2026-12-31', [{ ym: 202612, voucherTypeId: 3, vouchers: 2, cancelled: 1, amount: 23000 }, { ym: 202612, voucherTypeId: 5, vouchers: 1, cancelled: 0, amount: 40000 }]),
    month(202701, '2027-01-01', '2027-01-31'),
  ],
};
const LIST = (items: any[]) => ({
  from: '2026-12-01T00:00:00', to: '2026-12-31T00:00:00', branchName: 'Koratty', rows: items.length, vouchers: items.filter(x => x.status === 1).length,
  cancelled: items.filter(x => x.status === 3).length, amount: items.filter(x => x.status === 1).reduce((s, x) => s + x.amount, 0), hasMore: false,
  types: MONTHS.types, series: [{ seriesId: 3, name: 'Main', voucherTypeId: 3, voucherTypeName: 'Receipt' }], people: [{ userId: 1, fullName: 'Leo Joseph' }], items,
});

describe('voucher register rules', () => {
  it('runs of empty months are one line; a month with vouchers has its counts by type', () => {
    const l = monthLines(MONTHS.months as any);
    expect(l.map(x => x.name)).toEqual(['April – November 2026', 'December 2026', 'January 2027']);
    expect(l[0].empty).toBe(true);
    expect(l[1]).toMatchObject({ empty: false, vouchers: 3, cancelled: 1, amount: 63000, byType: { 3: 2, 5: 1 } });
    expect(lettersText(l[1].byType, [5, 3])).toBe('J 1 · R 2');
    expect(monthName(202703)).toBe('March 2027');
  });

  it('the other side, the reference and cheque, and the red date\'s reason', () => {
    expect(otherSideText(RV1 as any)).toBe('into Federal Bank - Current A/c');
    expect(otherSideText(JV as any)).toBe('Cr Sales');
    expect(otherSideText({ ...RV1, voucherTypeId: 4, side: 'D' } as any)).toBe('from Federal Bank - Current A/c');
    expect(otherSideText(RVX as any)).toBe('Wrong party · Leo Joseph');
    expect(refText(RV1 as any)).toBe('Cheque 458812 · 16-12-2026');
    expect(refText(JV as any)).toBe('AMC December');
    expect(outOfOrderText(RV2 as any)).toBe('earlier than RV/0001 (16-12)');
    expect(outOfOrderText(RV1 as any)).toBe('');
  });

  it('the ticked total leaves the cancelled out; find matches number, ledger and cheque', () => {
    expect(tickedTotal([RV1, RV2, RVX] as any, new Set([7, 9]))).toEqual({ count: 2, amount: 15000 });
    expect(regMatches(RV1 as any, '458812')).toBe(true);
    expect(regMatches(RV1 as any, 'federal')).toBe(true);
    expect(regMatches(JV as any, 'rv/')).toBe(false);
  });

  it('a voucher prints as on its own page: the receipt sentence, amount in words, a cancelled band', () => {
    const v: any = { voucherId: 7, voucherTypeId: 3, voucherNo: 'RV/0001', voucherDate: '2026-12-16', locationName: 'Koratty', status: 1, narration: 'March visits',
      lines: [{ lineNum: 1, ledgerId: 28, ledgerName: 'Federal Bank', drCr: 'D', amount: 15000, instrumentType: 1, instrumentNo: '458812', instrumentDate: '2026-12-16', allocations: [] },
              { lineNum: 2, ledgerId: 39, ledgerName: 'Mary Thomas Clinic', drCr: 'C', amount: 15000, allocations: [] }] };
    const d = voucherPrintDoc(v);
    expect(d.title).toBe('Receipt · RV/0001');
    const text = JSON.stringify(d.blocks);
    expect(text).toContain('Received with thanks from Mary Thomas Clinic the sum of 15,000.00 in Federal Bank by Cheque 458812');
    expect(text).toContain('Amount in words');
    expect(text).toContain('Koratty');
    expect(JSON.stringify(voucherPrintDoc({ ...v, status: 3, cancelReason: 'Wrong party' }).blocks[0])).toContain('CANCELLED');
  });
});

describe('FinanceVoucherRegisterComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  let api: any;
  let printer: any;
  const all = { view: true, create: true, edit: true, delete: true };

  const create = async (query = '', rights: any = { voucherRegister: { view: true }, receipt: all, payment: all, journal: all, contra: all }) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, ...rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceVoucherRegisterComponent],
      providers: [provideRouter([{ path: '**', component: FinanceVoucherRegisterComponent }]), { provide: FinanceService, useValue: api }, { provide: FinancePrintService, useValue: printer }],
    });
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/finance/vouchers/register' + query);
    const fixture = TestBed.createComponent(FinanceVoucherRegisterComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise(r => setTimeout(r));
    fixture.detectChanges();
    return { fixture, router, c: fixture.componentInstance, text: () => (fixture.nativeElement as HTMLElement).textContent! };
  };
  const key = (k: string, extra: KeyboardEventInit = {}) => { const e = new KeyboardEvent('keydown', { key: k, cancelable: true, bubbles: true, ...extra }); document.dispatchEvent(e); return e; };
  const vouchers = (nav: any) => nav.mock.calls.filter((x: any[]) => String(x[0]?.[0] ?? '').startsWith('/finance/vouchers/'));

  beforeEach(() => {
    api = {
      voucherRegisterMonths: vi.fn(() => ok(MONTHS)),
      voucherRegister: vi.fn((q: any) => ok(LIST(q.status === 1 ? [RV1, RV2, JV] : [RV1, RV2, JV, RVX]))),
      vouchersForPrint: vi.fn((ids: number[]) => ok(ids.map(id => ({ voucherId: id, voucherTypeId: 3, voucherNo: 'RV/' + id, voucherDate: '2026-12-16', status: 1, lines: [] })))),
      listLedgers: vi.fn(() => ok({ rows: [{ ledgerId: 39, name: 'Mary Thomas Clinic' }], hasMore: false })),
      getStructure: vi.fn(() => ok({ branches: [], costCentres: [], projects: [] })),
    };
    printer = { print: vi.fn(), printMany: vi.fn() };
  });

  it('opens on This FY with the months, the strip and the cursor on the first month with vouchers', async () => {
    const { c, text } = await create();
    expect(api.voucherRegisterMonths.mock.calls[0][0]).toMatchObject({ types: [] });
    expect(api.voucherRegisterMonths.mock.calls[0][0].from).toMatch(/-04-01$/);
    expect(api.voucherRegister).not.toHaveBeenCalled();
    const t = text();
    expect(t).toContain('December 2026');
    expect(t).toContain('April – November 2026');
    expect(t).toContain('63,000.00');
    expect(t).toContain('Out of order');
    expect(c.cursor()).toBe(1);
  });

  it('without View the register is not loaded; types the caller may not view are not offered', async () => {
    const { text } = await create('', { voucherRegister: { view: false } });
    expect(api.voucherRegisterMonths).not.toHaveBeenCalled();
    expect(text()).toContain('You do not have View on Finance › Voucher Register');
    const { c } = await create('', { voucherRegister: { view: true }, receipt: all });
    expect(c.types().map(t => t.name)).toEqual(['Receipt']);
  });

  it('Enter on a month lists its vouchers in order; the red date says why; Esc goes back to the months', async () => {
    const { c, fixture, text } = await create();
    key('Enter');
    fixture.detectChanges();
    expect(c.month()).toBe(202612);
    expect(api.voucherRegister.mock.calls[0][0]).toMatchObject({ from: '2026-12-01', to: '2026-12-31', status: 1, skip: 0, take: 500 });
    expect(text()).toContain('earlier than RV/0001 (16-12)');
    expect((fixture.nativeElement as HTMLElement).querySelectorAll('.r.oo').length).toBe(1);
    expect(text()).toContain('into Federal Bank - Current A/c');
    key('Escape');
    expect(c.month()).toBeNull();
    expect(c.cursor()).toBe(1);
  });

  it('filters ask again: ledger, amount, status; Clear filters drops them', async () => {
    const { c } = await create('?m=202612');
    c.setLedger('Mary Thomas Clinic');
    expect(api.voucherRegister.mock.calls.at(-1)[0].ledgerId).toBe(39);
    c.setFilter('amountFrom', c.num('5,000'));
    c.setFilter('status', 0);
    expect(api.voucherRegister.mock.calls.at(-1)[0]).toMatchObject({ ledgerId: 39, amountFrom: 5000, status: 0 });
    expect(c.filterCount()).toBe(3);
    c.clearFilters();
    expect(api.voucherRegister.mock.calls.at(-1)[0]).toMatchObject({ ledgerId: null, amountFrom: null, status: 1 });
  });

  it('Space ticks, Ctrl+A ticks all; Alt+P prints the ticked vouchers in one print, else the list', async () => {
    const { c, fixture, text } = await create('?m=202612');
    key(' ');
    key('ArrowDown');
    key(' ');
    fixture.detectChanges();
    expect(text()).toContain('2 vouchers ticked');
    expect(text()).toContain('23,000.00');
    c.onPrint();
    expect(printer.printMany).toHaveBeenCalledTimes(1);
    const docs = await printer.printMany.mock.calls[0][0]();
    expect(api.vouchersForPrint).toHaveBeenCalledWith([7, 8]);
    expect(docs.map((d: any) => d.title)).toEqual(['Receipt · RV/7', 'Receipt · RV/8']);
    key('a', { ctrlKey: true });
    expect(c.tick().count).toBe(3);
    key('a', { ctrlKey: true });
    expect(c.tick().count).toBe(0);
    c.onPrint();
    expect(printer.print).toHaveBeenCalledTimes(1);
  });

  it('more than 200 ticked is refused before any print', async () => {
    const { c } = await create('?m=202612');
    const many = Array.from({ length: 201 }, (_, i) => ({ ...RV1, voucherId: 1000 + i }));
    c.list.set(LIST(many) as any);
    c.tickAll();
    c.onPrint();
    expect(printer.printMany).not.toHaveBeenCalled();
    expect(api.vouchersForPrint).not.toHaveBeenCalled();
  });

  it('Enter opens the voucher with the way back; back from it the row is selected; Alt+D refuses a cancelled one', async () => {
    const { c, router } = await create('?m=202612&s=0&row=8');
    expect(c.cursor()).toBe(1);
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    key('Enter');
    const [path, extras] = vouchers(nav)[0];
    expect(path).toEqual(['/finance/vouchers/receipt']);
    expect(extras.queryParams).toMatchObject({ open: 8, edit: 1, backName: 'Voucher Register: December 2026' });
    expect(extras.queryParams.back).toContain('/finance/vouchers/register');
    c.cursor.set(3);
    key('d', { altKey: true });
    key('F7');
    expect(vouchers(nav).length).toBe(2);
    expect(vouchers(nav)[1][0]).toEqual(['/finance/vouchers/journal']);
  });
});
