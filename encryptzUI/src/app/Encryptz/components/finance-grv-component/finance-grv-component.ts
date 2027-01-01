import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Subject, debounceTime, firstValueFrom, forkJoin } from 'rxjs';
import { FinanceAuditDto, FinanceRights, GodownDto, LedgerPageDto, LedgerRowDto, VoucherNewDto, VoucherSeriesPickDto } from '../../Models/FinanceModels';
import { ItemListRow, ItemUnit } from '../../Models/ItemModels';
import { GRV_STATE, Grv, GrvCounts, GrvItem, GrvPage, GrvRow, OrderLine } from '../../Models/GrvModels';
import { ApiResponse } from '../../Models/ApiModels';
import { FinanceService } from '../../Services/finance-service';
import { softRefusal } from '../../Services/api-soft';
import { FinanceBackTo, financeBackTo, financeBackUrl, financeNewDate } from '../finance-shell-component/finance-back';
import { ToastService } from '../../Services/toast-service';
import { DialogService } from '../../Services/dialog-service';
import { TransactionMode, TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { FinanceHistoryComponent, HistoryChange } from '../finance-shell-component/finance-history';
import { FloatListDirective } from '../finance-shell-component/float-list.directive';
import { PickedLines } from '../finance-shell-component/picked-lines';
import { FinancePrintDoc, FinancePrintService } from '../finance-shell-component/finance-print';
import { exportExcel } from '../crm-reports-component/crm-export';
import { money } from '../finance-ledgers-component/finance-masters';
import { PERIODS, Period, dmy, isLockedDay, lockedMessage, periodRange, ymd } from '../finance-vouchers-component/voucher-rules';
import { qtyText } from '../finance-orders-component/order-rules';
import {
  GRV_CHIPS, MAX_GRV_LINES, applyValues, baseQty, blankGrvItem, grvHistory, grvItemUsed, grvProblem, grvStateClass, grvStateName, grvToSave, grvTotals,
  lineFromOrder, overPending,
} from './grv-rules';
import { godownOffered, usable } from '../finance-godown-transfer-component/godown-transfer-rules';

const PAGE = 100;

interface UnitPick { unitId: number; symbol: string; factor: number; }
/** What a line knows of its item: units, purchase rate, tracking and the stock now. */
interface ItemInfo {
  units: UnitPick[]; purchaseUnitId: number; purchaseRate: number | null; stock: number | null; unit: string;
  trackBatch: boolean; trackSerial: boolean; trackExpiry: boolean; maintainStock: boolean;
}

/**
 * Finance › Vouchers › Goods Received (approved mock docs/mockups/finance-goods-received.html, ProjectDB 95).
 * Goods that came in from a supplier, before or without the bill: saving brings the stock in (godown, batch, serial numbers)
 * through the stock engine; nothing is posted to the accounts. Lines are picked from the open lines of the supplier's approved
 * orders (Alt+O) or typed on their own. The purchase bill made from a GRV later does not bring the stock in again.
 * Keys: Alt+N new, Alt+E edit, Ctrl+A save, Esc discard, Alt+D cancel, Alt+P print, Alt+O order lines, Alt+S serial numbers,
 * PgUp/PgDn, Ctrl+F, F2 date.
 */
@Component({
  selector: 'app-finance-grv',
  standalone: true,
  imports: [FormsModule, TransactionToolbarComponent, FinanceHistoryComponent, FloatListDirective],
  templateUrl: './finance-grv-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', '../finance-vouchers-component/finance-voucher-component.scss',
    '../finance-orders-component/finance-order-component.scss', './finance-grv-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceGrvComponent {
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
  readonly stateName = grvStateName;
  readonly stateClass = grvStateClass;
  readonly chips = GRV_CHIPS;
  readonly periods = PERIODS;
  readonly S = GRV_STATE;
  readonly baseQty = baseQty;
  readonly typeName = 'Goods Received';
  readonly today = new Date();

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly rights = signal<FinanceRights>({ view: false, create: false, edit: false, delete: false });
  readonly enabled = signal(true);
  readonly lockedUpTo = signal<string | null>(null);
  readonly canAdd = computed(() => !!this.rights().create);
  readonly canChange = computed(() => !!this.rights().edit);
  readonly canVoid = computed(() => !!this.rights().delete);
  /** Create on Finance › Purchase: the Make bill button. */
  readonly canBill = signal(false);
  readonly info = signal<VoucherNewDto | null>(null);
  readonly suppliers = signal<LedgerRowDto[]>([]);
  readonly items = signal<ItemListRow[]>([]);
  readonly godowns = signal<GodownDto[]>([]);
  readonly itemInfo = signal<ReadonlyMap<number, ItemInfo>>(new Map());
  /** what each line held when its item was picked: the late defaults fill only what is unchanged */
  protected readonly picked = new PickedLines();
  /** The open lines of the supplier's approved orders. */
  readonly orderLines = signal<OrderLine[] | null>(null);

  // ── list ──
  readonly rows = signal<GrvRow[]>([]);
  readonly counts = signal<GrvCounts>({ notBilledCount: 0, billedCount: 0, allCount: 0 });
  readonly hasMore = signal(false);
  readonly listBusy = signal(false);
  readonly chip = signal(0);
  readonly showCancelled = signal(false);
  readonly search = signal('');
  readonly period = signal<Period>('fy');
  readonly range = signal({ from: ymd(new Date()), to: ymd(new Date()) });
  readonly cursor = signal(0);
  private searchTyped = new Subject<string>();
  readonly selectedRow = computed(() => this.rows()[this.cursor()] ?? null);

  // ── form ──
  readonly view = signal<'list' | 'form'>('list');
  readonly mode = signal<TransactionMode>('view');
  readonly form = signal<Grv | null>(null);
  private original = signal('');
  private rev = signal(0);
  private editNext = false;
  private openKey: string | null | undefined = undefined;
  private fromOrder: { party: number; order: number } | null = null;
  readonly cur = signal(0);
  readonly history = signal<FinanceAuditDto[] | null>(null);
  private historyChanges = new Map<number, HistoryChange[]>();
  readonly historyOf = (a: FinanceAuditDto) => this.historyChanges.get(a.auditId) ?? [];
  readonly conflict = signal('');
  readonly warnings = signal<string[]>([]);
  readonly cancelAsk = signal(false);
  readonly reason = signal('');
  /** The Alt+O picker of open order lines: the ticked order line ids. */
  readonly orderPick = signal(false);
  readonly ticked = signal<ReadonlySet<number>>(new Set());
  readonly serialText = signal('');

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
  readonly state = computed(() => { this.rev(); return this.form()?.state ?? GRV_STATE.notBilled; });
  readonly cancelled = computed(() => this.state() === GRV_STATE.cancelled);
  /** Billed (in part or whole) or cancelled: read only. */
  readonly finished = computed(() => !this.isNew() && this.state() !== GRV_STATE.notBilled);
  readonly lines = computed(() => { this.rev(); return [...(this.form()?.items ?? [])]; });
  readonly sum = computed(() => grvTotals(this.lines()));
  readonly dirty = computed(() => { this.rev(); const f = this.form(); return !!f && this.editing() && JSON.stringify(f) !== this.original(); });
  readonly series = computed<VoucherSeriesPickDto | null>(() => { this.rev(); return this.info()?.series.find(s => s.seriesId === this.form()?.seriesId) ?? null; });
  readonly branchGodowns = computed(() => this.godowns().filter(g => godownOffered(g, this.form()) && g.locationId === (this.form()?.locationId || this.info()?.locationId)));
  readonly branchName = computed(() => this.form()?.locationName || this.branchGodowns()[0]?.locationName || '');
  readonly supplier = computed(() => { this.rev(); const id = this.form()?.partyLedgerId; return id ? this.suppliers().find(s => s.ledgerId === id) ?? null : null; });
  /** The order lines not yet on this GRV, for the picker. */
  readonly freeOrderLines = computed(() => {
    this.rev();
    const on = new Set((this.form()?.items ?? []).map(i => i.sourceItemId).filter(Boolean));
    return (this.orderLines() ?? []).filter(o => !on.has(o.voucherItemId));
  });
  /** The supplier card: open orders and what is pending on them. */
  readonly supplierPanel = computed(() => {
    const l = this.orderLines();
    if (!l) return null;
    const orders = [...new Set(l.map(x => x.voucherNo ?? ''))];
    return { count: orders.length, names: orders.slice(0, 3).join(', ') + (orders.length > 3 ? '…' : ''), pending: l.reduce((s, x) => s + (+x.pending || 0), 0) };
  });
  /** The side card of the item on the line the cursor is on: stock now and after this GRV. */
  readonly itemPanel = computed(() => {
    this.rev();
    const all = this.lines();
    const l = all[this.cur()];
    if (!l?.itemId) return null;
    const i = this.itemInfo().get(l.itemId);
    const thisGrv = all.filter(x => x.itemId === l.itemId).reduce((s, x) => s + baseQty(x), 0);
    // a saved GRV is already in the stock: what it had comes off before this one goes on
    const saved = this.savedBase().get(l.itemId) ?? 0;
    const stock = i?.stock ?? null;
    return {
      line: this.cur() + 1, name: l.itemName ?? '', unit: i?.unit ?? l.unitSymbol ?? '', stock,
      after: stock === null ? null : stock - saved + thisGrv,
      pending: l.sourceItemId && l.pending != null ? Math.max(0, +l.pending - all.filter(x => x.sourceItemId === l.sourceItemId).reduce((s, x) => s + (+x.qty || 0), 0)) : null,
      orderNo: l.orderNo ?? null, showAfter: this.editing(),
    };
  });
  /** The base quantity per item of the GRV as saved (0 when new or cancelled). */
  readonly savedBase = signal<ReadonlyMap<number, number>>(new Map());
  readonly serialLine = computed(() => { this.rev(); const l = this.lines()[this.cur()]; return l?.itemId && l.trackSerial && (this.editing() || l.serials.length > 0) ? l : null; });

  // ── toolbar ──
  readonly toolbarMode = computed<TransactionMode>(() => this.view() === 'list' ? 'view' : this.mode() === 'new' ? 'edit' : this.mode());
  readonly label = computed(() => this.view() === 'list' ? this.typeName : this.isNew() ? 'New goods received' : this.form()?.voucherNo ?? this.typeName);
  readonly caption = computed(() => this.view() === 'list' ? 'Finance › Vouchers' : 'Finance › Vouchers › Goods Received');
  readonly locked = computed(() => !!this.form() && !this.isNew() && this.mode() === 'view' && isLockedDay(this.form()!.voucherDate, this.lockedUpTo()));
  private rowOpen(r: GrvRow | null): boolean { return !!r && r.state === GRV_STATE.notBilled && !isLockedDay(r.voucherDate, this.lockedUpTo()); }
  readonly canEdit = computed(() => this.canChange() && (this.view() === 'list'
    ? this.rowOpen(this.selectedRow())
    : this.mode() === 'view' && !!this.form() && !this.isNew() && !this.finished() && !this.locked()));
  readonly canSave = computed(() => this.view() === 'form' && this.editing() && (this.isNew() ? this.canAdd() : this.canChange()));
  readonly canCancel = computed(() => {
    if (!this.canVoid()) return false;
    if (this.view() === 'list') return this.rowOpen(this.selectedRow());
    return this.mode() === 'view' && !!this.form() && !this.isNew() && !this.finished() && !this.locked();
  });
  /** Make bill: a saved GRV with something not billed, and Create on Purchase. */
  readonly billable = computed(() => this.canBill() && this.view() === 'form' && this.mode() === 'view' && !!this.form() && !this.isNew()
    && (this.state() === GRV_STATE.notBilled || this.state() === GRV_STATE.partly));
  readonly position = computed(() => this.view() === 'list' || this.editing()
    ? { prev: null, next: null } : { prev: this.form()?.previousId ?? null, next: this.form()?.nextId ?? null });

  constructor() {
    this.searchTyped.pipe(debounceTime(250), takeUntilDestroyed(this.destroyRef)).subscribe(() => this.loadList());
    forkJoin({ me: this.api.me(), info: softRefusal(this.api.newGrv()) }).subscribe({
      next: r => {
        const rt = r.me.data?.goodsReceived;
        this.enabled.set(!!r.me.data?.enabled);
        this.lockedUpTo.set(r.me.data?.lockedUpTo ?? null);
        this.rights.set({ view: !!rt?.view, create: !!rt?.create, edit: !!rt?.edit, delete: !!rt?.delete });
        this.canBill.set(!!r.me.data?.purchase?.create);
        if (!rt?.view) { this.error.set('You do not have View on Finance › Goods Received. Ask the owner to tick it in Users & Roles.'); this.loading.set(false); return; }
        if (r.info.success && r.info.data) this.info.set(r.info.data);
        this.loading.set(false);
        this.loadMasters();
        this.loadList();
        this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(p => {
          const backTo = financeBackTo(p.get('back'), p.get('backName'));
          if (backTo) this.backTo.set(backTo);   // kept while the page moves between documents
          this.newDate = financeNewDate(p.get('date'));
          const party = Number(p.get('party')), order = Number(p.get('order'));
          this.fromOrder = party > 0 && order > 0 ? { party, order } : null;
          if (p.get('open') !== this.openKey) { this.openKey = p.get('open'); this.openFromRoute(this.openKey); }
        });
      },
      error: () => { this.error.set('Could not load Finance. Please try again.'); this.loading.set(false); },
    });
  }

  private async loadMasters(): Promise<void> {
    this.api.getGodowns().subscribe(r => { if (r.success && r.data) { this.godowns.set(r.data.godowns); this.defaultGodown(); } });
    this.api.itemList({ take: 5000 }).subscribe(r => { if (r.success && r.data) this.items.set(r.data.rows.filter(i => i.isActive && i.kind === 1)); });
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
  }
  /** A new GRV opened before the godowns came: the default godown of the branch. */
  private defaultGodown(): void {
    const f = this.form();
    if (f && this.isNew() && !f.godownId) {
      const g = this.branchGodownsOf(f.locationId ?? 0);
      f.godownId = (g.find(x => x.isDefault) ?? g[0])?.godownId ?? null;
      this.original.set(JSON.stringify(f));
      this.touch();
    }
  }

  // ── list ──

  private query(skip: number, take: number) {
    const { from, to } = periodRange(this.period(), new Date(), this.range());
    return { chip: this.chip(), showCancelled: this.showCancelled(), from: from || null, to: to || null, search: this.search().trim() || null, skip, take };
  }

  loadList(more = false): void {
    this.listBusy.set(true);
    this.api.listGrvs(this.query(more ? this.rows().length : 0, PAGE)).subscribe({
      next: r => {
        this.listBusy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the goods received.', 'error'); return; }
        this.rows.set(more ? [...this.rows(), ...r.data.rows] : r.data.rows);
        this.counts.set(r.data.counts);
        this.hasMore.set(r.data.hasMore);
        if (!more) this.cursor.set(0);
      },
      error: () => { this.listBusy.set(false); this.toasts.flash('Could not load the goods received.', 'error'); },
    });
  }

  onSearch(v: string): void { this.search.set(v); this.searchTyped.next(v); }
  setChip(c: number): void { this.chip.set(c); this.loadList(); }
  toggleCancelled(): void { this.showCancelled.set(!this.showCancelled()); this.loadList(); }
  setPeriod(p: Period): void { this.period.set(p); if (p !== 'range') this.loadList(); }
  setRange(part: 'from' | 'to', v: string): void { this.range.set({ ...this.range(), [part]: v }); if (this.range().from && this.range().to) this.loadList(); }
  pick(i: number): void { this.cursor.set(i); }
  open(id: number | 'new' | null, replaceUrl = false): Promise<boolean> {
    return this.router.navigate([], { relativeTo: this.route, queryParams: { open: id, party: null, order: null }, queryParamsHandling: 'merge', replaceUrl });
  }
  countOf(c: (typeof GRV_CHIPS)[number]): number { return this.counts()[c.count] ?? 0; }

  private async allRows(): Promise<GrvRow[]> {
    let rows: GrvRow[] = [];
    for (let i = 0; i < 50; i++) {
      const r: ApiResponse<GrvPage> = await firstValueFrom(this.api.listGrvs(this.query(rows.length, 1000)));
      if (!r.success || !r.data) throw new Error(r.message || 'Could not load the goods received.');
      rows = rows.concat(r.data.rows);
      if (!r.data.hasMore) break;
    }
    return rows;
  }
  private filterText(): string {
    const { from, to } = periodRange(this.period(), new Date(), this.range());
    const chip = GRV_CHIPS.find(c => c.id === this.chip())?.name ?? '';
    return [chip, this.showCancelled() ? 'with cancelled' : '', from && to ? `${dmy(from)} to ${dmy(to)}` : '', this.search().trim() ? `"${this.search().trim()}"` : ''].filter(Boolean).join(' · ');
  }

  async exportList(): Promise<void> {
    try {
      const rows = (await this.allRows()).map(r => ({
        date: dmy(r.voucherDate), number: r.voucherNo ?? '', supplier: r.partyName ?? '', challan: r.partyRefNo ?? '', orders: r.orders ?? '',
        qty: +r.qty, value: r.amount, status: grvStateName(r.state),
      }));
      await exportExcel({
        key: 'goods-received', title: this.typeName, filters: this.filterText(), companyName: '', rows, fileName: `Goods-Received-${ymd(new Date())}.xlsx`,
        columns: [{ key: 'date', title: 'Date' }, { key: 'number', title: 'Number' }, { key: 'supplier', title: 'Supplier' }, { key: 'challan', title: 'Challan' },
          { key: 'orders', title: 'Orders' }, { key: 'qty', title: 'Qty' }, { key: 'value', title: 'Value', kind: 'money' }, { key: 'status', title: 'Status' }],
      });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }

  // ── form ──

  private openFromRoute(id: string | null): void {
    this.conflict.set('');
    this.warnings.set([]);
    this.cancelAsk.set(false);
    this.orderPick.set(false);
    this.history.set(null);
    this.pickAt.set(null);
    if (!id) { this.view.set('list'); this.form.set(null); this.mode.set('view'); return; }
    this.view.set('form');
    if (id === 'new') { this.startNew(); return; }
    this.loadGrv(Number(id), this.editNext && this.canChange());
    this.editNext = false;
  }

  private startNew(): void {
    const info = this.info();
    const g = this.branchGodownsOf(info?.locationId ?? 0);
    const f: Grv = {
      voucherId: 0, locationId: info?.locationId, seriesId: info?.seriesId ?? null, voucherDate: this.takeNewDate() ?? ymd(info?.voucherDate ?? new Date()), amount: 0, status: 1,
      state: GRV_STATE.notBilled, partyLedgerId: null, godownId: (g.find(x => x.isDefault) ?? g[0])?.godownId ?? null, items: [blankGrvItem()],
    };
    this.orderLines.set(null);
    this.savedBase.set(new Map());
    this.setForm(f, 'new');
    this.original.set(JSON.stringify(f));
    const from = this.fromOrder;
    this.fromOrder = null;
    if (from) this.receiveOrder(from.party, from.order);
    else this.focus('party');
  }
  private branchGodownsOf(loc: number): GodownDto[] { return this.godowns().filter(g => usable(g) && g.locationId === loc); }

  /** Receive (from the purchase order page): the supplier and every open line of that order. */
  private receiveOrder(party: number, order: number): void {
    this.api.grvOrderLines(party).subscribe({
      next: r => {
        const f = this.form();
        if (!f || !this.isNew()) return;
        const lines = r.success && r.data ? r.data : [];
        this.orderLines.set(lines);
        const mine = lines.filter(x => x.voucherId === order);
        if (!mine.length) { this.toasts.flash('That order has nothing pending to receive.', 'error'); return; }
        f.partyLedgerId = party;
        f.partyName = mine[0].partyName;
        this.addOrderLines(mine);
        this.original.set('');
      },
      error: () => this.toasts.flash('Could not load the order lines.', 'error'),
    });
  }

  private loadGrv(id: number, edit = false): void {
    this.busy.set(true);
    this.api.getGrv(id).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'GRV not found.', 'error'); this.open(null); return; }
        const g = r.data;
        g.voucherDate = ymd(g.voucherDate);
        g.partyRefDate = g.partyRefDate ? ymd(g.partyRefDate) : null;
        g.items = (g.items ?? []).map(i => ({ ...i, godownId: i.godownId ?? null, qty: +i.qty, rate: +i.rate, discountPct: +i.discountPct, factor: +i.factor, amount: +i.amount, taxable: +i.taxable,
          expiryDate: i.expiryDate ? ymd(i.expiryDate) : null, pending: i.pending == null ? null : +i.pending, billed: +(i.billed ?? 0), serials: i.serials ?? [] }));
        const saved = new Map<number, number>();
        if (g.state !== GRV_STATE.cancelled) g.items.forEach(i => saved.set(i.itemId, (saved.get(i.itemId) ?? 0) + baseQty(i)));
        this.savedBase.set(saved);
        this.setForm(g, edit && g.state === GRV_STATE.notBilled ? 'edit' : 'view');
        const at = this.rows().findIndex(x => x.voucherId === id);
        if (at >= 0) this.cursor.set(at);
        this.loadHistory(id);
        this.loadOrderLines();
        g.items.forEach(i => this.loadItemInfo(i.itemId));
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not load the GRV.', 'error'); },
    });
  }

  private setForm(f: Grv, mode: TransactionMode): void {
    this.form.set(f);
    this.mode.set(mode);
    this.original.set(JSON.stringify(f));
    this.cur.set(0);
    this.serialText.set('');
    if (mode !== 'view' && !f.items.some(i => !grvItemUsed(i))) f.items.push(blankGrvItem());
    this.touch();
  }

  touch(): void { this.rev.update(v => v + 1); }
  setSeries(id: number): void { const f = this.form(); if (f) { f.seriesId = id; this.touch(); } }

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

  /** Lines picked from another supplier's orders go when the supplier changes. */
  readonly hasOrderLines = computed(() => { this.rev(); return (this.form()?.items ?? []).some(i => !!i.sourceItemId); });

  async pickSupplier(l: LedgerRowDto | undefined): Promise<void> {
    const f = this.form();
    if (!f || !l) return;
    this.pickAt.set(null);
    if (f.partyLedgerId === l.ledgerId) return;
    if (f.items.some(i => i.sourceItemId) && !(await this.ask.confirm('The lines picked from the orders of the other supplier will be removed. Change the supplier?'))) return;
    f.items = f.items.filter(i => !i.sourceItemId);
    if (!f.items.some(i => !grvItemUsed(i))) f.items.push(blankGrvItem());
    f.partyLedgerId = l.ledgerId;
    f.partyName = l.name;
    f.partyGstin = l.gstin ?? null;
    this.touch();
    this.loadOrderLines(true);
    this.focus('partyRefNo');
  }

  private loadOrderLines(offer = false): void {
    const id = this.form()?.partyLedgerId;
    this.orderLines.set(null);
    if (!id) return;
    this.api.grvOrderLines(id).subscribe({
      next: r => {
        if (this.form()?.partyLedgerId !== id) return;
        this.orderLines.set(r.success && r.data ? r.data : []);
        if (offer && this.editing() && this.freeOrderLines().length) this.openOrderPick();
      },
      error: () => this.orderLines.set([]),
    });
  }

  pickItem(i: number, row: ItemListRow | undefined): void {
    const f = this.form();
    if (!f || !row) return;
    const l = f.items[i];
    l.itemId = row.itemId;
    l.itemName = row.name;
    l.itemCode = row.code;
    l.unitId = row.baseUnitId;
    l.unitSymbol = row.unitSymbol;
    l.factor = 1;
    l.sourceItemId = null; l.orderId = null; l.orderNo = null; l.pending = null;
    l.serials = []; l.batchNo = null; l.expiryDate = null;
    if (!l.qty) l.qty = 1;
    this.pickAt.set(null);
    this.ensureBlank();
    this.cur.set(i);
    applyValues(f.items);
    this.touch();
    this.picked.mark(l);
    this.loadItemInfo(row.itemId, i);
    this.focus('qty' + i);
  }
  private ensureBlank(): void {
    const f = this.form();
    if (f && f.items.length < MAX_GRV_LINES && (!f.items.length || grvItemUsed(f.items[f.items.length - 1]))) f.items.push(blankGrvItem());
  }

  /** The item's units, purchase rate, tracking and stock (once per item); with a line, its unit and rate are filled. */
  private loadItemInfo(itemId: number, line?: number): void {
    if (!itemId) return;
    const known = this.itemInfo().get(itemId);
    if (known) { this.applyInfo(itemId, known, line); return; }
    forkJoin({ d: this.api.itemGet(itemId), s: this.api.itemStock(itemId) }).subscribe({
      next: ({ d, s }) => {
        const it = d.data?.item;
        if (!it) return;
        const base: UnitPick = { unitId: it.baseUnitId, symbol: it.unitSymbol ?? '', factor: 1 };
        const units = [base, ...(it.units ?? []).filter(u => u.unitId !== it.baseUnitId).map((u: ItemUnit) => ({ unitId: u.unitId, symbol: u.unitSymbol ?? '', factor: +u.factor }))];
        const pu = (it.units ?? []).find(u => u.isPurchaseDefault);
        const info: ItemInfo = {
          units, purchaseUnitId: pu?.unitId ?? it.baseUnitId, purchaseRate: it.purchaseRate, stock: s.success && s.data ? +s.data.total : null, unit: it.unitSymbol ?? '',
          trackBatch: !!it.trackBatch, trackSerial: !!it.trackSerial, trackExpiry: !!it.trackExpiry, maintainStock: !!it.maintainStock,
        };
        const m = new Map(this.itemInfo()); m.set(itemId, info); this.itemInfo.set(m);
        this.applyInfo(itemId, info, line);
      },
      error: () => {},
    });
  }
  /** The tracking flags on every line of the item; a new typed line also gets the purchase unit and rate. */
  private applyInfo(itemId: number, info: ItemInfo, line?: number): void {
    const f = this.form();
    if (!f) return;
    const keep = !this.dirty();
    for (const l of f.items.filter(x => x.itemId === itemId)) {
      l.trackBatch = info.trackBatch; l.trackSerial = info.trackSerial; l.trackExpiry = info.trackExpiry; l.maintainStock = info.maintainStock;
    }
    const l = line === undefined ? null : f.items[line];
    if (l && this.editing() && !l.sourceItemId) {
      const may = this.picked.take(l, itemId);
      const u = info.units.find(x => x.unitId === info.purchaseUnitId) ?? info.units[0];
      if (u && may.unit) { l.unitId = u.unitId; l.unitSymbol = u.symbol; l.factor = u.factor; }
      if (may.rate && info.purchaseRate) l.rate = +(+info.purchaseRate * (+l.factor || 1)).toFixed(2);
      applyValues(f.items);
    }
    if (keep && this.mode() === 'view') this.original.set(JSON.stringify(f));
    this.touch();
  }
  unitsOf(l: GrvItem): UnitPick[] {
    return this.itemInfo().get(l.itemId)?.units ?? (l.unitId ? [{ unitId: l.unitId, symbol: l.unitSymbol ?? '', factor: +l.factor || 1 }] : []);
  }
  setUnit(i: number, unitId: number): void {
    const l = this.form()?.items[i];
    const u = l ? this.unitsOf(l).find(x => x.unitId === unitId) : null;
    if (!l || !u) return;
    l.unitId = u.unitId; l.unitSymbol = u.symbol; l.factor = u.factor;
    this.lineChanged();
  }
  lineChanged(): void { const f = this.form(); if (f) applyValues(f.items); this.touch(); }
  removeLine(i: number): void {
    const f = this.form();
    if (!f) return;
    f.items.splice(i, 1);
    if (!f.items.length || grvItemUsed(f.items[f.items.length - 1])) f.items.push(blankGrvItem());
    this.cur.set(Math.min(this.cur(), f.items.length - 1));
    this.touch();
  }
  focusLine(i: number): void { if (this.cur() !== i) { this.cur.set(i); this.serialText.set(''); } }
  over(l: GrvItem): boolean { return overPending(l, this.lines()); }
  godownName(id: number | null | undefined): string { return this.godowns().find(g => g.godownId === id)?.name ?? ''; }

  // ── Alt+O: the open order lines of the supplier ──

  openOrderPick(): void {
    const f = this.form();
    if (!f || !this.editing()) return;
    if (!f.partyLedgerId) { this.toasts.flash('Choose the supplier first: its open order lines show here.', 'error'); this.focus('party'); return; }
    if (this.orderLines() === null) { this.loadOrderLines(true); return; }
    this.ticked.set(new Set(this.freeOrderLines().map(o => o.voucherItemId)));
    this.orderPick.set(true);
  }
  tick(id: number): void { const s = new Set(this.ticked()); if (s.has(id)) s.delete(id); else s.add(id); this.ticked.set(s); }
  addTicked(): void {
    const picked = this.freeOrderLines().filter(o => this.ticked().has(o.voucherItemId));
    this.orderPick.set(false);
    if (picked.length) this.addOrderLines(picked);
  }
  private addOrderLines(picked: OrderLine[]): void {
    const f = this.form();
    if (!f) return;
    f.items = f.items.filter(grvItemUsed);
    const g = f.godownId;
    for (const o of picked) {
      if (f.items.length >= MAX_GRV_LINES) break;
      const l = lineFromOrder(o);
      if (o.godownId && o.godownId !== g && this.branchGodowns().some(x => x.godownId === o.godownId)) l.godownId = o.godownId;
      f.items.push(l);
    }
    this.ensureBlank();
    this.touch();
    picked.forEach(o => this.loadItemInfo(o.itemId));
    const first = f.items.findIndex(x => x.sourceItemId === picked[0]?.voucherItemId);
    if (first >= 0) { this.cur.set(first); this.focus('qty' + first); }
  }

  // ── Alt+S: the serial numbers of the line ──

  addSerial(): void {
    const l = this.serialLine();
    const v = this.serialText().trim();
    if (!l || !v || !this.editing()) return;
    if (l.serials.some(s => s.toUpperCase() === v.toUpperCase())) { this.toasts.flash(`Serial number ${v} is typed twice.`, 'error'); return; }
    if (l.serials.length >= baseQty(l)) { this.toasts.flash(`${l.itemName} needs ${qtyText(baseQty(l))}: raise the quantity first.`, 'error'); return; }
    l.serials = [...l.serials, v];
    this.serialText.set('');
    this.touch();
  }
  removeSerial(k: number): void { const l = this.serialLine(); if (l && this.editing()) { l.serials = l.serials.filter((_, n) => n !== k); this.touch(); } }
  serialKey(e: KeyboardEvent): void { if (e.key === 'Enter') { e.preventDefault(); this.addSerial(); } }
  private focusSerials(): void {
    const at = this.lines().findIndex((l, n) => n >= this.cur() && l.trackSerial && l.serials.length !== baseQty(l));
    const n = at >= 0 ? at : this.lines().findIndex(l => l.trackSerial);
    if (n < 0) { this.toasts.flash('No line here takes serial numbers.', 'error'); return; }
    this.cur.set(n);
    this.focus('serialNo');
  }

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
    if (!f.items.some(i => !grvItemUsed(i))) f.items.push(blankGrvItem());
    this.original.set(JSON.stringify(f));
    this.touch();
  }

  /** A new document given up: back to the report it was asked from, else the list. */
  private leaveNew(): void { const b = this.backTo(); if (b) this.router.navigateByUrl(b.url); else this.open(null); }
  async onDiscard(): Promise<void> {
    this.conflict.set('');
    if (!(await this.confirmLeave())) return;
    if (this.mode() === 'new') { this.leaveNew(); return; }
    const f = this.form();
    if (f) this.loadGrv(f.voucherId);
  }

  onSave(): void {
    const f = this.form();
    if (!f || !this.canSave() || this.busy()) return;
    if (!this.enabled()) { this.toasts.flash('Finance is not switched on for this tenant yet.', 'error'); return; }
    if (this.isNew() && this.series()?.method === 3 && !(f.manualNo ?? '').trim()) { this.toasts.flash('Enter the GRV number: this series is numbered by hand.', 'error'); this.focus('manualNo'); return; }
    if (isLockedDay(f.voucherDate, this.lockedUpTo())) { this.toasts.flash(lockedMessage(this.lockedUpTo()!), 'error'); this.focus('voucherDate'); return; }
    const p = grvProblem(f, ymd(new Date()));
    if (p) { this.toasts.flash(p, 'error'); return; }
    this.busy.set(true);
    this.conflict.set('');
    this.api.saveGrv(grvToSave(f)).subscribe({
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
        const w = r.data.warnings ?? [];
        this.itemInfo.set(new Map());   // the stock moved
        this.loadList();
        this.api.newGrv().subscribe(x => { if (x.success && x.data) this.info.set(x.data); });
        if (f.voucherId === id) this.loadGrv(id);
        else this.open(id, true);
        setTimeout(() => this.warnings.set(w), 50);
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not saved.', 'error'); },
    });
  }

  reload(): void { const id = this.form()?.voucherId; this.conflict.set(''); if (id) this.loadGrv(id, true); }

  onCancelDoc(): void {
    if (!this.canCancel()) return;
    if (this.view() === 'list') { const r = this.selectedRow(); if (r) this.open(r.voucherId).then(() => setTimeout(() => this.askCancel(), 300)); return; }
    this.askCancel();
  }
  private askCancel(): void {
    if (!this.canCancel()) return;
    this.reason.set('');
    this.cancelAsk.set(true);
    setTimeout(() => (this.host.nativeElement.querySelector('[name="actionReason"]') as HTMLElement | null)?.focus());
  }
  confirmCancel(): void {
    const f = this.form();
    const reason = this.reason().trim();
    if (!f || this.busy()) return;
    if (!reason) { this.toasts.flash('Type the reason.', 'error'); return; }
    this.busy.set(true);
    this.api.cancelGrv(f.voucherId, { version: f.version, reason }).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { const m = r.message || 'Not cancelled.'; if (/Reload to see the latest/.test(m)) this.conflict.set(m); this.toasts.flash(m, 'error'); return; }
        this.cancelAsk.set(false);
        this.toasts.flash(r.message || 'Cancelled.');
        this.itemInfo.set(new Map());
        this.loadList();
        this.loadGrv(f.voucherId);
        const w = r.data?.warnings ?? [];
        setTimeout(() => this.warnings.set(w), 50);
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not cancelled.', 'error'); },
    });
  }

  async onPrevious(): Promise<void> { const id = this.position().prev; if (id && (await this.confirmLeave())) this.open(id); }
  async onNext(): Promise<void> { const id = this.position().next; if (id && (await this.confirmLeave())) this.open(id); }
  async onFind(): Promise<void> {
    if (this.view() === 'form') { if (!(await this.confirmLeave())) return; this.open(null).then(() => this.focusFind()); return; }
    this.focusFind();
  }
  /** Opened from a report (&back=): Back goes there; else to the list. */
  readonly backTo = signal<FinanceBackTo | null>(null);
  /** The date a report asked a new document for (F8 / F9, Alt+I). */
  private newDate: string | null = null;
  private takeNewDate(): string | null { const d = this.newDate; this.newDate = null; return d; }
  async backToList(): Promise<void> {
    if (!(await this.confirmLeave())) return;
    const b = this.backTo();
    if (b && this.view() === 'form') this.router.navigateByUrl(financeBackUrl(this.router, b, this.form()?.voucherId)); else this.open(null);
  }
  private async confirmLeave(): Promise<boolean> { return !this.dirty() || (await this.ask.confirm('Leave without saving the changes?')); }

  /** Make bill (Alt+B): a new purchase with the supplier and every line of this GRV not billed. */
  makeBill(): void {
    const f = this.form();
    if (!f || !this.billable()) return;
    this.router.navigate(['/finance/vouchers/purchase'], { queryParams: { open: 'new', party: f.partyLedgerId, grv: f.voucherId } });
  }
  openBill(id: number): void { this.router.navigate(['/finance/vouchers/purchase'], { queryParams: { open: id } }); }

  // ── print (Alt+P): framed by the tenant's letterhead ──

  onPrint(): void {
    if (this.view() === 'form' && this.form() && !this.isNew()) this.printer.print(this.grvPrint());
    else if (this.view() === 'list') this.printer.print(() => this.listPrint());
  }

  private grvPrint(): FinancePrintDoc {
    const f = this.form()!;
    const used = f.items.filter(grvItemUsed);
    const t = grvTotals(used);
    const blocks: FinancePrintDoc['blocks'] = [
      { kind: 'fields', fields: [['Number', f.voucherNo ?? ''], ['Date', dmy(f.voucherDate)], ['Supplier', f.partyName ?? ''], ['GSTIN', f.partyGstin ?? ''],
        ['Challan / DC', [f.partyRefNo, f.partyRefDate ? dmy(f.partyRefDate) : ''].filter(Boolean).join(' · ')], ['Received into', f.godownName ?? ''],
        ['Vehicle / LR', f.reference ?? ''], ['Received by', f.createdByName ?? '']] },
      { kind: 'table', columns: [{ title: '#' }, { title: 'Item' }, { title: 'Order' }, { title: 'Received', right: true }, { title: 'Unit' }, { title: 'Godown' },
          { title: 'Batch / serial numbers' }, { title: 'Rate', right: true }, { title: 'Value', right: true }],
        rows: [
          ...used.map((l, n) => ({ cells: [String(n + 1), [l.itemName ?? '', l.itemCode ?? ''].filter(Boolean).join(' · '), l.orderNo ?? '', qtyText(l.qty), l.unitSymbol ?? '',
            l.godownName || this.godownName(l.godownId) || f.godownName || '',
            [l.batchNo ? 'Batch ' + l.batchNo + (l.expiryDate ? ' exp ' + dmy(l.expiryDate) : '') : '', l.serials.join(', ')].filter(Boolean).join(' · '),
            money(l.rate), money(l.amount)] })),
          { cls: 'total', cells: ['', `${t.lines} lines · quantity ${qtyText(t.qty)}`, '', '', '', '', '', '', money(t.value)] },
        ] },
    ];
    if (f.narration) blocks.push({ kind: 'fields', fields: [['Remarks', f.narration]] });
    blocks.push({ kind: 'note', text: 'Value at the order / purchase rate, before tax. Received by ………………  ·  Checked by ………………' });
    if (f.state === GRV_STATE.cancelled) blocks.unshift({ kind: 'note', text: `CANCELLED · Reason: ${f.cancelReason ?? ''}` });
    return { title: `Goods Received · ${f.voucherNo ?? ''}`, subtitle: [dmy(f.voucherDate), grvStateName(f.state)].join(' · '), blocks };
  }

  private async listPrint(): Promise<FinancePrintDoc> {
    const rows = await this.allRows();
    return {
      title: 'Goods Received', subtitle: this.filterText(), landscape: true, blocks: [{
        kind: 'table',
        columns: [{ title: 'Date' }, { title: 'Number', mono: true }, { title: 'Supplier' }, { title: 'Challan' }, { title: 'Orders' }, { title: 'Qty', right: true },
          { title: 'Value', right: true }, { title: 'Status' }],
        rows: rows.map(r => ({ cells: [dmy(r.voucherDate), r.voucherNo ?? '', r.partyName ?? '', r.partyRefNo ?? '', r.orders ?? '', qtyText(r.qty), money(r.amount), grvStateName(r.state)] })),
      }],
    };
  }

  private loadHistory(id: number): void {
    this.api.grvHistory(id).subscribe(r => {
      const h = grvHistory(r.success && r.data ? r.data : []);
      this.historyChanges = h.changes;
      this.history.set(h.items);
    });
  }

  // ── keys ──

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented) return;
    if (this.cancelAsk()) { if (e.key === 'Escape') { e.preventDefault(); this.cancelAsk.set(false); } return; }
    if (this.orderPick()) {
      if (e.key === 'Escape') { e.preventDefault(); this.orderPick.set(false); }
      else if (e.key === 'Enter') { e.preventDefault(); this.addTicked(); }
      return;
    }
    const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
    if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'b' && this.billable()) { e.preventDefault(); this.makeBill(); return; }
    if (this.view() === 'form' && this.editing()) {
      if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'o') { e.preventDefault(); this.openOrderPick(); return; }
      if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 's') { e.preventDefault(); this.focusSerials(); return; }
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
