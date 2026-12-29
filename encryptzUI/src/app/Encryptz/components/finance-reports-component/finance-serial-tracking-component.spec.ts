import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { CARDS, cardCount, moveText, nowText, piecesText, scanned, stateText, warrantyClass, warrantyLeft } from './serial-tracking-rules';
import { FinanceSerialTrackingComponent } from './finance-serial-tracking-component';

const row = (serialNo: string, state: number, x: any = {}) => ({
  itemId: 4, itemName: 'Split AC 1.5 ton', code: 'SAC-15', serialNo, state, whereName: state === 1 ? 'Back store' : 'ABC Hospital', outDate: null, outVoucherId: null, outTypeId: null, outVoucherNo: null,
  warrantyMonths: null, warrantyTill: null, daysLeft: null, inDate: '2026-12-23T00:00:00', inVoucherId: 44, inTypeId: 12, inVoucherNo: 'GRN/0003', inFrom: 'Joseph Engineering Works', ...x });
const sold = (serialNo: string, daysLeft: number, till: string) => row(serialNo, 2, { outDate: '2026-12-24T00:00:00', outVoucherId: 58, outTypeId: 1, outVoucherNo: 'INV/0003', warrantyMonths: 12, warrantyTill: till, daysLeft });
const ROWS = [sold('SN1', 359, '2027-12-23T00:00:00'), sold('SN10', -6, '2026-12-23T00:00:00'), row('SN2', 1)];
/** 29-12-2026, as in the approved mock. */
const LIST = { on: '2026-12-29T00:00:00', counts: { pieces: 3, inStock: 1, withCustomers: 2, ending: 0, ended: 1, other: 0 }, rows: ROWS, items: [{ itemId: 4, name: 'Split AC 1.5 ton', code: 'SAC-15' }], godowns: [{ godownId: 3, name: 'Back store' }] };
const DETAIL = {
  on: LIST.on, piece: ROWS[0], papers: { phone: '0484 270 0000', invoiceId: null, invoiceNo: null, billId: 45, billNo: 'PI/0009' },
  lines: [
    { moveId: 1, moveDate: '2026-12-23T00:00:00', voucherId: 44, voucherTypeId: 12, voucherNo: 'GRN/0003', partyName: 'Joseph Engineering Works', godownName: 'Back store', direction: 1 },
    { moveId: 2, moveDate: '2026-12-24T00:00:00', voucherId: 80, voucherTypeId: 20, voucherNo: 'GT/0002', partyName: 'to Main godown', godownName: 'Back store', direction: 0 },
    { moveId: 3, moveDate: '2026-12-24T00:00:00', voucherId: 58, voucherTypeId: 1, voucherNo: 'INV/0003', partyName: 'ABC Hospital', godownName: 'Main godown', direction: -1 }],
};

describe('Serial Tracking rules', () => {
  it('what is left of the warranty; the last day still counts', () => {
    expect([359, 1, 0, -1, -6, null].map(warrantyLeft)).toEqual(['359 days left', '1 day left', 'ends today', 'ended 1 day ago', 'ended 6 days ago', '']);
    expect([31, 30, 0, -1, null].map(warrantyClass)).toEqual(['', 'soon', 'soon', 'expired', '']);
  });
  it('where a piece is, in words', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(stateText)).toEqual(['In stock', 'With customer', 'At job worker', 'Back to supplier', 'To another branch', 'Used', 'Not found', 'Lost at job worker']);
    expect([ROWS[2], ROWS[0], row('X', 5, { whereName: 'Aluva' }), row('X', 6, { whereName: null })].map(nowText)).toEqual(['In stock, Back store', 'Now with ABC Hospital', 'To another branch: Aluva', 'Used']);
    expect(DETAIL.lines.map(moveText)).toEqual(['In', 'Moved', 'Out']);
    expect([piecesText(1), piecesText(1228)]).toEqual(['1 serial number', '1,228 serial numbers']);
  });
  it('the cards and what is on each', () => { expect([0, ...CARDS.map(c => c.id)].map(id => cardCount(LIST.counts, id))).toEqual([3, 1, 2, 0, 1, 0]); });
  it('a scan opens the exact number, or the only one found; else nothing', () => {
    expect(scanned(ROWS, 3, ' sn1 ')?.serialNo).toBe('SN1');
    expect(scanned(ROWS, 3, 'sn')).toBeNull();
    expect(scanned([ROWS[2]], 1, 'N2')?.serialNo).toBe('SN2');
    expect(scanned([ROWS[0], { ...ROWS[0], itemId: 5 }], 2, 'SN1')).toBeNull();      // the same number on two items
    expect(scanned(ROWS, 1, '')).toBeNull();
  });
});

