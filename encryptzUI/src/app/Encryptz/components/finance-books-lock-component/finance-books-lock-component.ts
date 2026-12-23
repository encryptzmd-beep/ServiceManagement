import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { forkJoin } from 'rxjs';
import { BooksLockDto, FinanceAuditDto } from '../../Models/FinanceModels';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { DialogService } from '../../Services/dialog-service';
import { FinancePrintService } from '../finance-shell-component/finance-print';
import { TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';

// ── dates as yyyy-MM-dd, shown dd-MM-yyyy ──

export function isoDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function day(v?: string | null): string { return v ? v.substring(0, 10) : ''; }
export function showDay(v?: string | null): string { const d = day(v); return d ? `${d.substring(8, 10)}-${d.substring(5, 7)}-${d.substring(0, 4)}` : ''; }
export function addDays(iso: string, n: number): string { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); return isoDay(d); }

/** The quick dates: the end of last month, of the last quarter (Jun, Sep, Dec, Mar) and of the last financial year (31 March). */
export function lockChips(today: Date): { label: string; date: string }[] {
  const y = today.getFullYear(), m = today.getMonth();
  const month = new Date(y, m, 0);
  const quarter = new Date(y, Math.floor(m / 3) * 3, 0);
  const year = new Date(m >= 3 ? y : y - 1, 3, 0);
  return [
    { label: 'End of last month', date: isoDay(month) },
    { label: 'End of last quarter', date: isoDay(quarter) },
    { label: 'End of last year', date: isoDay(year) },
  ];
}

/** The same checks the API makes. reopen: the date moves back or is cleared, so a reason is needed. */
export function booksLockProblem(current: string, wanted: string, reason: string, today: string, booksStart: string): string | null {
  if (wanted === current) return 'The books are already locked up to that date.';
  if (wanted && wanted > today) return 'The books cannot be locked after today.';
  if (wanted && booksStart && wanted < addDays(booksStart, -1)) return 'The lock date cannot be before the books start.';
  const reopen = !!current && (!wanted || wanted < current);
  if (reopen && !reason.trim()) return 'Give the reason for reopening the books.';
  if (reason.trim().length > 300) return 'Keep the reason under 300 letters.';
  return null;
}

export { isLockedDay } from '../finance-vouchers-component/voucher-rules';

export interface LockHistoryRow { kind: 'Locked' | 'Reopened'; from: string; to: string; reason: string; user: string; at: string; }

/** History rows (fin.MasterAudit, entity BooksLock): a later date is a lock, an earlier one or none a reopen. */
export function lockHistory(rows: FinanceAuditDto[]): LockHistoryRow[] {
  const toIso = (v: string) => /^\d{2}-\d{2}-\d{4}$/.test(v) ? `${v.substring(6)}-${v.substring(3, 5)}-${v.substring(0, 2)}` : '';
  return rows.map(r => {
    let list: { field: string; old: string; new: string }[] = [];
    try { list = JSON.parse(r.changes || '[]'); } catch { list = []; }
    const date = list.find(c => c.field === 'Locked up to');
    const from = date?.old ?? '', to = date?.new ?? '';
    const a = toIso(from), b = toIso(to);
    const kind: LockHistoryRow['kind'] = a && (!b || b < a) ? 'Reopened' : 'Locked';
    return { kind, from, to, reason: list.find(c => c.field === 'Reason')?.new ?? '', user: r.userName ?? '', at: r.at };
  });
}

/**
 * Finance › Settings › Books Lock (page 26): one date for the tenant. No voucher dated on or before it is added, edited
 * or cancelled, and the opening balances are closed while the books start inside it. Reopen moves the date back (or
 * clears it) with a reason, for a correction; both are in the history. Lock and Reopen need Edit on Finance › Books Lock.
 */
