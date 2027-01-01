import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { VoucherTrailRow } from '../../Models/VoucherTrailModels';
import { FinanceAuditPageComponent } from './finance-audit-page-component';
import { FinanceAuditVouchersComponent, changeLine, laterText, trailPage } from './finance-audit-vouchers-component';

const row = (auditId: number, x: Partial<VoucherTrailRow> = {}): VoucherTrailRow => ({
  auditId, voucherId: auditId * 10, version: 2, action: 'U', actionText: 'Changed', userId: 1, userName: 'Nisha Varghese', at: '2026-12-31T14:05:10', ip: '192.168.1.14', voucherNo: `INV/000${auditId}`,
  voucherDate: '2026-12-24T00:00:00', voucherTypeId: 1, typeName: 'Sales Invoice', locationId: 1, branchName: 'Koratty', party: 'Mary Thomas Clinic', oldAmount: 3115, amount: 2549, summary: 'Amount, Item 1', daysLater: 7, withItems: true, transferId: null,
  changes: [{ field: 'Amount', old: '3,115.00', new: '2,549.00' }, { field: 'Item 1', sub: 'Compressor relay', old: '10 NOS × 264.00\nGST 18%', new: '8 NOS × 270.00\nGST 18%' }], ...x,
});
const CANCELLED = row(8, { action: 'X', actionText: 'Cancelled', voucherNo: 'PV/0005', voucherTypeId: 4, typeName: 'Payment', withItems: false, oldAmount: 4200, amount: 0, summary: 'Paid twice', daysLater: 1, locationId: 3, branchName: 'Aluva',
  changes: [{ field: 'Amount', old: '4,200.00', new: '0.00' }, { field: 'Reason', old: '', new: 'Paid twice' }] });
const STOCK = row(7, { voucherNo: 'GT/0003', voucherTypeId: 20, typeName: 'Godown Transfer', oldAmount: null, amount: null, summary: 'Narration', changes: [{ field: 'Narration', old: '—', new: 'Shop display' }] });

