import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Subject, debounceTime, firstValueFrom, forkJoin } from 'rxjs';
import { ApprovalRuleDto, FinanceAuditDto, FinanceRights, GodownDto, LedgerPageDto, LedgerRowDto, VoucherNewDto, VoucherSeriesPickDto } from '../../Models/FinanceModels';
import { ItemListRow, ItemUnit } from '../../Models/ItemModels';
import { ORDER_STATE, Order, OrderCounts, OrderItem, OrderPage, OrderRow } from '../../Models/OrderModels';
import { ApiResponse } from '../../Models/ApiModels';
import { FinanceService } from '../../Services/finance-service';
import { softRefusal } from '../../Services/api-soft';
import { ToastService } from '../../Services/toast-service';
import { DialogService } from '../../Services/dialog-service';
import { TransactionMode, TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { FinanceHistoryComponent, HistoryChange } from '../finance-shell-component/finance-history';
import { FloatListDirective } from '../finance-shell-component/float-list.directive';
import { FinanceGstRateComponent } from '../finance-shell-component/finance-gst-rate';
import { clearRate, hasRates, keepRate } from '../finance-shell-component/gst-rate';
import { PickedLines } from '../finance-shell-component/picked-lines';
import { FinanceBackTo, financeBackTo, financeBackUrl, financeNewDate } from '../finance-shell-component/finance-back';
import { FinancePrintDoc, FinancePrintService } from '../finance-shell-component/finance-print';
import { exportExcel } from '../crm-reports-component/crm-export';
import { money } from '../finance-ledgers-component/finance-masters';
import { PERIODS, Period, dmy, isLockedDay, lockedMessage, periodRange, ymd } from '../finance-vouchers-component/voucher-rules';
import {
  MAX_ORDER_LINES, ORDER_CHIPS, applyGst, approvalRule, blankItem, itemUsed, orderHistory, orderProblem, orderToSave, orderTotals, qtyText,
  receivedText, stateClass, stateName, WantedLine, inUnit, wantedLines } from './order-rules';
import { godownOffered, usable } from '../finance-godown-transfer-component/godown-transfer-rules';

const PAGE = 100;

/** A unit the line can be ordered in: the base unit (factor 1) or one of the item's units. */
interface UnitPick { unitId: number; symbol: string; factor: number; }
/** What the side card and the line know of an item. */
interface ItemInfo { units: UnitPick[]; purchaseUnitId: number; purchaseRate: number | null; reorderLevel: number | null; stock: number | null; }

/**
 * Finance › Vouchers › Purchase Order (approved mock docs/mockups/finance-purchase-order.html, ProjectDB 94).
 * An order to a supplier: items, quantities, rates, due dates. It moves no stock and no money. Above the approval amount of
 * Finance Settings › Approvals it waits for the approver; the Goods Received and the bill pick its open lines later.
 * The list: Open / Waiting approval / Overdue / Closed / All with a period. Keys: Alt+N new, Alt+E edit, Ctrl+A save, Esc discard,
 * Alt+D cancel, Alt+P print, Alt+O approve, Alt+G receive, PgUp/PgDn, Ctrl+F, F2 date.
 */
@Component({
  selector: 'app-finance-order',
  standalone: true,
  imports: [FormsModule, DatePipe, TransactionToolbarComponent, FinanceHistoryComponent, FloatListDirective, FinanceGstRateComponent],
  templateUrl: './finance-order-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', '../finance-vouchers-component/finance-voucher-component.scss', './finance-order-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceOrderComponent {
  private ask = inject(DialogService);
  private api = inject(FinanceService);
  private toasts = inject(ToastService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private host = inject(ElementRef<HTMLElement>);
  private destroyRef = inject(DestroyRef);
  private printer = inject(FinancePrintService);

  readonly money = money;
  readonly dmy = dmy;
  readonly ymd = ymd;
  readonly qtyText = qtyText;
  readonly hasRates = hasRates;
  readonly stateName = stateName;
  readonly stateClass = stateClass;
  readonly receivedText = receivedText;
  readonly chips = ORDER_CHIPS;
  readonly periods = PERIODS;
  readonly S = ORDER_STATE;
  readonly typeName = 'Purchase Order';

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly rights = signal<FinanceRights>({ view: false, create: false, edit: false, delete: false });
  readonly isOwner = signal(false);
  readonly enabled = signal(true);
  readonly lockedUpTo = signal<string | null>(null);
  readonly canAdd = computed(() => !!this.rights().create);
  readonly canChange = computed(() => !!this.rights().edit);
  readonly canVoid = computed(() => !!this.rights().delete);
  /** Create on Finance › Goods Received: the Receive button. */
  readonly canReceive = signal(false);
  readonly info = signal<VoucherNewDto | null>(null);
  readonly suppliers = signal<LedgerRowDto[]>([]);
  readonly items = signal<ItemListRow[]>([]);
  readonly godowns = signal<GodownDto[]>([]);
  readonly rules = signal<ApprovalRuleDto[]>([]);
  readonly itemInfo = signal<ReadonlyMap<number, ItemInfo>>(new Map());
  /** what each line held when its item was picked: the late defaults fill only what is unchanged */
  protected readonly picked = new PickedLines();
  readonly supplierBalance = signal<number | null>(null);

  // ── list ──
  readonly rows = signal<OrderRow[]>([]);
  readonly counts = signal<OrderCounts>({ openCount: 0, approvalCount: 0, overdueCount: 0, closedCount: 0, allCount: 0 });
  readonly hasMore = signal(false);
  readonly listBusy = signal(false);
  readonly chip = signal(0);
  readonly search = signal('');
  readonly period = signal<Period>('fy');
  readonly range = signal({ from: ymd(new Date()), to: ymd(new Date()) });
  readonly cursor = signal(0);
  private searchTyped = new Subject<string>();
  readonly selectedRow = computed(() => this.rows()[this.cursor()] ?? null);

  // ── form ──
  readonly view = signal<'list' | 'form'>('list');
  readonly mode = signal<TransactionMode>('view');
  readonly form = signal<Order | null>(null);
  private original = signal('');
  private rev = signal(0);
  private editNext = false;
  private openKey: string | null | undefined = undefined;
  readonly cur = signal(0);
  readonly history = signal<FinanceAuditDto[] | null>(null);
  private historyChanges = new Map<number, HistoryChange[]>();
  readonly historyOf = (a: FinanceAuditDto) => this.historyChanges.get(a.auditId) ?? [];
  readonly conflict = signal('');
  /** The reason box: cancel, send back or short-close. */
  readonly reasonAsk = signal<'cancel' | 'sendBack' | 'shortClose' | null>(null);
  readonly reason = signal('');
  private gstTyped = new Subject<void>();
  readonly gstMode = signal('');

  // ── pickers: supplier (-1) and the item of line i ──
  readonly pickAt = signal<number | null>(null);
  readonly pickText = signal('');
  readonly pickCursor = signal(0);
  readonly supplierMatches = computed(() => {
    const words = this.pickText().trim().toLowerCase().split(/\s+/).filter(Boolean);
    const all = this.suppliers();
    return (words.length ? all.filter(l => { const t = `${l.name} ${l.alias ?? ''} ${l.gstin ?? ''} ${l.mobile ?? ''}`.toLowerCase(); return words.every(w => t.includes(w)); }) : all).slice(0, 40);
  });
  readonly itemMatches = computed(() => {
    const words = this.pickText().trim().toLowerCase().split(/\s+/).filter(Boolean);
    const all = this.items();
    return (words.length ? all.filter(i => { const t = `${i.name} ${i.code ?? ''} ${i.barcode ?? ''} ${i.groupName ?? ''}`.toLowerCase(); return words.every(w => t.includes(w)); }) : all).slice(0, 40);
  });

  readonly editing = computed(() => this.mode() !== 'view');
  readonly isNew = computed(() => (this.form()?.voucherId ?? 0) === 0);
  readonly state = computed(() => { this.rev(); return this.form()?.state ?? ORDER_STATE.open; });
  readonly cancelled = computed(() => this.state() === ORDER_STATE.cancelled);
  /** Received, short-closed or cancelled: read only. */
  readonly finished = computed(() => !this.isNew() && [ORDER_STATE.cancelled, ORDER_STATE.closed, ORDER_STATE.received].includes(this.state() as 3 | 4 | 5));
  readonly anyReceived = computed(() => { this.rev(); return (this.form()?.items ?? []).some(i => (+(i.received ?? 0)) > 0); });
  readonly lines = computed(() => { this.rev(); return [...(this.form()?.items ?? [])]; });
  readonly sum = computed(() => orderTotals(this.lines()));
  readonly dirty = computed(() => { this.rev(); const f = this.form(); return !!f && this.editing() && JSON.stringify(f) !== this.original(); });
  readonly series = computed<VoucherSeriesPickDto | null>(() => { this.rev(); return this.info()?.series.find(s => s.seriesId === this.form()?.seriesId) ?? null; });
  readonly branchGodowns = computed(() => this.godowns().filter(g => godownOffered(g, this.form()) && g.locationId === (this.form()?.locationId || this.info()?.locationId)));
  readonly branchName = computed(() => this.form()?.locationName || this.branchGodowns()[0]?.locationName || '');
  readonly supplier = computed(() => { this.rev(); const id = this.form()?.partyLedgerId; return id ? this.suppliers().find(s => s.ledgerId === id) ?? null : null; });
  /** The approval this value needs (null = none), shown under the totals. */
  readonly approval = computed(() => {
    const f = this.form();
    const r = f ? approvalRule(this.rules(), f.locationId || this.info()?.locationId || 0, this.sum().value) : null;
    return r ? { min: +r.minAmount } : null;
  });
  /** The side card of the item on the line the cursor is on. */
  readonly itemPanel = computed(() => {
    this.rev();
    const l = this.lines()[this.cur()];
    if (!l?.itemId) return null;
    const i = this.itemInfo().get(l.itemId);
    const row = this.items().find(x => x.itemId === l.itemId);
    return { line: this.cur() + 1, name: l.itemName ?? row?.name ?? '', unit: row?.unitSymbol ?? '', stock: i?.stock ?? null, reorder: i?.reorderLevel ?? null, rate: i?.purchaseRate ?? null };
  });

  // ── toolbar ──
  readonly toolbarMode = computed<TransactionMode>(() => this.view() === 'list' ? 'view' : this.mode() === 'new' ? 'edit' : this.mode());
  readonly label = computed(() => this.view() === 'list' ? this.typeName : this.isNew() ? 'New purchase order' : this.form()?.voucherNo ?? this.typeName);
  readonly caption = computed(() => this.view() === 'list' ? 'Finance › Vouchers' : 'Finance › Vouchers › Purchase Order');
  readonly locked = computed(() => !!this.form() && !this.isNew() && this.mode() === 'view' && isLockedDay(this.form()!.voucherDate, this.lockedUpTo()));
  private rowOpen(r: OrderRow | null): boolean { return !!r && [ORDER_STATE.open, ORDER_STATE.waiting, ORDER_STATE.partly].includes(r.state as 1 | 2 | 6) && !isLockedDay(r.voucherDate, this.lockedUpTo()); }
  readonly canEdit = computed(() => this.canChange() && (this.view() === 'list'
    ? this.rowOpen(this.selectedRow())
    : this.mode() === 'view' && !!this.form() && !this.isNew() && !this.finished() && !this.locked()));
  readonly canSave = computed(() => this.view() === 'form' && this.editing() && (this.isNew() ? this.canAdd() : this.canChange()));
  readonly canCancel = computed(() => {
    if (!this.canVoid()) return false;
    if (this.view() === 'list') { const r = this.selectedRow(); return this.rowOpen(r) && +r!.received === 0; }
    return this.mode() === 'view' && !!this.form() && !this.isNew() && !this.finished() && !this.locked() && !this.anyReceived();
  });
  readonly canApprove = computed(() => this.view() === 'form' && this.mode() === 'view' && this.state() === ORDER_STATE.waiting && !!this.form()?.canApprove);
  readonly canShortClose = computed(() => this.view() === 'form' && this.mode() === 'view' && this.canChange() && !this.locked()
    && (this.state() === ORDER_STATE.open || this.state() === ORDER_STATE.partly));
  /** An approved order with something pending: Goods Received picks its open lines (Alt+G). */
  readonly receivable = computed(() => this.view() === 'form' && this.mode() === 'view' && this.canReceive() && !this.locked()
    && (this.state() === ORDER_STATE.open || this.state() === ORDER_STATE.partly));
  readonly position = computed(() => this.view() === 'list' || this.editing()
    ? { prev: null, next: null } : { prev: this.form()?.previousId ?? null, next: this.form()?.nextId ?? null });

  constructor() {
    this.searchTyped.pipe(debounceTime(250), takeUntilDestroyed(this.destroyRef)).subscribe(() => this.loadList());
    this.gstTyped.pipe(debounceTime(350), takeUntilDestroyed(this.destroyRef)).subscribe(() => this.estimate());
    forkJoin({ me: this.api.me(), info: softRefusal(this.api.newOrder()) }).subscribe({
      next: r => {
        const rt = r.me.data?.purchaseOrder;
        this.enabled.set(!!r.me.data?.enabled);
        this.isOwner.set(!!r.me.data?.isOwner);
        this.lockedUpTo.set(r.me.data?.lockedUpTo ?? null);
        this.rights.set({ view: !!rt?.view, create: !!rt?.create, edit: !!rt?.edit, delete: !!rt?.delete });
        this.canReceive.set(!!r.me.data?.goodsReceived?.create);
        if (!rt?.view) { this.error.set('You do not have View on Finance › Purchase Order. Ask the owner to tick it in Users & Roles.'); this.loading.set(false); return; }
        if (r.info.success && r.info.data) this.info.set(r.info.data);
        this.loading.set(false);
        this.masters = this.loadMasters();
        this.loadList();
        this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(p => {
          const backTo = financeBackTo(p.get('back'), p.get('backName'));
          if (backTo) this.backTo.set(backTo);   // kept while the page moves between orders
          this.newDate = financeNewDate(p.get('date'));
          this.wanted = p.get('open') === 'new' && p.get('lines') ? { supplierId: Number(p.get('supplier')) || 0, lines: wantedLines(p.get('lines')) } : null;
          if (p.get('open') !== this.openKey) { this.openKey = p.get('open'); this.openFromRoute(this.openKey); }
        });
      },
      error: () => { this.error.set('Could not load Finance. Please try again.'); this.loading.set(false); },
    });
  }

  private async loadMasters(): Promise<void> {
    const godowns = firstValueFrom(this.api.getGodowns()).then(r => { if (r.success && r.data) this.godowns.set(r.data.godowns); }).catch(() => {});
    this.api.getApprovalRules().subscribe({ next: r => { if (r.success && r.data) this.rules.set(r.data); }, error: () => {} });
    const items = firstValueFrom(this.api.itemList({ take: 5000 })).then(r => { if (r.success && r.data) this.items.set(r.data.rows.filter(i => i.isActive && i.kind === 1)); }).catch(() => {});
    let all: LedgerRowDto[] = [];
    let after: string | null = null;
    for (let i = 0; i < 20; i++) {
      const r: ApiResponse<LedgerPageDto> | null = await firstValueFrom(this.api.listLedgers({ take: 1000, afterName: after, filter: 'party' })).catch(() => null);
      if (!r?.success || !r.data) break;
      all = all.concat(r.data.rows);
      if (!r.data.hasMore || !r.data.rows.length) break;
      after = r.data.rows[r.data.rows.length - 1].name;
    }
    this.suppliers.set(all.filter(l => l.isActive && l.ledgerKind === 1));
    await Promise.all([godowns, items]);
  }

  // ── list ──

  private query(skip: number, take: number) {
    const { from, to } = periodRange(this.period(), new Date(), this.range());
    return { chip: this.chip(), from: from || null, to: to || null, search: this.search().trim() || null, skip, take };
  }

  loadList(more = false): void {
    this.listBusy.set(true);
    this.api.listOrders(this.query(more ? this.rows().length : 0, PAGE)).subscribe({
      next: r => {
        this.listBusy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the orders.', 'error'); return; }
        this.rows.set(more ? [...this.rows(), ...r.data.rows] : r.data.rows);
        this.counts.set(r.data.counts);
        this.hasMore.set(r.data.hasMore);
        if (!more) this.cursor.set(0);
      },
      error: () => { this.listBusy.set(false); this.toasts.flash('Could not load the orders.', 'error'); },
    });
  }

  onSearch(v: string): void { this.search.set(v); this.searchTyped.next(v); }
  setChip(c: number): void { this.chip.set(c); this.loadList(); }
  setPeriod(p: Period): void { this.period.set(p); if (p !== 'range') this.loadList(); }
  setRange(part: 'from' | 'to', v: string): void { this.range.set({ ...this.range(), [part]: v }); if (this.range().from && this.range().to) this.loadList(); }
  pick(i: number): void { this.cursor.set(i); }
  open(id: number | 'new' | null, replaceUrl = false): Promise<boolean> {
    return this.router.navigate([], { relativeTo: this.route, queryParams: { open: id, lines: null, supplier: null }, queryParamsHandling: 'merge', replaceUrl });
  }
  countOf(c: (typeof ORDER_CHIPS)[number]): number { return this.counts()[c.count] ?? 0; }

  private async allRows(): Promise<OrderRow[]> {
    let rows: OrderRow[] = [];
    for (let i = 0; i < 50; i++) {
      const r: ApiResponse<OrderPage> = await firstValueFrom(this.api.listOrders(this.query(rows.length, 1000)));
      if (!r.success || !r.data) throw new Error(r.message || 'Could not load the orders.');
      rows = rows.concat(r.data.rows);
      if (!r.data.hasMore) break;
    }
    return rows;
  }
  private filterText(): string {
    const { from, to } = periodRange(this.period(), new Date(), this.range());
    const chip = ORDER_CHIPS.find(c => c.id === this.chip())?.name ?? '';
    return [chip, from && to ? `${dmy(from)} to ${dmy(to)}` : '', this.search().trim() ? `"${this.search().trim()}"` : ''].filter(Boolean).join(' · ');
  }

  async exportList(): Promise<void> {
    try {
      const rows = (await this.allRows()).map(r => ({
        date: dmy(r.voucherDate), number: r.voucherNo ?? '', supplier: r.partyName ?? '', dueBy: dmy(r.nextDue ?? r.dueDate), amount: r.amount,
        received: receivedText(r.received, r.ordered).text, status: stateName(r.state),
      }));
      await exportExcel({
        key: 'purchase-orders', title: this.typeName, filters: this.filterText(), companyName: '', rows, fileName: `Purchase-Orders-${ymd(new Date())}.xlsx`,
        columns: [{ key: 'date', title: 'Date' }, { key: 'number', title: 'Number' }, { key: 'supplier', title: 'Supplier' }, { key: 'dueBy', title: 'Due by' },
          { key: 'amount', title: 'Order value', kind: 'money' }, { key: 'received', title: 'Received' }, { key: 'status', title: 'Status' }],
      });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }

  // ── form ──

  private openFromRoute(id: string | null): void {
    this.conflict.set('');
    this.reasonAsk.set(null);
    this.history.set(null);
    this.pickAt.set(null);
    if (!id) { this.view.set('list'); this.form.set(null); this.mode.set('view'); return; }
    this.view.set('form');
    if (id === 'new') {
      const w = this.wanted;
      this.startNew();
      const f = this.form();
      if (w) this.busy.set(true);
      this.masters.then(() => {
        if (w) this.busy.set(false);
        if (!f || this.form() !== f) return;
        if (!f.godownId) this.defaultGodown(f);      // opened by a link, before the godowns were there
        if (w) this.fillWanted(w);
      });
      return;
    }
    this.loadOrder(Number(id), this.editNext && this.canChange());
    this.editNext = false;
  }

  private startNew(): void {
    const info = this.info();
    const day = this.newDate ?? ymd(info?.voucherDate ?? new Date());
    this.newDate = null;
    const g = this.branchGodownsOf(info?.locationId ?? 0);
    const f: Order = {
      voucherId: 0, locationId: info?.locationId, seriesId: info?.seriesId ?? null, voucherDate: day, amount: 0, status: 1, state: ORDER_STATE.open,
      partyLedgerId: null, dueDate: day, godownId: (g.find(x => x.isDefault) ?? g[0])?.godownId ?? null, creditDays: null, items: [blankItem()],
    };
    this.supplierBalance.set(null);
    this.gstMode.set('');
    this.setForm(f, 'new');
    this.original.set(JSON.stringify(f));
    this.focus('party');
  }
  /** The default godown of the branch, without making the order look changed. */
  private defaultGodown(f: Order): void {
    const same = JSON.stringify(f) === this.original(), g = this.branchGodownsOf(f.locationId ?? 0);
    f.godownId = (g.find(x => x.isDefault) ?? g[0])?.godownId ?? null;
    if (same) this.original.set(JSON.stringify(f));
    this.touch();
  }
  private branchGodownsOf(loc: number): GodownDto[] { return this.godowns().filter(g => usable(g) && g.locationId === loc); }

  private loadOrder(id: number, edit = false): void {
    this.busy.set(true);
    this.api.getOrder(id).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Order not found.', 'error'); this.open(null); return; }
        const o = r.data;
        o.voucherDate = ymd(o.voucherDate);
        o.dueDate = o.dueDate ? ymd(o.dueDate) : null;
        o.items = (o.items ?? []).map(i => ({ ...i, qty: +i.qty, rate: +i.rate, discountPct: +i.discountPct, factor: +i.factor, amount: +i.amount,
          dueDate: i.dueDate ? ymd(i.dueDate) : null, received: +(i.received ?? 0), pending: +(i.pending ?? 0) }));
        o.items.filter(i => +i.gstRate > 0).forEach(keepRate);
        const open = [ORDER_STATE.open, ORDER_STATE.waiting, ORDER_STATE.partly].includes(o.state as 1 | 2 | 6);
        this.setForm(o, edit && open ? 'edit' : 'view');
        const at = this.rows().findIndex(x => x.voucherId === id);
        if (at >= 0) this.cursor.set(at);
        this.loadHistory(id);
        this.loadSupplierBalance();
        o.items.forEach(i => this.loadItemInfo(i.itemId));
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not load the order.', 'error'); },
    });
  }

  private setForm(f: Order, mode: TransactionMode): void {
    this.form.set(f);
    this.mode.set(mode);
    this.original.set(JSON.stringify(f));
    this.cur.set(0);
    this.touch();
    if (mode !== 'view' && !f.items.some(i => !itemUsed(i))) f.items.push(blankItem());
  }

  /** A change on the form: redraws, and asks the GST engine again. */
  touch(gst = false): void { this.rev.update(v => v + 1); if (gst) this.gstTyped.next(); }

  setSeries(id: number): void { const f = this.form(); if (f) { f.seriesId = id; this.touch(); } }
  dateChanged(v: string): void {
    const f = this.form();
    if (!f) return;
    const due = !f.dueDate || f.dueDate === f.voucherDate;
    f.voucherDate = v || null;
    if (due) f.dueDate = f.voucherDate;
    this.touch(true);
  }

  // ── supplier and item pickers ──

  openPick(at: number, text: string): void { this.pickAt.set(at); this.pickText.set(text ?? ''); this.pickCursor.set(0); }
  closePick(): void { setTimeout(() => this.pickAt.set(null), 150); }
  onPickText(at: number, v: string): void { this.pickAt.set(at); this.pickText.set(v); this.pickCursor.set(0); }
  pickKey(at: number, e: KeyboardEvent): void {
    const n = at < 0 ? this.supplierMatches().length : this.itemMatches().length;
    if (e.key === 'ArrowDown') { e.preventDefault(); this.pickCursor.set(Math.min(n - 1, this.pickCursor() + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); this.pickCursor.set(Math.max(0, this.pickCursor() - 1)); }
    else if (e.key === 'Enter' && n) {
      e.preventDefault();
      if (at < 0) this.pickSupplier(this.supplierMatches()[this.pickCursor()]);
      else this.pickItem(at, this.itemMatches()[this.pickCursor()]);
    } else if (e.key === 'Escape' && this.pickAt() !== null) { e.preventDefault(); e.stopPropagation(); this.pickAt.set(null); }
  }

  pickSupplier(l: LedgerRowDto | undefined): void {
    const f = this.form();
    if (!f || !l) return;
    f.partyLedgerId = l.ledgerId;
    f.partyName = l.name;
    f.partyGstin = l.gstin ?? null;
    this.pickAt.set(null);
    this.touch(true);
    this.loadSupplierBalance();
    this.focus('dueDate');
  }

  /** The suppliers, items and godowns are there. */
  private masters: Promise<void> = Promise.resolve();
  /** The supplier and the lines another page asked this new order for. */
  private wanted: { supplierId: number; lines: WantedLine[] } | null = null;
  /** The quantity and rate of such a line in the base unit, until the purchase unit of its item is known. */
  private readonly inBase = new WeakMap<OrderItem, WantedLine>();
  private fillWanted(w: { supplierId: number; lines: WantedLine[] }): void {
    const f = this.form();
    if (!f || f.items.some(itemUsed)) return;
    const found = w.lines.flatMap(l => { const row = this.items().find(i => i.itemId === l.itemId); return row ? [{ l, row }] : []; });
    f.items = found.map(({ l, row }) => {
      const o: OrderItem = { ...blankItem(), itemId: row.itemId, itemName: row.name, itemCode: row.code, hsnCode: row.hsnCode, unitId: row.baseUnitId, unitSymbol: row.unitSymbol, qty: l.qty, rate: l.rate };
      this.picked.mark(o);
      this.inBase.set(o, l);
      return o;
    });
    if (f.items.length < MAX_ORDER_LINES) f.items.push(blankItem());
    if (found.length < w.lines.length) this.toasts.flash(`${w.lines.length - found.length} of the items cannot be ordered (switched off, or not found).`, 'error');
    this.touch(true);
    found.forEach(({ row }, i) => this.loadItemInfo(row.itemId, i));
    const s = this.suppliers().find(x => x.ledgerId === w.supplierId);
    if (s) this.pickSupplier(s); else this.focus('party');
  }

  /** The GST rate picked in the box of the line. */
  chooseRate(l: OrderItem, rate: number): void { l.gstRateChoice = rate; l.gstRate = rate; l.gstRateKept = false; l.needsRate = false; this.touch(true); }
  pickItem(i: number, row: ItemListRow | undefined): void {
    const f = this.form();
    if (!f || !row) return;
    const l = f.items[i];
    l.itemId = row.itemId;
    l.itemName = row.name;
    l.itemCode = row.code;
    l.hsnCode = row.hsnCode;
    clearRate(l);
    l.gstRate = 0; l.needsRate = false;
    l.unitId = row.baseUnitId;
    l.unitSymbol = row.unitSymbol;
    l.factor = 1;
    if (!l.qty) l.qty = 1;
    this.pickAt.set(null);
    if (i === f.items.length - 1 && f.items.length < MAX_ORDER_LINES) f.items.push(blankItem());
    this.cur.set(i);
    this.touch(true);
    this.picked.mark(l);
    this.loadItemInfo(row.itemId, i);
    this.focus('qty' + i);
  }

  /** The item's units, purchase rate, reorder level and stock (once per item); with a line, its unit and rate are filled. */
  private loadItemInfo(itemId: number, line?: number): void {
    if (!itemId) return;
    const known = this.itemInfo().get(itemId);
    if (known) { if (line !== undefined) this.fillLine(line, known); return; }
    forkJoin({ d: this.api.itemGet(itemId), s: this.api.itemStock(itemId) }).subscribe({
      next: ({ d, s }) => {
        const it = d.data?.item;
        if (!it) return;
        const base: UnitPick = { unitId: it.baseUnitId, symbol: it.unitSymbol ?? '', factor: 1 };
        const units = [base, ...(it.units ?? []).filter(u => u.unitId !== it.baseUnitId).map((u: ItemUnit) => ({ unitId: u.unitId, symbol: u.unitSymbol ?? '', factor: +u.factor }))];
        const pu = (it.units ?? []).find(u => u.isPurchaseDefault);
        const info: ItemInfo = { units, purchaseUnitId: pu?.unitId ?? it.baseUnitId, purchaseRate: it.purchaseRate, reorderLevel: s.data?.branchLevel ?? it.reorderLevel, stock: s.success && s.data ? +s.data.total : null };
        const m = new Map(this.itemInfo()); m.set(itemId, info); this.itemInfo.set(m);
        if (line !== undefined) this.fillLine(line, info);
        this.touch();
      },
      error: () => {},
    });
  }
  private fillLine(i: number, info: ItemInfo): void {
    const l = this.form()?.items[i];
    if (!l || !this.editing()) return;
    const may = this.picked.take(l, l.itemId);
    const u = info.units.find(x => x.unitId === info.purchaseUnitId) ?? info.units[0];
    if (u && may.unit) { l.unitId = u.unitId; l.unitSymbol = u.symbol; l.factor = u.factor; }
    const b = this.inBase.get(l);
    if (b && may.unit && +l.factor !== 1) {      // asked for in the base unit, ordered in the purchase unit
      if (+l.qty === b.qty) l.qty = inUnit(b.qty, +l.factor);
      if (+l.rate === b.rate) l.rate = +(b.rate * +l.factor).toFixed(2);
    }
    this.inBase.delete(l);
    if (may.rate && info.purchaseRate) l.rate = +(+info.purchaseRate * (+l.factor || 1)).toFixed(2);
    this.touch(true);
  }
  unitsOf(l: OrderItem): UnitPick[] {
    return this.itemInfo().get(l.itemId)?.units ?? (l.unitId ? [{ unitId: l.unitId, symbol: l.unitSymbol ?? '', factor: +l.factor || 1 }] : []);
  }
  setUnit(i: number, unitId: number): void {
    const l = this.form()?.items[i];
    const u = l ? this.unitsOf(l).find(x => x.unitId === unitId) : null;
    if (!l || !u) return;
    l.unitId = u.unitId; l.unitSymbol = u.symbol; l.factor = u.factor;
    this.touch(true);
  }
  lineChanged(): void { this.touch(true); }
  removeLine(i: number): void {
    const f = this.form();
    if (!f) return;
    const l = f.items[i];
    if ((+(l.received ?? 0)) > 0) { this.toasts.flash(`${l.itemName} has goods received: it cannot be removed.`, 'error'); return; }
    f.items.splice(i, 1);
    if (!f.items.length || itemUsed(f.items[f.items.length - 1])) f.items.push(blankItem());
    this.cur.set(Math.min(this.cur(), f.items.length - 1));
    this.touch(true);
  }
  focusLine(i: number): void { this.cur.set(i); }

  /** The GST estimate of the lines (inward, supplier to this branch): the rate and tax of each line. */
  private estimate(): void {
    const f = this.form();
    if (!f || !this.editing()) return;
    const used = f.items.map((l, n) => ({ l, n })).filter(x => x.l.itemId > 0 && +x.l.qty > 0);
    if (!used.length || !f.voucherDate) { applyGst(f.items, null); this.touch(); return; }
    this.api.gstPreview({
      locationId: f.locationId || this.info()?.locationId || 0, partyLedgerId: f.partyLedgerId, date: f.voucherDate, side: 2,
      lines: used.map(x => ({ key: String(x.n), itemId: x.l.itemId, qty: +x.l.qty, rate: +x.l.rate || 0, discountPercent: +x.l.discountPct || 0, gstRateChoice: x.l.gstRateChoice ?? null })),
    }).subscribe({
      next: r => {
        const g = this.form();
        if (g !== f) return;
        applyGst(f.items, r.success && r.data ? r.data : null);
        this.gstMode.set(r.success && r.data ? r.data.taxMode : '');
        this.touch();
      },
      error: () => {},
    });
  }

  private loadSupplierBalance(): void {
    const id = this.form()?.partyLedgerId;
    this.supplierBalance.set(null);
    if (!id) return;
    this.api.ledgerBalance(id).subscribe(r => { if (r.success && r.data && this.form()?.partyLedgerId === id) this.supplierBalance.set(+r.data.balance); });
  }
  balanceText(b: number | null): string { return b === null ? '…' : `${money(b)} ${b < 0 ? 'Cr' : b > 0 ? 'Dr' : ''}`.trim(); }

  // ── toolbar actions ──

  async onNew(): Promise<void> {
    if (!this.canAdd() || !(await this.confirmLeave())) return;
    if (this.view() === 'form' && this.isNew()) { this.startNew(); return; }
    this.open('new');
  }

  onEdit(): void {
    if (!this.canEdit()) return;
    if (this.view() === 'list') { const r = this.selectedRow(); if (r) { this.editNext = true; this.open(r.voucherId); } return; }
    const f = this.form();
    if (!f) return;
    this.mode.set('edit');
    this.original.set(JSON.stringify(f));
    if (!f.items.some(i => !itemUsed(i))) f.items.push(blankItem());
    this.original.set(JSON.stringify(f));
    this.touch();
  }

  async onDiscard(): Promise<void> {
    this.conflict.set('');
    if (!(await this.confirmLeave())) return;
    if (this.mode() === 'new') { const b = this.backTo(); if (b) this.router.navigateByUrl(b.url); else this.open(null); return; }
    const f = this.form();
    if (f) this.loadOrder(f.voucherId);
  }

  onSave(): void {
    const f = this.form();
    if (!f || !this.canSave() || this.busy()) return;
    if (!this.enabled()) { this.toasts.flash('Finance is not switched on for this tenant yet.', 'error'); return; }
    if (this.isNew() && this.series()?.method === 3 && !(f.manualNo ?? '').trim()) { this.toasts.flash('Enter the order number: this series is numbered by hand.', 'error'); this.focus('manualNo'); return; }
    if (isLockedDay(f.voucherDate, this.lockedUpTo())) { this.toasts.flash(lockedMessage(this.lockedUpTo()!), 'error'); this.focus('voucherDate'); return; }
    const p = orderProblem(f);
    if (p) { this.toasts.flash(p, 'error'); return; }
    this.busy.set(true);
    this.conflict.set('');
    this.api.saveOrder(orderToSave(f)).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) {
          const m = r.message || 'Not saved.';
          if (/Reload to see the latest/.test(m)) this.conflict.set(m);
          this.toasts.flash(m, 'error');
          return;
        }
        this.toasts.flash(r.message || `${r.data.voucherNo} saved.`);
        const id = r.data.voucherId;
        this.loadList();
        this.api.newOrder().subscribe(x => { if (x.success && x.data) this.info.set(x.data); });
        if (f.voucherId === id) this.loadOrder(id);
        else this.open(id, true);
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not saved.', 'error'); },
    });
  }

  reload(): void { const id = this.form()?.voucherId; this.conflict.set(''); if (id) this.loadOrder(id, true); }

  /** Opens a new GRV with this order's open lines. */
  receive(): void {
    const f = this.form();
    if (!f || !this.receivable() || !f.partyLedgerId) return;
    this.router.navigate(['/finance/vouchers/goods-received'], { queryParams: { open: 'new', party: f.partyLedgerId, order: f.voucherId } });
  }

  // ── approve, send back, short-close, cancel ──

  approve(): void {
    const f = this.form();
    if (!f || !this.canApprove() || this.busy()) return;
    this.act(this.api.approveOrder(f.voucherId, { version: f.version }), 'Not approved.');
  }
  onCancelDoc(): void {
    if (!this.canCancel()) return;
    if (this.view() === 'list') { const r = this.selectedRow(); if (r) this.open(r.voucherId).then(() => setTimeout(() => this.askReason('cancel'), 300)); return; }
    this.askReason('cancel');
  }
  askReason(kind: 'cancel' | 'sendBack' | 'shortClose'): void {
    if (kind === 'cancel' && !this.canCancel()) return;
    if (kind === 'sendBack' && !this.canApprove()) return;
    if (kind === 'shortClose' && !this.canShortClose()) return;
    this.reason.set('');
    this.reasonAsk.set(kind);
    setTimeout(() => (this.host.nativeElement.querySelector('[name="actionReason"]') as HTMLElement | null)?.focus());
  }
  confirmReason(): void {
    const f = this.form();
    const kind = this.reasonAsk();
    const reason = this.reason().trim();
    if (!f || !kind || this.busy()) return;
    if (!reason) { this.toasts.flash('Type the reason.', 'error'); return; }
    const body = { version: f.version, reason };
    const call = kind === 'cancel' ? this.api.cancelOrder(f.voucherId, body) : kind === 'sendBack' ? this.api.sendBackOrder(f.voucherId, body) : this.api.shortCloseOrder(f.voucherId, body);
    this.act(call, 'Not saved.');
  }
  private act(call: ReturnType<FinanceService['approveOrder']>, failed: string): void {
    const f = this.form()!;
    this.busy.set(true);
    call.subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { const m = r.message || failed; if (/Reload to see the latest/.test(m)) this.conflict.set(m); this.toasts.flash(m, 'error'); return; }
        this.reasonAsk.set(null);
        this.toasts.flash(r.message || 'Saved.');
        this.loadList();
        this.loadOrder(f.voucherId);
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || failed, 'error'); },
    });
  }
  reasonTitle(): string {
    const no = this.form()?.voucherNo ?? '';
    return this.reasonAsk() === 'cancel' ? `Cancel ${no}?` : this.reasonAsk() === 'sendBack' ? `Send ${no} back?` : `Short-close ${no}?`;
  }
  reasonText(): string {
    return this.reasonAsk() === 'cancel' ? 'The number is kept and shown as cancelled. Nothing can be received against it. This cannot be undone.'
      : this.reasonAsk() === 'sendBack' ? 'The order stays waiting for approval; the person who raised it sees your reason and changes it.'
      : 'The pending quantity will not come. The order is then Closed; what was received stays. This cannot be undone.';
  }

  async onPrevious(): Promise<void> { const id = this.position().prev; if (id && (await this.confirmLeave())) this.open(id); }
  async onNext(): Promise<void> { const id = this.position().next; if (id && (await this.confirmLeave())) this.open(id); }
  async onFind(): Promise<void> {
    if (this.view() === 'form') { if (!(await this.confirmLeave())) return; this.open(null).then(() => this.focusFind()); return; }
    this.focusFind();
  }
  /** Opened from a report (&back=): Back goes there; else to the list. */
  readonly backTo = signal<FinanceBackTo | null>(null);
  /** The date a report asked a new order for (Alt+I). */
  private newDate: string | null = null;
  async backToList(): Promise<void> {
    if (!(await this.confirmLeave())) return;
    const b = this.backTo();
    if (b && this.view() === 'form') this.router.navigateByUrl(financeBackUrl(this.router, b, this.form()?.voucherId)); else this.open(null);
  }
  private async confirmLeave(): Promise<boolean> { return !this.dirty() || (await this.ask.confirm('Leave without saving the changes?')); }

  // ── print (Alt+P): framed by the tenant's letterhead ──

  onPrint(): void {
    if (this.view() === 'form' && this.form() && !this.isNew()) this.printer.print(this.orderPrint());
    else if (this.view() === 'list') this.printer.print(() => this.listPrint());
  }

  private orderPrint(): FinancePrintDoc {
    const f = this.form()!;
    const used = f.items.filter(itemUsed);
    const t = orderTotals(used);
    const blocks: FinancePrintDoc['blocks'] = [
      { kind: 'fields', fields: [['Number', f.voucherNo ?? ''], ['Date', dmy(f.voucherDate)], ['Supplier', f.partyName ?? ''], ['GSTIN', f.partyGstin ?? ''],
        ['Due by', dmy(f.dueDate)], ['Deliver to', f.godownName ?? ''], ['Quote ref', f.partyRefNo ?? ''], ['Payment terms', f.creditDays != null ? `${f.creditDays} days` : '']] },
      { kind: 'table', columns: [{ title: '#' }, { title: 'Item' }, { title: 'Qty', right: true }, { title: 'Unit' }, { title: 'Rate', right: true }, { title: 'Disc %', right: true },
          { title: 'GST', right: true }, { title: 'Amount', right: true }, { title: 'Due by' }],
        rows: [
          ...used.map((l, n) => ({ cells: [String(n + 1), [l.itemName ?? '', l.hsnCode ? `HSN ${l.hsnCode}` : ''].filter(Boolean).join(' · '), qtyText(l.qty), l.unitSymbol ?? '',
            money(l.rate), +l.discountPct ? String(+l.discountPct) : '', `${+l.gstRate}%`, money(l.amount), dmy(l.dueDate ?? f.dueDate)] })),
          { cls: 'total', cells: ['', 'Taxable ' + money(t.taxable) + ' · GST (estimate) ' + money(t.gst), '', '', '', '', '', money(t.value), ''] },
        ] },
    ];
    if (f.narration) blocks.push({ kind: 'fields', fields: [['Terms', f.narration]] });
    blocks.push({ kind: 'note', text: `Raised by ${f.createdByName ?? ''}${f.approvedByName ? '  ·  Approved by ' + f.approvedByName : ''}  ·  Authorised signatory ………………` });
    if (f.state === ORDER_STATE.cancelled) blocks.unshift({ kind: 'note', text: `CANCELLED · Reason: ${f.cancelReason ?? ''}` });
    if (f.state === ORDER_STATE.waiting) blocks.unshift({ kind: 'note', text: 'WAITING FOR APPROVAL: not an order yet.' });
    return { title: `Purchase Order · ${f.voucherNo ?? ''}`, subtitle: [dmy(f.voucherDate), stateName(f.state)].join(' · '), blocks };
  }

  private async listPrint(): Promise<FinancePrintDoc> {
    const rows = await this.allRows();
    return {
      title: 'Purchase Orders', subtitle: this.filterText(), landscape: true, blocks: [{
        kind: 'table',
        columns: [{ title: 'Date' }, { title: 'Number', mono: true }, { title: 'Supplier' }, { title: 'Due by' }, { title: 'Order value', right: true }, { title: 'Received' }, { title: 'Status' }],
        rows: rows.map(r => ({ cells: [dmy(r.voucherDate), r.voucherNo ?? '', r.partyName ?? '', dmy(r.nextDue ?? r.dueDate), money(r.amount), receivedText(r.received, r.ordered).text, stateName(r.state)] })),
      }],
    };
  }

  private loadHistory(id: number): void {
    this.api.orderHistory(id).subscribe(r => {
      const h = orderHistory(r.success && r.data ? r.data : []);
      this.historyChanges = h.changes;
      this.history.set(h.items);
    });
  }

  // ── keys ──

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented) return;
    if (this.reasonAsk()) { if (e.key === 'Escape') { e.preventDefault(); this.reasonAsk.set(null); } return; }
    const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
    if (this.view() === 'form' && e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'o' && this.canApprove()) { e.preventDefault(); this.approve(); return; }
    if (this.view() === 'form' && e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'g' && this.receivable()) { e.preventDefault(); this.receive(); return; }
    if (this.view() === 'form' && this.editing()) {
      if (plain && e.key === 'F2') { e.preventDefault(); this.focus('voucherDate'); return; }
      if (e.key === 'Escape' && this.pickAt() === null) { e.preventDefault(); this.onDiscard(); return; }
      return;
    }
    // opened from a report: Esc goes back to it
    if (this.view() === 'form' && this.backTo() && plain && e.key === 'Escape') { e.preventDefault(); this.backToList(); return; }
    if (this.view() !== 'list') return;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement | null)?.tagName ?? '');
    const inSearch = (e.target as HTMLElement | null)?.classList?.contains('find-box');
    if (typing && !inSearch) return;
    const n = this.rows().length;
    if (e.key === 'ArrowDown' && n) { e.preventDefault(); this.cursor.set(Math.min(n - 1, this.cursor() + 1)); }
    else if (e.key === 'ArrowUp' && n) { e.preventDefault(); this.cursor.set(Math.max(0, this.cursor() - 1)); }
    else if (e.key === 'Enter' && this.selectedRow()) { e.preventDefault(); this.open(this.selectedRow()!.voucherId); }
  }

  private focusFind(): void { setTimeout(() => (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus()); }
  private focus(name: string): void { setTimeout(() => (this.host.nativeElement.querySelector(`[name="${name}"]`) as HTMLElement | null)?.focus()); }
}
