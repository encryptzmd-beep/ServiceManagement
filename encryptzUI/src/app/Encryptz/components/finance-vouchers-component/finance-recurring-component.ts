import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Subject, debounceTime, firstValueFrom } from 'rxjs';
import {
  FinanceMe, RecurringScheduleDto, VOUCHER_TYPE, VoucherBatchDto, VoucherRowDto, VoucherSeriesPickDto,
} from '../../Models/FinanceModels';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { DialogService } from '../../Services/dialog-service';
import { TransactionMode, TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { FinancePrintDoc, FinancePrintService } from '../finance-shell-component/finance-print';
import { money } from '../finance-ledgers-component/finance-masters';
import { VOUCHER_PATH, VOUCHER_RIGHT } from '../finance-reports-component/ledger-report-rules';
import { dmy, ymd } from './voucher-rules';
import { FREQUENCIES, batchFrom, batchVouchers, endsText, everyText, narrationOn, statusText } from './recurring-rules';

type Tab = 'schedules' | 'due' | 'batches';
const TYPES = [
  { id: VOUCHER_TYPE.journal, name: 'Journal' }, { id: VOUCHER_TYPE.contra, name: 'Contra' }, { id: VOUCHER_TYPE.receipt, name: 'Receipt' },
  { id: VOUCHER_TYPE.payment, name: 'Payment' }, { id: VOUCHER_TYPE.creditNote, name: 'Credit Note' }, { id: VOUCHER_TYPE.debitNote, name: 'Debit Note' },
];

/**
 * Finance › Vouchers › Recurring (page 21, approved mock docs/mockups/finance-duplicate-recurring.html, screens 2-5):
 * the schedules with the Due bar, the Due list (Post), a schedule's form, and the batches (Undo batch).
 * Keys: Alt+N new (from a voucher), Alt+E edit, Ctrl+A save, Esc back, Alt+X pause / resume, 1 / 2 / 3 the tabs.
 */
@Component({
  selector: 'app-finance-recurring',
  standalone: true,
  imports: [FormsModule, DatePipe, TransactionToolbarComponent],
  templateUrl: './finance-recurring-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-recurring-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceRecurringComponent {
  private api = inject(FinanceService);
  private ask = inject(DialogService);
  private toasts = inject(ToastService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);
  private destroyRef = inject(DestroyRef);

  readonly money = money;
  readonly dmy = dmy;
  readonly everyText = everyText;
  readonly endsText = endsText;
  readonly statusText = statusText;
  readonly batchFrom = batchFrom;
  readonly batchVouchers = batchVouchers;
  readonly frequencies = FREQUENCIES;
  readonly types = TYPES;
  readonly days = Array.from({ length: 31 }, (_, i) => i + 1);
  readonly voucherPath = VOUCHER_PATH;

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly me = signal<FinanceMe | null>(null);
  readonly rt = computed(() => this.me()?.recurring);
  readonly tab = signal<Tab>('schedules');
  readonly schedules = signal<RecurringScheduleDto[]>([]);
  readonly batches = signal<VoucherBatchDto[]>([]);
  readonly today = signal(ymd(new Date()));
  readonly cursor = signal(0);
  readonly due = computed(() => this.schedules().filter(s => (s.dueDates?.length ?? 0) > 0));
  readonly rows = computed(() => this.tab() === 'due' ? this.due() : this.schedules());
  readonly selected = computed(() => this.tab() === 'batches' ? null : this.rows()[this.cursor()] ?? null);
  /** Amounts typed for schedules that ask for it at posting. */
  readonly amounts = signal<Record<number, number | null>>({});

  // ── the form ──
  readonly view = signal<'list' | 'form'>('list');
  readonly form = signal<RecurringScheduleDto | null>(null);
  readonly formMode = signal<TransactionMode>('view');
  private original = '';
  private rev = signal(0);
  readonly series = signal<VoucherSeriesPickDto[]>([]);
  /** The end: never, on a date, after a number of times. */
  readonly ends = signal<'never' | 'date' | 'count'>('never');
  readonly upcoming = computed(() => { this.rev(); return this.preview(this.form()); });
  readonly dirty = computed(() => { this.rev(); return this.formMode() !== 'view' && JSON.stringify(this.form()) !== this.original; });

  // ── choosing the voucher a new schedule copies ──
  readonly pickType = signal<number>(VOUCHER_TYPE.journal);
  readonly pickText = signal('');
  readonly pickRows = signal<VoucherRowDto[]>([]);
  readonly picking = signal(false);
  private pickTyped = new Subject<void>();

  // ── undo a batch ──
  readonly undoOf = signal<VoucherBatchDto | null>(null);
  readonly undoReason = signal('');

  readonly toolbarMode = computed<TransactionMode>(() => this.view() === 'form' ? (this.formMode() === 'new' ? 'edit' : this.formMode()) : 'view');
  readonly label = computed(() => this.view() === 'form' ? (this.form()?.scheduleId ? this.form()!.name || 'Schedule' : 'New schedule') : 'Recurring');
  readonly caption = computed(() => this.view() === 'form' ? 'Finance › Vouchers › Recurring' : 'Finance › Vouchers');
  readonly canEdit = computed(() => !!this.rt()?.edit && (this.view() === 'list' ? !!this.selected() : this.formMode() === 'view' && !!this.form()?.scheduleId));
  readonly canSave = computed(() => this.view() === 'form' && this.formMode() !== 'view' && (this.form()?.scheduleId ? !!this.rt()?.edit : !!this.rt()?.create));
  readonly canPause = computed(() => !!this.rt()?.edit && !this.undoOf() && !!(this.view() === 'form' ? this.form()?.scheduleId && this.formMode() === 'view' : this.selected()) );
  readonly pauseLabel = computed(() => (this.view() === 'form' ? this.form() : this.selected())?.isActive === false ? 'Resume' : 'Pause');

  constructor() {
    this.pickTyped.pipe(debounceTime(250), takeUntilDestroyed(this.destroyRef)).subscribe(() => this.findVouchers());
    this.api.me().subscribe({
      next: r => {
        this.me.set(r.data ?? null);
        if (!r.data?.recurring?.view) { this.error.set('You do not have View on Finance › Recurring. Ask the owner to tick it in Users & Roles.'); this.loading.set(false); return; }
        this.load();
        this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(p => {
          const from = Number(p.get('from')) || 0;
          const open = Number(p.get('open')) || 0;
          const tab = p.get('tab') as Tab | null;
          if (tab === 'due' || tab === 'batches' || tab === 'schedules') this.tab.set(tab);
          if (from) this.startFrom(from);
          else if (open) this.openSchedule(open);
          else if (this.view() === 'form') { this.view.set('list'); this.form.set(null); }
        });
      },
      error: () => { this.error.set('Could not load Finance. Please try again.'); this.loading.set(false); },
    });
  }

  load(): void {
    this.api.recurringList().subscribe({
      next: r => {
        this.loading.set(false);
        if (!r.success || !r.data) { this.error.set(r.message || 'Could not load the schedules.'); return; }
        this.schedules.set(r.data.schedules);
        this.today.set(ymd(r.data.today));
        this.cursor.set(Math.min(this.cursor(), Math.max(0, this.rows().length - 1)));
      },
      error: () => { this.loading.set(false); this.error.set('Could not load the schedules.'); },
    });
    this.api.batches().subscribe(r => { if (r.success && r.data) this.batches.set(r.data); });
  }

  setTab(t: Tab): void { this.tab.set(t); this.cursor.set(0); }
  pick(i: number): void { this.cursor.set(i); }
  typeName(id: number | undefined): string { return TYPES.find(t => t.id === id)?.name ?? ''; }
  canCreateType(type: number | undefined): boolean { return !!type && !!this.me()?.[VOUCHER_RIGHT[type]]?.create; }

  // ── the form ──

  go(params: Record<string, number | string | null>): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: { from: null, open: null, ...params }, queryParamsHandling: 'merge' });
  }

  onNew(): void {
    if (!this.rt()?.create) return;
    this.view.set('form');
    this.formMode.set('new');
    this.form.set(null);
    this.pickText.set('');
    this.pickRows.set([]);
    this.findVouchers();
    setTimeout(() => (this.host.nativeElement.querySelector('[name="pickText"]') as HTMLElement | null)?.focus());
  }

  findVouchers(): void {
    this.picking.set(true);
    this.api.listVouchers({ type: this.pickType(), search: this.pickText().trim() || null, cancelled: false, skip: 0, take: 12 } as never).subscribe({
      next: r => { this.picking.set(false); this.pickRows.set(r.success && r.data ? r.data.rows.filter(x => x.status !== 3) : []); },
      error: () => { this.picking.set(false); this.pickRows.set([]); },
    });
  }
  pickTypeChanged(t: number): void { this.pickType.set(Number(t)); this.findVouchers(); }
  pickTextChanged(v: string): void { this.pickText.set(v); this.pickTyped.next(); }
  usePicked(v: VoucherRowDto): void { this.go({ from: v.voucherId }); }

  /** A new schedule from a saved voucher (Alt+N, or "Make it recurring" in Duplicate). */
  private startFrom(voucherId: number): void {
    if (!this.rt()?.create) { this.toasts.flash('You do not have Create on Finance › Recurring.', 'error'); return; }
    this.busy.set(true);
    this.api.recurringNew(voucherId).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not start the schedule.', 'error'); return; }
        this.setForm(r.data, 'new');
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not start the schedule.', 'error'); },
    });
  }

  private openSchedule(id: number, edit = false): void {
    this.busy.set(true);
    this.api.recurringGet(id).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Schedule not found.', 'error'); this.go({}); return; }
        this.setForm(r.data, edit ? 'edit' : 'view');
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not open the schedule.', 'error'); },
    });
  }

  private setForm(s: RecurringScheduleDto, mode: TransactionMode): void {
    s.startDate = s.startDate ? ymd(s.startDate) : null;
    s.endDate = s.endDate ? ymd(s.endDate) : null;
    this.ends.set(s.endDate ? 'date' : s.maxRuns ? 'count' : 'never');
    this.form.set(s);
    this.original = JSON.stringify(s);
    this.formMode.set(mode);
    this.view.set('form');
    this.rev.update(x => x + 1);
    if (s.voucherTypeId) this.api.newVoucher(s.voucherTypeId).subscribe(r => this.series.set(r.success && r.data ? r.data.series.filter(x => x.method !== 3) : []));
    if (mode !== 'view') setTimeout(() => (this.host.nativeElement.querySelector('[name="name"]') as HTMLElement | null)?.focus());
  }

  touch(): void { this.rev.update(x => x + 1); }
  setEnds(e: 'never' | 'date' | 'count'): void {
    const f = this.form();
    if (!f) return;
    this.ends.set(e);
    if (e !== 'date') f.endDate = null;
    if (e !== 'count') f.maxRuns = null;
    if (e === 'count' && !f.maxRuns) f.maxRuns = 12;
    this.touch();
  }
  setFrequency(id: number): void {
    const f = this.form();
    if (!f) return;
    f.frequency = Number(id);
    if (f.frequency <= 2) f.dayOfMonth = null;
    else if (!f.dayOfMonth) f.dayOfMonth = f.startDate ? new Date(f.startDate + 'T00:00:00').getDate() : 1;
    this.touch();
  }

  /** The next three dates, as the server will work them out (for the form only). */
  private preview(f: RecurringScheduleDto | null): string[] {
    if (!f?.startDate) return [];
    if (this.formMode() === 'view' && f.upcoming) return f.upcoming.map(d => ymd(d));
    const start = new Date(f.startDate + 'T00:00:00');
    const out: string[] = [];
    const end = f.endDate ? new Date(f.endDate + 'T00:00:00') : null;
    for (let k = 0; out.length < 3 && k < 400; k++) {
      let d: Date;
      if (f.frequency === 1) d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + k);
      else if (f.frequency === 2) d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7 * k);
      else {
        const step = f.frequency === 4 ? 3 : f.frequency === 5 ? 12 : 1;
        const day = f.dayOfMonth || start.getDate();
        const firstLast = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
        const shift = Math.min(day, firstLast) < start.getDate() ? step : 0;
        const m = new Date(start.getFullYear(), start.getMonth() + shift + step * k, 1);
        d = new Date(m.getFullYear(), m.getMonth(), Math.min(day, new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate()));
      }
      if (end && d > end) break;
      if (f.maxRuns && k >= f.maxRuns) break;
      out.push(ymd(d));
    }
    return out;
  }
  upcomingText(): string { const u = this.upcoming(); return u.length ? u.map(d => dmy(d)).join(' · ') : '—'; }
  narrationOn(f: RecurringScheduleDto): string { return narrationOn(f.narrationTemplate, this.upcoming()[0] ?? f.startDate); }

  onEdit(): void {
    if (!this.rt()?.edit) return;
    if (this.view() === 'list') { const s = this.selected(); if (s) { this.go({ open: s.scheduleId }); setTimeout(() => this.formMode.set('edit'), 300); } return; }
    if (this.form()?.scheduleId) { this.formMode.set('edit'); this.original = JSON.stringify(this.form()); this.touch(); }
  }

  onSave(): void {
    const f = this.form();
    if (!f || !this.canSave() || this.busy()) return;
    if (!(f.name ?? '').trim()) { this.toasts.flash('Type a name for the schedule.', 'error'); return; }
    this.busy.set(true);
    this.api.recurringSave({ ...f, name: f.name.trim() }).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { this.toasts.flash(r.message || 'Not saved.', 'error'); return; }
        this.toasts.flash(r.message || 'Schedule saved.');
        this.original = JSON.stringify(f);
        this.load();
        this.formMode.set('view');
        this.go({ open: r.data! });
        this.openSchedule(r.data!);
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not saved.', 'error'); },
    });
  }

  async onDiscard(): Promise<void> {
    if (this.view() !== 'form') return;
    if (this.dirty() && !(await this.ask.confirm('Leave without saving the changes?'))) return;
    if (this.formMode() === 'edit' && this.form()?.scheduleId) { this.setForm(JSON.parse(this.original), 'view'); return; }
    this.view.set('list');
    this.form.set(null);
    this.go({});
  }
  backToList(): void { this.onDiscard(); }

  /** Pause / resume (Alt+X). */
  togglePause(): void {
    const s = this.view() === 'form' ? this.form() : this.selected();
    if (!s?.scheduleId || !this.canPause() || this.busy()) return;
    this.busy.set(true);
    this.api.recurringActive(s.scheduleId, !s.isActive).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { this.toasts.flash(r.message || 'Not changed.', 'error'); return; }
        this.toasts.flash(r.message);
        this.load();
        if (this.view() === 'form') this.openSchedule(s.scheduleId);
      },
      error: () => { this.busy.set(false); this.toasts.flash('Not changed.', 'error'); },
    });
  }

  // ── posting ──

  setAmount(id: number, v: number | string | null): void { this.amounts.set({ ...this.amounts(), [id]: v === null || v === '' ? null : +v }); }

  async post(s: RecurringScheduleDto): Promise<boolean> {
    if (!this.rt()?.edit) { this.toasts.flash('You do not have Edit on Finance › Recurring (it posts a schedule).', 'error'); return false; }
    if (!this.canCreateType(s.voucherTypeId)) { this.toasts.flash(`You do not have Create on Finance › ${s.voucherTypeName ?? this.typeName(s.voucherTypeId)}.`, 'error'); return false; }
    const amount = s.askAmount ? this.amounts()[s.scheduleId] : null;
    if (s.askAmount && !(amount && amount > 0)) {
      this.toasts.flash(`${s.name}: type the amount to post.`, 'error');
      this.tab.set('due');
      setTimeout(() => (this.host.nativeElement.querySelector(`[name="amt${s.scheduleId}"]`) as HTMLElement | null)?.focus());
      return false;
    }
    this.busy.set(true);
    const r = await firstValueFrom(this.api.recurringPost(s.scheduleId, amount)).catch(() => null);
    this.busy.set(false);
    if (!r?.success) { this.toasts.flash(r?.message || 'Not posted.', 'error'); return false; }
    this.toasts.flash(r.message);
    return true;
  }
  async postOne(s: RecurringScheduleDto): Promise<void> { if (await this.post(s)) this.load(); }
  /** Post due: every due schedule, one after another; one that asks for its amount waits for it. */
  async postAll(): Promise<void> {
    let made = 0;
    for (const s of this.due()) if (await this.post(s)) made++; else break;
    if (made) this.load();
  }

  // ── batches ──

  askUndo(b: VoucherBatchDto): void {
    if (!this.rt()?.delete) { this.toasts.flash('You do not have the right to undo batches (Delete on Finance › Recurring).', 'error'); return; }
    this.undoReason.set('');
    this.undoOf.set(b);
    setTimeout(() => (this.host.nativeElement.querySelector('[name="undoReason"]') as HTMLElement | null)?.focus());
  }
  liveVouchers(b: VoucherBatchDto): string {
    const live = b.vouchers.filter(v => v.status !== 3);
    const nos = live.map(v => v.voucherNo ?? '');
    if (nos.length > 3) return `${nos.slice(0, 3).join(', ')} and ${nos.length - 3} more`;
    return nos.length > 1 ? `${nos.slice(0, -1).join(', ')} and ${nos[nos.length - 1]}` : nos.join('');
  }
  liveTotal(b: VoucherBatchDto): number { return b.vouchers.filter(v => v.status !== 3).reduce((s, v) => s + (+v.amount || 0), 0); }
  liveCount(b: VoucherBatchDto): number { return b.vouchers.filter(v => v.status !== 3).length; }
  canUndo(b: VoucherBatchDto): boolean { return this.liveCount(b) > 0 || !!b.waiting; }
  confirmUndo(): void {
    const b = this.undoOf();
    const reason = this.undoReason().trim();
    if (!b || !reason || this.busy()) return;
    this.busy.set(true);
    this.api.undoBatch(b.batchId, reason).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { this.toasts.flash(r.message || 'Not undone.', 'error'); return; }
        this.undoOf.set(null);
        this.toasts.flash(r.message);
        this.load();
      },
      error: () => { this.busy.set(false); this.toasts.flash('Not undone.', 'error'); },
    });
  }
  openVoucher(type: number, id: number): void {
    const path = VOUCHER_PATH[type];
    if (path) this.router.navigate([path], { queryParams: { open: id, back: '/finance/vouchers/recurring?tab=' + this.tab(), backName: 'Recurring' } });
  }

  // ── print (Alt+P): the tab on screen, in the tenant's letterhead ──

  onPrint(): void { this.printer.print(this.printDoc()); }
  private printDoc(): FinancePrintDoc {
    if (this.tab() === 'batches') return {
      title: 'Voucher batches', subtitle: 'Duplicate and recurring runs', landscape: true, blocks: [{
        kind: 'table', columns: [{ title: 'Batch', mono: true }, { title: 'Made by' }, { title: 'When' }, { title: 'From' }, { title: 'Vouchers' }, { title: 'Total', right: true }, { title: 'Status' }],
        rows: this.batches().map(b => ({ cells: [b.batchNo ?? '', b.madeByName || 'Night run', dmy(b.madeAt), batchFrom(b), batchVouchers(b), money(b.total), b.status === 2 ? `Undone · ${b.undoReason ?? ''}` : 'Saved'] })),
      }],
    };
    const list = this.tab() === 'due' ? this.due() : this.schedules();
    return {
      title: this.tab() === 'due' ? 'Recurring vouchers due' : 'Recurring schedules', subtitle: `As on ${dmy(this.today())}`, landscape: true, blocks: [{
        kind: 'table', columns: [{ title: 'Name' }, { title: 'Voucher' }, { title: 'Every' }, { title: 'Next' }, { title: 'Ends' }, { title: 'Posting' }, { title: 'Last run' }, { title: 'Status' }],
        rows: list.map(s => ({ cells: [s.name, `${s.voucherTypeName} · ${money(s.voucherAmount ?? 0)}`, everyText(s), dmy(s.nextDate), endsText(s),
          s.autoPost ? 'Post automatically' : 'Ask me first', s.lastRunAt ? `${dmy(s.lastRunAt)}${s.lastVoucherNo ? ' · ' + s.lastVoucherNo : ''}` : '—', statusText(s)] })),
      }],
    };
  }

  // ── keys ──

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented || this.loading() || this.error()) return;
    if (this.undoOf()) { if (e.key === 'Escape') { e.preventDefault(); this.undoOf.set(null); } return; }
    // Alt+X (pause / resume) is the toolbar's cancel key
    if (this.view() === 'form') {
      if (e.key === 'Escape') { e.preventDefault(); this.onDiscard(); }
      return;
    }
    const t = e.target as HTMLElement | null;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? '')) return;
    const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
    if (plain && (e.key === '1' || e.key === '2' || e.key === '3')) { e.preventDefault(); this.setTab((['schedules', 'due', 'batches'] as Tab[])[+e.key - 1]); return; }
    const n = this.tab() === 'batches' ? this.batches().length : this.rows().length;
    if (e.key === 'ArrowDown' && n) { e.preventDefault(); this.cursor.set(Math.min(n - 1, this.cursor() + 1)); }
    else if (e.key === 'ArrowUp' && n) { e.preventDefault(); this.cursor.set(Math.max(0, this.cursor() - 1)); }
    else if (e.key === 'Enter' && this.tab() !== 'batches' && this.selected()) { e.preventDefault(); this.go({ open: this.selected()!.scheduleId }); }
  }
}
