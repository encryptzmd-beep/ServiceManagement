import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { BalanceSheetDto, CLOSING_STOCK_LINE, FinanceMe, TrialBalanceRowDto } from '../../Models/FinanceModels';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { exportExcel } from '../crm-reports-component/crm-export';
import { money } from '../finance-ledgers-component/finance-masters';
import { FinancePrintDoc, FinancePrintService, PrintRow } from '../finance-shell-component/finance-print';
import { TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { Period, dmy, periodRange, ymd } from '../finance-vouchers-component/voucher-rules';
import { NEW_KEYS, VOUCHER_PATH, VOUCHER_RIGHT, newVoucherDate } from './ledger-report-rules';
import { TB_PERIODS, drcr, tbCrumbs, tbVisible } from './trial-balance-rules';
import { PlLine, plAmount, plMatches, plOpens } from './profit-loss-rules';
import { bsSides, bsTreeOf, bsVertical } from './balance-sheet-rules';

/**
 * Finance › Reports › Balance Sheet (page 18): Tally's Balance Sheet of the branch chosen at the top, as at the last day of the period.
 * Horizontal on a desktop (Capital and Liabilities left, Assets right), vertical with Ctrl+V and on a phone. Alt+F5 Detailed shows
 * sub-groups and ledgers. Enter opens a group (Group Summary), then a ledger (its Ledger report), then a voucher; Enter on
 * Profit & Loss A/c opens the Profit & Loss page; Esc goes back up. Stock-in-Hand is the closing stock
 * entered by the user (page 38; Enter on it opens that page), else the Stock-in-Hand ledgers' balance.
 */
@Component({
  selector: 'app-finance-balance-sheet',
  standalone: true,
  imports: [TransactionToolbarComponent, NgTemplateOutlet],
  templateUrl: './finance-balance-sheet-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-ledger-report-component.scss', './finance-trial-balance-component.scss', './finance-profit-loss-component.scss', './finance-balance-sheet-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceBalanceSheetComponent {
  private api = inject(FinanceService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);
  private toasts = inject(ToastService);

  readonly periods = TB_PERIODS;
  readonly newKeys = NEW_KEYS;
  readonly money = money;
  readonly dmy = dmy;
  readonly drcr = drcr;
  readonly amt = plAmount;
  readonly opens = plOpens;
  /** A strip figure: below zero in brackets. */
  sm(n: number): string { return n < 0 ? `(${money(n)})` : money(n); }

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly me = signal<FinanceMe | null>(null);
  readonly period = signal<Period>('fy');
  readonly range = signal<{ from: string; to: string }>({ from: '', to: '' });
  readonly detailed = signal(false);
  readonly vertical = signal(false);
  readonly phone = signal(typeof window !== 'undefined' && window.innerWidth <= 600);
  readonly report = signal<BalanceSheetDto | null>(null);
  /** The group opened with Enter (its Group Summary); null: the Balance Sheet. */
  readonly group = signal<number | null>(null);
  readonly selKey = signal('');
  readonly gcur = signal(0);
  readonly find = signal('');
  readonly keysOpen = signal(false);
  /** A ledger (or 'pl', the Profit & Loss A/c line) to select after loading: back from its report. */
  private want = 0;
  private wantPl = false;
  private readonly today = ymd(new Date());

  readonly dates = computed(() => periodRange(this.period(), new Date(), this.range()));
  readonly isVertical = computed(() => this.vertical() || this.phone());
  readonly sides = computed(() => { const r = this.report(); return r ? bsSides(r, this.detailed() || !!this.find().trim()) : { left: [], right: [] }; });
  readonly vlines = computed(() => { const r = this.report(); return r ? bsVertical(r, this.detailed() || !!this.find().trim()) : []; });
  /** The lines the cursor moves over: one list (vertical) or the two sides. */
  readonly cols = computed(() => this.isVertical() ? [this.vlines().filter(plOpens)] : [this.sides().left.filter(plOpens), this.sides().right.filter(plOpens)]);
  readonly selected = computed(() => this.cols().flat().find(l => l.key === this.selKey()) ?? null);

  readonly tree = computed(() => { const r = this.report(), g = this.group(); return r && g !== null ? bsTreeOf(r, g) : null; });
  readonly crumbs = computed(() => tbCrumbs(this.tree()?.rows ?? [], this.group()));
  readonly groupRow = computed(() => { const c = this.crumbs(); return c.length ? c[c.length - 1] : null; });
  readonly grows = computed(() => tbVisible(this.tree()?.rows ?? [], this.group(), true));
  readonly gselected = computed(() => this.grows()[this.gcur()]?.row ?? null);
  readonly canLedger = computed(() => !!this.me()?.ledgerReport?.view);
  readonly canStock = computed(() => !!this.me()?.closingStock?.view);
  readonly canPl = computed(() => !!this.me()?.profitLoss?.view);

  canNew(type: number | null): boolean { return !!type && !!this.me()?.[VOUCHER_RIGHT[type]]?.create; }
  hit(l: PlLine): boolean { return plMatches(l, this.find()); }

  constructor() {
    const q = this.route.snapshot.queryParamMap;
    const p = q.get('p') as Period | null;
    if (p && this.periods.some(x => x.id === p)) this.period.set(p);
    if (q.get('from') && q.get('to')) this.range.set({ from: q.get('from')!, to: q.get('to')! });
    this.detailed.set(q.get('d') === '1');
    this.vertical.set(q.get('v') === '1');
    this.group.set(Number(q.get('g')) || null);
    this.want = Number(q.get('row')) || 0;
    this.wantPl = q.get('at') === 'pl';
    this.init();
  }

  @HostListener('window:resize')
  onResize(): void { this.phone.set(window.innerWidth <= 600); }

  private async init(): Promise<void> {
    const me = await firstValueFrom(this.api.me()).catch(() => null);
    this.me.set(me?.data ?? null);
    if (!me?.success || !me.data?.balanceSheet?.view) {
      this.error.set('You do not have View on Finance › Balance Sheet. Ask the owner to tick it in Users & Roles.');
      this.loading.set(false);
      return;
    }
    this.loading.set(false);
    this.load();
  }

  load(): void {
    const { from, to } = this.dates();
    if (!from || !to) return;
    this.busy.set(true);
    this.api.balanceSheet({ from, to }).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the Balance Sheet.', 'error'); return; }
        this.report.set(r.data);
        if (this.group() !== null && !bsTreeOf(r.data, this.group()!)) this.group.set(null);
        this.afterLoad();
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not load the Balance Sheet.', 'error'); },
    });
    this.syncUrl();
  }

  private afterLoad(): void {
    const want = this.want, wantPl = this.wantPl;
    this.want = 0;
    this.wantPl = false;
    if (this.group() !== null) {
      const at = want ? this.grows().findIndex(x => x.row.kind === 'L' && x.row.id === want) : -1;
      this.gcur.set(at >= 0 ? at : 0);
    } else {
      const all = this.cols().flat();
      let line = wantPl ? all.find(l => l.kind === 'pl') : want ? all.find(l => l.kind === 'L' && l.id === want) : undefined;
      if (want && !line) {
        // the ledger is hidden (groups only): select the top group it is under
        const r = this.report()!;
        for (const rows of [r.liabilities, r.assets]) {
          const led = rows.find(x => x.kind === 'L' && x.id === want);
          const top = led ? tbCrumbs(rows, led.parentGroupId)[0] : null;
          if (top) line = all.find(l => l.kind === 'G' && l.id === top.id);
        }
      }
      if (!line && !all.some(l => l.key === this.selKey())) line = all[0];
      if (line) this.selKey.set(line.key);
    }
    this.scrollCursor();
  }

  private syncUrl(): void {
    const p = this.period();
    this.router.navigate([], {
      relativeTo: this.route, replaceUrl: true,
      queryParams: { p: p === 'fy' ? null : p, from: p === 'range' ? this.range().from || null : null, to: p === 'range' ? this.range().to || null : null,
                     d: this.detailed() ? 1 : null, v: this.vertical() ? 1 : null, g: this.group(), row: null, at: null },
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
  toggleDetailed(): void { this.detailed.set(!this.detailed()); this.keepSel(); this.syncUrl(); }
  toggleVertical(): void { this.vertical.set(!this.vertical()); this.keepSel(); this.syncUrl(); }
  private keepSel(): void { if (!this.cols().flat().some(l => l.key === this.selKey())) this.selKey.set(this.cols().flat()[0]?.key ?? ''); this.scrollCursor(); }
  pick(l: PlLine): void { if (plOpens(l)) this.selKey.set(l.key); }
  onFindInput(v: string): void {
    this.find.set(v);
    const first = this.cols().flat().find(l => plMatches(l, v));
    if (first) { this.selKey.set(first.key); this.scrollCursor(); }
  }

  // ── moving: ↑ ↓ in a side, ← → between the sides ──

  private where(): { c: number; i: number } {
    const cols = this.cols();
    for (let c = 0; c < cols.length; c++) { const i = cols[c].findIndex(l => l.key === this.selKey()); if (i >= 0) return { c, i }; }
    return { c: 0, i: -1 };
  }
  move(dr: number, dc = 0): void {
    const cols = this.cols();
    let { c, i } = this.where();
    if (dc) {
      const nc = c + dc;
      if (nc < 0 || nc >= cols.length || !cols[nc].length) return;
      c = nc; i = Math.min(Math.max(i, 0), cols[c].length - 1);
    } else {
      if (!cols[c]?.length) return;
      i = Math.min(cols[c].length - 1, Math.max(0, i + dr));
    }
    this.selKey.set(cols[c][i].key);
    this.scrollCursor();
  }

  // ── drill: group → Group Summary → a ledger's report → a voucher; Profit & Loss A/c → the Profit & Loss ──

  open(l: PlLine | null = this.selected()): void {
    if (!l) return;
    if (l.kind === 'G') { if (this.isStockGroup(l.id!)) this.openStock(); else this.openGroup(l.id!); return; }
    if (l.kind === 'L') { this.openLedger(l.id!); return; }
    if (l.kind === 'pl') this.openProfitLoss();
  }
  openGroup(id: number | null): void {
    this.group.set(id);
    this.gcur.set(0);
    this.find.set('');
    this.syncUrl();
    this.scrollCursor();
  }
  /** Esc / Backspace in a Group Summary: up one level, on the group left. */
  up(): void {
    const g = this.groupRow();
    if (!g) return;
    const parent = g.parentGroupId !== null && this.tree()?.rows.some(x => x.kind === 'G' && x.id === g.parentGroupId) ? g.parentGroupId : null;
    this.group.set(parent);
    if (parent === null) {
      const line = this.cols().flat().find(l => l.kind === 'G' && l.id === g.id)
        ?? this.cols().flat().find(l => l.kind === 'G' && l.id === tbCrumbs(this.tree()?.rows ?? this.allRows(), g.id)[0]?.id);
      if (line) this.selKey.set(line.key);
    } else {
      const at = this.grows().findIndex(x => x.row === g);
      this.gcur.set(at >= 0 ? at : 0);
    }
    this.syncUrl();
    this.scrollCursor();
  }
  private allRows(): TrialBalanceRowDto[] { const r = this.report(); return r ? [...r.liabilities, ...r.assets] : []; }
  openRow(r: TrialBalanceRowDto | null = this.gselected()): void {
    if (!r) return;
    if (r.kind === 'G' && this.isStockGroup(r.id)) { this.openStock(); return; }
    if (r.kind === 'G') { this.group.set(r.id); this.gcur.set(0); this.syncUrl(); this.scrollCursor(); return; }
    this.openLedger(r.id);
  }

  /** Stock-in-Hand holding only the entered closing stock: there is nothing more to open than the entry itself. */
  private isStockGroup(id: number): boolean {
    const under = this.allRows().filter(x => x.parentGroupId === id);
    return under.length === 1 && under[0].kind === 'L' && under[0].id === CLOSING_STOCK_LINE;
  }
  openStock(): void {
    if (!this.canStock()) { this.toasts.flash('You do not have View on Finance › Closing Stock.', 'error'); return; }
    const back = this.router.parseUrl(this.backUrl());
    back.queryParams = { ...back.queryParams, row: CLOSING_STOCK_LINE };
    this.router.navigate(['/finance/inventory/closing-stock'], {
      queryParams: { on: ymd(this.report()?.closingStockOn) || null, back: this.router.serializeUrl(back), backName: this.backName() },
    });
  }

  openLedger(id: number): void {
    if (id === CLOSING_STOCK_LINE) { this.openStock(); return; }
    if (!this.canLedger()) { this.toasts.flash('You do not have View on Finance › Ledger Report.', 'error'); return; }
    const { from, to } = this.dates();
    this.router.navigate(['/finance/reports/ledger'], {
      queryParams: { ledger: id, p: 'range', from, to, back: this.backUrl(), backName: this.backName() },
    });
  }
  openProfitLoss(): void {
    if (!this.canPl()) { this.toasts.flash('You do not have View on Finance › Profit Loss.', 'error'); return; }
    const r = this.report();
    const { from, to } = this.dates();
    // the profit of the period: the Profit & Loss from the period's first day (moved to the books start when earlier)
    this.router.navigate(['/finance/reports/profit-loss'], {
      queryParams: { p: 'range', from: r ? r.from.slice(0, 10) : from, to, back: this.backUrl(), backName: this.backName() },
    });
  }

  private backUrl(): string {
    const t = this.router.parseUrl(this.router.url);
    delete t.queryParams['row'];
    delete t.queryParams['at'];
    return this.router.serializeUrl(t);
  }
  private backName(): string {
    const r = this.report();
    const g = this.groupRow();
    return `Balance Sheet${g ? ' › ' + g.name : ''}${r ? ': as at ' + dmy(r.to) : ''}`;
  }

  /** F4–F7: a new voucher on the period's last day (today when the period runs to today); back here after Save. */
  newVoucher(type: number | null): void {
    const name = NEW_KEYS.find(k => k.type === type)?.name ?? '';
    if (!type) { this.toasts.flash('Sales and Purchase come with their own pages (not built yet).', 'error'); return; }
    if (!this.canNew(type)) { this.toasts.flash(`You do not have Create on Finance › ${name}.`, 'error'); return; }
    const date = newVoucherDate(this.dates(), this.today, null);
    this.router.navigate([VOUCHER_PATH[type]], { queryParams: { open: 'new', date, back: this.backUrl(), backName: this.backName() } });
  }

  onFind(): void { setTimeout(() => (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus()); }
  private scrollCursor(): void { setTimeout(() => this.host.nativeElement.querySelector('.pr.sel, .t.sel')?.scrollIntoView?.({ block: 'nearest' })); }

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
    }
    if (e.key === 'Escape' && inFind && this.find()) return fire(() => this.onFindInput(''));
    if (typing && !inFind) return;
    if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'v' && !inFind) return fire(() => this.toggleVertical());
    if (this.group() !== null) {
      const n = this.grows().length;
      if (e.key === 'ArrowDown' && n) return fire(() => { this.gcur.set(Math.min(n - 1, this.gcur() + 1)); this.scrollCursor(); });
      if (e.key === 'ArrowUp' && n) return fire(() => { this.gcur.set(Math.max(0, this.gcur() - 1)); this.scrollCursor(); });
      if (e.key === 'Enter' && plain) return fire(() => this.openRow());
      if ((e.key === 'Escape' || (e.key === 'Backspace' && !inFind)) && plain) return fire(() => this.up());
      return;
    }
    if (e.key === 'ArrowDown') return fire(() => this.move(1));
    if (e.key === 'ArrowUp') return fire(() => this.move(-1));
    if (e.key === 'ArrowRight' && !inFind) return fire(() => this.move(0, 1));
    if (e.key === 'ArrowLeft' && !inFind) return fire(() => this.move(0, -1));
    if (e.key === 'Enter' && plain && this.selected()) return fire(() => this.open());
  }

  // ── print and Excel: what is on screen ──

  private cells(l: PlLine | undefined, pad: number): string[] {
    const b = '\u00a0';
    if (!l || l.kind === 'gap') return [b, b, b];
    return [b.repeat(l.indent * pad) + (l.name || b), l.inner ? plAmount(l) || b : b, !l.inner ? plAmount(l) || b : b];
  }
  private printLines(lines: PlLine[]): PrintRow[] {
    return lines.filter(l => l.kind !== 'gap').map(l => ({
      cls: l.kind === 'G' || l.kind === 'pl' || l.kind === 'sec' ? 'bold' : l.kind === 'total' ? 'total' : undefined,
      cells: this.cells(l, 4),
    }));
  }
  private printSides(left: PlLine[], right: PlLine[]): PrintRow[] {
    const rows: PrintRow[] = [];
    for (let i = 0; i < Math.max(left.length, right.length); i++) {
      const strong = [left[i], right[i]].some(x => x?.kind === 'total');
      rows.push({ cls: strong ? 'total' : undefined, cells: [...this.cells(left[i], 3), ...this.cells(right[i], 3)] });
    }
    return rows;
  }

  onPrint(): void {
    const r = this.report();
    if (!r) return;
    const g = this.groupRow();
    const fields: [string, string][] = [['Branch', r.branchName ?? ''], ['As at', dmy(r.to)]];
    const sub = `as at ${dmy(r.to)}`;
    this.printer.print(async (): Promise<FinancePrintDoc> => {
      if (g) {
        const rows: PrintRow[] = this.grows().map(({ row, indent }) => ({ cls: row.kind === 'G' ? 'bold' : undefined,
          cells: ['\u00a0'.repeat(indent * 4) + (row.name ?? ''), drcr(row.opening) || '\u00a0', row.debit ? money(row.debit) : '\u00a0', row.credit ? money(row.credit) : '\u00a0', drcr(row.closing) || '\u00a0'] }));
        rows.push({ cls: 'total', cells: [`Total · ${g.name}`, drcr(g.opening) || '\u00a0', money(g.debit), money(g.credit), drcr(g.closing) || '\u00a0'] });
        return { title: `Group Summary: ${g.name}`, subtitle: sub, blocks: [{ kind: 'fields', fields },
          { kind: 'table', columns: [{ title: 'Particulars' }, { title: 'Opening', right: true }, { title: 'Debit', right: true }, { title: 'Credit', right: true }, { title: 'Closing', right: true }], rows }] };
      }
      if (this.isVertical()) {
        return { title: 'Balance Sheet', subtitle: sub, blocks: [{ kind: 'fields', fields },
          { kind: 'table', columns: [{ title: 'Particulars' }, { title: '', right: true }, { title: 'Amount', right: true }], rows: this.printLines(this.vlines()) }] };
      }
      const s = this.sides();
      return { title: 'Balance Sheet', subtitle: sub, landscape: true, blocks: [{ kind: 'fields', fields },
        { kind: 'table', columns: [{ title: 'Capital and Liabilities' }, { title: '', right: true }, { title: 'Amount', right: true }, { title: 'Assets' }, { title: '', right: true }, { title: 'Amount', right: true }],
          rows: this.printSides(s.left, s.right) }] };
    });
  }

  async onExcel(): Promise<void> {
    const r = this.report();
    if (!r) return;
    try {
      const rows: Record<string, string | number | null>[] = this.vlines().map(l => ({
        name: '    '.repeat(l.indent) + l.name, ledger: l.inner ? l.amount : null, amount: l.inner ? null : l.amount,
      }));
      await exportExcel({
        key: 'balance-sheet', title: 'Balance Sheet', filters: [r.branchName ?? '', `as at ${dmy(r.to)}`].filter(Boolean).join(' · '),
        companyName: '', rows, fileName: `BalanceSheet-${r.to.slice(0, 10)}.xlsx`,
        columns: [{ key: 'name', title: 'Particulars' }, { key: 'ledger', title: 'Ledger / sub-group', kind: 'money' }, { key: 'amount', title: 'Amount', kind: 'money' }],
      });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }
}
