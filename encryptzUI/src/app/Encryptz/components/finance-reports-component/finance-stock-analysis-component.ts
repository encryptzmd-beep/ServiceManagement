import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ApiResponse } from '../../Models/ApiModels';
import { FinanceMe } from '../../Models/FinanceModels';
import { Ageing, AgeingRow, AnalysisItem, Movement, MovementRow, Reorder, ReorderRow } from '../../Models/StockAnalysisModels';
import { StockGroup } from '../../Models/StockReportModels';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { exportExcel } from '../crm-reports-component/crm-export';
import { MAX_ORDER_LINES } from '../finance-orders-component/order-rules';
import { FinancePrintDoc, FinancePrintService, PrintColumn, PrintRow } from '../finance-shell-component/finance-print';
import { dmy } from '../finance-vouchers-component/voucher-rules';
import { todayInIndia } from '../shared/sales-input-rules';
import { TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { smoney } from './gst-register-rules';
import { AGES, AGE_HEADS, ANALYSIS_TABS, AnalysisTab, MOVES, PERIOD_DAYS, REORDER_SHOWS, ReorderOrder, ReorderShow, ageSums, daysText, filterAnalysis, itemsText, lastText, levelOf,
  movementOrder, orderLinesParam, ordersOf, reorderRows, sumValue, suppliersOf } from './stock-analysis-rules';
import { qty, round2 } from './stock-summary-rules';

const LINES = 300;

/**
 * Finance › Reports › Stock Analysis (page 47, approved mock docs/mockups/finance-stock-analysis.html). Movement: what sells and
 * what stands. Reorder: what to buy; the ticked lines open a new Purchase Order for their supplier. Ageing: how old the stock is.
 * Enter opens the Stock Item Ledger, whose Back comes back to the row. Values show only with the Stock Value right.
 */
@Component({
  selector: 'app-finance-stock-analysis',
  standalone: true,
  imports: [TransactionToolbarComponent],
  templateUrl: './finance-stock-analysis-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-ledger-report-component.scss', '../finance-vouchers-component/finance-voucher-register-component.scss', './finance-stock-summary-component.scss', './finance-batch-expiry-component.scss', './finance-stock-analysis-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceStockAnalysisComponent {
  private api = inject(FinanceService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);
  private toasts = inject(ToastService);

  readonly tabs = ANALYSIS_TABS;
  readonly periods = PERIOD_DAYS;
  readonly shows = REORDER_SHOWS;
  readonly ageNames = AGES;
  readonly ageHeads = AGE_HEADS;
  readonly dmy = dmy;
  readonly qty = qty;
  readonly daysText = daysText;
  readonly itemsText = itemsText;
  readonly levelOf = levelOf;
  readonly movesOf = (r: MovementRow) => MOVES[r.moves - 1] ?? MOVES[3];
  readonly last = (r: MovementRow) => lastText(r, dmy);

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly me = signal<FinanceMe | null>(null);
  readonly tab = signal<AnalysisTab>('movement');
  readonly on = signal(todayInIndia());
  readonly days = signal(90);
  readonly show = signal<ReorderShow>('order');
  readonly inValue = signal(false);
  readonly groupId = signal<number | null>(null);
  readonly supplierId = signal<number | null>(null);
  /** The card pressed (a class of movement, or an age); null = all. */
  readonly card = signal<number | null>(null);
  readonly find = signal('');
  readonly filters = signal(false);
  readonly limit = signal(LINES);
  readonly cursor = signal(0);
  readonly ticked = signal<ReadonlySet<number>>(new Set());
  readonly movement = signal<Movement | null>(null);
  readonly reorder = signal<Reorder | null>(null);
  readonly ageing = signal<Ageing | null>(null);
  private backRow = 0;
  private asked: Record<AnalysisTab, number> = { movement: 0, reorder: 0, ageing: 0 };

  readonly canLevel = computed(() => !!this.me()?.stockAnalysis?.edit);
  readonly canOrder = computed(() => !!this.me()?.purchaseOrder?.view && !!this.me()?.purchaseOrder?.create);
  readonly data = computed(() => this.tab() === 'movement' ? this.movement() : this.tab() === 'reorder' ? this.reorder() : this.ageing());
  readonly groups = computed<StockGroup[]>(() => this.data()?.groups ?? []);
  readonly updating = computed(() => this.tab() === 'movement' ? this.movement()?.updating ?? [] : this.tab() === 'ageing' ? this.ageing()?.updating ?? [] : []);
  readonly toOrder = computed(() => (this.reorder()?.rows ?? []).filter(r => +r.toOrder > 0).length);

  private readonly movedAll = computed(() => filterAnalysis(movementOrder(this.movement()?.rows ?? []), this.groups(), this.groupId(), this.find()));
  readonly moved = computed(() => this.card() ? this.movedAll().filter(r => r.moves === this.card()) : this.movedAll());
  readonly moveCards = computed(() => MOVES.map(m => { const rows = this.movedAll().filter(r => r.moves === m.id); return { ...m, items: rows.length, value: sumValue(rows) }; }));
  readonly movedValue = computed(() => sumValue(this.moved()));

  readonly buy = computed(() => reorderRows(filterAnalysis(this.reorder()?.rows ?? [], this.groups(), this.groupId(), this.find()), this.show(), this.supplierId()));
  readonly suppliers = computed(() => suppliersOf(reorderRows(this.reorder()?.rows ?? [], this.show(), null)));
  /** Every ticked line, also one the filters hide now: the order says how many. */
  readonly tickedRows = computed(() => (this.reorder()?.rows ?? []).filter(r => this.ticked().has(r.itemId) && +r.toOrder > 0));
  readonly orders = computed(() => ordersOf(this.tickedRows()));
  readonly buyAmount = computed(() => { const rows = this.tickedRows().length ? this.tickedRows() : this.buy(); return rows.some(r => r.amount !== null) ? round2(rows.reduce((t, r) => t + (r.amount ?? 0), 0)) : null; });
  readonly allTicked = computed(() => { const can = this.buy().filter(r => +r.toOrder > 0); return !!can.length && can.every(r => this.ticked().has(r.itemId)); });

  private readonly agedAll = computed(() => filterAnalysis(this.ageing()?.rows ?? [], this.groups(), this.groupId(), this.find()));
  readonly aged = computed(() => this.card() !== null ? this.agedAll().filter(r => +r.ages[this.card()!] > 0) : this.agedAll());
  readonly ageCards = computed(() => ageSums(this.agedAll()));
  readonly agedSums = computed(() => ageSums(this.aged()));
  readonly agedValue = computed(() => sumValue(this.aged()));

  readonly rows = computed<AnalysisItem[]>(() => this.tab() === 'movement' ? this.moved() : this.tab() === 'reorder' ? this.buy() : this.aged());
  readonly movedShown = computed(() => this.moved().slice(0, this.limit()));
  readonly buyShown = computed(() => this.buy().slice(0, this.limit()));
  readonly agedShown = computed(() => this.aged().slice(0, this.limit()));
  readonly shownCount = computed(() => Math.min(this.limit(), this.rows().length));
  readonly val = computed(() => !!(this.tab() === 'movement' ? this.movement()?.showValue : this.ageing()?.showValue));
  readonly chosen = computed(() => [this.groupId() !== null, this.tab() === 'reorder' && this.supplierId() !== null, this.tab() !== 'reorder' && this.on() !== todayInIndia(), this.tab() === 'movement' && this.days() !== 90].filter(Boolean).length);
  readonly chip = computed(() => this.tab() === 'reorder' ? dmy(this.reorder()?.on ?? todayInIndia()) : this.tab() === 'movement' && this.movement() ? `${dmy(this.movement()!.from)} – ${dmy(this.movement()!.on)}` : dmy(this.on()));

  constructor() {
    const q = this.route.snapshot.queryParamMap;
    const v = q.get('v') as AnalysisTab | null, s = q.get('s') as ReorderShow | null;
    if (v && this.tabs.some(t => t.id === v)) this.tab.set(v);
    if (s && this.shows.some(x => x.id === s)) this.show.set(s);
    if (/^\d{4}-\d\d-\d\d$/.test(q.get('on') ?? '')) this.on.set(q.get('on')!);
    if (PERIOD_DAYS.includes(Number(q.get('days')))) this.days.set(Number(q.get('days')));
    this.inValue.set(q.get('in') === 'value');
    this.groupId.set(q.get('gr') === null ? null : Number(q.get('gr')) || 0);
    this.supplierId.set(q.get('sup') === null ? null : Number(q.get('sup')) || 0);
    if (q.get('c') !== null && /^\d$/.test(q.get('c')!)) this.card.set(Number(q.get('c')));
    this.backRow = Number(q.get('row')) || 0;
    this.init();
  }

  private async init(): Promise<void> {
    const me = await firstValueFrom(this.api.me()).catch(() => null);
    this.me.set(me?.data ?? null);
    this.loading.set(false);
    if (!me?.success || !me.data?.stockAnalysis?.view) {
      this.error.set('You do not have View on Finance › Stock Analysis. Ask the owner to tick it in Users & Roles.');
      return;
    }
    this.load();
    if (this.tab() !== 'reorder') this.load('reorder');      // the number on its tab
  }

  /** An amount, a dash for nothing. */
  amt(n: number | null | undefined): string { return n === null || n === undefined || Math.abs(+n) < 0.005 ? '—' : smoney(n); }
  q0(n: number): string { return +n ? qty(n) : ''; }

  load(tab: AnalysisTab = this.tab()): void {
    const ask = ++this.asked[tab], shown = () => tab === this.tab();
    if (shown()) this.busy.set(true);
    const take = <T>(set: (d: T) => void) => ({
      next: (r: ApiResponse<T>) => {
        if (ask !== this.asked[tab]) return;      // an older answer
        if (shown()) this.busy.set(false);
        if (!r.success || !r.data) { if (shown()) this.toasts.flash(r.message || 'Could not load the report.', 'error'); return; }
        set(r.data);
        if (!shown()) return;
        const at = this.backRow ? this.rows().findIndex(x => x.itemId === this.backRow) : -1;
        this.backRow = 0;
        if (at >= this.limit()) this.limit.set(at + 1);
        this.cursor.set(at >= 0 ? at : Math.min(this.cursor(), Math.max(0, this.rows().length - 1)));
        if (at >= 0) this.scrollCursor();
      },
      error: () => { if (ask !== this.asked[tab] || !shown()) return; this.busy.set(false); this.toasts.flash('Could not load the report.', 'error'); },
    });
    if (tab === 'movement') this.api.stockMovement(this.on(), this.days()).subscribe(take<Movement>(d => this.movement.set(d)));
    else if (tab === 'reorder') this.api.stockReorder().subscribe(take<Reorder>(d => this.reorder.set(d)));
    else this.api.stockAgeing(this.on()).subscribe(take<Ageing>(d => this.ageing.set(d)));
    if (shown()) this.syncUrl();
  }

  private params(): Record<string, string | number | null> {
    const t = this.tab();
    return { v: t === 'movement' ? null : t, s: t === 'reorder' && this.show() !== 'order' ? this.show() : null, on: this.on() === todayInIndia() ? null : this.on(), days: this.days() === 90 ? null : this.days(),
             in: this.inValue() ? 'value' : null, gr: this.groupId(), sup: this.supplierId(), c: this.card(), row: null };
  }
  private syncUrl(): void { this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: this.params() }); }
  private fresh(): void { this.cursor.set(0); this.limit.set(LINES); this.syncUrl(); }

  setTab(t: AnalysisTab): void {
    if (t === this.tab()) return;
    this.tab.set(t);
    this.card.set(null);
    this.busy.set(false);
    this.fresh();
    const d = this.data() as { on: string } | null;
    if (!d || t === 'reorder' || d.on.slice(0, 10) !== this.on()) this.load();
  }
  setOn(v: string): void { if (!v || v === this.on()) return; this.on.set(v); this.cursor.set(0); this.load(); }
  setDays(v: string): void { this.days.set(Number(v)); this.cursor.set(0); this.load(); }
  setGroup(v: string): void { this.groupId.set(v === '' ? null : Number(v)); this.fresh(); }
  setSupplier(v: string): void { this.supplierId.set(v === '' ? null : Number(v)); this.fresh(); }
  setShow(s: ReorderShow): void { this.show.set(s); if (this.supplierId() !== null && !this.suppliers().some(x => x.id === this.supplierId())) this.supplierId.set(null); this.fresh(); }
  setCard(c: number): void { this.card.set(this.card() === c ? null : c); this.fresh(); }
  setInValue(v: boolean): void { this.inValue.set(v); this.syncUrl(); }
  setFind(v: string): void { this.find.set(v); this.cursor.set(0); this.limit.set(LINES); }
  showMore(): void { this.limit.set(this.limit() + LINES); }
  pick(i: number): void { this.cursor.set(i); }

  // ── reorder ──

  tick(r: ReorderRow | undefined): void {
    if (!r || +r.toOrder <= 0) return;
    const t = new Set(this.ticked());
    if (!t.delete(r.itemId)) t.add(r.itemId);
    this.ticked.set(t);
  }
  tickAll(on: boolean): void {
    const t = new Set(this.ticked());
    for (const r of this.buy()) if (+r.toOrder > 0) { if (on) t.add(r.itemId); else t.delete(r.itemId); }
    this.ticked.set(t);
  }

  /** The level of this branch; an empty box = the level on the item again. */
  setLevel(r: ReorderRow, box: HTMLInputElement): void {
    const text = box.value.trim(), level = text === '' ? null : Number(text);
    if (level === r.branchLevel) return;
    const back = () => { box.value = r.branchLevel === null ? '' : String(+r.branchLevel); };
    if (level !== null && !(level >= 0)) { back(); this.toasts.flash('The reorder level is a number, 0 or more.', 'error'); return; }
    this.busy.set(true);
    this.api.setReorderLevel(r.itemId, level).subscribe({
      next: a => {
        this.busy.set(false);
        if (!a.success) { back(); this.toasts.flash(a.message || 'The level was not saved.', 'error'); return; }
        this.toasts.flash(level === null ? `${r.name}: the level on the item counts again.` : `${r.name}: reorder level ${qty(level)} ${r.unitSymbol} at this branch.`, 'success');
        this.load('reorder');
      },
      error: () => { this.busy.set(false); back(); this.toasts.flash('The level was not saved.', 'error'); },
    });
  }

  /** A new Purchase Order for the supplier with the ticked lines; the user checks and saves it there, and its Back comes back here. */
  order(o: ReorderOrder | undefined): void {
    if (!o) { this.toasts.flash('Tick the items to order first (Space).', 'error'); return; }
    if (!this.canOrder()) { this.toasts.flash('You do not have Create on Finance › Purchase Order.', 'error'); return; }
    if (o.lines.length > MAX_ORDER_LINES) { this.toasts.flash(`An order has at most ${MAX_ORDER_LINES} lines: untick some.`, 'error'); return; }
    this.router.navigate(['/finance/vouchers/purchase-order'], { queryParams: { open: 'new', supplier: o.supplierId || null, lines: orderLinesParam(o.lines), back: this.router.serializeUrl(this.router.createUrlTree([], { relativeTo: this.route, queryParams: this.params() })), backName: 'Reorder' } });
  }

  /** Enter: the item's movements; Back there comes to this row. */
  openItem(r: AnalysisItem | undefined): void {
    if (!r) return;
    if (!this.me()?.stockSummary?.view) { this.toasts.flash('You do not have View on Finance › Stock Summary.', 'error'); return; }
    const back = this.router.createUrlTree([], { relativeTo: this.route, queryParams: { ...this.params(), row: r.itemId } });
    this.router.navigate(['/finance/reports/stock-summary'], { queryParams: { item: r.itemId, back: this.router.serializeUrl(back), backName: 'Stock Analysis' } });
  }

  onFind(): void { (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus(); }
  private scrollCursor(): void { setTimeout(() => this.host.nativeElement.querySelector('.sel')?.scrollIntoView?.({ block: 'nearest' })); }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented || this.loading() || this.error()) return;
    const t = e.target as HTMLElement | null;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? '') && (t as HTMLInputElement).type !== 'checkbox';
    const inFind = !!t?.classList?.contains('find-box'), reorder = this.tab() === 'reorder';
    const fire = (run: () => void) => { e.preventDefault(); run(); };
    if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'e') return fire(() => this.onExcel());
    if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'o' && reorder) return fire(() => this.order(this.orders()[0]));
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    if (e.key === 'F2' && !reorder) return fire(() => { this.filters.set(true); setTimeout(() => (this.host.nativeElement.querySelector('.on-date') as HTMLInputElement | null)?.focus()); });
    if (typing && !inFind) return;
    const n = this.shownCount();
    const move = (to: number) => fire(() => { this.cursor.set(Math.max(0, Math.min(n - 1, to))); this.scrollCursor(); });
    if (e.key === 'ArrowDown' && n) return move(this.cursor() + 1);
    if (e.key === 'ArrowUp' && n) return move(this.cursor() - 1);
    if (e.key === 'PageDown' && n) return move(this.cursor() + 15);
    if (e.key === 'PageUp' && n) return move(this.cursor() - 15);
    if (e.key === 'Home' && n && !inFind) return move(0);
    if (e.key === 'End' && n && !inFind) return move(n - 1);
    const onButton = !!t?.closest?.('button, a, input[type=checkbox]');
    if (e.key === ' ' && reorder && !inFind && !onButton) return fire(() => this.tick(this.buy()[this.cursor()]));
    if (e.key === 'Enter' && (inFind || !onButton)) return fire(() => this.openItem(this.rows()[this.cursor()]));
    if (e.key === 'Escape' && this.find()) return fire(() => this.setFind(''));
  }

  // ── print and Excel: every line of the filters ──

  filtersText(): string {
    const g = this.groupId(), t = this.tab(), m = this.movement();
    return [t === 'movement' && m ? `What went out from ${dmy(m.from)} to ${dmy(m.on)} (${daysText(m.days)})` : '', t === 'reorder' ? this.shows.find(s => s.id === this.show())!.name : '',
            g === null ? '' : g === 0 ? 'No group' : this.groups().find(x => x.itemGroupId === g)?.name ?? '', t === 'reorder' ? this.suppliers().find(s => s.id === this.supplierId())?.name ?? '' : '',
            this.card() === null ? '' : t === 'movement' ? MOVES.find(x => x.id === this.card())?.name ?? '' : t === 'ageing' ? AGES[this.card()!] ?? '' : '', this.find() ? `"${this.find()}"` : ''].filter(Boolean).join(' · ');
  }

  onPrint(): void { if (this.data()) this.printer.print(() => Promise.resolve(this.printDoc())); }

  printDoc(): FinancePrintDoc {
    const R = (title: string): PrintColumn => ({ title, right: true }), val = this.val(), t = this.tab();
    const name = (r: AnalysisItem) => r.name + (r.code ? ` (${r.code})` : ''), q = (r: AnalysisItem, n: number) => `${qty(n)} ${r.unitSymbol}`;
    const doc = (what: string, on: string, columns: PrintColumn[], rows: PrintRow[], note = ''): FinancePrintDoc => ({
      title: `Stock Analysis: ${what}`, subtitle: `As at ${dmy(on)}`, landscape: true,
      blocks: [{ kind: 'fields', fields: [['As at', dmy(on)], ['Shown', this.filtersText() || 'All items'], ...(note ? [['Note', note] as [string, string]] : [])] }, { kind: 'table', columns, rows }],
    });
    if (t === 'movement')
      return doc('Movement', this.movement()!.on, [{ title: 'Item' }, { title: 'Moves' }, R('Went out'), R('In a month'), R('In stock'), R('Stock lasts'), { title: 'Last went out' }, ...(val ? [R('Value')] : [])],
        [...this.moved().map((r): PrintRow => ({ cells: [name(r), this.movesOf(r).name, q(r, r.wentOut), qty(r.inMonth), q(r, r.qty), r.lasts === null ? '—' : daysText(r.lasts), this.last(r), ...(val ? [this.amt(r.value)] : [])] })),
          { cls: 'total', cells: [`Total of ${itemsText(this.moved().length)}`, '', '', '', '', '', '', ...(val ? [this.amt(this.movedValue())] : [])] }]);
    if (t === 'reorder') {
      const rate = !!this.reorder()!.showRate, rows = this.buy();
      return doc('Reorder', this.reorder()!.on, [{ title: 'Item' }, R('In stock'), R('On order'), R('Level here'), R('In a month'), R('Min. order'), R('To order'), { title: 'Last supplier' }, ...(rate ? [R('Last rate'), R('Amount')] : [])],
        [...rows.map((r): PrintRow => ({ cells: [name(r), q(r, r.qty), this.q0(+r.onOrder + +r.onTheWay), levelOf(r) === null ? '—' : qty(levelOf(r)), qty(r.inMonth), this.q0(r.minOrderQty ?? 0), +r.toOrder ? q(r, r.toOrder) : '—', r.supplierName ?? '', ...(rate ? [this.amt(r.lastRate), this.amt(r.amount)] : [])] })),
          { cls: 'total', cells: [`Total of ${itemsText(rows.length)}`, '', '', '', '', '', '', '', ...(rate ? ['', this.amt(round2(rows.reduce((s, r) => s + (r.amount ?? 0), 0)))] : [])] }]);
    }
    const money = val && this.inValue(), sums = this.agedSums();
    return doc('Ageing', this.ageing()!.on, [{ title: 'Item' }, R('In stock'), ...AGE_HEADS.map(R), { title: 'Oldest from' }, ...(val ? [R('Value')] : [])],
      [...this.aged().map((r): PrintRow => ({ cells: [name(r), q(r, r.qty), ...this.agesOf(r, money), this.oldest(r), ...(val ? [this.amt(r.value)] : [])] })),
        { cls: 'total', cells: [`Total of ${itemsText(this.aged().length)}`, '', ...sums.map(s => money ? this.amt(s.value) : ''), '', ...(val ? [this.amt(this.agedValue())] : [])] }], this.belowText());
  }
  agesOf(r: AgeingRow, money = this.val() && this.inValue()): string[] { return r.ages.map((n, i) => +n ? (money ? this.amt(r.ageValues?.[i]) : qty(n)) : ''); }
  oldest(r: AgeingRow): string { return r.oldest ? dmy(r.oldest) + (r.opening ? ' · opening' : '') : ''; }
  belowText(): string {
    const d = this.ageing();
    return d?.belowZero ? `${itemsText(d.belowZero)} below zero ${d.belowZero === 1 ? 'is' : 'are'} not here${d.belowZeroValue ? ` (value ${smoney(d.belowZeroValue)} in the Stock Summary)` : ''}.` : '';
  }

  async onExcel(): Promise<void> {
    if (!this.data()) return;
    try {
      type Row = Record<string, string | number | null>;
      const n = (key: string, title: string) => ({ key, title, kind: 'number' as const }), m = (key: string, title: string) => ({ key, title, kind: 'money' as const }), t = this.tab(), val = this.val();
      const item = [{ key: 'name', title: 'Item' }, { key: 'code', title: 'Code' }, { key: 'unit', title: 'Unit' }], base = (r: AnalysisItem): Row => ({ name: r.name, code: r.code ?? '', unit: r.unitSymbol, qty: +r.qty });
      const on = (this.data() as { on: string }).on.slice(0, 10), what = this.tabs.find(x => x.id === t)!.name;
      const make = (rows: Row[], columns: { key: string; title: string; kind?: 'number' | 'money' }[]) =>
        exportExcel({ key: `stock-${t}`, title: `Stock Analysis: ${what}`, filters: [`As at ${dmy(on)}`, this.filtersText(), t === 'ageing' ? this.belowText() : ''].filter(Boolean).join(' · '), companyName: '', rows, columns, fileName: `Stock-${what}-${on}.xlsx` });
      if (t === 'movement')
        await make(this.moved().map(r => ({ ...base(r), moves: this.movesOf(r).name, out: +r.wentOut, month: +r.inMonth, lasts: r.lasts, last: r.lastOut ? dmy(r.lastOut) : '', since: r.firstIn ? dmy(r.firstIn) : '', value: r.value })),
          [...item, { key: 'moves', title: 'Moves' }, n('out', 'Went out'), n('month', 'In a month'), n('qty', 'In stock'), n('lasts', 'Stock lasts (days)'), { key: 'last', title: 'Last went out' }, { key: 'since', title: 'Never out, here since' }, ...(val ? [m('value', 'Value')] : [])]);
      else if (t === 'reorder')
        await make(this.buy().map(r => ({ ...base(r), order: +r.onOrder, way: +r.onTheWay, level: levelOf(r), own: r.branchLevel === null ? '' : 'This branch', month: +r.inMonth, min: r.minOrderQty, buy: +r.toOrder, supplier: r.supplierName ?? '', date: r.lastDate ? dmy(r.lastDate) : '', rate: r.lastRate, amount: r.amount })),
          [...item, n('qty', 'In stock'), n('order', 'On order'), n('way', 'On the way'), n('level', 'Level here'), { key: 'own', title: 'Level of' }, n('month', 'In a month'), n('min', 'Min. order'), n('buy', 'To order'), { key: 'supplier', title: 'Last supplier' }, { key: 'date', title: 'Last bought' },
            ...(this.reorder()!.showRate ? [m('rate', 'Last rate'), m('amount', 'Amount')] : [])]);
      else
        await make(this.aged().map(r => ({ ...base(r), ...Object.fromEntries(r.ages.map((a, i) => [`a${i}`, +a || null])), ...Object.fromEntries((r.ageValues ?? []).map((a, i) => [`v${i}`, a || null])), oldest: this.oldest(r), value: r.value })),
          [...item, n('qty', 'In stock'), ...AGES.map((a, i) => n(`a${i}`, a)), { key: 'oldest', title: 'Oldest from' }, ...(val ? [...AGES.map((a, i) => m(`v${i}`, `Value ${a}`)), m('value', 'Value')] : [])]);
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }
}
