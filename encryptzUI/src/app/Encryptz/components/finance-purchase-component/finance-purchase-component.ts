import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { FinanceBackTo, financeBackTo, financeBackUrl, financeNewDate } from '../finance-shell-component/finance-back';
import { Subject, debounceTime, firstValueFrom, forkJoin } from 'rxjs';
import { FinanceAuditDto, FinanceRights, GodownDto, LedgerPageDto, LedgerRowDto, VoucherNewDto, VoucherSeriesPickDto } from '../../Models/FinanceModels';
import { ItemListRow, ItemUnit } from '../../Models/ItemModels';
import { GstRateLine, Purchase, PurchaseCharge, PurchaseComputed, PurchaseItem, PurchaseOpenLine, PurchasePage, PurchasePosting, PurchaseRow } from '../../Models/PurchaseModels';
import { SalesProjectPick } from '../../Models/SalesInvoiceModels';
import { ApiResponse } from '../../Models/ApiModels';
import { FinanceService } from '../../Services/finance-service';
import { softRefusal } from '../../Services/api-soft';
import { ToastService } from '../../Services/toast-service';
import { DialogService } from '../../Services/dialog-service';
import { TransactionMode, TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { FinanceHistoryComponent, HistoryChange } from '../finance-shell-component/finance-history';
import { FloatListDirective } from '../finance-shell-component/float-list.directive';
import { FinanceGstRateComponent } from '../finance-shell-component/finance-gst-rate';
import { hasRates, keepRate, clearRate, needsRate, rateNote } from '../finance-shell-component/gst-rate';
import { phoneWidth } from '../finance-shell-component/finance-phone';
import { PickedLines } from '../finance-shell-component/picked-lines';
import { FinancePrintDoc, FinancePrintService } from '../finance-shell-component/finance-print';
import { exportExcel } from '../crm-reports-component/crm-export';
import { money } from '../finance-ledgers-component/finance-masters';
import { PERIODS, Period, dmy, isLockedDay, lockedMessage, periodRange, ymd } from '../finance-vouchers-component/voucher-rules';
import { qtyText } from '../finance-orders-component/order-rules';
import {
  KIND_GRV, MAX_CHARGES, MAX_PURCHASE_LINES, applyComputed, baseQty, billDifference, blankPurchaseItem, fromGrv, lineFromOpen, lineTax, lineValue, overOpen,
  purchaseHistory, purchaseItemUsed, purchaseProblem, purchaseToSave,
} from './purchase-rules';
import { godownOffered, usable } from '../finance-godown-transfer-component/godown-transfer-rules';

import { APPROVAL_STATE, ApprovalRow } from '../../Models/ApprovalModels';
import { FinanceApprovalStripComponent } from '../finance-approvals-component/finance-approval-strip';

const PAGE = 100;

interface UnitPick { unitId: number; symbol: string; factor: number; }
interface ItemInfo {
  units: UnitPick[]; purchaseUnitId: number; purchaseRate: number | null; stock: number | null; unit: string;
  trackBatch: boolean; trackSerial: boolean; trackExpiry: boolean; maintainStock: boolean; kind: number;
}

/**
 * Finance › Vouchers › Purchase (approved mock docs/mockups/finance-purchase.html, ProjectDB 96).
 * A supplier's bill: the header names the supplier and their bill number and date; each line is an item with godown, quantity,
 * free quantity, rate, discount and GST (worked out by the server's GST engine); charges (freight, packing) are ledgers shared over
 * the items by value. Lines are typed, or picked (Alt+O) from goods received not billed (the stock came in on the GRV) or from open
 * order lines (the stock comes in now). On save the supplier gets a bill to pay, the purchase and input GST ledgers are debited.
 * Keys: Alt+N new, Alt+E edit, Ctrl+A save, Esc discard, Alt+D cancel, Alt+P print, Alt+O GRV / order lines, Alt+H charge,
 * Alt+S serial numbers, Alt+V postings, PgUp/PgDn, Ctrl+F, F2 date.
 */
@Component({
  selector: 'app-finance-purchase',
  standalone: true,
  imports: [FormsModule, TransactionToolbarComponent, FinanceHistoryComponent, FloatListDirective, FinanceGstRateComponent, NgTemplateOutlet, FinanceApprovalStripComponent],
  templateUrl: './finance-purchase-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', '../finance-vouchers-component/finance-voucher-component.scss',
    '../finance-orders-component/finance-order-component.scss', '../finance-grv-component/finance-grv-component.scss', '../finance-shell-component/finance-phone-lines.scss', './finance-purchase-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinancePurchaseComponent {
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
  readonly periods = PERIODS;
  readonly baseQty = baseQty;
  readonly hasRates = hasRates;
  readonly needsRate = needsRate;
  readonly rateNote = rateNote;
  readonly phone = phoneWidth();
  readonly fromGrv = fromGrv;
  readonly lineTax = lineTax;
  readonly KIND_GRV = KIND_GRV;
  readonly Math = Math;
  readonly isGrvLine = (o: PurchaseOpenLine) => o.kind === KIND_GRV;
  readonly typeName = 'Purchase';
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
  /** Create on Finance › Purchase Return: the Return goods button. */
  readonly canReturn = signal(false);
  readonly info = signal<VoucherNewDto | null>(null);
  readonly suppliers = signal<LedgerRowDto[]>([]);
  /** Expense ledgers: the purchase ledger of the items and the charges. */
  readonly costLedgers = signal<LedgerRowDto[]>([]);
  readonly items = signal<ItemListRow[]>([]);
  readonly godowns = signal<GodownDto[]>([]);
  readonly projects = signal<SalesProjectPick[]>([]);
  /** The open projects; a closed one already on the bill stays in the list. */
  readonly projectList = computed(() => {
    this.rev();
    const f = this.form(), all = [...this.projects()];
    if (f?.finProjectId && !all.some(p => p.finProjectId === f.finProjectId)) all.push({ finProjectId: f.finProjectId, name: f.projectName ?? 'Project', costCentre: null, customerLedgerId: null });
    return all;
  });
  readonly itemInfo = signal<ReadonlyMap<number, ItemInfo>>(new Map());
  /** what each line held when its item was picked: the late defaults fill only what is unchanged */
  protected readonly picked = new PickedLines();
  /** Goods received not billed and open order lines of the supplier. */
  readonly openLines = signal<PurchaseOpenLine[] | null>(null);

  // ── list ──
  readonly rows = signal<PurchaseRow[]>([]);
  readonly allCount = signal(0);
  readonly listTotal = signal(0);
  readonly hasMore = signal(false);
  readonly listBusy = signal(false);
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
  readonly form = signal<Purchase | null>(null);
  private original = signal('');
  private rev = signal(0);
  private editNext = false;
  private openKey: string | null | undefined = undefined;
  private fromGrvNote: { party: number; grv: number } | null = null;
  readonly cur = signal(0);
  readonly history = signal<FinanceAuditDto[] | null>(null);
  private historyChanges = new Map<number, HistoryChange[]>();
  readonly historyOf = (a: FinanceAuditDto) => this.historyChanges.get(a.auditId) ?? [];
  readonly conflict = signal('');
  readonly warnings = signal<string[]>([]);
  readonly cancelAsk = signal(false);
  readonly reason = signal('');
  readonly openPick = signal(false);
  readonly ticked = signal<ReadonlySet<number>>(new Set());
  readonly serialText = signal('');
  readonly showPostings = signal(false);
  /** The total printed on the supplier's bill, typed to check against the voucher. */
  readonly billTotal = signal<number | null>(null);
  /** The server's working of the bill (debounced on every change). */
  readonly worked = signal<PurchaseComputed | null>(null);
  readonly computing = signal(false);
  private recalcAsked = new Subject<void>();

  // ── pickers: supplier (-1), the item of line i, the ledger of charge c (1000 + c) ──
  readonly pickAt = signal<number | null>(null);
  readonly pickText = signal('');
  readonly pickCursor = signal(0);
  private words = () => this.pickText().trim().toLowerCase().split(/\s+/).filter(Boolean);
  readonly supplierMatches = computed(() => {
    const w = this.words(), all = this.suppliers();
    return (w.length ? all.filter(l => { const t = `${l.name} ${l.alias ?? ''} ${l.gstin ?? ''} ${l.mobile ?? ''}`.toLowerCase(); return w.every(x => t.includes(x)); }) : all).slice(0, 40);
  });
  readonly itemMatches = computed(() => {
    const w = this.words(), all = this.items();
    return (w.length ? all.filter(i => { const t = `${i.name} ${i.code ?? ''} ${i.barcode ?? ''} ${i.groupName ?? ''}`.toLowerCase(); return w.every(x => t.includes(x)); }) : all).slice(0, 40);
  });
  readonly ledgerMatches = computed(() => {
    const w = this.words(), all = this.costLedgers();
    return (w.length ? all.filter(l => { const t = `${l.name} ${l.alias ?? ''} ${l.groupName}`.toLowerCase(); return w.every(x => t.includes(x)); }) : all).slice(0, 40);
  });

  readonly editing = computed(() => this.mode() !== 'view');
  /** ?approval=12: a bill (or a change of one) that waits for approval and is not in the books. */
  readonly waiting = signal<ApprovalRow | null>(null);
  readonly isNew = computed(() => (this.form()?.voucherId ?? 0) === 0 && !(this.waiting() && this.mode() === 'view'));
  readonly cancelled = computed(() => { this.rev(); return this.form()?.status === 3; });
  readonly settled = computed(() => { this.rev(); return +(this.form()?.settled ?? 0); });
  /** The purchase returns of this bill: it is not changed or cancelled while there are any. */
  readonly returns = computed(() => { this.rev(); return this.form()?.returns ?? []; });
  readonly returnsText = computed(() => this.returns().map(r => r.voucherNo).join(', '));
  readonly lines = computed(() => { this.rev(); return [...(this.form()?.items ?? [])]; });
  readonly charges = computed(() => { this.rev(); return [...(this.form()?.charges ?? [])]; });
  readonly dirty = computed(() => { this.rev(); const f = this.form(); return !!f && this.editing() && JSON.stringify(f) !== this.original(); });
  readonly series = computed<VoucherSeriesPickDto | null>(() => { this.rev(); return this.info()?.series.find(s => s.seriesId === this.form()?.seriesId) ?? null; });
  readonly branchGodowns = computed(() => this.godowns().filter(g => godownOffered(g, this.form()) && g.locationId === (this.form()?.locationId || this.info()?.locationId)));
  readonly branchName = computed(() => this.form()?.locationName || this.branchGodowns()[0]?.locationName || '');
  readonly supplier = computed(() => { this.rev(); const id = this.form()?.partyLedgerId; return id ? this.suppliers().find(s => s.ledgerId === id) ?? null : null; });
  /** The GRV / order lines not yet on this bill, for the picker. */
  readonly freeOpenLines = computed(() => {
    this.rev();
    const on = new Set((this.form()?.items ?? []).map(i => i.sourceItemId).filter(Boolean));
    return (this.openLines() ?? []).filter(o => !on.has(o.voucherItemId) && +o.openQty > 0);
  });
  readonly sources = computed(() => { this.rev(); return [...new Set((this.form()?.items ?? []).map(i => i.sourceNo).filter(Boolean))].join(' + '); });
  /** The totals: the server's working when there is one, else the typed line values. */
  readonly sum = computed(() => {
    this.rev();
    const c = this.worked();
    if (c) return { ...c, lines: this.lines().filter(purchaseItemUsed).length };
    const used = this.lines().filter(purchaseItemUsed);
    const gross = used.reduce((s, i) => s + lineValue(i.qty, i.rate, 0), 0);
    const taxable = used.reduce((s, i) => s + lineValue(i.qty, i.rate, i.discountPct), 0);
    const ch = this.charges().reduce((s, x) => s + (+x.amount || 0), 0);
    return { lines: used.length, gross, discount: gross - taxable, charges: ch, taxable: taxable + ch, cgst: 0, sgst: 0, igst: 0, cess: 0, reverseChargeTax: 0, roundOff: 0,
      items: [], total: taxable + ch, taxMode: '', placeOfSupply: null, interState: false, dueDate: null, hsn: [], postings: [], warnings: [], problems: [] } as PurchaseComputed & { lines: number };
  });
  readonly total = computed(() => this.editing() || !this.form() ? this.sum().total : +this.form()!.amount);
  readonly difference = computed(() => billDifference(this.billTotal(), this.total()));
  readonly postings = computed<PurchasePosting[]>(() => {
    this.rev();
    const f = this.form();
    if (f && !this.editing() && f.postings?.length) return f.postings;
    return this.worked()?.postings ?? [];
  });
  readonly hsn = computed(() => this.worked()?.hsn ?? this.form()?.hsn ?? []);
  readonly itemPanel = computed(() => {
    this.rev();
    const all = this.lines();
    const l = all[this.cur()];
    if (!l?.itemId) return null;
    const i = this.itemInfo().get(l.itemId);
    const stock = i?.stock ?? null;
    const comes = all.filter(x => x.itemId === l.itemId && !fromGrv(x)).reduce((s, x) => s + baseQty(x), 0) - (this.savedBase().get(l.itemId) ?? 0);
    return {
      line: this.cur() + 1, name: l.itemName ?? '', unit: i?.unit ?? l.unitSymbol ?? '', stock, keeps: i?.maintainStock !== false && (i?.kind ?? l.itemKind ?? 1) === 1,
      after: stock === null ? null : stock + comes, grv: fromGrv(l) ? l.sourceNo : null, showAfter: this.editing(),
    };
  });
  /** The base quantity per item this bill brought in as saved (GRV lines bring none). */
  readonly savedBase = signal<ReadonlyMap<number, number>>(new Map());
  readonly serialLine = computed(() => {
    this.rev();
    const l = this.lines()[this.cur()];
    return l?.itemId && l.trackSerial && l.maintainStock !== false && (fromGrv(l) ? l.serials.length > 0 : (this.editing() || l.serials.length > 0)) ? l : null;
  });

  // ── toolbar ──
  readonly toolbarMode = computed<TransactionMode>(() => this.view() === 'list' ? 'view' : this.mode() === 'new' ? 'edit' : this.mode());
  readonly label = computed(() => this.view() === 'list' ? this.typeName : this.waiting() ? (this.form()?.voucherNo ? `Change of ${this.form()!.voucherNo}` : this.typeName) : this.isNew() ? 'New purchase' : this.form()?.voucherNo ?? this.typeName);
  readonly caption = computed(() => this.view() === 'list' ? 'Finance › Vouchers' : 'Finance › Vouchers › Purchase');
  readonly locked = computed(() => !!this.form() && !this.waiting() && !this.isNew() && this.mode() === 'view' && isLockedDay(this.form()!.voucherDate, this.lockedUpTo()));
  private rowOpen(r: PurchaseRow | null): boolean { return !!r && r.status !== 3 && !isLockedDay(r.voucherDate, this.lockedUpTo()); }
  readonly canEdit = computed(() => this.view() === 'form' && this.waiting() ? this.canCorrect() : this.canChange() && (this.view() === 'list'
    ? this.rowOpen(this.selectedRow())
    : this.mode() === 'view' && !!this.form() && !this.isNew() && !this.cancelled() && !this.locked() && !this.returns().length));
  /** What waits is corrected by the person who entered it. */
  private canCorrect(): boolean {
    const w = this.waiting();
    return !!w && this.mode() === 'view' && w.isMine && (w.state === APPROVAL_STATE.waiting || w.state === APPROVAL_STATE.sentBack) && (w.isChange ? this.canChange() : this.canAdd());
  }
  readonly canSave = computed(() => this.view() === 'form' && this.editing() && (this.isNew() ? this.canAdd() : this.canChange()));
  readonly canCancel = computed(() => {
    if (!this.canVoid()) return false;
    if (this.view() === 'list') return this.rowOpen(this.selectedRow());
    return this.mode() === 'view' && !!this.form() && !this.waiting() && !this.isNew() && !this.cancelled() && !this.locked() && !this.settled() && !this.returns().length;
  });
  readonly canReturnGoods = computed(() => this.canReturn() && this.view() === 'form' && this.mode() === 'view' && !!this.form() && !this.waiting() && !this.isNew() && !this.cancelled());
  readonly position = computed(() => this.view() === 'list' || this.editing()
    ? { prev: null, next: null } : { prev: this.form()?.previousId ?? null, next: this.form()?.nextId ?? null });

  constructor() {
    this.searchTyped.pipe(debounceTime(250), takeUntilDestroyed(this.destroyRef)).subscribe(() => this.loadList());
    this.recalcAsked.pipe(debounceTime(350), takeUntilDestroyed(this.destroyRef)).subscribe(() => this.compute());
    forkJoin({ me: this.api.me(), info: softRefusal(this.api.newPurchase()) }).subscribe({
      next: r => {
        const rt = r.me.data?.purchase;
        this.enabled.set(!!r.me.data?.enabled);
        this.lockedUpTo.set(r.me.data?.lockedUpTo ?? null);
        this.rights.set({ view: !!rt?.view, create: !!rt?.create, edit: !!rt?.edit, delete: !!rt?.delete });
        this.canReturn.set(!!r.me.data?.purchaseReturn?.create);
        if (!rt?.view) { this.error.set('You do not have View on Finance › Purchase. Ask the owner to tick it in Users & Roles.'); this.loading.set(false); return; }
        if (r.info.success && r.info.data) this.info.set(r.info.data);
        this.loading.set(false);
        this.loadMasters();
        this.loadList();
        this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(p => {
          const backTo = financeBackTo(p.get('back'), p.get('backName'));
          if (backTo) this.backTo.set(backTo);   // kept while the page moves between documents
          this.newDate = financeNewDate(p.get('date'));
          this.newRef = p.get('ref') ? { no: p.get('ref')!.slice(0, 40), date: financeNewDate(p.get('refDate')) } : null;
          const party = Number(p.get('party')), grv = Number(p.get('grv'));
          this.fromGrvNote = party > 0 && grv > 0 ? { party, grv } : null;
          this.newParty = party > 0 && !grv ? party : 0;
          const wait = Number(p.get('approval')), key = p.get('open') ?? (wait > 0 ? 'approval' + wait : null);
          if (p.get('edit') === '1' && wait > 0) this.editNext = true;
          if (key !== this.openKey) { this.openKey = key; this.openFromRoute(key); }
        });
      },
      error: () => { this.error.set('Could not load Finance. Please try again.'); this.loading.set(false); },
    });
  }

  private async loadMasters(): Promise<void> {
    this.api.purchaseProjects().subscribe({ next: r => { if (r.success && r.data) this.projects.set(r.data); }, error: () => { } });
    this.api.getGodowns().subscribe(r => { if (r.success && r.data) { this.godowns.set(r.data.godowns); this.defaultGodown(); } });
    this.api.itemList({ take: 5000 }).subscribe(r => { if (r.success && r.data) this.items.set(r.data.rows.filter(i => i.isActive)); });
    await this.loadLedgers();
  }
  /** Suppliers (with their balance) and the expense ledgers; again after a save or cancel for the balance. */
  private async loadLedgers(): Promise<void> {
    let all: LedgerRowDto[] = [];
    let after: string | null = null;
    for (let i = 0; i < 20; i++) {
      const r: ApiResponse<LedgerPageDto> | null = await firstValueFrom(this.api.listLedgers({ take: 1000, afterName: after })).catch(() => null);
      if (!r?.success || !r.data) break;
      all = all.concat(r.data.rows);
      if (!r.data.hasMore || !r.data.rows.length) break;
      after = r.data.rows[r.data.rows.length - 1].name;
    }
    this.suppliers.set(all.filter(l => l.isActive && l.ledgerKind === 1));
    this.costLedgers.set(all.filter(l => l.isActive && !(l.ledgerKind >= 1 && l.ledgerKind <= 4) && l.nature === 4));
    // Make bill may have filled the supplier before the ledgers came
    const f = this.form();
    const s = f?.partyLedgerId && !f.partyName ? this.suppliers().find(x => x.ledgerId === f.partyLedgerId) : null;
    if (f && s) {
      const keep = !this.dirty();
      f.partyName = s.name; f.partyGstin = s.gstin ?? null;
      if (keep) this.original.set(JSON.stringify(f));
    }
    this.touch();
  }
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
    return { showCancelled: this.showCancelled(), from: from || null, to: to || null, search: this.search().trim() || null, skip, take };
  }

  loadList(more = false): void {
    this.listBusy.set(true);
    this.api.listPurchases(this.query(more ? this.rows().length : 0, PAGE)).subscribe({
      next: r => {
        this.listBusy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the purchases.', 'error'); return; }
        this.rows.set(more ? [...this.rows(), ...r.data.rows] : r.data.rows);
        this.allCount.set(r.data.allCount);
        this.listTotal.set(+r.data.total);
        this.hasMore.set(r.data.hasMore);
        if (!more) this.cursor.set(0);
      },
      error: () => { this.listBusy.set(false); this.toasts.flash('Could not load the purchases.', 'error'); },
    });
  }

  onSearch(v: string): void { this.search.set(v); this.searchTyped.next(v); }
  toggleCancelled(): void { this.showCancelled.set(!this.showCancelled()); this.loadList(); }
  setPeriod(p: Period): void { this.period.set(p); if (p !== 'range') this.loadList(); }
  setRange(part: 'from' | 'to', v: string): void { this.range.set({ ...this.range(), [part]: v }); if (this.range().from && this.range().to) this.loadList(); }
  pick(i: number): void { this.cursor.set(i); }
  open(id: number | 'new' | null, replaceUrl = false): Promise<boolean> {
    return this.router.navigate([], { relativeTo: this.route, queryParams: { open: id, approval: null, party: null, grv: null, ref: null, refDate: null }, queryParamsHandling: 'merge', replaceUrl });
  }
  private openWaiting(id: number): Promise<boolean> {
    return this.router.navigate([], { relativeTo: this.route, queryParams: { open: null, approval: id, edit: null, party: null, grv: null, ref: null, refDate: null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  private async allRows(): Promise<PurchaseRow[]> {
    let rows: PurchaseRow[] = [];
    for (let i = 0; i < 50; i++) {
      const r: ApiResponse<PurchasePage> = await firstValueFrom(this.api.listPurchases(this.query(rows.length, 1000)));
      if (!r.success || !r.data) throw new Error(r.message || 'Could not load the purchases.');
      rows = rows.concat(r.data.rows);
      if (!r.data.hasMore) break;
    }
    return rows;
  }
  private filterText(): string {
    const { from, to } = periodRange(this.period(), new Date(), this.range());
    return [this.showCancelled() ? 'with cancelled' : '', from && to ? `${dmy(from)} to ${dmy(to)}` : '', this.search().trim() ? `"${this.search().trim()}"` : ''].filter(Boolean).join(' · ');
  }
  billText(r: { partyRefNo?: string | null; partyRefDate?: string | null }): string { return [r.partyRefNo, r.partyRefDate ? dmy(r.partyRefDate) : ''].filter(Boolean).join(' · '); }

  async exportList(): Promise<void> {
    try {
      const rows = (await this.allRows()).map(r => ({
        date: dmy(r.voucherDate), number: r.voucherNo ?? '', supplier: r.partyName ?? '', bill: this.billText(r), from: r.sources ?? '',
        taxable: +r.taxable, gst: +r.gst, amount: +r.amount, status: r.status === 3 ? 'Cancelled' : r.isReverseCharge ? 'Reverse charge' : 'Saved',
      }));
      await exportExcel({
        key: 'purchases', title: 'Purchases', filters: this.filterText(), companyName: '', rows, fileName: `Purchases-${ymd(new Date())}.xlsx`,
        columns: [{ key: 'date', title: 'Date' }, { key: 'number', title: 'Number' }, { key: 'supplier', title: 'Supplier' }, { key: 'bill', title: 'Bill no · date' },
          { key: 'from', title: 'From' }, { key: 'taxable', title: 'Taxable', kind: 'money' }, { key: 'gst', title: 'GST', kind: 'money' },
          { key: 'amount', title: 'Bill amount', kind: 'money' }, { key: 'status', title: 'Status' }],
      });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }

  // ── form ──

  private openFromRoute(id: string | null): void {
    this.conflict.set('');
    this.warnings.set([]);
    this.cancelAsk.set(false);
    this.openPick.set(false);
    this.showPostings.set(false);
    this.history.set(null);
    this.waiting.set(null);
    this.pickAt.set(null);
    this.billTotal.set(null);
    this.worked.set(null);
    if (!id) { this.view.set('list'); this.form.set(null); this.mode.set('view'); return; }
    this.view.set('form');
    if (id === 'new') { this.startNew(); return; }
    if (id.startsWith('approval')) this.loadWaiting(Number(id.slice(8)), this.editNext);
    else this.loadPurchase(Number(id), this.editNext && this.canChange());
    this.editNext = false;
  }

  private startNew(): void {
    const info = this.info();
    const g = this.branchGodownsOf(info?.locationId ?? 0);
    const f: Purchase = {
      voucherId: 0, locationId: info?.locationId, seriesId: info?.seriesId ?? null, voucherDate: this.takeNewDate() ?? ymd(info?.voucherDate ?? new Date()), amount: 0, status: 1,
      partyLedgerId: null, partyRefNo: this.newRef?.no ?? null, partyRefDate: this.newRef?.date ?? null, dueDate: null, finProjectId: null, isReverseCharge: false, itemLedgerId: null,
      godownId: (g.find(x => x.isDefault) ?? g[0])?.godownId ?? null, items: [blankPurchaseItem()], charges: [],
    };
    this.openLines.set(null);
    this.savedBase.set(new Map());
    this.worked.set(null);
    this.billTotal.set(null);
    this.setForm(f, 'new');
    this.original.set(JSON.stringify(f));
    this.newRef = null;
    const from = this.fromGrvNote;
    this.fromGrvNote = null;
    if (from) this.billGrv(from.party, from.grv);
    else if (this.newParty) this.startWith(this.newParty);
    else this.focus('party');
  }
  /** The supplier's bill number and date, from GSTR-2B Reconciliation. */
  private newRef: { no: string; date: string | null } | null = null;
  /** The supplier a report asked a new bill for (F9 in the ledger report). */
  private newParty = 0;
  private startWith(party: number): void {
    const f = this.form();
    this.newParty = 0;
    if (!f) return;
    const s = this.suppliers().find(x => x.ledgerId === party);
    f.partyLedgerId = party;
    f.partyName = s?.name ?? null;   // filled by loadLedgers when the ledgers come later
    f.partyGstin = s?.gstin ?? null;
    this.original.set(JSON.stringify(f));
    this.touch();
    this.focus('partyRefNo');
  }
  private branchGodownsOf(loc: number): GodownDto[] { return this.godowns().filter(g => usable(g) && g.locationId === loc); }

  /** Make bill (from the GRV page): the supplier and every line of that GRV not billed. */
  private billGrv(party: number, grv: number): void {
    this.api.purchaseOpenLines(party, 0).subscribe({
      next: r => {
        const f = this.form();
        if (!f || !this.isNew()) return;
        const lines = r.success && r.data ? r.data : [];
        this.openLines.set(lines);
        const mine = lines.filter(x => x.kind === KIND_GRV && x.voucherId === grv && +x.openQty > 0);
        if (!mine.length) { this.toasts.flash('That GRV has nothing left to bill.', 'error'); return; }
        f.partyLedgerId = party;
        const s = this.suppliers().find(x => x.ledgerId === party);
        f.partyName = s?.name ?? f.partyName ?? null;
        f.partyGstin = s?.gstin ?? null;
        this.addOpenLines(mine);
        this.original.set('');
        this.focus('partyRefNo');
      },
      error: () => this.toasts.flash('Could not load the goods received.', 'error'),
    });
  }

  private loadPurchase(id: number, edit = false): void {
    this.busy.set(true);
    this.api.getPurchase(id).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Purchase not found.', 'error'); this.open(null); return; }
        this.show(r.data, edit);
        const at = this.rows().findIndex(x => x.voucherId === id);
        if (at >= 0) this.cursor.set(at);
        this.loadHistory(id);
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not load the purchase.', 'error'); },
    });
  }

  /** What waits for approval, as it was typed; the person who entered it can correct it. */
  private loadWaiting(id: number, edit = false): void {
    this.busy.set(true);
    this.api.approval('R', id).subscribe({
      next: r => {
        this.busy.set(false);
        const row = r.data?.row, p = r.data?.voucher as Purchase | undefined;
        if (!r.success || !row || !p || row.voucherTypeId !== 2 || row.state === APPROVAL_STATE.withdrawn) { this.toasts.flash(r.message || 'Not found.', 'error'); this.open(null, true); return; }
        // approved in the meantime: it is in the books
        if (row.state === APPROVAL_STATE.approved) { this.open(row.voucherId ?? null, true); return; }
        p.approvalId = row.id;
        p.approvalVersion = row.version;
        this.waiting.set(row);
        this.mode.set('view');
        this.show(p, edit && this.canCorrect());
        if (p.voucherId) this.loadHistory(p.voucherId); else this.history.set([]);
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not load the purchase.', 'error'); },
    });
  }

  private show(p: Purchase, edit: boolean): void {
    p.voucherDate = ymd(p.voucherDate);
    p.partyRefDate = p.partyRefDate ? ymd(p.partyRefDate) : null;
    p.dueDate = p.dueDate ? ymd(p.dueDate) : null;
    p.items = (p.items ?? []).map(i => ({ ...i, godownId: i.godownId && (i.godownId !== p.godownId || fromGrv(i)) ? i.godownId : null, qty: +i.qty, freeQty: +(i.freeQty ?? 0), rate: +i.rate, discountPct: +i.discountPct, factor: +i.factor,
      amount: +i.amount, taxable: +i.taxable, expiryDate: i.expiryDate ? ymd(i.expiryDate) : null, openQty: i.openQty == null ? null : +i.openQty, serials: i.serials ?? [] }));
    p.items.forEach(keepRate);
    p.charges = (p.charges ?? []).map(c => ({ ...c, amount: +c.amount }));
    // what waits has brought nothing in; of a change, what the books have is asked for
    this.savedBase.set(p.status === 3 || this.waiting() ? new Map() : this.baseOf(p.items));
    if (this.waiting() && p.voucherId) this.api.getPurchase(p.voucherId).subscribe({ next: r => { if (r.success && r.data && this.form() === p) this.savedBase.set(this.baseOf(r.data.items ?? [])); }, error: () => undefined });
    this.worked.set(null);
    this.setForm(p, edit && p.status !== 3 ? 'edit' : 'view');
    this.loadOpenLines();
    p.items.forEach(i => this.loadItemInfo(i.itemId));
    this.recalc();
  }

  private baseOf(items: PurchaseItem[]): Map<number, number> {
    const saved = new Map<number, number>();
    items.filter(i => !fromGrv(i)).forEach(i => saved.set(i.itemId, (saved.get(i.itemId) ?? 0) + baseQty(i)));
    return saved;
  }

  private setForm(f: Purchase, mode: TransactionMode): void {
    this.form.set(f);
    this.mode.set(mode);
    this.original.set(JSON.stringify(f));
    this.cur.set(0);
    this.serialText.set('');
    if (mode !== 'view' && !f.items.some(i => !purchaseItemUsed(i))) f.items.push(blankPurchaseItem());
    this.touch();
  }

  touch(): void { this.rev.update(v => v + 1); }
  /** A figure changed: show it now and ask the server for the tax (debounced). */
  changed(): void { this.touch(); this.recalc(); }
  /** A change is waiting for the server's working (the debounce has not run it yet). */
  private calcDue = false;
  private recalc(): void { this.calcDue = true; this.recalcAsked.next(); }
  setSeries(id: number): void { const f = this.form(); if (f) { f.seriesId = id; this.touch(); } }

  /** Asks the server for the tax and the totals; resolves when the answer is in. */
  private compute(): Promise<void> {
    this.calcDue = false;
    const f = this.form();
    if (!f || !f.partyLedgerId || !f.items.some(i => i.itemId > 0 && +i.qty > 0)) { this.worked.set(null); this.touch(); return Promise.resolve(); }
    const body = purchaseToSave(f);
    body.items = body.items.filter(i => i.itemId > 0);
    this.computing.set(true);
    return new Promise(done => this.api.computePurchase(body).subscribe({
      next: r => {
        this.computing.set(false);
        if (this.form() === f) {
          if (!r.success || !r.data) this.worked.set(null);
          else {
            this.worked.set(r.data);
            // the server's figures are no change of the person's
            const same = !this.dirty();
            if (this.editing()) { applyComputed(f.items.filter(i => i.itemId > 0), r.data); if (same) this.original.set(JSON.stringify(f)); }
          }
          this.touch();
        }
        done();
      },
      error: () => { this.computing.set(false); this.worked.set(null); this.touch(); done(); },
    }));
  }

  // ── pickers ──

  openPickAt(at: number, text: string): void { this.pickAt.set(at); this.pickText.set(text ?? ''); this.pickCursor.set(0); }
  closePick(): void { setTimeout(() => this.pickAt.set(null), 150); }
  onPickText(at: number, v: string): void { this.pickAt.set(at); this.pickText.set(v); this.pickCursor.set(0); }
  pickKey(at: number, e: KeyboardEvent): void {
    const n = at < 0 ? this.supplierMatches().length : at >= 1000 ? this.ledgerMatches().length : this.itemMatches().length;
    if (e.key === 'ArrowDown') { e.preventDefault(); this.pickCursor.set(Math.min(n - 1, this.pickCursor() + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); this.pickCursor.set(Math.max(0, this.pickCursor() - 1)); }
    else if (e.key === 'Enter' && n) {
      e.preventDefault();
      if (at < 0) this.pickSupplier(this.supplierMatches()[this.pickCursor()]);
      else if (at >= 1000) this.pickChargeLedger(at - 1000, this.ledgerMatches()[this.pickCursor()]);
      else this.pickItem(at, this.itemMatches()[this.pickCursor()]);
    } else if (e.key === 'Escape' && this.pickAt() !== null) { e.preventDefault(); e.stopPropagation(); this.pickAt.set(null); }
  }

  async pickSupplier(l: LedgerRowDto | undefined): Promise<void> {
    const f = this.form();
    if (!f || !l) return;
    this.pickAt.set(null);
    if (f.partyLedgerId === l.ledgerId) return;
    if (f.items.some(i => i.sourceItemId) && !(await this.ask.confirm('The lines picked from the other supplier\'s goods received and orders will be removed. Change the supplier?'))) return;
    f.items = f.items.filter(i => !i.sourceItemId);
    if (!f.items.some(i => !purchaseItemUsed(i))) f.items.push(blankPurchaseItem());
    f.partyLedgerId = l.ledgerId;
    f.partyName = l.name;
    f.partyGstin = l.gstin ?? null;
    f.dueDate = null;
    this.changed();
    this.loadOpenLines(true);
    this.focus('partyRefNo');
  }

  private loadOpenLines(offer = false): void {
    const f = this.form();
    const id = f?.partyLedgerId;
    this.openLines.set(null);
    if (!id) return;
    this.api.purchaseOpenLines(id, f?.voucherId ?? 0).subscribe({
      next: r => {
        if (this.form()?.partyLedgerId !== id) return;
        this.openLines.set(r.success && r.data ? r.data : []);
        if (offer && this.editing() && this.freeOpenLines().length) this.showOpenPick();
      },
      error: () => this.openLines.set([]),
    });
  }

  pickItem(i: number, row: ItemListRow | undefined): void {
    const f = this.form();
    if (!f || !row) return;
    const l = f.items[i];
    l.itemId = row.itemId;
    l.itemName = row.name;
    l.itemCode = row.code;
    l.itemKind = row.kind;
    l.hsnCode = row.hsnCode;
    clearRate(l);
    l.unitId = row.baseUnitId;
    l.unitSymbol = row.unitSymbol;
    l.factor = 1;
    l.sourceItemId = null; l.sourceId = null; l.sourceNo = null; l.sourceType = null; l.openQty = null;
    l.serials = []; l.batchNo = null; l.expiryDate = null;
    if (row.kind !== 1) l.freeQty = 0;
    if (!l.qty) l.qty = 1;
    this.pickAt.set(null);
    this.ensureBlank();
    this.cur.set(i);
    this.changed();
    this.picked.mark(l);
    this.loadItemInfo(row.itemId, i);
    this.focus('qty' + i);
  }
  private ensureBlank(): void {
    const f = this.form();
    if (f && f.items.length < MAX_PURCHASE_LINES && (!f.items.length || purchaseItemUsed(f.items[f.items.length - 1]))) f.items.push(blankPurchaseItem());
  }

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
          trackBatch: !!it.trackBatch, trackSerial: !!it.trackSerial, trackExpiry: !!it.trackExpiry, maintainStock: !!it.maintainStock, kind: +it.kind,
        };
        const m = new Map(this.itemInfo()); m.set(itemId, info); this.itemInfo.set(m);
        this.applyInfo(itemId, info, line);
      },
      error: () => {},
    });
  }
  private applyInfo(itemId: number, info: ItemInfo, line?: number): void {
    const f = this.form();
    if (!f) return;
    const keep = !this.dirty();
    for (const l of f.items.filter(x => x.itemId === itemId)) {
      l.trackBatch = info.trackBatch; l.trackSerial = info.trackSerial; l.trackExpiry = info.trackExpiry; l.maintainStock = info.maintainStock && info.kind === 1; l.itemKind = info.kind;
    }
    const l = line === undefined ? null : f.items[line];
    if (l && this.editing() && !l.sourceItemId) {
      const may = this.picked.take(l, itemId);
      const u = info.units.find(x => x.unitId === info.purchaseUnitId) ?? info.units[0];
      if (u && may.unit) { l.unitId = u.unitId; l.unitSymbol = u.symbol; l.factor = u.factor; }
      if (may.rate && info.purchaseRate) l.rate = +(+info.purchaseRate * (+l.factor || 1)).toFixed(2);
      this.recalc();
    }
    if (keep && this.mode() === 'view') this.original.set(JSON.stringify(f));
    this.touch();
  }
  unitsOf(l: PurchaseItem): UnitPick[] {
    return this.itemInfo().get(l.itemId)?.units ?? (l.unitId ? [{ unitId: l.unitId, symbol: l.unitSymbol ?? '', factor: +l.factor || 1 }] : []);
  }
  setUnit(i: number, unitId: number): void {
    const l = this.form()?.items[i];
    const u = l ? this.unitsOf(l).find(x => x.unitId === unitId) : null;
    if (!l || !u) return;
    l.unitId = u.unitId; l.unitSymbol = u.symbol; l.factor = u.factor;
    this.changed();
  }
  removeLine(i: number): void {
    const f = this.form();
    if (!f) return;
    f.items.splice(i, 1);
    if (!f.items.length || purchaseItemUsed(f.items[f.items.length - 1])) f.items.push(blankPurchaseItem());
    this.cur.set(Math.min(this.cur(), f.items.length - 1));
    this.changed();
  }
  /** The GST rate picked in the box of the line. */
  chooseRate(l: GstRateLine, rate: number): void { l.gstRateChoice = rate; l.gstRate = rate; l.gstRateKept = false; this.changed(); }
  /** The taxable value of a line; while its GST rate is not chosen, what was typed. */
  taxableText(l: PurchaseItem): string { return !needsRate(l) ? money(l.taxable) : money(lineValue(l.qty, l.rate, l.discountPct)); }
  /** Phone: opens the empty line at the end. */
  addLine(): void {
    const f = this.form();
    if (!f) return;
    this.ensureBlank();
    const at = f.items.findIndex(x => !x.itemId);
    if (at < 0) return;
    this.focusLine(at);
    this.touch();
    this.focus('item' + at);
  }
  focusLine(i: number): void { if (this.cur() !== i) { this.cur.set(i); this.serialText.set(''); } }
  over(l: PurchaseItem): boolean { return overOpen(l, this.lines()); }
  godownName(id: number | null | undefined): string { return this.godowns().find(g => g.godownId === id)?.name ?? ''; }
  isGoods(l: PurchaseItem): boolean { return (l.itemKind ?? 1) === 1; }
  /** With a project on the bill: which lines are its cost now, and which go into stock. */
  projectNote(l: PurchaseItem): string { return !this.form()?.finProjectId || !l.itemId ? '' : this.isGoods(l) && l.maintainStock !== false ? ' · into stock' : ' · to the project'; }
  srcClass(l: PurchaseItem): string { return fromGrv(l) ? 'src' : 'src po'; }
  /** The small line under a picked line: where it came from and what it does to the stock. */
  srcNote(l: PurchaseItem): string {
    if (fromGrv(l)) return `${qtyText(+(l.openQty ?? 0))} ${l.unitSymbol ?? ''} not billed on the GRV · stock already in`;
    if (l.sourceItemId) return `${qtyText(+(l.openQty ?? 0))} ${l.unitSymbol ?? ''} pending on the order · stock comes in with this bill`;
    return '';
  }

  // ── charges (Alt+H) ──

  addCharge(): void {
    const f = this.form();
    if (!f || !this.editing()) return;
    if (f.charges.length >= MAX_CHARGES) { this.toasts.flash(`A purchase has at most ${MAX_CHARGES} charges.`, 'error'); return; }
    f.charges.push({ ledgerId: 0, ledgerName: '', amount: null as unknown as number, addToCost: true });   // blank until typed
    this.touch();
    this.focus('charge' + (f.charges.length - 1));
  }
  pickChargeLedger(c: number, l: LedgerRowDto | undefined): void {
    const ch = this.form()?.charges[c];
    if (!ch || !l) return;
    ch.ledgerId = l.ledgerId;
    ch.ledgerName = l.name;
    this.pickAt.set(null);
    this.changed();
    this.focus('chargeAmt' + c);
  }
  removeCharge(c: number): void { const f = this.form(); if (f) { f.charges.splice(c, 1); this.changed(); } }
  chargeGroup(c: PurchaseCharge): string { return this.costLedgers().find(l => l.ledgerId === c.ledgerId)?.groupName ?? ''; }

  // ── Alt+O: goods received not billed and open order lines ──

  showOpenPick(): void {
    const f = this.form();
    if (!f || !this.editing()) return;
    if (!f.partyLedgerId) { this.toasts.flash('Choose the supplier first: its goods received and open orders show here.', 'error'); this.focus('party'); return; }
    if (this.openLines() === null) { this.loadOpenLines(true); return; }
    // goods received are ticked; order lines are offered but not ticked
    this.ticked.set(new Set(this.freeOpenLines().filter(o => o.kind === KIND_GRV).map(o => o.voucherItemId)));
    this.openPick.set(true);
  }
  tick(id: number): void { const s = new Set(this.ticked()); if (s.has(id)) s.delete(id); else s.add(id); this.ticked.set(s); }
  addTicked(): void {
    const picked = this.freeOpenLines().filter(o => this.ticked().has(o.voucherItemId));
    this.openPick.set(false);
    if (picked.length) this.addOpenLines(picked);
  }
  private addOpenLines(picked: PurchaseOpenLine[]): void {
    const f = this.form();
    if (!f) return;
    f.items = f.items.filter(purchaseItemUsed);
    for (const o of picked) {
      if (f.items.length >= MAX_PURCHASE_LINES) break;
      const l = lineFromOpen(o);
      if (o.kind !== KIND_GRV && o.godownId && o.godownId !== f.godownId && this.branchGodowns().some(x => x.godownId === o.godownId)) l.godownId = o.godownId;
      f.items.push(l);
    }
    this.ensureBlank();
    this.changed();
    picked.forEach(o => this.loadItemInfo(o.itemId));
    const first = f.items.findIndex(x => x.sourceItemId === picked[0]?.voucherItemId);
    if (first >= 0) { this.cur.set(first); this.focus('qty' + first); }
  }

  // ── Alt+S: serial numbers of a direct or order line ──

  addSerial(): void {
    const l = this.serialLine();
    const v = this.serialText().trim();
    if (!l || !v || !this.editing() || fromGrv(l)) return;
    if (l.serials.some(s => s.toUpperCase() === v.toUpperCase())) { this.toasts.flash(`Serial number ${v} is typed twice.`, 'error'); return; }
    if (l.serials.length >= baseQty(l)) { this.toasts.flash(`${l.itemName} needs ${qtyText(baseQty(l))}: raise the quantity first.`, 'error'); return; }
    l.serials = [...l.serials, v];
    this.serialText.set('');
    this.touch();
  }
  removeSerial(k: number): void { const l = this.serialLine(); if (l && this.editing() && !fromGrv(l)) { l.serials = l.serials.filter((_, n) => n !== k); this.touch(); } }
  serialKey(e: KeyboardEvent): void { if (e.key === 'Enter') { e.preventDefault(); this.addSerial(); } }
  focusSerials(): void {
    const need = (l: PurchaseItem) => l.trackSerial && !fromGrv(l) && l.maintainStock !== false;
    const at = this.lines().findIndex((l, n) => n >= this.cur() && need(l) && l.serials.length !== baseQty(l));
    const n = at >= 0 ? at : this.lines().findIndex(need);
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
    if (!f.items.some(i => !purchaseItemUsed(i))) f.items.push(blankPurchaseItem());
    this.original.set(JSON.stringify(f));
    this.changed();
  }

  /** A new document given up: back to the report it was asked from, else the list. */
  private leaveNew(): void { const b = this.backTo(); if (b) this.router.navigateByUrl(b.url); else this.open(null); }
  async onDiscard(): Promise<void> {
    this.conflict.set('');
    if (!(await this.confirmLeave())) return;
    if (this.mode() === 'new') { this.leaveNew(); return; }
    const f = this.form();
    const w = this.waiting();
    if (w) this.loadWaiting(w.id);
    else if (f) this.loadPurchase(f.voucherId);
  }

  /** totalChecked: the person said yes to a typed supplier's bill total that differs from the bill. */
  onSave(confirmDuplicate = false, totalChecked = false): void {
    const f = this.form();
    if (!f || !this.canSave() || this.busy()) return;
    if (!this.enabled()) { this.toasts.flash('Finance is not switched on for this tenant yet.', 'error'); return; }
    if (this.isNew() && this.series()?.method === 3 && !(f.manualNo ?? '').trim()) { this.toasts.flash('Enter the purchase number: this series is numbered by hand.', 'error'); this.focus('manualNo'); return; }
    if (isLockedDay(f.voucherDate, this.lockedUpTo())) { this.toasts.flash(lockedMessage(this.lockedUpTo()!), 'error'); this.focus('voucherDate'); return; }
    const p = purchaseProblem(f, ymd(new Date()));
    if (p) {
      this.toasts.flash(p, 'error');
      const at = f.items.findIndex(x => needsRate(x));
      if (at >= 0 && p.includes('choose the GST rate')) { this.cur.set(at); this.focus('gst' + at); }
      return;
    }
    // a typed bill total is checked against the bill as worked out after the last change, never a stale one
    if (!totalChecked && this.billTotal() !== null && (this.calcDue || this.computing())) {
      void this.compute().then(() => this.onSave(confirmDuplicate, false));
      return;
    }
    const d = this.difference();
    if (d && !totalChecked) {
      void this.ask.confirm(`The supplier's bill total you typed (${money(+this.billTotal()!)}) differs from this bill (${money(this.total())}) by ${money(Math.abs(d))}. Save anyway?`)
        .then(yes => { if (yes) this.onSave(confirmDuplicate, true); else this.focus('billTotal'); });
      return;
    }
    const body = purchaseToSave(f);
    body.confirmDuplicate = confirmDuplicate;
    this.busy.set(true);
    this.conflict.set('');
    this.api.savePurchase(body).subscribe({
      next: async r => {
        this.busy.set(false);
        if (r.data?.needsConfirm && !r.success) {
          if (await this.ask.confirm(r.message || 'This bill number is already entered. Save anyway?')) this.onSave(true, true);
          return;
        }
        if (!r.success || !r.data) {
          const m = r.message || 'Not saved.';
          if (/Reload to see the latest/.test(m)) this.conflict.set(m);
          this.toasts.flash(m, 'error');
          return;
        }
        this.toasts.flash(r.message || `${r.data.voucherNo} saved.`);
        const waits = r.data.approvalId;
        if (waits) {
          // not in the books: no number, no stock
          this.original.set(JSON.stringify(this.form()));
          const b = this.backTo();
          if (b && this.waiting()) this.router.navigateByUrl(b.url);
          else if (this.waiting()?.id === waits) this.loadWaiting(waits);
          else this.openWaiting(waits);
          return;
        }
        const id = r.data.voucherId;
        const w = [...(r.data.warnings ?? [])];
        this.itemInfo.set(new Map());
        this.loadList();
        this.loadLedgers();
        this.api.newPurchase().subscribe(x => { if (x.success && x.data) this.info.set(x.data); });
        if (f.voucherId === id) this.loadPurchase(id);
        else this.open(id, true);
        setTimeout(() => this.warnings.set(w), 50);
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not saved.', 'error'); },
    });
  }

  reload(): void { const id = this.form()?.voucherId; const w = this.waiting(); this.conflict.set(''); if (w) this.loadWaiting(w.id, true); else if (id) this.loadPurchase(id, true); }

  onCancelDoc(): void {
    if (!this.canCancel()) return;
    if (this.view() === 'list') { const r = this.selectedRow(); if (r) this.open(r.voucherId).then(() => setTimeout(() => this.askCancel(), 300)); return; }
    this.askCancel();
  }
  openReturn(id: number): void { this.router.navigate(['/finance/vouchers/purchase-return'], { queryParams: { open: id } }); }

  /** Return goods (Alt+U): a new purchase return with this supplier and every line of this bill that can still go back. */
  returnGoods(): void {
    const f = this.form();
    if (!f || !this.canReturnGoods()) return;
    this.router.navigate(['/finance/vouchers/purchase-return'], { queryParams: { open: 'new', party: f.partyLedgerId, bill: f.voucherId } });
  }

  private askCancel(): void {
    if (!this.canCancel()) {
      if (this.returns().length) this.toasts.flash(`${this.form()?.voucherNo} has returns (${this.returnsText()}): cancel the return first.`, 'error');
      else if (this.settled()) this.toasts.flash(`${this.form()?.billRef ?? 'This bill'} is settled by a payment. Cancel that first.`, 'error');
      return;
    }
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
    this.api.cancelPurchase(f.voucherId, { version: f.version, reason }).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { const m = r.message || 'Not cancelled.'; if (/Reload to see the latest/.test(m)) this.conflict.set(m); this.toasts.flash(m, 'error'); return; }
        this.cancelAsk.set(false);
        this.toasts.flash(r.message || 'Cancelled.');
        this.itemInfo.set(new Map());
        this.loadLedgers();
        this.loadList();
        this.loadPurchase(f.voucherId);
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

  // ── print (Alt+P): framed by the tenant's letterhead ──

  onPrint(): void {
    if (this.view() === 'form' && this.form() && !this.isNew()) this.printer.print(this.billPrint());
    else if (this.view() === 'list') this.printer.print(() => this.listPrint());
  }

  private billPrint(): FinancePrintDoc {
    const f = this.form()!;
    const used = f.items.filter(purchaseItemUsed);
    const s = this.sum();
    const blocks: FinancePrintDoc['blocks'] = [
      { kind: 'fields', fields: [['Number', f.voucherNo ?? (this.waiting() ? 'On approval' : '')], ['Date', dmy(f.voucherDate)], ['Supplier', f.partyName ?? ''], ['GSTIN', f.partyGstin ?? ''],
        ['Supplier bill', this.billText(f)], ['Due date', f.dueDate ? dmy(f.dueDate) : ''], ['Purchase ledger', f.itemLedgerName ?? ''], ...(f.projectName ? [['Project', f.projectName] as [string, string]] : []),
        ['Reverse charge', f.isReverseCharge ? 'Yes' : 'No'], ['Reference', f.reference ?? ''], ['Entered by', f.createdByName ?? '']] },
      { kind: 'table', columns: [{ title: '#' }, { title: 'Item' }, { title: 'From' }, { title: 'Qty', right: true }, { title: 'Free', right: true }, { title: 'Unit' },
          { title: 'Rate', right: true }, { title: 'Disc %', right: true }, { title: 'Taxable', right: true }, { title: 'GST', right: true }, { title: 'Amount', right: true }],
        rows: used.map((l, n) => ({ cells: [String(n + 1),
          [l.itemName ?? '', l.hsnCode ? 'HSN ' + l.hsnCode : '', l.batchNo ? 'batch ' + l.batchNo : '', l.serials.length ? l.serials.join(', ') : ''].filter(Boolean).join(' · '),
          l.sourceNo ?? '', qtyText(l.qty), l.freeQty ? qtyText(l.freeQty) : '', l.unitSymbol ?? '', money(l.rate), l.discountPct ? String(l.discountPct) : '',
          money(l.taxable), l.gstRate != null ? l.gstRate + '%' : '', money(l.amount)] })) },
    ];
    if (f.charges.length) blocks.push({ kind: 'table', columns: [{ title: 'Charge' }, { title: 'Amount', right: true }, { title: 'Added to the cost' }],
      rows: f.charges.map(c => ({ cells: [c.ledgerName ?? '', money(c.amount), c.addToCost ? 'Yes' : 'No'] })) });
    const tot: [string, string][] = [['Taxable', money(s.taxable)]];
    if (s.cgst) tot.push(['CGST', money(s.cgst)], ['SGST', money(s.sgst)]);
    if (s.igst) tot.push(['IGST', money(s.igst)]);
    if (s.cess) tot.push(['Cess', money(s.cess)]);
    if (s.reverseChargeTax) tot.push(['GST on reverse charge (the branch pays)', money(s.reverseChargeTax)]);
    if (s.roundOff) tot.push(['Round off', money(s.roundOff)]);
    tot.push(['Bill amount', money(+f.amount)]);
    blocks.push({ kind: 'fields', fields: tot });
    if (f.narration) blocks.push({ kind: 'fields', fields: [['Narration', f.narration]] });
    blocks.push({ kind: 'note', text: 'Checked by ………………  ·  Approved by ………………' });
    if (this.waiting()) blocks.unshift({ kind: 'note', text: f.voucherNo ? 'WAITING FOR APPROVAL · This change is not in the books.' : 'WAITING FOR APPROVAL · Not in the books.' });
    if (f.status === 3) blocks.unshift({ kind: 'note', text: `CANCELLED · Reason: ${f.cancelReason ?? ''}` });
    return { title: `Purchase · ${f.voucherNo ?? ''}`, subtitle: [dmy(f.voucherDate), f.partyName ?? ''].join(' · '), landscape: true, blocks };
  }

  private async listPrint(): Promise<FinancePrintDoc> {
    const rows = await this.allRows();
    return {
      title: 'Purchases', subtitle: this.filterText(), landscape: true, blocks: [{
        kind: 'table',
        columns: [{ title: 'Date' }, { title: 'Number', mono: true }, { title: 'Supplier' }, { title: 'Bill no · date' }, { title: 'Taxable', right: true },
          { title: 'GST', right: true }, { title: 'Bill amount', right: true }, { title: 'Status' }],
        rows: rows.map(r => ({ cells: [dmy(r.voucherDate), r.voucherNo ?? '', r.partyName ?? '', this.billText(r), money(+r.taxable), money(+r.gst), money(+r.amount),
          r.status === 3 ? 'Cancelled' : r.isReverseCharge ? 'Reverse charge' : 'Saved'] })),
      }],
    };
  }

  private loadHistory(id: number): void {
    this.api.purchaseHistory(id).subscribe(r => {
      const h = purchaseHistory(r.success && r.data ? r.data : []);
      this.historyChanges = h.changes;
      this.history.set(h.items);
    });
  }

  // ── keys ──

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented) return;
    if (this.cancelAsk()) { if (e.key === 'Escape') { e.preventDefault(); this.cancelAsk.set(false); } return; }
    if (this.openPick()) {
      if (e.key === 'Escape') { e.preventDefault(); this.openPick.set(false); }
      else if (e.key === 'Enter') { e.preventDefault(); this.addTicked(); }
      return;
    }
    const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
    const alt = (k: string) => e.altKey && !e.ctrlKey && e.key.toLowerCase() === k;
    if (this.view() === 'form' && alt('v')) { e.preventDefault(); this.showPostings.set(!this.showPostings()); return; }
    if (this.view() === 'form' && !this.editing() && alt('u')) { e.preventDefault(); this.returnGoods(); return; }
    if (this.view() === 'form' && this.editing()) {
      if (alt('o')) { e.preventDefault(); this.showOpenPick(); return; }
      if (alt('h')) { e.preventDefault(); this.addCharge(); return; }
      if (alt('s')) { e.preventDefault(); this.focusSerials(); return; }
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
