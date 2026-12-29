import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { FinanceBackTo, financeBackTo, financeBackUrl, financeNewDate } from '../finance-shell-component/finance-back';
import { Subject, debounceTime, firstValueFrom, forkJoin } from 'rxjs';
import { FinanceAuditDto, FinanceRights, GodownDto, LedgerPageDto, LedgerRowDto, VoucherNewDto, VoucherSeriesPickDto } from '../../Models/FinanceModels';
import { ItemListRow, ItemUnit } from '../../Models/ItemModels';
import { GstRateLine, PurchaseCharge, PurchasePosting } from '../../Models/PurchaseModels';
import {
  INSTRUMENTS, SalesInvoice, SalesInvoiceComputed, SalesInvoicePage, SalesInvoiceRow, SalesItem, SalesItemInfo, SalesParty, SalesProjectPick, SalesmanPick, instrumentName,
} from '../../Models/SalesInvoiceModels';
import { ApiResponse } from '../../Models/ApiModels';
import { DcOpenLine } from '../../Models/DeliveryNoteModels';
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
import QRCode from 'qrcode';
import { amountInWords } from '../shared/document-print/document-print';
import { money } from '../finance-ledgers-component/finance-masters';
import { PERIODS, Period, dmy, isLockedDay, lockedMessage, periodRange, round2, ymd } from '../finance-vouchers-component/voucher-rules';
import { qtyText } from '../finance-orders-component/order-rules';
import { lineValue } from '../finance-purchase-component/purchase-rules';
import {
  MAX_SALES_CHARGES, MAX_SALES_LINES, applySalesComputed, batchQty, blankSalesItem, keepsStock, lineFromDc, payState, rateOf, salesBase, salesHistory, salesItemUsed,
  salesProblem, salesToSave, serialsAt, upiPayLink,
} from './sales-invoice-rules';
import { godownOffered, usable } from '../finance-godown-transfer-component/godown-transfer-rules';
import { expiredOn } from '../finance-reports-component/batch-expiry-rules';

const PAGE = 100;
const CREDIT_BLOCK = 2;

interface UnitPick { unitId: number; symbol: string; factor: number; }
interface ItemMaster {
  units: UnitPick[]; salesUnitId: number; unit: string; trackBatch: boolean; trackSerial: boolean; trackExpiry: boolean; maintainStock: boolean; kind: number;
}

/**
 * Finance › Vouchers › Sales Invoice (approved mock docs/mockups/finance-sales-invoice.html, ProjectDB 98).
 * A bill to a customer: the header names the customer, ship-to address, salesman and due date; each line is an item with godown,
 * quantity, rate (the customer's price list, the default list or the item's sale rate; with or without GST), discount and GST
 * (worked out by the server's GST engine); charges (freight, packing) are income ledgers shared over the items by value. A batch
 * is chosen from those in stock, serial numbers are ticked from those in stock at the line's godown. Money received now (Alt+R)
 * saves a receipt with the invoice, set against its bill. On save the customer gets a bill to receive, sales and output GST are
 * credited and the stock goes out. Keys: Alt+N new, Alt+E edit, Ctrl+A save, Esc discard, Alt+D cancel, Alt+P print,
 * Alt+R received now, Alt+H charge, Alt+S serial numbers, Alt+V postings, Alt+O delivery note lines, PgUp/PgDn, Ctrl+F, F2 date.
 * Lines picked from the customer's delivery notes (Alt+O, or Make invoice on the DC page) keep the DC's item, godown, unit, batch and
 * serial numbers; they take no stock when the DC took it out (ProjectDB 99).
 */
