import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { FinanceMe, FinanceRights } from '../../Models/FinanceModels';
import { GrossProfit, ProfitFigures, ProfitInvoiceRow, ProfitItemRow, ProfitLine, ProfitProjectRow } from '../../Models/GrossProfitModels';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { exportExcel } from '../crm-reports-component/crm-export';
import { FinancePrintDoc, FinancePrintService, PrintColumn, PrintRow } from '../finance-shell-component/finance-print';
import { REG_PERIODS, RegPeriod } from '../finance-vouchers-component/voucher-register-rules';
import { dmy, periodRange } from '../finance-vouchers-component/voucher-rules';
import { TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { NOTES_NAME, NO_PROJECT, PROFIT_SHOWS, PROFIT_TABS, ProfitShow, ProfitTab, belowCost, countText, invoiceRows, itemRows, leftOutText, marginText, sumMaterial, sumProfit } from './gross-profit-rules';
import { smoney } from './gst-register-rules';
import { qty } from './stock-summary-rules';

const LINES = 300;
/** The pages Enter opens: a sale, a return, and the notes without goods. */
const PAGES: Record<string, { path: string; name: string; right: (m: FinanceMe) => FinanceRights | undefined }> = {
  '1-1': { path: '/finance/vouchers/sales-invoice', name: 'Sales Invoice', right: m => m.salesInvoice },
  '7-2': { path: '/finance/vouchers/sales-return', name: 'Sales Return', right: m => m.salesReturn },
  '7-3': { path: '/finance/vouchers/credit-note', name: 'Credit Note', right: m => m.creditNote },
  '8-3': { path: '/finance/vouchers/debit-note', name: 'Debit Note', right: m => m.debitNote },
};

/**
 * Finance › Reports › Gross Profit (page 48, approved mock docs/mockups/finance-gross-profit.html): the sales of a period without
 * GST, less what the goods cost, by invoice, item or project. Space opens the lines of an invoice, Enter its voucher (Back comes
 * back to the row); on an item or a project Enter lists its invoices and Esc goes back.
 */
@Component({
  selector: 'app-finance-gross-profit',
  standalone: true,
  imports: [TransactionToolbarComponent],
  templateUrl: './finance-gross-profit-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-ledger-report-component.scss', '../finance-vouchers-component/finance-voucher-register-component.scss', './finance-stock-summary-component.scss', './finance-batch-expiry-component.scss', './finance-stock-analysis-component.scss', './finance-gross-profit-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceGrossProfitComponent {
  private api = inject(FinanceService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);
  private toasts = inject(ToastService);

  readonly tabs = PROFIT_TABS;
  readonly shows = PROFIT_SHOWS;
  readonly periods = REG_PERIODS;
  readonly notesName = NOTES_NAME;
  readonly noProject = NO_PROJECT;
  readonly dmy = dmy;
  readonly qty = qty;
  readonly money = smoney;
  readonly margin = marginText;
  readonly below = belowCost;
  readonly count = countText;

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly me = signal<FinanceMe | null>(null);
  readonly tab = signal<ProfitTab>('invoice');
  readonly period = signal<RegPeriod>('month');
  readonly range = signal<{ from: string; to: string }>({ from: '', to: '' });
  readonly show = signal<ProfitShow>('all');
  readonly groupId = signal<number | null>(null);
  /** By invoice: only this item or project (0 = none), opened from its row. */
  readonly itemId = signal<number | null>(null);
  readonly projectId = signal<number | null>(null);
  readonly only = signal('');
  readonly find = signal('');
  readonly filters = signal(false);
  readonly limit = signal(LINES);
  readonly cursor = signal(0);
  readonly data = signal<GrossProfit | null>(null);
  /** The lines of the vouchers opened with Space. */
  readonly open = signal<ReadonlyMap<number, ProfitLine[]>>(new Map());
  private backRow: number | null = null;
  private asked = 0;

  readonly dates = computed(() => periodRange(this.period(), new Date(), this.range()));
  readonly invoices = computed(() => invoiceRows(this.data()?.invoices ?? [], this.show(), this.find()));
  readonly items = computed(() => itemRows(this.data()?.items ?? [], this.data()?.groups ?? [], this.groupId(), this.find()));
  readonly projects = computed(() => { const f = this.find().trim().toLowerCase(); return (this.data()?.projects ?? []).filter(p => !f || `${p.name ?? NO_PROJECT} ${p.costCentre ?? ''}`.toLowerCase().includes(f)); });
  readonly rows = computed<ProfitFigures[]>(() => this.tab() === 'invoice' ? this.invoices() : this.tab() === 'item' ? this.items() : this.projects());
  readonly invoicesShown = computed(() => this.invoices().slice(0, this.limit()));
  readonly itemsShown = computed(() => this.items().slice(0, this.limit()));
  readonly projectsShown = computed(() => this.projects().slice(0, this.limit()));
  readonly shownCount = computed(() => Math.min(this.limit(), this.rows().length));
  readonly sum = computed(() => sumProfit(this.rows()));
  readonly material = computed(() => sumMaterial(this.projects()));
  /** The columns of the material show once a project has some. */
  readonly hasMaterial = computed(() => (this.data()?.projects ?? []).some(p => !!+(p.material ?? 0)));
  readonly note = computed(() => leftOutText(this.data()?.leftOut ?? []));
  readonly narrowed = computed(() => this.itemId() !== null || this.projectId() !== null);
  readonly hasProjects = computed(() => (this.data()?.invoices ?? []).some(r => r.projectName));

  constructor() {
    const q = this.route.snapshot.queryParamMap, num = (k: string) => q.get(k) === null ? null : Number(q.get(k)) || 0;
    const v = q.get('v') as ProfitTab | null, s = q.get('s') as ProfitShow | null, p = q.get('p') as RegPeriod | null;
    if (v && this.tabs.some(t => t.id === v)) this.tab.set(v);
    if (s && this.shows.some(x => x.id === s)) this.show.set(s);
    if (p && this.periods.some(x => x.id === p)) this.period.set(p);
    this.range.set({ from: q.get('from') ?? '', to: q.get('to') ?? '' });
    if (this.period() === 'range' && !(this.range().from && this.range().to)) this.period.set('month');
    this.groupId.set(num('gr'));
    this.itemId.set(num('item'));
    this.projectId.set(num('proj'));
    this.only.set(q.get('only') ?? '');
    this.backRow = num('row');
    this.init();
  }

  private async init(): Promise<void> {
    const me = await firstValueFrom(this.api.me()).catch(() => null);
    this.me.set(me?.data ?? null);
    this.loading.set(false);
    if (!me?.success || !me.data?.grossProfit?.view) {
      this.error.set('You do not have View on Finance › Gross Profit. Ask the owner to tick it in Users & Roles.');
      return;
    }
    this.load();
  }

  load(): void {
    const ask = ++this.asked, d = this.dates(), tab = this.tab();
    this.busy.set(true);
    this.open.set(new Map());
    this.syncUrl();
    this.api.grossProfit({ from: d.from, to: d.to, view: tab, itemId: this.itemId(), projectId: this.projectId() }).subscribe({
      next: r => {
        if (ask !== this.asked) return;      // an older answer
        this.busy.set(false);
        if (!r.success || !r.data) { this.data.set(null); this.toasts.flash(r.message || 'Could not load the report.', 'error'); return; }
        this.data.set(r.data);
        const at = this.backRow === null ? -1 : this.rows().findIndex(x => this.keyOf(x) === this.backRow);
        this.backRow = null;
        if (at >= this.limit()) this.limit.set(at + 1);
        this.cursor.set(at >= 0 ? at : Math.min(this.cursor(), Math.max(0, this.rows().length - 1)));
        if (at >= 0) this.scrollCursor();
      },
      error: () => { if (ask !== this.asked) return; this.busy.set(false); this.data.set(null); this.toasts.flash('Could not load the report.', 'error'); },
    });
  }
  private keyOf(r: ProfitFigures): number { return this.tab() === 'invoice' ? (r as ProfitInvoiceRow).voucherId : this.tab() === 'item' ? (r as ProfitItemRow).itemId ?? 0 : (r as ProfitProjectRow).finProjectId ?? 0; }

  private params(): Record<string, string | number | null> {
    const t = this.tab(), range = this.period() === 'range';
    return { v: t === 'invoice' ? null : t, p: this.period() === 'month' ? null : this.period(), from: range ? this.range().from : null, to: range ? this.range().to : null, s: t === 'invoice' && this.show() !== 'all' ? this.show() : null,
             gr: t === 'item' ? this.groupId() : null, item: this.itemId(), proj: this.projectId(), only: this.narrowed() ? this.only() : null, row: null };
  }
  private syncUrl(): void { this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: this.params() }); }
  private fresh(): void { this.cursor.set(0); this.limit.set(LINES); this.syncUrl(); }

  setTab(t: ProfitTab, row: number | null = null): void {
    if (t === this.tab() && !this.narrowed()) return;
    this.tab.set(t);
    this.itemId.set(null); this.projectId.set(null); this.only.set('');
    this.backRow = row;
    this.start();
  }
  private start(): void { this.data.set(null); this.find.set(''); this.show.set('all'); this.cursor.set(0); this.limit.set(LINES); this.load(); }

  /** Enter on an item or a project: its invoices. */
  narrow(r: ProfitItemRow | ProfitProjectRow | undefined): void {
    if (!r) return;
    if ('finProjectId' in r) { this.projectId.set(r.finProjectId ?? 0); this.only.set(r.name ?? NO_PROJECT); }
    else { this.itemId.set(r.itemId ?? 0); this.only.set(r.name ?? NOTES_NAME); }
    this.tab.set('invoice');
    this.start();
  }
  /** Back from the invoices of an item or a project to its row. */
  widen(): void {
    if (this.projectId() !== null) this.setTab('project', this.projectId()); else if (this.itemId() !== null) this.setTab('item', this.itemId());
  }

  setPeriod(p: RegPeriod): void {
    if (p === 'range' && !this.range().from) this.range.set({ ...this.dates() });
    this.period.set(p);
    this.cursor.set(0);
    this.load();
  }
  setRange(part: 'from' | 'to', v: string): void {
    this.range.set({ ...this.range(), [part]: v });
    if (this.range().from && this.range().to) { this.cursor.set(0); this.load(); }
  }
  setShow(s: ProfitShow): void { this.show.set(s); this.fresh(); }
  setGroup(v: string): void { this.groupId.set(v === '' ? null : Number(v)); this.fresh(); }
  setFind(v: string): void { this.find.set(v); this.cursor.set(0); this.limit.set(LINES); }
  showMore(): void { this.limit.set(this.limit() + LINES); }
  pick(i: number): void { this.cursor.set(i); }

  /** Space: the lines of the voucher, each with its own profit. */
  toggle(r: ProfitInvoiceRow | undefined): void {
    if (!r) return;
    const m = new Map(this.open());
    if (m.delete(r.voucherId)) { this.open.set(m); return; }
    this.api.grossProfitLines(r.voucherId).subscribe({
      next: a => {
        if (!a.success || !a.data) { this.toasts.flash(a.message || 'Could not load the lines.', 'error'); return; }
        const id = this.itemId();
        this.open.set(new Map(this.open()).set(r.voucherId, id === null ? a.data : a.data.filter(l => (l.itemId ?? 0) === id)));
      },
      error: () => this.toasts.flash('Could not load the lines.', 'error'),
    });
  }

  /** Enter: the voucher; its Back comes to this row. */
  openVoucher(r: ProfitInvoiceRow | undefined): void {
    if (!r) return;
    const p = PAGES[`${r.voucherTypeId}-${r.kind}`], me = this.me();
    if (!p || !me) return;
    if (!p.right(me)?.view) { this.toasts.flash(`You do not have View on Finance › ${p.name}.`, 'error'); return; }
    const back = this.router.createUrlTree([], { relativeTo: this.route, queryParams: { ...this.params(), row: r.voucherId } });
    this.router.navigate([p.path], { queryParams: { open: r.voucherId, back: this.router.serializeUrl(back), backName: 'Gross Profit' } });
  }
  enter(i = this.cursor()): void {
    const t = this.tab();
    if (t === 'invoice') this.openVoucher(this.invoices()[i]); else this.narrow(t === 'item' ? this.items()[i] : this.projects()[i]);
  }

  costText(r: ProfitFigures & { costUnknown?: boolean }): string { return r.costUnknown ? 'not known' : r.noCost ? 'no cost' : smoney(r.cost); }
  profitText(r: ProfitFigures & { costUnknown?: boolean }): string { return r.costUnknown ? '—' : smoney(r.profit); }
  marginOfRow(r: ProfitFigures & { costUnknown?: boolean }): string { return r.costUnknown ? '—' : marginText(r.margin); }

  onFind(): void { (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus(); }
  private scrollCursor(): void { setTimeout(() => this.host.nativeElement.querySelector('.sel')?.scrollIntoView?.({ block: 'nearest' })); }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented || this.loading() || this.error()) return;
    const t = e.target as HTMLElement | null, typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? ''), inFind = !!t?.classList?.contains('find-box');
    const fire = (run: () => void) => { e.preventDefault(); run(); };
    if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'e') return fire(() => this.onExcel());
    if (e.altKey && !e.ctrlKey && e.key === 'F2') return fire(() => { this.filters.set(true); this.setPeriod('range'); });
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || (typing && !inFind)) return;
    const n = this.shownCount(), move = (to: number) => fire(() => { this.cursor.set(Math.max(0, Math.min(n - 1, to))); this.scrollCursor(); });
    if (e.key === 'ArrowDown' && n) return move(this.cursor() + 1);
    if (e.key === 'ArrowUp' && n) return move(this.cursor() - 1);
    if (e.key === 'PageDown' && n) return move(this.cursor() + 15);
    if (e.key === 'PageUp' && n) return move(this.cursor() - 15);
    if (e.key === 'Home' && n && !inFind) return move(0);
    if (e.key === 'End' && n && !inFind) return move(n - 1);
    const onButton = !!t?.closest?.('button, a');
    if (e.key === ' ' && this.tab() === 'invoice' && !inFind && !onButton) return fire(() => this.toggle(this.invoices()[this.cursor()]));
    if (e.key === 'Enter' && n && !onButton) return fire(() => this.enter());
    if (e.key === 'Escape' && this.find()) return fire(() => this.setFind(''));
    if (e.key === 'Escape' && this.narrowed()) return fire(() => this.widen());
  }

  // ── print and Excel: every row of the filters ──

  periodText(): string { const d = this.data(); return d ? `${dmy(d.from)} to ${dmy(d.to)}` : ''; }
  filtersText(): string {
    const g = this.groupId(), t = this.tab();
    return [this.narrowed() ? this.only() : '', t === 'invoice' && this.show() !== 'all' ? this.shows.find(s => s.id === this.show())!.name : '',
            t !== 'item' || g === null ? '' : g === 0 ? 'No group' : this.data()?.groups.find(x => x.itemGroupId === g)?.name ?? '', this.find() ? `"${this.find()}"` : ''].filter(Boolean).join(' · ');
  }
  title(): string { return `Gross Profit ${this.tabs.find(t => t.id === this.tab())!.name.toLowerCase()}`; }

  onPrint(): void { if (this.data()) this.printer.print(() => Promise.resolve(this.printDoc())); }
  printDoc(): FinancePrintDoc {
    const R = (title: string): PrintColumn => ({ title, right: true }), t = this.tab(), s = this.sum();
    const mat = t === 'project' && this.hasMaterial(), x = this.material();
    const four = [R('Sales'), R('Cost'), R('Profit'), ...(mat ? [R('Material'), R('After material')] : []), R('Margin')], figures = (r: ProfitFigures) => [smoney(r.sales), this.costText(r), this.profitText(r), this.marginOfRow(r)];
    const heads: PrintColumn[] = t === 'invoice' ? [{ title: 'Date' }, { title: 'Number', mono: true }, { title: 'Customer' }, { title: 'Project' }, { title: 'Salesman' }] : t === 'item' ? [{ title: 'Item' }, R('Sold less returned')] : [{ title: 'Project' }, { title: 'Cost centre' }, R('Vouchers')];
    const rows: PrintRow[] = t === 'invoice' ? this.invoices().map(r => ({ cells: [dmy(r.voucherDate), r.voucherNo ?? '', r.partyName ?? '', r.projectName ?? '', r.salesmanName ?? '', ...figures(r)] }))
      : t === 'item' ? this.items().map(r => ({ cells: [this.itemName(r), r.itemId === null ? '' : `${qty(r.qty)} ${r.unitSymbol}`, ...figures(r)] }))
        : this.projects().map(r => ({ cells: [r.name ?? NO_PROJECT, r.costCentre ?? '', String(r.vouchers), ...(mat ? [...figures(r).slice(0, 3), r.material ? smoney(r.material) : '—', smoney(r.afterMaterial), marginText(r.afterMargin)] : figures(r))] }));
    rows.push({ cls: 'total', cells: [this.totalText(), ...heads.slice(1).map(() => ''), smoney(s.sales), smoney(s.cost), smoney(s.profit), ...(mat ? [smoney(x.material), smoney(x.after), marginText(x.margin)] : [marginText(s.margin)])] });
    return {
      title: this.title(), subtitle: this.periodText(), landscape: true,
      blocks: [{ kind: 'fields', fields: [['Period', this.periodText()], ['Shown', this.filtersText() || 'All'], ...(this.note() ? [['Note', this.note()] as [string, string]] : [])] }, { kind: 'table', columns: [...heads, ...four], rows }],
    };
  }
  itemName(r: ProfitItemRow): string { return r.itemId === null ? NOTES_NAME : (r.name ?? '') + (r.code ? ` (${r.code})` : ''); }
  totalText(): string { const n = this.sum().count, t = this.tab(); return `Total of ${countText(n, t === 'invoice' ? 'voucher' : t === 'item' ? 'item' : 'line')}`; }

  async onExcel(): Promise<void> {
    const d = this.data();
    if (!d) return;
    try {
      const m = (key: string, title: string) => ({ key, title, kind: 'money' as const }), n = (key: string, title: string) => ({ key, title, kind: 'number' as const }), t = this.tab();
      const fig = (r: ProfitFigures & { costUnknown?: boolean }) => ({ sales: +r.sales, cost: r.costUnknown ? null : +r.cost, profit: r.costUnknown ? null : +r.profit, margin: r.costUnknown ? null : r.margin });
      const rows: Record<string, string | number | null>[] = t === 'invoice'
        ? this.invoices().map(r => ({ date: dmy(r.voucherDate), no: r.voucherNo ?? '', party: r.partyName ?? '', project: r.projectName ?? '', salesman: r.salesmanName ?? '', items: r.items ?? '', ...fig(r), note: r.costUnknown ? 'Cost not known, not in the totals' : '' }))
        : t === 'item' ? this.items().map(r => ({ name: r.itemId === null ? NOTES_NAME : r.name ?? '', code: r.code ?? '', unit: r.unitSymbol ?? '', qty: r.itemId === null ? null : +r.qty, ...fig(r) }))
          : this.projects().map(r => ({ name: r.name ?? NO_PROJECT, cc: r.costCentre ?? '', count: r.vouchers, ...fig(r), material: +(r.material ?? 0), after: +(r.afterMaterial ?? 0), afterMargin: r.afterMargin ?? null }));
      const heads = t === 'invoice' ? [{ key: 'date', title: 'Date' }, { key: 'no', title: 'Number' }, { key: 'party', title: 'Customer' }, { key: 'project', title: 'Project' }, { key: 'salesman', title: 'Salesman' }, { key: 'items', title: 'Items' }]
        : t === 'item' ? [{ key: 'name', title: 'Item' }, { key: 'code', title: 'Code' }, { key: 'unit', title: 'Unit' }, n('qty', 'Sold less returned')] : [{ key: 'name', title: 'Project' }, { key: 'cc', title: 'Cost centre' }, n('count', 'Vouchers')];
      await exportExcel({ key: `gross-profit-${t}`, title: this.title(), filters: [this.periodText(), this.filtersText(), this.note()].filter(Boolean).join(' · '), companyName: '', rows,
        columns: [...heads, m('sales', 'Sales'), m('cost', 'Cost'), m('profit', 'Profit'), n('margin', 'Margin %'), ...(t === 'project' && this.hasMaterial() ? [m('material', 'Material'), m('after', 'After material'), n('afterMargin', 'Margin after material %')] : []), ...(t === 'invoice' ? [{ key: 'note', title: 'Note' }] : [])], fileName: `Gross-Profit-${t}-${d.from.slice(0, 10)}-${d.to.slice(0, 10)}.xlsx` });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }
}
