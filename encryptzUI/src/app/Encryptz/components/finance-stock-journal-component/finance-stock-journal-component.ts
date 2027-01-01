import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { Subject, debounceTime, firstValueFrom, forkJoin } from 'rxjs';
import { ApiResponse } from '../../Models/ApiModels';
import { Bom, BomRow } from '../../Models/BomModels';
import { FinanceAuditDto, FinanceRights, GodownDto, VoucherNewDto } from '../../Models/FinanceModels';
import { GodownStockRow } from '../../Models/GodownTransferModels';
import { StockJournal, StockJournalItem, StockJournalPage, StockJournalRow } from '../../Models/StockJournalModels';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { money } from '../finance-ledgers-component/finance-masters';
import { qtyText } from '../finance-orders-component/order-rules';
import { FinanceBackTo, financeBackTo, financeBackUrl } from '../finance-shell-component/finance-back';
import { FinanceHistoryComponent, HistoryChange } from '../finance-shell-component/finance-history';
import { FinancePrintDoc, FinancePrintService } from '../finance-shell-component/finance-print';
import { FloatListDirective } from '../finance-shell-component/float-list.directive';
import { PERIODS, Period, dmy, isLockedDay, periodRange, ymd } from '../finance-vouchers-component/voucher-rules';
import { TransactionMode, TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import {
  MoveLine, batchText, fromSaved, fromStock, itemText, left, lineKey, lineValue, matches, mergeStock, scanned, serialRows, setQty, setSerials, takeAll, tickSerial, usable, parseQty } from '../finance-godown-transfer-component/godown-transfer-rules';
import { matchesItem } from '../finance-bom-component/bom-rules';
import { fillExtras, fillMade, fillPlan, fillUsed } from './bom-fill';
import {
  CANCELLED, ExtraLine, JournalForm, KINDS, MadeLine, PURPOSES, addSerials, blankExtra, journalHistory, journalProblem, journalSum, kindName, madeText, newMade, purposeName, removeSerial, savedExtra, savedMade,
  setExtra, setMadeQty, setRate, statusClass, statusName, toSave, usedText, withBlank,
} from './stock-journal-rules';

const PAGE = 100;

/**
 * Finance › Inventory › Stock Journal (page 41, approved mock docs/mockups/finance-stock-journal.html, ProjectDB 106).
 * Goods used and goods made from them: Save takes the used goods out and puts the made goods in. What is made costs what was used and the
 * extra costs; a cost typed for a by-product is taken off first. Only used (with what for) and only made (with a typed cost) can be saved
 * too. Nothing is posted. ?open=new | <voucher id>; with new, &bom=<item id> opens Fill from BOM for that item; &back= returns to where it came from.
 * Keys: Alt+F7 opens it, Alt+N new, Alt+E edit, Ctrl+A save, Alt+O pick from stock, Alt+B fill from BOM, Esc discard, Alt+D cancel, Alt+P print, Ctrl+F find; Enter next box, = all of it.
 */
@Component({
  selector: 'app-finance-stock-journal',
  standalone: true,
  imports: [FormsModule, TransactionToolbarComponent, FinanceHistoryComponent, FloatListDirective],
  templateUrl: './finance-stock-journal-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', '../finance-vouchers-component/finance-voucher-component.scss',
    '../finance-orders-component/finance-order-component.scss', '../finance-stock-count-component/finance-stock-count-component.scss', 
    '../finance-godown-transfer-component/finance-godown-transfer-component.scss', './finance-stock-journal-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceStockJournalComponent {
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
  readonly usedText = usedText;
  readonly madeText = madeText;
  readonly kindName = kindName;
  readonly purposeName = purposeName;
  readonly PURPOSES = PURPOSES;
  readonly KINDS = KINDS;
  readonly batchText = batchText;
  readonly keyOf = lineKey;
  readonly left = left;
  readonly periods = PERIODS;
  readonly CANCELLED = CANCELLED;
  readonly abs = Math.abs;
  readonly today = ymd(new Date());

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly rights = signal<FinanceRights>({ view: false, create: false, edit: false, delete: false });
  readonly lockedUpTo = signal<string | null>(null);
  readonly info = signal<VoucherNewDto | null>(null);
  readonly godowns = signal<GodownDto[]>([]);

  // ── list ──
  readonly page = signal<StockJournalPage | null>(null);
  readonly rows = signal<StockJournalRow[]>([]);
  readonly listBusy = signal(false);
  readonly kind = signal(0);
  readonly showCancelled = signal(false);
  readonly search = signal('');
  readonly period = signal<Period>('fy');
  readonly range = signal({ from: this.today, to: this.today });
  readonly cursor = signal(0);
  private searchTyped = new Subject<string>();
  readonly selectedRow = computed(() => this.rows()[this.cursor()] ?? null);

  // ── one journal ──
  readonly view = signal<'list' | 'form'>('list');
  readonly mode = signal<TransactionMode>('view');
  readonly form = signal<StockJournal | null>(null);
  private readonly all = signal<MoveLine[]>([]);           // the used goods
  private readonly allMade = signal<MadeLine[]>([]);
  private readonly allExtras = signal<ExtraLine[]>([]);
  private readonly rev = signal(0);
  private original = '';
  /** What the used goods cost in the saved journal: the stock of the day also has what came later that day. */
  private savedCost: { on: string; by: Map<string, number> } | null = null;
  private openKey: string | null | undefined = undefined;
  private editNext = false;
  private cancelNext = false;
  readonly stock = signal<GodownStockRow[]>([]);
  readonly stockBusy = signal(false);
  readonly showValue = signal(false);
  readonly cur = signal<MoveLine | null>(null);
  readonly history = signal<FinanceAuditDto[] | null>(null);
  private historyChanges = new Map<number, HistoryChange[]>();
  readonly historyOf = (a: FinanceAuditDto): HistoryChange[] => this.historyChanges.get(a.auditId) ?? [];
  readonly conflict = signal('');
  readonly warnings = signal<string[]>([]);
  readonly cancelAsk = signal(false);
  readonly reason = signal('');

  readonly editing = computed(() => this.mode() !== 'view');
  readonly isNew = computed(() => { this.rev(); return !this.form()?.voucherId; });
  readonly status = computed(() => { this.rev(); return this.form()?.status ?? 1; });
  readonly lines = computed(() => { this.rev(); return [...this.all()]; });
  readonly made = computed(() => { this.rev(); return [...this.allMade()]; });
  readonly extras = computed(() => { this.rev(); return this.editing() ? withBlank(this.allExtras()) : [...this.allExtras()]; });
  readonly sum = computed(() => journalSum(this.lines(), this.made(), this.extras(), !this.editing()));
  /** The summary: each typed cost, then what the rest goes to. */
  readonly typedMade = computed(() => this.made().filter(l => l.typedRate != null));
  readonly autoMade = computed(() => this.made().filter(l => l.typedRate == null));
  readonly onlyUsed = computed(() => { this.rev(); return !this.made().length && !!this.form()?.purpose; });
  readonly branchGodowns = computed(() => this.godowns().filter(g => g.locationId === this.info()?.locationId));
  readonly choices = computed(() => { this.rev(); const f = this.form(); return this.branchGodowns().filter(g => usable(g) || g.godownId === f?.fromGodownId || g.godownId === f?.toGodownId); });
  private nameOf(id: number | undefined): string { return this.godowns().find(g => g.godownId === id)?.name ?? ''; }
  readonly fromName = computed(() => { this.rev(); const f = this.form(); return this.nameOf(f?.fromGodownId) || (f?.fromGodown ?? ''); });
  readonly toName = computed(() => { this.rev(); const f = this.form(); return this.nameOf(f?.toGodownId) || (f?.toGodown ?? ''); });
  readonly branchName = computed(() => this.branchGodowns()[0]?.locationName ?? '');
  readonly locked = computed(() => { this.rev(); const f = this.form(); return !!f && !this.isNew() && isLockedDay(f.voucherDate, this.lockedUpTo()); });
  readonly dirty = computed(() => { this.rev(); return !!this.form() && this.editing() && this.snapshot() !== this.original; });
  readonly series = computed(() => this.info()?.series ?? []);
  readonly pickedSeries = computed(() => { this.rev(); const id = this.form()?.seriesId ?? this.info()?.seriesId; return this.series().find(s => s.seriesId === id) ?? this.series()[0] ?? null; });

  // ── adding goods ──
  readonly scanText = signal('');
  readonly addText = signal('');
  readonly addOpen = signal(false);
  readonly addAt = signal(0);
  /** In the From godown and not on a line yet. */
  readonly offered = computed(() => {
    if (!this.addOpen()) return [];
    const on = new Set(this.lines().map(lineKey)), made = new Set(this.made().map(l => l.itemId));
    return this.stock().filter(r => !on.has(lineKey(r)) && !made.has(r.itemId) && matches(r, this.addText())).slice(0, 50);
  });
  readonly items = signal<StockJournalItem[]>([]);
  readonly makeText = signal('');
  readonly makeOpen = signal(false);
  readonly makeAt = signal(0);
  /** What can be made: not what is used, and once unless it is kept by batch. */
  readonly makeable = computed(() => {
    if (!this.makeOpen()) return [];
    const used = new Set(this.lines().map(l => l.itemId)), made = new Set(this.made().map(l => l.itemId));
    return this.items().filter(i => !used.has(i.itemId) && (i.trackBatch || !made.has(i.itemId)) && matches(i, this.makeText())).slice(0, 50);
  });
  readonly madeSerial = signal<MadeLine | null>(null);
  readonly serialLine = signal<MoveLine | null>(null);
  readonly serialText = signal('');
  readonly serialList = computed(() => { this.rev(); const l = this.serialLine(); return l ? serialRows(l) : []; });
  /** Pick from stock: a copy of every row in the godown; Add to journal puts them on the lines. */
  readonly picks = signal<MoveLine[] | null>(null);
  readonly pickFind = signal('');
  readonly pickRows = computed(() => { this.rev(); return (this.picks() ?? []).filter(l => matches(l, this.pickFind())); });
  readonly pickCount = computed(() => { this.rev(); return (this.picks() ?? []).filter(l => l.qty > 0 || l.bad).length; });

  // ── Fill from BOM (page 42) ──
  readonly boms = signal<BomRow[] | null>(null);
  readonly fill = signal<{ row: BomRow | null; text: string; open: boolean; at: number; qty: number; qtyText: string; bad: boolean; bom: Bom | null } | null>(null);
  /** Make this item on the BOM page: opened once the stock is read. */
  private fillItem = 0;
  readonly bomOffered = computed(() => { const f = this.fill(); return f?.open ? (this.boms() ?? []).filter(b => matchesItem(b, f.text)).slice(0, 50) : []; });
  readonly plan = computed(() => { const f = this.fill(); return f?.bom && !f.bad && f.qty > 0 ? fillPlan(f.bom, f.qty, this.stock()) : null; });
  /** The rest of what is filled: by-products, extra costs. */
  readonly alsoFilled = computed(() => {
    const p = this.plan();
    return p ? [...p.byProducts.map(b => `${b.line.itemName} ${qtyText(b.qty)} ${b.line.unitSymbol ?? ''}${b.line.unitCost != null ? ' at ' + money(b.line.unitCost) : ''}`), ...p.extras.map(e => `${e.name} ${money(e.amount)}`)].join(', ') : '';
  });
  readonly ownBomShort = computed(() => !!this.plan()?.rows.some(r => r.line.hasBom && r.left < 0));
  readonly serialNeeded = computed(() => { const f = this.fill(); return !f?.bom ? '' : f.bom.components.filter(l => l.trackSerial).map(l => l.itemName).join(', '); });

  // ── toolbar ──
  readonly toolbarMode = computed<TransactionMode>(() => this.view() === 'list' ? 'view' : this.mode() === 'new' ? 'edit' : this.mode());
  readonly label = computed(() => { this.rev(); return this.view() === 'list' ? 'Stock Journal' : this.form()?.voucherNo ?? 'New stock journal'; });
  readonly caption = computed(() => this.view() === 'list' ? 'Finance › Inventory' : 'Finance › Inventory › Stock Journal');
  readonly canAdd = computed(() => !!this.rights().create);
  private readonly rowOpen = (r: StockJournalRow | null): boolean => !!r && r.status !== CANCELLED && !isLockedDay(r.voucherDate, this.lockedUpTo());
  private readonly changeable = computed(() => this.view() === 'list' ? this.rowOpen(this.selectedRow()) : this.mode() === 'view' && !this.isNew() && this.status() !== CANCELLED && !this.locked());
  readonly canEdit = computed(() => !!this.rights().edit && this.changeable());
  readonly canCancel = computed(() => !!this.rights().delete && this.changeable());
  readonly canSave = computed(() => this.view() === 'form' && this.editing() && !!(this.isNew() ? this.rights().create : this.rights().edit));
  readonly position = computed(() => { this.rev(); return this.view() === 'list' || this.editing() ? { prev: null, next: null } : { prev: this.form()?.previousId ?? null, next: this.form()?.nextId ?? null }; });

  constructor() {
    this.searchTyped.pipe(debounceTime(250), takeUntilDestroyed(this.destroyRef)).subscribe(() => this.loadList());
    forkJoin({ me: this.api.me(), info: this.api.newStockJournal(), godowns: this.api.getGodowns() }).subscribe({
      next: r => {
        this.loading.set(false);
        const rt = r.me.data?.stockJournal;
        this.rights.set({ view: !!rt?.view, create: !!rt?.create, edit: !!rt?.edit, delete: !!rt?.delete });
        this.lockedUpTo.set(r.me.data?.lockedUpTo ?? null);
        if (!this.rights().view) { this.error.set('You do not have View on Finance › Stock Journal. Ask the owner to tick it in Users & Roles.'); return; }
        if (!r.info.success || !r.info.data) { this.error.set(r.info.message || 'Could not load Stock Journal.'); return; }
        this.info.set(r.info.data);
        this.godowns.set(r.godowns.data?.godowns ?? []);
        this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(p => this.onRoute(p));
      },
      error: e => {
        this.loading.set(false);
        this.error.set(e?.status === 403 ? 'You do not have View on Finance › Stock Journal. Ask the owner to tick it in Users & Roles.' : 'Could not load Stock Journal. Please try again.');
      },
    });
  }

  private onRoute(p: ParamMap): void {
    const back = financeBackTo(p.get('back'), p.get('backName'));
    if (back) this.backTo.set(back);
    const key = p.get('open');
    if (key === this.openKey) return;
    this.openKey = key;
    this.closeDialogs();
    this.warnings.set([]); this.conflict.set('');
    if (!key) { this.view.set('list'); this.form.set(null); this.all.set([]); this.allMade.set([]); this.allExtras.set([]); this.mode.set('view'); this.loadList(); return; }
    this.view.set('form');
    if (key === 'new') { this.fillItem = Number(p.get('bom')) || 0; this.startNew(); return; }
    const edit = this.editNext;
    this.editNext = false;
    this.load(Number(key), edit);
  }
  private closeDialogs(): void { this.cancelAsk.set(false); this.serialLine.set(null); this.madeSerial.set(null); this.picks.set(null); this.fill.set(null); this.fillItem = 0; this.addOpen.set(false); this.makeOpen.set(false); }

  // ── list ──

  private query(skip: number, take: number) {
    const { from, to } = periodRange(this.period(), new Date(), this.range());
    return { kind: this.kind() || null, showCancelled: this.showCancelled(), from: from || null, to: to || null, search: this.search().trim() || null, skip, take };
  }
  loadList(more = false): void {
    this.listBusy.set(true);
    this.api.listStockJournals(this.query(more ? this.rows().length : 0, PAGE)).subscribe({
      next: r => {
        this.listBusy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the stock journals.', 'error'); return; }
        this.page.set(r.data);
        this.rows.set(more ? [...this.rows(), ...r.data.rows] : r.data.rows);
        if (!more) this.cursor.set(Math.max(0, Math.min(this.cursor(), r.data.rows.length - 1)));
      },
      error: () => { this.listBusy.set(false); this.toasts.flash('Could not load the stock journals.', 'error'); },
    });
  }
  onSearch(v: string): void { this.search.set(v); this.searchTyped.next(v); }
  setKind(id: number): void { this.kind.set(+id); this.loadList(); }
  toggleCancelled(): void { this.showCancelled.set(!this.showCancelled()); this.loadList(); }
  setPeriod(p: Period): void { this.period.set(p); if (p !== 'range') this.loadList(); }
  setRange(part: 'from' | 'to', v: string): void { this.range.set({ ...this.range(), [part]: v }); if (this.range().from && this.range().to) this.loadList(); }
  open(id: number | 'new' | null, replaceUrl = false): Promise<boolean> {
    return this.router.navigate([], { relativeTo: this.route, queryParams: { open: id, bom: null }, queryParamsHandling: 'merge', replaceUrl });
  }

  // ── opening a journal ──

  private startNew(): void {
    if (!this.canAdd()) {
      this.toasts.flash('You do not have Create on Finance › Stock Journal.', 'error');
      this.open(null, true);
      return;
    }
    const g = this.branchGodowns().filter(usable), from = (g.find(x => x.isDefault) ?? g[0])?.godownId ?? 0;
    this.history.set(null);
    this.show({ voucherId: 0, voucherDate: this.today, fromGodownId: from, toGodownId: from, purpose: null, doneBy: '', note: '', status: 1, used: [], made: [], extras: [] }, 'new');
    this.loadStock();
    this.loadItems();
    if (!this.fillItem) this.focus('fromGodownId');
  }

  private load(id: number, edit = false): void {
    this.busy.set(true);
    this.api.getStockJournal(id).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Stock journal not found.', 'error'); this.open(null, true); return; }
        const t = r.data;
        t.voucherDate = ymd(t.voucherDate);
        this.showValue.set(!!t.showValue && t.status !== CANCELLED);   // a cancelled journal has no movements, so no cost
        this.show(t, 'view');
        this.api.stockJournalHistory(t.voucherId).subscribe(h => {
          const x = journalHistory(h.success && h.data ? h.data : []);
          this.historyChanges = x.changes;
          this.history.set(x.items);
        });
        if (edit && this.canEdit()) this.startEdit();
        if (this.cancelNext) { this.cancelNext = false; this.askCancel(); }
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not load the stock journal.', 'error'); this.open(null, true); },
    });
  }
  private show(t: StockJournal, mode: TransactionMode): void {
    this.form.set(t);
    this.all.set(t.used.map(fromSaved));
    this.allMade.set(t.made.map(savedMade));
    this.allExtras.set(t.extras.map(savedExtra));
    this.savedCost = t.voucherId ? { on: t.voucherDate ?? '', by: new Map(t.used.filter(l => l.unitCost != null).map(l => [lineKey(l), +l.unitCost!])) } : null;
    this.stock.set([]);
    this.mode.set(mode);
    this.cur.set(null);
    this.scanText.set(''); this.addText.set(''); this.makeText.set('');
    this.original = this.snapshot();
    this.touch();
  }
  /** On its own date a saved line keeps the cost it was saved with. */
  private keepCost(lines: MoveLine[]): MoveLine[] {
    const s = this.savedCost;
    return !s || s.on !== this.form()?.voucherDate ? lines : lines.map(l => s.by.has(lineKey(l)) ? { ...l, unitCost: s.by.get(lineKey(l))! } : l);
  }
  private snapshot(): string { const f = this.form(); return f ? JSON.stringify([toSave(this.doc(f)), this.all().filter(l => l.bad).map(l => l.text), this.allMade().map(l => [l.text, l.rateText]), this.allExtras().filter(e => !blankExtra(e)).map(e => [e.name, e.text])]) : ''; }
  private doc(form: StockJournal): JournalForm { return { form, used: this.all(), made: this.allMade(), extras: this.allExtras(), showValue: this.showValue() }; }
  touch(): void { this.rev.update(v => v + 1); }
  private startEdit(): void { 
    const f = this.form()!, g = this.branchGodowns().filter(usable), main = (g.find(x => x.isDefault) ?? g[0])?.godownId ?? 0;
    f.fromGodownId ||= main; f.toGodownId ||= main;         // an empty side has none; not a change of the person's
    this.original = this.snapshot();
    this.mode.set('edit'); this.loadStock(); this.loadItems();
  }

  /** What the From godown has on the date, without this journal; what is typed stays. */
  loadStock(): void {
    const f = this.form();
    if (!f || !f.fromGodownId || !/^2\d{3}-\d{2}-\d{2}$/.test(f.voucherDate ?? '')) return;
    const key = JSON.stringify([f.voucherId, f.voucherDate, f.fromGodownId]);
    this.stockBusy.set(true);
    this.api.stockJournalStock({ asOn: f.voucherDate!, fromGodownId: f.fromGodownId, voucherId: f.voucherId || null }).subscribe({
      next: r => {
        const now = this.form();
        if (!now || !this.editing() || key !== JSON.stringify([now.voucherId, now.voucherDate, now.fromGodownId])) return;   // changed meanwhile
        this.stockBusy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not read the stock.', 'error'); return; }
        this.showValue.set(r.data.showValue);
        this.stock.set(r.data.rows);
        this.all.set(this.keepCost(mergeStock(this.all(), r.data.rows)));
        this.touch();
        if (this.fillItem) { const id = this.fillItem; this.fillItem = 0; this.openFill(id); }
      },
      error: () => { this.stockBusy.set(false); this.toasts.flash('Could not read the stock.', 'error'); },
    });
  }
  patch(change: Partial<StockJournal>): void {
    const f = this.form();
    if (!f) return;
    Object.assign(f, change);
    this.touch();
    if ('voucherDate' in change || 'fromGodownId' in change) this.loadStock();
  }

  private loadItems(): void {
    if (this.items().length) return;
    this.api.stockJournalItems().subscribe({ next: r => { if (r.success && r.data) this.items.set(r.data); else this.toasts.flash(r.message || 'Could not read the items.', 'error'); }, error: () => this.toasts.flash('Could not read the items.', 'error') });
  }

  // ── lines ──

  value(l: MoveLine): number { return lineValue(l, !this.editing()); }
  type(l: MoveLine, text: string, box?: HTMLInputElement): void {
    setQty(l, text);
    if (box && box.value !== l.text) box.value = l.text;     // "=" becomes the quantity
    this.touch();
  }
  madeValue(l: MadeLine): number { return this.sum().values.get(l) ?? 0; }
  /** Of one, worked out or saved. */
  madeCost(l: MadeLine): number { return this.editing() ? (l.qty ? this.madeValue(l) / l.qty : 0) : +(l.unitCost ?? 0); }
  typeMade(l: MadeLine, text: string): void { setMadeQty(l, text); this.touch(); }
  typeRate(l: MadeLine, text: string): void { setRate(l, text); this.touch(); }
  removeMade(l: MadeLine): void { this.allMade.set(this.allMade().filter(x => x !== l)); this.touch(); }
  typeExtra(e: ExtraLine, change: { name?: string; text?: string }): void {
    if (change.name !== undefined) e.name = change.name;
    if (change.text !== undefined) setExtra(e, change.text);
    if (!this.allExtras().includes(e)) this.allExtras.set([...this.allExtras(), e]);     // the empty row at the end is typed in
    this.touch();
  }
  removeExtra(e: ExtraLine): void { this.allExtras.set(this.allExtras().filter(x => x !== e)); this.touch(); }
  /** Used for something else than making goods: nothing is made. */
  setPurpose(p: number): void { this.patch({ purpose: p || null }); }
  removeLine(l: MoveLine): void { this.all.set(this.all().filter(x => x !== l)); this.touch(); }

  private boxes(sel: string): HTMLElement[] { return [...this.host.nativeElement.querySelectorAll(sel)] as HTMLElement[]; }
  /** Enter: the next quantity box, after the last one the empty line. */
  nextBox(e: Event, by = 1, sel = '.used .cb'): void {
    e.preventDefault();
    const all = this.boxes(sel), to = all[all.indexOf(e.target as HTMLElement) + by];
    if (to) { to.focus(); (to as HTMLInputElement).select?.(); } else if (by > 0) this.focus(sel === '.used .cb' ? 'addItem' : sel === '.made .cb' ? 'makeItem' : '');
  }
  private focusBox(l: MoveLine): void {
    this.cur.set(l);
    setTimeout(() => { const b = this.host.nativeElement.querySelector(`.used [data-k="${CSS.escape(lineKey(l))}"] .cb`) as HTMLInputElement | null; b?.focus(); b?.select?.(); }, 30);
  }
  /** Puts a row of the stock on a line (or goes to the line it is on). */
  private lineOf(r: GodownStockRow): MoveLine {
    const on = this.all().find(l => lineKey(l) === lineKey(r));
    if (on) return on;
    const l = fromStock(r);
    this.all.set([...this.all(), l]);
    this.touch();
    return l;
  }
  add(r: GodownStockRow | undefined): void {
    if (!r) { if (this.addText().trim()) this.toasts.flash(`${this.addText().trim()} is not in ${this.fromName()} on this date.`, 'error'); return; }
    this.addText.set(''); this.addOpen.set(false); this.addAt.set(0);
    const l = this.lineOf(r);
    if (l.trackSerial) this.openSerials(l); else this.focusBox(l);
  }
  onAddText(v: string): void { this.addText.set(v); this.addOpen.set(true); this.addAt.set(0); }
  onAddKey(e: KeyboardEvent): void {
    const n = this.offered().length;
    if (e.key === 'ArrowDown') { e.preventDefault(); this.addOpen.set(true); this.addAt.set(Math.min(Math.max(0, n - 1), this.addAt() + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); this.addAt.set(Math.max(0, this.addAt() - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (this.addText().trim() || this.addOpen()) this.add(this.offered()[this.addAt()]); }
    else if (e.key === 'Escape' && this.addOpen()) { e.preventDefault(); this.addOpen.set(false); }
  }
  /** Not at once: a click on the list comes after the box loses the focus. */
  closeAdd(): void { setTimeout(() => this.addOpen.set(false), 150); }

  /** Enter in Scan: a serial number is ticked; an item goes to its box, one more each time it is scanned. */
  scan(e: Event): void {
    e.preventDefault();
    const t = this.scanText().trim();
    if (!t || this.stockBusy()) return;
    const hit = scanned(this.stock(), t);
    this.scanText.set('');                                   // the next scan must not be added to this one
    if (!hit) { this.toasts.flash(`${t} is not in ${this.fromName()} on this date.`, 'error'); return; }
    const l = this.lineOf(hit.row);
    this.cur.set(l);
    if (hit.serialNo) {
      if (l.serials.some(s => s.toUpperCase() === hit.serialNo!.toUpperCase())) this.toasts.flash(`${hit.serialNo} is already ticked.`, 'error');
      else { tickSerial(l, hit.serialNo); this.toasts.flash(`${hit.serialNo}: ${l.itemName}, ${qtyText(l.qty)} used.`); }
      this.touch();
    } else if (l.trackSerial) this.openSerials(l);
    else { setQty(l, String(l.qty + 1)); this.touch(); }
  }

  // ── what is made ──

  make(i: StockJournalItem | undefined): void {
    if (!i) { if (this.makeText().trim()) this.toasts.flash(`${this.makeText().trim()} is not an item that can be made here.`, 'error'); return; }
    this.makeText.set(''); this.makeOpen.set(false); this.makeAt.set(0);
    const l = newMade(i);
    this.allMade.set([...this.allMade(), l]);
    this.touch();
    const at = this.allMade().length - 1;
    if (l.trackBatch) this.focus('batch' + at); else if (l.trackSerial) this.openMadeSerials(l); else this.focus('made' + at);
  }
  onMakeText(v: string): void { this.makeText.set(v); this.makeOpen.set(true); this.makeAt.set(0); }
  onMakeKey(e: KeyboardEvent): void {
    const n = this.makeable().length;
    if (e.key === 'ArrowDown') { e.preventDefault(); this.makeOpen.set(true); this.makeAt.set(Math.min(Math.max(0, n - 1), this.makeAt() + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); this.makeAt.set(Math.max(0, this.makeAt() - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (this.makeText().trim() || this.makeOpen()) this.make(this.makeable()[this.makeAt()]); }
    else if (e.key === 'Escape' && this.makeOpen()) { e.preventDefault(); this.makeOpen.set(false); }
  }
  focusMade(i: number): void { this.focus('made' + i); }
  closeMake(): void { setTimeout(() => this.makeOpen.set(false), 150); }
  openMadeSerials(l: MadeLine): void { this.serialText.set(''); this.madeSerial.set(l); this.focus('newSerial'); }
  addMadeSerials(e: Event | null, text = this.serialText()): void {
    e?.preventDefault();
    const l = this.madeSerial();
    if (!l || !text.trim()) return;
    const twice = addSerials(l, text);
    if (twice.length) this.toasts.flash(`${twice.join(', ')} ${twice.length === 1 ? 'is' : 'are'} already typed.`, 'error');
    this.serialText.set('');
    this.touch();
  }
  /** A list pasted from a sheet: a one-line box would join its lines. */
  pasteSerials(e: ClipboardEvent): void { const t = e.clipboardData?.getData('text') ?? ''; if (/[\n\r,;\t]/.test(t.trim())) this.addMadeSerials(e, t); }
  dropSerial(no: string): void { const l = this.madeSerial(); if (l) { removeSerial(l, no); this.touch(); } }
  closeMadeSerials(): void { const l = this.madeSerial(); if (!l) return; this.addMadeSerials(null); this.madeSerial.set(null); this.focus('made' + this.allMade().indexOf(l)); }

  // ── serial numbers ──

  openSerials(l: MoveLine): void { this.cur.set(l); this.serialText.set(''); this.serialLine.set(l); this.focus('serialNo'); }
  tick(no: string): void { const l = this.serialLine(); if (l) { tickSerial(l, no); this.touch(); } }
  tickAll(): void { const l = this.serialLine(); if (l) { takeAll(l); this.touch(); } }
  untickAll(): void { const l = this.serialLine(); if (l) { setSerials(l, []); this.touch(); } }
  scanSerial(e: Event): void {
    e.preventDefault();
    const l = this.serialLine(), t = this.serialText().trim().toUpperCase();
    if (!l || !t) return;
    const s = serialRows(l).find(x => x.no.toUpperCase() === t);
    if (!s || s.gone) this.toasts.flash(`Serial number ${this.serialText().trim()} of ${l.itemName} is not in ${this.fromName()}.`, 'error');
    else if (!s.on) { tickSerial(l, s.no); this.touch(); }
    this.serialText.set('');
  }
  closeSerials(): void { const l = this.serialLine(); this.serialLine.set(null); if (l && !this.picks()) this.focusBox(l); }

  // ── Pick from stock ──

  openPick(): void {
    if (!this.editing() || this.picks() || this.fill() || this.serialLine() || this.madeSerial()) return;
    if (this.stockBusy()) { this.toasts.flash('Reading the stock. Try again in a moment.'); return; }
    const on = new Map(this.all().map(l => [lineKey(l), l]));
    this.pickFind.set('');
    this.picks.set(this.stock().map(r => { const p = fromStock(r), l = on.get(lineKey(p)); return l ? { ...p, qty: l.qty, text: l.text, bad: l.bad, serials: [...l.serials] } : p; }));
    this.focus('pickFind');
  }
  /** Ticking takes all of it; the box changes the quantity. Pieces with serial numbers are chosen. */
  tickPick(l: MoveLine): void {
    if (l.qty > 0 || l.bad) { if (l.trackSerial) setSerials(l, []); else setQty(l, ''); }
    else if (l.trackSerial) this.openSerials(l);
    else takeAll(l);
    this.touch();
  }
  pickAll(): void { this.pickRows().forEach(takeAll); this.touch(); }
  addPicked(): void {
    const p = this.picks();
    if (!p) return;
    const bad = p.find(l => l.bad);
    if (bad) { this.toasts.flash(`Type the quantity of ${bad.itemName} as a number.`, 'error'); return; }
    const by = new Map(p.map(l => [lineKey(l), l]));
    // the lines keep their order; what is not ticked any more goes, the new ones follow
    const kept = this.all().filter(l => !by.has(lineKey(l)) || by.get(lineKey(l))!.qty > 0).map(l => by.get(lineKey(l)) ?? l);
    const had = new Set(kept.map(lineKey));
    this.all.set([...kept, ...p.filter(l => l.qty > 0 && !had.has(lineKey(l)))]);
    this.picks.set(null);
    this.touch();
  }

  // ── Fill from BOM ──

  openFill(itemId = 0): void {
    if (!this.editing() || this.fill() || this.picks() || this.serialLine() || this.madeSerial()) return;
    if (this.stockBusy()) { this.toasts.flash('Reading the stock. Try again in a moment.'); return; }
    this.fill.set({ row: null, text: '', open: false, at: 0, qty: 0, qtyText: '', bad: false, bom: null });
    this.focus('bomItem');
    this.api.stockJournalBoms().subscribe({
      next: r => {
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not read the BOMs.', 'error'); return; }
        this.boms.set(r.data);
        const row = r.data.find(b => b.itemId === itemId);
        if (row) this.chooseBom(row);
      },
      error: () => this.toasts.flash('Could not read the BOMs.', 'error'),
    });
  }
  private patchFill(change: Partial<NonNullable<ReturnType<typeof this.fill>>>): void { const f = this.fill(); if (f) this.fill.set({ ...f, ...change }); }
  bomText(): string { const f = this.fill(); return !f ? '' : f.open || !f.row ? f.text : f.row.itemName + (f.row.itemCode ? ` · ${f.row.itemCode}` : ''); }
  onBomText(text: string): void { this.patchFill({ text, open: true, at: 0 }); }
  openBoms(): void { if (!this.fill()?.open) this.patchFill({ text: '', open: true, at: 0 }); }
  closeBoms(): void { setTimeout(() => this.patchFill({ open: false }), 150); }
  onBomKey(e: KeyboardEvent): void {
    const f = this.fill()!, n = this.bomOffered().length;
    if (e.key === 'ArrowDown') { e.preventDefault(); if (f.open) this.patchFill({ at: Math.min(Math.max(0, n - 1), f.at + 1) }); else this.openBoms(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); this.patchFill({ at: Math.max(0, f.at - 1) }); }
    else if (e.key === 'Enter') { e.preventDefault(); const b = this.bomOffered()[f.at]; if (f.open && b) this.chooseBom(b); else if (f.row) this.focus('bomQty'); else if (f.text.trim()) this.toasts.flash(`${f.text.trim()} has no active BOM.`, 'error'); }
    else if (e.key === 'Escape' && f.open) { e.preventDefault(); this.patchFill({ open: false, text: '' }); }
  }
  chooseBom(row: BomRow): void {
    this.patchFill({ row, text: '', open: false, at: 0, bom: null, qty: +row.qty, qtyText: String(+row.qty), bad: false });
    this.api.stockJournalBom(row.itemId, this.form()?.voucherDate || this.today).subscribe({
      next: r => {
        if (this.fill()?.row?.itemId !== row.itemId) return;                // another item was chosen meanwhile
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not read the BOM.', 'error'); this.patchFill({ row: null }); return; }
        this.patchFill({ bom: r.data });
        const box = () => this.host.nativeElement.querySelector('[name="bomQty"]') as HTMLInputElement | null;
        setTimeout(() => { box()?.focus(); box()?.select(); }, 30);
      },
      error: () => { this.toasts.flash('Could not read the BOM.', 'error'); this.patchFill({ row: null }); },
    });
  }
  typeFill(text: string): void { const n = parseQty(text.replace('=', ''), this.fill()?.row?.decimals ?? 0, 0); this.patchFill({ qtyText: text, qty: n ?? 0, bad: n === undefined }); }
  async fillNow(): Promise<void> {
    const f = this.fill(), form = this.form(), plan = this.plan();
    if (!f || !form) return;
    if (!f.row || !f.bom) { this.toasts.flash('Choose the item to make.', 'error'); return; }
    if (!plan) { this.toasts.flash(`Type how many ${f.row.itemName} are made${f.bad ? ' as a number' : ''}.`, 'error'); return; }
    if ((this.all().length || this.allMade().length || this.allExtras().some(e => !blankExtra(e))) && !(await this.ask.confirm('Replace the lines already on this journal?'))) return;
    this.all.set(fillUsed(plan, this.stock()));
    this.allMade.set(fillMade(f.bom, f.qty, plan));
    this.allExtras.set(fillExtras(plan));
    form.purpose = null;
    form.bomItemId = this.showValue() ? null : f.bom.itemId;                // the server puts the costs in
    this.fill.set(null);
    this.touch();
    const at = this.allMade()[0], first = this.all().find(l => l.trackSerial);
    if (first) this.focusBox(first); else if (at?.trackBatch) this.focus('batch0'); else this.focus('made0');
  }

  // ── toolbar actions ──

  onNew(): void { if (this.canAdd() && !this.editing()) this.open('new'); }
  onEdit(): void {
    if (!this.canEdit()) return;
    if (this.view() === 'list') { const r = this.selectedRow(); if (r) { this.editNext = true; this.open(r.voucherId); } return; }
    this.startEdit();
  }
  async onDiscard(): Promise<void> {
    if (!(await this.confirmLeave())) return;
    this.conflict.set('');
    const id = this.form()?.voucherId;
    if (id) this.load(id); else this.open(null);
  }

  onSave(): void {
    const f = this.form();
    if (!f || !this.canSave() || this.busy() || this.stockBusy() || this.serialLine() || this.madeSerial() || this.picks() || this.fill()) return;
    const isNew = !f.voucherId;
    let p = journalProblem(this.doc(f), this.today, this.lockedUpTo(), this.fromName());
    if (!p && isNew && !this.series().length) p = 'Stock Journal has no number series in this branch. Add one in Finance Settings › Numbering.';
    if (!p && isNew && this.pickedSeries()?.method === 3 && !(f.manualNo ?? '').trim()) p = 'Type the number: this series is numbered by hand.';
    if (p) { this.toasts.flash(p, 'error'); return; }
    if (isNew) f.seriesId = this.pickedSeries()?.seriesId ?? null;
    this.busy.set(true);
    this.conflict.set('');
    this.api.saveStockJournal(toSave(this.doc(f))).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.refused(r); return; }
        this.toasts.flash(r.message || 'Stock journal saved.');
        const id = r.data.voucherId;
        this.mode.set('view');
        if (isNew) { this.openKey = String(id); this.open(id, true); }
        this.load(id);
        this.warnings.set(r.data.warnings ?? []);
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not saved.', 'error'); },
    });
  }
  private refused(r: ApiResponse<unknown>): void {
    const m = r.message || 'Not saved.';
    if (/Reload to see the latest/.test(m)) this.conflict.set(m);
    this.toasts.flash(m, 'error');
  }
  reload(): void { const id = this.form()?.voucherId; this.conflict.set(''); if (id) this.load(id); }

  onCancelDoc(): void {
    if (!this.canCancel()) return;
    if (this.view() === 'list') { const r = this.selectedRow(); if (r) { this.cancelNext = true; this.open(r.voucherId); } return; }
    this.askCancel();
  }
  private askCancel(): void { if (!this.canCancel()) return; this.reason.set(''); this.cancelAsk.set(true); this.focus('actionReason'); }
  confirmCancel(): void {
    const f = this.form(), reason = this.reason().trim();
    if (!f || this.busy()) return;
    if (!reason) { this.toasts.flash('Type the reason.', 'error'); return; }
    this.busy.set(true);
    this.api.cancelStockJournal(f.voucherId, { version: f.version, reason }).subscribe({
      next: r => {
        this.busy.set(false);
        this.cancelAsk.set(false);
        if (!r.success) { this.refused(r); return; }
        this.toasts.flash(r.message || 'Cancelled.');
        this.warnings.set(r.data?.warnings ?? []);
        this.load(f.voucherId);
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not cancelled.', 'error'); },
    });
  }

  onPrevious(): void { const id = this.position().prev; if (id) this.open(id); }
  onNext(): void { const id = this.position().next; if (id) this.open(id); }
  /** The find or scan box of the page; an opened one has none: back to the list, find there. */
  async onFind(): Promise<void> {
    if (this.view() === 'form' && !this.host.nativeElement.querySelector('.find-box')) { if (!(await this.confirmLeave())) return; await this.open(null); }
    setTimeout(() => (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus(), 50);
  }
  readonly backTo = signal<FinanceBackTo | null>(null);
  async goBack(): Promise<void> {
    if (!(await this.confirmLeave())) return;
    const b = this.backTo();
    if (b && this.view() === 'form') this.router.navigateByUrl(financeBackUrl(this.router, b, this.form()?.voucherId)); else this.open(null);
  }
  private async confirmLeave(): Promise<boolean> { return !this.dirty() || (await this.ask.confirm('Leave without saving the changes?')); }

  // ── print (Alt+P): framed by the tenant's letterhead ──

  onPrint(): void {
    if (this.view() === 'list') this.printer.print(() => this.listPrint());
    else if (this.form()) this.printer.print(this.slip());
  }
  /** Goes with the goods: no cost on it. */
  private slip(): FinancePrintDoc {
    const f = this.form()!, line = '…………………………', used = this.lines(), made = this.made();
    const table = (title: string, godown: string, rows: (MoveLine | MadeLine)[]): FinancePrintDoc['blocks'] => rows.length ? [
      { kind: 'note', text: title },
      { kind: 'table', columns: [{ title: '#' }, { title: 'Item' }, { title: 'Batch / serial numbers' }, { title: 'Godown' }, { title: 'Quantity', right: true }],
        rows: rows.map((l, n) => ({ cells: [String(n + 1), itemText(l), [batchText(l), l.serials.join(', ')].filter(Boolean).join(' · '), godown, `${qtyText(l.qty)} ${l.unitSymbol ?? ''}`] })) }] : [];
    const blocks: FinancePrintDoc['blocks'] = [
      { kind: 'fields', fields: [['Number', f.voucherNo ?? 'Not saved yet'], ['Date', dmy(f.voucherDate)], ...(f.purpose ? [['Used for', purposeName(f.purpose)] as [string, string]] : []), ['Done by', f.doneBy ?? ''], ['Note', f.note ?? '']] },
      ...table('Used', this.fromName(), used), ...table('Made', this.toName(), made),
      { kind: 'note', text: `Done by ${line}   ·   Checked by ${line}` },
    ];
    if (f.status === CANCELLED) blocks.unshift({ kind: 'note', text: `CANCELLED · Reason: ${f.cancelReason ?? ''}` });
    return { title: `Stock Journal · ${f.voucherNo ?? 'New'}`, subtitle: dmy(f.voucherDate), blocks };
  }
  private async listPrint(): Promise<FinancePrintDoc> {
    let rows: StockJournalRow[] = [];
    for (let i = 0; i < 50; i++) {
      const r = await firstValueFrom(this.api.listStockJournals(this.query(rows.length, 1000)));
      if (!r.success || !r.data) throw new Error(r.message || 'Could not load the stock journals.');
      rows = rows.concat(r.data.rows);
      if (!r.data.hasMore) break;
    }
    const v = !!this.page()?.showValue;
    const { from, to } = periodRange(this.period(), new Date(), this.range());
    return {
      title: 'Stock Journals', subtitle: [this.branchName(), kindName(this.kind()), from && to ? `${dmy(from)} to ${dmy(to)}` : ''].filter(Boolean).join(' · '), landscape: true,
      blocks: [{ kind: 'table', columns: [{ title: 'Number', mono: true }, { title: 'Date' }, { title: 'Kind' }, { title: 'Used' }, { title: 'Made' }, { title: 'Done by' },
          ...(v ? [{ title: 'Value', right: true }] : []), { title: 'Status' }, { title: 'By' }],
        rows: rows.map(r => ({ cells: [r.voucherNo ?? '', dmy(r.voucherDate), kindName(r.kind), [usedText(r), purposeName(r.purpose)].filter(Boolean).join(' · '), madeText(r), r.doneBy ?? '', ...(v ? [r.status === CANCELLED ? '—' : money(r.value)] : []), statusName(r.status), r.userName ?? ''] })) }],
    };
  }

  // ── keys ──

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented) return;
    if (this.cancelAsk()) { if (e.key === 'Escape') { e.preventDefault(); this.cancelAsk.set(false); } return; }
    if (this.serialLine()) { if (e.key === 'Escape') { e.preventDefault(); this.closeSerials(); } return; }
    if (this.madeSerial()) { if (e.key === 'Escape') { e.preventDefault(); this.closeMadeSerials(); } return; }
    if (this.picks()) { if (e.key === 'Escape') { e.preventDefault(); this.picks.set(null); } return; }
    if (this.fill()) { if (e.key === 'Escape') { e.preventDefault(); this.fill.set(null); } return; }
    if (this.view() === 'form') {
      if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'b' && this.editing()) { e.preventDefault(); this.openFill(); return; }
      if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'o' && this.editing()) { e.preventDefault(); this.openPick(); return; }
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
    else if (e.key === 'Enter' && this.selectedRow()) { e.preventDefault(); this.open(this.selectedRow()!.voucherId); }
  }
  private focus(name: string): void { if (name) setTimeout(() => (this.host.nativeElement.querySelector(`[name="${name}"]`) as HTMLElement | null)?.focus(), 30); }
}