@Component({
  selector: 'app-finance-books-lock',
  standalone: true,
  imports: [FormsModule, TransactionToolbarComponent],
  templateUrl: './finance-books-lock-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-books-lock-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceBooksLockComponent {
  private api = inject(FinanceService);
  private toasts = inject(ToastService);
  private ask = inject(DialogService);
  private printer = inject(FinancePrintService);

  readonly showDay = showDay;
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly canChange = signal(false);
  readonly lock = signal<BooksLockDto>({});
  readonly history = signal<LockHistoryRow[]>([]);
  readonly today = isoDay(new Date());
  readonly chips = lockChips(new Date());

  readonly current = computed(() => day(this.lock().lockedUpTo));
  readonly booksStart = computed(() => day(this.lock().booksStart));

  /** Lock the books */
  readonly lockDate = signal('');
  readonly lockCount = signal<number | null>(null);
  readonly lockProblem = computed(() => {
    const d = this.lockDate();
    if (!d) return 'Choose the date.';
    if (this.current() && d < this.current()) return 'That date is earlier than the lock: use Reopen to move it back.';
    return booksLockProblem(this.current(), d, '', this.today, this.booksStart());
  });
  readonly lockFrom = computed(() => this.current() ? addDays(this.current(), 1) : '');
  readonly countLine = computed(() => {
    const n = this.lockCount() ?? 0;
    return `${n} voucher${n === 1 ? ' is' : 's are'} dated ${this.lockFrom() ? 'from ' + showDay(this.lockFrom()) + ' ' : ''}to ${showDay(this.lockDate())} and will be locked with this date.`;
  });
  readonly lockedLine = computed(() => {
    const l = this.lock();
    return `Locked by ${l.lockedByName || 'a user'}${l.lockedAt ? ' on ' + showDay(l.lockedAt) + ' ' + l.lockedAt.substring(11, 16) : ''} · for all branches`;
  });

  /** Reopen for correction */
  readonly reopening = signal(false);
  readonly keepUpTo = signal('');
  readonly reason = signal('');
  readonly reopenError = signal('');
  readonly reopenFrom = computed(() => this.keepUpTo() ? addDays(this.keepUpTo(), 1) : '');

  constructor() { this.load(); }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    forkJoin({ me: this.api.me(), lock: this.api.getBooksLock(), audit: this.api.getAudit('BooksLock', 0) }).subscribe({
      next: ({ me, lock, audit }) => {
        this.loading.set(false);
        if (!lock.success) { this.error.set(lock.message || 'Could not open the books lock.'); return; }
        this.canChange.set(!!me.data?.booksLock?.edit);
        this.lock.set(lock.data ?? {});
        this.history.set(lockHistory(audit.success ? audit.data ?? [] : []));
        const first = this.chips.find(c => c.date > this.current() && c.date <= this.today);
        this.setLockDate(first?.date ?? (this.current() < this.today ? this.today : this.chips[0].date));
      },
      error: e => { this.loading.set(false); this.error.set(e?.error?.message || 'Could not open the books lock.'); },
    });
  }

  setLockDate(v: string): void {
    this.lockDate.set(v || '');
    this.lockCount.set(null);
    if (!v || this.lockProblem()) return;
    this.api.booksLockCount(v).subscribe({ next: r => { if (r.success && this.lockDate() === v) this.lockCount.set(r.data ?? 0); }, error: () => {} });
  }

  async onLock(): Promise<void> {
    const d = this.lockDate();
    if (!this.canChange() || this.busy() || this.lockProblem()) return;
    const n = this.lockCount();
    const ok = await this.ask.confirm({
      message: `Lock the books up to ${showDay(d)}?${n != null ? ` ${n} more voucher${n === 1 ? '' : 's'} will be locked.` : ''} Vouchers on or before that date cannot be added, edited or cancelled.`,
      okText: 'Lock',
    });
    if (ok) this.save(d, null);
  }

  openReopen(): void {
    if (!this.canChange() || !this.current()) return;
    this.keepUpTo.set('');
    this.reason.set('');
    this.reopenError.set('');
    this.reopening.set(true);
  }
  closeReopen(): void { this.reopening.set(false); }

  onReopen(): void {
    const keep = this.keepUpTo();
    if (keep && keep >= this.current()) { this.reopenError.set(`Choose a date before ${showDay(this.current())}, or leave it empty to remove the lock.`); return; }
    const problem = booksLockProblem(this.current(), keep, this.reason(), this.today, this.booksStart());
    if (problem) { this.reopenError.set(problem); return; }
    this.save(keep || null, this.reason().trim());
  }

  private save(lockedUpTo: string | null, reason: string | null): void {
    this.busy.set(true);
    this.api.saveBooksLock({ lockedUpTo, reason }).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { if (this.reopening()) this.reopenError.set(r.message || 'Not saved.'); else this.toasts.flash(r.message || 'Not saved.', 'error'); return; }
        this.toasts.flash(r.message || 'Saved.');
        this.reopening.set(false);
        this.load();
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not saved.', 'error'); },
    });
  }

  /** Print (Alt+P): the lock and its history inside the tenant's letterhead. */
  onPrint(): void {
    const l = this.lock();
    this.printer.print({
      title: 'Books Lock',
      subtitle: this.current() ? `Locked up to ${showDay(this.current())}` : 'The books are open',
      blocks: [
        { kind: 'fields', fields: [
          ['Locked up to', this.current() ? showDay(this.current()) : 'No lock'],
          ['Locked by', l.lockedByName || '—'], ['On', l.lockedAt ? showDay(l.lockedAt) + ' ' + l.lockedAt.substring(11, 16) : '—'],
          ['Books start', showDay(this.booksStart()) || '—'],
        ] },
        { kind: 'table', heading: 'History', columns: [{ title: 'What' }, { title: 'Date' }, { title: 'By' }, { title: 'When' }, { title: 'Reason' }],
          rows: this.history().map(h => ({ cells: [h.kind, h.kind === 'Locked' ? h.to : `${h.from} → ${h.to}`, h.user, showDay(h.at) + ' ' + h.at.substring(11, 16), h.reason] })) },
      ],
    });
  }
}
