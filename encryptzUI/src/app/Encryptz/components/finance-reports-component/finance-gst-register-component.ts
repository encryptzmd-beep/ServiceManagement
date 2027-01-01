import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ApiResponse } from '../../Models/ApiModels';
import { FinanceMe } from '../../Models/FinanceModels';
import { GstRegisterMonths, GstRegisterQuery, GstRegisterRow, GstRegisterRows, GstRegisterTotals, GstSide } from '../../Models/GstRegisterModels';
import { AuthService } from '../../Auth/auth-service';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { exportExcel } from '../crm-reports-component/crm-export';
import { FinancePrintDoc, FinancePrintService, PrintRow } from '../finance-shell-component/finance-print';
import { TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { REG_PERIODS, RegPeriod, monthName } from '../finance-vouchers-component/voucher-register-rules';
import { dmy, periodRange, ymd } from '../finance-vouchers-component/voucher-rules';
import { GST_SIDES, GstMonthLine, b2, docPage, gstMatches, gstMonthLines, smoney as money } from './gst-register-rules';

const PAGE = 500;

/**
 * Finance › Reports › Sales Register and Purchase Register (page 36, approved mock docs/mockups/finance-gst-registers.html).
 * The months of the period first (count, taxable, CGST, SGST, IGST, Cess, total), Enter on a month lists its documents in
 * date and number order with the party, GSTIN, place of supply and the tax; Enter on a row opens it on its own page (its
 * Back comes here). Returns are minus rows (Show returns), so every total is net; cancelled documents are never counted.
 * Read only. The side comes from the route (data.side).
 */
@Component({
  selector: 'app-finance-gst-register',
  standalone: true,
  imports: [TransactionToolbarComponent],
  templateUrl: './finance-gst-register-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-ledger-report-component.scss', '../finance-vouchers-component/finance-voucher-register-component.scss', './finance-gst-register-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceGstRegisterComponent {
  private api = inject(FinanceService);
  private auth = inject(AuthService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);
  private toasts = inject(ToastService);

  readonly side: GstSide = this.route.snapshot.data['side'] === 'purchase' ? 'purchase' : 'sales';
  readonly info = GST_SIDES[this.side];
  readonly periods = REG_PERIODS;
  readonly money = money;
  readonly dmy = dmy;
  readonly b2 = b2;

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly me = signal<FinanceMe | null>(null);
  readonly period = signal<RegPeriod>('fy');
  readonly range = signal<{ from: string; to: string }>({ from: '', to: '' });
  readonly seriesId = signal<number | null>(null);
  readonly showReturns = signal(true);
  readonly showCancelled = signal(false);
  /** The month listed (yyyymm), 0 = the whole period, null = the months table. */
  readonly month = signal<number | null>(null);
  readonly months = signal<GstRegisterMonths | null>(null);
  readonly list = signal<GstRegisterRows | null>(null);
  readonly cursor = signal(0);
  readonly find = signal('');
  private backRow = 0;

  readonly dates = computed(() => periodRange(this.period(), new Date(), this.range()));
  readonly lines = computed<GstMonthLine[]>(() => gstMonthLines(this.months()?.months ?? []));
  readonly rows = computed(() => (this.list()?.rows ?? []).filter(r => gstMatches(r, this.find())));
  readonly selected = computed(() => this.month() === null ? null : this.rows()[this.cursor()] ?? null);
  readonly selectedLine = computed(() => this.month() === null ? this.lines()[this.cursor()] ?? null : null);
  readonly listTitle = computed(() => {
    const m = this.month(), r = this.months() ?? this.list();
    return m ? monthName(m) : r ? `${dmy(r.from)} – ${dmy(r.to)}` : '';
  });
  readonly other = computed(() => {
    const o: GstSide = this.side === 'sales' ? 'purchase' : 'sales';
    return this.me()?.[GST_SIDES[o].right]?.view ? GST_SIDES[o] : null;
  });
  readonly seriesName = computed(() => this.months()?.series.find(s => s.seriesId === this.seriesId())?.name ?? '');

  constructor() {
    const q = this.route.snapshot.queryParamMap;
    const p = q.get('p') as RegPeriod | null;
    if (p && this.periods.some(x => x.id === p)) this.period.set(p);
    if (q.get('from') && q.get('to')) this.range.set({ from: q.get('from')!, to: q.get('to')! });
    this.seriesId.set(Number(q.get('sr')) > 0 ? Number(q.get('sr')) : null);
    this.showReturns.set(q.get('ret') !== '0');
    this.showCancelled.set(q.get('cx') === '1');
    const m = q.get('m');
    this.month.set(m === null ? null : Number(m) || 0);
    this.backRow = Number(q.get('row')) || 0;
    this.init();
  }

  private async init(): Promise<void> {
    const me = await firstValueFrom(this.api.me()).catch(() => null);
    this.me.set(me?.data ?? null);
    if (!me?.success || !me.data?.[this.info.right]?.view) {
      this.error.set(`You do not have View on Finance › ${this.info.title}. Ask the owner to tick it in Users & Roles.`);
      this.loading.set(false);
      return;
    }
    this.loading.set(false);
    this.loadMonths();
    if (this.month() !== null) this.loadList();
  }

  private base(): GstRegisterQuery { return { ...this.dates(), seriesId: this.seriesId(), returns: this.showReturns() }; }

  loadMonths(): void {
    const { from, to } = this.dates();
    if (!from || !to) return;
    this.busy.set(true);
    this.api.gstRegisterMonths(this.side, this.base()).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || `Could not load the ${this.info.title}.`, 'error'); return; }
        this.months.set(r.data);
        if (this.month() === null) {
          const lines = this.lines();
          const at = lines.findIndex(l => l.month?.ym === Number(this.route.snapshot.queryParamMap.get('om')));
          this.cursor.set(at >= 0 ? at : Math.max(0, lines.findIndex(l => !l.empty)));
        }
      },
      error: () => { this.busy.set(false); this.toasts.flash(`Could not load the ${this.info.title}.`, 'error'); },
    });
    this.syncUrl();
  }

  /** The dates the list covers: the month (inside the period) or the whole period. */
  listDates(): { from: string; to: string } {
    const m = this.month();
    const { from, to } = this.dates();
    if (!m) return { from, to };
    const y = Math.floor(m / 100), mo = m % 100;
    const a = ymd(new Date(y, mo - 1, 1)), b = ymd(new Date(y, mo, 0));
    return { from: a < from ? from : a, to: b > to ? to : b };
  }
  private query(skip: number, take: number): GstRegisterQuery {
    return { ...this.base(), ...this.listDates(), cancelled: this.showCancelled(), skip, take };
  }

  loadList(more = false): void {
    if (this.month() === null) return;
    this.busy.set(true);
    const have = more ? this.list()?.rows ?? [] : [];
    this.api.gstRegisterRows(this.side, this.query(have.length, PAGE)).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the documents.', 'error'); return; }
        this.list.set({ ...r.data, rows: [...have, ...r.data.rows] });
        if (!more) {
          const at = this.backRow ? this.rows().findIndex(x => x.voucherId === this.backRow) : -1;
          this.backRow = 0;
          this.cursor.set(at >= 0 ? at : 0);
          if (at >= 0) this.scrollCursor();
        }
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not load the documents.', 'error'); },
    });
    if (!more) this.syncUrl();
  }

  private syncUrl(): void {
    const p = this.period();
    this.router.navigate([], {
      relativeTo: this.route, replaceUrl: true,
      queryParams: { p: p === 'fy' ? null : p, from: p === 'range' ? this.range().from || null : null, to: p === 'range' ? this.range().to || null : null,
                     sr: this.seriesId(), ret: this.showReturns() ? null : 0, cx: this.showCancelled() ? 1 : null,
                     m: this.month() === null ? null : this.month(), om: null, row: null },
    });
  }

  setPeriod(p: RegPeriod): void {
    if (p === 'range' && !this.range().from) this.range.set({ ...this.dates() });
    this.period.set(p);
    this.reload();
  }
  setRange(part: 'from' | 'to', v: string): void {
    this.range.set({ ...this.range(), [part]: v });
    if (this.range().from && this.range().to) this.reload();
  }
  setSeries(id: number | null): void { this.seriesId.set(id); this.reload(); }
  toggleReturns(): void { this.showReturns.set(!this.showReturns()); this.reload(); }
  toggleCancelled(): void { this.showCancelled.set(!this.showCancelled()); if (this.month() !== null) this.loadList(); else this.syncUrl(); }
  /** A new period or filter: the months again; the list too when one is open (a month outside the period goes back to the months). */
  reload(): void {
    const m = this.month();
    if (m) { const { from, to } = this.dates(); const ym = (d: string) => Number(d.slice(0, 4)) * 100 + Number(d.slice(5, 7)); if (m < ym(from) || m > ym(to)) this.month.set(null); }
    this.cursor.set(0);
    this.loadMonths();
    if (this.month() !== null) this.loadList();
  }
  switchSide(): void {
    const o = this.other();
    if (o) this.router.navigate([o.path], { queryParams: { p: this.period() === 'fy' ? null : this.period(), from: this.period() === 'range' ? this.range().from : null, to: this.period() === 'range' ? this.range().to : null } });
  }

  openMonth(l: GstMonthLine | null): void {
    if (!l) return;
    if (l.empty || !l.month) { this.toasts.flash(`Nothing in ${l.name}.`, 'error'); return; }
    this.month.set(l.month.ym);
    this.find.set('');
    this.cursor.set(0);
    this.list.set(null);
    this.loadList();
  }
  openAll(): void { this.month.set(0); this.find.set(''); this.cursor.set(0); this.list.set(null); this.loadList(); }
  backToMonths(): void {
    const m = this.month();
    this.month.set(null);
    this.list.set(null);
    const at = this.lines().findIndex(l => l.month?.ym === m);
    this.cursor.set(at >= 0 ? at : 0);
    this.syncUrl();
  }
  pick(i: number): void { this.cursor.set(i); }

  /** Enter on a row: the invoice or return on its own page; its Back (Alt+←) comes back to this row. */
  openDoc(r: GstRegisterRow | null = this.selected()): void {
    if (!r) return;
    const page = docPage(this.side, r.isReturn);
    if (!this.me()?.[page.right] || !(this.me()![page.right] as { view?: boolean }).view) {
      this.toasts.flash(`You do not have View on Finance › ${page.name}.`, 'error'); return;
    }
    const t = this.router.parseUrl(this.router.url);
    t.queryParams['row'] = String(r.voucherId);
    this.router.navigate([page.path], { queryParams: { open: r.voucherId, back: this.router.serializeUrl(t), backName: `${this.info.title}: ${this.listTitle()}` } });
  }

  onFind(): void {
    if (this.month() === null) { this.toasts.flash('Open a month first (Enter), then find in it.', 'error'); return; }
    setTimeout(() => (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus());
  }
  private scrollCursor(): void { setTimeout(() => this.host.nativeElement.querySelector('.sel')?.scrollIntoView?.({ block: 'nearest' })); }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented || this.loading() || this.error()) return;
    const t = e.target as HTMLElement | null;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? '');
    const inFind = !!t?.classList?.contains('find-box');
    const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
    const fire = (run: () => void) => { e.preventDefault(); run(); };
    const inList = this.month() !== null;
    if (e.altKey && !e.ctrlKey) {
      if (e.key === 'F2') return fire(() => this.setPeriod('range'));
      if (e.key.toLowerCase() === 'e') return fire(() => this.onExcel());
    }
    if (typing && !inFind) return;
    const n = inList ? this.rows().length : this.lines().length;
    const move = (to: number) => fire(() => { this.cursor.set(Math.max(0, Math.min(n - 1, to))); this.scrollCursor(); });
    if (e.key === 'ArrowDown' && n) return move(this.cursor() + 1);
    if (e.key === 'ArrowUp' && n) return move(this.cursor() - 1);
    if (e.key === 'PageDown' && n) return move(this.cursor() + 15);
    if (e.key === 'PageUp' && n) return move(this.cursor() - 15);
    if (e.key === 'Home' && n && !inFind) return move(0);
    if (e.key === 'End' && n && !inFind) return move(n - 1);
    if (e.key === 'Enter' && plain) return fire(() => inList ? this.openDoc() : this.openMonth(this.selectedLine()));
    if (e.key === 'Escape') {
      if (inFind && this.find()) return fire(() => this.find.set(''));
      if (inList) return fire(() => this.backToMonths());
    }
  }

  // ── print and Excel ──

  private async allRows(): Promise<GstRegisterRow[]> {
    const r = this.list();
    if (!r) return [];
    let rows = r.rows;
    for (let i = 0; i < 50 && rows.length < r.allCount; i++) {
      const x: ApiResponse<GstRegisterRows> = await firstValueFrom(this.api.gstRegisterRows(this.side, this.query(rows.length, 2000)));
      if (!x.success || !x.data) throw new Error(x.message || 'Could not load the documents.');
      rows = rows.concat(x.data.rows);
      if (!x.data.rows.length) break;
    }
    return rows.filter(x => gstMatches(x, this.find()));
  }

  filtersText(): string {
    return [this.listTitle(), this.seriesName() ? 'Series ' + this.seriesName() : 'All series', this.showReturns() ? 'Returns minus (net)' : 'Without returns',
            this.showCancelled() ? 'Cancelled listed, not counted' : '', this.find() ? `"${this.find()}"` : ''].filter(Boolean).join(' · ');
  }
  private totalsCells(t: Pick<GstRegisterTotals, 'taxable' | 'cgst' | 'sgst' | 'igst' | 'cess' | 'total'>): string[] { return [money(+t.taxable), money(+t.cgst), money(+t.sgst), money(+t.igst), money(+t.cess), money(+t.total)]; }
  private readonly taxCols = [{ title: 'Taxable', right: true }, { title: 'CGST', right: true }, { title: 'SGST', right: true }, { title: 'IGST', right: true }, { title: 'Cess', right: true }, { title: 'Total', right: true }];
  docNo(r: GstRegisterRow): string { return (r.voucherNo ?? '') + (r.isReturn ? ' (Return)' : '') + (r.isReverseCharge ? ' (RCM)' : '') + (r.status === 3 ? ' (Cancelled)' : ''); }

  onPrint(): void {
    if (this.month() === null) { if (this.months()) this.printer.print(() => Promise.resolve(this.monthsPrint())); return; }
    if (this.list()) this.printer.print(() => this.listPrint());
  }
  private monthsPrint(): FinancePrintDoc {
    const r = this.months()!;
    const rows: PrintRow[] = this.lines().map(l => ({ cells: l.month
      ? [l.name, String(l.month.invoices), String(l.month.returns || ''), ...this.totalsCells(l.month)]
      : [l.name, '', '', '', '', '', '', '', ''] }));
    rows.push({ cls: 'total', cells: ['Total (net)', String(r.totals.invoices), String(r.totals.returns || ''), ...this.totalsCells(r.totals)] });
    return {
      title: this.info.title, subtitle: `${dmy(r.from)} – ${dmy(r.to)}`, landscape: true,
      blocks: [
        { kind: 'fields', fields: [['Branch', this.auth.selectedLocationName()], ['Period', `${dmy(r.from)} to ${dmy(r.to)}`], ['Shown', this.filtersText()], ['Cancelled', `${r.totals.cancelled} (not counted)`]] },
        { kind: 'table', columns: [{ title: 'Month' }, { title: this.side === 'sales' ? 'Invoices' : 'Bills', right: true }, { title: 'Returns', right: true }, ...this.taxCols], rows },
      ],
    };
  }
  private async listPrint(): Promise<FinancePrintDoc> {
    const items = await this.allRows();
    const r = this.list()!;
    const pur = this.side === 'purchase';
    const rows: PrintRow[] = items.map(x => ({ cells: [
      dmy(x.voucherDate), this.docNo(x) + (x.against ? ` against ${x.against}` : ''), x.partyName ?? '', x.gstin ?? '',
      pur ? [x.partyRefNo, x.partyRefDate ? dmy(x.partyRefDate) : ''].filter(Boolean).join(' · ') : x.placeOfSupply ?? '',
      ...this.totalsCells(x),
    ] }));
    rows.push({ cls: 'total', cells: ['', `${r.totals.invoices} ${r.totals.invoices === 1 ? this.info.doc : this.info.docs}, ${r.totals.returns} ${r.totals.returns === 1 ? 'return' : 'returns'} (net)`, '', '', '', ...this.totalsCells(r.totals)] });
    return {
      title: this.info.title, subtitle: this.listTitle(), landscape: true,
      blocks: [
        { kind: 'fields', fields: [['Branch', this.auth.selectedLocationName()], ['Period', `${dmy(this.listDates().from)} to ${dmy(this.listDates().to)}`], ['Shown', this.filtersText()]] },
        { kind: 'table', columns: [{ title: 'Date' }, { title: 'Number', mono: true }, { title: this.info.party }, { title: 'GSTIN', mono: true },
          { title: pur ? "Supplier's bill" : 'POS' }, ...this.taxCols], rows },
      ],
    };
  }

  async onExcel(): Promise<void> {
    try {
      const name = this.info.title.replace(/ /g, '-');
      if (this.month() === null) {
        const r = this.months();
        if (!r) return;
        const rows: Record<string, string | number | null>[] = this.lines().filter(l => l.month).map(l => ({
          month: l.name, invoices: l.month!.invoices, returns: l.month!.returns, cancelled: l.month!.cancelled, taxable: +l.month!.taxable,
          cgst: +l.month!.cgst, sgst: +l.month!.sgst, igst: +l.month!.igst, cess: +l.month!.cess, total: +l.month!.total,
        }));
        await exportExcel({
          key: `gst-register-${this.side}-months`, title: this.info.title, filters: [this.auth.selectedLocationName(), this.filtersText()].filter(Boolean).join(' · '), companyName: '', rows,
          fileName: `${name}-${r.from.slice(0, 10)}-${r.to.slice(0, 10)}.xlsx`,
          columns: [{ key: 'month', title: 'Month' }, { key: 'invoices', title: this.side === 'sales' ? 'Invoices' : 'Bills', kind: 'number' }, { key: 'returns', title: 'Returns', kind: 'number' },
                    { key: 'cancelled', title: 'Cancelled', kind: 'number' }, { key: 'taxable', title: 'Taxable', kind: 'money' }, { key: 'cgst', title: 'CGST', kind: 'money' },
                    { key: 'sgst', title: 'SGST', kind: 'money' }, { key: 'igst', title: 'IGST', kind: 'money' }, { key: 'cess', title: 'Cess', kind: 'money' }, { key: 'total', title: 'Total', kind: 'money' }],
        });
        return;
      }
      const items = await this.allRows();
      const rows: Record<string, string | number | null>[] = items.map(x => ({
        date: dmy(x.voucherDate), number: x.voucherNo ?? '', kind: x.isReturn ? 'Return' : this.side === 'sales' ? 'Invoice' : 'Bill', status: x.status === 3 ? 'Cancelled' : 'Saved',
        party: x.partyName ?? '', gstin: x.gstin ?? '', b2: b2(x), pos: x.placeOfSupply ?? '', ref: x.partyRefNo ?? '', refDate: x.partyRefDate ? dmy(x.partyRefDate) : '',
        rcm: x.isReverseCharge ? 'Yes' : '', against: x.against ?? '',
        taxable: +x.taxable, cgst: +x.cgst, sgst: +x.sgst, igst: +x.igst, cess: +x.cess, total: +x.total,
      }));
      await exportExcel({
        key: `gst-register-${this.side}`, title: this.info.title, filters: [this.auth.selectedLocationName(), this.filtersText()].filter(Boolean).join(' · '), companyName: '', rows,
        fileName: `${name}-${this.listDates().from}-${this.listDates().to}.xlsx`,
        columns: [
          { key: 'date', title: 'Date' }, { key: 'number', title: 'Number' }, { key: 'kind', title: 'Document' }, { key: 'status', title: 'Status' },
          { key: 'party', title: this.info.party }, { key: 'gstin', title: 'GSTIN' }, { key: 'b2', title: 'B2B / B2C' }, { key: 'pos', title: 'Place of supply' },
          { key: 'ref', title: this.side === 'sales' ? "Customer's ref" : "Supplier's bill" }, { key: 'refDate', title: 'Its date' }, { key: 'rcm', title: 'Reverse charge' },
          { key: 'against', title: 'Against' }, { key: 'taxable', title: 'Taxable', kind: 'money' }, { key: 'cgst', title: 'CGST', kind: 'money' }, { key: 'sgst', title: 'SGST', kind: 'money' },
          { key: 'igst', title: 'IGST', kind: 'money' }, { key: 'cess', title: 'Cess', kind: 'money' }, { key: 'total', title: 'Total', kind: 'money' },
        ],
      });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }
}