describe('FinanceSerialTrackingComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  let api: any;
  const create = async (query = '', rights: any = { serialTracking: { view: true }, salesInvoice: { view: true } }) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, ...rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [FinanceSerialTrackingComponent], providers: [provideRouter([{ path: '**', component: FinanceSerialTrackingComponent }]), { provide: FinanceService, useValue: api }] });
    const router = TestBed.inject(Router);
    await router.navigateByUrl(`/finance/reports/serials${query}`);
    const fixture = TestBed.createComponent(FinanceSerialTrackingComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise(r => setTimeout(r));
    fixture.detectChanges();
    return { fixture, router, c: fixture.componentInstance, el: fixture.nativeElement as HTMLElement, text: () => (fixture.nativeElement as HTMLElement).textContent! };
  };
  beforeEach(() => { api = { serials: vi.fn(() => ok(LIST)), serial: vi.fn(() => ok(DETAIL)) }; });

  it('shows every piece with its place and warranty; a card asks for its pieces, pressed again for all', async () => {
    const { c, el, text } = await create();
    await new Promise(r => setTimeout(r));
    if (el.isConnected) expect(document.activeElement).toBe(el.querySelector('.find-box'));      // ready for a scan
    expect(api.serials).toHaveBeenLastCalledWith({ card: 0, itemId: null, godownId: null, find: '', skip: 0, take: 100 });
    for (const t of ['359 days left', 'ended 6 days ago', 'With customer', 'Back store', '3 serial numbers']) expect(text()).toContain(t);
    el.querySelectorAll<HTMLButtonElement>('.bc')[3].click();
    expect(api.serials.mock.lastCall[0].card).toBe(4);
    expect(c.total()).toBe(1);
    c.setCard(4);
    expect(api.serials.mock.lastCall[0].card).toBe(0);
  });

  it('a scanned number and Enter open the piece at once, before the wait of the find is over', async () => {
    const { fixture, el, text, c } = await create();
    const box = el.querySelector<HTMLInputElement>('.find-box')!;
    box.value = 'SN1';
    box.dispatchEvent(new Event('input'));
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    fixture.detectChanges();
    expect(api.serials).toHaveBeenCalledTimes(2);
    expect(api.serial).toHaveBeenCalledWith(4, 'SN1');
    for (const t of ['Now with ABC Hospital', '0484 270 0000', '24-12-2026', '12 months', '23-12-2027', 'PI/0009', 'to Main godown', 'Moved']) expect(text()).toContain(t);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(c.open()).toBeNull();
    expect(c.rows()[c.cursor()].serialNo).toBe('SN1');
  });

  it('several found: a typed find does not open one by chance; Enter again opens the row of the cursor', async () => {
    const { c, el } = await create();
    const box = el.querySelector<HTMLInputElement>('.find-box')!, enter = () => box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    box.value = 'split';
    box.dispatchEvent(new Event('input'));
    enter();
    expect(c.open()).toBeNull();
    c.pick(2);
    enter();
    expect(c.open()?.serialNo).toBe('SN2');
  });

  it('Enter on a movement opens its voucher with a way back; a missing right does not', async () => {
    const { c, router } = await create('?item=4&serial=SN1&row=58');
    expect(c.cursor()).toBe(2);                     // the row it came back to
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    c.openDoc(DETAIL.lines[0]);                     // no Goods Received right
    expect(nav).not.toHaveBeenCalled();
    c.openDoc(DETAIL.lines[2]);
    const [to, x] = nav.mock.calls[0] as any;
    expect(to).toEqual(['/finance/vouchers/sales-invoice']);
    expect(x.queryParams).toMatchObject({ open: 58, backName: 'Serial number SN1' });
    expect(x.queryParams.back).toContain('row=58');
  });

  it('Show more adds the next part, no row twice', async () => {
    api.serials = vi.fn(() => ok({ ...LIST, counts: { ...LIST.counts, pieces: 5 } }));
    const { c, el } = await create();
    api.serials = vi.fn(() => ok({ ...LIST, counts: { ...LIST.counts, pieces: 5 }, rows: [ROWS[2], row('SN3', 1), row('SN4', 1)] }));
    el.querySelector<HTMLButtonElement>('.more button')!.click();
    expect(api.serials.mock.lastCall![0]).toMatchObject({ skip: 3, take: 100 });
    expect(c.rows().map(r => r.serialNo)).toEqual(['SN1', 'SN10', 'SN2', 'SN3', 'SN4']);
  });

  it('the prints hold every piece of the filters, and the life of one', async () => {
    const { c } = await create('?c=2');
    const p = await c.listPrint(), t = p.blocks[1] as any;
    expect(api.serials.mock.lastCall[0]).toMatchObject({ card: 2, skip: 0, take: 5000 });
    expect(t.rows).toHaveLength(4);
    expect(t.rows.every((r: any) => r.cells.length === t.columns.length)).toBe(true);
    expect(t.rows[1].cells[5]).toBe('23-12-2026 (ended 6 days ago)');
    c.openRow(c.rows()[0]);
    const one = c.piecePrint();
    expect((one.blocks[0] as any).fields).toContainEqual(['Warranty till', '23-12-2027']);
    expect((one.blocks[1] as any).rows[1].cells).toEqual(['24-12-2026', 'GT/0002', 'Godown Transfer', 'to Main godown', 'Back store', 'Moved']);
  });

  it('asks for the right', async () => {
    const { text } = await create('', {});
    expect(text()).toContain('You do not have View on Finance › Serial Tracking');
    expect(api.serials).not.toHaveBeenCalled();
  });
});
