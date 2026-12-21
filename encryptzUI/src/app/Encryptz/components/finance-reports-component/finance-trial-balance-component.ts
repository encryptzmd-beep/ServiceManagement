import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { FinanceMe, TrialBalanceDto, TrialBalanceRowDto } from '../../Models/FinanceModels';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { exportExcel } from '../crm-reports-component/crm-export';
import { money } from '../finance-ledgers-component/finance-masters';
import { FinancePrintDoc, FinancePrintService, PrintRow } from '../finance-shell-component/finance-print';
import { TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { Period, dmy, periodRange, ymd } from '../finance-vouchers-component/voucher-rules';
import { NEW_KEYS, VOUCHER_PATH, VOUCHER_RIGHT, newVoucherDate } from './ledger-report-rules';
import { TB_PERIODS, closingCols, drcr, tbCrumbs, tbMatches, tbVisible } from './trial-balance-rules';

/**
 * Finance › Reports › Trial Balance (page 15): every group and ledger of the branch chosen at the top, closing debit and
 * credit side by side, This FY by default (Tally's Trial Balance). Alt+F5 Detailed shows sub-groups and ledgers; Ctrl+B adds
 * the opening and period columns. Enter opens a group, then a ledger (its Ledger report), then a voucher; Esc goes back up.
 * When the openings entered do not tally, "Difference in opening balances" keeps the Grand Total equal.
 * Opened as Accounts › Group Summary (route data groupSummary, page 20) it is the same report on the Accounts right, with a group
 * picker, the opening and period columns on, and Alt+F1 for the Group Vouchers of the group on screen.
 */
@Component({
  selector: 'app-finance-trial-balance',
  standalone: true,
  imports: [TransactionToolbarComponent],
  templateUrl: './finance-trial-balance-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-ledger-report-component.scss', './finance-trial-balance-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceTrialBalanceComponent {
  private api = inject(FinanceService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);
  private toasts = inject(ToastService);

  /** Accounts › Group Summary (page 20) rather than the Trial Balance. */
  readonly gs = this.route.snapshot.data['groupSummary'] === true;
  readonly label = this.gs ? 'Group Summary' : 'Trial Balance';
  readonly backTo = signal<{ url: string; name: string } | null>(null);
  readonly periods = TB_PERIODS;
  readonly newKeys = NEW_KEYS;
  readonly money = money;
  readonly dmy = dmy;
  readonly drcr = drcr;
  readonly cols = closingCols;
  readonly abs = Math.abs;

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly me = signal<FinanceMe | null>(null);
  readonly period = signal<Period>('fy');
  readonly range = signal<{ from: string; to: string }>({ from: '', to: '' });
  readonly detailed = signal(false);
  readonly opening = signal(false);
  readonly zero = signal(false);
  /** The group opened with Enter (null: the top). */
  readonly group = signal<number | null>(null);
  readonly report = signal<TrialBalanceDto | null>(null);
  readonly cursor = signal(-1);
  readonly find = signal('');
  readonly keysOpen = signal(false);
  /** The row to select after loading: "G3" or "L28" (coming back from a ledger or up from a group). */
  private want = '';
  private readonly today = ymd(new Date());

  readonly dates = computed(() => periodRange(this.period(), new Date(), this.range()));
  readonly crumbs = computed(() => tbCrumbs(this.report()?.rows ?? [], this.group()));
  readonly groupRow = computed(() => { const c = this.crumbs(); return c.length ? c[c.length - 1] : null; });
  /** The rows on screen (the cursor moves over these). */
  readonly rows = computed(() => tbVisible(this.report()?.rows ?? [], this.group(), this.detailed() || !!this.find().trim())
    .filter(x => tbMatches(x.row, this.find())));
  readonly selected = computed(() => this.rows()[this.cursor()]?.row ?? null);
  readonly unbalanced = computed(() => { const r = this.report(); return !!r && Math.abs(+r.closingDebit - +r.closingCredit) >= 0.005; });
  readonly hasDiff = computed(() => Math.abs(+(this.report()?.openingDifference ?? 0)) >= 0.005);
  readonly canLedger = computed(() => !!this.me()?.ledgerReport?.view);
  /** Group Summary: every group, in tree order, for the picker. */
  readonly groupOptions = computed(() => (this.report()?.rows ?? []).filter(r => r.kind === 'G').map(r => ({ id: r.id, name: '\u00a0\u00a0\u00a0'.repeat(Math.max(0, r.level - 1)) + (r.name ?? '') })));
  readonly canGroupVouchers = computed(() => !!this.me()?.accounts?.view);

  canNew(type: number | null): boolean { return !!type && !!this.me()?.[VOUCHER_RIGHT[type]]?.create; }
  key(r: TrialBalanceRowDto): string { return r.kind + r.id; }

  constructor() {
    const q = this.route.snapshot.queryParamMap;
    const p = q.get('p') as Period | null;
    if (p && this.periods.some(x => x.id === p)) this.period.set(p);
    if (q.get('from') && q.get('to')) this.range.set({ from: q.get('from')!, to: q.get('to')! });
    this.detailed.set(q.get('d') === '1');
    this.opening.set(this.gs ? q.get('o') !== '0' : q.get('o') === '1');
    const back = q.get('back');
    this.backTo.set(back && /^\/finance\//.test(back) ? { url: back, name: q.get('backName') || 'Report' } : null);
    this.zero.set(q.get('z') === '1');
    this.group.set(Number(q.get('g')) || null);
    const row = Number(q.get('row')) || 0;
    this.want = row ? 'L' + row : '';
    this.init();
  }

  private async init(): Promise<void> {
    const me = await firstValueFrom(this.api.me()).catch(() => null);
    this.me.set(me?.data ?? null);
    if (!me?.success || !(this.gs ? me.data?.accounts?.view : me.data?.trialBalance?.view)) {
      this.error.set(`You do not have View on Finance › ${this.gs ? 'Accounts' : 'Trial Balance'}. Ask the owner to tick it in Users & Roles.`);
      this.loading.set(false);
      return;
    }
    this.loading.set(false);
    this.load();
  }

  // ── the report ──

  load(): void {
    const { from, to } = this.dates();
    if (!from || !to) return;
    this.busy.set(true);
    (this.gs ? this.api.groupSummary({ from, to, zero: this.zero() }) : this.api.trialBalance({ from, to, zero: this.zero() })).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the Trial Balance.', 'error'); return; }
        this.report.set(r.data);
        // a group that has nothing in this period any more: back to the top
        if (this.group() !== null && !r.data.rows.some(x => x.kind === 'G' && x.id === this.group())) this.group.set(null);
        this.afterLoad();
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not load the Trial Balance.', 'error'); },
    });
    this.syncUrl();
  }

  private afterLoad(): void {
    const want = this.want;
    this.want = '';
    let rows = this.rows();
    let at = want ? rows.findIndex(x => this.key(x.row) === want) : -1;
    // the ledger came back from is hidden (condensed view): select the top group it is under
    if (want && at < 0 && !this.detailed()) {
      const all = this.report()?.rows ?? [];
      const r = all.find(x => this.key(x) === want);
      const top = r ? tbCrumbs(all, r.kind === 'G' ? r.id : r.parentGroupId).find(g => rows.some(x => x.row === g)) : null;
      if (top) at = rows.findIndex(x => x.row === top);
    }
    rows = this.rows();
    this.cursor.set(at >= 0 ? at : rows.length ? Math.min(Math.max(this.cursor(), 0), rows.length - 1) : -1);
    this.scrollCursor();
  }

  private syncUrl(): void {
    const p = this.period();
    this.router.navigate([], {
      relativeTo: this.route, replaceUrl: true,
      queryParams: { p: p === 'fy' ? null : p, from: p === 'range' ? this.range().from || null : null, to: p === 'range' ? this.range().to || null : null,
                     d: this.detailed() ? 1 : null, o: this.gs ? (this.opening() ? null : 0) : (this.opening() ? 1 : null), z: this.zero() ? 1 : null, g: this.group(), row: null },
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
  /** Group Summary: the group picked opens. */
  setGroup(v: string): void { this.openGroup(Number(v) || null); }

  /** Alt+F1 (Group Summary): the Group Vouchers of the group on screen (or the group selected at the top). */
  groupVouchers(): void {
    if (!this.canGroupVouchers()) { this.toasts.flash('You do not have View on Finance › Accounts.', 'error'); return; }
    const s = this.selected();
    const g = this.group() ?? (s?.kind === 'G' ? s.id : null);
    if (!g) { this.toasts.flash('Open or select a group first.', 'error'); return; }
    const { from, to } = this.dates();
    this.router.navigate(['/finance/reports/accounts/group-vouchers'], { queryParams: { g, p: 'range', from, to, back: this.backUrl(), backName: this.backName() } });
  }
  goBack(): void { const b = this.backTo(); if (b) this.router.navigateByUrl(b.url); }

  toggleDetailed(): void { const s = this.selected(); this.detailed.set(!this.detailed()); this.keep(s); this.syncUrl(); }
  toggleOpening(): void { this.opening.set(!this.opening()); this.syncUrl(); }
  toggleZero(): void { this.zero.set(!this.zero()); const s = this.selected(); this.want = s ? this.key(s) : ''; this.load(); }
  pick(i: number): void { this.cursor.set(i); }
  /** After the rows change, stay on the same row when it is still listed. */
  private keep(r: TrialBalanceRowDto | null): void {
    const at = r ? this.rows().findIndex(x => x.row === r) : -1;
    this.cursor.set(at >= 0 ? at : Math.min(Math.max(this.cursor(), 0), this.rows().length - 1));
    this.scrollCursor();
  }

  // ── drill: group → its rows → a ledger's report → a voucher ──

  openGroup(id: number | null): void {
    this.group.set(id);
    this.find.set('');
    this.cursor.set(0);
    this.syncUrl();
    this.scrollCursor();
  }
  /** Esc / Backspace: up one level, on the group just left. */
  up(): void {
    const g = this.groupRow();
    if (!g) return;
    this.group.set(g.parentGroupId);
    this.find.set('');
    this.keep(g);
    if (this.cursor() < 0 || this.rows()[this.cursor()]?.row !== g) {
      // the group left is deeper than the condensed level: select its top group
      const top = tbCrumbs(this.report()?.rows ?? [], g.id).find(x => this.rows().some(y => y.row === x));
      if (top) this.keep(top);
    }
    this.syncUrl();
  }

  open(r: TrialBalanceRowDto | null = this.selected()): void {
    if (!r) return;
    if (r.kind === 'G') { this.openGroup(r.id); return; }
    if (!this.canLedger()) { this.toasts.flash('You do not have View on Finance › Ledger Report.', 'error'); return; }
    const { from, to } = this.dates();
    this.router.navigate(['/finance/reports/ledger'], {
      queryParams: { ledger: r.id, p: 'range', from, to, back: this.backUrl(), backName: this.backName() },
    });
  }

  private backUrl(): string {
    const t = this.router.parseUrl(this.router.url);
    delete t.queryParams['row'];
    return this.router.serializeUrl(t);
  }
  private backName(): string {
    const r = this.report();
    const g = this.groupRow();
    return `${this.label}${g ? ' › ' + g.name : ''}${r ? ': ' + dmy(r.from) + ' – ' + dmy(r.to) : ''}`;
  }

  /** F4–F7: a new voucher on the period's last day (today when the period runs to today); back here after Save. */
  newVoucher(type: number | null): void {
    const name = NEW_KEYS.find(k => k.type === type)?.name ?? '';
    if (!type) { this.toasts.flash('Sales and Purchase come with their own pages (not built yet).', 'error'); return; }
    if (!this.me()?.[VOUCHER_RIGHT[type]]?.create) { this.toasts.flash(`You do not have Create on Finance › ${name}.`, 'error'); return; }
    const path = VOUCHER_PATH[type];
    const date = newVoucherDate(this.dates(), this.today, null);
    this.router.navigate([path], { queryParams: { open: 'new', date, back: this.backUrl(), backName: this.backName() } });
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
    if (e.altKey && !e.ctrlKey) {
      if (e.key === 'F5') return fire(() => this.toggleDetailed());
      if (e.key === 'F2') return fire(() => this.setPeriod('range'));
      if (e.key === 'F1' && this.gs) return fire(() => this.groupVouchers());
    }
    if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'b') return fire(() => this.toggleOpening());
    if (e.key === 'Escape' && inFind && this.find()) return fire(() => this.find.set(''));
    if (typing && !inFind) return;
    const n = this.rows().length;
    if (e.key === 'ArrowDown' && n) return fire(() => { this.cursor.set(Math.min(n - 1, this.cursor() + 1)); this.scrollCursor(); });
    if (e.key === 'ArrowUp' && n) return fire(() => { this.cursor.set(Math.max(0, this.cursor() - 1)); this.scrollCursor(); });
    if (e.key === 'PageDown' && n) return fire(() => { this.cursor.set(Math.min(n - 1, this.cursor() + 15)); this.scrollCursor(); });
    if (e.key === 'PageUp' && n) return fire(() => { this.cursor.set(Math.max(0, this.cursor() - 15)); this.scrollCursor(); });
    if (e.key === 'Home' && n && !inFind) return fire(() => { this.cursor.set(0); this.scrollCursor(); });
    if (e.key === 'End' && n && !inFind) return fire(() => { this.cursor.set(n - 1); this.scrollCursor(); });
    if (e.key === 'Enter' && plain && this.selected()) return fire(() => this.open());
    if ((e.key === 'Escape' || (e.key === 'Backspace' && !inFind)) && plain && this.group() !== null) return fire(() => this.up());
    if (e.key === 'Escape' && plain && this.backTo()) return fire(() => this.goBack());
  }

  // ── print and Excel: what is on screen ──

  private title(r: TrialBalanceDto): string {
    const g = this.groupRow();
    return g ? `Group Summary: ${g.name}` : this.label;
  }
  private periodText(r: TrialBalanceDto): string {
    return this.opening() ? `${dmy(r.from)} to ${dmy(r.to)}` : `as on ${dmy(r.to)}`;
  }

  private printRows(r: TrialBalanceDto): PrintRow[] {
    const b = '\u00a0';   // blank, so the print does not fill it with a dash
    const pad = (n: number) => '\u00a0'.repeat(n * 4);
    const out: PrintRow[] = [];
    const top = this.group() === null;
    for (const { row, indent } of tbVisible(r.rows, this.group(), this.detailed())) {
      const name = pad(indent) + (row.name ?? '');
      const cls = row.kind === 'G' ? 'bold' : undefined;
      if (this.opening()) out.push({ cls, cells: [name, drcr(row.opening) || b, row.debit ? money(row.debit) : b, row.credit ? money(row.credit) : b, drcr(row.closing) || b] });
      else { const c = closingCols(row.closing); out.push({ cls, cells: [name, c.debit ? money(c.debit) : b, c.credit ? money(c.credit) : b] }); }
    }
    const g = this.groupRow();
    if (top && this.hasDiff()) {
      const d = -r.openingDifference;
      if (this.opening()) out.push({ cells: ['Difference in opening balances', drcr(d), b, b, drcr(d)] });
      else { const c = closingCols(d); out.push({ cells: ['Difference in opening balances', c.debit ? money(c.debit) : b, c.credit ? money(c.credit) : b] }); }
    }
    if (top) {
      out.push(this.opening() ? { cls: 'total', cells: ['Grand Total', '', money(r.periodDebit), money(r.periodCredit), ''] }
                              : { cls: 'total', cells: ['Grand Total', money(r.closingDebit), money(r.closingCredit)] });
    } else if (g) {
      const c = closingCols(g.closing);
      out.push(this.opening() ? { cls: 'total', cells: [`Total · ${g.name}`, drcr(g.opening), money(g.debit), money(g.credit), drcr(g.closing)] }
                              : { cls: 'total', cells: [`Total · ${g.name}`, c.debit ? money(c.debit) : '', c.credit ? money(c.credit) : ''] });
    }
    return out;
  }

  onPrint(): void {
    const r = this.report();
    if (!r) return;
    this.printer.print(async (): Promise<FinancePrintDoc> => ({
      title: this.title(r), subtitle: this.periodText(r), landscape: this.opening(),
      blocks: [
        { kind: 'fields', fields: [['Branch', r.branchName ?? ''], ['Period', `${dmy(r.from)} to ${dmy(r.to)}`], ['View', this.detailed() ? 'Detailed' : 'Groups']] },
        { kind: 'table', columns: this.opening()
            ? [{ title: 'Particulars' }, { title: 'Opening', right: true }, { title: 'Debit', right: true }, { title: 'Credit', right: true }, { title: 'Closing', right: true }]
            : [{ title: 'Particulars' }, { title: 'Closing debit', right: true }, { title: 'Closing credit', right: true }],
          rows: this.printRows(r) },
      ],
    }));
  }

  async onExcel(): Promise<void> {
    const r = this.report();
    if (!r) return;
    try {
      const all = r.rows;
      const groupName = (id: number | null) => all.find(x => x.kind === 'G' && x.id === id)?.name ?? '';
      const rows: Record<string, string | number | null>[] = tbVisible(all, this.group(), this.detailed()).map(({ row, indent }) => {
        const c = closingCols(row.closing);
        return { name: '    '.repeat(indent) + (row.name ?? ''), kind: row.kind === 'G' ? 'Group' : 'Ledger', under: groupName(row.parentGroupId),
                 opening: row.opening ? Math.abs(row.opening) : null, openingSide: row.opening ? (row.opening > 0 ? 'Dr' : 'Cr') : '',
                 debit: row.debit || null, credit: row.credit || null, closingDebit: c.debit, closingCredit: c.credit };
      });
      if (this.group() === null) {
        if (this.hasDiff()) {
          const c = closingCols(-r.openingDifference);
          rows.push({ name: 'Difference in opening balances', kind: '', under: '', opening: Math.abs(r.openingDifference), openingSide: r.openingDifference > 0 ? 'Cr' : 'Dr',
                      debit: null, credit: null, closingDebit: c.debit, closingCredit: c.credit });
        }
        rows.push({ name: 'Grand Total', kind: '', under: '', opening: null, openingSide: '', debit: +r.periodDebit, credit: +r.periodCredit, closingDebit: +r.closingDebit, closingCredit: +r.closingCredit });
      }
      await exportExcel({
        key: this.gs ? 'group-summary' : 'trial-balance', title: this.title(r), filters: [r.branchName ?? '', `${dmy(r.from)} to ${dmy(r.to)}`, this.detailed() ? 'Detailed' : 'Groups'].filter(Boolean).join(' · '),
        companyName: '', rows, fileName: `TrialBalance-${r.from.slice(0, 10)}-${r.to.slice(0, 10)}.xlsx`,
        columns: [
          { key: 'name', title: 'Particulars' }, { key: 'kind', title: 'Group / Ledger' }, { key: 'under', title: 'Under' },
          { key: 'opening', title: 'Opening', kind: 'money' }, { key: 'openingSide', title: 'Dr / Cr' },
          { key: 'debit', title: 'Debit', kind: 'money' }, { key: 'credit', title: 'Credit', kind: 'money' },
          { key: 'closingDebit', title: 'Closing debit', kind: 'money' }, { key: 'closingCredit', title: 'Closing credit', kind: 'money' },
        ],
      });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }
}
