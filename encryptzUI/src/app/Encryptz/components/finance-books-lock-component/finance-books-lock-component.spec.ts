import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { DialogService } from '../../Services/dialog-service';
import { ToastService } from '../../Services/toast-service';
import { FinanceBooksLockComponent, booksLockProblem, isLockedDay, lockChips, lockHistory, showDay } from './finance-books-lock-component';
import { lockedMessage } from '../finance-vouchers-component/voucher-rules';

const AUDIT = [
  { auditId: 3, entityName: 'BooksLock', entityId: 0, action: 'U', userName: 'Anitha Mathew', at: '2026-05-15T10:42:00',
    changes: JSON.stringify([{ field: 'Locked up to', old: '31-12-2025', new: '31-03-2026' }]) },
  { auditId: 2, entityName: 'BooksLock', entityId: 0, action: 'U', userName: 'Anitha Mathew', at: '2026-05-02T18:05:00',
    changes: JSON.stringify([{ field: 'Locked up to', old: '31-03-2026', new: '31-12-2025' }, { field: 'Reason', old: '', new: 'Correct the March GST entry' }]) },
  { auditId: 1, entityName: 'BooksLock', entityId: 0, action: 'U', userName: 'Anitha Mathew', at: '2026-04-30T17:20:00',
    changes: JSON.stringify([{ field: 'Locked up to', old: 'No lock', new: '31-03-2026' }]) },
];

describe('books lock rules', () => {
  it('offers the end of last month, quarter and financial year', () => {
    expect(lockChips(new Date(2026, 11, 23)).map(c => c.date)).toEqual(['2026-11-30', '2026-09-30', '2026-03-31']);
    expect(lockChips(new Date(2027, 1, 10)).map(c => c.date)).toEqual(['2027-01-31', '2026-12-31', '2026-03-31']);
    expect(lockChips(new Date(2027, 3, 5)).map(c => c.date)).toEqual(['2027-03-31', '2027-03-31', '2027-03-31']);
  });

  it('checks like the API: not after today, not before the books start, a reason to reopen', () => {
    expect(booksLockProblem('', '2026-11-30', '', '2026-12-23', '2026-04-01')).toBeNull();
    expect(booksLockProblem('2026-11-30', '2026-11-30', '', '2026-12-23', '')).toContain('already locked');
    expect(booksLockProblem('', '2026-12-24', '', '2026-12-23', '')).toContain('after today');
    expect(booksLockProblem('', '2026-03-30', '', '2026-12-23', '2026-04-01')).toContain('before the books start');
    expect(booksLockProblem('', '2026-03-31', '', '2026-12-23', '2026-04-01')).toBeNull();
    expect(booksLockProblem('2026-11-30', '2026-09-30', ' ', '2026-12-23', '')).toContain('reason');
    expect(booksLockProblem('2026-11-30', '', 'Correct GST', '2026-12-23', '')).toBeNull();
  });

  it('reads the history as locks and reopens, and knows a locked day', () => {
    const h = lockHistory(AUDIT as any);
    expect(h.map(r => r.kind)).toEqual(['Locked', 'Reopened', 'Locked']);
    expect(h[1]).toEqual(expect.objectContaining({ from: '31-03-2026', to: '31-12-2025', reason: 'Correct the March GST entry' }));
    expect(isLockedDay('2026-03-31T00:00:00', '2026-03-31')).toBe(true);
    expect(isLockedDay('2026-04-01', '2026-03-31T00:00:00')).toBe(false);
    expect(isLockedDay('2026-03-01', null)).toBe(false);
    expect(showDay('2026-03-31T00:00:00')).toBe('31-03-2026');
    expect(lockedMessage('2026-03-31T00:00:00')).toBe('Books are locked up to 31-03-2026. Choose a later date, or reopen the books for correction.');
  });
});

