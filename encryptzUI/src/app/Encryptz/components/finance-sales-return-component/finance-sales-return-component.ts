import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { FinanceBackTo, financeBackTo, financeBackUrl, financeNewDate } from '../finance-shell-component/finance-back';
import { Subject, debounceTime, firstValueFrom, forkJoin } from 'rxjs';
import { FinanceAuditDto, FinanceRights, GodownDto, LedgerPageDto, LedgerRowDto, OpenBillDto, VoucherNewDto, VoucherSeriesPickDto } from '../../Models/FinanceModels';
import { ItemListRow, ItemUnit } from '../../Models/ItemModels';
import { PurchasePosting } from '../../Models/PurchaseModels';
import { RETURN_REASONS, ReturnAllocation, returnReasonName } from '../../Models/PurchaseReturnModels';
import { SalesInvoiceComputed, SalesItem, SalesParty } from '../../Models/SalesInvoiceModels';
import { SalesReturn, SalesReturnPage, SalesReturnRow, SalesReturnableLine, SalesReturnableSerial } from '../../Models/SalesReturnModels';
import { ApiResponse } from '../../Models/ApiModels';
import { FinanceService } from '../../Services/finance-service';
import { softRefusal } from '../../Services/api-soft';
import { ToastService } from '../../Services/toast-service';
import { DialogService } from '../../Services/dialog-service';
import { TransactionMode, TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { FinanceHistoryComponent, HistoryChange } from '../finance-shell-component/finance-history';
import { FloatListDirective } from '../finance-shell-component/float-list.directive';
import { GstRateLine } from '../../Models/PurchaseModels';
import { FinanceGstRateComponent } from '../finance-shell-component/finance-gst-rate';
import { hasRates, keepRate, clearRate, needsRate } from '../finance-shell-component/gst-rate';
import { PickedLines } from '../finance-shell-component/picked-lines';
import { FinancePrintDoc, FinancePrintService } from '../finance-shell-component/finance-print';
import { exportExcel } from '../crm-reports-component/crm-export';
import { amountInWords } from '../shared/document-print/document-print';
import { money } from '../finance-ledgers-component/finance-masters';
import { PERIODS, Period, dmy, isLockedDay, lockedMessage, periodRange, round2, ymd } from '../finance-vouchers-component/voucher-rules';
import { qtyText } from '../finance-orders-component/order-rules';
import { MAX_PURCHASE_LINES, baseQty, billDifference, purchaseItemUsed } from '../finance-purchase-component/purchase-rules';
import { allocationProblem, autoAllocations, billOf, withOnAccount } from '../finance-purchase-return-component/purchase-return-rules';
import { applySalesComputed, blankSalesItem } from '../finance-sales-invoice-component/sales-invoice-rules';
import { fromInvoice, lineFromReturnable, overReturnable, returnHistory, returnLineValue, returnProblem, returnToSave } from './sales-return-rules';
import { godownOffered, usable } from '../finance-godown-transfer-component/godown-transfer-rules';

const PAGE = 100;

interface UnitPick { unitId: number; symbol: string; factor: number; }
interface ItemInfo {
  units: UnitPick[]; salesUnitId: number; saleRate: number | null; stock: number | null; unit: string;
  trackBatch: boolean; trackSerial: boolean; trackExpiry: boolean; maintainStock: boolean; kind: number;
}

/**
 * Finance › Vouchers › Sales Return (approved mock docs/mockups/finance-sales-return.html, ProjectDB 100).
 * Goods a customer sends back, numbered on the Credit Note series. Lines come from the customer's invoices (Alt+O: the invoice line's
 * item, unit, rate with or without GST, discount, GST rate, godown and batch; the serial numbers are ticked from those sold on it), or
 * are typed (rate typed, GST from the HSN list). On save the stock comes back in at the cost it went out at, the sales and output GST
 * are debited and the customer is credited: taken off the invoice the lines came from, up to what is still to be received, the rest
 * On account (Alt+B chooses the bills).
 * Keys: Alt+N new, Alt+E edit, Ctrl+A save, Esc discard, Alt+D cancel, Alt+P print, Alt+O invoice lines, Alt+B bills, Alt+S serial
 * numbers, Alt+V postings, PgUp/PgDn, Ctrl+F, F2 date.
 */
@Component({
  selector: 'app-finance-sales-return',
  standalone: true,
  imports: [FormsModule, TransactionToolbarComponent, FinanceHistoryComponent, FloatListDirective, FinanceGstRateComponent],
  templateUrl: './finance-sales-return-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', '../finance-vouchers-component/finance-voucher-component.scss',
    '../finance-orders-component/finance-order-component.scss', '../finance-grv-component/finance-grv-component.scss',
    '../finance-purchase-component/finance-purchase-component.scss', '../finance-sales-invoice-component/finance-sales-invoice-component.scss',
    './finance-sales-return-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceSalesReturnComponent {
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
  readonly fromInvoice = fromInvoice;
  readonly reasons = RETURN_REASONS;
  readonly reasonName = returnReasonName;
  readonly Math = Math;
  readonly typeName = 'Sales Return';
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
  readonly info = signal<VoucherNewDto | null>(null);
  readonly customers = signal<LedgerRowDto[]>([]);
  readonly incomeLedgers = signal<LedgerRowDto[]>([]);
  readonly items = signal<ItemListRow[]>([]);
  readonly godowns = signal<GodownDto[]>([]);
  readonly itemInfo = signal<ReadonlyMap<number, ItemInfo>>(new Map());
  protected readonly picked = new PickedLines();
  /** The customer's invoice lines that can still come back, and the serial numbers sold on them. */
  readonly returnable = signal<SalesReturnableLine[] | null>(null);
  readonly returnableSerials = signal<SalesReturnableSerial[]>([]);
  /** The customer's open bills (what it still owes), without this return. */
  readonly openBills = signal<OpenBillDto[]>([]);
  readonly billWise = signal(false);
  /** The customer: balance at all branches without this return. */
  readonly party = signal<SalesParty | null>(null);

  // ── list ──
  readonly rows = signal<SalesReturnRow[]>([]);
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
  readonly form = signal<SalesReturn | null>(null);
  private original = signal('');
  private rev = signal(0);
  private editNext = false;
  private openKey: string | null | undefined = undefined;
  private fromInvoiceNote: { party: number; invoice: number } | null = null;
  readonly cur = signal(0);
  readonly history = signal<FinanceAuditDto[] | null>(null);
  private historyChanges = new Map<number, HistoryChange[]>();
  readonly historyOf = (a: FinanceAuditDto) => this.historyChanges.get(a.auditId) ?? [];
  readonly conflict = signal('');
  readonly warnings = signal<string[]>([]);
  readonly cancelAsk = signal(false);
  readonly reason = signal('');
  readonly openPick = signal(false);
  readonly pickFind = signal('');
  readonly ticked = signal<ReadonlySet<number>>(new Set());
  readonly serialText = signal('');
  readonly showPostings = signal(false);
  /** Alt+B: the bills chosen by hand (null = taken off the invoices the lines came from). */
  readonly billsAsk = signal(false);
  readonly billDraft = signal<Record<string, number | null>>({});
  /** The total of the customer's debit note, typed to check against the return. */
  readonly noteTotal = signal<number | null>(null);
  readonly worked = signal<SalesInvoiceComputed | null>(null);
  readonly computing = signal(false);
  private recalcAsked = new Subject<void>();

  // ── pickers: customer (-1), the item of line i ──
  readonly pickAt = signal<number | null>(null);
  readonly pickText = signal('');
  readonly pickCursor = signal(0);
  private words = () => this.pickText().trim().toLowerCase().split(/\s+/).filter(Boolean);
  readonly customerMatches = computed(() => {
    const w = this.words(), all = this.customers();
    return (w.length ? all.filter(l => { const t = `${l.name} ${l.alias ?? ''} ${l.gstin ?? ''} ${l.mobile ?? ''}`.toLowerCase(); return w.every(x => t.includes(x)); }) : all).slice(0, 40);
  });
  readonly itemMatches = computed(() => {
    const w = this.words(), all = this.items();
    return (w.length ? all.filter(i => { const t = `${i.name} ${i.code ?? ''} ${i.barcode ?? ''} ${i.groupName ?? ''}`.toLowerCase(); return w.every(x => t.includes(x)); }) : all).slice(0, 40);
  });

  readonly editing = computed(() => this.mode() !== 'view');
  readonly isNew = computed(() => (this.form()?.voucherId ?? 0) === 0);
  readonly cancelled = computed(() => { this.rev(); return this.form()?.status === 3; });
  readonly lines = computed(() => { this.rev(); return [...(this.form()?.items ?? [])]; });
  readonly dirty = computed(() => { this.rev(); const f = this.form(); return !!f && this.editing() && JSON.stringify(f) !== this.original(); });
  readonly series = computed<VoucherSeriesPickDto | null>(() => { this.rev(); return this.info()?.series.find(s => s.seriesId === this.form()?.seriesId) ?? null; });
  readonly branchGodowns = computed(() => this.godowns().filter(g => godownOffered(g, this.form()) && g.locationId === (this.form()?.locationId || this.info()?.locationId)));
  readonly branchName = computed(() => this.form()?.locationName || this.branchGodowns()[0]?.locationName || '');
  readonly customer = computed(() => { this.rev(); const id = this.form()?.partyLedgerId; return id ? this.customers().find(s => s.ledgerId === id) ?? null : null; });
  /** The invoice lines not yet on this return, for the picker (newest invoice first), filtered by the find box. */
  readonly freeReturnable = computed(() => {
    this.rev();
    const on = new Set((this.form()?.items ?? []).map(i => i.sourceItemId).filter(Boolean));
    const w = this.pickFind().trim().toLowerCase().split(/\s+/).filter(Boolean);
    return (this.returnable() ?? []).filter(o => !on.has(o.voucherItemId) && +o.returnable > 0)
      .filter(o => !w.length || w.every(x => `${o.billNo} ${o.itemName} ${o.itemCode ?? ''} ${o.batchNo ?? ''}`.toLowerCase().includes(x)));
  });
  readonly sources = computed(() => { this.rev(); return [...new Set((this.form()?.items ?? []).map(i => i.sourceNo).filter(Boolean))].join(' + '); });
  readonly sum = computed(() => {
    this.rev();
    const c = this.worked();
    if (c) return { ...c, lines: this.lines().filter(purchaseItemUsed).length };
    const used = this.lines().filter(purchaseItemUsed);
    const gross = used.reduce((s, i) => s + returnLineValue({ ...i, discountPct: 0 }), 0);
    const taxable = used.reduce((s, i) => s + returnLineValue(i), 0);
    return { lines: used.length, gross, discount: gross - taxable, charges: 0, taxable, cgst: 0, sgst: 0, igst: 0, cess: 0, roundOff: 0,
      items: [], total: taxable, taxMode: '', placeOfSupply: null, interState: false, docKind: null, gstr1Table: null, invoiceNote: null, dueDate: null,
      balance: 0, balanceAfter: 0, creditLimit: null, creditMode: 1, hsn: [], postings: [], warnings: [], problems: [] } as SalesInvoiceComputed & { lines: number };
  });
  readonly total = computed(() => this.editing() || !this.form() ? this.sum().total : +this.form()!.amount);
  readonly difference = computed(() => billDifference(this.noteTotal(), this.total()));
  readonly amountWords = computed(() => amountInWords(this.total()));
  readonly postings = computed<PurchasePosting[]>(() => {
    this.rev();
    const f = this.form();
    if (f && !this.editing() && f.postings?.length) return f.postings;
    return this.worked()?.postings ?? [];
  });
  readonly hsn = computed(() => this.worked()?.hsn ?? this.form()?.hsn ?? []);
  /** The customer's balance (all branches, without this return) and after it. Dr = the customer owes. */
  readonly balance = computed(() => {
    this.rev();
    const p = this.party(), w = this.worked();
    if (!p && !w) return null;
    const before = w ? +w.balance : +(p?.balance ?? 0);
    return { before, after: round2(before - (this.editing() ? this.total() : 0)) };
  });
  /** What the return is taken off: as saved; while typing, the bills chosen or what the save would do on its own. */
  readonly allocations = computed<ReturnAllocation[]>(() => {
    this.rev();
    const f = this.form();
    if (!f) return [];
    if (!this.editing()) return f.allocations ?? [];
    if (!this.billWise()) return [];
    return f.allocations ? withOnAccount(f.allocations, this.total()) : autoAllocations(f.items, this.openBills(), this.total());
  });
  readonly onAccount = computed(() => this.allocations().filter(a => a.allocType === 4).reduce((s, a) => s + +a.amount, 0));
  readonly savedBase = signal<ReadonlyMap<number, number>>(new Map());
  readonly itemPanel = computed(() => {
    this.rev();
    const all = this.lines();
    const l = all[this.cur()];
    if (!l?.itemId) return null;
    const i = this.itemInfo().get(l.itemId);
    const stock = i?.stock ?? null;
    const back = all.filter(x => x.itemId === l.itemId).reduce((s, x) => s + baseQty(x), 0) - (this.savedBase().get(l.itemId) ?? 0);
    const src = l.sourceItemId ? this.returnable()?.find(o => o.voucherItemId === l.sourceItemId) : null;
    return {
      line: this.cur() + 1, name: l.itemName ?? '', unit: i?.unit ?? l.unitSymbol ?? '', stock, keeps: i?.maintainStock !== false && (i?.kind ?? l.itemKind ?? 1) === 1,
      after: stock === null ? null : stock + back, showAfter: this.editing(), cost: src?.costPerBase ?? null, invoice: l.sourceNo ?? null,
      godown: l.godownName || this.godownName(l.godownId ?? this.form()?.godownId),
    };
  });
  readonly serialLine = computed(() => {
    this.rev();
    const l = this.lines()[this.cur()];
    return l?.itemId && l.trackSerial && l.maintainStock !== false && (this.editing() || l.serials.length > 0) ? l : null;
  });
  /** The serial numbers an invoice line can tick: those sold on it and not in stock now, plus those it has. */
  readonly serialChoices = computed(() => {
    this.rev();
    const l = this.serialLine();
    if (!l || !fromInvoice(l)) return [];
    const have = new Set(l.serials.map(s => s.toUpperCase()));
    const free = this.returnableSerials().filter(s => s.voucherItemId === l.sourceItemId && !have.has(s.serialNo.toUpperCase())).map(s => s.serialNo);
    return [...l.serials, ...free].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  });

  // ── toolbar ──
  readonly toolbarMode = computed<TransactionMode>(() => this.view() === 'list' ? 'view' : this.mode() === 'new' ? 'edit' : this.mode());
  readonly label = computed(() => this.view() === 'list' ? this.typeName : this.isNew() ? 'New sales return' : this.form()?.voucherNo ?? this.typeName);
  readonly caption = computed(() => this.view() === 'list' ? 'Finance › Vouchers' : 'Finance › Vouchers › Sales Return');
  readonly locked = computed(() => !!this.form() && !this.isNew() && this.mode() === 'view' && isLockedDay(this.form()!.voucherDate, this.lockedUpTo()));
  private rowOpen(r: SalesReturnRow | null): boolean { return !!r && r.status !== 3 && !isLockedDay(r.voucherDate, this.lockedUpTo()); }
  readonly canEdit = computed(() => this.canChange() && (this.view() === 'list'
    ? this.rowOpen(this.selectedRow())
    : this.mode() === 'view' && !!this.form() && !this.isNew() && !this.cancelled() && !this.locked()));
  readonly canSave = computed(() => this.view() === 'form' && this.editing() && (this.isNew() ? this.canAdd() : this.canChange()));
  readonly canCancel = computed(() => {
    if (!this.canVoid()) return false;
    if (this.view() === 'list') return this.rowOpen(this.selectedRow());
    return this.mode() === 'view' && !!this.form() && !this.isNew() && !this.cancelled() && !this.locked();
  });
  readonly position = computed(() => this.view() === 'list' || this.editing()
    ? { prev: null, next: null } : { prev: this.form()?.previousId ?? null, next: this.form()?.nextId ?? null });

  constructor() {
    this.searchTyped.pipe(debounceTime(250), takeUntilDestroyed(this.destroyRef)).subscribe(() => this.loadList());
    this.recalcAsked.pipe(debounceTime(350), takeUntilDestroyed(this.destroyRef)).subscribe(() => this.compute());
    forkJoin({ me: this.api.me(), info: softRefusal(this.api.newSalesReturn()) }).subscribe({
      next: r => {
        const rt = r.me.data?.salesReturn;
        this.enabled.set(!!r.me.data?.enabled);
        this.lockedUpTo.set(r.me.data?.lockedUpTo ?? null);
        this.rights.set({ view: !!rt?.view, create: !!rt?.create, edit: !!rt?.edit, delete: !!rt?.delete });
        if (!rt?.view) { this.error.set('You do not have View on Finance › Sales Return. Ask the owner to tick it in Users & Roles.'); this.loading.set(false); return; }
        if (r.info.success && r.info.data) this.info.set(r.info.data);
        this.loading.set(false);
        this.loadMasters();
        this.loadList();
        this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(p => {
          const backTo = financeBackTo(p.get('back'), p.get('backName'));
          if (backTo) this.backTo.set(backTo);   // kept while the page moves between documents
          this.newDate = financeNewDate(p.get('date'));
          const party = Number(p.get('party')), invoice = Number(p.get('invoice'));
          this.fromInvoiceNote = party > 0 && invoice > 0 ? { party, invoice } : null;
          if (p.get('open') !== this.openKey) { this.openKey = p.get('open'); this.openFromRoute(this.openKey); }
        });
      },
      error: () => { this.error.set('Could not load Finance. Please try again.'); this.loading.set(false); },
    });
  }

  private async loadMasters(): Promise<void> {
    this.api.getGodowns().subscribe(r => { if (r.success && r.data) { this.godowns.set(r.data.godowns); this.defaultGodown(); } });
    this.api.itemList({ take: 5000 }).subscribe(r => { if (r.success && r.data) this.items.set(r.data.rows.filter(i => i.isActive)); });
    await this.loadLedgers();
  }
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
    this.customers.set(all.filter(l => l.isActive && l.ledgerKind === 1));
    this.incomeLedgers.set(all.filter(l => l.isActive && !(l.ledgerKind >= 1 && l.ledgerKind <= 4) && l.nature === 3));
    const f = this.form();
    const s = f?.partyLedgerId && !f.partyName ? this.customers().find(x => x.ledgerId === f.partyLedgerId) : null;
    if (f && s) { f.partyName = s.name; f.partyGstin = s.gstin ?? null; }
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
    this.api.listSalesReturns(this.query(more ? this.rows().length : 0, PAGE)).subscribe({
      next: r => {
        this.listBusy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the sales returns.', 'error'); return; }
        this.rows.set(more ? [...this.rows(), ...r.data.rows] : r.data.rows);
        this.allCount.set(r.data.allCount);
        this.listTotal.set(+r.data.total);
        this.hasMore.set(r.data.hasMore);
        if (!more) this.cursor.set(0);
      },
      error: () => { this.listBusy.set(false); this.toasts.flash('Could not load the sales returns.', 'error'); },
    });
  }

  onSearch(v: string): void { this.search.set(v); this.searchTyped.next(v); }
  toggleCancelled(): void { this.showCancelled.set(!this.showCancelled()); this.loadList(); }
  setPeriod(p: Period): void { this.period.set(p); if (p !== 'range') this.loadList(); }
  setRange(part: 'from' | 'to', v: string): void { this.range.set({ ...this.range(), [part]: v }); if (this.range().from && this.range().to) this.loadList(); }
  pick(i: number): void { this.cursor.set(i); }
  open(id: number | 'new' | null, replaceUrl = false): Promise<boolean> {
    return this.router.navigate([], { relativeTo: this.route, queryParams: { open: id, party: null, invoice: null }, queryParamsHandling: 'merge', replaceUrl });
  }

  private async allRows(): Promise<SalesReturnRow[]> {
    let rows: SalesReturnRow[] = [];
    for (let i = 0; i < 50; i++) {
      const r: ApiResponse<SalesReturnPage> = await firstValueFrom(this.api.listSalesReturns(this.query(rows.length, 1000)));
      if (!r.success || !r.data) throw new Error(r.message || 'Could not load the sales returns.');
      rows = rows.concat(r.data.rows);
      if (!r.data.hasMore) break;
    }
    return rows;
  }
  private filterText(): string {
    const { from, to } = periodRange(this.period(), new Date(), this.range());
    return [this.showCancelled() ? 'with cancelled' : '', from && to ? `${dmy(from)} to ${dmy(to)}` : '', this.search().trim() ? `"${this.search().trim()}"` : ''].filter(Boolean).join(' · ');
  }
  noteText(r: { partyRefNo?: string | null; partyRefDate?: string | null }): string { return [r.partyRefNo, r.partyRefDate ? dmy(r.partyRefDate) : ''].filter(Boolean).join(' · '); }
  againstText(r: SalesReturnRow): string { return [r.sources, r.hasTyped ? 'typed' : ''].filter(Boolean).join(' + ') || 'typed'; }
  statusText(r: { status: number }): string { return r.status === 3 ? 'Cancelled' : 'Saved'; }

  async exportList(): Promise<void> {
    try {
      const rows = (await this.allRows()).map(r => ({
        date: dmy(r.voucherDate), number: r.voucherNo ?? '', customer: r.partyName ?? '', against: this.againstText(r), reason: returnReasonName(r.noteReason),
        note: this.noteText(r), taxable: +r.taxable, gst: +r.gst, amount: +r.amount, status: this.statusText(r),
      }));
      await exportExcel({
        key: 'sales-returns', title: 'Sales Returns', filters: this.filterText(), companyName: '', rows, fileName: `Sales-Returns-${ymd(new Date())}.xlsx`,
        columns: [{ key: 'date', title: 'Date' }, { key: 'number', title: 'Number' }, { key: 'customer', title: 'Customer' }, { key: 'against', title: 'Against invoice' },
          { key: 'reason', title: 'Reason' }, { key: 'note', title: 'Customer debit note' }, { key: 'taxable', title: 'Taxable', kind: 'money' },
          { key: 'gst', title: 'GST', kind: 'money' }, { key: 'amount', title: 'Amount', kind: 'money' }, { key: 'status', title: 'Status' }],
      });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }

  // ── form ──

  private openFromRoute(id: string | null): void {
    this.conflict.set('');
    this.warnings.set([]);
    this.cancelAsk.set(false);
    this.openPick.set(false);
    this.billsAsk.set(false);
    this.showPostings.set(false);
    this.history.set(null);
    this.pickAt.set(null);
    this.noteTotal.set(null);
    this.worked.set(null);
    if (!id) { this.view.set('list'); this.form.set(null); this.mode.set('view'); return; }
    this.view.set('form');
    if (id === 'new') { this.startNew(); return; }
    this.loadReturn(Number(id), this.editNext && this.canChange());
    this.editNext = false;
  }

  private startNew(): void {
    const info = this.info();
    const g = this.branchGodownsOf(info?.locationId ?? 0);
    const f: SalesReturn = {
      voucherId: 0, locationId: info?.locationId, seriesId: info?.seriesId ?? null, voucherDate: this.takeNewDate() ?? ymd(info?.voucherDate ?? new Date()), amount: 0, status: 1,
      partyLedgerId: null, partyRefNo: null, partyRefDate: null, dueDate: null, itemLedgerId: null, noteReason: 1, receivedAmount: 0,
      godownId: (g.find(x => x.isDefault) ?? g[0])?.godownId ?? null, items: [blankSalesItem()], charges: [], allocations: null,
    };
    this.returnable.set(null);
    this.returnableSerials.set([]);
    this.openBills.set([]);
    this.billWise.set(false);
    this.party.set(null);
    this.savedBase.set(new Map());
    this.setForm(f, 'new');
    this.original.set(JSON.stringify(f));
    const from = this.fromInvoiceNote;
    this.fromInvoiceNote = null;
    if (from) this.returnInvoice(from.party, from.invoice);
    else this.focus('party');
  }
  private branchGodownsOf(loc: number): GodownDto[] { return this.godowns().filter(g => usable(g) && g.locationId === loc); }

  /** Return goods (from the Sales Invoice page): the customer and every line of that invoice that can still come back. */
  private returnInvoice(party: number, invoice: number): void {
    const f = this.form();
    if (!f) return;
    f.partyLedgerId = party;
    const s = this.customers().find(x => x.ledgerId === party);
    f.partyName = s?.name ?? null;
    f.partyGstin = s?.gstin ?? null;
    this.touch();
    this.loadCustomerData(false, invoice);
  }

  private loadReturn(id: number, edit = false): void {
    this.busy.set(true);
    this.api.getSalesReturn(id).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Sales return not found.', 'error'); this.open(null); return; }
        const p = r.data;
        p.voucherDate = ymd(p.voucherDate);
        p.partyRefDate = p.partyRefDate ? ymd(p.partyRefDate) : null;
        p.dueDate = null;
        p.charges = [];
        p.receivedAmount = 0;
        p.items = (p.items ?? []).map(i => ({ ...i, godownId: i.godownId ?? null, qty: +i.qty, freeQty: 0, rate: +i.rate, discountPct: +i.discountPct, factor: +i.factor,
          rateIncludesGst: !!i.rateIncludesGst, amount: +i.amount, taxable: +i.taxable, expiryDate: i.expiryDate ? ymd(i.expiryDate) : null,
          openQty: i.openQty == null ? null : +i.openQty, serials: i.serials ?? [] }));
        p.items.filter(i => !i.sourceItemId).forEach(keepRate);
        p.allocations = (p.allocations ?? []).map(a => ({ ...a, amount: +a.amount }));
        // a typed line in the return's own godown shows it as the default choice
        p.items.filter(i => !i.sourceItemId && i.godownId === p.godownId).forEach(i => i.godownId = null);
        const saved = new Map<number, number>();
        if (p.status !== 3) p.items.forEach(i => saved.set(i.itemId, (saved.get(i.itemId) ?? 0) + baseQty(i)));
        this.savedBase.set(saved);
        this.worked.set(null);
        this.billWise.set(p.allocations.length > 0);
        this.setForm(p, edit && p.status !== 3 ? 'edit' : 'view');
        this.keepBillsDue = edit && p.status !== 3;
        const at = this.rows().findIndex(x => x.voucherId === id);
        if (at >= 0) this.cursor.set(at);
        this.loadHistory(id);
        this.loadCustomerData();
        p.items.forEach(i => this.loadItemInfo(i.itemId));
        this.recalc();
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not load the sales return.', 'error'); },
    });
  }
  private keepBillsDue = false;
  /** A change keeps the bills it was taken off when they were chosen by hand; else the save works it out again. */
  private keepSavedBills(p: SalesReturn): void {
    const chosen = (p.allocations ?? []).filter(a => a.allocType === 1);
    const auto = autoAllocations(p.items, this.openBills(), +p.amount).filter(a => a.allocType === 1);
    const same = chosen.length === auto.length && chosen.every((a, n) => a.againstAllocationId === auto[n]?.againstAllocationId);
    p.allocations = chosen.length && !same ? chosen.map(a => ({ ...a })) : null;
    this.original.set(JSON.stringify(p));
  }

  private setForm(f: SalesReturn, mode: TransactionMode): void {
    this.form.set(f);
    this.mode.set(mode);
    this.original.set(JSON.stringify(f));
    this.cur.set(0);
    this.serialText.set('');
    if (mode !== 'view' && !f.items.some(i => !purchaseItemUsed(i))) f.items.push(blankSalesItem());
    this.touch();
  }

  touch(): void { this.rev.update(v => v + 1); }
  changed(): void { this.touch(); this.recalc(); }
  private calcDue = false;
  private recalc(): void { this.calcDue = true; this.recalcAsked.next(); }
  setSeries(id: number): void { const f = this.form(); if (f) { f.seriesId = id; this.touch(); } }

  private compute(): Promise<void> {
    this.calcDue = false;
    const f = this.form();
    if (!f || !f.partyLedgerId || !f.items.some(i => i.itemId > 0 && +i.qty > 0)) { this.worked.set(null); this.touch(); return Promise.resolve(); }
    const body = returnToSave(f);
    body.items = body.items.filter(i => i.itemId > 0);
    this.computing.set(true);
    return new Promise(done => this.api.computeSalesReturn(body).subscribe({
      next: r => {
        this.computing.set(false);
        if (this.form() === f) {
          if (!r.success || !r.data) this.worked.set(null);
          else {
            this.worked.set(r.data);
            // the server's figures are no change of the person's
            const same = !this.dirty();
            if (this.editing()) { applySalesComputed(f.items.filter(i => i.itemId > 0), r.data); if (same) this.original.set(JSON.stringify(f)); }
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
    const n = at < 0 ? this.customerMatches().length : this.itemMatches().length;
    if (e.key === 'ArrowDown') { e.preventDefault(); this.pickCursor.set(Math.min(n - 1, this.pickCursor() + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); this.pickCursor.set(Math.max(0, this.pickCursor() - 1)); }
    else if (e.key === 'Enter' && n) {
      e.preventDefault();
      if (at < 0) this.pickCustomer(this.customerMatches()[this.pickCursor()]);
      else this.pickItem(at, this.itemMatches()[this.pickCursor()]);
    } else if (e.key === 'Escape' && this.pickAt() !== null) { e.preventDefault(); e.stopPropagation(); this.pickAt.set(null); }
  }

  async pickCustomer(l: LedgerRowDto | undefined): Promise<void> {
    const f = this.form();
    if (!f || !l) return;
    this.pickAt.set(null);
    if (f.partyLedgerId === l.ledgerId) return;
    if (f.items.some(i => i.sourceItemId) && !(await this.ask.confirm('The lines from the other customer\'s invoices will be removed. Change the customer?'))) return;
    f.items = f.items.filter(i => !i.sourceItemId);
    if (!f.items.some(i => !purchaseItemUsed(i))) f.items.push(blankSalesItem());
    f.partyLedgerId = l.ledgerId;
    f.partyName = l.name;
    f.partyGstin = l.gstin ?? null;
    f.allocations = null;
    f.placeOfSupply = null;
    this.changed();
    this.loadCustomerData(true);
    this.focus('noteReason');
  }

  /** The customer's returnable invoice lines, their serials, the open bills and the balance. offer: open Alt+O; invoice: add that invoice's lines. */
  private loadCustomerData(offer = false, invoice?: number): void {
    const f = this.form();
    const id = f?.partyLedgerId;
    this.returnable.set(null);
    this.returnableSerials.set([]);
    this.openBills.set([]);
    this.party.set(null);
    if (!id) return;
    const vid = f?.voucherId ?? 0;
    this.api.salesParty(id, vid).subscribe({ next: r => { if (this.form()?.partyLedgerId === id && r.success && r.data) { this.party.set(r.data); this.touch(); } }, error: () => {} });
    this.api.salesReturnOpenBills(id, vid).subscribe({
      next: r => {
        if (this.form()?.partyLedgerId !== id) return;
        this.openBills.set(r.success && r.data ? r.data.bills : []);
        const g = this.form();
        if (this.keepBillsDue && g) { this.keepBillsDue = false; this.keepSavedBills(g); }
        this.billWise.set(!!r.data?.isBillWise || (this.form()?.allocations?.length ?? 0) > 0);
        this.touch();
      },
      error: () => this.openBills.set([]),
    });
    this.api.salesReturnable(id, vid).subscribe({
      next: r => {
        if (this.form()?.partyLedgerId !== id) return;
        this.returnable.set(r.success && r.data ? r.data.lines : []);
        this.returnableSerials.set(r.success && r.data ? r.data.serials : []);
        if (invoice) {
          const mine = this.freeReturnable().filter(o => o.billId === invoice);
          if (!mine.length) { this.toasts.flash('That invoice has nothing left to return.', 'error'); return; }
          this.addReturnable(mine);
          this.original.set('');
        } else if (offer && this.editing() && this.freeReturnable().length) this.showReturnablePick();
        this.touch();
      },
      error: () => this.returnable.set([]),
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
    l.rateIncludesGst = false;
    l.sourceItemId = null; l.sourceId = null; l.sourceNo = null; l.sourceType = null; l.openQty = null;
    l.serials = []; l.batchNo = null; l.expiryDate = null; l.freeQty = 0;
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
    if (f && f.items.length < MAX_PURCHASE_LINES && (!f.items.length || purchaseItemUsed(f.items[f.items.length - 1]))) f.items.push(blankSalesItem());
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
        const su = (it.units ?? []).find(u => u.isSalesDefault);
        const info: ItemInfo = {
          units, salesUnitId: su?.unitId ?? it.baseUnitId, saleRate: it.salesRate, stock: s.success && s.data ? +s.data.total : null, unit: it.unitSymbol ?? '',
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
      const u = info.units.find(x => x.unitId === info.salesUnitId) ?? info.units[0];
      if (u && may.unit) { l.unitId = u.unitId; l.unitSymbol = u.symbol; l.factor = u.factor; }
      if (may.rate && info.saleRate) l.rate = +(+info.saleRate * (+l.factor || 1)).toFixed(2);
      this.recalc();
    }
    if (keep && this.mode() === 'view') this.original.set(JSON.stringify(f));
    this.touch();
  }
  unitsOf(l: SalesItem): UnitPick[] {
    return this.itemInfo().get(l.itemId)?.units ?? (l.unitId ? [{ unitId: l.unitId, symbol: l.unitSymbol ?? '', factor: +l.factor || 1 }] : []);
  }
  setUnit(i: number, unitId: number): void {
    const l = this.form()?.items[i];
    const u = l ? this.unitsOf(l).find(x => x.unitId === unitId) : null;
    if (!l || !u || fromInvoice(l)) return;
    l.unitId = u.unitId; l.unitSymbol = u.symbol; l.factor = u.factor;
    this.changed();
  }
  setGodown(i: number): void { const l = this.form()?.items[i]; if (l) l.godownName = this.godownName(l.godownId); this.touch(); }
  /** An invoice line's quantity went down: the serials ticked beyond it are let go. */
  qtyChanged(l: SalesItem): void {
    if (l.trackSerial && l.serials.length > baseQty(l)) l.serials = l.serials.slice(0, Math.max(0, Math.floor(baseQty(l))));
    this.changed();
  }
  removeLine(i: number): void {
    const f = this.form();
    if (!f) return;
    f.items.splice(i, 1);
    if (!f.items.length || purchaseItemUsed(f.items[f.items.length - 1])) f.items.push(blankSalesItem());
    this.cur.set(Math.min(this.cur(), f.items.length - 1));
    this.changed();
  }
  /** The GST rate picked in the box of the line. */
  chooseRate(l: GstRateLine, rate: number): void { l.gstRateChoice = rate; l.gstRate = rate; l.gstRateKept = false; this.changed(); }
  focusLine(i: number): void { if (this.cur() !== i) { this.cur.set(i); this.serialText.set(''); } }
  over(l: SalesItem): boolean { return overReturnable(l, this.lines()); }
  godownName(id: number | null | undefined): string { return this.godowns().find(g => g.godownId === id)?.name ?? ''; }
  isGoods(l: SalesItem): boolean { return (l.itemKind ?? 1) === 1; }
  /** The small line under an invoice line: what was sold and returned. */
  srcNote(l: SalesItem): string {
    const o = this.returnable()?.find(x => x.voucherItemId === l.sourceItemId);
    if (!o) return `can return ${qtyText(+(l.openQty ?? 0))} ${l.unitSymbol ?? ''} · rate and GST of the invoice`;
    return `sold ${qtyText(+o.billed)} · returned ${qtyText(+o.returned)} · can return ${qtyText(+l.openQty!)} ${l.unitSymbol ?? ''} · invoice of ${dmy(o.billDate)}`;
  }
  initials(name: string): string {
    const w = (name || '').trim().split(/\s+/).filter(x => /[A-Za-z0-9]/.test(x));
    return ((w[0]?.[0] ?? '') + (w[1]?.[0] ?? '')).toUpperCase() || '?';
  }
  drCr(v: number): string { return `${money(Math.abs(v))} ${v >= 0 ? 'Dr' : 'Cr'}`; }

  // ── Alt+O: the customer's invoice lines that can still come back ──

  showReturnablePick(): void {
    const f = this.form();
    if (!f || !this.editing()) return;
    if (!f.partyLedgerId) { this.toasts.flash('Choose the customer first: the lines of its invoices show here.', 'error'); this.focus('party'); return; }
    if (this.returnable() === null) { this.loadCustomerData(true); return; }
    this.pickFind.set('');
    // the newest invoice's lines are ticked
    const first = this.freeReturnable()[0]?.billId;
    this.ticked.set(new Set(this.freeReturnable().filter(o => o.billId === first).map(o => o.voucherItemId)));
    this.openPick.set(true);
    setTimeout(() => (this.host.nativeElement.querySelector('[name="pickFind"]') as HTMLElement | null)?.focus());
  }
  tick(id: number): void { const s = new Set(this.ticked()); if (s.has(id)) s.delete(id); else s.add(id); this.ticked.set(s); }
  addTicked(): void {
    const picked = this.freeReturnable().filter(o => this.ticked().has(o.voucherItemId));
    this.openPick.set(false);
    if (picked.length) this.addReturnable(picked);
  }
  private addReturnable(picked: SalesReturnableLine[]): void {
    const f = this.form();
    if (!f) return;
    f.items = f.items.filter(purchaseItemUsed);
    for (const o of picked) {
      if (f.items.length >= MAX_PURCHASE_LINES) break;
      f.items.push(lineFromReturnable(o));
    }
    // the invoice's place of supply and sales ledger, when the return has none yet
    const b = picked[0];
    if (b && !f.placeOfSupply && b.placeOfSupply) f.placeOfSupply = b.placeOfSupply;
    if (b && !f.itemLedgerId && b.itemLedgerId) f.itemLedgerId = b.itemLedgerId;
    this.ensureBlank();
    this.changed();
    picked.forEach(o => this.loadItemInfo(o.itemId));
    const first = f.items.findIndex(x => x.sourceItemId === picked[0]?.voucherItemId);
    if (first >= 0) { this.cur.set(first); this.focus('qty' + first); }
  }

  // ── Alt+S: serial numbers (an invoice line ticks, a typed line types) ──

  tickSerial(serial: string): void {
    const l = this.serialLine();
    if (!l || !this.editing() || !fromInvoice(l)) return;
    const on = l.serials.some(s => s.toUpperCase() === serial.toUpperCase());
    if (!on && l.serials.length >= baseQty(l)) { this.toasts.flash(`${l.itemName} returns ${qtyText(baseQty(l))}: raise the quantity first.`, 'error'); return; }
    l.serials = on ? l.serials.filter(s => s.toUpperCase() !== serial.toUpperCase()) : [...l.serials, serial];
    this.touch();
  }
  serialOn(serial: string): boolean { return !!this.serialLine()?.serials.some(s => s.toUpperCase() === serial.toUpperCase()); }
  addSerial(): void {
    const l = this.serialLine();
    const v = this.serialText().trim();
    if (!l || !v || !this.editing()) return;
    if (fromInvoice(l)) {
      const m = this.serialChoices().find(s => s.toUpperCase() === v.toUpperCase());
      if (!m) { this.toasts.flash(`Serial number ${v} was not sold on ${l.sourceNo}.`, 'error'); return; }
      if (!this.serialOn(m)) this.tickSerial(m);
      this.serialText.set('');
      return;
    }
    if (l.serials.some(s => s.toUpperCase() === v.toUpperCase())) { this.toasts.flash(`Serial number ${v} is typed twice.`, 'error'); return; }
    if (l.serials.length >= baseQty(l)) { this.toasts.flash(`${l.itemName} returns ${qtyText(baseQty(l))}: raise the quantity first.`, 'error'); return; }
    l.serials = [...l.serials, v];
    this.serialText.set('');
    this.touch();
  }
  removeSerial(k: number): void { const l = this.serialLine(); if (l && this.editing() && !fromInvoice(l)) { l.serials = l.serials.filter((_, n) => n !== k); this.touch(); } }
  serialKey(e: KeyboardEvent): void { if (e.key === 'Enter') { e.preventDefault(); this.addSerial(); } }
  private focusSerials(): void {
    const need = (l: SalesItem) => l.trackSerial && l.maintainStock !== false;
    const at = this.lines().findIndex((l, n) => n >= this.cur() && need(l) && l.serials.length !== baseQty(l));
    const n = at >= 0 ? at : this.lines().findIndex(need);
    if (n < 0) { this.toasts.flash('No line here takes serial numbers.', 'error'); return; }
    this.cur.set(n);
    this.focus('serialNo');
  }

  // ── Alt+B: the bills the return is taken off ──

  billKey(b: OpenBillDto): string { return b.allocationId ? 'a' + b.allocationId : 'o' + b.openingBillId; }
  showBills(): void {
    const f = this.form();
    if (!f || !this.editing()) return;
    if (!f.partyLedgerId) { this.toasts.flash('Choose the customer first.', 'error'); return; }
    if (!this.billWise()) { this.toasts.flash(`${f.partyName} does not keep bill-wise details: the return goes to the balance.`, 'error'); return; }
    const d: Record<string, number | null> = {};
    for (const a of this.allocations().filter(x => x.allocType === 1)) d[a.againstAllocationId ? 'a' + a.againstAllocationId : 'o' + a.openingBillId] = +a.amount;
    this.billDraft.set(d);
    this.billsAsk.set(true);
  }
  setBillAmount(b: OpenBillDto, v: number | null): void { this.billDraft.set({ ...this.billDraft(), [this.billKey(b)]: v === null || (v as unknown) === '' ? null : +v }); }
  /** Fills the bill with what is left of the return, up to its pending. */
  fillBill(b: OpenBillDto): void {
    const d = { ...this.billDraft() };
    delete d[this.billKey(b)];
    const used = Object.values(d).reduce<number>((s, x) => s + (+(x ?? 0) || 0), 0);
    d[this.billKey(b)] = Math.max(0, round2(Math.min(+b.pending, this.total() - used)));
    this.billDraft.set(d);
  }
  readonly draftTotal = computed(() => round2(Object.values(this.billDraft()).reduce<number>((s, x) => s + (+(x ?? 0) || 0), 0)));
  billsAuto(): void { const f = this.form(); if (f) { f.allocations = null; this.billsAsk.set(false); this.touch(); } }
  billsDone(): void {
    const f = this.form();
    if (!f) return;
    const chosen: ReturnAllocation[] = this.openBills()
      .filter(b => +(this.billDraft()[this.billKey(b)] ?? 0) > 0)
      .map(b => ({ allocType: 1, againstAllocationId: b.allocationId ?? null, openingBillId: b.openingBillId ?? null, refNo: b.refNo ?? null,
        billVoucherNo: b.voucherNo ?? null, amount: round2(+(this.billDraft()[this.billKey(b)] ?? 0)) }));
    const p = allocationProblem(chosen, this.openBills(), this.total());
    if (p) { this.toasts.flash(p, 'error'); return; }
    f.allocations = chosen;
    this.billsAsk.set(false);
    this.touch();
  }
  billPending(a: ReturnAllocation): number | null {
    const b = this.openBills().find(x => (a.againstAllocationId && x.allocationId === a.againstAllocationId) || (a.openingBillId && x.openingBillId === a.openingBillId));
    return b ? +b.pending : null;
  }
  /** The plain sentence under the narration: what the save does to the customer. */
  readonly takenText = computed(() => {
    const f = this.form();
    if (!f?.partyLedgerId || !this.total()) return '';
    const who = f.partyName ?? 'The customer';
    if (!this.billWise()) return `On save ${who} owes ${money(this.total())} less.`;
    const bills = this.allocations().filter(a => a.allocType === 1);
    const parts = bills.map(a => a.billVoucherNo ?? a.refNo).join(', ');
    const acc = this.onAccount();
    return `On save ${who} owes ${money(this.total())} less: ${parts ? 'taken off ' + parts : ''}${parts && acc ? ', ' : ''}${acc ? money(acc) + ' On account' : ''}.`;
  });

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
    this.keepSavedBills(f);
    if (!f.items.some(i => !purchaseItemUsed(i))) f.items.push(blankSalesItem());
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
    if (f) this.loadReturn(f.voucherId);
  }

  onSave(totalChecked = false): void {
    const f = this.form();
    if (!f || !this.canSave() || this.busy()) return;
    if (!this.enabled()) { this.toasts.flash('Finance is not switched on for this tenant yet.', 'error'); return; }
    if (this.isNew() && this.series()?.method === 3 && !(f.manualNo ?? '').trim()) { this.toasts.flash('Enter the return number: this series is numbered by hand.', 'error'); this.focus('manualNo'); return; }
    if (isLockedDay(f.voucherDate, this.lockedUpTo())) { this.toasts.flash(lockedMessage(this.lockedUpTo()!), 'error'); this.focus('voucherDate'); return; }
    const p = returnProblem(f, ymd(new Date()));
    if (p) { this.toasts.flash(p, 'error'); if (/reason/.test(p)) this.focus('noteReason'); return; }
    if (this.calcDue || this.computing()) { void this.compute().then(() => this.onSave(totalChecked)); return; }
    if (f.allocations) {
      const a = allocationProblem(f.allocations, this.openBills(), this.total());
      if (a) { this.toasts.flash(a + ' Alt+B changes it.', 'error'); return; }
    }
    const d = this.difference();
    if (d && !totalChecked) {
      void this.ask.confirm(`The customer's debit note total you typed (${money(+this.noteTotal()!)}) differs from this return (${money(this.total())}) by ${money(Math.abs(d))}. Save anyway?`)
        .then(yes => { if (yes) this.onSave(true); else this.focus('noteTotal'); });
      return;
    }
    const body = returnToSave(f);
    this.busy.set(true);
    this.conflict.set('');
    this.api.saveSalesReturn(body).subscribe({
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
        const w = [...(r.data.warnings ?? [])];
        this.itemInfo.set(new Map());
        this.loadList();
        this.loadLedgers();
        this.api.newSalesReturn().subscribe(x => { if (x.success && x.data) this.info.set(x.data); });
        if (f.voucherId === id) this.loadReturn(id);
        else this.open(id, true);
        setTimeout(() => this.warnings.set(w), 50);
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not saved.', 'error'); },
    });
  }

  reload(): void { const id = this.form()?.voucherId; this.conflict.set(''); if (id) this.loadReturn(id, true); }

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
    this.api.cancelSalesReturn(f.voucherId, { version: f.version, reason }).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { const m = r.message || 'Not cancelled.'; if (/Reload to see the latest/.test(m)) this.conflict.set(m); this.toasts.flash(m, 'error'); return; }
        this.cancelAsk.set(false);
        this.toasts.flash(r.message || 'Cancelled.');
        this.itemInfo.set(new Map());
        this.loadLedgers();
        this.loadList();
        this.loadReturn(f.voucherId);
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
  openInvoice(id: number | null | undefined): void { if (id) this.router.navigate(['/finance/vouchers/sales-invoice'], { queryParams: { open: id } }); }

  // ── print (Alt+P): a credit note framed by the tenant's letterhead ──

  onPrint(): void {
    if (this.view() === 'form' && this.form() && !this.isNew()) this.printer.print(this.returnPrint());
    else if (this.view() === 'list') this.printer.print(() => this.listPrint());
  }

  /** The original invoices the lines came from, with their dates (for the print). */
  private invoicesText(): string {
    const f = this.form()!;
    const seen = new Map<string, string>();
    for (const i of f.items.filter(x => x.sourceNo)) {
      const o = this.returnable()?.find(x => x.voucherItemId === i.sourceItemId);
      if (!seen.has(i.sourceNo!)) seen.set(i.sourceNo!, o ? `${i.sourceNo} of ${dmy(o.billDate)}` : i.sourceNo!);
    }
    return [...seen.values()].join(', ');
  }

  private returnPrint(): FinancePrintDoc {
    const f = this.form()!;
    const used = f.items.filter(purchaseItemUsed);
    const s = this.sum();
    const hsn = this.hsn();
    const blocks: FinancePrintDoc['blocks'] = [
      { kind: 'fields', fields: [['Credit note no', f.voucherNo ?? ''], ['Date', dmy(f.voucherDate)], ['Customer', f.partyName ?? ''], ['GSTIN', f.partyGstin ?? ''],
        ['Address', [f.partyAddress, f.partyPin].filter(Boolean).join(' ')], ['Place of supply', f.placeOfSupply ?? ''],
        ['Against invoice', this.invoicesText() || 'typed lines'], ['Reason', returnReasonName(f.noteReason)], ['Customer debit note', this.noteText(f)],
        ['Reference', f.reference ?? ''], ['Entered by', f.createdByName ?? '']] },
      { kind: 'table', columns: [{ title: '#' }, { title: 'Item' }, { title: 'Invoice' }, { title: 'Qty', right: true }, { title: 'Unit' },
          { title: 'Rate', right: true }, { title: 'Disc %', right: true }, { title: 'Taxable', right: true }, { title: 'GST', right: true }, { title: 'Amount', right: true }],
        rows: used.map((l, n) => ({ cells: [String(n + 1),
          [l.itemName ?? '', l.hsnCode ? 'HSN ' + l.hsnCode : '', l.batchNo ? 'batch ' + l.batchNo : '', l.serials.length ? l.serials.join(', ') : ''].filter(Boolean).join(' · '),
          l.sourceNo ?? 'typed', qtyText(l.qty), l.unitSymbol ?? '', money(l.rate) + (l.rateIncludesGst ? ' incl.' : ''), l.discountPct ? String(l.discountPct) : '',
          money(l.taxable), l.gstRate != null ? l.gstRate + '%' : '', money(l.amount)] })) },
    ];
    if (hsn.length) blocks.push({ kind: 'table', columns: [{ title: 'HSN' }, { title: 'Taxable', right: true }, { title: 'Rate', right: true }, { title: 'CGST', right: true },
        { title: 'SGST', right: true }, { title: 'IGST', right: true }, { title: 'Cess', right: true }],
      rows: hsn.map(h => ({ cells: [h.hsnCode || '—', money(+h.taxable), h.gstRate + '%', money(+h.cgst), money(+h.sgst), money(+h.igst), money(+h.cess)] })) });
    const tot: [string, string][] = [['Taxable', money(s.taxable)]];
    if (s.cgst) tot.push(['CGST', money(s.cgst)], ['SGST', money(s.sgst)]);
    if (s.igst) tot.push(['IGST', money(s.igst)]);
    if (s.cess) tot.push(['Cess', money(s.cess)]);
    if (s.roundOff) tot.push(['Round off', money(s.roundOff)]);
    tot.push(['Credit note amount', money(+f.amount)], ['In words', amountInWords(+f.amount)]);
    blocks.push({ kind: 'fields', fields: tot });
    const al = f.allocations ?? [];
    if (al.length) blocks.push({ kind: 'table', columns: [{ title: 'Taken off' }, { title: 'Amount', right: true }],
      rows: al.map(a => ({ cells: [a.allocType === 4 ? 'On account' : `Invoice ${a.billVoucherNo ?? a.refNo ?? ''}`, money(+a.amount)] })) });
    if (f.narration) blocks.push({ kind: 'fields', fields: [['Narration', f.narration]] });
    blocks.push({ kind: 'note', text: 'Goods received back by ………………  ·  Customer ………………' });
    if (f.status === 3) blocks.unshift({ kind: 'note', text: `CANCELLED · Reason: ${f.cancelReason ?? ''}` });
    return { title: `Credit Note · ${f.voucherNo ?? ''}`, subtitle: [dmy(f.voucherDate), f.partyName ?? ''].join(' · '), landscape: true, blocks };
  }

  private async listPrint(): Promise<FinancePrintDoc> {
    const rows = await this.allRows();
    return {
      title: 'Sales Returns', subtitle: this.filterText(), landscape: true, blocks: [{
        kind: 'table',
        columns: [{ title: 'Date' }, { title: 'Number', mono: true }, { title: 'Customer' }, { title: 'Against invoice' }, { title: 'Reason' }, { title: 'Taxable', right: true },
          { title: 'GST', right: true }, { title: 'Amount', right: true }, { title: 'Status' }],
        rows: rows.map(r => ({ cells: [dmy(r.voucherDate), r.voucherNo ?? '', r.partyName ?? '', this.againstText(r), returnReasonName(r.noteReason), money(+r.taxable),
          money(+r.gst), money(+r.amount), this.statusText(r)] })),
      }],
    };
  }

  private loadHistory(id: number): void {
    this.api.salesReturnHistory(id).subscribe(r => {
      const h = returnHistory(r.success && r.data ? r.data : []);
      this.historyChanges = h.changes;
      this.history.set(h.items);
    });
  }

  // ── keys ──

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented) return;
    if (this.cancelAsk()) { if (e.key === 'Escape') { e.preventDefault(); this.cancelAsk.set(false); } return; }
    if (this.billsAsk()) {
      if (e.key === 'Escape') { e.preventDefault(); this.billsAsk.set(false); }
      else if (e.key === 'Enter' && (e.ctrlKey || (e.target as HTMLElement | null)?.tagName !== 'BUTTON')) { e.preventDefault(); this.billsDone(); }
      return;
    }
    if (this.openPick()) {
      if (e.key === 'Escape') { e.preventDefault(); this.openPick.set(false); }
      else if (e.key === 'Enter') { e.preventDefault(); this.addTicked(); }
      return;
    }
    const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
    const alt = (k: string) => e.altKey && !e.ctrlKey && e.key.toLowerCase() === k;
    if (this.view() === 'form' && alt('v')) { e.preventDefault(); this.showPostings.set(!this.showPostings()); return; }
    if (this.view() === 'form' && this.editing()) {
      if (alt('o')) { e.preventDefault(); this.showReturnablePick(); return; }
      if (alt('b')) { e.preventDefault(); this.showBills(); return; }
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

  billOfLine = (no: string | null | undefined) => billOf(this.openBills(), no);
}
