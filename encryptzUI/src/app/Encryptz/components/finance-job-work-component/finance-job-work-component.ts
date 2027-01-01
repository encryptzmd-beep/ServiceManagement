import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { Subject, debounceTime, firstValueFrom, forkJoin, of } from 'rxjs';
import { ApiResponse } from '../../Models/ApiModels';
import { Bom, BomRow } from '../../Models/BomModels';
import { FinanceAuditDto, FinanceRights, GodownDto, LedgerRowDto, VoucherNewDto } from '../../Models/FinanceModels';
import { GodownStockRow } from '../../Models/GodownTransferModels';
import { JobWork, JobWorkLine, JobWorkPage, JobWorkPending, JobWorkPendingRow, JobWorkReceipt, JobWorkReceiptLine, JobWorkRow } from '../../Models/JobWorkModels';
import { StockJournalItem } from '../../Models/StockJournalModels';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { exportExcel } from '../crm-reports-component/crm-export';
import { matchesItem } from '../finance-bom-component/bom-rules';
import { MoveLine, batchText, fromStock, itemText, left, lineKey, lineValue, matches, mergeStock, parseQty, scanned, serialRows, setQty, setSerials, sumMoves, takeAll, tickSerial, usable } from '../finance-godown-transfer-component/godown-transfer-rules';
import { LedgerPopupRequest } from '../finance-ledgers-component/finance-ledgers-component';
import { money } from '../finance-ledgers-component/finance-masters';
import { LedgerPopupComponent, isCreateKey } from '../finance-ledgers-component/ledger-popup';
import { qtyText } from '../finance-orders-component/order-rules';
import { FinanceBackTo, financeBackTo, financeBackUrl } from '../finance-shell-component/finance-back';
import { FinanceHistoryComponent, HistoryChange } from '../finance-shell-component/finance-history';
import { FinancePrintDoc, FinancePrintService } from '../finance-shell-component/finance-print';
import { FloatListDirective } from '../finance-shell-component/float-list.directive';
import { fillPlan, fillUsed } from '../finance-stock-journal-component/bom-fill';
import { MadeLine, addSerials, newMade, removeSerial, setMadeQty, setRate } from '../finance-stock-journal-component/stock-journal-rules';
import { PERIODS, Period, dmy, isLockedDay, periodRange, ymd } from '../finance-vouchers-component/voucher-rules';
import { TransactionMode, TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import {
  BACK, CANCELLED, CostRow, LOST, MADE, MatLine, PARTS, Part, PendingBy, RETURNS, ReceiveForm, USED, autoQty, blankCost, bomNeeds, bomTold, costEach, docState, dueOf, dueText, jobHistory, makeText, matValue, moveLine, newCost, partText,
  pendingCards, pendingGroups, pendingRows, receiptText, receiveCosts, receiveMade, receiveMaterial, receiveProblem, receiveSum, returnByOf, rowItems, rowThere, sendProblem, setPart, setSide, stateClass, stateName, stateOf, still, toReceive, toSave, workCost,
} from './job-work-rules';
import { PickBox } from './pick-box';

const PAGE = 100;
type Tab = 'sent' | 'received' | 'pending';
interface Fill { row: BomRow | null; qty: number; qtyText: string; bad: boolean; bom: Bom | null; }

/**
 * Finance › Inventory › Job Work (page 44, approved mock docs/mockups/finance-job-work.html, ProjectDB 112, MainDB 131).
 * Material sent to a job worker stays the tenant's stock, in a godown of the job worker. A receipt says what came back made, what was used,
 * came back unused or was lost; the made goods cost the used material and the charge. Nothing is posted.
 * ?open=new | <voucher id of the challan or a receipt>; ?tab=received | pending; &back=.
 * Keys: Alt+N send, Alt+E edit, Alt+R receive, Alt+B fill from BOM, Alt+O pick from stock, Ctrl+A save, Esc, Alt+D cancel, Alt+P print, Ctrl+F find.
 */
@Component({
  selector: 'app-finance-job-work',
  standalone: true,
  imports: [FormsModule, TransactionToolbarComponent, FinanceHistoryComponent, FloatListDirective, LedgerPopupComponent],
  templateUrl: './finance-job-work-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', '../finance-vouchers-component/finance-voucher-component.scss', '../finance-orders-component/finance-order-component.scss',
    '../finance-stock-count-component/finance-stock-count-component.scss', '../finance-godown-transfer-component/finance-godown-transfer-component.scss', './finance-job-work-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceJobWorkComponent {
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
  readonly batchText = batchText;
  readonly keyOf = lineKey;
  readonly left = left;
  readonly rowItems = rowItems;
  readonly rowThere = rowThere;
  readonly makeText = makeText;
  readonly dueText = dueText;
  readonly dueOf = dueOf;
  readonly stateOf = stateOf;
  readonly stateName = stateName;
  readonly stateClass = stateClass;
  readonly receiptText = receiptText;
  readonly still = still;
  readonly partText = partText;
  readonly matValue = matValue;
  readonly blankCost = blankCost;
  readonly PARTS = PARTS;
  readonly RETURNS = RETURNS;
  readonly CANCELLED = CANCELLED;
  readonly periods = PERIODS;
  readonly states = [{ id: 0, name: 'All' }, { id: 1, name: 'Open' }, { id: 2, name: 'Closed' }];
  readonly dues = [{ id: 'all', name: 'All' }, { id: 'soon', name: 'Due soon' }, { id: 'over', name: 'Over the time' }] as const;
  readonly abs = Math.abs;
  readonly today = ymd(new Date());

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly rights = signal<FinanceRights>({ view: false, create: false, edit: false, delete: false });
  readonly canNewLedger = signal(false);
  readonly lockedUpTo = signal<string | null>(null);
  readonly info = signal<VoucherNewDto | null>(null);
  readonly godowns = signal<GodownDto[]>([]);

  // ── lists ──
  readonly tab = signal<Tab>('sent');
  readonly page = signal<JobWorkPage | null>(null);
  readonly rows = signal<JobWorkRow[]>([]);
  readonly listBusy = signal(false);
  readonly workerId = signal(0);
  readonly state = signal(1);
  readonly showCancelled = signal(false);
  readonly search = signal('');
  readonly period = signal<Period>('fy');
  readonly range = signal({ from: this.today, to: this.today });
  readonly cursor = signal(0);
  private searchTyped = new Subject<string>();
  readonly selectedRow = computed(() => this.tab() === 'pending' ? null : this.rows()[this.cursor()] ?? null);
  /** Job workers that had material of this branch: each has a godown. */
  readonly workers = computed(() => this.branchGodowns().filter(g => g.kind === 5 && g.ledgerId).map(g => ({ id: g.ledgerId!, name: g.ledgerName || g.name })).sort((a, b) => a.name.localeCompare(b.name)));

  // ── With job workers ──
  readonly pending = signal<JobWorkPending | null>(null);
  readonly asOn = signal(this.today);
  readonly by = signal<PendingBy>('challan');
  readonly due = signal<'all' | 'soon' | 'over'>('all');
  readonly pendFound = computed(() => pendingRows(this.pending()?.rows ?? [], this.search(), this.due(), this.asOn()));
  readonly groups = computed(() => pendingGroups(this.pendFound(), this.by()));
  readonly pendCards = computed(() => pendingCards(this.pendFound()));
  readonly pendTotal = computed(() => Math.round(this.pendFound().reduce((t, r) => t + +(r.value ?? 0), 0) * 100) / 100);
  /** The rows as they are shown, for ↑ ↓. */
  readonly pendShown = computed(() => this.groups().flatMap(g => g.rows));
  readonly pendRow = computed(() => this.pendShown()[this.cursor()] ?? null);

  // ── one challan ──
  readonly view = signal<'list' | 'form'>('list');
  readonly mode = signal<TransactionMode>('view');
  readonly form = signal<JobWork | null>(null);
  private readonly all = signal<MoveLine[]>([]);
  private readonly rev = signal(0);
  private original = '';
  private openKey: string | null | undefined = undefined;
  private editNext = false;
  private cancelNext = false;
  private receiveNext = false;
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
  readonly cancelOf = signal<JobWorkReceipt | null>(null);
  readonly reason = signal('');
  /** The receipt shown with its lines. */
  readonly openReceipt = signal(0);

  readonly editing = computed(() => this.mode() !== 'view');
  readonly isNew = computed(() => { this.rev(); return !this.form()?.voucherId; });
  readonly status = computed(() => { this.rev(); return this.form()?.status ?? 1; });
  readonly lines = computed(() => { this.rev(); return [...this.all()]; });
  readonly saved = computed<JobWorkLine[]>(() => { this.rev(); return this.form()?.lines ?? []; });
  readonly savedValue = computed(() => Math.round(this.saved().reduce((t, l) => t + +(l.value ?? 0), 0) * 100) / 100);
  readonly sum = computed(() => sumMoves(this.lines(), false));
  readonly receipts = computed(() => { this.rev(); return this.form()?.receipts ?? []; });
  readonly live = computed(() => this.receipts().filter(r => r.status !== CANCELLED));
  readonly docState = computed(() => { this.rev(); const f = this.form(); return f ? docState(f) : 'with' as const; });
  readonly isOpen = computed(() => this.status() !== CANCELLED && this.saved().some(l => +(l.pending ?? 0) > 0));
  readonly makeLeft = computed(() => { this.rev(); const f = this.form(); return f?.makeItemId ? Math.max(0, Math.round((+(f.makeQty ?? 0) - +(f.madeQty ?? 0)) * 10000) / 10000) : 0; });
  readonly branchGodowns = computed(() => this.godowns().filter(g => g.locationId === this.info()?.locationId));
  readonly choices = computed(() => { this.rev(); const f = this.form(); return this.branchGodowns().filter(g => usable(g) || (!this.receiving() && g.godownId === f?.godownId)); });
  readonly fromName = computed(() => { this.rev(); const f = this.form(); return this.godowns().find(g => g.godownId === f?.godownId)?.name ?? f?.godown ?? ''; });
  readonly branchName = computed(() => this.branchGodowns()[0]?.locationName ?? '');
  private readonly workerGodown = computed(() => { this.rev(); const id = this.form()?.workerLedgerId; return this.branchGodowns().find(g => g.kind === 5 && g.ledgerId === id)?.godownId ?? 0; });
  /** While typing it follows the date; a saved challan keeps its own. */
  readonly returnBy = computed(() => { this.rev(); const f = this.form(); return !f ? null : this.editing() ? returnByOf(f.voucherDate, f.returnKind) : f.returnBy ?? null; });
  readonly locked = computed(() => { this.rev(); const f = this.form(); return !!f && !this.isNew() && isLockedDay(f.voucherDate, this.lockedUpTo()); });
  readonly dirty = computed(() => { this.rev(); return !!this.form() && (this.editing() || this.receiving()) && this.snapshot() !== this.original; });
  readonly series = computed(() => this.info()?.series ?? []);
  readonly pickedSeries = computed(() => { this.rev(); const id = this.form()?.seriesId ?? this.info()?.seriesId; return this.series().find(s => s.seriesId === id) ?? this.series()[0] ?? null; });

  // ── the job worker: party ledgers, found as you type ──
  readonly parties = signal<LedgerRowDto[]>([]);
  private partySeq = 0;
  readonly ledgerAsk = signal<LedgerPopupRequest | null>(null);
  readonly workerBox = new PickBox<LedgerRowDto>(() => this.parties(), l => this.setWorker(l), () => this.openCreate(), q => this.searchParties(q));

  // ── what is to be made ──
  readonly items = signal<StockJournalItem[]>([]);
  readonly makeItems = computed(() => { const sent = new Set(this.lines().map(l => l.itemId)); return this.makeBox.open() ? this.items().filter(i => !sent.has(i.itemId) && matches(i, this.makeBox.text())).slice(0, 50) : []; });
  readonly makeBox: PickBox<StockJournalItem> = new PickBox<StockJournalItem>(() => this.makeItems(), i => { this.patch({ makeItemId: i.itemId, makeItem: i.itemName, makeCode: i.itemCode, makeUnit: i.unitSymbol }); this.focus('makeQty'); }, t => this.noItem(t));
  readonly makeQtyText = signal('');
  readonly makeQtyBad = signal(false);

  // ── adding material ──
  readonly scanText = signal('');
  readonly offered = computed(() => {
    if (!this.addBox.open()) return [];
    const on = new Set(this.lines().map(lineKey)), make = this.form()?.makeItemId;
    return this.stock().filter(r => !on.has(lineKey(r)) && r.itemId !== make && matches(r, this.addBox.text())).slice(0, 50);
  });
  readonly addBox: PickBox<GodownStockRow> = new PickBox<GodownStockRow>(() => this.offered(), r => this.add(r), t => this.toasts.flash(`${t} is not in ${this.fromName()} on this date.`, 'error'));
  readonly serialLine = signal<MoveLine | null>(null);
  readonly serialText = signal('');
  readonly serialList = computed(() => { this.rev(); const l = this.serialLine(); return l ? serialRows(l) : []; });
  readonly picks = signal<MoveLine[] | null>(null);
  readonly pickFind = signal('');
  readonly pickRows = computed(() => { this.rev(); return (this.picks() ?? []).filter(l => matches(l, this.pickFind())); });
  readonly pickCount = computed(() => { this.rev(); return (this.picks() ?? []).filter(l => l.qty > 0 || l.bad).length; });

  // ── Fill from BOM (sending) ──
  readonly boms = signal<BomRow[] | null>(null);
  readonly fill = signal<Fill | null>(null);
  readonly bomOffered = computed(() => this.bomBox.open() ? (this.boms() ?? []).filter(b => matchesItem(b, this.bomBox.text())).slice(0, 50) : []);
  readonly bomBox: PickBox<BomRow> = new PickBox<BomRow>(() => this.bomOffered(), b => this.chooseBom(b), t => this.toasts.flash(`${t} has no active BOM.`, 'error'));
  readonly plan = computed(() => { const f = this.fill(); return f?.bom && !f.bad && f.qty > 0 ? fillPlan(f.bom, f.qty, this.stock()) : null; });
  readonly serialNeeded = computed(() => (this.fill()?.bom?.components ?? []).filter(l => l.trackSerial).map(l => l.itemName).join(', '));

  // ── receiving ──
  readonly receiving = signal(false);
  readonly recv = signal<ReceiveForm | null>(null);
  private readonly allMats = signal<MatLine[]>([]);
  private readonly allMade = signal<MadeLine[]>([]);
  private readonly allCosts = signal<CostRow[]>([]);
  readonly mats = computed(() => { this.rev(); return [...this.allMats()]; });
  readonly made = computed(() => { this.rev(); return [...this.allMade()]; });
  /** One empty row at the end to type in; the job work charge is always the first. */
  readonly costs = computed(() => { this.rev(); const l = this.allCosts(); return l.length > 1 && blankCost(l[l.length - 1]) ? [...l] : [...l, this.nextCost]; });
  private nextCost = newCost(2);
  readonly rsum = computed(() => receiveSum(this.mats(), this.made(), this.allCosts().filter(c => !blankCost(c))));
  readonly eachQty = computed(() => autoQty(this.made()));
  readonly typedMade = computed(() => this.made().filter(l => l.typedRate != null && l.qty > 0));
  readonly autoMade = computed(() => this.made().filter(l => l.typedRate == null));
  readonly recvInfo = signal<VoucherNewDto | null>(null);
  readonly recvSeries = computed(() => { const i = this.recvInfo(), id = this.recv()?.seriesId ?? i?.seriesId; return i?.series.find(s => s.seriesId === id) ?? i?.series[0] ?? null; });
  /** Open challans of the branch: to choose the one the goods came with. */
  readonly openList = signal<JobWorkRow[]>([]);
  readonly openWorkers = computed(() => [...new Map(this.openList().map(r => [r.workerLedgerId, r.worker ?? ''])).entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)));
  readonly workerChallans = computed(() => { this.rev(); const id = this.form()?.workerLedgerId; return this.openList().filter(r => r.workerLedgerId === id); });
  /** The BOM of the item to be made, when it has one. */
  readonly workBom = signal<Bom | null>(null);
  private bomFilled = false;
  private readonly mainMade = computed(() => { this.rev(); const id = this.form()?.makeItemId; return this.made().find(l => l.itemId === id) ?? null; });
  /** Reads rev() itself: the line stays the same object when its quantity is typed. */
  readonly mainQty = computed(() => { this.rev(); return this.mainMade()?.qty ?? 0; });
  readonly needs = computed(() => bomNeeds(this.workBom(), this.mainQty(), this.mats()));
  readonly told = computed(() => bomTold(this.needs(), this.mats()));
  readonly addable = computed(() => {
    if (!this.madeBox.open()) return [];
    const sent = new Set(this.saved().map(l => l.itemId)), on = new Set(this.made().map(l => l.itemId));
    return this.items().filter(i => !sent.has(i.itemId) && (i.trackBatch || !on.has(i.itemId)) && matches(i, this.madeBox.text())).slice(0, 50);
  });
  readonly madeBox: PickBox<StockJournalItem> = new PickBox<StockJournalItem>(() => this.addable(), i => this.addMade(i), t => this.noItem(t));
  readonly madeSerial = signal<MadeLine | null>(null);
  readonly sideOf = signal<{ line: MatLine; part: (typeof PARTS)[number] } | null>(null);
  readonly sideRows = computed(() => { this.rev(); const s = this.sideOf(); return s ? (this.allMats().find(l => l.lineNum === s.line.lineNum)?.serials ?? []) : []; });
  readonly chooser = signal(false);
  readonly chooseFind = signal('');
  readonly chooseRows = computed(() => { const w = this.chooseFind().trim().toLowerCase().split(/\s+/).filter(Boolean); return this.openList().filter(r => w.every(x => `${r.voucherNo} ${r.worker} ${r.firstItem} ${r.makeItem ?? ''}`.toLowerCase().includes(x))); });

  // ── toolbar ──
  readonly toolbarMode = computed<TransactionMode>(() => this.view() === 'list' ? 'view' : this.mode() === 'new' || this.receiving() ? 'edit' : this.mode());
  readonly label = computed(() => { this.rev(); return this.view() === 'list' ? 'Job Work' : this.receiving() ? 'Receive' : this.form()?.voucherNo ?? 'Send material'; });
  readonly caption = computed(() => this.view() === 'list' ? 'Finance › Inventory' : 'Finance › Inventory › Job Work');
  readonly canAdd = computed(() => !!this.rights().create);
  readonly canReceive = computed(() => this.canAdd() && this.view() === 'form' && this.mode() === 'view' && !this.receiving() && this.isOpen());
  private readonly docFree = computed(() => this.mode() === 'view' && !this.receiving() && !this.isNew() && this.status() !== CANCELLED && !this.live().length && !this.locked());
  private readonly rowFree = computed(() => { const r = this.selectedRow(); return !!r && r.status !== CANCELLED && !isLockedDay(r.voucherDate, this.lockedUpTo()); });
  readonly canEdit = computed(() => !!this.rights().edit && (this.view() === 'list' ? this.tab() === 'sent' && this.rowFree() && this.selectedRow()!.state === 1 : this.docFree()));
  readonly canCancel = computed(() => !!this.rights().delete && (this.view() === 'list' ? this.rowFree() && (this.tab() === 'received' || this.selectedRow()!.state === 1) : this.docFree()));
  readonly canSave = computed(() => this.view() === 'form' && (this.receiving() || (this.editing() && this.isNew()) ? this.canAdd() : this.editing() && !!this.rights().edit));
  readonly position = computed(() => { this.rev(); return this.view() === 'list' || this.editing() || this.receiving() ? { prev: null, next: null } : { prev: this.form()?.previousId ?? null, next: this.form()?.nextId ?? null }; });

  constructor() {
    this.searchTyped.pipe(debounceTime(250), takeUntilDestroyed(this.destroyRef)).subscribe(() => { if (this.tab() !== 'pending') this.loadList(); });
    const refused = 'You do not have View on Finance › Job Work. Ask the owner to tick it in Users & Roles.';
    forkJoin({ me: this.api.me(), info: this.api.newJobWork(), godowns: this.api.getGodowns() }).subscribe({
      next: r => {
        this.loading.set(false);
        const rt = r.me.data?.jobWork;
        this.rights.set({ view: !!rt?.view, create: !!rt?.create, edit: !!rt?.edit, delete: !!rt?.delete });
        this.canNewLedger.set(!!r.me.data?.ledgers?.create);
        this.lockedUpTo.set(r.me.data?.lockedUpTo ?? null);
        if (!this.rights().view) { this.error.set(refused); return; }
        if (!r.info.success || !r.info.data) { this.error.set(r.info.message || 'Could not load Job Work.'); return; }
        this.info.set(r.info.data);
        this.godowns.set(r.godowns.data?.godowns ?? []);
        this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(p => this.onRoute(p));
      },
      error: e => { this.loading.set(false); this.error.set(e?.status === 403 ? refused : 'Could not load Job Work. Please try again.'); },
    });
  }

  private onRoute(p: ParamMap): void {
    const back = financeBackTo(p.get('back'), p.get('backName'));
    if (back) this.backTo.set(back);
    if (this.openKey === undefined) { const t = p.get('tab'); if (t === 'received' || t === 'pending') this.tab.set(t); }
    const key = p.get('open');
    if (key === this.openKey) return;
    this.openKey = key;
    this.closeDialogs();
    this.warnings.set([]); this.conflict.set('');
    if (!key) { this.view.set('list'); this.form.set(null); this.all.set([]); this.mode.set('view'); this.loadList(); return; }
    this.view.set('form');
    if (key === 'new') { this.startNew(); return; }
    const edit = this.editNext;
    this.editNext = false;
    this.load(Number(key), edit);
  }
  private closeDialogs(): void {
    this.cancelAsk.set(false); this.serialLine.set(null); this.picks.set(null); this.fill.set(null); this.madeSerial.set(null); this.sideOf.set(null); this.chooser.set(false); this.ledgerAsk.set(null);
    [this.workerBox, this.makeBox, this.addBox, this.bomBox, this.madeBox].forEach(b => b.reset());
    this.receiving.set(false);
  }

  // ── lists ──

  /** Open shows the challans of earlier years too. */
  private query(skip: number, take: number) {
    const side: 1 | 2 = this.tab() === 'received' ? 2 : 1, state = side === 1 ? this.state() || null : null;
    const { from, to } = state === 1 ? { from: null, to: null } : periodRange(this.period(), new Date(), this.range());
    return { side, workerId: this.workerId() || null, state, showCancelled: this.showCancelled(), from: from || null, to: to || null, search: this.search().trim() || null, skip, take };
  }
  loadList(more = false): void {
    if (this.tab() === 'pending') { this.loadPending(); return; }
    const tab = this.tab();
    this.listBusy.set(true);
    this.api.listJobWork(this.query(more ? this.rows().length : 0, PAGE)).subscribe({
      next: r => {
        if (tab !== this.tab()) return;
        this.listBusy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load Job Work.', 'error'); return; }
        this.page.set(r.data);
        this.rows.set(more ? [...this.rows(), ...r.data.rows] : r.data.rows);
        if (!more) this.cursor.set(Math.max(0, Math.min(this.cursor(), r.data.rows.length - 1)));
      },
      error: () => { this.listBusy.set(false); this.toasts.flash('Could not load Job Work.', 'error'); },
    });
  }
  private loadPending(): void {
    if (!/^2\d{3}-\d{2}-\d{2}$/.test(this.asOn())) return;
    this.listBusy.set(true);
    // the count on the tab comes with the list of challans
    forkJoin({ p: this.api.jobWorkPending(this.asOn(), this.workerId() || null), n: this.page() ? of(null) : this.api.listJobWork({ side: 1, state: 1, take: 1 }) }).subscribe({
      next: ({ p, n }) => {
        this.listBusy.set(false);
        if (n?.data) this.page.set({ ...n.data, rows: [] });
        if (!p.success || !p.data) { this.toasts.flash(p.message || 'Could not load the report.', 'error'); return; }
        this.pending.set(p.data);
        this.cursor.set(0);
      },
      error: () => { this.listBusy.set(false); this.toasts.flash('Could not load the report.', 'error'); },
    });
  }
  onSearch(v: string): void { this.search.set(v); this.cursor.set(0); this.searchTyped.next(v); }
  setTab(t: Tab): void {
    if (t === this.tab()) return;
    this.tab.set(t); this.rows.set([]); this.cursor.set(0); this.search.set('');
    this.router.navigate([], { relativeTo: this.route, queryParams: { tab: t === 'sent' ? null : t }, queryParamsHandling: 'merge', replaceUrl: true });
    this.loadList();
  }
  setWorkerFilter(id: number): void { this.workerId.set(+id); this.loadList(); }
  setState(id: number): void { this.state.set(id); this.loadList(); }
  toggleCancelled(): void { this.showCancelled.set(!this.showCancelled()); this.loadList(); }
  setPeriod(p: Period): void { this.period.set(p); if (p !== 'range') this.loadList(); }
  setRange(part: 'from' | 'to', v: string): void { this.range.set({ ...this.range(), [part]: v }); if (this.range().from && this.range().to) this.loadList(); }
  setAsOn(v: string): void { this.asOn.set(v); this.loadPending(); }
  setBy(b: PendingBy): void { this.by.set(b); this.cursor.set(0); }
  setDue(d: 'all' | 'soon' | 'over'): void { this.due.set(d); this.cursor.set(0); }
  open(id: number | 'new' | null, replaceUrl = false): Promise<boolean> {
    return this.router.navigate([], { relativeTo: this.route, queryParams: { open: id }, queryParamsHandling: 'merge', replaceUrl });
  }

  // ── opening a challan ──

  private startNew(): void {
    if (!this.canAdd()) { this.toasts.flash('You do not have Create on Finance › Job Work.', 'error'); this.open(null, true); return; }
    const g = this.branchGodowns().filter(usable), from = g.find(x => x.isDefault) ?? g[0];
    if (!from) { this.toasts.flash('This branch has no active godown. Add one in Masters › Godowns.', 'error'); this.open(null, true); return; }
    this.history.set(null);
    this.show({ voucherId: 0, voucherDate: this.today, workerLedgerId: 0, godownId: from.godownId, returnKind: 1, status: 1, lines: [], receipts: [] }, 'new');
    this.loadStock(); this.loadItems();
    this.focus('worker');
  }
  private load(id: number, edit = false): void {
    this.busy.set(true);
    this.api.getJobWork(id).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Job work not found.', 'error'); this.open(null, true); return; }
        const j = r.data;
        j.voucherDate = ymd(j.voucherDate);
        j.returnBy = j.returnBy ? j.returnBy.substring(0, 10) : null;
        this.showValue.set(!!j.showValue);
        this.show(j, 'view');
        this.openReceipt.set(j.openReceiptId ?? 0);
        this.loadHistory(j);
        const cancel = this.cancelNext, receive = this.receiveNext;
        this.cancelNext = this.receiveNext = false;
        if (edit && this.canEdit()) this.startEdit();
        else if (receive) this.startReceive();
        else if (cancel) { const rc = this.receipts().find(x => x.voucherId === j.openReceiptId); if (rc) this.askCancelReceipt(rc); else this.askCancel(); }
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not load the challan.', 'error'); this.open(null, true); },
    });
  }
  private loadHistory(j: JobWork): void {
    const docs = [{ id: j.voucherId, no: j.voucherNo ?? '', receipt: false }, ...(j.receipts ?? []).map(r => ({ id: r.voucherId, no: r.voucherNo ?? '', receipt: true }))];
    forkJoin(docs.map(d => this.api.jobWorkHistory(d.id))).subscribe({
      next: h => {
        if (this.form() !== j) return;
        const x = jobHistory(docs.map((d, i) => ({ ...d, rows: h[i].success && h[i].data ? h[i].data! : [] })));
        this.historyChanges = x.changes;
        this.history.set(x.items);
      },
      error: () => this.history.set([]),
    });
  }
  private show(j: JobWork, mode: TransactionMode): void {
    this.form.set(j);
    this.all.set(j.lines.map(moveLine));
    this.stock.set([]);
    this.mode.set(mode);
    this.cur.set(null);
    this.receiving.set(false); this.recv.set(null);
    this.scanText.set(''); this.addBox.reset(); this.workerBox.reset(); this.makeBox.reset();
    this.makeQtyText.set(j.makeQty ? String(+j.makeQty) : ''); this.makeQtyBad.set(false);
    this.original = this.snapshot();
    this.touch();
  }
  private snapshot(): string {
    const f = this.form();
    if (this.receiving()) return JSON.stringify([this.recv(), this.allMats().map(l => [l.usedText, l.backText, l.lostText, l.serials]), this.allMade().map(l => [l.itemId, l.batchNo, l.expiryDate, l.text, l.rateText, l.serials]), this.allCosts().filter(c => !blankCost(c)).map(c => [c.name, c.amount, c.eachText, c.totalText])]);
    return f ? JSON.stringify([toSave(f, this.all()), this.makeQtyText(), this.all().filter(l => l.bad).map(l => l.text)]) : '';
  }
  touch(): void { this.rev.update(v => v + 1); }
  private startEdit(): void { this.mode.set('edit'); this.loadStock(); this.loadItems(); }

  /** What the godown has on the date, without this challan, and what the job worker already has; what is typed stays. */
  loadStock(): void {
    const f = this.form();
    if (!f || !this.editing() || !f.godownId || !/^2\d{3}-\d{2}-\d{2}$/.test(f.voucherDate ?? '')) return;
    const keyNow = () => { const n = this.form(); return JSON.stringify([n?.voucherId, n?.voucherDate, n?.godownId, n?.workerLedgerId]); }, key = keyNow();
    this.stockBusy.set(true);
    this.api.jobWorkStock({ asOn: f.voucherDate!, fromGodownId: f.godownId, toGodownId: this.workerGodown() || null, voucherId: f.voucherId || null }).subscribe({
      next: r => {
        if (!this.editing() || key !== keyNow()) return;                   // changed meanwhile
        this.stockBusy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not read the stock.', 'error'); return; }
        this.showValue.set(r.data.showValue);
        this.stock.set(r.data.rows);
        this.all.set(mergeStock(this.all(), r.data.rows));
        this.touch();
      },
      error: () => { this.stockBusy.set(false); this.toasts.flash('Could not read the stock.', 'error'); },
    });
  }
  private loadItems(then: () => void = () => {}): void {
    if (this.items().length) { then(); return; }
    this.api.jobWorkItems().subscribe({ next: r => { if (r.success && r.data) this.items.set(r.data); else this.toasts.flash(r.message || 'Could not read the items.', 'error'); then(); }, error: () => { this.toasts.flash('Could not read the items.', 'error'); then(); } });
  }
  patch(change: Partial<JobWork>): void {
    const f = this.form();
    if (!f) return;
    Object.assign(f, change);
    this.touch();
    if ('voucherDate' in change || 'godownId' in change || 'workerLedgerId' in change) this.loadStock();
  }
  private noItem(t: string): void { this.toasts.flash(`${t} is not an item that keeps stock. Add it in Masters › Items first.`, 'error'); }

  // ── the job worker ──

  private searchParties(q: string): void {
    const seq = ++this.partySeq;
    this.api.listLedgers({ search: q.trim() || undefined, filter: 'party', take: 20 }).subscribe({
      next: r => { if (seq === this.partySeq) this.parties.set(r.data?.rows ?? []); },
      error: () => { if (seq === this.partySeq) this.parties.set([]); },
    });
  }
  private setWorker(l: LedgerRowDto): void { this.patch({ workerLedgerId: l.ledgerId, worker: l.name, workerGstin: l.gstin ?? null }); this.focus('makeItem'); }
  workerKey(e: KeyboardEvent): void { if (isCreateKey(e)) { e.preventDefault(); e.stopPropagation(); this.openCreate(); return; } this.workerBox.key(e); }
  /** Alt+C: a new party ledger in a popup; the challan stays as typed. */
  openCreate(): void {
    if (!this.canNewLedger()) { this.toasts.flash('You cannot create ledgers. Ask the owner to tick Create on Finance Ledgers in Users & Roles.', 'error'); return; }
    const name = this.workerBox.text().trim();
    this.workerBox.reset();
    this.ledgerAsk.set({ name, party: 2, from: 'Job Work · job worker' });
  }
  onLedgerCreated(l: LedgerRowDto): void { this.ledgerAsk.set(null); this.setWorker(l); }
  onLedgerClosed(): void { this.ledgerAsk.set(null); this.focus('worker'); }

  clearMake(): void { this.makeQtyText.set(''); this.makeQtyBad.set(false); this.patch({ makeItemId: null, makeItem: null, makeCode: null, makeUnit: null, makeQty: null }); }
  typeMakeQty(text: string): void {
    const n = parseQty(text.replace('=', ''), this.items().find(i => i.itemId === this.form()?.makeItemId)?.decimals ?? 4, 0);
    this.makeQtyText.set(text); this.makeQtyBad.set(n === undefined);
    this.patch({ makeQty: n || null });
  }

  // ── lines of the challan ──

  value(l: MoveLine): number { return lineValue(l, false); }
  type(l: MoveLine, text: string, box?: HTMLInputElement): void {
    setQty(l, text);
    if (box && box.value !== l.text) box.value = l.text;     // "=" becomes the quantity
    this.touch();
  }
  removeLine(l: MoveLine): void { this.all.set(this.all().filter(x => x !== l)); this.touch(); }
  /** Enter: the next box, after the last one the empty line. */
  nextBox(e: Event, by = 1, sel = '.snd .cb', last = 'addItem'): void {
    e.preventDefault();
    const all = [...this.host.nativeElement.querySelectorAll(sel)] as HTMLElement[], to = all[all.indexOf(e.target as HTMLElement) + by];
    if (to) { to.focus(); (to as HTMLInputElement).select?.(); } else if (by > 0 && last) this.focus(last);
  }
  private focusBox(l: MoveLine): void {
    this.cur.set(l);
    setTimeout(() => { const b = this.host.nativeElement.querySelector(`.snd [data-k="${CSS.escape(lineKey(l))}"] .cb`) as HTMLInputElement | null; b?.focus(); b?.select?.(); }, 30);
  }
  private lineOf(r: GodownStockRow): MoveLine {
    const on = this.all().find(l => lineKey(l) === lineKey(r));
    if (on) return on;
    const l = fromStock(r);
    this.all.set([...this.all(), l]);
    this.touch();
    return l;
  }
  add(r: GodownStockRow): void { const l = this.lineOf(r); if (l.trackSerial) this.openSerials(l); else this.focusBox(l); }

  /** Enter in Scan: a serial number is ticked; an item goes to its line, one more each time it is scanned. */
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
      else { tickSerial(l, hit.serialNo); this.toasts.flash(`${hit.serialNo}: ${l.itemName}, ${qtyText(l.qty)} to send.`); }
      this.touch();
    } else if (l.trackSerial) this.openSerials(l);
    else { setQty(l, String(l.qty + 1)); this.touch(); }
  }

  openSerials(l: MoveLine): void { this.cur.set(l); this.serialText.set(''); this.serialLine.set(l); this.focus('serialNo'); }
  tick(no: string): void { const l = this.serialLine(); if (l) { tickSerial(l, no); this.touch(); } }
  tickAll(on: boolean): void { const l = this.serialLine(); if (l) { if (on) takeAll(l); else setSerials(l, []); this.touch(); } }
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

  private readonly dialogOpen = () => !!(this.picks() || this.fill() || this.serialLine() || this.madeSerial() || this.sideOf() || this.ledgerAsk());

  openPick(): void {
    if (!this.editing() || this.dialogOpen()) return;
    if (this.stockBusy()) { this.toasts.flash('Reading the stock. Try again in a moment.'); return; }
    const on = new Map(this.all().map(l => [lineKey(l), l])), make = this.form()?.makeItemId;
    this.pickFind.set('');
    this.picks.set(this.stock().filter(r => r.itemId !== make).map(r => { const p = fromStock(r), l = on.get(lineKey(p)); return l ? { ...p, qty: l.qty, text: l.text, bad: l.bad, serials: [...l.serials] } : p; }));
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
    const kept = this.all().filter(l => !by.has(lineKey(l)) || by.get(lineKey(l))!.qty > 0).map(l => by.get(lineKey(l)) ?? l), had = new Set(kept.map(lineKey));
    this.all.set([...kept, ...p.filter(l => l.qty > 0 && !had.has(lineKey(l)))]);
    this.picks.set(null);
    this.touch();
  }

  // ── Fill from BOM: the material for the quantity to be made ──

  openFill(): void {
    if (!this.editing() || this.dialogOpen()) return;
    if (this.stockBusy()) { this.toasts.flash('Reading the stock. Try again in a moment.'); return; }
    this.bomBox.reset();
    this.fill.set({ row: null, qty: 0, qtyText: '', bad: false, bom: null });
    this.focus('bomItem');
    this.api.jobWorkBoms().subscribe({
      next: r => {
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not read the BOMs.', 'error'); return; }
        this.boms.set(r.data);
        const row = r.data.find(b => b.itemId === this.form()?.makeItemId);
        if (row && this.fill()) this.chooseBom(row);
      },
      error: () => this.toasts.flash('Could not read the BOMs.', 'error'),
    });
  }
  private patchFill(change: Partial<Fill>): void { const f = this.fill(); if (f) this.fill.set({ ...f, ...change }); }
  chooseBom(row: BomRow): void {
    const f = this.form(), qty = f?.makeItemId === row.itemId && +(f.makeQty ?? 0) > 0 ? +f.makeQty! : +row.qty;
    this.patchFill({ row, bom: null, qty, qtyText: String(qty), bad: false });
    this.api.jobWorkBom(row.itemId, f?.voucherDate || this.today).subscribe({
      next: r => {
        if (this.fill()?.row?.itemId !== row.itemId) return;                // another item was chosen meanwhile
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not read the BOM.', 'error'); this.patchFill({ row: null }); return; }
        this.patchFill({ bom: r.data });
        this.focus('bomQty');
      },
      error: () => { this.toasts.flash('Could not read the BOM.', 'error'); this.patchFill({ row: null }); },
    });
  }
  typeFill(text: string): void { const n = parseQty(text.replace('=', ''), this.fill()?.row?.decimals ?? 0, 0); this.patchFill({ qtyText: text, qty: n ?? 0, bad: n === undefined }); }
  async fillNow(): Promise<void> {
    const f = this.fill(), plan = this.plan();
    if (!f || !this.form()) return;
    if (!f.row || !f.bom) { this.toasts.flash('Choose the item to be made.', 'error'); return; }
    if (!plan) { this.toasts.flash(`Type how many ${f.row.itemName} are to be made${f.bad ? ' as a number' : ''}.`, 'error'); return; }
    if (this.all().length && !(await this.ask.confirm('Replace the material already on this challan?'))) return;
    this.all.set(fillUsed(plan, this.stock()));
    this.makeQtyText.set(String(f.qty)); this.makeQtyBad.set(false);
    this.fill.set(null);
    this.patch({ makeItemId: f.row.itemId, makeItem: f.row.itemName, makeCode: f.row.itemCode, makeUnit: f.row.unitSymbol, makeQty: f.qty });
    const first = this.all().find(l => l.trackSerial) ?? this.all()[0];
    if (first) this.focusBox(first);
  }

  // ── receive (Alt+R) ──

  /** From the list: against the selected challan, or the challans are shown to choose one. */
  receiveKey(): void {
    if (!this.canAdd() || this.busy()) return;
    if (this.view() === 'form') { this.startReceive(); return; }
    const r = this.selectedRow(), p = this.tab() === 'pending' ? this.pendRow() : null;
    if (p) this.receiveOf(p.voucherId);
    else if (this.tab() === 'sent' && r && r.status !== CANCELLED && r.state !== 3) this.receiveOf(r.voucherId);
    else this.loadOpen(() => { if (!this.openList().length) { this.toasts.flash('No material is with a job worker.', 'error'); return; } this.chooseFind.set(''); this.chooser.set(true); this.focus('chooseFind'); });
  }
  receiveOf(id: number): void { this.chooser.set(false); this.receiveNext = true; this.open(id); }
  private loadOpen(then: () => void = () => {}): void {
    this.api.listJobWork({ side: 1, state: 1, take: 1000 }).subscribe({ next: r => { this.openList.set(r.data?.rows ?? []); then(); }, error: () => this.toasts.flash('Could not read the open challans.', 'error') });
  }
  startReceive(): void {
    const f = this.form();
    if (!f || !this.canReceive() || this.busy()) return;
    this.busy.set(true);
    forkJoin({ info: this.recvInfo() ? of(null) : this.api.newJobWork(true), items: this.items().length ? of(null) : this.api.jobWorkItems() }).subscribe({
      next: r => {
        this.busy.set(false);
        if (r.info) { if (!r.info.success || !r.info.data) { this.toasts.flash(r.info.message || 'Could not read the number series.', 'error'); return; } this.recvInfo.set(r.info.data); }
        if (r.items?.data) this.items.set(r.items.data);
        if (this.form() === f) this.showReceive(f);
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not read the number series.', 'error'); },
    });
  }
  private showReceive(f: JobWork): void {
    const g = this.branchGodowns().filter(usable), sent = f.voucherDate ?? this.today, item = this.items().find(i => i.itemId === f.makeItemId);
    this.allMats.set(toReceive(f.lines));
    this.allMade.set(item && this.makeLeft() > 0 ? [newMade(item)] : []);   // all made: only material is still out
    this.allCosts.set([newCost(1, 'Job work charge')]);
    this.nextCost = newCost(2);
    this.recv.set({ voucherDate: sent > this.today ? sent : this.today, godownId: (g.find(x => x.isDefault) ?? g[0])?.godownId ?? 0, workerDocNo: '', handledBy: '', note: '', seriesId: this.recvInfo()?.seriesId ?? null, manualNo: '' });
    this.workBom.set(null); this.bomFilled = false;
    this.madeBox.reset();
    this.receiving.set(true);
    this.original = this.snapshot();
    this.touch();
    this.focus(item ? (item.trackBatch ? 'batch0' : 'made0') : 'madeItem');
    this.loadOpen();
    this.loadCosts();
    if (f.makeItemId) this.api.jobWorkBom(f.makeItemId, this.recv()!.voucherDate).subscribe({ next: r => { if (this.form() === f && r.success && r.data) this.workBom.set(r.data); }, error: () => { /* the item has no BOM */ } });
  }
  /** What the material costs on the date, at the job worker. */
  private loadCosts(): void {
    const f = this.form(), r = this.recv();
    if (!f || !r || !this.showValue() || !f.workerGodownId || !/^2\d{3}-\d{2}-\d{2}$/.test(r.voucherDate)) return;
    this.api.jobWorkStock({ asOn: r.voucherDate, fromGodownId: f.workerGodownId }).subscribe({
      next: x => {
        if (this.form() !== f || !this.receiving() || !x.data) return;
        const by = new Map(x.data.rows.map(s => [lineKey(s), s.unitCost]));
        for (const l of this.allMats()) { const c = by.get(lineKey(l)); if (c != null) l.unitCost = +c; }
        this.touch();
      },
      error: () => { /* the cost on the challan stays */ },
    });
  }
  patchRecv(change: Partial<ReceiveForm>): void { const r = this.recv(); if (r) { this.recv.set({ ...r, ...change }); this.touch(); if (change.voucherDate) this.loadCosts(); } }
  /** Another job worker, or another challan of the same one. */
  async changeWorker(id: number): Promise<void> { const r = this.openList().find(x => x.workerLedgerId === +id); if (r) await this.changeChallan(r.voucherId); }
  async changeChallan(id: number): Promise<void> {
    if (+id === this.form()?.voucherId) return;
    if (!(await this.confirmLeave())) { this.openList.set([...this.openList()]); this.touch(); return; }
    this.receiveNext = true;
    this.open(+id, true);
  }

  typePart(l: MatLine, p: Part, text: string, box: HTMLInputElement): void { setPart(l, p, text); const now = partText(l, p); if (box.value !== now) box.value = now; this.touch(); }
  matBad(l: MatLine, p: Part): boolean { return l.bad === p || (still(l) < 0 && l[p] > 0); }
  needText(l: MatLine): string { const n = this.needs().get(l.lineNum); return n === undefined ? '' : `BOM: ${qtyText(n)} ${l.unitSymbol ?? ''}`; }
  openSide(l: MatLine, part: (typeof PARTS)[number]): void { this.serialText.set(''); this.sideOf.set({ line: l, part }); this.focus('sideNo'); }
  tickSide(no: string): void { const s = this.sideOf(); if (!s) return; const now = s.line.serials.find(x => x.no === no); setSide(s.line, no, now?.side === s.part.side ? 0 : s.part.side); this.touch(); }
  sideName(side: number): string { return PARTS.find(p => p.side === side)?.name ?? ''; }
  scanSide(e: Event): void {
    e.preventDefault();
    const s = this.sideOf(), t = this.serialText().trim().toUpperCase();
    if (!s || !t) return;
    const x = s.line.serials.find(n => n.no.toUpperCase() === t);
    if (!x) this.toasts.flash(`Serial number ${this.serialText().trim()} of ${s.line.itemName} is not with ${this.form()?.worker} on ${this.form()?.voucherNo}.`, 'error');
    else { setSide(s.line, x.no, s.part.side); this.touch(); }
    this.serialText.set('');
  }

  addMade(i: StockJournalItem): void {
    const l = newMade(i);
    this.allMade.set([...this.allMade(), l]);
    this.recost();
    const at = this.allMade().length - 1;
    if (l.trackBatch) this.focus('batch' + at); else if (l.trackSerial) this.openMadeSerials(l); else this.focus('made' + at);
  }
  removeMade(l: MadeLine): void { this.allMade.set(this.allMade().filter(x => x !== l)); this.recost(); }
  typeMade(l: MadeLine, text: string): void { setMadeQty(l, text); this.recost(); }
  typeRate(l: MadeLine, text: string): void { setRate(l, text); this.recost(); }
  madeValue(l: MadeLine): number { return this.rsum().values.get(l) ?? 0; }
  madeCost(l: MadeLine): number { return l.qty ? this.madeValue(l) / l.qty : 0; }
  openMadeSerials(l: MadeLine): void { this.serialText.set(''); this.madeSerial.set(l); this.focus('newSerial'); }
  addMadeSerials(e: Event | null, text = this.serialText()): void {
    e?.preventDefault();
    const l = this.madeSerial();
    if (!l || !text.trim()) return;
    const twice = addSerials(l, text);
    if (twice.length) this.toasts.flash(`${twice.join(', ')} ${twice.length === 1 ? 'is' : 'are'} already typed.`, 'error');
    this.serialText.set('');
    this.recost();
  }
  /** A list pasted from a sheet: a one-line box would join its lines. */
  pasteSerials(e: ClipboardEvent): void { const t = e.clipboardData?.getData('text') ?? ''; if (/[\n\r,;\t]/.test(t.trim())) this.addMadeSerials(e, t); }
  dropSerial(no: string): void { const l = this.madeSerial(); if (l) { removeSerial(l, no); this.recost(); } }
  closeMadeSerials(): void { const l = this.madeSerial(); if (!l) return; this.addMadeSerials(null); this.madeSerial.set(null); this.focus('made' + this.allMade().indexOf(l)); }

  /** A cost typed for each follows the received quantity. */
  private recost(): void { const q = autoQty(this.allMade()); for (const c of this.allCosts()) if (c.by === 'each') workCost(c, q); this.touch(); }
  typeCost(c: CostRow, change: { name?: string; each?: string; total?: string }): void {
    if (change.name !== undefined) c.name = change.name;
    if (change.each !== undefined) { c.by = 'each'; c.eachText = change.each; }
    if (change.total !== undefined) { c.by = 'total'; c.totalText = change.total; }
    if (change.each !== undefined || change.total !== undefined) { workCost(c, this.eachQty()); if (c.by === 'each') c.totalText = c.eachText.trim() ? String(c.amount) : ''; }
    if (!this.allCosts().includes(c)) { this.allCosts.set([...this.allCosts(), c]); this.nextCost = newCost(2); }      // the empty row at the end is typed in
    this.touch();
  }
  eachShown(c: CostRow): string { return c.by === 'each' ? c.eachText : c.amount && this.eachQty() ? money(costEach(c, this.eachQty())) : ''; }
  totalShown(c: CostRow): string { return c.by === 'total' ? c.totalText : c.amount ? money(c.amount) : ''; }
  each(n: number): string { return this.eachQty() ? money(n / this.eachQty()) : ''; }
  removeCost(c: CostRow): void { if (c.kind === 1) { c.eachText = c.totalText = ''; c.amount = 0; c.bad = false; this.touch(); return; } this.allCosts.set(this.allCosts().filter(x => x !== c)); this.touch(); }

  /** Alt+B: the used material the BOM says for the received quantity, its by-products and costs. Everything can be changed. */
  fillUsed(): void {
    const bom = this.workBom(), q = this.mainQty();
    if (!this.receiving() || this.dialogOpen()) return;
    if (!bom) { this.toasts.flash(this.form()?.makeItem ? `${this.form()!.makeItem} has no active BOM.` : 'This challan does not say what is to be made.', 'error'); return; }
    if (!q) { this.toasts.flash(`Type how many ${this.form()!.makeItem} were received first.`, 'error'); this.focus('made0'); return; }
    for (const l of this.allMats()) { const n = this.needs().get(l.lineNum); if (n !== undefined && !l.trackSerial) setPart(l, 'used', n ? String(Math.min(n, l.there)) : ''); }
    const plan = fillPlan(bom, q, []);
    for (const b of plan.byProducts) {
      let l = this.allMade().find(x => x.itemId === b.line.itemId);
      if (!l) { const i = this.items().find(x => x.itemId === b.line.itemId); if (!i) continue; l = newMade(i); this.allMade.set([...this.allMade(), l]); }
      if (!l.trackSerial) setMadeQty(l, String(b.qty));
      if (b.line.unitCost != null) setRate(l, String(+b.line.unitCost));
    }
    for (const x of plan.extras) {
      const c = this.allCosts().find(y => y.name.trim().toUpperCase() === x.name.trim().toUpperCase());
      if (c) { c.by = 'total'; c.totalText = String(x.amount); workCost(c, q); } else this.allCosts.set([...this.allCosts().filter((y, i) => !i || !blankCost(y)), newCost(2, x.name, x.amount)]);
    }
    this.bomFilled = true;
    this.recost();
    const pieces = this.allMats().filter(l => l.trackSerial && (this.needs().get(l.lineNum) ?? 0) > 0).map(l => l.itemName);
    if (pieces.length) this.toasts.flash(`Tick the serial numbers used of ${pieces.join(', ')}.`);
  }

  private saveReceipt(): void {
    const f = this.form(), r = this.recv();
    if (!f || !r || this.busy() || this.dialogOpen()) return;
    // the line of the item to be made stays empty when nothing of it came
    const made = this.allMade().filter(l => !(l.itemId === f.makeItemId && !l.text.trim() && !l.serials.length && !(l.batchNo ?? '').trim()));
    let p = receiveProblem(r, f, this.allMats(), made, this.allCosts(), this.today, this.lockedUpTo());
    if (!p && !this.recvInfo()?.series.length) p = 'Job Work In has no number series in this branch. Add one in Finance Settings › Numbering.';
    if (!p && this.recvSeries()?.method === 3 && !r.manualNo.trim()) p = 'Type the number: this series is numbered by hand.';
    if (p) { this.toasts.flash(p, 'error'); return; }
    this.send(this.api.receiveJobWork(f.voucherId, { version: f.version, seriesId: this.recvSeries()?.seriesId ?? null, manualNo: r.manualNo.trim() || null, voucherDate: r.voucherDate, godownId: r.godownId,
      workerDocNo: r.workerDocNo.trim() || null, handledBy: r.handledBy.trim() || null, note: r.note.trim() || null, bomItemId: this.bomFilled ? f.makeItemId : null,
      made: receiveMade(made), material: receiveMaterial(this.allMats()), costs: receiveCosts(this.allCosts()) }), 'Received.', id => { this.receiving.set(false); this.load(id === f.voucherId ? id : f.voucherId); });
  }
  private send(call: ReturnType<FinanceService['sendJobWork']>, done: string, then: (id: number) => void): void {
    this.busy.set(true);
    this.conflict.set('');
    call.subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.refused(r); return; }
        this.toasts.flash(r.message || done);
        then(r.data.voucherId);
        this.warnings.set(r.data.warnings ?? []);
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not saved.', 'error'); },
    });
  }

  // ── toolbar actions ──

  onNew(): void { if (this.canAdd() && !this.editing() && !this.receiving()) this.open('new'); }
  onEdit(): void {
    if (!this.canEdit()) return;
    if (this.view() === 'list') { const r = this.selectedRow(); if (r) { this.editNext = true; this.open(r.voucherId); } return; }
    this.startEdit();
  }
  async onDiscard(): Promise<void> {
    if (!(await this.confirmLeave())) return;
    if (this.receiving()) { this.stopReceive(); return; }
    this.conflict.set('');
    const id = this.form()?.voucherId;
    if (id) this.load(id); else this.open(null);
  }
  onSave(): void {
    if (this.receiving()) { this.saveReceipt(); return; }
    const f = this.form();
    if (!f || !this.canSave() || this.busy() || this.stockBusy() || this.dialogOpen()) return;
    const isNew = !f.voucherId;
    let p = this.makeQtyBad() ? `Type the quantity to be made of ${f.makeItem} as a number.` : sendProblem(f, this.all(), this.today, this.lockedUpTo(), this.fromName());
    if (!p && isNew && !this.series().length) p = 'Job Work Out has no number series in this branch. Add one in Finance Settings › Numbering.';
    if (!p && isNew && this.pickedSeries()?.method === 3 && !(f.manualNo ?? '').trim()) p = 'Type the number: this series is numbered by hand.';
    if (p) { this.toasts.flash(p, 'error'); return; }
    if (isNew) f.seriesId = this.pickedSeries()?.seriesId ?? null;
    this.send(this.api.sendJobWork(toSave(f, this.all())), 'Material sent.', id => {
      this.mode.set('view');
      if (isNew) { this.openKey = String(id); this.open(id, true); }
      this.load(id);
      if (!this.workerGodown()) this.api.getGodowns().subscribe(r => { if (r.data) this.godowns.set(r.data.godowns); });     // the job worker got a godown now
    });
  }
  private refused(r: ApiResponse<unknown>): void {
    const m = r.message || 'Not saved.';
    if (/Reload to see the latest/.test(m)) this.conflict.set(m);
    this.toasts.flash(m, 'error');
  }
  reload(): void { const id = this.form()?.voucherId; this.conflict.set(''); if (id) this.load(id); }

  /** The last receipt first. */
  canCancelReceipt(r: JobWorkReceipt): boolean {
    return !!this.rights().delete && this.mode() === 'view' && !this.receiving() && r.status !== CANCELLED && !isLockedDay(r.voucherDate.substring(0, 10), this.lockedUpTo()) && this.live().every(x => x.voucherId <= r.voucherId);
  }
  askCancelReceipt(r: JobWorkReceipt): void {
    if (!this.canCancelReceipt(r)) { const last = this.live().at(-1); if (last && last !== r) this.toasts.flash(`Cancel the later receipt ${last.voucherNo} first.`, 'error'); return; }
    this.reason.set(''); this.cancelOf.set(r); this.cancelAsk.set(true); this.focus('actionReason');
  }
  onCancelDoc(): void {
    if (!this.canCancel()) return;
    if (this.view() === 'list') { const r = this.selectedRow(); if (r) { this.cancelNext = true; this.open(r.voucherId); } return; }
    this.askCancel();
  }
  private askCancel(): void { if (!this.canCancel()) return; this.cancelOf.set(null); this.reason.set(''); this.cancelAsk.set(true); this.focus('actionReason'); }
  confirmCancel(): void {
    const f = this.form(), reason = this.reason().trim(), rc = this.cancelOf();
    if (!f || this.busy()) return;
    if (!reason) { this.toasts.flash('Type the reason.', 'error'); return; }
    this.busy.set(true);
    this.api.cancelJobWork(rc?.voucherId ?? f.voucherId, { version: rc?.version ?? f.version, reason }).subscribe({
      next: r => {
        this.busy.set(false);
        this.cancelAsk.set(false);
        if (!r.success) { this.refused(r); return; }
        this.toasts.flash(r.message || 'Cancelled.');
        this.load(f.voucherId);
        this.warnings.set(r.data?.warnings ?? []);
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not cancelled.', 'error'); },
    });
  }
  toggleReceipt(id: number): void { this.openReceipt.set(this.openReceipt() === id ? 0 : id); }
  receiptParts(r: JobWorkReceipt): { name: string; lines: JobWorkReceiptLine[] }[] {
    return [{ side: MADE, name: 'Received' }, { side: USED, name: 'Used' }, { side: BACK, name: 'Back unused' }, { side: LOST, name: 'Lost' }].map(p => ({ name: p.name, lines: r.lines.filter(l => l.side === p.side) })).filter(p => p.lines.length);
  }
  madeTotal(r: JobWorkReceipt): number { return Math.round(r.lines.filter(l => l.side === MADE).reduce((t, l) => t + +(l.value ?? 0), 0) * 100) / 100; }
  /** Of one, when one item was received. */
  oneCost(r: JobWorkReceipt): number | null { const m = r.lines.filter(l => l.side === MADE); return m.length === 1 && m[0].unitCost != null ? +m[0].unitCost : null; }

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
    if (this.receiving()) { this.stopReceive(); return; }
    const b = this.backTo();
    if (b && this.view() === 'form') this.router.navigateByUrl(financeBackUrl(this.router, b, this.openReceipt() || this.form()?.voucherId)); else this.open(null);
  }
  private stopReceive(): void { this.receiving.set(false); this.recv.set(null); this.conflict.set(''); this.touch(); }
  private async confirmLeave(): Promise<boolean> { return !this.dirty() || (await this.ask.confirm('Leave without saving the changes?')); }

  // ── print and Excel ──

  onPrint(): void {
    if (this.view() === 'list') this.printer.print(() => this.tab() === 'pending' ? this.pendingPrint() : this.listPrint());
    else if (this.form()?.voucherId) this.printer.print(() => this.challanPrint());
  }
  private async challanPrint(): Promise<FinancePrintDoc> {
    const x = await firstValueFrom(this.api.printJobWork(this.form()!.voucherId));
    if (!x.success || !x.data) throw new Error(x.message || 'Could not load the challan.');
    const j = x.data, line = '…………………………', R = (title: string) => ({ title, right: true }), total = j.lines.reduce((t, l) => t + +(l.value ?? 0), 0);
    const blocks: FinancePrintDoc['blocks'] = [
      { kind: 'note', text: 'Original / Duplicate / Triplicate' },
      { kind: 'fields', fields: [['Number', j.voucherNo ?? ''], ['Date', dmy(j.voucherDate)], ['Job worker', j.worker ?? ''], ['GSTIN', j.workerGstin ?? ''], ['Address', [j.workerAddress, j.workerPin].filter(Boolean).join(' - ')], ['State', j.workerState ?? ''],
        ['Work', j.workText ?? ''], ['To be made', makeText(j)], ['Vehicle no', j.vehicleNo ?? ''], ['Transporter / driver', j.transporter ?? ''], ['E-way bill no', j.ewayBillNo ?? ''], ['Return by', j.returnBy ? dmy(j.returnBy) : 'no limit'], ['Note', j.note ?? '']] },
      { kind: 'table', columns: [{ title: '#' }, { title: 'Item' }, { title: 'HSN' }, R('Quantity'), R('Rate'), R('Value')],
        rows: [...j.lines.map((l, n) => ({ cells: [String(n + 1), [itemText(l), batchText(l) && 'Batch ' + batchText(l), l.serials.join(', ')].filter(Boolean).join(' · '), l.hsnCode ?? '', `${qtyText(+l.qty)} ${l.unitSymbol ?? ''}`, money(l.rate), money(l.value)] })),
          { cls: 'total', cells: ['', 'Total value', '', '', '', money(total)] }] },
      { kind: 'note', text: 'Sent for job work, not for sale. No GST is charged.' },
      { kind: 'note', text: `Received by ${line}   ·   Authorised signatory ${line}` },
    ];
    if (j.status === CANCELLED) blocks.unshift({ kind: 'note', text: `CANCELLED · Reason: ${j.cancelReason ?? ''}` });
    return { title: `Delivery Challan for Job Work · ${j.voucherNo}`, subtitle: dmy(j.voucherDate), blocks };
  }
  /** The slip that goes with the goods: no cost on it. */
  printReceipt(r: JobWorkReceipt): void { this.printer.print(async () => this.receiptPrint(r)); }
  private receiptPrint(r: JobWorkReceipt): FinancePrintDoc {
    const j = this.form()!, line = '…………………………';
    const blocks: FinancePrintDoc['blocks'] = [
      { kind: 'fields', fields: [['Number', r.voucherNo ?? ''], ['Date', dmy(r.voucherDate)], ['Job worker', j.worker ?? ''], ['GSTIN', j.workerGstin ?? ''], ['Sent with', `${j.voucherNo} of ${dmy(j.voucherDate)}`], ["Job worker's challan no", r.workerDocNo ?? ''],
        ['Put into godown', r.godown ?? ''], ['Received by', r.handledBy ?? ''], ['Note', r.note ?? '']] },
      ...this.receiptParts(r).map(p => ({ kind: 'table' as const, heading: p.name === 'Received' ? 'Goods received' : p.name === 'Used' ? 'Material used' : p.name, columns: [{ title: '#' }, { title: 'Item' }, { title: 'Quantity', right: true }],
        rows: p.lines.map((l, n) => ({ cells: [String(n + 1), [itemText(l), batchText(l) && 'Batch ' + batchText(l), l.serials].filter(Boolean).join(' · '), `${qtyText(+l.qty)} ${l.unitSymbol ?? ''}`] })) })),
      { kind: 'note', text: `Delivered by ${line}   ·   Received by ${line}` },
    ];
    if (r.status === CANCELLED) blocks.unshift({ kind: 'note', text: `CANCELLED · Reason: ${r.cancelReason ?? ''}` });
    return { title: `Received from job work · ${r.voucherNo}`, subtitle: dmy(r.voucherDate), blocks };
  }
  private async listPrint(): Promise<FinancePrintDoc> {
    let rows: JobWorkRow[] = [];
    for (let i = 0; i < 50; i++) {
      const r = await firstValueFrom(this.api.listJobWork(this.query(rows.length, 1000)));
      if (!r.success || !r.data) throw new Error(r.message || 'Could not load Job Work.');
      rows = rows.concat(r.data.rows);
      if (!r.data.hasMore) break;
    }
    const v = !!this.page()?.showValue, q = this.query(0, 1), sent = q.side === 1, val = v ? [{ title: 'Value', right: true }] : [];
    return {
      title: sent ? 'Material sent for job work' : 'Goods received from job work', landscape: true,
      subtitle: [this.workers().find(w => w.id === this.workerId())?.name, sent ? this.states[this.state()].name : '', q.from && q.to ? `${dmy(q.from)} to ${dmy(q.to)}` : ''].filter(Boolean).join(' · '),
      blocks: [{ kind: 'table', columns: sent ? [{ title: 'Number', mono: true }, { title: 'Date' }, { title: 'Job worker' }, { title: 'Items' }, { title: 'To be made' }, ...val, { title: 'Return by' }, { title: 'Status' }, { title: 'By' }]
          : [{ title: 'Number', mono: true }, { title: 'Date' }, { title: 'Job worker' }, { title: 'Challan', mono: true }, { title: 'Received' }, { title: "Job worker's no" }, ...val, { title: 'Status' }, { title: 'By' }],
        rows: rows.map(r => ({ cells: sent ? [r.voucherNo ?? '', dmy(r.voucherDate), r.worker ?? '', rowItems(r), makeText(r), ...(v ? [money(r.value)] : []), r.returnBy ? dmy(r.returnBy) : 'no limit', [stateName(stateOf(r)), rowThere(r)].filter(Boolean).join(', '), r.userName ?? '']
          : [r.voucherNo ?? '', dmy(r.voucherDate), r.worker ?? '', r.challanNo ?? '', this.recvItems(r), r.workerDocNo ?? '', ...(v ? [money(r.value)] : []), r.status === CANCELLED ? 'Cancelled' : 'Received', r.userName ?? ''] })) }],
    };
  }
  recvItems(r: JobWorkRow): string { return r.lines ? r.lines === 1 ? `${r.firstItem} · ${qtyText(+(r.qty ?? 0))} ${r.unit ?? ''}`.trim() : rowItems(r) : 'Material only'; }

  private pendFilter(): string { return [`As at ${dmy(this.asOn())}`, this.workers().find(w => w.id === this.workerId())?.name, this.due() === 'all' ? '' : this.dues.find(d => d.id === this.due())!.name, this.search().trim() ? `"${this.search().trim()}"` : ''].filter(Boolean).join(' · '); }
  private async pendingPrint(): Promise<FinancePrintDoc> {
    const v = !!this.pending()?.showValue, item = this.by() === 'item', R = (title: string) => ({ title, right: true }), n = (x: number) => +x ? qtyText(+x) : '';
    return {
      title: item ? 'With job workers, by item' : 'With job workers', subtitle: this.pendFilter(), landscape: true,
      blocks: [{ kind: 'table', columns: [{ title: 'Challan', mono: true }, { title: 'Date' }, { title: item ? 'Job worker' : 'Item' }, R('Sent'), R('Used'), R('Back'), R('Lost'), R('Still there'), ...(v ? [R('Value')] : []), R('Days'), { title: 'Return by' }],
        rows: [...this.groups().flatMap(g => [{ cls: 'group', cells: [item ? `${g.name}: ${qtyText(g.pending)} ${g.unit}` : g.name, ...(v ? [money(g.value)] : [])] },
            ...g.rows.map(r => ({ cells: [r.voucherNo ?? '', dmy(r.voucherDate), item ? r.worker ?? '' : itemText(r) + (r.batchNo ? ` · Batch ${r.batchNo}` : ''), `${qtyText(+r.sent)} ${r.unitSymbol ?? ''}`, n(r.used), n(r.back), n(r.lost), `${qtyText(+r.pending)} ${r.unitSymbol ?? ''}`,
              ...(v ? [money(r.value)] : []), String(r.days), [r.returnBy ? dmy(r.returnBy) : 'no limit', dueText(r.returnBy, this.asOn())].filter(Boolean).join(', ')] }))]),
          ...(v ? [{ cls: 'total', cells: ['', '', 'Total with job workers', '', '', '', '', '', money(this.pendTotal()), '', ''] }] : [])] }],
    };
  }
  async exportPending(): Promise<void> {
    try {
      const v = !!this.pending()?.showValue;
      const rows = this.pendShown().map(r => ({ worker: r.worker ?? '', challan: r.voucherNo ?? '', date: dmy(r.voucherDate), item: r.itemName ?? '', code: r.itemCode ?? '', batch: r.batchNo ?? '', unit: r.unitSymbol ?? '', sent: +r.sent, used: +r.used, back: +r.back, lost: +r.lost,
        pending: +r.pending, value: +(r.value ?? 0), days: r.days, returnBy: r.returnBy ? dmy(r.returnBy) : 'no limit', due: dueText(r.returnBy, this.asOn()) }));
      await exportExcel({
        key: 'job-work', title: 'With job workers', filters: this.pendFilter(), companyName: '', rows, fileName: `With-job-workers-${this.asOn()}.xlsx`,
        columns: [{ key: 'worker', title: 'Job worker' }, { key: 'challan', title: 'Challan' }, { key: 'date', title: 'Date' }, { key: 'item', title: 'Item' }, { key: 'code', title: 'Code' }, { key: 'batch', title: 'Batch' }, { key: 'unit', title: 'Unit' },
          { key: 'sent', title: 'Sent', kind: 'number' }, { key: 'used', title: 'Used', kind: 'number' }, { key: 'back', title: 'Back', kind: 'number' }, { key: 'lost', title: 'Lost', kind: 'number' }, { key: 'pending', title: 'Still there', kind: 'number' },
          ...(v ? [{ key: 'value' as const, title: 'Value', kind: 'money' as const }] : []), { key: 'days', title: 'Days', kind: 'number' }, { key: 'returnBy', title: 'Return by' }, { key: 'due', title: 'Due' }],
      });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }

  // ── keys ──

  private closeTop(): boolean {
    if (this.cancelAsk()) this.cancelAsk.set(false); else if (this.serialLine()) this.closeSerials(); else if (this.madeSerial()) this.closeMadeSerials(); else if (this.sideOf()) this.sideOf.set(null);
    else if (this.fill()) this.fill.set(null); else if (this.picks()) this.picks.set(null); else if (this.chooser()) this.chooser.set(false); else return false;
    return true;
  }
  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented || this.ledgerAsk()) return;
    if (this.cancelAsk() || this.serialLine() || this.madeSerial() || this.sideOf() || this.fill() || this.picks() || this.chooser()) { if (e.key === 'Escape') { e.preventDefault(); this.closeTop(); } return; }
    if (e.altKey && !e.ctrlKey) {
      const k = e.key.toLowerCase();
      const run = k === 'r' && !this.editing() && !this.receiving() ? () => this.receiveKey() : k === 'b' && this.view() === 'form' && this.editing() ? () => this.openFill() : k === 'b' && this.receiving() ? () => this.fillUsed()
        : k === 'o' && this.view() === 'form' && this.editing() ? () => this.openPick() : null;
      if (run) { e.preventDefault(); run(); return; }
      if (/^[rbo]$/.test(k)) { e.preventDefault(); return; }
    }
    if (this.view() === 'form') {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      if (this.editing() || this.receiving()) this.onDiscard(); else this.goBack();
      return;
    }
    const t = e.target as HTMLElement | null;
    if (/^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(t?.tagName ?? '') && !t?.classList?.contains('find-box')) return;
    const pend = this.tab() === 'pending', n = pend ? this.pendShown().length : this.rows().length;
    if (e.key === 'ArrowDown' && n) { e.preventDefault(); this.cursor.set(Math.min(n - 1, this.cursor() + 1)); }
    else if (e.key === 'ArrowUp' && n) { e.preventDefault(); this.cursor.set(Math.max(0, this.cursor() - 1)); }
    else if (e.key === 'Enter') { const id = pend ? this.pendRow()?.voucherId : this.selectedRow()?.voucherId; if (id) { e.preventDefault(); this.open(id); } }
  }
  private focus(name: string): void { setTimeout(() => { const b = this.host.nativeElement.querySelector(`[name="${name}"]`) as HTMLInputElement | null; b?.focus(); if (/Qty$|^made\d/.test(name)) b?.select?.(); }, 30); }
}