describe('FinanceBooksLockComponent', () => {
  const ok = (data: any, message = '') => of({ success: true, message, data });
  let api: any;
  let dialog: any;

  const create = (edit = true, lockedUpTo: string | null = '2026-03-31T00:00:00') => {
    api.me = () => ok({ userId: 11, isOwner: false, enabled: true, booksLock: { view: true, edit } });
    api.getBooksLock = vi.fn(() => ok({ lockedUpTo, lockedByName: 'Anitha Mathew', lockedAt: '2026-05-15T10:42:00', booksStart: '2025-04-01T00:00:00' }));
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceBooksLockComponent],
      providers: [provideRouter([]), { provide: FinanceService, useValue: api }, { provide: DialogService, useValue: dialog }, { provide: ToastService, useValue: { flash: vi.fn() } }],
    });
    const fixture = TestBed.createComponent(FinanceBooksLockComponent);
    fixture.detectChanges();
    return fixture;
  };
  const el = (f: any) => f.nativeElement as HTMLElement;

  beforeEach(() => {
    dialog = { confirm: vi.fn(async () => true) };
    api = {
      getAudit: vi.fn(() => ok(AUDIT)), booksLockCount: vi.fn(() => ok(1284)),
      saveBooksLock: vi.fn(() => ok(0, 'The books are locked.')),
    };
  });

  it('shows the lock, who set it, the count for the new date and the history', () => {
    const f = create();
    expect(api.getAudit).toHaveBeenCalledWith('BooksLock', 0);
    const text = el(f).textContent!;
    expect(text).toContain('Books are locked up to 31-03-2026');
    expect(text).toContain('Locked by Anitha Mathew on 15-05-2026 10:42');
    expect(el(f).querySelectorAll('.hist .h').length).toBe(3);
    expect(text).toContain('"Correct the March GST entry"');
    expect(f.componentInstance.lockDate() > '2026-03-31').toBe(true);
    expect(text).toContain('1284 vouchers are dated from 01-04-2026');
  });

  it('locks after the confirm', async () => {
    const f = create();
    const c = f.componentInstance;
    c.setLockDate('2026-09-30'); f.detectChanges();
    await c.onLock();
    expect(dialog.confirm).toHaveBeenCalled();
    expect(api.saveBooksLock).toHaveBeenCalledWith({ lockedUpTo: '2026-09-30', reason: null });
  });

  it('an earlier date is a reopen: Lock is off, Reopen needs a reason', () => {
    const f = create();
    const c = f.componentInstance;
    c.setLockDate('2026-02-28'); f.detectChanges();
    expect(c.lockProblem()).toContain('use Reopen');
    expect((el(f).querySelector('.btn.navy') as HTMLButtonElement).disabled).toBe(true);

    (el(f).querySelector('.reopen-btn') as HTMLButtonElement).click(); f.detectChanges();
    expect(el(f).textContent).toContain('Reopen for correction');
    expect(el(f).textContent).toContain('Every voucher up to 31-03-2026');
    c.keepUpTo.set('2025-12-31');
    c.onReopen(); f.detectChanges();
    expect(c.reopenError()).toContain('reason');
    expect(api.saveBooksLock).not.toHaveBeenCalled();
    c.reason.set('Correct the March GST entry');
    c.onReopen();
    expect(api.saveBooksLock).toHaveBeenCalledWith({ lockedUpTo: '2025-12-31', reason: 'Correct the March GST entry' });
  });

  it('without the right it is read only', async () => {
    const f = create(false);
    await f.whenStable(); f.detectChanges();
    expect(el(f).textContent).toContain('Read only');
    expect(el(f).querySelector('.reopen-btn')).toBeNull();
    expect((el(f).querySelector('#bl-date') as HTMLInputElement).disabled).toBe(true);
  });

  it('with no lock the books are open', () => {
    const f = create(true, null);
    expect(el(f).textContent).toContain('The books are open');
    expect(el(f).querySelector('.reopen-btn')).toBeNull();
  });
});
