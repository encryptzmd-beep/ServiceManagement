import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { CashBankDto, CashBankMonthDto, CashBankMonthsDto, FinanceMe, TrialBalanceRowDto } from '../../Models/FinanceModels';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { exportExcel } from '../crm-reports-component/crm-export';
import { money } from '../finance-ledgers-component/finance-masters';
import { FinancePrintDoc, FinancePrintService, PrintRow } from '../finance-shell-component/finance-print';
import { TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { Period, dmy, periodRange, ymd } from '../finance-vouchers-component/voucher-rules';
import { NEW_KEYS, VOUCHER_PATH, VOUCHER_RIGHT, newVoucherDate } from './ledger-report-rules';
import { drcr, tbMatches } from './trial-balance-rules';
import { CB_PERIODS, belowText, cbFind, monthKey, monthName, neighbour } from './cash-bank-rules';

/**
 * Finance › Reports › Cash / Bank book (page 16): every cash and bank ledger of the branch chosen at the top (Tally Cash/Bank
 * Books): opening, money in, money out and closing, grouped. Enter on a ledger shows it month by month; Enter on a month opens
 * the Ledger report of that month, then a voucher; Esc goes back up. A cash ledger that went below zero is marked in red.
 * F4–F7 open a new voucher with the selected ledger filled.
 */
@Component({
  selector: 'app-finance-cash-bank',
  standalone: true,
  imports: [TransactionToolbarComponent],
  templateUrl: './finance-cash-bank-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-ledger-report-component.scss', './finance-trial-balance-component.scss', './finance-cash-bank-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceCashBankComponent {
  private api = inject(FinanceService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);
  private toasts = inject(ToastService);

  readonly periods = CB_PERIODS;
  readonly newKeys = NEW_KEYS;
  readonly money = money;
  readonly dmy = dmy;
  readonly drcr = drcr;
  readonly monthName = monthName;

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly me = signal<FinanceMe | null>(null);
  readonly period = signal<Period>('fy');
  readonly range = signal<{ from: string; to: string }>({ from: '', to: '' });
  readonly zero = signal(false);
  readonly report = signal<CashBankDto | null>(null);
  /** The ledger opened with Enter (its month summary); null: the list. */
  readonly ledger = signal<number | null>(null);
  readonly months = signal<CashBankMonthsDto | null>(null);
  readonly cursor = signal(-1);
  readonly find = signal('');
  readonly keysOpen = signal(false);
  /** The row to select after loading: a ledger id (list) or yyyymm (months). */
  private want = 0;
  private readonly today = ymd(new Date());

  readonly dates = computed(() => periodRange(this.period(), new Date(), this.range()));
  /** The list rows on screen (groups and ledgers, the find applied). */
  readonly rows = computed(() => cbFind(this.report()?.rows ?? [], this.find(), r => tbMatches(r, this.find())));
  readonly monthRows = computed(() => this.months()?.months ?? []);
  readonly count = computed(() => this.ledger() === null ? this.rows().length : this.monthRows().length);
  readonly selected = computed(() => this.ledger() === null ? this.rows()[this.cursor()] ?? null : null);
  readonly selectedMonth = computed(() => this.ledger() !== null ? this.monthRows()[this.cursor()] ?? null : null);
  readonly below = computed(() => new Map((this.report()?.belowZero ?? []).map(b => [b.ledgerId, b])));
  /** The ledger a new voucher takes: the one opened, or the ledger row selected. */
  readonly forVoucher = computed(() => this.ledger() ?? (this.selected()?.kind === 'L' ? this.selected()!.id : null));
  readonly canLedger = computed(() => !!this.me()?.ledgerReport?.view);

  canNew(type: number | null): boolean { return !!type && !!this.me()?.[VOUCHER_RIGHT[type]]?.create; }
  key(r: TrialBalanceRowDto): string { return r.kind + r.id; }
  belowOf(r: TrialBalanceRowDto): string { return r.kind === 'L' ? belowText(this.below().get(r.id)) : ''; }
  quiet(m: CashBankMonthDto): boolean { return !m.debit && !m.credit; }

  constructor() {
    const q = this.route.snapshot.queryParamMap;
    const p = q.get('p') as Period | null;
    if (p && this.periods.some(x => x.id === p)) this.period.set(p);
    if (q.get('from') && q.get('to')) this.range.set({ from: q.get('from')!, to: q.get('to')! });
    this.zero.set(q.get('z') === '1');
    this.ledger.set(Number(q.get('l')) || null);
    // back from a voucher: at = the ledger row; on the month summary the month comes in m
    this.want = this.ledger() !== null ? Number(q.get('m')) || 0 : Number(q.get('at')) || 0;
    this.init();
  }

  private async init(): Promise<void> {
    const me = await firstValueFrom(this.api.me()).catch(() => null);
    this.me.set(me?.data ?? null);
    if (!me?.success || !me.data?.cashBank?.view) {
      this.error.set('You do not have View on Finance › Cash Bank Book. Ask the owner to tick it in Users & Roles.');
      this.loading.set(false);
      return;
    }
    this.loading.set(false);
    this.load();
  }

  // ── the list and the month summary ──

  load(): void {
    const { from, to } = this.dates();
    if (!from || !to) return;
    this.busy.set(true);
    this.api.cashBank({ from, to, zero: this.zero() }).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the Cash / Bank book.', 'error'); return; }
        this.report.set(r.data);
        if (this.ledger() !== null) this.loadMonths(); else this.afterLoad();
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not load the Cash / Bank book.', 'error'); },
    });
    this.syncUrl();
  }

  private loadMonths(): void {
    const id = this.ledger();
    const { from, to } = this.dates();
    if (id === null || !from || !to) return;
    this.busy.set(true);
    this.api.cashBankMonths(id, { from, to }).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) {
          this.toasts.flash(r.message || 'Could not load the month summary.', 'error');
          this.want = id;
          this.ledger.set(null);
          this.months.set(null);
          this.syncUrl();
          this.afterLoad();
          return;
        }
        this.months.set(r.data);
        this.afterLoad();
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not load the month summary.', 'error'); },
    });
  }

  private afterLoad(): void {
    const want = this.want;
    this.want = 0;
    let at = -1;
    if (this.ledger() === null) at = want ? this.rows().findIndex(x => x.kind === 'L' && x.id === want) : -1;
    else at = want ? this.monthRows().findIndex(m => monthKey(m) === want) : this.monthRows().findIndex(m => !this.quiet(m));
    if (at < 0 && this.ledger() === null) at = this.rows().findIndex(x => x.kind === 'L');
    const n = this.count();
    this.cursor.set(at >= 0 ? at : n ? Math.min(Math.max(this.cursor(), 0), n - 1) : -1);
    this.scrollCursor();
  }

  private syncUrl(): void {
    const p = this.period();
    const m = this.selectedMonth();
    this.router.navigate([], {
      relativeTo: this.route, replaceUrl: true,
      queryParams: { p: p === 'fy' ? null : p, from: p === 'range' ? this.range().from || null : null, to: p === 'range' ? this.range().to || null : null,
                     z: this.zero() ? 1 : null, l: this.ledger(), m: this.ledger() !== null && m ? monthKey(m) : null, row: null, at: null, mark: null },
    });
  }

  setPeriod(p: Period): void {
    if (p === 'range' && !this.range().from) this.range.set({ ...this.dates() });
    this.period.set(p);
    this.load();
  }
  setRange(part: 'from' | 'to', v: string): void {
    this.range.set({ ...this.range(), [part]: v });
    if (this.range().from && this.range().to) this.load();
  }
  toggleZero(): void { this.zero.set(!this.zero()); const s = this.selected(); this.want = s?.kind === 'L' ? s.id : 0; this.load(); }
  pick(i: number): void { this.cursor.set(i); }

  // ── drill: ledger → months → the Ledger report of a month → a voucher ──

  openLedger(id: number): void {
    this.ledger.set(id);
    this.months.set(null);
    this.find.set('');
    this.cursor.set(-1);
    this.syncUrl();
    this.loadMonths();
  }
  /** Esc / Backspace: back to the list, on the ledger just left. */
  up(): void {
    const id = this.ledger();
    if (id === null) return;
    this.ledger.set(null);
    this.months.set(null);
    this.want = id;
    this.afterLoad();
    this.syncUrl();
  }
  /** PgUp / PgDn on the month summary: the previous / next cash or bank ledger. */
  step(dir: 1 | -1): void {
    const id = this.ledger();
    if (id === null) return;
    const n = neighbour(this.report()?.rows ?? [], id, dir);
    if (n) { this.want = this.selectedMonth() ? monthKey(this.selectedMonth()!) : 0; this.ledger.set(n.id); this.months.set(null); this.syncUrl(); this.loadMonths(); }
  }

  open(): void {
    if (this.ledger() === null) {
      const r = this.selected();
      if (r?.kind === 'L') this.openLedger(r.id);
      return;
    }
    const m = this.selectedMonth();
    if (!m) return;
    if (!this.canLedger()) { this.toasts.flash('You do not have View on Finance › Ledger Report.', 'error'); return; }
    this.syncUrl();
    this.router.navigate(['/finance/reports/ledger'], {
      queryParams: { ledger: this.ledger(), p: 'range', from: m.from.slice(0, 10), to: m.to.slice(0, 10), back: this.backUrl(m), backName: this.backName() },
    });
  }
  openMonth(i: number): void { this.cursor.set(i); this.open(); }

  /** This screen's URL to come back to: on the month summary the month to select. */
  private backUrl(m: CashBankMonthDto | null = this.selectedMonth()): string {
    const t = this.router.parseUrl(this.router.url);
    delete t.queryParams['row'];
    delete t.queryParams['at'];
    if (this.ledger() !== null) { t.queryParams['l'] = String(this.ledger()); if (m) t.queryParams['m'] = String(monthKey(m)); }
    else if (this.forVoucher()) t.queryParams['at'] = String(this.forVoucher());   // back on the same ledger row (a voucher page sets row to itself)
    return this.router.serializeUrl(t);
  }
  private backName(): string {
    const name = this.months()?.name ?? this.selected()?.name ?? '';
    return `Cash / Bank book${name ? ': ' + name : ''}`;
  }

  /** F4–F7: a new voucher with the selected (or opened) cash / bank ledger; back here after Save. */
  newVoucher(type: number | null): void {
    const name = NEW_KEYS.find(k => k.type === type)?.name ?? '';
    if (!type) { this.toasts.flash('Sales and Purchase come with their own pages (not built yet).', 'error'); return; }
    if (!this.canNew(type)) { this.toasts.flash(`You do not have Create on Finance › ${name}.`, 'error'); return; }
    const m = this.selectedMonth();
    const date = newVoucherDate(m ? { from: m.from.slice(0, 10), to: m.to.slice(0, 10) } : this.dates(), this.today, null);
    const ledger = this.forVoucher();
    this.router.navigate([VOUCHER_PATH[type]], {
      queryParams: { open: 'new', ledger, date, back: this.backUrl(), backName: this.backName() },
    });
  }

  onFind(): void { setTimeout(() => (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus()); }
  private scrollCursor(): void { setTimeout(() => this.host.nativeElement.querySelector('.t.sel')?.scrollIntoView?.({ block: 'nearest' })); }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented || this.loading() || this.error()) return;
    const t = e.target as HTMLElement | null;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? '');
    const inFind = !!t?.classList?.contains('find-box');
    const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
    const fire = (run: () => void) => { e.preventDefault(); run(); };
    const nk = NEW_KEYS.find(k => k.key === e.key);
    if (plain && nk) return fire(() => this.newVoucher(nk.type));
    if (e.altKey && !e.ctrlKey && e.key === 'F2') return fire(() => this.setPeriod('range'));
    if (e.key === 'Escape' && inFind && this.find()) return fire(() => this.find.set(''));
    if (typing && !inFind) return;
    const n = this.count();
    const months = this.ledger() !== null;
    if (e.key === 'ArrowDown' && n) return fire(() => { this.cursor.set(Math.min(n - 1, this.cursor() + 1)); this.scrollCursor(); this.syncMonth(); });
    if (e.key === 'ArrowUp' && n) return fire(() => { this.cursor.set(Math.max(0, this.cursor() - 1)); this.scrollCursor(); this.syncMonth(); });
    if (months && e.key === 'PageDown' && plain) return fire(() => this.step(1));
    if (months && e.key === 'PageUp' && plain) return fire(() => this.step(-1));
    if (e.key === 'Home' && n && !inFind) return fire(() => { this.cursor.set(0); this.scrollCursor(); });
    if (e.key === 'End' && n && !inFind) return fire(() => { this.cursor.set(n - 1); this.scrollCursor(); });
    if (e.key === 'Enter' && plain && (this.selected() || this.selectedMonth())) return fire(() => this.open());
    if ((e.key === 'Escape' || (e.key === 'Backspace' && !inFind)) && plain && months) return fire(() => this.up());
  }
  private syncMonth(): void { if (this.ledger() !== null) this.syncUrl(); }

  // ── print and Excel: what is on screen ──

  private printList(r: CashBankDto): PrintRow[] {
    const b = '\u00a0';   // blank, so the print does not fill it with a dash
    const out: PrintRow[] = r.rows.map(row => ({
      cls: row.kind === 'G' ? 'bold' : undefined,
      cells: ['\u00a0'.repeat(row.level * 4) + (row.name ?? '') + (this.belowOf(row) ? ` (${this.belowOf(row)})` : ''),
              drcr(row.opening) || b, row.debit ? money(row.debit) : b, row.credit ? money(row.credit) : b, drcr(row.closing) || b],
    }));
    out.push({ cls: 'total', cells: ['Total', drcr(r.opening) || b, money(r.debit), money(r.credit), drcr(r.closing) || b] });
    return out;
  }
  private printMonths(m: CashBankMonthsDto): PrintRow[] {
    const b = '\u00a0';
    return [
      { cls: 'bold', cells: ['Opening balance', b, b, drcr(m.opening) || b] },
      ...m.months.map(x => ({ cells: [monthName(x), x.debit ? money(x.debit) : b, x.credit ? money(x.credit) : b, drcr(x.closing) || b] })),
      { cls: 'total', cells: ['Total', money(m.debit), money(m.credit), drcr(m.closing) || b] },
    ];
  }

  onPrint(): void {
    const r = this.report();
    const m = this.months();
    if (!r) return;
    this.printer.print(async (): Promise<FinancePrintDoc> => m && this.ledger() !== null ? {
      title: `Cash / Bank book: ${m.name ?? ''}`, subtitle: `${dmy(m.from)} to ${dmy(m.to)}`,
      blocks: [
        { kind: 'fields', fields: [['Branch', m.branchName ?? ''], ['Period', `${dmy(m.from)} to ${dmy(m.to)}`], ['Under', m.groupName ?? '']] },
        { kind: 'table', columns: [{ title: 'Month' }, { title: 'Money in (Dr)', right: true }, { title: 'Money out (Cr)', right: true }, { title: 'Closing balance', right: true }],
          rows: this.printMonths(m) },
      ],
    } : {
      title: 'Cash / Bank book', subtitle: `${dmy(r.from)} to ${dmy(r.to)}`, landscape: true,
      blocks: [
        { kind: 'fields', fields: [['Branch', r.branchName ?? ''], ['Period', `${dmy(r.from)} to ${dmy(r.to)}`]] },
        { kind: 'table', columns: [{ title: 'Particulars' }, { title: 'Opening', right: true }, { title: 'Money in (Dr)', right: true }, { title: 'Money out (Cr)', right: true }, { title: 'Closing', right: true }],
          rows: this.printList(r) },
      ],
    });
  }

  async onExcel(): Promise<void> {
    const r = this.report();
    if (!r) return;
    const side = (n: number) => Math.abs(n) < 0.005 ? '' : n > 0 ? 'Dr' : 'Cr';
    try {
      const m = this.months();
      if (m && this.ledger() !== null) {
        const rows: Record<string, string | number | null>[] = [
          { month: 'Opening balance', debit: null, credit: null, closing: Math.abs(m.opening), side: side(m.opening) },
          ...m.months.map(x => ({ month: monthName(x), debit: x.debit || null, credit: x.credit || null, closing: Math.abs(x.closing), side: side(x.closing) })),
          { month: 'Total', debit: +m.debit, credit: +m.credit, closing: Math.abs(m.closing), side: side(m.closing) },
        ];
        await exportExcel({
          key: 'cash-bank-months', title: `Cash / Bank book: ${m.name ?? ''}`, filters: [m.branchName ?? '', `${dmy(m.from)} to ${dmy(m.to)}`].filter(Boolean).join(' · '),
          companyName: '', rows, fileName: `CashBank-${(m.name ?? 'ledger').replace(/[^\w-]+/g, '_')}-${m.from.slice(0, 10)}-${m.to.slice(0, 10)}.xlsx`,
          columns: [{ key: 'month', title: 'Month' }, { key: 'debit', title: 'Money in (Dr)', kind: 'money' }, { key: 'credit', title: 'Money out (Cr)', kind: 'money' },
                    { key: 'closing', title: 'Closing balance', kind: 'money' }, { key: 'side', title: 'Dr / Cr' }],
        });
        return;
      }
      const rows: Record<string, string | number | null>[] = r.rows.map(row => ({
        name: '    '.repeat(row.level) + (row.name ?? ''), kind: row.kind === 'G' ? 'Group' : 'Ledger',
        opening: row.opening ? Math.abs(row.opening) : null, openingSide: side(row.opening), debit: row.debit || null, credit: row.credit || null,
        closing: row.closing ? Math.abs(row.closing) : null, closingSide: side(row.closing), note: this.belowOf(row),
      }));
      rows.push({ name: 'Total', kind: '', opening: Math.abs(r.opening), openingSide: side(r.opening), debit: +r.debit, credit: +r.credit,
                  closing: Math.abs(r.closing), closingSide: side(r.closing), note: '' });
      await exportExcel({
        key: 'cash-bank', title: 'Cash / Bank book', filters: [r.branchName ?? '', `${dmy(r.from)} to ${dmy(r.to)}`].filter(Boolean).join(' · '),
        companyName: '', rows, fileName: `CashBank-${r.from.slice(0, 10)}-${r.to.slice(0, 10)}.xlsx`,
        columns: [
          { key: 'name', title: 'Particulars' }, { key: 'kind', title: 'Group / Ledger' },
          { key: 'opening', title: 'Opening', kind: 'money' }, { key: 'openingSide', title: 'Dr / Cr' },
          { key: 'debit', title: 'Money in (Dr)', kind: 'money' }, { key: 'credit', title: 'Money out (Cr)', kind: 'money' },
          { key: 'closing', title: 'Closing', kind: 'money' }, { key: 'closingSide', title: 'Dr / Cr' }, { key: 'note', title: 'Cash below zero' },
        ],
      });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }
}
