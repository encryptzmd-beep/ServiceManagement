import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { Subject, debounceTime, firstValueFrom, forkJoin } from 'rxjs';
import { ApiResponse } from '../../Models/ApiModels';
import { FinanceAuditDto, FinanceRights, GodownDto, VoucherNewDto } from '../../Models/FinanceModels';
import { BranchReceipt, BranchTransfer, BranchTransferNew, BranchTransferPage, BranchTransferPreview, BranchTransferRow } from '../../Models/BranchTransferModels';
import { GodownStockRow } from '../../Models/GodownTransferModels';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { money } from '../finance-ledgers-component/finance-masters';
import { smoney } from '../finance-reports-component/gst-register-rules';
import { qtyText } from '../finance-orders-component/order-rules';
import { FinanceBackTo, financeBackTo, financeBackUrl } from '../finance-shell-component/finance-back';
import { FinanceHistoryComponent, HistoryChange } from '../finance-shell-component/finance-history';
import { FinancePrintDoc, FinancePrintService } from '../finance-shell-component/finance-print';
import { FloatListDirective } from '../finance-shell-component/float-list.directive';
import { PERIODS, Period, dmy, isLockedDay, lockedMessage, periodRange, ymd } from '../finance-vouchers-component/voucher-rules';
import { TransactionMode, TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { batchText, itemText, left, lineKey, matches, scanned, serialRows, setQty, setSerials, takeAll, tickSerial, usable } from '../finance-godown-transfer-component/godown-transfer-rules';
import {
  CANCELLED, INVOICE, LOST, NOT_SENT, RECEIVED, RecvLine, SendLine, TAKEN_BACK, applyPreview, branchHint, checkScan, documentName, fromSaved, fromStock, mergeSend, notSentText, outcomeValue, rateOf, receiptQty, receiveAll,
  receiveLines, receiveProblem, rowItems, sendProblem, setOutcome, setRate, setReceived, setShort, short, stateClass, stateName, stateNote, stateOf, stateText, stillWay, sumReceive, sumSend, sumState, toReceive, toSave,
  transferHistory, valueOf,
} from './branch-transfer-rules';

const PAGE = 100;

/** What is typed on the Receive screen, and in the Take back dialog. */
export interface ReceiveForm { voucherDate: string; godownId: number; handledBy: string; note: string; seriesId: number | null; manualNo: string; }

/**
 * Finance › Inventory › Branch Transfer (page 43, approved mock docs/mockups/finance-branch-transfer.html, ProjectDB 108).
 * Goods sent to another branch: they leave the stock at once and are on the way until the other branch receives them. The same GSTIN makes
 * a delivery challan, another GSTIN a tax invoice (the server decides and works the GST out). The receiving branch says what came, what was
 * not sent (the sender takes it back) and what was lost. ?open=new | <voucher id of the transfer or a receipt>; ?side=coming; &back=.
 * Keys: Alt+N new, Alt+E edit, Ctrl+A send / receive, Alt+O pick from stock, Alt+R receive, Alt+B take back, Alt+V ledger entries, Esc, Alt+D cancel, Alt+P print, Ctrl+F find.
 */
@Component({
  selector: 'app-finance-branch-transfer',
  standalone: true,
  imports: [FormsModule, TransactionToolbarComponent, FinanceHistoryComponent, FloatListDirective],
  templateUrl: './finance-branch-transfer-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', '../finance-vouchers-component/finance-voucher-component.scss',
    '../finance-orders-component/finance-order-component.scss', '../finance-stock-count-component/finance-stock-count-component.scss', '../finance-godown-transfer-component/finance-godown-transfer-component.scss',
    './finance-branch-transfer-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceBranchTransferComponent {
  private ask = inject(DialogService);
  private api = inject(FinanceService);
  private toasts = inject(ToastService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private host = inject(ElementRef<HTMLElement>);
  private destroyRef = inject(DestroyRef);
  private printer = inject(FinancePrintService);

  readonly money = money;
  readonly smoney = smoney;
  readonly dmy = dmy;
  readonly qtyText = qtyText;
  readonly rowItems = rowItems;
  readonly batchText = batchText;
  readonly keyOf = lineKey;
  readonly left = left;
  readonly short = short;
  readonly stillWay = stillWay;
  readonly rateOf = rateOf;
  readonly documentName = documentName;
  readonly stateName = stateName;
  readonly stateClass = stateClass;
  readonly stateText = stateText;
  readonly receiptQty = receiptQty;
  readonly INVOICE = INVOICE;
  readonly RECEIVED = RECEIVED;
  readonly NOT_SENT = NOT_SENT;
  readonly LOST = LOST;
  readonly states: { id: number; name: string }[] = [{ id: 0, name: 'All' }, { id: 1, name: 'On the way' }, { id: 2, name: 'To take back' }, { id: 3, name: 'Received' }];
  readonly periods = PERIODS;
  readonly CANCELLED = CANCELLED;
  readonly abs = Math.abs;
  readonly today = ymd(new Date());

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly rights = signal<FinanceRights>({ view: false, create: false, edit: false, delete: false });
  readonly lockedUpTo = signal<string | null>(null);
  readonly start = signal<BranchTransferNew | null>(null);
  readonly info = computed<VoucherNewDto | null>(() => this.start()?.voucher ?? null);
  readonly godowns = signal<GodownDto[]>([]);

  // ── list ──
  readonly page = signal<BranchTransferPage | null>(null);
  readonly rows = signal<BranchTransferRow[]>([]);
  readonly listBusy = signal(false);
  /** 1 sent by the branch, 2 coming to it. */
  readonly side = signal<1 | 2>(1);
  readonly otherId = signal(0);
  readonly state = signal(0);
  readonly showCancelled = signal(false);
  readonly search = signal('');
  readonly period = signal<Period>('fy');
  readonly range = signal({ from: this.today, to: this.today });
  readonly cursor = signal(0);
  private searchTyped = new Subject<string>();
  readonly selectedRow = computed(() => this.rows()[this.cursor()] ?? null);

  // ── one transfer ──
  readonly view = signal<'list' | 'form'>('list');
  readonly mode = signal<TransactionMode>('view');
  readonly form = signal<BranchTransfer | null>(null);
  private readonly all = signal<SendLine[]>([]);
  private readonly rev = signal(0);
  private original = '';
  private openKey: string | null | undefined = undefined;
  private editNext = false;
  private cancelNext = false;
  readonly stock = signal<GodownStockRow[]>([]);
  readonly stockBusy = signal(false);
  readonly showValue = signal(false);
  readonly cur = signal<SendLine | null>(null);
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
  readonly sum = computed(() => sumSend(this.lines(), !this.editing()));
  readonly became = computed(() => sumState(this.lines()));
  readonly branch = computed(() => this.start()?.branch ?? null);
  readonly others = computed(() => this.start()?.others ?? []);
  readonly branchGodowns = computed(() => this.godowns().filter(g => g.locationId === this.info()?.locationId));
  /** Godowns goods can leave from and come into. */
  readonly choices = computed(() => { this.rev(); const f = this.form(); return this.branchGodowns().filter(g => usable(g) || (this.sender() && g.godownId === f?.fromGodownId)); });
  readonly oneBranch = computed(() => !!this.start() && !this.others().length);
  readonly sender = computed(() => { this.rev(); const f = this.form(); return !f || this.isNew() || !!f.isSender; });
  readonly to = computed(() => { this.rev(); const id = this.form()?.toLocationId; return this.others().find(b => b.locationId === id); });
  readonly toHint = computed(() => branchHint(this.to()));
  readonly fromName = computed(() => { this.rev(); const f = this.form(); return this.godowns().find(g => g.godownId === f?.fromGodownId)?.name ?? f?.fromGodown ?? ''; });
  readonly fromBranch = computed(() => { this.rev(); return this.form()?.fromBranch || this.branchName(); });
  readonly toBranch = computed(() => { this.rev(); return this.to()?.name ?? this.form()?.toBranch ?? ''; });
  readonly branchName = computed(() => this.branch()?.name ?? '');
  /** While typing it follows the branches; a saved transfer keeps its own. */
  readonly document = computed(() => { this.rev(); return this.editing() ? this.to()?.document ?? 0 : this.form()?.document ?? 0; });
  readonly invoice = computed(() => this.document() === INVOICE);
  readonly docPill = computed(() => {
    this.rev();
    const f = this.form(), p = this.preview();
    if (!this.document()) return '';
    if (!this.invoice()) return 'Delivery challan';
    if (!this.editing()) return documentName(f ?? {}) + (+(f?.igst ?? 0) ? ' · IGST' : +(f?.cgst ?? 0) ? ' · CGST + SGST' : '');
    return p ? documentName(p) + (p.gstDocKind === 2 ? '' : ' · ' + p.taxMode) : 'Tax invoice';
  });
  readonly receipts = computed(() => { this.rev(); return this.form()?.receipts ?? []; });
  readonly ledger = computed(() => { this.rev(); return this.form()?.ledger ?? []; });
  readonly ledgerOn = signal(false);
  readonly trState = computed(() => { const b = this.became(); return stateOf({ status: this.status(), onTheWay: b.left ? 1 : 0, toTakeBack: b.back ? 1 : 0 }, this.sender()); });
  readonly backText = computed(() => notSentText(this.lines(), this.toBranch()));
  /** GST and total of what is typed, from the server (tax invoice only). */
  readonly preview = signal<BranchTransferPreview | null>(null);
  readonly previewNote = signal('');
  private work = new Subject<void>();
  /** The columns of the goods table. */
  readonly cols = computed(() => {
    const v = this.showValue(), c = ['30px', 'minmax(150px, 1fr)'];
    if (this.editing()) c.push(...(this.invoice() ? ['64px'] : []), '92px', '88px', ...(this.invoice() ? [] : ['88px']), ...(v ? ['104px', '100px'] : []), ...(this.invoice() ? ['92px'] : []), ...(v && this.invoice() ? ['100px'] : []), '24px');
    else c.push('96px', ...(this.became().any ? ['84px', '92px', '70px', '84px'] : []), ...(v ? ['110px'] : []), ...(this.invoice() ? ['100px'] : []));
    return c.join(' ');
  });

  // ── receiving, taking back ──
  readonly receiving = signal(false);
  readonly recv = signal<ReceiveForm | null>(null);
  private readonly recvAll = signal<RecvLine[]>([]);
  readonly recvLines = computed(() => { this.rev(); return [...this.recvAll()]; });
  readonly recvSum = computed(() => sumReceive(this.recvLines()));
  readonly recvInfo = signal<VoucherNewDto | null>(null);
  readonly recvSeries = computed(() => { const i = this.recvInfo(), id = this.recv()?.seriesId ?? i?.seriesId; return i?.series.find(s => s.seriesId === id) ?? i?.series[0] ?? null; });
  readonly recvCur = signal<RecvLine | null>(null);
  private receiveNext = false;
  readonly backAsk = signal(false);
  readonly canReceive = computed(() => !!this.rights().create && this.view() === 'form' && this.mode() === 'view' && !this.receiving() && !this.sender() && this.status() !== CANCELLED && this.became().left);
  readonly canTakeBack = computed(() => !!this.rights().create && this.view() === 'form' && this.mode() === 'view' && this.sender() && !this.isNew() && this.status() !== CANCELLED && this.became().back);
  readonly locked = computed(() => { this.rev(); const f = this.form(); return !!f && !this.isNew() && isLockedDay(f.voucherDate, this.lockedUpTo()); });
  readonly dirty = computed(() => { this.rev(); return !!this.form() && (this.editing() || this.receiving()) && this.snapshot() !== this.original; });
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
    const on = new Set(this.lines().map(lineKey));
    return this.stock().filter(r => !on.has(lineKey(r)) && matches(r, this.addText())).slice(0, 50);
  });
  readonly serialLine = signal<SendLine | null>(null);
  readonly serialText = signal('');
  readonly serialList = computed(() => { this.rev(); const l = this.serialLine(); return l ? serialRows(l) : []; });
  /** Pick from stock: a copy of every row in the godown; Add to transfer puts them on the lines. */
  readonly picks = signal<SendLine[] | null>(null);
  readonly pickFind = signal('');
  readonly pickRows = computed(() => { this.rev(); return (this.picks() ?? []).filter(l => matches(l, this.pickFind())); });
  readonly pickCount = computed(() => { this.rev(); return (this.picks() ?? []).filter(l => l.qty > 0 || l.bad).length; });

  // ── toolbar ──
  readonly toolbarMode = computed<TransactionMode>(() => this.view() === 'list' ? 'view' : this.mode() === 'new' || this.receiving() ? 'edit' : this.mode());
  readonly label = computed(() => { this.rev(); return this.view() === 'list' ? 'Branch Transfer' : this.receiving() ? 'Receive ' + this.form()?.voucherNo : this.form()?.voucherNo ?? 'New transfer'; });
  readonly caption = computed(() => this.view() === 'list' ? 'Finance › Inventory' : 'Finance › Inventory › Branch Transfer');
  readonly canAdd = computed(() => !!this.rights().create && this.others().some(b => b.document > 0));
  private readonly rowOpen = (r: BranchTransferRow | null): boolean => !!r && this.side() === 1 && r.onTheWay === r.qty && r.status !== CANCELLED && !isLockedDay(r.voucherDate, this.lockedUpTo());
  private readonly changeable = computed(() => this.view() === 'list' ? this.rowOpen(this.selectedRow()) : this.mode() === 'view' && !this.receiving() && !this.isNew() && this.sender() && !this.became().any && this.status() !== CANCELLED && !this.locked());
  readonly canEdit = computed(() => !!this.rights().edit && this.changeable());
  readonly canCancel = computed(() => !!this.rights().delete && this.changeable());
  readonly canSave = computed(() => this.view() === 'form' && this.receiving() ? !!this.rights().create : this.view() === 'form' && this.editing() && !!(this.isNew() ? this.rights().create : this.rights().edit));
  readonly position = computed(() => { this.rev(); return this.view() === 'list' || this.editing() || this.receiving() ? { prev: null, next: null } : { prev: this.form()?.previousId ?? null, next: this.form()?.nextId ?? null }; });

  constructor() {
    this.searchTyped.pipe(debounceTime(250), takeUntilDestroyed(this.destroyRef)).subscribe(() => this.loadList());
    this.work.pipe(debounceTime(250), takeUntilDestroyed(this.destroyRef)).subscribe(() => this.workOut());
    forkJoin({ me: this.api.me(), info: this.api.newBranchTransfer(), godowns: this.api.getGodowns() }).subscribe({
      next: r => {
        this.loading.set(false);
        const rt = r.me.data?.branchTransfer;
        this.rights.set({ view: !!rt?.view, create: !!rt?.create, edit: !!rt?.edit, delete: !!rt?.delete });
        this.lockedUpTo.set(r.me.data?.lockedUpTo ?? null);
        if (!this.rights().view) { this.error.set('You do not have View on Finance › Branch Transfer. Ask the owner to tick it in Users & Roles.'); return; }
        if (!r.info.success || !r.info.data) { this.error.set(r.info.message || 'Could not load Branch Transfer.'); return; }
        this.start.set(r.info.data);
        this.godowns.set(r.godowns.data?.godowns ?? []);
        this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(p => this.onRoute(p));
      },
      error: e => {
        this.loading.set(false);
        this.error.set(e?.status === 403 ? 'You do not have View on Finance › Branch Transfer. Ask the owner to tick it in Users & Roles.' : 'Could not load Branch Transfer. Please try again.');
      },
    });
  }

  private onRoute(p: ParamMap): void {
    const back = financeBackTo(p.get('back'), p.get('backName'));
    if (back) this.backTo.set(back);
    const coming = p.get('side') === 'coming';
    if (coming && this.openKey === undefined) { this.side.set(2); this.state.set(1); }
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
  private closeDialogs(): void { this.cancelAsk.set(false); this.serialLine.set(null); this.picks.set(null); this.addOpen.set(false); this.backAsk.set(false); this.receiving.set(false); this.ledgerOn.set(false); }

  // ── list ──

  private query(skip: number, take: number) {
    const { from, to } = periodRange(this.period(), new Date(), this.range());
    return { side: this.side(), otherId: this.otherId() || null, state: this.state() || null, showCancelled: this.showCancelled(), from: from || null, to: to || null, search: this.search().trim() || null, skip, take };
  }
  loadList(more = false): void {
    this.listBusy.set(true);
    this.api.listBranchTransfers(this.query(more ? this.rows().length : 0, PAGE)).subscribe({
      next: r => {
        this.listBusy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the transfers.', 'error'); return; }
        this.page.set(r.data);
        this.rows.set(more ? [...this.rows(), ...r.data.rows] : r.data.rows);
        if (!more) this.cursor.set(Math.max(0, Math.min(this.cursor(), r.data.rows.length - 1)));
      },
      error: () => { this.listBusy.set(false); this.toasts.flash('Could not load the transfers.', 'error'); },
    });
  }
  onSearch(v: string): void { this.search.set(v); this.searchTyped.next(v); }
  setSide(side: 1 | 2): void { if (side === this.side()) return; this.side.set(side); if (this.state() === 2) this.state.set(0); this.rows.set([]); this.cursor.set(0); this.loadList(); }
  setOther(id: number): void { this.otherId.set(+id); this.loadList(); }
  setState(id: number): void { this.state.set(id); this.loadList(); }
  rowState(r: BranchTransferRow) { return stateOf(r, this.side() === 1); }
  rowNote(r: BranchTransferRow): string { return stateNote(r, this.side() === 1, this.today); }
  rowReceive(r: BranchTransferRow): boolean { return this.side() === 2 && !!this.rights().create && r.status !== CANCELLED && r.onTheWay > 0; }
  receiveRow(r: BranchTransferRow): void { this.receiveNext = true; this.open(r.voucherId); }
  toggleCancelled(): void { this.showCancelled.set(!this.showCancelled()); this.loadList(); }
  setPeriod(p: Period): void { this.period.set(p); if (p !== 'range') this.loadList(); }
  setRange(part: 'from' | 'to', v: string): void { this.range.set({ ...this.range(), [part]: v }); if (this.range().from && this.range().to) this.loadList(); }
  open(id: number | 'new' | null, replaceUrl = false): Promise<boolean> {
    return this.router.navigate([], { relativeTo: this.route, queryParams: { open: id }, queryParamsHandling: 'merge', replaceUrl });
  }

  // ── opening a transfer ──

  private startNew(): void {
    if (!this.canAdd()) {
      if (!this.rights().create) this.toasts.flash('You do not have Create on Finance › Branch Transfer.', 'error');
      else if (!this.oneBranch()) this.toasts.flash(this.others()[0].problem ?? 'Goods cannot be sent to the other branches.', 'error');
      this.open(null, true);
      return;
    }
    const g = this.branchGodowns().filter(usable), from = g.find(x => x.isDefault) ?? g[0], to = this.others().filter(b => b.document > 0);
    if (!from) { this.toasts.flash('This branch has no active godown. Add one in Masters › Godowns.', 'error'); this.open(null, true); return; }
    this.history.set(null);
    this.show({ voucherId: 0, voucherDate: this.today, fromGodownId: from.godownId, toLocationId: to.length === 1 ? to[0].locationId : 0, vehicleNo: '', transporter: '', ewayBillNo: '', note: '', status: 1, isSender: true, lines: [] }, 'new');
    this.loadStock();
    this.focus('toLocationId');
  }

  private load(id: number, edit = false): void {
    this.busy.set(true);
    this.api.getBranchTransfer(id).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Transfer not found.', 'error'); this.open(null, true); return; }
        const t = r.data;
        t.voucherDate = ymd(t.voucherDate);
        this.showValue.set(!!t.showValue);
        this.side.set(t.isSender ? 1 : 2);
        this.show(t, 'view');
        this.loadHistory(t);
        if (edit && this.canEdit()) this.startEdit();
        if (this.cancelNext) { this.cancelNext = false; this.askCancel(); }
        if (this.receiveNext) { this.receiveNext = false; this.startReceive(); }
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not load the transfer.', 'error'); this.open(null, true); },
    });
  }
  private loadHistory(t: BranchTransfer): void {
    const all = [{ id: t.voucherId, no: t.voucherNo ?? '' }, ...(t.receipts ?? []).map(r => ({ id: r.voucherId, no: r.voucherNo ?? '' }))];
    forkJoin(all.map(v => this.api.branchTransferHistory(v.id))).subscribe(h => {
      if (this.form() !== t) return;
      const x = transferHistory(all.map((v, i) => ({ no: v.no, rows: h[i].success && h[i].data ? h[i].data! : [] })));
      this.historyChanges = x.changes;
      this.history.set(x.items);
    });
  }
  private show(t: BranchTransfer, mode: TransactionMode): void {
    this.form.set(t);
    this.all.set(t.lines.map(fromSaved));
    this.stock.set([]);
    this.mode.set(mode);
    this.cur.set(null);
    this.receiving.set(false); this.recv.set(null); this.recvAll.set([]);
    this.preview.set(null); this.previewNote.set(''); this.asked = '';
    this.scanText.set(''); this.addText.set('');
    this.original = this.snapshot();
    this.touch();
  }
  private snapshot(): string {
    const f = this.form();
    if (this.receiving()) return JSON.stringify([this.recv(), this.recvAll().map(l => [l.text, l.notSentText, l.lostText, l.serials.map(s => s.outcome)])]);
    return f ? JSON.stringify([toSave(f, this.all()), this.all().filter(l => l.bad || l.rateBad).map(l => [l.text, l.rateText])]) : '';
  }
  /** Something was typed: the page follows, the GST is asked again. */
  touch(): void { this.rev.update(v => v + 1); if (this.editing()) this.work.next(); }
  private startEdit(): void { this.mode.set('edit'); this.loadStock(); }

  /** GST and total of a tax invoice, worked out by the server. */
  private workOut(): void {
    const f = this.form();
    if (!f || !this.editing()) return;
    const lines = this.all().filter(l => l.qty > 0 && !l.bad && !l.rateBad);
    if (!this.invoice() || !lines.length || !f.voucherDate) { if (this.preview()) { this.preview.set(null); applyPreview(this.all(), null); this.rev.update(v => v + 1); } this.previewNote.set(''); return; }
    const body = toSave(f, lines), key = JSON.stringify(body);
    if (key === this.asked) return;
    this.asked = key;
    this.api.previewBranchTransfer(body).subscribe({
      next: r => {
        if (this.asked !== key || !this.editing()) return;         // typed on meanwhile
        if (!r.success || !r.data) { this.preview.set(null); this.previewNote.set(r.message || 'The GST could not be worked out.'); this.asked = ''; return; }
        this.preview.set(r.data);
        this.previewNote.set(r.data.problems[0] ?? '');
        applyPreview(this.all().filter(l => !lines.includes(l)), null);
        applyPreview(lines, r.data);
        this.rev.update(v => v + 1);
      },
      error: () => { if (this.asked === key) { this.asked = ''; this.previewNote.set('The GST could not be worked out. Please try again.'); } },
    });
  }
  private asked = '';

  /** What the From godown has on the date, without this transfer; what is typed stays. */
  loadStock(): void {
    const f = this.form();
    if (!f || !f.fromGodownId || !/^2\d{3}-\d{2}-\d{2}$/.test(f.voucherDate ?? '')) return;
    const key = JSON.stringify([f.voucherId, f.voucherDate, f.fromGodownId]);
    this.stockBusy.set(true);
    this.api.branchStock({ asOn: f.voucherDate!, fromGodownId: f.fromGodownId, voucherId: f.voucherId || null }).subscribe({
      next: r => {
        const now = this.form();
        if (!now || !this.editing() || key !== JSON.stringify([now.voucherId, now.voucherDate, now.fromGodownId])) return;   // changed meanwhile
        this.stockBusy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not read the stock.', 'error'); return; }
        this.showValue.set(r.data.showValue);
        this.stock.set(r.data.rows);
        this.all.set(mergeSend(this.all(), r.data.rows));
        this.touch();
      },
      error: () => { this.stockBusy.set(false); this.toasts.flash('Could not read the stock.', 'error'); },
    });
  }
  patch(change: Partial<BranchTransfer>): void {
    const f = this.form();
    if (!f) return;
    Object.assign(f, change);
    this.touch();
    if ('voucherDate' in change || 'fromGodownId' in change) this.loadStock();
  }

  // ── lines ──

  value(l: SendLine): number { return valueOf(l, !this.editing()); }
  typeRate(l: SendLine, text: string): void { setRate(l, text); this.touch(); }
  rateShown(l: SendLine): string { return l.rateText || (l.unitCost == null ? '' : (Math.round(rateOf(l) * 100) / 100).toFixed(2)); }
  chooseRate(l: SendLine, rate: number): void { l.gstRateChoice = +rate; this.touch(); }
  type(l: SendLine, text: string, box?: HTMLInputElement): void {
    setQty(l, text);
    if (box && box.value !== l.text) box.value = l.text;     // "=" becomes the quantity
    this.touch();
  }
  removeLine(l: SendLine): void { this.all.set(this.all().filter(x => x !== l)); this.touch(); }

  private boxes(sel: string): HTMLElement[] { return [...this.host.nativeElement.querySelectorAll(sel)] as HTMLElement[]; }
  /** Enter: the next quantity box, after the last one the empty line. */
  nextBox(e: Event, by = 1, sel = '.ct .cb'): void {
    e.preventDefault();
    const all = this.boxes(sel), to = all[all.indexOf(e.target as HTMLElement) + by];
    if (to) { to.focus(); (to as HTMLInputElement).select?.(); } else if (by > 0 && sel === '.ct .cb') this.focus('addItem');
  }
  private focusBox(l: SendLine): void {
    this.cur.set(l);
    setTimeout(() => { const b = this.host.nativeElement.querySelector(`.ct [data-k="${CSS.escape(lineKey(l))}"] .cb`) as HTMLInputElement | null; b?.focus(); b?.select?.(); }, 30);
  }
  /** Puts a row of the stock on a line (or goes to the line it is on). */
  private lineOf(r: GodownStockRow): SendLine {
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
      else { tickSerial(l, hit.serialNo); this.toasts.flash(`${hit.serialNo}: ${l.itemName}, ${qtyText(l.qty)} to send.`); }
      this.touch();
    } else if (l.trackSerial) this.openSerials(l);
    else { setQty(l, String(l.qty + 1)); this.touch(); }
  }

  // ── serial numbers ──

  openSerials(l: SendLine): void { this.cur.set(l); this.serialText.set(''); this.serialLine.set(l); this.focus('serialNo'); }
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
    if (!this.editing() || this.picks() || this.serialLine()) return;
    if (this.stockBusy()) { this.toasts.flash('Reading the stock. Try again in a moment.'); return; }
    const on = new Map(this.all().map(l => [lineKey(l), l]));
    this.pickFind.set('');
    this.picks.set(this.stock().map(r => { const p = fromStock(r), l = on.get(lineKey(p)); return l ? { ...p, qty: l.qty, text: l.text, bad: l.bad, serials: [...l.serials] } : p; }));
    this.focus('pickFind');
  }
  /** Ticking takes all of it; the box changes the quantity. Pieces with serial numbers are chosen. */
  tickPick(l: SendLine): void {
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
    if (!f || !this.canSave() || this.busy() || this.stockBusy() || this.serialLine() || this.picks()) return;
    const isNew = !f.voucherId;
    let p = sendProblem(f, this.all(), this.to(), this.today, this.lockedUpTo(), this.fromName());
    if (!p && isNew && !this.series().length) p = 'Branch Transfer has no number series in this branch. Add one in Finance Settings › Numbering.';
    if (!p && isNew && this.pickedSeries()?.method === 3 && !(f.manualNo ?? '').trim()) p = 'Type the number: this series is numbered by hand.';
    if (p) { this.toasts.flash(p, 'error'); return; }
    if (isNew) f.seriesId = this.pickedSeries()?.seriesId ?? null;
    this.busy.set(true);
    this.conflict.set('');
    this.api.saveBranchTransfer(toSave(f, this.all())).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.refused(r); return; }
        this.toasts.flash(r.message || 'Goods sent.');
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
  // ── receive (the other branch), take back (the sender) ──

  /** Alt+R: everything is filled as received; only a difference is typed. */
  startReceive(): void {
    const f = this.form();
    if (!f || !this.canReceive() || this.busy()) return;
    this.numbers(() => {
      const g = this.branchGodowns().filter(usable);
      this.recvAll.set(toReceive(f.lines));
      this.recv.set(this.blankReceipt((g.find(x => x.isDefault) ?? g[0])?.godownId ?? 0));
      this.receiving.set(true);
      this.recvCur.set(null);
      this.scanText.set('');
      this.original = this.snapshot();
      this.touch();
      this.focus('recvScan');
    });
  }
  /** The number series of a receipt in this branch, read once. */
  private numbers(then: () => void): void {
    if (this.recvInfo()) { then(); return; }
    this.busy.set(true);
    this.api.newBranchReceipt().subscribe({
      next: r => { this.busy.set(false); if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not read the number series.', 'error'); return; } this.recvInfo.set(r.data); then(); },
      error: () => { this.busy.set(false); this.toasts.flash('Could not read the number series.', 'error'); },
    });
  }
  private blankReceipt(godownId: number): ReceiveForm {
    const sent = this.form()?.voucherDate ?? this.today;
    return { voucherDate: sent > this.today ? sent : this.today, godownId, handledBy: '', note: '', seriesId: this.recvInfo()?.seriesId ?? null, manualNo: '' };
  }
  patchRecv(change: Partial<ReceiveForm>): void { const r = this.recv(); if (r) { this.recv.set({ ...r, ...change }); this.touch(); } }
  typeReceived(l: RecvLine, text: string, box: HTMLInputElement): void { setReceived(l, text); if (box.value !== l.text) box.value = l.text; this.touch(); }
  typeShort(l: RecvLine, part: 'notSent' | 'lost', text: string, box: HTMLInputElement): void {
    setShort(l, part, text);
    const now = part === 'notSent' ? l.notSentText : l.lostText;
    if (box.value !== now) box.value = now;
    this.touch();
  }
  outcome(l: RecvLine, no: string, o: number): void { setOutcome(l, no, +o); this.touch(); }
  allReceived(): void { this.recvAll().forEach(receiveAll); this.touch(); }
  /** Enter in Scan to check: marks what is in the hand; a serial number that was unticked is ticked again. */
  check(e: Event): void {
    e.preventDefault();
    const t = this.scanText().trim();
    if (!t) return;
    this.scanText.set('');
    const hit = checkScan(this.recvAll(), t);
    if (!hit) { this.toasts.flash(`${t} is not in this transfer.`, 'error'); return; }
    this.recvCur.set(hit.line);
    if (hit.serial) {
      if (hit.serial.seen) this.toasts.flash(`${hit.serial.no} was scanned already.`, 'error');
      else { hit.serial.seen = true; hit.line.seen++; if (hit.serial.outcome !== RECEIVED) setOutcome(hit.line, hit.serial.no, RECEIVED); }
    } else if (hit.line.trackSerial) this.toasts.flash(`Scan the serial number of ${hit.line.itemName}.`, 'error');
    else if (hit.line.seen >= hit.line.sent) this.toasts.flash(`All of ${hit.line.itemName} is scanned already.`, 'error');
    else hit.line.seen++;
    this.touch();
  }
  private numberProblem(): string | null {
    if (!this.recvInfo()?.series.length) return 'Branch Transfer In has no number series in this branch. Add one in Finance Settings › Numbering.';
    return this.recvSeries()?.method === 3 && !(this.recv()?.manualNo ?? '').trim() ? 'Type the number: this series is numbered by hand.' : null;
  }
  private saveReceipt(): void {
    const f = this.form(), r = this.recv();
    if (!f || !r || this.busy()) return;
    const p = receiveProblem(r, f.voucherDate, this.recvAll(), this.today, this.lockedUpTo()) ?? this.numberProblem();
    if (p) { this.toasts.flash(p, 'error'); return; }
    this.sendReceipt(this.api.receiveBranchTransfer(f.voucherId, { ...this.receiptBody(r), lines: receiveLines(this.recvAll()) }));
  }
  private receiptBody(r: ReceiveForm) {
    return { version: this.form()?.version, voucherDate: r.voucherDate, godownId: r.godownId, handledBy: r.handledBy.trim() || null, note: r.note.trim() || null, seriesId: this.recvSeries()?.seriesId ?? null, manualNo: r.manualNo.trim() || null, lines: [] };
  }
  private sendReceipt(call: ReturnType<FinanceService['receiveBranchTransfer']>): void {
    const id = this.form()!.voucherId;
    this.busy.set(true);
    this.conflict.set('');
    call.subscribe({
      next: x => {
        this.busy.set(false);
        if (!x.success) { this.refused(x); return; }
        this.toasts.flash(x.message || 'Saved.');
        this.receiving.set(false); this.backAsk.set(false);
        this.load(id);
        this.warnings.set(x.data?.warnings ?? []);
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not saved.', 'error'); },
    });
  }
  /** Alt+B: what the other branch says was not sent goes back into the stock. */
  askTakeBack(): void {
    const f = this.form();
    if (!f || !this.canTakeBack() || this.busy()) return;
    this.numbers(() => {
      const g = this.branchGodowns().filter(usable);
      this.recv.set(this.blankReceipt((g.find(x => x.godownId === f.fromGodownId) ?? g[0])?.godownId ?? 0));
      this.backAsk.set(true);
      this.focus('backGodown');
    });
  }
  confirmTakeBack(): void {
    const f = this.form(), r = this.recv();
    if (!f || !r || this.busy()) return;
    const p = !r.voucherDate ? 'Enter the date.' : r.voucherDate > this.today ? 'Goods cannot be taken back on a future date.' : isLockedDay(r.voucherDate, this.lockedUpTo()) ? lockedMessage(this.lockedUpTo()!) : !r.godownId ? 'Choose the godown the goods go into.' : this.numberProblem();
    if (p) { this.toasts.flash(p, 'error'); return; }
    this.sendReceipt(this.api.takeBackBranchTransfer(f.voucherId, this.receiptBody(r)));
  }
  backLines() { return this.lines().filter(l => l.notSent - l.takenBack > 0).map(l => ({ name: itemText(l), batch: batchText(l), qty: l.notSent - l.takenBack, unit: l.unitSymbol ?? '' })); }

  toggleLedger(): void {
    if (this.view() !== 'form' || this.isNew()) return;
    if (!this.showValue()) { this.toasts.flash('The ledger entries show only with View on Finance › Stock Value.', 'error'); return; }
    this.ledgerOn.set(!this.ledgerOn());
  }

  /** A receipt is cancelled in the branch it belongs to. */
  canCancelReceipt(r: BranchReceipt): boolean {
    return !!this.rights().delete && this.mode() === 'view' && !this.receiving() && r.status !== CANCELLED && r.locationId === this.info()?.locationId && !isLockedDay(r.voucherDate.substring(0, 10), this.lockedUpTo());
  }
  readonly cancelOf = signal<BranchReceipt | null>(null);
  askCancelReceipt(r: BranchReceipt): void { this.reason.set(''); this.cancelOf.set(r); this.cancelAsk.set(true); this.focus('actionReason'); }

  reload(): void { const id = this.form()?.voucherId; this.conflict.set(''); if (id) this.load(id); }

  onCancelDoc(): void {
    if (!this.canCancel()) return;
    if (this.view() === 'list') { const r = this.selectedRow(); if (r) { this.cancelNext = true; this.open(r.voucherId); } return; }
    this.askCancel();
  }
  private askCancel(): void { if (!this.canCancel()) return; this.cancelOf.set(null); this.reason.set(''); this.cancelAsk.set(true); this.focus('actionReason'); }
  confirmCancel(): void {
    const f = this.form(), reason = this.reason().trim();
    if (!f || this.busy()) return;
    if (!reason) { this.toasts.flash('Type the reason.', 'error'); return; }
    this.busy.set(true);
    this.api.cancelBranchTransfer(this.cancelOf()?.voucherId ?? f.voucherId, { version: this.cancelOf()?.version ?? f.version, reason }).subscribe({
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
    if (this.receiving()) { this.stopReceive(); return; }
    const b = this.backTo();
    if (b && this.view() === 'form') this.router.navigateByUrl(financeBackUrl(this.router, b, this.form()?.voucherId)); else this.open(null);
  }
  private stopReceive(): void { this.receiving.set(false); this.recv.set(null); this.recvAll.set([]); this.conflict.set(''); this.touch(); }
  private async confirmLeave(): Promise<boolean> { return !this.dirty() || (await this.ask.confirm('Leave without saving the changes?')); }

  // ── print (Alt+P): framed by the tenant's letterhead ──

  onPrint(): void {
    if (this.view() === 'list') this.printer.print(() => this.listPrint());
    else if (this.form()?.voucherId) this.printer.print(() => this.documentPrint());
  }
  /** Read again with its values: a challan and an invoice show them to everyone who may open the transfer. */
  private async full(): Promise<BranchTransfer> {
    const r = await firstValueFrom(this.api.printBranchTransfer(this.form()!.voucherId));
    if (!r.success || !r.data) throw new Error(r.message || 'Could not load the transfer.');
    return r.data;
  }
  private parties(t: BranchTransfer): [string, string][] {
    const who = (branch: string | null | undefined, gstin: string | null | undefined, state: string | null | undefined) => [branch, gstin ? 'GSTIN ' + gstin : '', stateText(state)].filter(Boolean).join(' · ');
    return [['From', who([t.fromBranch, t.fromGodown].filter(Boolean).join(', '), t.fromGstin, t.fromState)], ['To', who(t.toBranch, t.toGstin, t.toState)], ...(t.toAddress ? [['Address', t.toAddress] as [string, string]] : [])];
  }
  /** Delivery challan, or tax invoice / bill of supply. */
  private async documentPrint(): Promise<FinancePrintDoc> {
    const t = await this.full(), line = '…………………………', lines = t.lines.map(fromSaved), inv = t.document === INVOICE && t.gstDocKind !== 2, name = documentName(t), igst = !!+(t.igst ?? 0);
    const R = (title: string) => ({ title, right: true });
    const goods = sumSend(lines, true), amount = (l: SendLine) => +(l.value ?? 0) + l.tax;
    const blocks: FinancePrintDoc['blocks'] = [
      { kind: 'fields', fields: [['Number', t.voucherNo ?? ''], ['Date', dmy(t.voucherDate)], ...this.parties(t),
        ...(t.document === INVOICE ? [['Place of supply', stateText(t.placeOfSupply)] as [string, string]] : [['Reason', 'Branch transfer, not a sale'] as [string, string]]),
        ['Vehicle no', t.vehicleNo ?? ''], ['Transporter / driver', t.transporter ?? ''], ['E-way bill no', t.ewayBillNo ?? ''], ['Note', t.note ?? '']] },
      { kind: 'table', columns: [{ title: '#' }, { title: 'Item' }, { title: 'HSN' }, R('Quantity'), R(inv ? 'Taxable each' : 'Value each'), R(inv ? 'Taxable' : 'Value'), ...(inv ? [R(igst ? 'IGST' : 'CGST + SGST'), R('Amount')] : [])],
        rows: [...lines.map((l, n) => ({ cells: [String(n + 1), [itemText(l), batchText(l) && 'Batch ' + batchText(l), l.serials.join(', ')].filter(Boolean).join(' · '), l.hsnCode ?? '', `${qtyText(l.qty)} ${l.unitSymbol ?? ''}`, money(l.rate), money(l.value),
            ...(inv ? [`${money(l.tax)} (${+(l.gstRate ?? 0)}%)`, money(amount(l))] : [])] })),
          ...(+(t.roundOff ?? 0) ? [{ cells: ['', 'Round off', '', '', '', ...(inv ? ['', ''] : []), smoney(t.roundOff)] }] : []),
          { cls: 'total', cells: ['', 'Total', '', goods.qty, '', ...(inv ? [money(t.goodsValue), money(goods.tax)] : []), money(t.total)] }] },
      ...(inv && !igst ? [{ kind: 'note' as const, text: `CGST ${money(t.cgst)} · SGST ${money(t.sgst)}` }] : []),
      { kind: 'note', text: `Sent by ${line}   ·   Driver ${line}   ·   Received by ${line}` },
    ];
    if (t.status === CANCELLED) blocks.unshift({ kind: 'note', text: `CANCELLED · Reason: ${t.cancelReason ?? ''}` });
    return { title: `${name} · ${t.voucherNo}`, branchId: t.fromLocationId, subtitle: `${t.fromBranch} to ${t.toBranch} · ${dmy(t.voucherDate)}`, blocks };
  }
  /** Goods received (no values), or what the sender took back: a credit note when tax was charged. */
  printReceipt(r: BranchReceipt): void { this.printer.print(() => this.receiptPrint(r)); }
  private async receiptPrint(row: BranchReceipt): Promise<FinancePrintDoc> {
    const t = await this.full(), r = (t.receipts ?? []).find(x => x.voucherId === row.voucherId) ?? row, line = '…………………………', by = new Map(t.lines.map(l => [l.lineNum, l]));
    const R = (title: string) => ({ title, right: true });
    const item = (n: number) => { const l = by.get(n); return l ? [itemText(l), l.batchNo ? 'Batch ' + batchText(l) : ''].filter(Boolean).join(' · ') : ''; };
    const unit = (n: number) => by.get(n)?.unitSymbol ?? '';
    const back = r.kind === 2, tax = (l: BranchReceipt['lines'][number]) => +(l.cgst ?? 0) + +(l.sgst ?? 0) + +(l.igst ?? 0) + +(l.cess ?? 0);
    const inv = back && t.document === INVOICE && t.gstDocKind !== 2;
    const title = inv ? 'Credit note' : back ? 'Goods taken back' : 'Goods received', against = `${documentName(t)} ${t.voucherNo} of ${dmy(t.voucherDate)}`;
    const fields: [string, string][] = [['Number', r.voucherNo ?? ''], ['Date', dmy(r.voucherDate)], [inv ? 'Against' : 'Sent with', against], ...this.parties(t), ['Into godown', [r.branch, r.godown].filter(Boolean).join(', ')], [back ? 'Taken back by' : 'Received by', r.handledBy ?? ''], ['Note', r.note ?? '']];
    const sum = (f: (l: BranchReceipt['lines'][number]) => number) => r.lines.reduce((s, l) => s + f(l), 0);
    const nums = [...new Set(r.lines.map(l => l.lineNum))], part = (n: number, o: number) => r.lines.find(l => l.lineNum === n && l.outcome === o);
    const q = (n: number, o: number) => { const l = part(n, o); return l ? `${qtyText(+l.qty)} ${unit(n)}` : ''; };
    const table: FinancePrintDoc['blocks'][number] = back
      ? { kind: 'table', columns: [{ title: '#' }, { title: 'Item' }, { title: 'HSN' }, R('Quantity'), R(inv ? 'Taxable' : 'Value'), ...(inv ? [R('GST'), R('Amount')] : [])],
          rows: [...r.lines.map((l, i) => ({ cells: [String(i + 1), [item(l.lineNum), l.serials].filter(Boolean).join(' · '), by.get(l.lineNum)?.hsnCode ?? '', `${qtyText(+l.qty)} ${unit(l.lineNum)}`, money(l.value), ...(inv ? [money(tax(l)), money(+(l.value ?? 0) + tax(l))] : [])] })),
            ...(+(r.roundOff ?? 0) ? [{ cells: ['', 'Round off', '', '', ...(inv ? ['', ''] : []), smoney(r.roundOff)] }] : []),
            { cls: 'total', cells: ['', 'Total', '', receiptQty(r, t.lines.map(fromSaved)), ...(inv ? [money(sum(l => +(l.value ?? 0))), money(sum(tax))] : []), money(r.total)] }] }
      : { kind: 'table', columns: [{ title: '#' }, { title: 'Item' }, R('Received'), R('Not sent'), R('Lost or damaged')],
          rows: nums.map((n, i) => ({ cells: [String(i + 1), [item(n), part(n, RECEIVED)?.serials].filter(Boolean).join(' · '), q(n, RECEIVED), q(n, NOT_SENT), q(n, LOST)] })) };
    const blocks: FinancePrintDoc['blocks'] = [{ kind: 'fields', fields }, table, { kind: 'note', text: back ? `Prepared by ${line}` : `Delivered by ${line}   ·   Received by ${line}` }];
    if (r.status === CANCELLED) blocks.unshift({ kind: 'note', text: `CANCELLED · Reason: ${r.cancelReason ?? ''}` });
    return { title: `${title} · ${r.voucherNo}`, subtitle: `${t.fromBranch} to ${t.toBranch} · ${dmy(r.voucherDate)}`, blocks };
  }
  private async listPrint(): Promise<FinancePrintDoc> {
    let rows: BranchTransferRow[] = [];
    for (let i = 0; i < 50; i++) {
      const r = await firstValueFrom(this.api.listBranchTransfers(this.query(rows.length, 1000)));
      if (!r.success || !r.data) throw new Error(r.message || 'Could not load the transfers.');
      rows = rows.concat(r.data.rows);
      if (!r.data.hasMore) break;
    }
    const v = !!this.page()?.showValue, sent = this.side() === 1, { from, to } = periodRange(this.period(), new Date(), this.range());
    return {
      title: sent ? `Goods sent by ${this.branchName()}` : `Goods coming to ${this.branchName()}`, landscape: true,
      subtitle: [this.others().find(b => b.locationId === this.otherId())?.name, this.state() ? this.states[this.state()].name : '', from && to ? `${dmy(from)} to ${dmy(to)}` : ''].filter(Boolean).join(' · '),
      blocks: [{ kind: 'table', columns: [{ title: 'Number', mono: true }, { title: 'Date' }, { title: sent ? 'To branch' : 'From branch' }, { title: 'Document' }, { title: 'Items' }, { title: 'Vehicle' },
          ...(v ? [{ title: 'Value', right: true }, { title: 'GST', right: true }] : []), { title: 'Status' }, { title: 'By' }],
        rows: rows.map(r => ({ cells: [r.voucherNo ?? '', dmy(r.voucherDate), r.otherBranch ?? '', documentName(r), rowItems(r), r.vehicleNo ?? '', ...(v ? [money(r.value), +(r.gst ?? 0) ? money(r.gst) : ''] : []),
          [stateName(this.rowState(r)), this.rowNote(r)].filter(Boolean).join(', '), r.userName ?? ''] })) }],
    };
  }

  // ── totals on the page ──

  readonly outValue = computed(() => { const r = this.receipts(); return { received: outcomeValue(r, RECEIVED), lost: outcomeValue(r, LOST), back: Math.round((outcomeValue(r, NOT_SENT) - outcomeValue(r, TAKEN_BACK)) * 100) / 100 }; });
  ledgerOf(id: number) { return this.ledger().filter(e => e.voucherId === id); }
  readonly ledgerVouchers = computed(() => [...new Map(this.ledger().map(e => [e.voucherId, e.voucherNo ?? ''])).entries()].map(([id, no]) => ({ id, no })));

  // ── keys ──

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented) return;
    if (this.cancelAsk()) { if (e.key === 'Escape') { e.preventDefault(); this.cancelAsk.set(false); } return; }
    if (this.serialLine()) { if (e.key === 'Escape') { e.preventDefault(); this.closeSerials(); } return; }
    if (this.backAsk()) { if (e.key === 'Escape') { e.preventDefault(); this.backAsk.set(false); } return; }
    if (this.picks()) { if (e.key === 'Escape') { e.preventDefault(); this.picks.set(null); } return; }
    if (this.view() === 'form') {
      if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'o' && this.editing()) { e.preventDefault(); this.openPick(); return; }
      if (e.altKey && !e.ctrlKey && !this.editing()) {
        const k = e.key.toLowerCase(), run = k === 'r' ? () => this.startReceive() : k === 'b' ? () => this.askTakeBack() : k === 'v' ? () => this.toggleLedger() : null;
        if (run) { e.preventDefault(); run(); return; }
      }
      if (e.key !== 'Escape') return;
      e.preventDefault();
      if (this.editing() || this.receiving()) this.onDiscard(); else this.goBack();
      return;
    }
    if (e.altKey && !e.ctrlKey && /^[rbv]$/i.test(e.key)) { e.preventDefault(); const r = this.selectedRow(); if (r && /r/i.test(e.key) && this.rowReceive(r)) this.receiveRow(r); return; }
    const t = e.target as HTMLElement | null;
    if (/^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(t?.tagName ?? '') && !t?.classList?.contains('find-box')) return;
    const n = this.rows().length;
    if (e.key === 'ArrowDown' && n) { e.preventDefault(); this.cursor.set(Math.min(n - 1, this.cursor() + 1)); }
    else if (e.key === 'ArrowUp' && n) { e.preventDefault(); this.cursor.set(Math.max(0, this.cursor() - 1)); }
    else if (e.key === 'Enter' && this.selectedRow()) { e.preventDefault(); this.open(this.selectedRow()!.voucherId); }
  }
  private focus(name: string): void { setTimeout(() => (this.host.nativeElement.querySelector(`[name="${name}"]`) as HTMLElement | null)?.focus(), 30); }
}
