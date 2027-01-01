import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { FinanceDuplicateDialogComponent } from './finance-duplicate-dialog';

const PREVIEW = {
  voucherId: 12, voucherTypeId: 5, voucherNo: 'JV/0012', voucherTypeName: 'Journal', amount: 25000, linesText: 'Dr Rent 25,000.00', billWise: [],
  count: 2, total: 50000, rows: [
    { date: '2027-01-15T00:00:00', number: 'JV/0013', ok: true },
    { date: '2027-02-15T00:00:00', number: 'JV/0014', ok: true },
    { date: '2027-03-15T00:00:00', ok: false, problem: 'More than a year ahead.' },
  ],
};

describe('FinanceDuplicateDialogComponent', () => {
  const ok = (data: any, message = '') => of({ success: true, message, data });
  let api: any;

  const create = async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [FinanceDuplicateDialogComponent], providers: [provideRouter([]), { provide: FinanceService, useValue: api }] });
    const f = TestBed.createComponent(FinanceDuplicateDialogComponent);
    f.componentInstance.voucherId = 12;
    f.componentInstance.voucherDate = '2026-12-15T00:00:00';
    f.detectChanges();
    await new Promise(r => setTimeout(r));
    f.detectChanges();
    return f;
  };

  beforeEach(() => {
    api = {
      duplicatePreview: vi.fn(() => ok(structuredClone(PREVIEW))),
      duplicate: vi.fn(() => ok({ batchId: 3, batchNo: 'B-0003', count: 2, total: 50000, voucherNos: ['JV/0013', 'JV/0014'], skipped: 1 }, '2 vouchers made.')),
    };
  });

  it('starts with the next three months on the voucher\'s day and shows the skipped date with its reason', async () => {
    const f = await create();
    expect(api.duplicatePreview).toHaveBeenCalledWith({ voucherId: 12, mode: 'month', from: '2027-01-01', to: '2027-03-31', day: 15, addMonth: false });
    const text = (f.nativeElement as HTMLElement).textContent!;
    expect(text).toContain('JV/0013');
    expect(text).toContain('More than a year ahead.');
  });

  it('Ctrl+A makes the batch and tells the voucher numbers; Esc closes', async () => {
    const f = await create();
    const done = vi.fn(); const closed = vi.fn();
    f.componentInstance.done.subscribe(done);
    f.componentInstance.closed.subscribe(closed);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true }));
    expect(api.duplicate).toHaveBeenCalledWith(expect.objectContaining({ voucherId: 12, mode: 'month' }));
    expect(done).toHaveBeenCalledWith(['JV/0013', 'JV/0014']);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(closed).toHaveBeenCalled();
  });

  it('picked dates are sent in order, once each', async () => {
    const f = await create();
    const c = f.componentInstance;
    c.setMode('dates');
    c.addDate('2027-02-10'); c.addDate('2027-01-10'); c.addDate('2027-02-10');
    expect(api.duplicatePreview).toHaveBeenLastCalledWith({ voucherId: 12, mode: 'dates', dates: ['2027-01-10', '2027-02-10'], addMonth: false });
  });
});
