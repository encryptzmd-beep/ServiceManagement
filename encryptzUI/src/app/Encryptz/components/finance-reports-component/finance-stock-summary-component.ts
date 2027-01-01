import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { FinanceMe } from '../../Models/FinanceModels';
import { StockLedger, StockLedgerRow, StockSummary } from '../../Models/StockReportModels';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { exportExcel } from '../crm-reports-component/crm-export';
import { FinanceBackTo, financeBackTo } from '../finance-shell-component/finance-back';
import { FinancePrintDoc, FinancePrintService, PrintColumn, PrintRow } from '../finance-shell-component/finance-print';
import { TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { REG_PERIODS, RegPeriod } from '../finance-vouchers-component/voucher-register-rules';
import { dmy, periodRange } from '../finance-vouchers-component/voucher-rules';
import { smoney } from './gst-register-rules';
import {
  STOCK_SHOWS, STOCK_VIEWS, StockLine, StockShow, StockView, batchLines, belowZero, filterItems, godownLines, groupLines, movePage, moveMatches, moveRate, qty, sumStock,
} from './stock-summary-rules';

const PAGE = 500;
const LINES = 300;

/**
 * Finance › Reports › Stock Summary and Stock Item Ledger (page 37, approved mock docs/mockups/finance-stock-summary.html).
 * Opening, inward, outward and closing stock of the branch by group, item, godown or batch, in quantity and at cost. Enter on
 * an item opens its ledger (every movement with the running balance); Enter on a movement opens its voucher, whose Back
 * comes back to that row. Cost and value show only with the Stock Value right (the API does not send them otherwise).
 */
@Component({
  selector: 'app-finance-stock-summary',
  standalone: true,
  imports: [TransactionToolbarComponent],
  templateUrl: './finance-stock-summary-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-ledger-report-component.scss', '../finance-vouchers-component/finance-voucher-register-component.scss', './finance-stock-summary-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceStockSummaryComponent {
  private api = inject(FinanceService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);
  private toasts = inject(ToastService);

  readonly periods = REG_PERIODS;
  readonly views = STOCK_VIEWS;
  readonly shows = STOCK_SHOWS;
  readonly dmy = dmy;
  readonly qty = qty;
  readonly movePage = movePage;
  readonly moveRate = moveRate;

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly me = signal<FinanceMe | null>(null);
  readonly period = signal<RegPeriod>('fy');
  readonly range = signal<{ from: string; to: string }>({ from: '', to: '' });
  readonly view = signal<StockView>('groups');
  readonly show = signal<StockShow>('moved');
  readonly groupId = signal<number | null>(null);
  readonly godownId = signal<number | null>(null);
  readonly find = signal('');
  readonly closed = signal<Set<string>>(new Set());
  readonly limit = signal(LINES);
  readonly data = signal<StockSummary | null>(null);
  /** The item whose ledger is open; null = the summary. */
  readonly itemId = signal<number | null>(null);
  readonly ledger = signal<StockLedger | null>(null);
  readonly cursor = signal(0);
  private backRow = 0;
  private asked = 0;

  readonly dates = computed(() => periodRange(this.period(), new Date(), this.range()));
  readonly items = computed(() => { const d = this.data(); return d ? filterItems(d.items, this.show(), this.find(), this.groupId(), d.groups, this.below()) : []; });
  /** What is below zero in a godown or a batch, by item. */
  readonly below = computed(() => { const d = this.data(); return d ? belowZero(d) : new Map<number, string>(); });
  readonly totals = computed(() => sumStock(this.items()));
  private readonly every = new Set<string>();
  readonly lines = computed<StockLine[]>(() => this.linesOf(this.closed()));
  readonly shown = computed(() => this.lines().slice(0, this.limit()));
  readonly rows = computed(() => (this.ledger()?.rows ?? []).filter(r => moveMatches(r, this.find())));
  /** Values show; opening, inward and outward values only for all godowns together. */
  readonly val = computed(() => !!(this.itemId() ? this.ledger()?.showValue : this.data()?.showValue));
  readonly flowVal = computed(() => this.val() && !this.godownId());
  /** Groups and Items show the whole movement; Godowns and Batches only the closing stock. */
  readonly full = computed(() => this.view() === 'groups' || this.view() === 'items');
  readonly inStock = computed(() => this.items().filter(i => +i.closeQty > 0).length);
  readonly negative = computed(() => this.items().filter(i => +i.closeQty < 0 || this.below().has(i.itemId)).length);
  readonly godownName = computed(() => this.data()?.godowns.find(g => g.godownId === this.godownId())?.name ?? '');
  readonly viewTotals = computed(() => {
    const heads = this.lines().filter(l => l.depth === 0);
    return this.full() ? this.totals().closeValue : this.val() ? heads.reduce((t, l) => t + (l.figures.closeValue ?? 0), 0) : null;
  });

  constructor() {
    const q = this.route.snapshot.queryParamMap;
    const p = q.get('p') as RegPeriod | null, v = q.get('v') as StockView | null, s = q.get('s') as StockShow | null;
    if (p && this.periods.some(x => x.id === p)) this.period.set(p);
    if (q.get('from') && q.get('to')) this.range.set({ from: q.get('from')!, to: q.get('to')! });
    if (v && this.views.some(x => x.id === v)) this.view.set(v);
    if (s && this.shows.some(x => x.id === s)) this.show.set(s);
    this.groupId.set(q.get('gr') === null ? null : Number(q.get('gr')) || 0);
    this.godownId.set(Number(q.get('gd')) || null);
    this.itemId.set(Number(q.get('item')) || null);
    if (this.itemId()) this.backTo.set(financeBackTo(q.get('back'), q.get('backName')));
    this.backRow = Number(q.get('row')) || 0;
    this.init();
  }

  private async init(): Promise<void> {
    const me = await firstValueFrom(this.api.me()).catch(() => null);
    this.me.set(me?.data ?? null);
    this.loading.set(false);
    if (!me?.success || !me.data?.stockSummary?.view) {
      this.error.set('You do not have View on Finance › Stock Summary. Ask the owner to tick it in Users & Roles.');
      return;
    }
    this.load();
    if (this.itemId()) this.loadLedger();
  }

  /** An amount, a dash for nothing. */
  amt(n: number | null | undefined): string { return n === null || n === undefined || Math.abs(+n) < 0.005 ? '—' : smoney(n); }
  q0(n: number): string { return +n ? qty(n) : '—'; }

  private linesOf(closed: Set<string>): StockLine[] {
    const d = this.data();
    if (!d) return [];
    const items = this.items();
    switch (this.view()) {
      case 'groups': return groupLines(items, d.groups, closed);
      case 'godowns': return godownLines(items, d, closed);
      case 'batches': return batchLines(items, d.batches, closed);
      default: return items.map((i): StockLine => ({ key: `i${i.itemId}`, kind: 'item', depth: 0, name: i.name, code: i.code, itemId: i.itemId, open: false, figures: i, unit: i.unitSymbol, rate: i.rate, expiry: null }));
    }
  }

  load(): void {
    const { from, to } = this.dates();
    if (!from || !to) return;
    const ask = ++this.asked;
    this.busy.set(true);
    this.api.stockSummary({ from, to, godownId: this.godownId(), all: this.show() === 'all' }).subscribe({
      next: r => {
        if (ask !== this.asked) return;      // an older answer
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the Stock Summary.', 'error'); return; }
        const first = !this.data();
        this.data.set(r.data);
        if (first && r.data.items.length > 200) this.closed.set(new Set(this.linesOf(this.every).filter(l => l.kind === 'head').map(l => l.key)));   // a long list opens folded
        if (!this.itemId()) this.cursor.set(Math.min(this.cursor(), Math.max(0, this.lines().length - 1)));
      },
      error: () => { if (ask !== this.asked) return; this.busy.set(false); this.toasts.flash('Could not load the Stock Summary.', 'error'); },
    });
    this.syncUrl();
  }

  loadLedger(more = false): void {
    const id = this.itemId();
    if (!id) return;
    const { from, to } = this.dates();
    const have = more ? this.ledger()?.rows ?? [] : [];
    this.busy.set(true);
    this.api.stockLedger(id, { from, to, godownId: this.godownId(), skip: have.length, take: PAGE }).subscribe({
      next: r => {
        this.busy.set(false);
        if (this.itemId() !== id) return;
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the item.', 'error'); this.closeLedger(); return; }
        this.ledger.set({ ...r.data, rows: [...have, ...r.data.rows] });
        if (more) return;
        const at = this.backRow ? this.rows().findIndex(x => x.voucherId === this.backRow) : -1;
        this.backRow = 0;
        this.cursor.set(at >= 0 ? at : 0);
        if (at >= 0) this.scrollCursor();
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not load the item.', 'error'); },
    });
    if (!more) this.syncUrl();
  }

  private syncUrl(): void {
    const p = this.period();
    this.router.navigate([], {
      relativeTo: this.route, replaceUrl: true,
      queryParams: { p: p === 'fy' ? null : p, from: p === 'range' ? this.range().from || null : null, to: p === 'range' ? this.range().to || null : null,
                     v: this.view() === 'groups' ? null : this.view(), s: this.show() === 'moved' ? null : this.show(), gr: this.groupId(), gd: this.godownId(), item: this.itemId(), row: null,
                     back: this.itemId() ? this.backTo()?.url ?? null : null, backName: this.itemId() ? this.backTo()?.name ?? null : null },
    });
  }

  private again(): void { this.cursor.set(0); this.load(); if (this.itemId()) { this.ledger.set(null); this.loadLedger(); } }
  setPeriod(p: RegPeriod): void {
    if (p === 'range' && !this.range().from) this.range.set({ ...this.dates() });
    this.period.set(p);
    this.again();
  }
  setRange(part: 'from' | 'to', v: string): void {
    this.range.set({ ...this.range(), [part]: v });
    if (this.range().from && this.range().to) this.again();
  }
  setGodown(v: string): void { this.godownId.set(Number(v) || null); this.again(); }
  setView(v: StockView): void { this.view.set(v); this.fresh(); }
  setGroup(v: string): void { this.groupId.set(v === '' ? null : Number(v)); this.fresh(); }
  setShow(s: StockShow): void {
    const ask = (s === 'all') !== (this.show() === 'all');       // the items without stock are fetched only when asked for
    this.show.set(s);
    this.fresh();
    if (ask) this.load();
  }
  setFind(v: string): void { this.find.set(v); this.cursor.set(0); this.limit.set(LINES); }
  private fresh(): void { this.cursor.set(0); this.limit.set(LINES); this.syncUrl(); }
  showMore(): void { this.limit.set(this.limit() + LINES); }

  pick(i: number): void { this.cursor.set(i); }
  toggle(l: StockLine, open = !l.open): void {
    if (l.kind !== 'head' || l.open === open) return;
    const c = new Set(this.closed());
    if (open) c.delete(l.key); else c.add(l.key);
    this.closed.set(c);
  }
  /** Enter or a click: a group or godown opens or closes, an item or a batch opens the item's ledger. */
  openLine(l: StockLine | undefined): void {
    if (!l) return;
    if (l.itemId === null || (l.kind === 'head' && this.view() !== 'batches')) { this.toggle(l); return; }
    this.lastKey = l.key;
    this.itemId.set(l.itemId);
    this.find.set('');
    this.ledger.set(null);
    this.cursor.set(0);
    this.loadLedger();
  }
  private lastKey = '';
  /** The ledger was opened from another report (Stock Analysis): Back and Esc go there. */
  readonly backTo = signal<FinanceBackTo | null>(null);
  closeLedger(): void {
    const back = this.backTo();
    if (back) { this.router.navigateByUrl(back.url); return; }
    const id = this.itemId();
    this.itemId.set(null);
    this.ledger.set(null);
    this.find.set('');
    const at = this.lines().findIndex(l => this.lastKey ? l.key === this.lastKey : l.itemId === id && l.kind === 'item');
    if (at >= this.limit()) this.limit.set(at + 1);
    this.cursor.set(at >= 0 ? at : 0);
    this.syncUrl();
    this.scrollCursor();
  }

  /** Enter on a movement: its voucher on its own page; Back there comes to this row. */
  openDoc(r: StockLedgerRow | undefined): void {
    if (!r) return;
    const page = movePage(r.voucherTypeId);
    if (!page) return;
    if (!(this.me()?.[page.right] as { view?: boolean } | undefined)?.view) { this.toasts.flash(`You do not have View on Finance › ${page.name}.`, 'error'); return; }
    const t = this.router.parseUrl(this.router.url);
    t.queryParams['row'] = String(r.voucherId);
    this.router.navigate([page.path], { queryParams: { [page.param ?? 'open']: r.voucherId, back: this.router.serializeUrl(t), backName: `Stock: ${this.ledger()?.item.name ?? ''}` } });
  }

  /** The transfers that wait to be received by the branch. */
  openComing(): void {
    if (!this.me()?.branchTransfer?.view) { this.toasts.flash('You do not have View on Finance › Branch Transfer.', 'error'); return; }
    this.router.navigate(['/finance/inventory/branch-transfer'], { queryParams: { side: 'coming', back: this.router.url, backName: 'Stock Summary' } });
  }

  onFind(): void { (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus(); }
  private scrollCursor(): void { setTimeout(() => this.host.nativeElement.querySelector('.sel')?.scrollIntoView?.({ block: 'nearest' })); }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented || this.loading() || this.error()) return;
    const t = e.target as HTMLElement | null;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? '');
    const inFind = !!t?.classList?.contains('find-box');
    const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
    const fire = (run: () => void) => { e.preventDefault(); run(); };
    if (e.altKey && !e.ctrlKey) {
      if (e.key === 'F2') return fire(() => this.setPeriod('range'));
      if (e.key.toLowerCase() === 'e') return fire(() => this.onExcel());
    }
    if ((typing && !inFind) || !plain) return;
    const inLedger = !!this.itemId();
    const n = inLedger ? this.rows().length : this.shown().length;
    const line = inLedger ? undefined : this.shown()[this.cursor()];
    const move = (to: number) => fire(() => { this.cursor.set(Math.max(0, Math.min(n - 1, to))); this.scrollCursor(); });
    if (e.key === 'ArrowDown' && n) return move(this.cursor() + 1);
    if (e.key === 'ArrowUp' && n) return move(this.cursor() - 1);
    if (e.key === 'PageDown' && n) return move(this.cursor() + 15);
    if (e.key === 'PageUp' && n) return move(this.cursor() - 15);
    if (e.key === 'Home' && n && !inFind) return move(0);
    if (e.key === 'End' && n && !inFind) return move(n - 1);
    if (e.key === 'ArrowRight' && line && !inFind) return fire(() => this.toggle(line, true));
    if (e.key === 'ArrowLeft' && line && !inFind) return fire(() => this.toggle(line, false));
    if (e.key === 'Enter' && (!t || inFind || !t.closest?.('button, a'))) return fire(() => inLedger ? this.openDoc(this.rows()[this.cursor()]) : this.openLine(line));
    if (e.key === 'Escape') {
      if (this.find()) return fire(() => this.setFind(''));
      if (inLedger) return fire(() => this.closeLedger());
    }
  }

  // ── print and Excel: every line of the view, open groups or not ──

  filtersText(): string {
    const d = this.data();
    const g = this.groupId();
    return [this.itemId() ? '' : this.views.find(v => v.id === this.view())!.name, this.godownName() || 'All godowns',
            this.itemId() || g === null ? '' : g === 0 ? 'No group' : d?.groups.find(x => x.itemGroupId === g)?.name ?? '',
            this.itemId() ? '' : this.shows.find(s => s.id === this.show())!.name, this.find() ? `"${this.find()}"` : ''].filter(Boolean).join(' · ');
  }
  private period2(r: { from: string; to: string }): string { return `${dmy(r.from)} to ${dmy(r.to)}`; }

  onPrint(): void {
    if (this.itemId()) { if (this.ledger()) this.printer.print(() => this.ledgerPrint()); return; }
    if (this.data()) this.printer.print(() => Promise.resolve(this.summaryPrint()));
  }

  summaryPrint(): FinancePrintDoc {
    const d = this.data()!, val = this.val(), flow = this.flowVal(), full = this.full(), batches = this.view() === 'batches';
    const R = (title: string): PrintColumn => ({ title, right: true });
    const q = (n: number, unit: string) => unit ? this.q0(n) : '';
    const cells = (f: StockLine['figures'], unit: string): string[] => [
      ...(full ? [q(f.openQty, unit), ...(flow ? [this.amt(f.openValue)] : []), q(f.inQty, unit), ...(flow ? [this.amt(f.inValue)] : []), q(f.outQty, unit), ...(flow ? [this.amt(f.outValue)] : [])] : []),
      unit ? `${qty(f.closeQty)} ${unit}` : '',
    ];
    const rows: PrintRow[] = this.linesOf(this.every).map(l => ({
      cls: [l.kind === 'head' ? 'bold' : '', l.depth ? `l${Math.min(l.depth, 4)}` : ''].filter(Boolean).join(' ') || undefined,
      cells: [l.name + (l.code ? ` (${l.code})` : ''), ...(batches ? [l.expiry ? dmy(l.expiry) : ''] : []), ...cells(l.figures, l.unit),
              ...(val ? [l.kind === 'head' && !batches ? '' : this.amt(l.rate), this.amt(l.figures.closeValue)] : [])],
    }));
    const t = this.totals();
    if (full) rows.push({ cls: 'total', cells: ['Total', ...cells(t, t.unit), ...(val ? ['', this.amt(t.closeValue)] : [])] });
    else if (val) rows.push({ cls: 'total', cells: ['Total', ...(batches ? [''] : []), '', '', this.amt(this.viewTotals())] });
    return {
      title: 'Stock Summary', subtitle: this.period2(d), landscape: full,
      blocks: [
        { kind: 'fields', fields: [['Period', this.period2(d)], ['Shown', this.filtersText()]] },
        { kind: 'table', rows, columns: [{ title: this.view() === 'groups' ? 'Group / item' : this.view() === 'godowns' ? 'Godown / item' : batches ? 'Item / batch' : 'Item' },
          ...(batches ? [{ title: 'Expiry' }] : []),
          ...(full ? [R('Opening'), ...(flow ? [R('Value')] : []), R('Inward'), ...(flow ? [R('Value')] : []), R('Outward'), ...(flow ? [R('Value')] : [])] : []),
          R('Closing'), ...(val ? [R('Rate'), R('Value')] : [])] },
      ],
    };
  }

  private async allMoves(): Promise<StockLedgerRow[]> {
    const l = this.ledger()!;
    const { from, to } = this.dates();
    let rows = l.rows;
    for (let i = 0; i < 100 && rows.length < l.item.allCount; i++) {
      const r = await firstValueFrom(this.api.stockLedger(l.item.itemId, { from, to, godownId: this.godownId(), skip: rows.length, take: 2000 }));
      if (!r.success || !r.data) throw new Error(r.message || 'Could not load the item.');
      rows = rows.concat(r.data.rows);
      if (!r.data.rows.length) break;
    }
    return rows.filter(r => moveMatches(r, this.find()));
  }

  private async ledgerPrint(): Promise<FinancePrintDoc> {
    const l = this.ledger()!, h = l.item, val = this.val(), bal = this.flowVal();
    const moves = await this.allMoves();
    const n = (x: number) => +x ? qty(x) : '';
    const cells = (a: string[], i: [string, string], o: [string, string], b: [string, string]) => [...a, i[0], ...(val ? [i[1]] : []), o[0], ...(val ? [o[1]] : []), b[0], ...(bal ? [b[1]] : [])];
    const rows: PrintRow[] = [
      { cls: 'bold', cells: cells(['', 'Opening', '', '', ''], ['', ''], ['', ''], [qty(h.openQty), this.amt(h.openValue)]) },
      ...moves.map(r => ({ cells: cells([dmy(r.moveDate), (r.voucherNo ?? '') + this.lot(r), movePage(r.voucherTypeId)?.name ?? '', r.partyName ?? '', r.godownName ?? ''],
        [n(r.qtyIn), +r.qtyIn ? this.amt(r.value) : ''], [n(r.qtyOut), +r.qtyOut ? this.amt(r.value) : ''], [qty(r.balQty), this.amt(r.balValue)]) })),
      { cls: 'total', cells: cells(['', 'Closing', '', '', ''], [n(h.inQty), bal ? this.amt(h.inValue) : ''], [n(h.outQty), bal ? this.amt(h.outValue) : ''], [qty(h.closeQty), this.amt(h.closeValue)]) },
    ];
    const R = (title: string): PrintColumn => ({ title, right: true });
    return {
      title: 'Stock Item Ledger', subtitle: h.name, landscape: true,
      blocks: [
        { kind: 'fields', fields: [['Item', h.name + (h.code ? ` (${h.code})` : '')], ['Unit', h.unitSymbol], ['Period', this.period2(l)], ['Shown', this.filtersText()]] },
        { kind: 'table', rows, columns: [{ title: 'Date' }, { title: 'Number', mono: true }, { title: 'Type' }, { title: 'Party' }, { title: 'Godown' },
          R('Inward'), ...(val ? [R('Value')] : []), R('Outward'), ...(val ? [R('Cost')] : []), R('Balance'), ...(bal ? [R('Value')] : [])] },
      ],
    };
  }
  /** " · Batch B1 · Serial LG1, LG2" after a number in print. */
  private lot(r: StockLedgerRow): string { return (r.batchNo ? ` · Batch ${r.batchNo}` : '') + (r.serials ? ` · Serial ${r.serials}` : ''); }

  async onExcel(): Promise<void> {
    try {
      const val = this.val(), { from, to } = this.dates();
      if (this.itemId()) {
        const l = this.ledger();
        if (!l) return;
        const rows: Record<string, string | number | null>[] = [
          { date: '', number: 'Opening', type: '', party: '', godown: '', batch: '', serials: '', in: null, inValue: null, out: null, outValue: null, bal: +l.item.openQty, balValue: l.item.openValue },
          ...(await this.allMoves()).map(r => ({
            date: dmy(r.moveDate), number: r.voucherNo ?? '', type: movePage(r.voucherTypeId)?.name ?? '', party: r.partyName ?? '', godown: r.godownName ?? '', batch: r.batchNo ?? '', serials: r.serials ?? '',
            in: +r.qtyIn || null, inValue: +r.qtyIn ? r.value : null, out: +r.qtyOut || null, outValue: +r.qtyOut ? r.value : null, bal: +r.balQty, balValue: r.balValue,
          }))];
        await exportExcel({
          key: 'stock-item-ledger', title: `Stock Item Ledger: ${l.item.name}`, filters: `${this.period2(l)} · ${this.filtersText()}`, companyName: '', rows,
          fileName: `Stock-${l.item.name.replace(/[^\w-]+/g, '-')}-${from}-${to}.xlsx`,
          columns: [{ key: 'date', title: 'Date' }, { key: 'number', title: 'Number' }, { key: 'type', title: 'Type' }, { key: 'party', title: 'Party' }, { key: 'godown', title: 'Godown' },
            { key: 'batch', title: 'Batch' }, { key: 'serials', title: 'Serial numbers' }, { key: 'in', title: 'Inward', kind: 'number' }, ...(val ? [{ key: 'inValue', title: 'Inward value', kind: 'money' as const }] : []),
            { key: 'out', title: 'Outward', kind: 'number' }, ...(val ? [{ key: 'outValue', title: 'Outward cost', kind: 'money' as const }] : []),
            { key: 'bal', title: 'Balance', kind: 'number' }, ...(this.flowVal() ? [{ key: 'balValue', title: 'Balance value', kind: 'money' as const }] : [])],
        });
        return;
      }
      const d = this.data();
      if (!d) return;
      const flow = this.flowVal(), full = this.full(), batches = this.view() === 'batches';
      let top = '';
      const rows = this.linesOf(this.every).flatMap((l): Record<string, string | number | null>[] => {
        if (l.kind === 'head') { top = l.name; return []; }
        const f = l.figures;
        return [{ top, name: l.name, code: l.code ?? '', expiry: l.expiry ? dmy(l.expiry) : '', unit: l.unit, open: +f.openQty, openValue: f.openValue, in: +f.inQty, inValue: f.inValue,
                  out: +f.outQty, outValue: f.outValue, close: +f.closeQty, rate: l.rate, value: f.closeValue }];
      });
      const m = (key: string, title: string) => ({ key, title, kind: 'money' as const }), n = (key: string, title: string) => ({ key, title, kind: 'number' as const });
      await exportExcel({
        key: `stock-summary-${this.view()}`, title: 'Stock Summary', filters: `${this.period2(d)} · ${this.filtersText()}`, companyName: '', rows,
        fileName: `Stock-Summary-${from}-${to}.xlsx`,
        columns: [...(this.view() === 'items' ? [] : [{ key: 'top', title: this.view() === 'groups' ? 'Group' : batches ? 'Item' : 'Godown' }]), { key: 'name', title: batches ? 'Batch' : 'Item' },
          ...(batches ? [{ key: 'expiry', title: 'Expiry' }] : [{ key: 'code', title: 'Code' }]), { key: 'unit', title: 'Unit' },
          ...(full ? [n('open', 'Opening'), ...(flow ? [m('openValue', 'Opening value')] : []), n('in', 'Inward'), ...(flow ? [m('inValue', 'Inward value')] : []), n('out', 'Outward'), ...(flow ? [m('outValue', 'Outward cost')] : [])] : []),
          n('close', 'Closing'), ...(val ? [m('rate', 'Rate'), m('value', 'Closing value')] : [])],
      });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }
}