@Component({
  selector: 'app-finance-sales-invoice',
  standalone: true,
  imports: [FormsModule, TransactionToolbarComponent, FinanceHistoryComponent, FloatListDirective, FinanceGstRateComponent, NgTemplateOutlet],
  templateUrl: './finance-sales-invoice-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', '../finance-vouchers-component/finance-voucher-component.scss',
    '../finance-orders-component/finance-order-component.scss', '../finance-grv-component/finance-grv-component.scss',
    '../finance-purchase-component/finance-purchase-component.scss', '../finance-shell-component/finance-phone-lines.scss', './finance-sales-invoice-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceSalesInvoiceComponent {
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
  readonly salesBase = salesBase;
  readonly keepsStock = keepsStock;
  readonly hasRates = hasRates;
  readonly needsRate = needsRate;
  readonly rateNote = rateNote;
  readonly phone = phoneWidth();
  readonly payState = payState;
  readonly instruments = INSTRUMENTS;
  readonly instrumentName = instrumentName;
  readonly Math = Math;
  readonly typeName = 'Sales Invoice';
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
  /** Create on Finance › Sales Return: the Return goods button. */
  readonly canReturn = signal(false);
  readonly info = signal<VoucherNewDto | null>(null);
  readonly customers = signal<LedgerRowDto[]>([]);
  /** Income ledgers: the sales ledger of the items and the charges. */
  readonly incomeLedgers = signal<LedgerRowDto[]>([]);
  /** Cash and bank ledgers: where money received now goes. */
  readonly cashBank = signal<LedgerRowDto[]>([]);
  readonly salesmen = signal<SalesmanPick[]>([]);
  readonly projects = signal<SalesProjectPick[]>([]);
  /** The projects of the customer first; a closed project already on the invoice stays in the list. */
  readonly projectList = computed(() => {
    this.rev();
    const f = this.form(), all = [...this.projects()], mine = (p: SalesProjectPick) => p.customerLedgerId !== null && p.customerLedgerId === f?.partyLedgerId ? 0 : 1;
    if (f?.finProjectId && !all.some(p => p.finProjectId === f.finProjectId)) all.push({ finProjectId: f.finProjectId, name: f.projectName ?? 'Project', costCentre: null, customerLedgerId: null });
    return all.sort((a, b) => mine(a) - mine(b) || a.name.localeCompare(b.name));
  });
  readonly items = signal<ItemListRow[]>([]);
  readonly godowns = signal<GodownDto[]>([]);
  readonly masters = signal<ReadonlyMap<number, ItemMaster>>(new Map());
  /** Rates, batches, serials in stock and the last rate, per item (for this customer and invoice). */
  readonly stockInfo = signal<ReadonlyMap<number, SalesItemInfo>>(new Map());
  /** The customer: balance at all branches, credit limit, ship-to addresses. */
  readonly party = signal<SalesParty | null>(null);
  protected readonly picked = new PickedLines();
  /** The customer's delivery note lines not fully invoiced (besides this invoice). */
  readonly dcLines = signal<DcOpenLine[] | null>(null);
  readonly dcPick = signal(false);
  readonly dcTicked = signal<ReadonlySet<number>>(new Set());
  private fromDc: { party: number; dc: number } | null = null;

  // ── list ──
  readonly rows = signal<SalesInvoiceRow[]>([]);
  readonly allCount = signal(0);
  readonly listTotal = signal(0);
  readonly hasMore = signal(false);
  readonly listBusy = signal(false);
  readonly showCancelled = signal(false);
  readonly search = signal('');
  readonly seriesFilter = signal<number | null>(null);
  readonly period = signal<Period>('fy');
  readonly range = signal({ from: ymd(new Date()), to: ymd(new Date()) });
  readonly cursor = signal(0);
  private searchTyped = new Subject<string>();
  readonly selectedRow = computed(() => this.rows()[this.cursor()] ?? null);

  // ── form ──
  readonly view = signal<'list' | 'form'>('list');
  readonly mode = signal<TransactionMode>('view');
  readonly form = signal<SalesInvoice | null>(null);
  private original = signal('');
  private rev = signal(0);
  private editNext = false;
  private openKey: string | null | undefined = undefined;
  readonly cur = signal(0);
  readonly history = signal<FinanceAuditDto[] | null>(null);
  private historyChanges = new Map<number, HistoryChange[]>();
  readonly historyOf = (a: FinanceAuditDto) => this.historyChanges.get(a.auditId) ?? [];
  readonly conflict = signal('');
  readonly warnings = signal<string[]>([]);
  readonly cancelAsk = signal(false);
  readonly reason = signal('');
  readonly serialFind = signal('');
  readonly showPostings = signal(false);
  readonly worked = signal<SalesInvoiceComputed | null>(null);
  readonly computing = signal(false);
  private recalcAsked = new Subject<void>();
  /** The quantity of each item this invoice took out as saved (given back while it is changed). */
  readonly savedBase = signal<ReadonlyMap<number, number>>(new Map());

  // ── pickers: customer (-1), the item of line i, the ledger of charge c (1000 + c) ──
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
  readonly ledgerMatches = computed(() => {
    const w = this.words(), all = this.incomeLedgers();
    return (w.length ? all.filter(l => { const t = `${l.name} ${l.alias ?? ''} ${l.groupName}`.toLowerCase(); return w.every(x => t.includes(x)); }) : all).slice(0, 40);
  });

  readonly editing = computed(() => this.mode() !== 'view');
  readonly isNew = computed(() => (this.form()?.voucherId ?? 0) === 0);
  readonly cancelled = computed(() => { this.rev(); return this.form()?.status === 3; });
  /** Settled by other receipts or credit notes (not the one saved with the invoice). */
  readonly settled = computed(() => { this.rev(); return +(this.form()?.settled ?? 0); });
  /** The sales returns of this invoice: it is not changed or cancelled while there are any. */
  readonly returns = computed(() => { this.rev(); return this.form()?.returns ?? []; });
  readonly returnsText = computed(() => this.returns().map(r => r.voucherNo).join(', '));
  readonly canReturnGoods = computed(() => this.canReturn() && this.view() === 'form' && this.mode() === 'view' && !!this.form() && !this.isNew() && !this.cancelled());
  readonly lines = computed(() => { this.rev(); return [...(this.form()?.items ?? [])]; });
  readonly charges = computed(() => { this.rev(); return [...(this.form()?.charges ?? [])]; });
  readonly dirty = computed(() => { this.rev(); const f = this.form(); return !!f && this.editing() && JSON.stringify(f) !== this.original(); });
  readonly series = computed<VoucherSeriesPickDto | null>(() => { this.rev(); return this.info()?.series.find(s => s.seriesId === this.form()?.seriesId) ?? null; });
  readonly branchGodowns = computed(() => this.godowns().filter(g => godownOffered(g, this.form()) && g.locationId === (this.form()?.locationId || this.info()?.locationId)));
  readonly branchName = computed(() => this.form()?.locationName || this.branchGodowns()[0]?.locationName || '');
  readonly customer = computed(() => { this.rev(); const id = this.form()?.partyLedgerId; return id ? this.customers().find(s => s.ledgerId === id) ?? null : null; });
  readonly received = computed(() => { this.rev(); return round2(+(this.form()?.receivedAmount || 0)); });
  readonly receivedLedger = computed(() => { this.rev(); const id = this.form()?.receivedLedgerId; return id ? this.cashBank().find(l => l.ledgerId === id) ?? null : null; });
  /** A bank ledger takes an instrument (UPI, NEFT, cheque); cash does not. */
  readonly receivedIsBank = computed(() => this.receivedLedger()?.ledgerKind === 2);
  readonly showReceived = signal(false);

  /** The totals: the server's working when there is one, else the typed line values. */
  readonly sum = computed(() => {
    this.rev();
    const c = this.worked();
    if (c) return { ...c, lines: this.lines().filter(salesItemUsed).length };
    const used = this.lines().filter(salesItemUsed);
    const gross = used.reduce((s, i) => s + lineValue(i.qty, i.rate, 0), 0);
    const taxable = used.reduce((s, i) => s + lineValue(i.qty, i.rate, i.discountPct), 0);
    const ch = this.charges().reduce((s, x) => s + (+x.amount || 0), 0);
    // a saved invoice: the tax from its HSN summary, the round off from its amount
    const f = this.form();
    const h = !this.editing() && f?.hsn?.length ? f.hsn : null;
    const t = (k: 'taxable' | 'cgst' | 'sgst' | 'igst' | 'cess') => round2((h ?? []).reduce((s, x) => s + +(x[k] ?? 0), 0));
    if (h && f) {
      const tax = t('cgst') + t('sgst') + t('igst') + t('cess');
      return { lines: used.length, gross, discount: gross - taxable, charges: ch, taxable: t('taxable'), cgst: t('cgst'), sgst: t('sgst'), igst: t('igst'), cess: t('cess'),
        roundOff: round2(+f.amount - t('taxable') - tax), items: [], total: +f.amount, taxMode: '', placeOfSupply: null, interState: t('igst') > 0, docKind: null, gstr1Table: null,
        invoiceNote: null, dueDate: null, balance: 0, balanceAfter: 0, creditLimit: null, creditMode: 1, hsn: [], postings: [], warnings: [], problems: [] } as SalesInvoiceComputed & { lines: number };
    }
    return { lines: used.length, gross, discount: gross - taxable, charges: ch, taxable: taxable + ch, cgst: 0, sgst: 0, igst: 0, cess: 0, roundOff: 0,
      items: [], total: taxable + ch, taxMode: '', placeOfSupply: null, interState: false, docKind: null, gstr1Table: null, invoiceNote: null, dueDate: null,
      balance: 0, balanceAfter: 0, creditLimit: null, creditMode: 1, hsn: [], postings: [], warnings: [], problems: [] } as SalesInvoiceComputed & { lines: number };
  });
  readonly total = computed(() => this.editing() || !this.form() ? this.sum().total : +this.form()!.amount);
  readonly toReceive = computed(() => Math.max(0, round2(this.total() - this.received() - (this.editing() ? 0 : this.settled()))));
  readonly postings = computed<PurchasePosting[]>(() => {
    this.rev();
    const f = this.form();
    if (f && !this.editing() && f.postings?.length) return f.postings;
    return this.worked()?.postings ?? [];
  });
  readonly hsn = computed(() => this.worked()?.hsn ?? this.form()?.hsn ?? []);
  /** The customer's credit: balance at all branches (without this invoice), after it, the limit. */
  readonly credit = computed(() => {
    this.rev();
    const p = this.party(), w = this.worked();
    if (!p) return null;
    const balance = w ? +w.balance : +p.balance;
    const after = w ? +w.balanceAfter : round2(balance + (this.editing() ? this.total() - this.received() : 0));
    const limit = w ? (w.creditLimit == null ? null : +w.creditLimit) : (p.creditLimit && +p.creditLimit > 0 ? +p.creditLimit : null);
    const block = (w?.creditMode ?? p.creditLimitMode ?? 1) === CREDIT_BLOCK;
    return { balance, after, limit, block, over: limit !== null && after > limit, left: limit === null ? null : round2(limit - after) };
  });
  readonly itemPanel = computed(() => {
    this.rev();
    const all = this.lines();
    const l = all[this.cur()];
    if (!l?.itemId) return null;
    const s = this.stockInfo().get(l.itemId);
    const g = l.godownId ?? this.form()?.godownId ?? null;
    // the server gives back what this invoice took out as saved: the stock without it
    const without = s ? s.batches.filter(b => b.godownId === g).reduce((t, b) => t + +b.qty, 0) : null;
    const at = without === null ? null : without - (this.savedBase().get(l.itemId) ?? 0);
    const goes = all.filter(x => x.itemId === l.itemId && !x.sourceStockOut && (x.godownId ?? this.form()?.godownId) === g).reduce((t, x) => t + salesBase(x), 0);
    const m = this.masters().get(l.itemId);
    return {
      line: this.cur() + 1, name: l.itemName ?? '', unit: m?.unit ?? l.unitSymbol ?? '', keeps: keepsStock(l), godown: this.godownName(g),
      dcNo: l.sourceNo ?? null, dcOut: !!l.sourceStockOut,
      stock: at, after: without === null ? null : without - goes, showAfter: this.editing() && !this.cancelled(),
      source: l.rateSource ? this.sourceText(l.rateSource) : null, rate: s?.rate ?? null,
      lastRate: s?.lastRate ?? null, lastDate: s?.lastDate ?? null, lastNo: s?.lastNo ?? null, lastIncl: !!s?.lastInclGst,
    };
  });
  /** The DC lines not on this invoice, for the Alt+O picker. */
  readonly freeDcLines = computed(() => {
    this.rev();
    const on = new Set((this.form()?.items ?? []).map(i => i.sourceItemId).filter(Boolean));
    return (this.dcLines() ?? []).filter(o => !on.has(o.voucherItemId) && +o.openQty > 0);
  });
  readonly serialLine = computed(() => {
    this.rev();
    const l = this.lines()[this.cur()];
    return l?.itemId && l.trackSerial && keepsStock(l) && (this.editing() || l.serials.length > 0) ? l : null;
  });
  /** The serial numbers in stock at the godown of the serial line, filtered by what is typed; ticked ones first. */
  readonly serialChoices = computed(() => {
    this.rev();
    const l = this.serialLine();
    if (!l) return [];
    const g = l.godownId ?? this.form()?.godownId ?? null;
    const taken = new Set(this.lines().filter(x => x !== l && x.itemId === l.itemId).flatMap(x => x.serials.map(s => s.toUpperCase())));
    const dc = l.sourceItemId ? this.dcLines()?.find(o => o.voucherItemId === l.sourceItemId) : null;
    const inStock = (l.sourceItemId ? dc?.serials ?? [] : serialsAt(this.stockInfo().get(l.itemId), g)).filter(s => !taken.has(s.toUpperCase()));
    const all = [...new Set([...l.serials, ...inStock])];
    const w = this.serialFind().trim().toUpperCase();
    return (w ? all.filter(s => s.toUpperCase().includes(w)) : all).slice(0, 200);
  });

  // ── toolbar ──
  readonly toolbarMode = computed<TransactionMode>(() => this.view() === 'list' ? 'view' : this.mode() === 'new' ? 'edit' : this.mode());
  readonly label = computed(() => this.view() === 'list' ? this.typeName : this.isNew() ? 'New sales invoice' : this.form()?.voucherNo ?? this.typeName);
  readonly caption = computed(() => this.view() === 'list' ? 'Finance › Vouchers' : 'Finance › Vouchers › Sales Invoice');
  readonly locked = computed(() => !!this.form() && !this.isNew() && this.mode() === 'view' && isLockedDay(this.form()!.voucherDate, this.lockedUpTo()));
  private rowOpen(r: SalesInvoiceRow | null): boolean { return !!r && r.status !== 3 && !isLockedDay(r.voucherDate, this.lockedUpTo()); }
  readonly canEdit = computed(() => this.canChange() && (this.view() === 'list'
    ? this.rowOpen(this.selectedRow())
    : this.mode() === 'view' && !!this.form() && !this.isNew() && !this.cancelled() && !this.locked() && !this.returns().length));
  readonly canSave = computed(() => this.view() === 'form' && this.editing() && (this.isNew() ? this.canAdd() : this.canChange()));
  readonly canCancel = computed(() => {
    if (!this.canVoid()) return false;
    if (this.view() === 'list') return this.rowOpen(this.selectedRow());
    return this.mode() === 'view' && !!this.form() && !this.isNew() && !this.cancelled() && !this.locked() && !this.settled() && !this.returns().length;
  });
  readonly position = computed(() => this.view() === 'list' || this.editing()
    ? { prev: null, next: null } : { prev: this.form()?.previousId ?? null, next: this.form()?.nextId ?? null });

  constructor() {
    this.searchTyped.pipe(debounceTime(250), takeUntilDestroyed(this.destroyRef)).subscribe(() => this.loadList());
    this.recalcAsked.pipe(debounceTime(350), takeUntilDestroyed(this.destroyRef)).subscribe(() => this.compute());
    forkJoin({ me: this.api.me(), info: softRefusal(this.api.newSalesInvoice()) }).subscribe({
      next: r => {
        const rt = r.me.data?.salesInvoice;
        this.enabled.set(!!r.me.data?.enabled);
        this.lockedUpTo.set(r.me.data?.lockedUpTo ?? null);
        this.rights.set({ view: !!rt?.view, create: !!rt?.create, edit: !!rt?.edit, delete: !!rt?.delete });
        this.canReturn.set(!!r.me.data?.salesReturn?.create);
        if (!rt?.view) { this.error.set('You do not have View on Finance › Sales Invoice. Ask the owner to tick it in Users & Roles.'); this.loading.set(false); return; }
        if (r.info.success && r.info.data) this.info.set(r.info.data);
        this.loading.set(false);
        this.loadMasters();
        this.loadList();
        this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(p => {
          const backTo = financeBackTo(p.get('back'), p.get('backName'));
          if (backTo) this.backTo.set(backTo);   // kept while the page moves between documents
          this.newDate = financeNewDate(p.get('date'));
          const party = Number(p.get('party')), dc = Number(p.get('dc'));
          this.fromDc = party > 0 && dc > 0 ? { party, dc } : null;
          this.newParty = party > 0 && !dc ? party : 0;
          if (p.get('open') !== this.openKey) { this.openKey = p.get('open'); this.openFromRoute(this.openKey); }
        });
      },
      error: () => { this.error.set('Could not load Finance. Please try again.'); this.loading.set(false); },
    });
  }

  private async loadMasters(): Promise<void> {
    this.api.getGodowns().subscribe(r => { if (r.success && r.data) { this.godowns.set(r.data.godowns); this.defaultGodown(); } });
    this.api.itemList({ take: 5000 }).subscribe(r => { if (r.success && r.data) this.items.set(r.data.rows.filter(i => i.isActive)); });
    this.api.salesInvoiceSalesmen().subscribe(r => { if (r.success && r.data) this.salesmen.set(r.data); });
    this.api.salesInvoiceProjects().subscribe({ next: r => { if (r.success && r.data) this.projects.set(r.data); }, error: () => { } });
    await this.loadLedgers();
  }
  /** Customers, the income ledgers and the cash and bank ledgers. */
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
    this.cashBank.set(all.filter(l => l.isActive && (l.ledgerKind === 2 || l.ledgerKind === 3)));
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
    return { showCancelled: this.showCancelled(), seriesId: this.seriesFilter(), from: from || null, to: to || null, search: this.search().trim() || null, skip, take };
  }

  loadList(more = false): void {
    this.listBusy.set(true);
    this.api.listSalesInvoices(this.query(more ? this.rows().length : 0, PAGE)).subscribe({
      next: r => {
        this.listBusy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the invoices.', 'error'); return; }
        this.rows.set(more ? [...this.rows(), ...r.data.rows] : r.data.rows);
        this.allCount.set(r.data.allCount);
        this.listTotal.set(+r.data.total);
        this.hasMore.set(r.data.hasMore);
        if (!more) this.cursor.set(0);
      },
      error: () => { this.listBusy.set(false); this.toasts.flash('Could not load the invoices.', 'error'); },
    });
  }

  onSearch(v: string): void { this.search.set(v); this.searchTyped.next(v); }
  toggleCancelled(): void { this.showCancelled.set(!this.showCancelled()); this.loadList(); }
  setSeriesFilter(id: number | null): void { this.seriesFilter.set(id); this.loadList(); }
  setPeriod(p: Period): void { this.period.set(p); if (p !== 'range') this.loadList(); }
  setRange(part: 'from' | 'to', v: string): void { this.range.set({ ...this.range(), [part]: v }); if (this.range().from && this.range().to) this.loadList(); }
  pick(i: number): void { this.cursor.set(i); }
  open(id: number | 'new' | null, replaceUrl = false): Promise<boolean> {
    return this.router.navigate([], { relativeTo: this.route, queryParams: { open: id, party: null, dc: null }, queryParamsHandling: 'merge', replaceUrl });
  }
  /** What is left of the bill; null for a customer who is not bill-wise (nothing is kept per invoice). */
  readonly pendingShown = computed(() => { const p = this.party(); return p && !p.isBillWise ? null : this.toReceive(); });
  statusText(r: { status: number; amount: number; toReceive: number | null }): string {
    if (r.status === 3) return 'Cancelled';
    const s = payState(+r.amount, r.toReceive);
    return s === null ? 'On account' : s === 'paid' ? 'Paid' : s === 'part' ? 'Part paid' : 'To receive';
  }
  statusClass(r: { status: number; amount: number; toReceive: number | null }): string {
    if (r.status === 3) return 'stt can';
    const s = payState(+r.amount, r.toReceive);
    return s === 'paid' ? 'stt done' : s === 'part' ? 'stt apr' : 'stt';
  }

  private async allRows(): Promise<SalesInvoiceRow[]> {
    let rows: SalesInvoiceRow[] = [];
    for (let i = 0; i < 50; i++) {
      const r: ApiResponse<SalesInvoicePage> = await firstValueFrom(this.api.listSalesInvoices(this.query(rows.length, 1000)));
      if (!r.success || !r.data) throw new Error(r.message || 'Could not load the invoices.');
      rows = rows.concat(r.data.rows);
      if (!r.data.hasMore) break;
    }
    return rows;
  }
  private filterText(): string {
    const { from, to } = periodRange(this.period(), new Date(), this.range());
    const s = this.info()?.series.find(x => x.seriesId === this.seriesFilter());
    return [s ? s.name + ' series' : '', this.showCancelled() ? 'with cancelled' : '', from && to ? `${dmy(from)} to ${dmy(to)}` : '',
      this.search().trim() ? `"${this.search().trim()}"` : ''].filter(Boolean).join(' · ');
  }

  async exportList(): Promise<void> {
    try {
      const rows = (await this.allRows()).map(r => ({
        date: dmy(r.voucherDate), number: r.voucherNo ?? '', customer: r.partyName ?? '', gstin: r.partyGstin ?? '', salesman: r.salesmanName ?? '',
        taxable: +r.taxable, gst: +r.gst, amount: +r.amount, toReceive: r.status === 3 ? 0 : r.toReceive == null ? null : +r.toReceive, status: this.statusText(r),
      }));
      await exportExcel({
        key: 'sales-invoices', title: 'Sales invoices', filters: this.filterText(), companyName: '', rows, fileName: `Sales-invoices-${ymd(new Date())}.xlsx`,
        columns: [{ key: 'date', title: 'Date' }, { key: 'number', title: 'Number' }, { key: 'customer', title: 'Customer' }, { key: 'gstin', title: 'GSTIN' },
          { key: 'salesman', title: 'Salesman' }, { key: 'taxable', title: 'Taxable', kind: 'money' }, { key: 'gst', title: 'GST', kind: 'money' },
          { key: 'amount', title: 'Amount', kind: 'money' }, { key: 'toReceive', title: 'To receive', kind: 'money' }, { key: 'status', title: 'Status' }],
      });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }

  // ── form ──

  private openFromRoute(id: string | null): void {
    this.conflict.set('');
    this.warnings.set([]);
    this.cancelAsk.set(false);
    this.dcPick.set(false);
    this.showPostings.set(false);
    this.history.set(null);
    this.pickAt.set(null);
    this.worked.set(null);
    if (!id) { this.view.set('list'); this.form.set(null); this.mode.set('view'); return; }
    this.view.set('form');
    if (id === 'new') { this.startNew(); return; }
    this.loadInvoice(Number(id), this.editNext && this.canChange());
    this.editNext = false;
  }

  private startNew(): void {
    const info = this.info();
    const g = this.branchGodownsOf(info?.locationId ?? 0);
    const f: SalesInvoice = {
      voucherId: 0, locationId: info?.locationId, seriesId: info?.seriesId ?? null, voucherDate: this.takeNewDate() ?? ymd(info?.voucherDate ?? new Date()), amount: 0, status: 1,
      partyLedgerId: null, partyRefNo: null, partyRefDate: null, dueDate: null, itemLedgerId: null, finProjectId: null, salesmanId: null, shipToAddressId: null, placeOfSupply: null,
      godownId: (g.find(x => x.isDefault) ?? g[0])?.godownId ?? null, receivedAmount: 0, receivedLedgerId: null, receivedInstrument: null, receivedRef: null,
      items: [blankSalesItem()], charges: [],
    };
    this.party.set(null);
    this.dcLines.set(null);
    this.stockInfo.set(new Map());
    this.savedBase.set(new Map());
    this.worked.set(null);
    this.showReceived.set(false);
    this.setForm(f, 'new');
    this.original.set(JSON.stringify(f));
    const from = this.fromDc;
    this.fromDc = null;
    if (from) this.invoiceDc(from.party, from.dc);
    else if (this.newParty) this.startWith(this.newParty);
    else this.focus('party');
  }
  /** The customer a report asked a new invoice for (F8 in the ledger report). */
  private newParty = 0;
  private startWith(party: number): void {
    const f = this.form();
    this.newParty = 0;
    if (!f) return;
    f.partyLedgerId = party;
    f.partyName = this.customers().find(c => c.ledgerId === party)?.name ?? null;
    this.original.set(JSON.stringify(f));
    this.touch();
    this.loadParty(true);
    this.focus('item0');
  }

  /** Make invoice (from the delivery note page): the customer and every line of that DC not invoiced. */
  private invoiceDc(party: number, dc: number): void {
    const f = this.form();
    if (!f) return;
    f.partyLedgerId = party;
    f.partyName = this.customers().find(c => c.ledgerId === party)?.name ?? null;
    this.touch();
    this.loadParty(true);
    this.api.salesDcLines(party, 0).subscribe({
      next: r => {
        if (this.form() !== f || !this.isNew()) return;
        const lines = r.success && r.data ? r.data : [];
        this.dcLines.set(lines);
        const mine = lines.filter(x => x.sourceId === dc && +x.openQty > 0);
        if (!mine.length) { this.toasts.flash('That delivery note has nothing left to invoice.', 'error'); return; }
        this.addDcLines(mine);
        this.original.set('');
      },
      error: () => this.toasts.flash('Could not load the delivery note lines.', 'error'),
    });
  }
  private branchGodownsOf(loc: number): GodownDto[] { return this.godowns().filter(g => usable(g) && g.locationId === loc); }

  private loadInvoice(id: number, edit = false): void {
    this.busy.set(true);
    this.api.getSalesInvoice(id).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Invoice not found.', 'error'); this.open(null); return; }
        const p = r.data;
        p.voucherDate = ymd(p.voucherDate);
        p.partyRefDate = p.partyRefDate ? ymd(p.partyRefDate) : null;
        p.dueDate = p.dueDate ? ymd(p.dueDate) : null;
        p.receivedAmount = +(p.receivedAmount ?? 0);
        p.items = (p.items ?? []).map(i => ({ ...i, godownId: i.godownId && (i.sourceItemId || i.godownId !== p.godownId) ? i.godownId : null, openQty: i.openQty == null ? null : +i.openQty, qty: +i.qty, freeQty: 0, rate: +i.rate, discountPct: +i.discountPct, factor: +i.factor,
          amount: +i.amount, taxable: +i.taxable, expiryDate: i.expiryDate ? ymd(i.expiryDate) : null, serials: i.serials ?? [] }));
        p.items.forEach(keepRate);
        p.charges = (p.charges ?? []).map(c => ({ ...c, amount: +c.amount }));
        const saved = new Map<number, number>();
        if (p.status !== 3) p.items.forEach(i => saved.set(i.itemId, (saved.get(i.itemId) ?? 0) + salesBase(i)));
        this.savedBase.set(saved);
        this.worked.set(null);
        this.stockInfo.set(new Map());
        this.showReceived.set(p.receivedAmount > 0);
        this.setForm(p, edit && p.status !== 3 ? 'edit' : 'view');
        const at = this.rows().findIndex(x => x.voucherId === id);
        if (at >= 0) this.cursor.set(at);
        this.loadHistory(id);
        this.loadParty();
        p.items.forEach(i => this.loadItemInfo(i.itemId));
        if (this.editing()) this.recalc();
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not load the invoice.', 'error'); },
    });
  }

  private setForm(f: SalesInvoice, mode: TransactionMode): void {
    this.form.set(f);
    this.mode.set(mode);
    this.original.set(JSON.stringify(f));
    this.cur.set(0);
    this.serialFind.set('');
    if (mode !== 'view' && !f.items.some(i => !salesItemUsed(i))) f.items.push(blankSalesItem());
    this.touch();
  }

  touch(): void { this.rev.update(v => v + 1); }
  /** A figure changed: show it now and ask the server for the tax (debounced). */
  changed(): void { this.touch(); this.recalc(); }
  private calcDue = false;
  private recalc(): void { this.calcDue = true; this.recalcAsked.next(); }
  setSeries(id: number): void { const f = this.form(); if (f) { f.seriesId = id; this.touch(); } }

  /** Asks the server for the tax, the totals and the credit; resolves when the answer is in. */
  private compute(): Promise<void> {
    this.calcDue = false;
    const f = this.form();
    if (!f || !f.partyLedgerId || !f.items.some(i => i.itemId > 0 && +i.qty > 0)) { this.worked.set(null); this.touch(); return Promise.resolve(); }
    const body = salesToSave(f);
    body.items = body.items.filter(i => i.itemId > 0);
    this.computing.set(true);
    return new Promise(done => this.api.computeSalesInvoice(body).subscribe({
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
    const n = at < 0 ? this.customerMatches().length : at >= 1000 ? this.ledgerMatches().length : this.itemMatches().length;
    if (e.key === 'ArrowDown') { e.preventDefault(); this.pickCursor.set(Math.min(n - 1, this.pickCursor() + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); this.pickCursor.set(Math.max(0, this.pickCursor() - 1)); }
    else if (e.key === 'Enter' && n) {
      e.preventDefault();
      if (at < 0) this.pickCustomer(this.customerMatches()[this.pickCursor()]);
      else if (at >= 1000) this.pickChargeLedger(at - 1000, this.ledgerMatches()[this.pickCursor()]);
      else this.pickItem(at, this.itemMatches()[this.pickCursor()]);
    } else if (e.key === 'Escape' && this.pickAt() !== null) { e.preventDefault(); e.stopPropagation(); this.pickAt.set(null); }
  }

  async pickCustomer(l: LedgerRowDto | undefined): Promise<void> {
    const f = this.form();
    if (!f || !l) return;
    this.pickAt.set(null);
    if (f.partyLedgerId === l.ledgerId) return;
    if (f.items.some(i => i.sourceItemId)) {
      if (!(await this.ask.confirm('The lines picked from the delivery notes of the other customer will be removed. Change the customer?'))) return;
      f.items = f.items.filter(i => !i.sourceItemId);
      if (!f.items.some(i => !salesItemUsed(i))) f.items.push(blankSalesItem());
    }
    f.partyLedgerId = l.ledgerId;
    f.partyName = l.name;
    f.partyGstin = l.gstin ?? null;
    f.dueDate = null;
    f.shipToAddressId = null;
    f.shipTo = null;
    // rates and last rates are per customer
    this.stockInfo.set(new Map());
    f.items.filter(i => i.itemId).forEach(i => this.loadItemInfo(i.itemId));
    this.changed();
    this.loadParty(true);
    this.focus('partyRefNo');
  }

  /** The customer's credit, balance and ship-to addresses; on a new pick the default ship-to is taken. */
  private loadParty(pick = false): void {
    const f = this.form();
    const id = f?.partyLedgerId;
    this.party.set(null);
    if (!id) return;
    this.loadDcLines();
    // the balance without this invoice while it is changed; as it stands now when it is only looked at
    this.api.salesParty(id, this.editing() ? f?.voucherId ?? 0 : 0).subscribe({
      next: r => {
        if (this.form()?.partyLedgerId !== id || !r.success || !r.data) return;
        this.party.set(r.data);
        const keep = !this.dirty();
        if (!this.form()!.partyName) this.form()!.partyName = r.data.name;
        if (pick && this.editing()) {
          const d = r.data.shipTo.find(s => s.isDefault);
          if (d && r.data.shipTo.length) this.setShipTo(d.addressId, false);
        }
        if (keep) this.original.set(JSON.stringify(this.form()));
        this.touch();
      },
      error: () => {},
    });
  }
  readonly shipToList = computed(() => this.party()?.shipTo ?? []);
  readonly billTo = computed(() => { const p = this.party(); return p ? [p.address, p.pin].filter(Boolean).join(' ') : ''; });
  setShipTo(id: number | null, recalc = true): void {
    const f = this.form();
    if (!f) return;
    const s = this.shipToList().find(x => x.addressId === id);
    f.shipToAddressId = s ? s.addressId : null;
    f.shipTo = s ? [s.label, s.address, s.pin].filter(Boolean).join(' · ') : null;
    if (recalc) this.changed(); else this.recalc();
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
    l.serials = []; l.batchNo = null; l.expiryDate = null; l.rateSource = null;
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
    if (f && f.items.length < MAX_SALES_LINES && (!f.items.length || salesItemUsed(f.items[f.items.length - 1]))) f.items.push(blankSalesItem());
  }

  /** The item's units and tracking (once per item) and its rate, batches and serials in stock (per customer). */
  private loadItemInfo(itemId: number, line?: number): void {
    if (!itemId) return;
    const m = this.masters().get(itemId), s = this.stockInfo().get(itemId);
    if (m && s) { this.applyInfo(itemId, m, s, line); return; }
    const f = this.form();
    const party = f?.partyLedgerId ?? null;
    forkJoin({
      d: m ? Promise.resolve(null) : firstValueFrom(this.api.itemGet(itemId)),
      s: s ? Promise.resolve(null) : firstValueFrom(this.api.salesItemInfo(itemId, party, f?.voucherId ?? 0, f?.voucherDate ?? null, f?.items[line ?? -1]?.qty ?? null)),
    }).subscribe({
      next: ({ d, s: si }) => {
        let master = m;
        const it = d?.data?.item;
        if (!master && it) {
          const base: UnitPick = { unitId: it.baseUnitId, symbol: it.unitSymbol ?? '', factor: 1 };
          const units = [base, ...(it.units ?? []).filter(u => u.unitId !== it.baseUnitId).map((u: ItemUnit) => ({ unitId: u.unitId, symbol: u.unitSymbol ?? '', factor: +u.factor }))];
          const su = (it.units ?? []).find(u => u.isSalesDefault);
          master = { units, salesUnitId: su?.unitId ?? it.baseUnitId, unit: it.unitSymbol ?? '', trackBatch: !!it.trackBatch, trackSerial: !!it.trackSerial,
            trackExpiry: !!it.trackExpiry, maintainStock: !!it.maintainStock, kind: +it.kind };
          const mm = new Map(this.masters()); mm.set(itemId, master); this.masters.set(mm);
        }
        let stock = s;
        if (!stock && si?.success && si.data && this.form()?.partyLedgerId === party) {
          stock = si.data;
          const sm = new Map(this.stockInfo()); sm.set(itemId, stock); this.stockInfo.set(sm);
        }
        if (master && stock) this.applyInfo(itemId, master, stock, line);
        else this.touch();
      },
      error: () => {},
    });
  }
  private applyInfo(itemId: number, info: ItemMaster, stock: SalesItemInfo, line?: number): void {
    const f = this.form();
    if (!f) return;
    const keep = !this.dirty();
    for (const l of f.items.filter(x => x.itemId === itemId)) {
      l.trackBatch = info.trackBatch; l.trackSerial = info.trackSerial; l.trackExpiry = info.trackExpiry; l.maintainStock = info.maintainStock && info.kind === 1; l.itemKind = info.kind;
    }
    const l = line === undefined ? null : f.items[line];
    if (l && this.editing() && l.itemId === itemId && !l.sourceItemId) {
      const may = this.picked.take(l, itemId);
      const u = info.units.find(x => x.unitId === info.salesUnitId) ?? info.units[0];
      if (u && may.unit) { l.unitId = u.unitId; l.unitSymbol = u.symbol; l.factor = u.factor; }
      if (may.rate) {
        const r = rateOf(stock, l.factor);
        if (r > 0) { l.rate = r; l.rateIncludesGst = !!stock.rateIncludesGst; l.rateSource = stock.source; }
        if (stock.discountPct && !+l.discountPct) l.discountPct = +stock.discountPct;
      }
      // one batch in stock at the godown: take it
      if (keepsStock(l) && l.trackBatch && !l.batchNo) {
        const b = this.batchesOf(l);
        if (b.length === 1) l.batchNo = b[0].batchNo;
      }
      this.recalc();
    }
    if (keep && this.mode() === 'view') this.original.set(JSON.stringify(f));
    this.touch();
  }
  unitsOf(l: SalesItem): UnitPick[] {
    return this.masters().get(l.itemId)?.units ?? (l.unitId ? [{ unitId: l.unitId, symbol: l.unitSymbol ?? '', factor: +l.factor || 1 }] : []);
  }
  setUnit(i: number, unitId: number): void {
    const l = this.form()?.items[i];
    const u = l ? this.unitsOf(l).find(x => x.unitId === unitId) : null;
    if (!l || !u) return;
    const old = +l.factor || 1;
    l.unitId = u.unitId; l.unitSymbol = u.symbol; l.factor = u.factor;
    if (+l.rate > 0 && old !== u.factor) l.rate = round2(+l.rate / old * u.factor);
    this.changed();
  }
  setGodown(i: number): void {
    const l = this.form()?.items[i];
    if (!l) return;
    // the serials and batch belong to the old godown
    l.serials = [];
    if (l.batchNo && !this.batchesOf(l).some(b => (b.batchNo ?? '') === l.batchNo)) l.batchNo = null;
    this.changed();
  }
  /** The day the line's batch expired, when it is before the voucher's date: a warning, the save is not refused. */
  expired(l: SalesItem): string | null { return expiredOn(this.stockInfo().get(l.itemId)?.batches, l.batchNo, this.form()?.voucherDate ?? ''); }
  /** The batches of the line's item in stock at its godown. */
  batchesOf(l: SalesItem) {
    const g = l.godownId ?? this.form()?.godownId ?? null;
    return (this.stockInfo().get(l.itemId)?.batches ?? []).filter(b => b.godownId === g && (b.batchNo ?? '') !== '' && (+b.qty > 0 || b.batchNo === l.batchNo));
  }
  batchLeft(l: SalesItem): number | null { return batchQty(this.stockInfo().get(l.itemId), l.godownId ?? this.form()?.godownId ?? null, l.batchNo); }
  removeLine(i: number): void {
    const f = this.form();
    if (!f) return;
    f.items.splice(i, 1);
    if (!f.items.length || salesItemUsed(f.items[f.items.length - 1])) f.items.push(blankSalesItem());
    this.cur.set(Math.min(this.cur(), f.items.length - 1));
    this.changed();
  }
  /** The GST rate picked in the box of the line. */
  chooseRate(l: GstRateLine, rate: number): void { l.gstRateChoice = rate; l.gstRate = rate; l.gstRateKept = false; this.changed(); }
  /** The taxable value of a line; while its GST rate is not chosen, what was typed (unknown when GST is in the rate). */
  taxableText(l: SalesItem): string { return !needsRate(l) ? money(l.taxable) : l.rateIncludesGst ? '—' : money(lineValue(l.qty, l.rate, l.discountPct)); }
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
  focusLine(i: number): void { if (this.cur() !== i) { this.cur.set(i); this.serialFind.set(''); } }
  godownName(id: number | null | undefined): string { return this.godowns().find(g => g.godownId === id)?.name ?? ''; }
  isGoods(l: SalesItem): boolean { return (l.itemKind ?? 1) === 1; }
  sourceText(s: string | null | undefined): string {
    return s === 'Party' ? "rate from the customer's price list" : s === 'Default' ? 'rate from the default price list' : s === 'Item' ? "item's sale rate" : '';
  }

  // ── Alt+O: the customer's delivery note lines not invoiced ──

  private loadDcLines(offer = false): void {
    const f = this.form();
    const id = f?.partyLedgerId;
    if (!id) { this.dcLines.set(null); return; }
    this.api.salesDcLines(id, f?.voucherId ?? 0).subscribe({
      next: r => {
        if (this.form()?.partyLedgerId !== id) return;
        this.dcLines.set(r.success && r.data ? r.data : []);
        if (offer) this.openDcPick();
        else this.touch();
      },
      error: () => this.dcLines.set([]),
    });
  }
  openDcPick(): void {
    const f = this.form();
    if (!f || !this.editing()) return;
    if (!f.partyLedgerId) { this.toasts.flash('Choose the customer first: the lines of its delivery notes show here.', 'error'); this.focus('party'); return; }
    if (this.dcLines() === null) { this.loadDcLines(true); return; }
    this.dcTicked.set(new Set(this.freeDcLines().map(o => o.voucherItemId)));
    this.dcPick.set(true);
  }
  tickDc(id: number): void { const s = new Set(this.dcTicked()); if (s.has(id)) s.delete(id); else s.add(id); this.dcTicked.set(s); }
  addTickedDc(): void {
    const picked = this.freeDcLines().filter(o => this.dcTicked().has(o.voucherItemId));
    this.dcPick.set(false);
    if (picked.length) this.addDcLines(picked);
  }
  private addDcLines(picked: DcOpenLine[]): void {
    const f = this.form();
    if (!f) return;
    f.items = f.items.filter(salesItemUsed);
    for (const o of picked) {
      if (f.items.length >= MAX_SALES_LINES) break;
      f.items.push(lineFromDc(o));
    }
    this.ensureBlank();
    picked.forEach(o => this.loadItemInfo(o.itemId));
    const first = f.items.findIndex(x => x.sourceItemId === picked[0]?.voucherItemId);
    if (first >= 0) { this.cur.set(first); this.focus('qty' + first); }
    this.changed();
  }

  // ── charges (Alt+H) ──

  addCharge(): void {
    const f = this.form();
    if (!f || !this.editing()) return;
    if (f.charges.length >= MAX_SALES_CHARGES) { this.toasts.flash(`An invoice has at most ${MAX_SALES_CHARGES} charges.`, 'error'); return; }
    f.charges.push({ ledgerId: 0, ledgerName: '', amount: null as unknown as number, addToCost: false });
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
  chargeGroup(c: PurchaseCharge): string { return this.incomeLedgers().find(l => l.ledgerId === c.ledgerId)?.groupName ?? ''; }

  // ── Alt+R: received now ──

  /** The switch in the summary: on opens Received now (Alt+R); off takes the money now out. */
  toggleReceived(): void {
    const f = this.form();
    if (!f || !this.editing()) return;
    if (this.showReceived() || this.received() > 0) {
      this.showReceived.set(false);
      f.receivedAmount = 0;
      this.changed();
    } else this.openReceived();
  }
  /** The invoice amount in words, under the amount in the summary. */
  readonly amountWords = computed(() => amountInWords(this.total()));
  /** Two letters for the customer strip, e.g. "Joseph Engineering Works" gives "JE". */
  initials(name: string): string {
    const w = (name || '').trim().split(/\s+/).filter(x => /[A-Za-z0-9]/.test(x));
    return ((w[0]?.[0] ?? '') + (w[1]?.[0] ?? '')).toUpperCase() || '?';
  }
  /** How much of the credit limit the balance after this invoice uses, 0 to 100. */
  creditPct(after: number, limit: number): number { return limit > 0 ? Math.max(0, Math.min(100, Math.round(after / limit * 100))) : 0; }

  openReceived(): void {
    const f = this.form();
    if (!f || !this.editing()) return;
    this.showReceived.set(true);
    if (!f.receivedLedgerId) {
      const cash = this.cashBank().find(l => l.ledgerKind === 3) ?? this.cashBank()[0];
      if (cash) f.receivedLedgerId = cash.ledgerId;
    }
    this.touch();
    this.focus('receivedAmount');
  }
  /** The balance of the invoice, typed into Received now. */
  receiveAll(): void { const f = this.form(); if (f) { f.receivedAmount = round2(this.total()); this.changed(); } }
  setReceivedLedger(id: number | null): void {
    const f = this.form();
    if (!f) return;
    f.receivedLedgerId = id;
    if (this.cashBank().find(l => l.ledgerId === id)?.ledgerKind !== 2) f.receivedInstrument = null;
    else if (!f.receivedInstrument) f.receivedInstrument = 5;
    this.changed();
  }
  openReturn(id: number): void { this.router.navigate(['/finance/vouchers/sales-return'], { queryParams: { open: id } }); }
  /** Return goods (Alt+U): a new sales return with this customer and every line of this invoice that can still come back. */
  returnGoods(): void {
    const f = this.form();
    if (!f || !this.canReturnGoods()) return;
    this.router.navigate(['/finance/vouchers/sales-return'], { queryParams: { open: 'new', party: f.partyLedgerId, invoice: f.voucherId } });
  }
  openReceipt(): void { const id = this.form()?.receiptId; if (id) this.router.navigate(['/finance/vouchers/receipt'], { queryParams: { open: id } }); }

  // ── Alt+S: serial numbers ticked from those in stock ──

  isTicked(s: string): boolean { return !!this.serialLine()?.serials.some(x => x.toUpperCase() === s.toUpperCase()); }
  tickSerial(s: string): void {
    const l = this.serialLine();
    if (!l || !this.editing()) return;
    if (this.isTicked(s)) l.serials = l.serials.filter(x => x.toUpperCase() !== s.toUpperCase());
    else {
      if (l.serials.length >= salesBase(l)) { this.toasts.flash(`${l.itemName} needs ${qtyText(salesBase(l))}: raise the quantity first.`, 'error'); return; }
      l.serials = [...l.serials, s];
    }
    this.touch();
  }
  /** Enter in the find box ticks the one match (or a scanned serial). */
  serialKey(e: KeyboardEvent): void {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const c = this.serialChoices().filter(s => !this.isTicked(s));
    const w = this.serialFind().trim().toUpperCase();
    const hit = c.find(s => s.toUpperCase() === w) ?? (c.length === 1 ? c[0] : null);
    if (hit) { this.tickSerial(hit); this.serialFind.set(''); }
    else if (w) this.toasts.flash(`Serial number ${this.serialFind().trim()} is not in stock at this godown.`, 'error');
  }
  focusSerials(): void {
    const need = (l: SalesItem) => l.trackSerial && keepsStock(l);
    const at = this.lines().findIndex((l, n) => n >= this.cur() && need(l) && l.serials.length !== salesBase(l));
    const n = at >= 0 ? at : this.lines().findIndex(need);
    if (n < 0) { this.toasts.flash('No line here takes serial numbers.', 'error'); return; }
    this.cur.set(n);
    this.focus('serialFind');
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
    this.loadParty();
    if (!f.items.some(i => !salesItemUsed(i))) f.items.push(blankSalesItem());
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
    if (f) this.loadInvoice(f.voucherId);
  }

  /** confirmCredit: the person said save anyway to going over the customer's credit limit (Warn). */
  onSave(confirmCredit = false): void {
    const f = this.form();
    if (!f || !this.canSave() || this.busy()) return;
    if (!this.enabled()) { this.toasts.flash('Finance is not switched on for this tenant yet.', 'error'); return; }
    if (this.isNew() && this.series()?.method === 3 && !(f.manualNo ?? '').trim()) { this.toasts.flash('Enter the invoice number: this series is numbered by hand.', 'error'); this.focus('manualNo'); return; }
    if (isLockedDay(f.voucherDate, this.lockedUpTo())) { this.toasts.flash(lockedMessage(this.lockedUpTo()!), 'error'); this.focus('voucherDate'); return; }
    // received now is checked against the invoice as worked out after the last change
    if (this.received() > 0 && (this.calcDue || this.computing())) { void this.compute().then(() => this.onSave(confirmCredit)); return; }
    const p = salesProblem(f, ymd(new Date()), this.worked() ? this.total() : 0);
    if (p) {
      this.toasts.flash(p, 'error');
      const at = f.items.findIndex(x => needsRate(x));
      if (at >= 0 && p.includes('choose the GST rate')) { this.cur.set(at); this.focus('gst' + at); }
      return;
    }
    const body = salesToSave(f);
    body.confirmCredit = confirmCredit;
    this.busy.set(true);
    this.conflict.set('');
    this.api.saveSalesInvoice(body).subscribe({
      next: async r => {
        this.busy.set(false);
        if (r.data?.needsConfirm && !r.success) {
          if (await this.ask.confirm(r.message || 'The customer goes over the credit limit. Save anyway?')) this.onSave(true);
          return;
        }
        if (!r.success || !r.data) {
          const m = r.message || 'Not saved.';
          if (/Reload to see the latest/.test(m)) this.conflict.set(m);
          this.toasts.flash(m, 'error');
          return;
        }
        this.toasts.flash(r.message || `${r.data.voucherNo} saved.`);
        const id = r.data.voucherId;
        const w = [...(r.data.warnings ?? [])];
        this.stockInfo.set(new Map());
        this.loadList();
        this.api.newSalesInvoice().subscribe(x => { if (x.success && x.data) this.info.set(x.data); });
        if (f.voucherId === id) this.loadInvoice(id);
        else this.open(id, true);
        setTimeout(() => this.warnings.set(w), 50);
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not saved.', 'error'); },
    });
  }

  reload(): void { const id = this.form()?.voucherId; this.conflict.set(''); if (id) this.loadInvoice(id, true); }

  onCancelDoc(): void {
    if (!this.canCancel()) return;
    if (this.view() === 'list') { const r = this.selectedRow(); if (r) this.open(r.voucherId).then(() => setTimeout(() => this.askCancel(), 300)); return; }
    this.askCancel();
  }
  private askCancel(): void {
    if (!this.canCancel()) {
      if (this.returns().length) this.toasts.flash(`${this.form()?.voucherNo} has returns (${this.returnsText()}): cancel the return first.`, 'error');
      else if (this.settled()) this.toasts.flash(`${this.form()?.billRef ?? 'This bill'} is settled by ${money(this.settled())} of other receipts or credit notes. Cancel those first.`, 'error');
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
    this.api.cancelSalesInvoice(f.voucherId, { version: f.version, reason }).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { const m = r.message || 'Not cancelled.'; if (/Reload to see the latest/.test(m)) this.conflict.set(m); this.toasts.flash(m, 'error'); return; }
        this.cancelAsk.set(false);
        this.toasts.flash(r.message || 'Cancelled.');
        this.stockInfo.set(new Map());
        this.loadList();
        this.loadInvoice(f.voucherId);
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
    if (this.view() === 'form' && this.form() && !this.isNew()) this.printer.print(() => this.invoicePrint());
    else if (this.view() === 'list') this.printer.print(() => this.listPrint());
  }

  private async invoicePrint(): Promise<FinancePrintDoc> {
    const f = this.form()!;
    const used = f.items.filter(salesItemUsed);
    const h = f.hsn ?? [];
    const sumOf = (k: 'taxable' | 'cgst' | 'sgst' | 'igst' | 'cess') => h.reduce((s, x) => s + +(x[k] ?? 0), 0);
    const chg = f.charges.reduce((s, c) => s + +c.amount, 0);
    const gross = used.reduce((s, i) => s + lineValue(i.qty, i.rate, 0), 0);
    const tax = sumOf('cgst') + sumOf('sgst') + sumOf('igst') + sumOf('cess');
    const billTo = [f.partyName, [f.partyAddress, f.partyPin].filter(Boolean).join(' '), f.partyGstin ? 'GSTIN ' + f.partyGstin : ''].filter(Boolean).join(' · ');
    const blocks: FinancePrintDoc['blocks'] = [
      { kind: 'fields', fields: [['Invoice no', f.voucherNo ?? ''], ['Date', dmy(f.voucherDate)], ['Bill to', billTo], ['Ship to', f.shipTo || 'Same as bill to'],
        ['Place of supply', f.placeOfSupply ?? ''], ['Due date', f.dueDate ? dmy(f.dueDate) : ''],
        ['Customer order', [f.partyRefNo, f.partyRefDate ? dmy(f.partyRefDate) : ''].filter(Boolean).join(' · ')], ['Salesman', f.salesmanName ?? ''], ...(f.projectName ? [['Project', f.projectName] as [string, string]] : [])] },
      { kind: 'table', columns: [{ title: '#' }, { title: 'Item' }, { title: 'HSN/SAC' }, { title: 'Qty', right: true }, { title: 'Unit' }, { title: 'Rate', right: true },
          { title: 'Disc %', right: true }, { title: 'Taxable', right: true }, { title: 'GST', right: true }, { title: 'Amount', right: true }],
        rows: used.map((l, n) => ({ cells: [String(n + 1),
          [l.itemName ?? '', l.batchNo ? 'batch ' + l.batchNo : '', l.serials.length ? 'S/N ' + l.serials.join(', ') : ''].filter(Boolean).join(' · '),
          l.hsnCode ?? '', qtyText(l.qty), l.unitSymbol ?? '', money(l.rate) + (l.rateIncludesGst ? ' incl.' : ''), l.discountPct ? String(l.discountPct) : '',
          money(l.taxable), l.gstRate != null ? l.gstRate + '%' : '', money(l.amount)] })) },
    ];
    if (f.charges.length) blocks.push({ kind: 'table', columns: [{ title: 'Charge' }, { title: 'Amount', right: true }],
      rows: f.charges.map(c => ({ cells: [c.ledgerName ?? '', money(c.amount)] })) });
    if (h.length) blocks.push({ kind: 'table', columns: [{ title: 'HSN/SAC' }, { title: 'Taxable', right: true }, { title: 'Rate', right: true }, { title: 'CGST', right: true },
        { title: 'SGST', right: true }, { title: 'IGST', right: true }, { title: 'Cess', right: true }],
      rows: h.map(x => ({ cells: [x.hsnCode || '—', money(x.taxable), x.gstRate + '%', money(x.cgst), money(x.sgst), money(x.igst), money(x.cess)] })) });
    const taxable = h.length ? sumOf('taxable') : gross + chg;
    const tot: [string, string][] = [['Taxable', money(taxable)]];
    if (sumOf('cgst')) tot.push(['CGST', money(sumOf('cgst'))], ['SGST', money(sumOf('sgst'))]);
    if (sumOf('igst')) tot.push(['IGST', money(sumOf('igst'))]);
    if (sumOf('cess')) tot.push(['Cess', money(sumOf('cess'))]);
    const ro = round2(+f.amount - taxable - tax);
    if (ro) tot.push(['Round off', money(ro)]);
    tot.push(['Invoice amount', money(+f.amount)]);
    const recd = +(f.receivedAmount || 0), left = Math.max(0, round2(+f.amount - recd - this.settled()));
    if (f.status !== 3 && recd) tot.push([`Received (${f.receiptNo ?? ''})`, money(recd)]);
    if (f.status !== 3 && (recd || this.settled())) tot.push(['Balance to receive', money(left)]);
    blocks.push({ kind: 'fields', fields: tot });
    if (f.narration) blocks.push({ kind: 'fields', fields: [['Narration', f.narration]] });
    if (f.status !== 3 && left > 0 && f.upiId) {
      const text = `Scan to pay ${money(left)} by UPI to ${f.upiId}${f.upiName ? ' (' + f.upiName + ')' : ''} · quote ${f.voucherNo ?? ''}`;
      const image = await QRCode.toDataURL(upiPayLink(f.upiId, f.upiName, left, f.voucherNo), { margin: 1, width: 240 }).catch(() => '');
      blocks.push(image ? { kind: 'qr', image, text } : { kind: 'note', text });
    }
    blocks.push({ kind: 'note', text: 'Customer signature ………………  ·  For the tenant, authorised signatory ………………' });
    if (f.status === 3) blocks.unshift({ kind: 'note', text: `CANCELLED · Reason: ${f.cancelReason ?? ''}` });
    return { title: `Tax invoice · ${f.voucherNo ?? ''}`, subtitle: [dmy(f.voucherDate), f.partyName ?? ''].join(' · '), landscape: true, blocks };
  }

  private async listPrint(): Promise<FinancePrintDoc> {
    const rows = await this.allRows();
    return {
      title: 'Sales invoices', subtitle: this.filterText(), landscape: true, blocks: [{
        kind: 'table',
        columns: [{ title: 'Date' }, { title: 'Number', mono: true }, { title: 'Customer' }, { title: 'Salesman' }, { title: 'Taxable', right: true },
          { title: 'GST', right: true }, { title: 'Amount', right: true }, { title: 'To receive', right: true }, { title: 'Status' }],
        rows: rows.map(r => ({ cells: [dmy(r.voucherDate), r.voucherNo ?? '', r.partyName ?? '', r.salesmanName ?? '', money(+r.taxable), money(+r.gst), money(+r.amount),
          r.status === 3 ? '' : r.toReceive == null ? '—' : money(+r.toReceive), this.statusText(r)] })),
      }],
    };
  }

  private loadHistory(id: number): void {
    this.api.salesInvoiceHistory(id).subscribe(r => {
      const h = salesHistory(r.success && r.data ? r.data : []);
      this.historyChanges = h.changes;
      this.history.set(h.items);
    });
  }

  // ── keys ──

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented) return;
    if (this.cancelAsk()) { if (e.key === 'Escape') { e.preventDefault(); this.cancelAsk.set(false); } return; }
    if (this.dcPick()) {
      if (e.key === 'Escape') { e.preventDefault(); this.dcPick.set(false); }
      else if (e.key === 'Enter') { e.preventDefault(); this.addTickedDc(); }
      return;
    }
    const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
    const alt = (k: string) => e.altKey && !e.ctrlKey && e.key.toLowerCase() === k;
    if (this.view() === 'form' && alt('v')) { e.preventDefault(); this.showPostings.set(!this.showPostings()); return; }
    if (this.view() === 'form' && !this.editing() && alt('u')) { e.preventDefault(); this.returnGoods(); return; }
    if (this.view() === 'form' && this.editing()) {
      if (alt('r')) { e.preventDefault(); this.openReceived(); return; }
      if (alt('h')) { e.preventDefault(); this.addCharge(); return; }
      if (alt('o')) { e.preventDefault(); this.openDcPick(); return; }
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
