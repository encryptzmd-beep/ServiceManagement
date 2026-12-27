import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { forkJoin } from 'rxjs';
import { ClosingStockDto, ClosingStockPageDto, ClosingStockValueDto, FinanceAuditDto, FinanceMe } from '../../Models/FinanceModels';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { money } from '../finance-ledgers-component/finance-masters';
import { FinanceBackTo, financeBackTo } from '../finance-shell-component/finance-back';
import { FinanceHistoryComponent } from '../finance-shell-component/finance-history';
import { FinancePrintService, PrintRow } from '../finance-shell-component/finance-print';
import { dmy, ymd } from '../finance-vouchers-component/voucher-rules';
import { TransactionMode, TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';

export interface ClosingStockForm { closingStockId: number; asOn: string; amount: string; note: string; version: number | null; }

/** "10,81,953.67" → 1081953.67; null when it is not an amount with at most two decimals. */
export function stockAmount(text: string): number | null {
  const t = text.replace(/[,\s]/g, '');
  return /^\d{1,13}(\.\d{0,2})?$/.test(t) ? Number(t) : null;
}

/** The last day of the financial year a day is in. */
export function yearEnd(day: string): string {
  const y = Number(day.slice(0, 4)), m = Number(day.slice(5, 7));
  return `${m >= 4 ? y + 1 : y}-03-31`;
}

/** Entered − Stock Summary, with its sign; "—" when they agree. */
export function stockDifference(entered: number, stock: number): string {
  const d = Math.round((entered - stock) * 100) / 100;
  return Math.abs(d) < 0.005 ? '—' : (d < 0 ? '−' : '+') + money(d);
}

/** The same checks the API makes, so the form says what is wrong before saving. */
export function closingStockProblem(f: ClosingStockForm, page: ClosingStockPageDto, today: string): string | null {
  if (!f.asOn) return 'Enter the date.';
  const start = ymd(page.booksStart), lock = ymd(page.lockedUpTo);
  if (start && f.asOn < start) return `The books start on ${dmy(start)}. Choose a later date.`;
  if (lock && f.asOn <= lock) return `Books are locked up to ${dmy(lock)}. Choose a later date.`;
  if (f.asOn > yearEnd(today)) return 'The date is after this financial year.';
  if (page.entries.some(e => e.closingStockId !== f.closingStockId && ymd(e.asOn) === f.asOn)) return `The closing stock on ${dmy(f.asOn)} is already entered. Open it to change it.`;
  if (!f.amount.trim()) return 'Enter the closing stock value (0 when there is no stock).';
  if (stockAmount(f.amount) === null) return 'Enter the closing stock value as an amount with at most two decimals.';
  if (f.note.trim().length > 200) return 'The note is at most 200 characters.';
  return null;
}

/**
 * Finance › Inventory › Closing Stock (page 38, approved mock docs/mockups/finance-closing-stock.html): the value of the
 * branch's stock on a date, entered by the user as in Tally's Balance Sheet. The Profit & Loss and the Balance Sheet use the
 * last entry on or before their last day. ?on=yyyy-MM-dd selects that date, &new=1 starts a new one; &back= returns to the report.
 * Keys: Alt+N new, Alt+E / Enter edit, Ctrl+A save, Esc discard, Alt+D delete, ↑ ↓ / PgUp PgDn move.
 */
@Component({
  selector: 'app-finance-closing-stock',
  standalone: true,
  imports: [FormsModule, TransactionToolbarComponent, FinanceHistoryComponent],
  templateUrl: './finance-closing-stock-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-closing-stock-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceClosingStockComponent {
  private ask = inject(DialogService);
  private api = inject(FinanceService);
  private toasts = inject(ToastService);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);

  readonly money = money;
  readonly dmy = dmy;
  readonly diff = stockDifference;
  readonly today = ymd(new Date());

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly me = signal<FinanceMe | null>(null);
  readonly page = signal<ClosingStockPageDto | null>(null);
  readonly selectedId = signal<number | null>(null);
  readonly mode = signal<TransactionMode>('view');
  readonly form = signal<ClosingStockForm | null>(null);
  readonly formError = signal('');
  /** The Stock Summary's value on the form's date. */
  readonly stock = signal<ClosingStockValueDto | null>(null);
  readonly history = signal<FinanceAuditDto[] | null>(null);
  readonly backTo = signal<FinanceBackTo | null>(null);

  readonly rights = computed(() => this.me()?.closingStock);
  readonly readOnly = computed(() => { const r = this.rights(); return !r?.create && !r?.edit && !r?.delete; });
  readonly entries = computed(() => this.page()?.entries ?? []);
  readonly showValue = computed(() => !!this.page()?.showValue);
  readonly branchName = computed(() => this.page()?.branchName ?? '');
  readonly year = computed(() => { const e = yearEnd(this.today); return `${Number(e.slice(0, 4)) - 1}-${e.slice(2, 4)}`; });
  readonly selected = computed(() => this.entries().find(e => e.closingStockId === this.selectedId()) ?? null);
  readonly editing = computed(() => this.mode() !== 'view');
  readonly lockedOn = (e: ClosingStockDto | null): boolean => { const l = ymd(this.page()?.lockedUpTo); return !!e && !!l && ymd(e.asOn) <= l; };

  // ── toolbar ──
  readonly toolbarMode = computed<TransactionMode>(() => this.mode() === 'new' ? 'edit' : this.mode());
  readonly canNew = computed(() => !!this.rights()?.create && !!this.page());
  readonly canEdit = computed(() => !!this.rights()?.edit && !this.editing() && !!this.selected() && !this.lockedOn(this.selected()));
  readonly canDelete = computed(() => !!this.rights()?.delete && !this.editing() && !!this.selected() && !this.lockedOn(this.selected()));
  readonly canSave = computed(() => this.editing() && !!(this.mode() === 'new' ? this.rights()?.create : this.rights()?.edit));
  readonly position = computed(() => {
    const list = this.entries(), at = list.findIndex(e => e.closingStockId === this.selectedId());
    return { prev: at > 0 ? list[at - 1].closingStockId : null, next: at >= 0 && at < list.length - 1 ? list[at + 1].closingStockId : null };
  });

  constructor() {
    const q = this.route.snapshot.queryParamMap;
    this.backTo.set(financeBackTo(q.get('back'), q.get('backName')));
    this.load(undefined, q.get('on') ?? '', q.get('new') === '1');
  }

  load(selectId?: number, on = '', startNew = false): void {
    this.loading.set(!this.page());
    this.error.set('');
    forkJoin({ me: this.api.me(), page: this.api.closingStock() }).subscribe({
      next: r => {
        this.loading.set(false);
        this.me.set(r.me.data ?? null);
        if (!r.page.success || !r.page.data) { this.error.set(r.page.message || 'Could not load the closing stock.'); return; }
        this.page.set(r.page.data);
        const list = this.entries(), keep = selectId ?? this.selectedId();
        const found = list.find(e => on ? ymd(e.asOn) === on : e.closingStockId === keep) ?? list[0];
        this.select(found?.closingStockId ?? null);
        if (startNew && this.canNew() && !(on && list.some(e => ymd(e.asOn) === on))) this.onNew(on);
      },
      error: e => {
        this.loading.set(false);
        this.error.set(e?.status === 403 ? 'You do not have View on Finance › Closing Stock. Ask the owner to tick it in Users & Roles.'
          : 'Could not load the closing stock. Please try again.');
      },
    });
  }

  select(id: number | null): void {
    if (this.editing()) return;
    this.selectedId.set(id);
    this.history.set(null);
    if (id) this.api.getAudit('ClosingStock', id).subscribe(r => { if (this.selectedId() === id) this.history.set(r.success && r.data ? r.data : []); });
  }

  // ── toolbar actions ──

  onNew(on = ''): void {
    if (!this.canNew() || this.editing()) return;
    this.start({ closingStockId: 0, asOn: on || this.today, amount: '', note: '', version: null }, 'new');
  }

  onEdit(): void {
    const e = this.selected();
    if (!this.canEdit() || !e) return;
    this.start({ closingStockId: e.closingStockId, asOn: ymd(e.asOn), amount: money(e.amount), note: e.note ?? '', version: e.version ?? null }, 'edit');
  }

  private start(f: ClosingStockForm, mode: TransactionMode): void {
    this.form.set(f);
    this.formError.set('');
    this.mode.set(mode);
    this.loadValue();
    setTimeout(() => (this.host.nativeElement.querySelector(mode === 'new' ? '[name="asOn"]' : '[name="amount"]') as HTMLElement | null)?.focus());
  }

  onDiscard(): void { this.form.set(null); this.formError.set(''); this.mode.set('view'); }

  onSave(): void {
    const f = this.form(), page = this.page();
    if (!f || !page || !this.canSave() || this.busy()) return;
    const problem = closingStockProblem(f, page, this.today);
    if (problem) { this.formError.set(problem); return; }
    this.busy.set(true);
    this.api.saveClosingStock({ closingStockId: f.closingStockId, asOn: f.asOn, amount: stockAmount(f.amount)!, note: f.note.trim(), version: f.version }).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { this.formError.set(r.message || 'Not saved.'); return; }
        this.toasts.flash(r.message || 'Closing stock saved.');
        this.onDiscard();
        this.load(r.data ?? undefined);
      },
      error: e => { this.busy.set(false); this.formError.set(e?.error?.message || 'Not saved.'); },
    });
  }

  async onDelete(): Promise<void> {
    const e = this.selected();
    if (!e || !this.canDelete() || this.busy()) return;
    if (!(await this.ask.confirm(`Delete the closing stock ${money(e.amount)} on ${dmy(e.asOn)}? The Profit & Loss and the Balance Sheet then use the entry before it.`))) return;
    this.busy.set(true);
    this.api.deleteClosingStock(e.closingStockId, e.version ?? 0).subscribe({
      next: r => {
        this.busy.set(false);
        this.toasts.flash(r.message || (r.success ? 'Closing stock deleted.' : 'Not deleted.'), r.success ? undefined : 'error');
        this.load();
      },
      error: x => { this.busy.set(false); this.toasts.flash(x?.error?.message || 'Not deleted.', 'error'); },
    });
  }

  onPrevious(): void { this.go(this.position().prev); }
  onNext(): void { this.go(this.position().next); }
  private go(id: number | null): void {
    if (!id) return;
    this.select(id);
    setTimeout(() => (this.host.nativeElement.querySelector('.s.sel') as HTMLElement | null)?.scrollIntoView?.({ block: 'nearest' }));
  }

  async goBack(): Promise<void> {
    const b = this.backTo();
    if (!b) return;
    if (this.editing() && !(await this.ask.confirm('Leave without saving the changes?'))) return;
    this.router.navigateByUrl(b.url);
  }

  // ── the form ──

  patch(change: Partial<ClosingStockForm>): void {
    const f = this.form();
    if (!f) return;
    this.form.set({ ...f, ...change });
    this.formError.set('');
    if (change.asOn !== undefined) this.loadValue();
  }
  /** On leaving the box: 1081953.67 → 10,81,953.67. */
  tidyAmount(): void {
    const f = this.form(), n = f ? stockAmount(f.amount) : null;
    if (f && n !== null) this.form.set({ ...f, amount: money(n) });
  }
  useValue(): void { const v = this.stock(); if (v && v.stockValue >= 0) this.patch({ amount: money(v.stockValue) }); }

  private loadValue(): void {
    this.stock.set(null);
    const on = this.form()?.asOn ?? '';
    // a year being typed (0002, 0020) is not asked for
    if (!this.showValue() || !/^2\d{3}-\d{2}-\d{2}$/.test(on)) return;
    this.api.closingStockValue(on).subscribe({
      next: r => { if (r.success && r.data && this.form()?.asOn === on) this.stock.set(r.data); },
      error: () => { },
    });
  }

  /** Print (Alt+P): the entries of the branch inside the tenant's letterhead. Never the screen. */
  onPrint(): void {
    const p = this.page();
    if (!p) return;
    const v = this.showValue();
    const rows: PrintRow[] = this.entries().map(e => ({ cells: [dmy(e.asOn), money(e.amount), ...(v ? [money(e.stockValue), this.diff(e.amount, e.stockValue ?? 0)] : []), e.note ?? '', e.userName ?? ''] }));
    rows.push({ cells: [`${dmy(p.booksStart)} (Opening)`, money(p.openingStock), ...(v ? [money(p.openingStockValue), this.diff(p.openingStock, p.openingStockValue ?? 0)] : []), '', 'Stock openings'] });
    this.printer.print({
      title: 'Closing Stock', subtitle: this.branchName(),
      blocks: [{ kind: 'table', columns: [{ title: 'As on' }, { title: 'Closing stock', right: true },
        ...(v ? [{ title: 'Stock Summary', right: true }, { title: 'Difference', right: true }] : []), { title: 'Note' }, { title: 'Entered by' }], rows }],
    });
  }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;
    const t = e.target as HTMLElement | null;
    if (e.key === 'Escape') {
      if (this.editing()) { e.preventDefault(); this.onDiscard(); }
      else if (this.backTo()) { e.preventDefault(); this.goBack(); }
      return;
    }
    if (this.editing() || /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(t?.tagName ?? '')) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); this.onNext(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); this.onPrevious(); }
    else if (e.key === 'Enter' && this.canEdit()) { e.preventDefault(); this.onEdit(); }
  }

  /** For the History timeline (keeps `this`). */
  readonly historyOf = (a: FinanceAuditDto): { field: string; old: string; new: string }[] => {
    const text = (field: string, v: unknown) => v === '' || v == null ? '—' : field === 'Closing stock' ? money(Number(v)) : String(v);
    try {
      return (JSON.parse(a.changes || '[]') as { field: string; old: unknown; new: unknown }[])
        .map(c => ({ field: c.field, old: text(c.field, c.old), new: text(c.field, c.new) }));
    } catch { return []; }
  };
}
