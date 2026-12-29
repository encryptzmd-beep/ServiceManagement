import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { Subject, debounceTime, firstValueFrom, forkJoin } from 'rxjs';
import { ApiResponse } from '../../Models/ApiModels';
import { FinanceAuditDto, FinanceRights, GodownDto, VoucherNewDto } from '../../Models/FinanceModels';
import { ItemGroup, ItemListRow } from '../../Models/ItemModels';
import { COUNT_STATUS, StockCount, StockCountPage, StockCountRow } from '../../Models/StockCountModels';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { money } from '../finance-ledgers-component/finance-masters';
import { qtyText } from '../finance-orders-component/order-rules';
import { FinanceBackTo, financeBackTo, financeBackUrl } from '../finance-shell-component/finance-back';
import { FinanceHistoryComponent, HistoryChange } from '../finance-shell-component/finance-history';
import { FinancePrintDoc, FinancePrintService } from '../finance-shell-component/finance-print';
import { PERIODS, Period, dmy, isLockedDay, periodRange, ymd } from '../finance-vouchers-component/voucher-rules';
import { TransactionMode, TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import {
  COUNT_CHIPS, CountLine, LineChip, REASONS, addSerial, clearSerials, countHistory, countProblem, countSerials, difference, filterLines, isCounted, isDifferent, lineKey, lineNet, mergeSheet,
  reasonName, rowNet, scanned, serialsIn, serialsOut, setCount, signed, statusClass, statusName, sumCount, toLine, toSave,
} from './stock-count-rules';
import { usable } from '../finance-godown-transfer-component/godown-transfer-rules';

const PAGE = 100;
/** Lines drawn at a time: a big godown has thousands. */
export const SHOWN = 200;

/**
 * Finance › Inventory › Physical Stock (page 39, approved mock docs/mockups/finance-physical-stock.html, ProjectDB 104).
 * The goods of a godown are counted and saved as often as needed: the stock does not change. Adjust stock (Alt+S) gives the count its
 * number and writes only the differences to the stock. An empty line is not counted and not changed. Nothing is posted to the ledgers.
 * ?open=new | <count id>; ?voucher=<voucher id> from the Stock Item Ledger; &back= returns to it.
 * Keys: Alt+N new, Alt+E edit, Ctrl+A save, Alt+S adjust, Esc discard, Alt+D cancel, Alt+P print, Ctrl+F find; Enter next line, = as the book.
 */
@Component({
  selector: 'app-finance-stock-count',
  standalone: true,
  imports: [FormsModule, TransactionToolbarComponent, FinanceHistoryComponent],
  templateUrl: './finance-stock-count-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', '../finance-vouchers-component/finance-voucher-component.scss',
    '../finance-orders-component/finance-order-component.scss', './finance-stock-count-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceStockCountComponent {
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
  readonly qtyText = qtyText;
  readonly statusName = statusName;
  readonly statusClass = statusClass;
  readonly reasonName = reasonName;
  readonly reasons = REASONS;
  readonly chips = COUNT_CHIPS;
  readonly periods = PERIODS;
  readonly S = COUNT_STATUS;
  readonly diff = difference;
  readonly counted = isCounted;
  readonly different = isDifferent;
  readonly out = serialsOut;
  readonly into = serialsIn;
  readonly rowNet = rowNet;
  readonly keyOf = lineKey;
  readonly signedMoney = (n: number): string => signed(n, money);
  readonly signedQty = (n: number): string => signed(n, qtyText);
  readonly today = ymd(new Date());

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly rights = signal<FinanceRights>({ view: false, create: false, edit: false, delete: false });
  readonly lockedUpTo = signal<string | null>(null);
  readonly info = signal<VoucherNewDto | null>(null);
  readonly godowns = signal<GodownDto[]>([]);
  readonly groups = signal<ItemGroup[]>([]);

  // ── list ──
  readonly page = signal<StockCountPage | null>(null);
  readonly rows = signal<StockCountRow[]>([]);
  readonly listBusy = signal(false);
  readonly chip = signal(0);
  readonly showCancelled = signal(false);
  readonly search = signal('');
  readonly period = signal<Period>('fy');
  readonly range = signal({ from: this.today, to: this.today });
  readonly cursor = signal(0);
  private searchTyped = new Subject<string>();
  readonly selectedRow = computed(() => this.rows()[this.cursor()] ?? null);

  // ── one count ──
  readonly view = signal<'list' | 'form'>('list');
  readonly mode = signal<TransactionMode>('view');
  readonly form = signal<StockCount | null>(null);
  private readonly all = signal<CountLine[]>([]);
  private readonly rev = signal(0);
  private original = '';
  private openKey: string | null | undefined = undefined;
  private editNext = false;
  private cancelNext = false;
  readonly showValue = signal(false);
  readonly updating = signal(0);
  readonly lineChip = signal<LineChip>('all');
  readonly find = signal('');
  readonly hideBook = signal(false);
  readonly shown = signal(SHOWN);
  readonly cur = signal<CountLine | null>(null);
  readonly history = signal<FinanceAuditDto[] | null>(null);
  private historyChanges = new Map<number, HistoryChange[]>();
  readonly historyOf = (a: FinanceAuditDto): HistoryChange[] => this.historyChanges.get(a.auditId) ?? [];
  readonly conflict = signal('');
  readonly notice = signal('');
  readonly warnings = signal<string[]>([]);
  readonly cancelAsk = signal(false);
  readonly reason = signal('');
  readonly adjustAsk = signal(false);
  readonly sheetBusy = signal(false);

  readonly editing = computed(() => this.mode() !== 'view');
  readonly isNew = computed(() => { this.rev(); return !this.form()?.stockCountId; });
  readonly status = computed(() => { this.rev(); return this.form()?.status ?? COUNT_STATUS.counting; });
  readonly adjusted = computed(() => this.status() === COUNT_STATUS.adjusted);
  readonly lines = computed(() => { this.rev(); return [...this.all()]; });
  /** Values of the movements once adjusted; while counting (or changing) at the cost of the date. */
  readonly fixed = computed(() => this.adjusted() && !this.editing());
  readonly sum = computed(() => sumCount(this.lines(), this.fixed()));
  private readonly filtered = computed(() => filterLines(this.lines(), this.lineChip(), this.find()));
  readonly visible = computed(() => this.filtered().slice(0, this.shown()));
  readonly more = computed(() => Math.max(0, this.filtered().length - this.shown()));
  readonly branchGodowns = computed(() => { this.rev(); return this.godowns().filter(g => g.locationId === this.info()?.locationId && (usable(g) || g.godownId === this.form()?.godownId)); });
  readonly godownName = computed(() => { this.rev(); const f = this.form(); return this.godowns().find(g => g.godownId === f?.godownId)?.name ?? f?.godownName ?? ''; });
  readonly branchName = computed(() => this.branchGodowns()[0]?.locationName ?? '');
  /** The groups, sub-groups under their parent. */
  readonly groupPicks = computed(() => {
    const all = this.groups(), out: { id: number; name: string }[] = [];
    const add = (parent: number | null, depth: number) => { for (const g of all.filter(x => (x.parentId ?? null) === parent)) { out.push({ id: g.itemGroupId, name: '  '.repeat(depth) + g.name }); if (depth < 8) add(g.itemGroupId, depth + 1); } };
    add(null, 0);
    return out;
  });
  readonly locked = computed(() => { this.rev(); const f = this.form(); return !!f && !this.isNew() && isLockedDay(f.asOn, this.lockedUpTo()); });
  readonly dirty = computed(() => { this.rev(); const f = this.form(); return !!f && this.editing() && this.snapshot() !== this.original; });
  readonly series = computed(() => this.info()?.series ?? []);
  readonly pickedSeries = computed(() => { this.rev(); const id = this.form()?.seriesId ?? this.info()?.seriesId; return this.series().find(s => s.seriesId === id) ?? this.series()[0] ?? null; });

  // ── the serial numbers of a line, and Add item ──
  readonly serialLine = signal<CountLine | null>(null);
  readonly serialText = signal('');
  readonly serialRows = computed(() => { this.rev(); return [...(this.serialLine()?.serials ?? [])]; });
  readonly adding = signal(false);
  readonly items = signal<ItemListRow[] | null>(null);
  readonly addText = signal('');
  readonly addMatches = computed(() => {
    const words = this.addText().trim().toLowerCase().split(/\s+/).filter(Boolean);
    return (this.items() ?? []).filter(i => { const t = `${i.name} ${i.code ?? ''} ${i.barcode ?? ''}`.toLowerCase(); return words.every(w => t.includes(w)); }).slice(0, 30);
  });

  // ── toolbar ──
  readonly toolbarMode = computed<TransactionMode>(() => this.view() === 'list' ? 'view' : this.mode() === 'new' ? 'edit' : this.mode());
  readonly label = computed(() => { this.rev(); return this.view() === 'list' ? 'Physical Stock' : this.form()?.voucherNo ?? (this.isNew() ? 'New count' : `Count of ${this.godownName()}`); });
  readonly caption = computed(() => this.view() === 'list' ? 'Finance › Inventory' : 'Finance › Inventory › Physical Stock');
  readonly canAdd = computed(() => !!this.rights().create);
  private readonly rowOpen = (r: StockCountRow | null): boolean => !!r && r.status !== COUNT_STATUS.cancelled && !isLockedDay(r.asOn, this.lockedUpTo());
  readonly canEdit = computed(() => !!this.rights().edit && (this.view() === 'list' ? this.rowOpen(this.selectedRow())
    : this.mode() === 'view' && !this.isNew() && this.status() !== COUNT_STATUS.cancelled && !this.locked()));
  readonly canSave = computed(() => this.view() === 'form' && this.editing() && !!(this.isNew() ? this.rights().create : this.rights().edit));
  /** Edit is needed: a person with only Create counts, another corrects the stock. */
  readonly canAdjust = computed(() => this.canSave() && !!this.rights().edit);
  readonly canCancel = computed(() => !!this.rights().delete && (this.view() === 'list' ? this.rowOpen(this.selectedRow())
    : !!this.form() && !this.isNew() && this.status() !== COUNT_STATUS.cancelled && !this.locked() && (this.mode() === 'view' || this.status() === COUNT_STATUS.counting)));
  readonly position = computed(() => { this.rev(); return this.view() === 'list' || this.editing() ? { prev: null, next: null } : { prev: this.form()?.previousId ?? null, next: this.form()?.nextId ?? null }; });

  constructor() {
    this.searchTyped.pipe(debounceTime(250), takeUntilDestroyed(this.destroyRef)).subscribe(() => this.loadList());
    forkJoin({ me: this.api.me(), info: this.api.newStockCount(), godowns: this.api.getGodowns(), items: this.api.itemPage() }).subscribe({
      next: r => {
        this.loading.set(false);
        const rt = r.me.data?.physicalStock;
        this.rights.set({ view: !!rt?.view, create: !!rt?.create, edit: !!rt?.edit, delete: !!rt?.delete });
        this.lockedUpTo.set(r.me.data?.lockedUpTo ?? null);
        if (!this.rights().view) { this.error.set('You do not have View on Finance › Physical Stock. Ask the owner to tick it in Users & Roles.'); return; }
        if (!r.info.success || !r.info.data) { this.error.set(r.info.message || 'Could not load Physical Stock.'); return; }
        this.info.set(r.info.data);
        this.godowns.set(r.godowns.data?.godowns ?? []);
        this.groups.set(r.items.data?.groups ?? []);
        this.units = new Map((r.items.data?.units ?? []).map(u => [u.unitId, u.decimals]));
        this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(p => this.onRoute(p));
      },
      error: e => {
        this.loading.set(false);
        this.error.set(e?.status === 403 ? 'You do not have View on Finance › Physical Stock. Ask the owner to tick it in Users & Roles.' : 'Could not load Physical Stock. Please try again.');
      },
    });
  }

  private onRoute(p: ParamMap): void {
    const back = financeBackTo(p.get('back'), p.get('backName'));
    if (back) this.backTo.set(back);
    const voucher = Number(p.get('voucher'));
    const key = voucher > 0 ? 'v' + voucher : p.get('open');
    if (key === this.openKey) return;
    this.openKey = key;
    this.closeDialogs();
    this.warnings.set([]); this.conflict.set(''); this.notice.set('');
    if (!key) { this.view.set('list'); this.form.set(null); this.all.set([]); this.mode.set('view'); this.loadList(); return; }
    this.view.set('form');
    if (key === 'new') { this.startNew(); return; }
    const edit = this.editNext;
    this.editNext = false;
    this.load(voucher > 0 ? null : Number(key), voucher, edit);
  }
  private closeDialogs(): void { this.cancelAsk.set(false); this.adjustAsk.set(false); this.serialLine.set(null); this.adding.set(false); }

  // ── list ──

  private query(skip: number, take: number) {
    const { from, to } = periodRange(this.period(), new Date(), this.range());
    return { chip: this.chip(), showCancelled: this.showCancelled(), from: from || null, to: to || null, search: this.search().trim() || null, skip, take };
  }
  loadList(more = false): void {
    this.listBusy.set(true);
    this.api.listStockCounts(this.query(more ? this.rows().length : 0, PAGE)).subscribe({
      next: r => {
        this.listBusy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the counts.', 'error'); return; }
        this.page.set(r.data);
        this.rows.set(more ? [...this.rows(), ...r.data.rows] : r.data.rows);
        if (!more) this.cursor.set(Math.max(0, Math.min(this.cursor(), r.data.rows.length - 1)));
      },
      error: () => { this.listBusy.set(false); this.toasts.flash('Could not load the counts.', 'error'); },
    });
  }
  onSearch(v: string): void { this.search.set(v); this.searchTyped.next(v); }
  setChip(c: number): void { this.chip.set(c); this.loadList(); }
  toggleCancelled(): void { this.showCancelled.set(!this.showCancelled()); this.loadList(); }
  setPeriod(p: Period): void { this.period.set(p); if (p !== 'range') this.loadList(); }
  setRange(part: 'from' | 'to', v: string): void { this.range.set({ ...this.range(), [part]: v }); if (this.range().from && this.range().to) this.loadList(); }
  open(id: number | 'new' | null, replaceUrl = false): Promise<boolean> {
    return this.router.navigate([], { relativeTo: this.route, queryParams: { open: id, voucher: null }, queryParamsHandling: 'merge', replaceUrl });
  }

  // ── opening a count ──

  private startNew(): void {
    if (!this.canAdd()) { this.toasts.flash('You do not have Create on Finance › Physical Stock.', 'error'); this.open(null, true); return; }
    const g = this.branchGodowns();
    this.history.set(null);
    this.show({ stockCountId: 0, asOn: this.today, godownId: (g.find(x => x.isDefault) ?? g[0])?.godownId ?? 0, itemGroupId: null, allItems: false, countedBy: '', note: '', status: COUNT_STATUS.counting, lines: [] }, 'new');
    this.loadSheet(true);
    this.focus('asOn');
  }

  private load(id: number | null, voucher = 0, edit = false): void {
    this.busy.set(true);
    (id ? this.api.getStockCount(id) : this.api.stockCountOfVoucher(voucher)).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Count not found.', 'error'); this.open(null, true); return; }
        const c = r.data;
        c.asOn = ymd(c.asOn);
        this.showValue.set(!!c.showValue);
        this.updating.set(c.updating ?? 0);
        this.show(c, 'view');
        this.lineChip.set(c.status === COUNT_STATUS.adjusted && this.sum().different ? 'diff' : 'all');
        this.api.stockCountHistory(c.stockCountId).subscribe(h => {
          const x = countHistory(h.success && h.data ? h.data : []);
          this.historyChanges = x.changes;
          this.history.set(x.items);
        });
        // a count still being counted opens ready to go on; an adjusted one only with Edit
        if (this.canEdit() && (edit || c.status === COUNT_STATUS.counting)) this.startEdit();
        if (this.cancelNext) { this.cancelNext = false; this.askCancel(); }
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not load the count.', 'error'); this.open(null, true); },
    });
  }

  private show(c: StockCount, mode: TransactionMode): void {
    this.form.set(c);
    this.all.set(c.lines.map(toLine));
    this.mode.set(mode);
    this.find.set('');
    this.lineChip.set('all');
    this.shown.set(SHOWN);
    this.cur.set(null);
    this.original = this.snapshot();
    this.touch();
  }
  private snapshot(): string { const f = this.form(); return f ? JSON.stringify(toSave(f, this.all().filter(l => isCounted(l) || l.bad).map(l => ({ ...l, bookQty: 0 })))) + this.all().filter(l => l.bad || (difference(l) ?? 0) < 0).map(l => l.bad ? l.text : l.reason ?? 1) : ''; }
  touch(): void { this.rev.update(v => v + 1); }

  private startEdit(): void { this.mode.set('edit'); this.lineChip.set('all'); this.loadSheet(true); }

  /** The books of the godown on the date; what is counted stays. fresh: nothing has been changed yet. */
  loadSheet(fresh = false, notice = ''): void {
    const f = this.form();
    if (!f || !f.godownId || !/^2\d{3}-\d{2}-\d{2}$/.test(f.asOn ?? '')) return;
    const key = JSON.stringify([f.stockCountId, f.asOn, f.godownId, f.itemGroupId, f.allItems]);
    this.sheetBusy.set(true);
    this.api.stockCountSheet({ asOn: f.asOn!, godownId: f.godownId, itemGroupId: f.itemGroupId || null, allItems: f.allItems, id: f.stockCountId || null }).subscribe({
      next: r => {
        const now = this.form();
        if (!now || !this.editing() || key !== JSON.stringify([now.stockCountId, now.asOn, now.godownId, now.itemGroupId, now.allItems])) return;   // changed meanwhile
        this.sheetBusy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not read the stock.', 'error'); return; }
        this.showValue.set(r.data.showValue);
        this.updating.set(r.data.updating);
        this.all.set(fresh && !this.dirty() ? r.data.lines.map(toLine) : mergeSheet(this.all(), r.data.lines));
        if (fresh) this.original = this.snapshot();
        if (notice) this.notice.set(notice);
        this.touch();
      },
      error: () => { this.sheetBusy.set(false); this.toasts.flash('Could not read the stock.', 'error'); },
    });
  }

  patch(change: Partial<StockCount>): void {
    const f = this.form();
    if (!f) return;
    Object.assign(f, change);
    this.touch();
    if ('asOn' in change || 'godownId' in change || 'itemGroupId' in change || 'allItems' in change) this.loadSheet();
  }

  // ── counting ──

  type(l: CountLine, text: string, box?: HTMLInputElement): void {
    setCount(l, text);
    if (box && box.value !== l.text) box.value = l.text;     // "=" becomes the book quantity
    this.touch();
  }
  setReason(l: CountLine, id: number): void { l.reason = +id; this.touch(); }
  setBatch(l: CountLine, part: 'batchNo' | 'expiryDate', v: string): void { l[part] = v || null; this.touch(); }
  removeLine(l: CountLine): void { this.all.set(this.all().filter(x => x !== l)); this.touch(); }

  /** Enter: the count box of the next line on screen. */
  nextBox(e: Event): void {
    e.preventDefault();
    const boxes = [...this.host.nativeElement.querySelectorAll('.cb')] as HTMLElement[];
    const next = boxes[boxes.indexOf(e.target as HTMLElement) + 1];
    if (next) { next.focus(); (next as HTMLInputElement).select?.(); }
  }
  moveBox(e: Event, by: number): void {
    const boxes = [...this.host.nativeElement.querySelectorAll('.cb')] as HTMLElement[];
    const to = boxes[boxes.indexOf(e.target as HTMLElement) + by];
    if (to) { e.preventDefault(); to.focus(); (to as HTMLInputElement).select?.(); }
  }
  setLineChip(c: LineChip): void { this.lineChip.set(c); this.shown.set(SHOWN); }
  onFindLine(v: string): void { this.find.set(v); this.shown.set(SHOWN); }

  /** Enter in Find, as a scanner sends it: a serial number is ticked, a code goes to its count box. */
  scan(e: Event): void {
    e.preventDefault();
    const hit = scanned(this.lines(), this.find());
    if (!hit) { if (this.find().trim()) this.toasts.flash(`${this.find().trim()} is not on this count. Use Add item.`, 'error'); return; }
    if (!this.editing()) return;
    if (hit.serialNo) {
      const problem = addSerial(hit.line, hit.serialNo, this.all());
      this.find.set('');
      this.touch();
      this.toasts.flash(problem ?? `${hit.serialNo} found: ${hit.line.itemName}, ${qtyText(hit.line.countedQty ?? 0)}${this.hideBook() ? '' : ' of ' + qtyText(hit.line.bookQty)}.`, problem ? 'error' : undefined);
      return;
    }
    if (hit.line.trackSerial) { this.openSerials(hit.line); return; }
    this.focusBox(hit.line);
  }
  private focusBox(l: CountLine): void {
    this.cur.set(l);
    setTimeout(() => { const b = this.host.nativeElement.querySelector(`[data-k="${CSS.escape(lineKey(l))}"] .cb`) as HTMLInputElement | null; b?.focus(); b?.select?.(); });
  }

  // ── serial numbers ──

  openSerials(l: CountLine): void { this.cur.set(l); this.serialText.set(''); this.serialLine.set(l); this.focus('serialNo'); }
  tickSerial(no: string): void {
    const l = this.serialLine(), s = l?.serials.find(x => x.serialNo === no);
    if (!l || !s || !this.editing()) return;
    s.found = !s.found;
    if (!s.inBook) l.serials = l.serials.filter(x => x !== s);       // a number typed here goes away again
    countSerials(l);
    this.touch();
  }
  tickAll(): void { const l = this.serialLine(); if (l) { l.serials.forEach(s => s.found = true); countSerials(l); this.touch(); } }
  noneFound(): void { const l = this.serialLine(); if (l) { l.serials = l.serials.filter(s => s.inBook); l.serials.forEach(s => s.found = false); countSerials(l); this.touch(); } }
  notCounted(): void { const l = this.serialLine(); if (l) { clearSerials(l); this.touch(); } }
  addFound(): void {
    const l = this.serialLine();
    if (!l) return;
    const problem = addSerial(l, this.serialText(), this.all());
    if (problem) { this.toasts.flash(problem, 'error'); return; }
    this.serialText.set('');
    this.touch();
    this.focus('serialNo');
  }
  closeSerials(): void { const l = this.serialLine(); this.serialLine.set(null); if (l) this.focusBox(l); }

  // ── Add item ──

  openAdd(): void {
    this.addText.set('');
    this.adding.set(true);
    this.focus('addItem');
    if (this.items() === null) this.api.itemList({ take: 5000 }).subscribe(r => this.items.set(r.success && r.data ? r.data.rows.filter(i => i.isActive && i.kind === 1) : []));
  }
  addItem(i: ItemListRow | undefined): void {
    if (!i) return;
    const f = this.form();
    this.api.itemGet(i.itemId).subscribe({
      next: r => {
        const it = r.data?.item;
        if (!it || !f || f !== this.form()) return;
        if (!it.maintainStock) { this.toasts.flash(`${it.name} does not keep stock.`, 'error'); return; }
        this.adding.set(false);
        const same = this.all().find(l => l.itemId === it.itemId && (!it.trackBatch || !(l.batchNo ?? '').trim()));
        if (same) { this.lineChip.set('all'); this.find.set(''); if (same.trackSerial) this.openSerials(same); else this.focusBox(same); return; }
        const other = this.all().find(l => l.itemId === it.itemId);
        const line: CountLine = {
          itemId: it.itemId, itemName: it.name, itemCode: it.code, barcode: it.barcode, unitSymbol: it.unitSymbol, decimals: other?.decimals ?? this.decimalsOf(it.baseUnitId),
          trackBatch: it.trackBatch, trackSerial: it.trackSerial, trackExpiry: it.trackExpiry, batchNo: null, expiryDate: null,
          bookQty: 0, countedQty: null, reason: null, unitCost: other?.unitCost ?? null, serials: [], text: '', added: true,
        };
        this.all.set([line, ...this.all()]);
        this.lineChip.set('all'); this.find.set('');
        this.touch();
        if (it.trackBatch) { this.cur.set(line); this.focus('batch' + it.itemId); }
        else if (it.trackSerial) this.openSerials(line);
        else this.focusBox(line);
      },
      error: () => this.toasts.flash('Could not read the item.', 'error'),
    });
  }
  private units = new Map<number, number>();
  private decimalsOf(unitId: number): number { return this.units.get(unitId) ?? 4; }   // the server checks the unit's decimals again

  // ── toolbar actions ──

  async onNew(): Promise<void> { if (this.canAdd() && !this.editing()) this.open('new'); }
  onEdit(): void {
    if (!this.canEdit()) return;
    if (this.view() === 'list') { const r = this.selectedRow(); if (r) { this.editNext = true; this.open(r.stockCountId); } return; }
    this.startEdit();
  }
  async onDiscard(): Promise<void> {
    if (!(await this.confirmLeave())) return;
    this.conflict.set(''); this.notice.set('');
    const f = this.form();
    if (!f?.stockCountId || f.status === COUNT_STATUS.counting) { this.open(null); return; }
    this.load(f.stockCountId);
  }

  private check(adjust: boolean): boolean {
    const f = this.form();
    if (!f || this.busy() || this.sheetBusy()) return false;
    const p = countProblem(f, this.all(), this.today, this.lockedUpTo(), adjust);
    if (p) { this.toasts.flash(p, 'error'); return false; }
    return true;
  }

  /** Ctrl+A. A count already adjusted is adjusted again, so it is asked first. */
  onSave(): void {
    if (!this.canSave() || this.adjustAsk() || this.serialLine()) return;
    if (this.adjusted()) { this.onAdjust(); return; }
    if (!this.check(false)) return;
    const f = this.form()!;
    this.busy.set(true);
    this.conflict.set('');
    this.api.saveStockCount(toSave(f, this.all())).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.refused(r); return; }
        this.toasts.flash(r.message || 'Count saved.');
        this.notice.set('');
        if (f.stockCountId) this.afterSave(r.data.stockCountId); else { this.mode.set('view'); this.open(r.data.stockCountId, true); }
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not saved.', 'error'); },
    });
  }
  /** The new version of the saved copy; the lines stay where the person is counting. */
  private afterSave(id: number): void {
    this.original = this.snapshot();
    this.touch();
    this.api.getStockCount(id).subscribe(r => { const f = this.form(); if (r.success && r.data && f?.stockCountId === id) { f.version = r.data.version; this.touch(); } });
  }
  private refused(r: ApiResponse<unknown>): void {
    const m = r.message || 'Not saved.';
    if (/Reload to see the latest/.test(m)) this.conflict.set(m);
    this.toasts.flash(m, 'error');
  }

  /** Alt+S: asks first, with what it will change. */
  onAdjust(): void {
    if (!this.canAdjust() || this.serialLine() || this.adding() || !this.check(true)) return;
    if (!this.form()!.voucherId && !this.series().length) { this.toasts.flash('Physical Stock has no number series in this branch. Add one in Finance Settings › Numbering.', 'error'); return; }
    this.adjustAsk.set(true);
    this.focus('adjustGo');
  }
  async confirmAdjust(): Promise<void> {
    const f = this.form();
    if (!f || this.busy()) return;
    if (!f.voucherId && this.pickedSeries()?.method === 3 && !(f.manualNo ?? '').trim()) { this.toasts.flash('Type the number: this series is numbered by hand.', 'error'); this.focus('manualNo'); return; }
    this.busy.set(true);
    this.conflict.set('');
    const wasNew = !f.stockCountId;
    try {
      if (!f.voucherId) f.seriesId = this.pickedSeries()?.seriesId ?? null;
      if (wasNew) {                                                   // counted and adjusted in one go: the count is saved first
        const s = await firstValueFrom(this.api.saveStockCount(toSave(f, this.all())));
        if (!s.success || !s.data) { this.adjustAsk.set(false); this.refused(s); return; }
        f.stockCountId = s.data.stockCountId;
        f.version = (await firstValueFrom(this.api.getStockCount(f.stockCountId))).data?.version ?? null;
        this.original = this.snapshot();
        this.openKey = String(f.stockCountId);
        this.open(f.stockCountId, true);
        this.mode.set('edit');
      }
      const r = await firstValueFrom(this.api.adjustStockCount(toSave(f, this.all())));
      this.adjustAsk.set(false);
      if (!r.success || !r.data) {
        this.refused(r);
        if (r.data?.bookChanged) this.loadSheet(false, r.message ?? '');
        this.touch();
        return;
      }
      this.toasts.flash(r.message || 'Stock adjusted.');
      this.notice.set('');
      this.api.newStockCount().subscribe(x => { if (x.success && x.data) this.info.set(x.data); });
      const w = r.data.warnings ?? [];
      this.load(r.data.stockCountId);
      this.warnings.set(w);
    } catch (e) {
      this.adjustAsk.set(false);
      this.toasts.flash((e as { error?: { message?: string } })?.error?.message || 'Not adjusted.', 'error');
    } finally { this.busy.set(false); }
  }

  /** Work out again: the same count against the books as they are now. */
  async workOutAgain(): Promise<void> {
    if (!this.canEdit() || this.busy()) return;
    if (!(await this.ask.confirm('Work the difference out again with the book stock as it is now? The counted quantities stay.'))) return;
    this.startEdit();
    this.lineChip.set('diff');
    this.notice.set('The book stock is read again: check the differences, then Adjust stock.');
  }

  reload(): void { const id = this.form()?.stockCountId; this.conflict.set(''); if (id) this.load(id); }

  onCancelDoc(): void {
    if (!this.canCancel()) return;
    if (this.view() === 'list') { const r = this.selectedRow(); if (r) { this.cancelNext = true; this.open(r.stockCountId); } return; }
    this.askCancel();
  }
  private askCancel(): void { if (!this.canCancel()) return; this.reason.set(''); this.cancelAsk.set(true); this.focus('actionReason'); }
  confirmCancel(): void {
    const f = this.form(), reason = this.reason().trim();
    if (!f || this.busy()) return;
    if (!reason) { this.toasts.flash('Type the reason.', 'error'); return; }
    this.busy.set(true);
    this.api.cancelStockCount(f.stockCountId, { version: f.version, reason }).subscribe({
      next: r => {
        this.busy.set(false);
        this.cancelAsk.set(false);
        if (!r.success) { this.refused(r); return; }
        this.toasts.flash(r.message || 'Cancelled.');
        this.warnings.set(r.data?.warnings ?? []);
        this.load(f.stockCountId);
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not cancelled.', 'error'); },
    });
  }

  onPrevious(): void { const id = this.position().prev; if (id) this.open(id); }
  onNext(): void { const id = this.position().next; if (id) this.open(id); }
  onFind(): void { this.focusFind(); }
  readonly backTo = signal<FinanceBackTo | null>(null);
  async goBack(): Promise<void> {
    if (!(await this.confirmLeave())) return;
    const b = this.backTo();
    if (b && this.view() === 'form') this.router.navigateByUrl(financeBackUrl(this.router, b, this.form()?.voucherId)); else this.open(null);
  }
  private async confirmLeave(): Promise<boolean> { return !this.dirty() || (await this.ask.confirm('Leave without saving the changes?')); }

  // ── print (Alt+P): framed by the tenant's letterhead ──

  onPrint(): void {
    if (this.view() === 'list') { this.printer.print(() => this.listPrint()); return; }
    if (this.form()) this.printer.print(this.fixed() || this.status() === COUNT_STATUS.cancelled ? this.resultPrint() : this.sheetPrint());
  }
  /** For the store, before counting: the book quantity is left out. */
  private sheetPrint(): FinancePrintDoc {
    const f = this.form()!, blank = '________________';
    return {
      title: 'Stock count sheet', subtitle: `${this.godownName()} · as on ${dmy(f.asOn)}`,
      blocks: [
        { kind: 'table', columns: [{ title: '#' }, { title: 'Item' }, { title: 'Batch' }, { title: 'Unit' }, { title: 'Counted' }, { title: 'Remarks' }],
          rows: this.lines().map((l, n) => ({ cells: [String(n + 1), this.itemText(l), l.batchNo ?? (l.trackSerial ? 'Serial numbers' : ' '), l.unitSymbol ?? '', blank, blank] })) },
        { kind: 'note', text: `Counted by ${f.countedBy || blank}   ·   Checked by ${blank}` },
      ],
    };
  }
  private itemText(l: CountLine): string { return (l.itemName ?? '') + (l.itemCode ? ` (${l.itemCode})` : ''); }
  private resultPrint(): FinancePrintDoc {
    const f = this.form()!, s = this.sum(), v = this.showValue();
    const lines = this.lines().filter(isDifferent);
    const blocks: FinancePrintDoc['blocks'] = [
      { kind: 'fields', fields: [['Number', f.voucherNo ?? ''], ['As on', dmy(f.asOn)], ['Godown', this.godownName()], ['Counted by', f.countedBy ?? ''],
        ['Lines counted', `${s.counted} of ${s.lines}`], ['Different', String(s.different)], ['Note', f.note ?? '']] },
      { kind: 'table', columns: [{ title: '#' }, { title: 'Item' }, { title: 'Unit' }, { title: 'Book', right: true }, { title: 'Counted', right: true }, { title: 'Difference', right: true }, { title: 'Reason' },
          ...(v ? [{ title: 'Value', right: true }] : [])],
        rows: [
          ...lines.map((l, n) => ({ cells: [String(n + 1), [this.itemText(l), l.batchNo ? 'Batch ' + l.batchNo : '', serialsOut(l).length ? 'Out: ' + serialsOut(l).join(', ') : '', serialsIn(l).length ? 'In: ' + serialsIn(l).join(', ') : ''].filter(Boolean).join(' · '),
            l.unitSymbol ?? '', qtyText(l.bookQty), qtyText(l.countedQty ?? 0), this.signedQty(difference(l) ?? 0), reasonName(l.reason), ...(v ? [this.signedMoney(this.value(l))] : [])] })),
          ...(v ? [{ cls: 'total', cells: ['', 'Net change', '', '', '', '', '', this.signedMoney(s.net)] }] : []),
        ] },
      { kind: 'note', text: 'Counted by ………………  ·  Checked by ………………' },
    ];
    if (f.status === COUNT_STATUS.cancelled) blocks.unshift({ kind: 'note', text: `CANCELLED · Reason: ${f.cancelReason ?? ''}` });
    return { title: `Physical Stock · ${f.voucherNo ?? 'Count'}`, subtitle: `${this.godownName()} · as on ${dmy(f.asOn)}`, blocks };
  }
  private async listPrint(): Promise<FinancePrintDoc> {
    let rows: StockCountRow[] = [];
    for (let i = 0; i < 50; i++) {
      const r = await firstValueFrom(this.api.listStockCounts(this.query(rows.length, 1000)));
      if (!r.success || !r.data) throw new Error(r.message || 'Could not load the counts.');
      rows = rows.concat(r.data.rows);
      if (!r.data.hasMore) break;
    }
    const v = !!this.page()?.showValue;
    const { from, to } = periodRange(this.period(), new Date(), this.range());
    return {
      title: 'Physical Stock', subtitle: [this.branchName(), COUNT_CHIPS[this.chip()].name, from && to ? `${dmy(from)} to ${dmy(to)}` : ''].filter(Boolean).join(' · '), landscape: true,
      blocks: [{ kind: 'table', columns: [{ title: 'Number', mono: true }, { title: 'As on' }, { title: 'Godown' }, { title: 'Items counted' },
          ...(v ? [{ title: 'Short', right: true }, { title: 'Extra', right: true }, { title: 'Net value', right: true }] : [{ title: 'Different', right: true }]), { title: 'Status' }, { title: 'By' }],
        rows: rows.map(r => ({ cells: [r.voucherNo ?? '', dmy(r.asOn), r.godownName ?? '', `${r.counted} of ${r.lines}`,
          ...(v ? [money(r.shortValue), money(r.extraValue), this.signedMoney(rowNet(r))] : [String(r.different)]), statusName(r.status), r.userName ?? ''] })) }],
    };
  }
  value(l: CountLine): number { return lineNet(l, this.fixed()); }

  // ── keys ──

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented) return;
    if (this.cancelAsk() || this.adjustAsk() || this.adding()) {
      if (e.key === 'Escape') { e.preventDefault(); this.cancelAsk.set(false); this.adjustAsk.set(false); this.adding.set(false); }
      return;
    }
    if (this.serialLine()) { if (e.key === 'Escape') { e.preventDefault(); this.closeSerials(); } return; }
    if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 's') { e.preventDefault(); this.onAdjust(); return; }
    if (this.view() === 'form') {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      if (this.editing()) this.onDiscard(); else this.goBack();
      return;
    }
    const t = e.target as HTMLElement | null;
    if (/^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(t?.tagName ?? '') && !t?.classList?.contains('find-box')) return;
    const n = this.rows().length;
    if (e.key === 'ArrowDown' && n) { e.preventDefault(); this.cursor.set(Math.min(n - 1, this.cursor() + 1)); }
    else if (e.key === 'ArrowUp' && n) { e.preventDefault(); this.cursor.set(Math.max(0, this.cursor() - 1)); }
    else if (e.key === 'Enter' && this.selectedRow()) { e.preventDefault(); this.open(this.selectedRow()!.stockCountId); }
  }

  private focusFind(): void { setTimeout(() => (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus()); }
  private focus(name: string): void { setTimeout(() => (this.host.nativeElement.querySelector(`[name="${name}"]`) as HTMLElement | null)?.focus(), 30); }
}
