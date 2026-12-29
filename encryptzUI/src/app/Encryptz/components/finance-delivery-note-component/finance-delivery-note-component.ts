import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Subject, debounceTime, firstValueFrom, forkJoin } from 'rxjs';
import { FinanceAuditDto, FinanceRights, GodownDto, LedgerPageDto, LedgerRowDto, VoucherSeriesPickDto } from '../../Models/FinanceModels';
import { ItemListRow, ItemUnit } from '../../Models/ItemModels';
import { DC_STATE, DcItem, DcPending, DeliveryNote, DeliveryNoteCounts, DeliveryNoteNew, DeliveryNotePage, DeliveryNoteRow } from '../../Models/DeliveryNoteModels';
import { SalesItemInfo, SalesParty, SalesmanPick } from '../../Models/SalesInvoiceModels';
import { ApiResponse } from '../../Models/ApiModels';
import { FinanceService } from '../../Services/finance-service';
import { softRefusal } from '../../Services/api-soft';
import { FinanceBackTo, financeBackTo, financeBackUrl, financeNewDate } from '../finance-shell-component/finance-back';
import { ToastService } from '../../Services/toast-service';
import { DialogService } from '../../Services/dialog-service';
import { TransactionMode, TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { FinanceHistoryComponent, HistoryChange } from '../finance-shell-component/finance-history';
import { FloatListDirective } from '../finance-shell-component/float-list.directive';
import { phoneWidth } from '../finance-shell-component/finance-phone';
import { PickedLines } from '../finance-shell-component/picked-lines';
import { FinancePrintDoc, FinancePrintService } from '../finance-shell-component/finance-print';
import { exportExcel } from '../crm-reports-component/crm-export';
import { money } from '../finance-ledgers-component/finance-masters';
import { PERIODS, Period, dmy, isLockedDay, lockedMessage, periodRange, round2, ymd } from '../finance-vouchers-component/voucher-rules';
import { qtyText } from '../finance-orders-component/order-rules';
import { rateOf } from '../finance-sales-invoice-component/sales-invoice-rules';
import {
  DC_CHIPS, MAX_DC_LINES, applyDcValues, blankDcItem, dcBase, dcHistory, dcItemUsed, dcProblem, dcSerialsAt, dcStateClass, dcStateName, dcToSave, dcTotals,
} from './dc-rules';
import { godownOffered, usable } from '../finance-godown-transfer-component/godown-transfer-rules';
import { expiredOn } from '../finance-reports-component/batch-expiry-rules';

const PAGE = 100;

interface UnitPick { unitId: number; symbol: string; factor: number; }
interface ItemMaster { units: UnitPick[]; salesUnitId: number; unit: string; trackBatch: boolean; trackSerial: boolean; trackExpiry: boolean; maintainStock: boolean; }

/**
 * Finance › Vouchers › Delivery Note (approved mock docs/mockups/finance-delivery-note.html, ProjectDB 99).
 * The challan that goes with the goods to a customer before the invoice; nothing is posted to the accounts. Whether it takes the
 * stock out follows Finance Settings › Stock reduces on (Despatch: the DC takes it out; Invoice: a challan only, the invoice made from
 * it takes it out); each DC keeps what it did on the day. Lines carry the item's sale rate (marked when it includes GST); batches and serial numbers are
 * picked from those in stock. Make invoice (Alt+I) opens a new Sales Invoice with the lines of this DC not yet invoiced.
 * Keys: Alt+N new, Alt+E edit, Ctrl+A save, Esc discard, Alt+D cancel, Alt+P print, Alt+I make invoice, Alt+S serial numbers,
 * PgUp/PgDn, Ctrl+F, F2 date.
 */
@Component({
  selector: 'app-finance-delivery-note',
  standalone: true,
  imports: [FormsModule, TransactionToolbarComponent, FinanceHistoryComponent, FloatListDirective, NgTemplateOutlet],
  templateUrl: './finance-delivery-note-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', '../finance-vouchers-component/finance-voucher-component.scss',
    '../finance-orders-component/finance-order-component.scss', '../finance-grv-component/finance-grv-component.scss',
    '../finance-purchase-component/finance-purchase-component.scss', '../finance-sales-invoice-component/finance-sales-invoice-component.scss', '../finance-shell-component/finance-phone-lines.scss',
    './finance-delivery-note-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceDeliveryNoteComponent {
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
  readonly stateName = dcStateName;
  readonly stateClass = dcStateClass;
  readonly chips = DC_CHIPS;
  readonly periods = PERIODS;
  readonly S = DC_STATE;
  readonly dcBase = dcBase;
  readonly phone = phoneWidth();
  readonly Math = Math;
  readonly typeName = 'Delivery Note';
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
  /** Create on Finance › Sales Invoice: the Make invoice button. */
  readonly canInvoice = signal(false);
  readonly info = signal<DeliveryNoteNew | null>(null);
  readonly customers = signal<LedgerRowDto[]>([]);
  readonly salesmen = signal<SalesmanPick[]>([]);
  readonly items = signal<ItemListRow[]>([]);
  readonly godowns = signal<GodownDto[]>([]);
  readonly masters = signal<ReadonlyMap<number, ItemMaster>>(new Map());
  /** Rates, batches and serials in stock, per item (for this customer). */
  readonly stockInfo = signal<ReadonlyMap<number, SalesItemInfo>>(new Map());
  readonly party = signal<SalesParty | null>(null);
  readonly pending = signal<DcPending | null>(null);
  protected readonly picked = new PickedLines();

  // ── list ──
  readonly rows = signal<DeliveryNoteRow[]>([]);
  readonly counts = signal<DeliveryNoteCounts>({ notInvoicedCount: 0, partCount: 0, invoicedCount: 0, allCount: 0 });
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
  readonly form = signal<DeliveryNote | null>(null);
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
  /** The base quantity per item and godown of the DC as saved, when it took the stock out (given back while it is changed). */
  readonly savedBase = signal<ReadonlyMap<string, number>>(new Map());

  // ── pickers: customer (-1) and the item of line i ──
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
  readonly state = computed(() => { this.rev(); return this.form()?.state ?? DC_STATE.notInvoiced; });
  readonly cancelled = computed(() => this.state() === DC_STATE.cancelled);
  /** Invoiced (in part or whole) or cancelled: read only. */
  readonly finished = computed(() => !this.isNew() && this.state() !== DC_STATE.notInvoiced);
  /** This DC takes the stock out: a new one follows the setting, a saved one keeps what it did. */
  readonly stockOut = computed(() => { this.rev(); return this.isNew() ? !!this.info()?.stockOut : !!this.form()?.stockOut; });
  readonly lines = computed(() => { this.rev(); return [...(this.form()?.items ?? [])]; });
  readonly sum = computed(() => dcTotals(this.lines()));
  readonly dirty = computed(() => { this.rev(); const f = this.form(); return !!f && this.editing() && JSON.stringify(f) !== this.original(); });
  readonly series = computed<VoucherSeriesPickDto | null>(() => { this.rev(); return this.info()?.series.find(s => s.seriesId === this.form()?.seriesId) ?? null; });
  readonly branchGodowns = computed(() => this.godowns().filter(g => godownOffered(g, this.form()) && g.locationId === (this.form()?.locationId || this.info()?.locationId)));
  readonly branchName = computed(() => this.form()?.locationName || this.branchGodowns()[0]?.locationName || '');
  readonly customer = computed(() => { this.rev(); const id = this.form()?.partyLedgerId; return id ? this.customers().find(s => s.ledgerId === id) ?? null : null; });
  readonly shipToList = computed(() => this.party()?.shipTo ?? []);
  readonly billTo = computed(() => { const p = this.party(); return p ? [p.address, p.pin].filter(Boolean).join(' ') : ''; });

  readonly itemPanel = computed(() => {
    this.rev();
    const all = this.lines();
    const l = all[this.cur()];
    if (!l?.itemId) return null;
    const s = this.stockInfo().get(l.itemId);
    const g = l.godownId ?? this.form()?.godownId ?? null;
    const now = s ? s.batches.filter(b => b.godownId === g).reduce((t, b) => t + +b.qty, 0) : null;
    // a saved DC that took the stock out: what it took comes back before this one goes out
    const back = this.savedBase().get(`${l.itemId}:${g}`) ?? 0;
    const goes = all.filter(x => x.itemId === l.itemId && (x.godownId ?? this.form()?.godownId) === g).reduce((t, x) => t + dcBase(x), 0);
    const m = this.masters().get(l.itemId);
    return {
      line: this.cur() + 1, name: l.itemName ?? '', unit: m?.unit ?? l.unitSymbol ?? '', godown: this.godownName(g), keeps: l.maintainStock !== false,
      stock: now, after: now === null ? null : now + back - (this.stockOut() ? goes : 0), showAfter: this.editing() && this.stockOut(),
      source: l.rateSource ? this.sourceText(l.rateSource) : null,
    };
  });
  readonly serialLine = computed(() => {
    this.rev();
    const l = this.lines()[this.cur()];
    return l?.itemId && l.trackSerial && l.maintainStock !== false && (this.editing() || l.serials.length > 0) ? l : null;
  });
  /** The serial numbers in stock at the godown of the serial line, filtered by what is typed; ticked ones first. */
  readonly serialChoices = computed(() => {
    this.rev();
    const l = this.serialLine();
    if (!l) return [];
    const g = l.godownId ?? this.form()?.godownId ?? null;
    const taken = new Set(this.lines().filter(x => x !== l && x.itemId === l.itemId).flatMap(x => x.serials.map(s => s.toUpperCase())));
    const inStock = dcSerialsAt(this.stockInfo().get(l.itemId), g).filter(s => !taken.has(s.toUpperCase()));
    const all = [...new Set([...l.serials, ...inStock])];
    const w = this.serialFind().trim().toUpperCase();
    return (w ? all.filter(s => s.toUpperCase().includes(w)) : all).slice(0, 200);
  });

  // ── toolbar ──
  readonly toolbarMode = computed<TransactionMode>(() => this.view() === 'list' ? 'view' : this.mode() === 'new' ? 'edit' : this.mode());
  readonly label = computed(() => this.view() === 'list' ? this.typeName : this.isNew() ? 'New delivery note' : this.form()?.voucherNo ?? this.typeName);
  readonly caption = computed(() => this.view() === 'list' ? 'Finance › Vouchers' : 'Finance › Vouchers › Delivery Note');
  readonly locked = computed(() => !!this.form() && !this.isNew() && this.mode() === 'view' && isLockedDay(this.form()!.voucherDate, this.lockedUpTo()));
  private rowOpen(r: DeliveryNoteRow | null): boolean { return !!r && r.state === DC_STATE.notInvoiced && !isLockedDay(r.voucherDate, this.lockedUpTo()); }
  readonly canEdit = computed(() => this.canChange() && (this.view() === 'list'
    ? this.rowOpen(this.selectedRow())
    : this.mode() === 'view' && !!this.form() && !this.isNew() && !this.finished() && !this.locked()));
  readonly canSave = computed(() => this.view() === 'form' && this.editing() && (this.isNew() ? this.canAdd() : this.canChange()));
  readonly canCancel = computed(() => {
    if (!this.canVoid()) return false;
    if (this.view() === 'list') return this.rowOpen(this.selectedRow());
    return this.mode() === 'view' && !!this.form() && !this.isNew() && !this.finished() && !this.locked();
  });
  /** Make invoice: a saved DC with something not invoiced, and Create on Sales Invoice. */
  readonly invoiceable = computed(() => this.canInvoice() && this.view() === 'form' && this.mode() === 'view' && !!this.form() && !this.isNew()
    && (this.state() === DC_STATE.notInvoiced || this.state() === DC_STATE.part));
  readonly position = computed(() => this.view() === 'list' || this.editing()
    ? { prev: null, next: null } : { prev: this.form()?.previousId ?? null, next: this.form()?.nextId ?? null });

  constructor() {
    this.searchTyped.pipe(debounceTime(250), takeUntilDestroyed(this.destroyRef)).subscribe(() => this.loadList());
    forkJoin({ me: this.api.me(), info: softRefusal(this.api.newDeliveryNote()) }).subscribe({
      next: r => {
        const rt = r.me.data?.deliveryNote;
        this.enabled.set(!!r.me.data?.enabled);
        this.lockedUpTo.set(r.me.data?.lockedUpTo ?? null);
        this.rights.set({ view: !!rt?.view, create: !!rt?.create, edit: !!rt?.edit, delete: !!rt?.delete });
        this.canInvoice.set(!!r.me.data?.salesInvoice?.create);
        if (!rt?.view) { this.error.set('You do not have View on Finance › Delivery Note. Ask the owner to tick it in Users & Roles.'); this.loading.set(false); return; }
        if (r.info.success && r.info.data) this.info.set(r.info.data);
        this.loading.set(false);
        this.loadMasters();
        this.loadList();
        this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(p => {
          const backTo = financeBackTo(p.get('back'), p.get('backName'));
          if (backTo) this.backTo.set(backTo);   // kept while the page moves between documents
          this.newDate = financeNewDate(p.get('date'));
          if (p.get('open') !== this.openKey) { this.openKey = p.get('open'); this.openFromRoute(this.openKey); }
        });
      },
      error: () => { this.error.set('Could not load Finance. Please try again.'); this.loading.set(false); },
    });
  }

  private async loadMasters(): Promise<void> {
    this.api.getGodowns().subscribe(r => { if (r.success && r.data) { this.godowns.set(r.data.godowns); this.defaultGodown(); } });
    this.api.itemList({ take: 5000 }).subscribe(r => { if (r.success && r.data) this.items.set(r.data.rows.filter(i => i.isActive && i.kind === 1)); });
    this.api.salesInvoiceSalesmen().subscribe(r => { if (r.success && r.data) this.salesmen.set(r.data); });
    let all: LedgerRowDto[] = [];
    let after: string | null = null;
    for (let i = 0; i < 20; i++) {
      const r: ApiResponse<LedgerPageDto> | null = await firstValueFrom(this.api.listLedgers({ take: 1000, afterName: after, filter: 'party' })).catch(() => null);
      if (!r?.success || !r.data) break;
      all = all.concat(r.data.rows);
      if (!r.data.hasMore || !r.data.rows.length) break;
      after = r.data.rows[r.data.rows.length - 1].name;
    }
    this.customers.set(all.filter(l => l.isActive && l.ledgerKind === 1));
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
    return { chip: this.chip(), showCancelled: this.showCancelled(), from: from || null, to: to || null, search: this.search().trim() || null, skip, take };
  }

  loadList(more = false): void {
    this.listBusy.set(true);
    this.api.listDeliveryNotes(this.query(more ? this.rows().length : 0, PAGE)).subscribe({
      next: r => {
        this.listBusy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the delivery notes.', 'error'); return; }
        this.rows.set(more ? [...this.rows(), ...r.data.rows] : r.data.rows);
        this.counts.set(r.data.counts);
        this.hasMore.set(r.data.hasMore);
        if (!more) this.cursor.set(0);
      },
      error: () => { this.listBusy.set(false); this.toasts.flash('Could not load the delivery notes.', 'error'); },
    });
  }

  onSearch(v: string): void { this.search.set(v); this.searchTyped.next(v); }
  setChip(c: number): void { this.chip.set(c); this.loadList(); }
  toggleCancelled(): void { this.showCancelled.set(!this.showCancelled()); this.loadList(); }
  setPeriod(p: Period): void { this.period.set(p); if (p !== 'range') this.loadList(); }
  setRange(part: 'from' | 'to', v: string): void { this.range.set({ ...this.range(), [part]: v }); if (this.range().from && this.range().to) this.loadList(); }
  pick(i: number): void { this.cursor.set(i); }
  open(id: number | 'new' | null, replaceUrl = false): Promise<boolean> {
    return this.router.navigate([], { relativeTo: this.route, queryParams: { open: id }, queryParamsHandling: 'merge', replaceUrl });
  }
  countOf(c: (typeof DC_CHIPS)[number]): number { return this.counts()[c.count] ?? 0; }

  private async allRows(): Promise<DeliveryNoteRow[]> {
    let rows: DeliveryNoteRow[] = [];
    for (let i = 0; i < 50; i++) {
      const r: ApiResponse<DeliveryNotePage> = await firstValueFrom(this.api.listDeliveryNotes(this.query(rows.length, 1000)));
      if (!r.success || !r.data) throw new Error(r.message || 'Could not load the delivery notes.');
      rows = rows.concat(r.data.rows);
      if (!r.data.hasMore) break;
    }
    return rows;
  }
  private filterText(): string {
    const { from, to } = periodRange(this.period(), new Date(), this.range());
    const chip = DC_CHIPS.find(c => c.id === this.chip())?.name ?? '';
    return [chip, this.showCancelled() ? 'with cancelled' : '', from && to ? `${dmy(from)} to ${dmy(to)}` : '', this.search().trim() ? `"${this.search().trim()}"` : ''].filter(Boolean).join(' · ');
  }

  async exportList(): Promise<void> {
    try {
      const rows = (await this.allRows()).map(r => ({
        date: dmy(r.voucherDate), number: r.voucherNo ?? '', customer: r.partyName ?? '', order: r.partyRefNo ?? '', vehicle: r.reference ?? '',
        qty: +r.qty, value: +r.amount, stock: r.stockOut ? 'Out' : 'Challan', status: dcStateName(r.state),
      }));
      await exportExcel({
        key: 'delivery-notes', title: 'Delivery notes', filters: this.filterText(), companyName: '', rows, fileName: `Delivery-notes-${ymd(new Date())}.xlsx`,
        columns: [{ key: 'date', title: 'Date' }, { key: 'number', title: 'Number' }, { key: 'customer', title: 'Customer' }, { key: 'order', title: 'Customer order' },
          { key: 'vehicle', title: 'Vehicle' }, { key: 'qty', title: 'Qty' }, { key: 'value', title: 'Value', kind: 'money' }, { key: 'stock', title: 'Stock' },
          { key: 'status', title: 'Status' }],
      });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }

  // ── form ──

  private openFromRoute(id: string | null): void {
    this.conflict.set('');
    this.warnings.set([]);
    this.cancelAsk.set(false);
    this.history.set(null);
    this.pickAt.set(null);
    if (!id) { this.view.set('list'); this.form.set(null); this.mode.set('view'); return; }
    this.view.set('form');
    if (id === 'new') { this.startNew(); return; }
    this.loadNote(Number(id), this.editNext && this.canChange());
    this.editNext = false;
  }

  private startNew(): void {
    const info = this.info();
    const g = this.branchGodownsOf(info?.locationId ?? 0);
    const f: DeliveryNote = {
      voucherId: 0, locationId: info?.locationId, seriesId: info?.seriesId ?? null, voucherDate: this.takeNewDate() ?? ymd(info?.voucherDate ?? new Date()), amount: 0, status: 1,
      state: DC_STATE.notInvoiced, partyLedgerId: null, partyRefNo: null, partyRefDate: null, salesmanId: null, shipToAddressId: null,
      godownId: (g.find(x => x.isDefault) ?? g[0])?.godownId ?? null, items: [blankDcItem()],
    };
    this.party.set(null);
    this.pending.set(null);
    this.stockInfo.set(new Map());
    this.savedBase.set(new Map());
    this.setForm(f, 'new');
    this.original.set(JSON.stringify(f));
    this.focus('party');
  }
  private branchGodownsOf(loc: number): GodownDto[] { return this.godowns().filter(g => usable(g) && g.locationId === loc); }

  private loadNote(id: number, edit = false): void {
    this.busy.set(true);
    this.api.getDeliveryNote(id).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Delivery note not found.', 'error'); this.open(null); return; }
        const d = r.data;
        d.voucherDate = ymd(d.voucherDate);
        d.partyRefDate = d.partyRefDate ? ymd(d.partyRefDate) : null;
        d.items = (d.items ?? []).map(i => ({ ...i, godownId: i.godownId && i.godownId !== d.godownId ? i.godownId : null, qty: +i.qty, rate: +i.rate, discountPct: +i.discountPct,
          factor: +i.factor, amount: +i.amount, taxable: +i.taxable, expiryDate: i.expiryDate ? ymd(i.expiryDate) : null, invoiced: +(i.invoiced ?? 0), serials: i.serials ?? [] }));
        const saved = new Map<string, number>();
        if (d.stockOut && d.state !== DC_STATE.cancelled) d.items.forEach(i => { const k = `${i.itemId}:${i.godownId ?? d.godownId}`; saved.set(k, (saved.get(k) ?? 0) + dcBase(i)); });
        this.savedBase.set(saved);
        this.stockInfo.set(new Map());
        this.setForm(d, edit && d.state === DC_STATE.notInvoiced ? 'edit' : 'view');
        const at = this.rows().findIndex(x => x.voucherId === id);
        if (at >= 0) this.cursor.set(at);
        this.loadHistory(id);
        this.loadParty();
        d.items.forEach(i => this.loadItemInfo(i.itemId));
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not load the delivery note.', 'error'); },
    });
  }

  private setForm(f: DeliveryNote, mode: TransactionMode): void {
    this.form.set(f);
    this.mode.set(mode);
    this.original.set(JSON.stringify(f));
    this.cur.set(0);
    this.serialFind.set('');
    if (mode !== 'view' && !f.items.some(i => !dcItemUsed(i))) f.items.push(blankDcItem());
    this.touch();
  }

  touch(): void { this.rev.update(v => v + 1); }
  setSeries(id: number): void { const f = this.form(); if (f) { f.seriesId = id; this.touch(); } }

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

  pickCustomer(l: LedgerRowDto | undefined): void {
    const f = this.form();
    if (!f || !l) return;
    this.pickAt.set(null);
    if (f.partyLedgerId === l.ledgerId) return;
    f.partyLedgerId = l.ledgerId;
    f.partyName = l.name;
    f.partyGstin = l.gstin ?? null;
    f.shipToAddressId = null;
    f.shipTo = null;
    // rates are per customer
    this.stockInfo.set(new Map());
    f.items.filter(i => i.itemId).forEach(i => this.loadItemInfo(i.itemId));
    this.touch();
    this.loadParty(true);
    this.focus('partyRefNo');
  }

  /** The customer's balance, credit limit, ship-to addresses and DCs not invoiced; on a new pick the default ship-to is taken. */
  private loadParty(pick = false): void {
    const f = this.form();
    const id = f?.partyLedgerId;
    this.party.set(null);
    this.pending.set(null);
    if (!id) return;
    this.api.dcPending(id, f?.voucherId ?? 0).subscribe(r => { if (this.form()?.partyLedgerId === id && r.success && r.data) this.pending.set(r.data); });
    this.api.salesParty(id, 0).subscribe({
      next: r => {
        if (this.form()?.partyLedgerId !== id || !r.success || !r.data) return;
        this.party.set(r.data);
        const keep = !this.dirty();
        if (pick && this.editing()) {
          const d = r.data.shipTo.find(s => s.isDefault);
          if (d) this.setShipTo(d.addressId);
        }
        if (keep && this.mode() === 'view') this.original.set(JSON.stringify(this.form()));
        this.touch();
      },
      error: () => {},
    });
  }
  setShipTo(id: number | null): void {
    const f = this.form();
    if (!f) return;
    const s = this.shipToList().find(x => x.addressId === id);
    f.shipToAddressId = s ? s.addressId : null;
    f.shipTo = s ? [s.label, s.address, s.pin].filter(Boolean).join(' · ') : null;
    this.touch();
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
    l.unitId = row.baseUnitId;
    l.unitSymbol = row.unitSymbol;
    l.factor = 1;
    l.serials = []; l.batchNo = null; l.expiryDate = null; l.rateSource = null;
    if (!l.qty) l.qty = 1;
    this.pickAt.set(null);
    this.ensureBlank();
    this.cur.set(i);
    applyDcValues(f.items);
    this.touch();
    this.picked.mark(l);
    this.loadItemInfo(row.itemId, i);
    this.focus('qty' + i);
  }
  private ensureBlank(): void {
    const f = this.form();
    if (f && f.items.length < MAX_DC_LINES && (!f.items.length || dcItemUsed(f.items[f.items.length - 1]))) f.items.push(blankDcItem());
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
      s: s ? Promise.resolve(null) : firstValueFrom(this.api.salesItemInfo(itemId, party, 0, f?.voucherDate ?? null, f?.items[line ?? -1]?.qty ?? null)),
    }).subscribe({
      next: ({ d, s: si }) => {
        let master = m;
        const it = d?.data?.item;
        if (!master && it) {
          const base: UnitPick = { unitId: it.baseUnitId, symbol: it.unitSymbol ?? '', factor: 1 };
          const units = [base, ...(it.units ?? []).filter(u => u.unitId !== it.baseUnitId).map((u: ItemUnit) => ({ unitId: u.unitId, symbol: u.unitSymbol ?? '', factor: +u.factor }))];
          const su = (it.units ?? []).find(u => u.isSalesDefault);
          master = { units, salesUnitId: su?.unitId ?? it.baseUnitId, unit: it.unitSymbol ?? '', trackBatch: !!it.trackBatch, trackSerial: !!it.trackSerial,
            trackExpiry: !!it.trackExpiry, maintainStock: !!it.maintainStock };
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
      l.trackBatch = info.trackBatch; l.trackSerial = info.trackSerial; l.trackExpiry = info.trackExpiry; l.maintainStock = info.maintainStock;
    }
    const l = line === undefined ? null : f.items[line];
    if (l && this.editing() && l.itemId === itemId) {
      const may = this.picked.take(l, itemId);
      const u = info.units.find(x => x.unitId === info.salesUnitId) ?? info.units[0];
      if (u && may.unit) { l.unitId = u.unitId; l.unitSymbol = u.symbol; l.factor = u.factor; }
      if (may.rate) {
        const r = rateOf(stock, l.factor);
        if (r > 0) { l.rate = r; l.rateSource = stock.source; }
        l.rateIncludesGst = r > 0 && !!stock.rateIncludesGst;
        if (stock.discountPct && !+l.discountPct) l.discountPct = +stock.discountPct;
      }
      // one batch in stock at the godown: take it
      if (l.maintainStock !== false && l.trackBatch && !l.batchNo) {
        const b = this.batchesOf(l);
        if (b.length === 1) l.batchNo = b[0].batchNo;
      }
      applyDcValues(f.items);
    }
    if (keep && this.mode() === 'view') this.original.set(JSON.stringify(f));
    this.touch();
  }
  unitsOf(l: DcItem): UnitPick[] {
    return this.masters().get(l.itemId)?.units ?? (l.unitId ? [{ unitId: l.unitId, symbol: l.unitSymbol ?? '', factor: +l.factor || 1 }] : []);
  }
  setUnit(i: number, unitId: number): void {
    const l = this.form()?.items[i];
    const u = l ? this.unitsOf(l).find(x => x.unitId === unitId) : null;
    if (!l || !u) return;
    const old = +l.factor || 1;
    l.unitId = u.unitId; l.unitSymbol = u.symbol; l.factor = u.factor;
    if (+l.rate > 0 && old !== u.factor) l.rate = round2(+l.rate / old * u.factor);
    this.lineChanged();
  }
  setGodown(i: number): void {
    const l = this.form()?.items[i];
    if (!l) return;
    // the serials and batch belong to the old godown
    l.serials = [];
    if (l.batchNo && !this.batchesOf(l).some(b => (b.batchNo ?? '') === l.batchNo)) l.batchNo = null;
    this.touch();
  }
  /** The despatch godown changed: lines on it drop serials and batches not in stock there. */
  setHeadGodown(): void {
    const f = this.form();
    if (!f) return;
    for (const l of f.items.filter(x => x.itemId && !x.godownId)) {
      l.serials = [];
      if (l.batchNo && !this.batchesOf(l).some(b => (b.batchNo ?? '') === l.batchNo)) l.batchNo = null;
    }
    this.touch();
  }
  /** The day the line's batch expired, when it is before the voucher's date: a warning, the save is not refused. */
  expired(l: DcItem): string | null { return expiredOn(this.stockInfo().get(l.itemId)?.batches, l.batchNo, this.form()?.voucherDate ?? ''); }
  /** The batches of the line's item in stock at its godown. */
  batchesOf(l: DcItem) {
    const g = l.godownId ?? this.form()?.godownId ?? null;
    return (this.stockInfo().get(l.itemId)?.batches ?? []).filter(b => b.godownId === g && (b.batchNo ?? '') !== '' && (+b.qty > 0 || b.batchNo === l.batchNo));
  }
  lineChanged(): void { const f = this.form(); if (f) applyDcValues(f.items); this.touch(); }
  removeLine(i: number): void {
    const f = this.form();
    if (!f) return;
    f.items.splice(i, 1);
    if (!f.items.length || dcItemUsed(f.items[f.items.length - 1])) f.items.push(blankDcItem());
    this.cur.set(Math.min(this.cur(), f.items.length - 1));
    this.touch();
  }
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
  sourceText(s: string | null | undefined): string {
    return s === 'Party' ? "rate from the customer's price list" : s === 'Default' ? 'rate from the default price list' : s === 'Item' ? "item's sale rate" : '';
  }

  // ── Alt+S: serial numbers ticked from those in stock ──

  isTicked(s: string): boolean { return !!this.serialLine()?.serials.some(x => x.toUpperCase() === s.toUpperCase()); }
  tickSerial(s: string): void {
    const l = this.serialLine();
    if (!l || !this.editing()) return;
    if (this.isTicked(s)) l.serials = l.serials.filter(x => x.toUpperCase() !== s.toUpperCase());
    else {
      if (l.serials.length >= dcBase(l)) { this.toasts.flash(`${l.itemName} needs ${qtyText(dcBase(l))}: raise the quantity first.`, 'error'); return; }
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
    const need = (l: DcItem) => !!l.trackSerial && l.maintainStock !== false;
    const at = this.lines().findIndex((l, n) => n >= this.cur() && need(l) && l.serials.length !== dcBase(l));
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
    if (!f.items.some(i => !dcItemUsed(i))) f.items.push(blankDcItem());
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
    if (f) this.loadNote(f.voucherId);
  }

  onSave(): void {
    const f = this.form();
    if (!f || !this.canSave() || this.busy()) return;
    if (!this.enabled()) { this.toasts.flash('Finance is not switched on for this tenant yet.', 'error'); return; }
    if (this.isNew() && this.series()?.method === 3 && !(f.manualNo ?? '').trim()) { this.toasts.flash('Enter the delivery note number: this series is numbered by hand.', 'error'); this.focus('manualNo'); return; }
    if (isLockedDay(f.voucherDate, this.lockedUpTo())) { this.toasts.flash(lockedMessage(this.lockedUpTo()!), 'error'); this.focus('voucherDate'); return; }
    const p = dcProblem(f, ymd(new Date()));
    if (p) { this.toasts.flash(p, 'error'); return; }
    this.busy.set(true);
    this.conflict.set('');
    this.api.saveDeliveryNote(dcToSave(f)).subscribe({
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
        this.stockInfo.set(new Map());
        this.loadList();
        this.api.newDeliveryNote().subscribe(x => { if (x.success && x.data) this.info.set(x.data); });
        if (f.voucherId === id) this.loadNote(id);
        else this.open(id, true);
        setTimeout(() => this.warnings.set(w), 50);
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not saved.', 'error'); },
    });
  }

  reload(): void { const id = this.form()?.voucherId; this.conflict.set(''); if (id) this.loadNote(id, true); }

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
    this.api.cancelDeliveryNote(f.voucherId, { version: f.version, reason }).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { const m = r.message || 'Not cancelled.'; if (/Reload to see the latest/.test(m)) this.conflict.set(m); this.toasts.flash(m, 'error'); return; }
        this.cancelAsk.set(false);
        this.toasts.flash(r.message || 'Cancelled.');
        this.stockInfo.set(new Map());
        this.loadList();
        this.loadNote(f.voucherId);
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

  /** Make invoice (Alt+I): a new sales invoice with the customer and the lines of this DC not invoiced. */
  makeInvoice(): void {
    const f = this.form();
    if (!f || !this.invoiceable()) return;
    this.router.navigate(['/finance/vouchers/sales-invoice'], { queryParams: { open: 'new', party: f.partyLedgerId, dc: f.voucherId } });
  }
  openInvoice(id: number): void { this.router.navigate(['/finance/vouchers/sales-invoice'], { queryParams: { open: id } }); }

  // ── print (Alt+P): framed by the tenant's letterhead ──

  onPrint(): void {
    if (this.view() === 'form' && this.form() && !this.isNew()) this.printer.print(this.notePrint());
    else if (this.view() === 'list') this.printer.print(() => this.listPrint());
  }

  private notePrint(): FinancePrintDoc {
    const f = this.form()!;
    const used = f.items.filter(dcItemUsed);
    const t = dcTotals(used);
    const to = [f.partyName, [f.partyAddress, f.partyPin].filter(Boolean).join(' '), f.partyGstin ? 'GSTIN ' + f.partyGstin : ''].filter(Boolean).join(' · ');
    const blocks: FinancePrintDoc['blocks'] = [
      { kind: 'fields', fields: [['DC no', f.voucherNo ?? ''], ['Date', dmy(f.voucherDate)], ['To', to], ['Ship to', f.shipTo || 'Same as above'],
        ['Customer order', [f.partyRefNo, f.partyRefDate ? dmy(f.partyRefDate) : ''].filter(Boolean).join(' · ')], ['Despatch from', f.godownName ?? ''],
        ['Vehicle no', f.reference ?? ''], ['Transporter / LR', f.transportRef ?? ''], ['Salesman', f.salesmanName ?? '']] },
      { kind: 'table', columns: [{ title: '#' }, { title: 'Item' }, { title: 'HSN' }, { title: 'Qty', right: true }, { title: 'Unit' }, { title: 'Batch / serial numbers' },
          { title: 'Rate', right: true }, { title: 'Value', right: true }],
        rows: [
          ...used.map((l, n) => ({ cells: [String(n + 1), [l.itemName ?? '', l.itemCode ?? ''].filter(Boolean).join(' · '), l.hsnCode ?? '', qtyText(l.qty), l.unitSymbol ?? '',
            [l.batchNo ? 'Batch ' + l.batchNo : '', l.serials.join(', ')].filter(Boolean).join(' · '), money(l.rate) + (l.rateIncludesGst ? ' incl.' : ''), money(l.amount)] })),
          { cls: 'total', cells: ['', `${t.lines} lines · quantity ${qtyText(t.qty)}`, '', '', '', '', '', money(t.value)] },
        ] },
    ];
    if (f.narration) blocks.push({ kind: 'fields', fields: [['Remarks', f.narration]] });
    blocks.push({ kind: 'note', text: 'Not a tax invoice: goods sent on delivery challan, ' + (used.some(l => l.rateIncludesGst) ? 'rates marked incl. include GST, the others are before GST' : 'value before GST') + '. Received in good condition ………………  ·  For the tenant ………………' });
    if (f.state === DC_STATE.cancelled) blocks.unshift({ kind: 'note', text: `CANCELLED · Reason: ${f.cancelReason ?? ''}` });
    return { title: `Delivery challan · ${f.voucherNo ?? ''}`, subtitle: [dmy(f.voucherDate), f.partyName ?? ''].join(' · '), blocks };
  }

  private async listPrint(): Promise<FinancePrintDoc> {
    const rows = await this.allRows();
    return {
      title: 'Delivery notes', subtitle: this.filterText(), landscape: true, blocks: [{
        kind: 'table',
        columns: [{ title: 'Date' }, { title: 'Number', mono: true }, { title: 'Customer' }, { title: 'Customer order' }, { title: 'Vehicle' }, { title: 'Qty', right: true },
          { title: 'Value', right: true }, { title: 'Stock' }, { title: 'Status' }],
        rows: rows.map(r => ({ cells: [dmy(r.voucherDate), r.voucherNo ?? '', r.partyName ?? '', r.partyRefNo ?? '', r.reference ?? '', qtyText(r.qty), money(+r.amount),
          r.stockOut ? 'Out' : 'Challan', dcStateName(r.state)] })),
      }],
    };
  }

  private loadHistory(id: number): void {
    this.api.deliveryNoteHistory(id).subscribe(r => {
      const h = dcHistory(r.success && r.data ? r.data : []);
      this.historyChanges = h.changes;
      this.history.set(h.items);
    });
  }

  // ── keys ──

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented) return;
    if (this.cancelAsk()) { if (e.key === 'Escape') { e.preventDefault(); this.cancelAsk.set(false); } return; }
    const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
    const alt = (k: string) => e.altKey && !e.ctrlKey && e.key.toLowerCase() === k;
    if (alt('i') && this.invoiceable()) { e.preventDefault(); this.makeInvoice(); return; }
    if (this.view() === 'form' && this.editing()) {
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