describe('FinanceAuditVouchersComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  let api: any, toasts: any;
  const create = async (params: Record<string, string> = {}, view = true) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, auditTrail: { view }, salesInvoice: { view: true }, payment: { view: true }, godownTransfer: { view: false } });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [FinanceAuditVouchersComponent], providers: [provideRouter([]), { provide: FinanceService, useValue: api }, { provide: ToastService, useValue: toasts },
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(params) }, queryParamMap: of(convertToParamMap(params)) } }] });
    const f = TestBed.createComponent(FinanceAuditVouchersComponent);
    f.detectChanges(); await f.whenStable(); await new Promise(r => setTimeout(r)); f.detectChanges();
    return f;
  };
  const el = (f: any) => f.nativeElement as HTMLElement;
  const text = (f: any, s: string) => (el(f).querySelector(s)?.textContent ?? '').replace(/\s+/g, ' ').trim();

  beforeEach(() => {
    toasts = { flash: vi.fn() };
    api = {
      voucherTrail: vi.fn(() => ok({ rows: [row(9), CANCELLED, STOCK], hasMore: true })),
      voucherTrailSummary: vi.fn(() => ok({ changed: 14, changedVouchers: 9, amountChanged: 1, amountVouchers: 1, cancelled: 10, laterDay: 7 })),
      voucherTrailFilters: () => ok({ locationId: 1, branches: [{ id: 1, name: 'Koratty' }, { id: 3, name: 'Aluva' }], types: [{ id: 1, name: 'Sales Invoice' }], users: [{ id: 1, name: 'Nisha Varghese' }] }),
      voucherVersions: vi.fn(() => ok({ rows: [row(9), row(5, { action: 'C', actionText: 'Entered', oldAmount: null, amount: 3240, daysLater: 0, changes: [{ field: 'Number', old: '', new: 'INV/0009' }] })], hasMore: false })),
    };
  });

  it('starts with the changed and cancelled ones of the last 30 days, the counts and the newest change', async () => {
    const f = await create(), q = api.voucherTrail.mock.calls[0][0];
    expect([q.kind, q.take, q.beforeId, q.type, q.branch, q.userId]).toEqual(['M', 100, null, null, null, null]);
    expect(text(f, '.kp')).toContain('Changed14in 9 vouchers'); expect(text(f, '.kp')).toContain('Amount changed1in 1 voucher'); expect(text(f, '.kp')).toContain('Cancelled10vouchers');
    expect([...el(f).querySelectorAll('.r .c-amt')].map(n => n.textContent!.replace(/\s+/g, ' ').trim())).toEqual(['3,115.002,549.00', '4,200.000.00', '—']);
    expect(text(f, '.tb-chips')).toBe('Last 30 days · 3+ changes');
    const side = text(f, '.side');
    expect(side).toContain('INV/0009 Sales Invoice'); expect(side).toContain('Mary Thomas Clinic · Koratty · 24-12-2026'); expect(side).toContain('from 192.168.1.14'); expect(side).toContain('7 days after it was entered');
    expect(text(f, '.cmp tbody tr:nth-child(2) td')).toBe('Item 1Compressor relay');
  });

  it('another version is shown on the right; the list stays where it is', async () => {
    const f = await create();
    (el(f).querySelectorAll('.others .o')[1] as HTMLButtonElement).click(); f.detectChanges();
    expect(text(f, '.sd .act')).toBe('Entered'); expect(text(f, '.cmp thead')).toBe('FieldEntered'); expect(el(f).querySelector('.late')).toBeNull();
    expect(f.componentInstance.selectedId()).toBe(9);
    f.componentInstance.onNext(); f.detectChanges();
    expect(text(f, '.sd h2')).toContain('PV/0005'); expect(text(f, '.late')).toBe('1 day after it was entered');
  });

  it('each filter asks again from the first page and stays in the address', async () => {
    const f = await create(), c = f.componentInstance, nav = vi.spyOn(TestBed.inject(Router), 'navigate');
    c.setType(1); c.setBranch(3); c.setUser(1); c.setKind('A'); c.setRange('today');
    const q = api.voucherTrail.mock.calls.at(-1)[0];
    expect([q.type, q.branch, q.userId, q.kind, q.from === q.to, q.beforeId]).toEqual([1, 3, 1, 'A', true, null]);
    expect(api.voucherTrailSummary.mock.calls.at(-1)[0].branch).toBe(3);
    expect(nav.mock.calls.at(-1)![1]!.queryParams).toMatchObject({ r: 'today', v: 1, l: 3, u: 1, k: 'A' });
    const n = api.voucherTrail.mock.calls.length;
    c.setDates('2026-12-31', '2026-12-01'); f.detectChanges();
    expect(api.voucherTrail.mock.calls.length).toBe(n); expect(text(f, '.state.err')).toContain('The From date is after the To date.');
  });

  it('comes back from a voucher to the same list, row and number of rows', async () => {
    const f = await create({ r: 'fy', v: '4', k: 'X', q: 'paid', at: '8', n: '220' }), q = api.voucherTrail.mock.calls[0][0];
    expect([q.type, q.kind, q.search, q.take]).toEqual([4, 'X', 'paid', 220]);
    expect(f.componentInstance.range()).toBe('fy'); expect(f.componentInstance.selectedId()).toBe(8);
  });

  it('Load more asks for the older ones; an answer to older filters is left out', async () => {
    const f = await create(), c = f.componentInstance;
    api.voucherTrail.mockReturnValue(ok({ rows: [row(3)], hasMore: false }));
    (el(f).querySelector('.more button') as HTMLButtonElement).click(); f.detectChanges();
    expect(api.voucherTrail.mock.calls.at(-1)[0].beforeId).toBe(7);
    expect(c.rows().map(r => r.auditId)).toEqual([9, 8, 7, 3]); expect(el(f).querySelector('.more')).toBeNull();
  });

  it('opens a voucher on its page, only in its own branch and with the right', async () => {
    const f = await create(), c = f.componentInstance, nav = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
    expect(nav.mock.calls[0][0]).toEqual(['/finance/vouchers/sales-invoice']);
    expect(nav.mock.calls[0][1]!.queryParams).toMatchObject({ open: 90, backName: 'Audit Trail' }); expect(nav.mock.calls[0][1]!.queryParams!['back']).toContain('at=9');
    c.openVoucher(CANCELLED); expect(toasts.flash.mock.calls.at(-1)[0]).toContain('is of Aluva: change to that branch');
    c.openVoucher(STOCK); expect(toasts.flash.mock.calls.at(-1)[0]).toContain('You do not have View');
    expect(nav.mock.calls.length).toBe(1);
  });

  it('prints every change of the filters, not only the ones loaded', async () => {
    const f = await create(), c = f.componentInstance, print = vi.spyOn((c as any).printer, 'print').mockImplementation(() => undefined);
    api.voucherTrail.mockReturnValue(ok({ rows: [row(3)], hasMore: false }));
    c.onPrint(); await new Promise(r => setTimeout(r));
    expect(api.voucherTrail.mock.calls.at(-1)[0]).toMatchObject({ beforeId: 7, take: 500 });
    const doc = print.mock.calls[0][0] as any;
    expect(doc.subtitle).toBe('Last 30 days · Changed and cancelled · 4 changes'); expect(doc.blocks[0].rows.length).toBe(4);
    expect(doc.blocks[0].rows[0].cells.at(-1)).toBe('Amount: 3,115.00 → 2,549.00; Item 1 (Compressor relay): 10 NOS × 264.00, GST 18% → 8 NOS × 270.00, GST 18%');
    expect(doc.blocks[0].rows[1].cells.at(-1)).toBe('Paid twice'); expect(c.rows().length).toBe(3);
  });

  it('without the right, or refused by the API, the page says so', async () => {
    let f = await create({}, false);
    expect(text(f, '.denied')).toContain('tick Finance Audit Trail'); expect(api.voucherTrail).not.toHaveBeenCalled();
    api.voucherTrail = vi.fn(() => throwError(() => ({ status: 403 })));
    f = await create(); expect(el(f).querySelector('.denied')).not.toBeNull();
    api.voucherTrail = vi.fn(() => of({ success: false, message: 'Finance is not set up.' }));
    f = await create(); expect(text(f, '.state.err')).toContain('Finance is not set up.'); expect(text(f, '.chips.lists')).toContain('Masters');
  });

  it('helpers', () => {
    expect(trailPage({ voucherTypeId: 7, withItems: true })!.path).toBe('/finance/vouchers/sales-return'); expect(trailPage({ voucherTypeId: 7, withItems: false })!.path).toBe('/finance/vouchers/credit-note');
    expect(trailPage({ voucherTypeId: 14, withItems: false })!.param).toBe('voucher'); expect(trailPage({ voucherTypeId: 99, withItems: false })).toBeNull();
    for (const t of [1, 2, 3, 4, 5, 6, 8, 10, 11, 12, 13, 15, 16, 17, 18, 20, 21, 22]) expect(trailPage({ voucherTypeId: t, withItems: false })).not.toBeNull();
    expect(laterText({ daysLater: 0, action: 'U' })).toBe(''); expect(laterText({ daysLater: 3, action: 'C' })).toBe(''); expect(laterText({ daysLater: 3, action: 'E' })).toBe('');
    expect(changeLine({ field: 'Reason', old: '', new: 'Paid twice' })).toBe('Reason: Paid twice');
  });

  it('the page shows the vouchers, and the masters when asked', () => {
    for (const [params, tag] of [[{}, 'app-finance-audit-vouchers'], [{ list: 'masters' }, 'app-finance-audit-trail']] as const) {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({ imports: [FinanceAuditPageComponent], providers: [provideRouter([]), { provide: FinanceService, useValue: { ...api, me: () => ok({ auditTrail: { view: false } }) } }, { provide: ToastService, useValue: toasts },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(params) }, queryParamMap: of(convertToParamMap(params)) } }] });
      const f = TestBed.createComponent(FinanceAuditPageComponent); f.detectChanges();
      expect(el(f).querySelector(tag)).not.toBeNull();
    }
  });
});
