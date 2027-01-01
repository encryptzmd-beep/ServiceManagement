import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DatePipe, LowerCasePipe, NgTemplateOutlet, UpperCasePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { Subject, debounceTime, firstValueFrom, forkJoin } from 'rxjs';
import {
  ALLOC, BillAllocationDto, CostCentreDto, FinProjectDto, FinanceAuditDto, FinanceBranchDto, FinanceRights, INSTRUMENTS, LedgerPageDto, LedgerRowDto, OpenBillDto,
  NOTE_REASONS, PartyOpenBillsDto, VOUCHER_STATUS, VOUCHER_TYPE, VoucherDto, VoucherLineDto, VoucherNewDto, VoucherPageDto, VoucherRowDto, VoucherSeriesPickDto,
} from '../../Models/FinanceModels';
import { ApiResponse } from '../../Models/ApiModels';
import { FinanceService } from '../../Services/finance-service';
import { softRefusal } from '../../Services/api-soft';
import { ToastService } from '../../Services/toast-service';
import { TransactionMode, TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { FinanceHistoryComponent, HistoryChange } from '../finance-shell-component/finance-history';
import { LedgerPopupComponent, isCreateKey } from '../finance-ledgers-component/ledger-popup';
import { LedgerPopupRequest } from '../finance-ledgers-component/finance-ledgers-component';
import { FinancePrintDoc, FinancePrintService } from '../finance-shell-component/finance-print';
import { exportExcel } from '../crm-reports-component/crm-export';
import { money } from '../finance-ledgers-component/finance-masters';
import {
  LINE_NARRATION_MAX, MAX_LINES, NARRATION_MAX, PERIODS, Period, Side, blankLine, dmy, ledgersText, lineUsed, offeredLine, periodRange, round2,
  instrumentText, sideOf, sideText, toSave, totals, voucherHistory, voucherProblem, ymd,
  ALLOC_NAMES, allocOf, allocText, allocTotals, lineLabel, overdueDays, toggleBill, withHeaderTotal, hasHeaderLine, bodySide, hasFirstLine, isNote, againstText,
  isLockedDay, lockedMessage,
} from './voucher-rules';
import { DialogService } from '../../Services/dialog-service';
import { voucherPrintDoc } from './voucher-print';
import { FinanceDuplicateDialogComponent } from './finance-duplicate-dialog';
import { APPROVAL_STATE, ApprovalRow, ApprovalWaiting } from '../../Models/ApprovalModels';
import { FinanceApprovalStripComponent } from '../finance-approvals-component/finance-approval-strip';
import { waitingText } from '../finance-approvals-component/approval-rules';

const PAGE = 100;
/** The FinanceMe right of each voucher type (route data voucherType). */
const RIGHT_OF: Record<number, 'journal' | 'contra' | 'receipt' | 'payment' | 'creditNote' | 'debitNote'> = { 3: 'receipt', 4: 'payment', 5: 'journal', 6: 'contra', 7: 'creditNote', 8: 'debitNote' };
/** The new-voucher key of each type (Tally's): Ctrl+F8 Credit Note, Ctrl+F9 Debit Note. */
const KEY_OF: Record<number, string> = { 3: 'F6', 4: 'F5', 5: 'F7', 6: 'F4', 7: 'Ctrl+F8', 8: 'Ctrl+F9' };
/** Does the key press match "F6" / "Ctrl+F8"? */
export function isKey(e: KeyboardEvent, key: string): boolean {
  const ctrl = key.startsWith('Ctrl+');
  return e.key === (ctrl ? key.slice(5) : key) && e.ctrlKey === ctrl && !e.altKey && !e.metaKey && !e.shiftKey;
}

/**
 * Finance › Vouchers: the voucher shell (approved mock docs/mockups/finance-journal.html), first used by Journal (F7).
 * The list (period chips, Find, Show cancelled, Excel) and one voucher form: header (series, number given on save,
 * date, branch, reference), Dr / Cr lines with the ledger's balance and its cost centre or project, line narration
 * (Alt+L), a narration for the whole voucher, running totals. Save only when debit = credit. Cancel keeps the number.
 * Keys: F7 (Journal) or F4 (Contra) / Alt+N new, Alt+E edit, Ctrl+A save, Esc discard, Alt+D cancel, Alt+P print, PgUp/PgDn, Ctrl+F, F2 date.
 */
@Component({
  selector: 'app-finance-voucher',
  standalone: true,
  imports: [FormsModule, DatePipe, LowerCasePipe, UpperCasePipe, NgTemplateOutlet, TransactionToolbarComponent, FinanceHistoryComponent, LedgerPopupComponent, FinanceDuplicateDialogComponent, FinanceApprovalStripComponent],
  templateUrl: './finance-voucher-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-voucher-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceVoucherComponent {
  private ask = inject(DialogService);
  private api = inject(FinanceService);
  private toasts = inject(ToastService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private host = inject(ElementRef<HTMLElement>);
  private destroyRef = inject(DestroyRef);
  private printer = inject(FinancePrintService);

  readonly money = money;
  readonly sideText = sideText;
  readonly dmy = dmy;
  readonly ymd = ymd;
  readonly ledgersText = ledgersText;
  readonly periods = PERIODS;
  readonly NARRATION_MAX = NARRATION_MAX;
  readonly LINE_NARRATION_MAX = LINE_NARRATION_MAX;
  readonly CANCELLED = VOUCHER_STATUS.cancelled;

  /** The voucher type of this page (route data): Journal (5) or Contra (6). */
  readonly type: number = Number(this.route.snapshot.data['voucherType'] ?? 5);
  readonly typeName: string = String(this.route.snapshot.data['typeName'] ?? 'Journal');
  /** Contra: only cash and bank ledgers, and a bank line carries its instrument (cheque, NEFT …). */
  readonly isContra = this.type === VOUCHER_TYPE.contra;
  readonly instruments = INSTRUMENTS;
  readonly instrumentText = instrumentText;
  /** Receipt: line 1 is the Received in (cash / bank, in the header); the lines are credits with bill-wise allocation. */
  readonly isReceipt = this.type === VOUCHER_TYPE.receipt;
  /** Receipt or Payment: line 1 is the cash / bank header (Received in / Paid from); the lines take the other side, with bill-wise allocation. */
  readonly isCashBank = hasHeaderLine(this.type);
  /** Credit / Debit Note (page 21): line 1 is the party (with its bills), a reason; the lines take the other side. */
  readonly isNote = isNote(this.type);
  /** Receipt, Payment or a note: line 1 is the header and carries the total of the lines below it. */
  readonly isHeadered = hasFirstLine(this.type);
  readonly reasons = NOTE_REASONS;
  readonly againstText = againstText;
  reasonName(id: number | null | undefined): string { return NOTE_REASONS.find(r => r.id === id)?.name ?? '—'; }
  /** The side of the lines below the header: C on a Receipt, D on a Payment. */
  readonly lineSide: Side = bodySide(this.type);
  /** The words of a Receipt or a Payment. */
  readonly W = this.isNote
    ? (this.type === VOUCHER_TYPE.creditNote
      ? { head: 'Party (credited)', body: 'Debit to', total: 'Note total', prep: ' for ', sticky: 'Credited', side: 'credited',
          hint: 'Debit to: sales returns, discount, rate difference …', placeholder: 'Debit to: sales returns, discount…' }
      : { head: 'Party (debited)', body: 'Credit to', total: 'Note total', prep: ' for ', sticky: 'Debited', side: 'debited',
          hint: 'Credit to: purchase returns, discount received …', placeholder: 'Credit to: purchase returns…' })
    : this.isReceipt
    ? { head: 'Received in', body: 'Received from', total: 'Total received', prep: ' in ', sticky: 'Received', side: 'received in',
        hint: 'Received from: a party or income ledger', placeholder: 'Received from: party or income…' }
    : { head: 'Paid from', body: 'Paid to', total: 'Total paid', prep: ' from ', sticky: 'Paid', side: 'paid from',
        hint: 'Paid to: a party or expense ledger', placeholder: 'Paid to: party or expense…' };
  /** The key of a new voucher of this type (Tally's): F6 Receipt, F5 Payment, F7 Journal, F4 Contra. */
  readonly newKey: string = KEY_OF[this.type] ?? 'F7';
  readonly ALLOC = ALLOC;
  readonly ALLOC_NAMES = ALLOC_NAMES;
  readonly allocText = allocText;
  readonly allocTotals = allocTotals;
  readonly lineLabel = (n: number) => lineLabel(this.type, n);
  /** Receipt: the open bills of each bill-wise party at the branch (without this voucher's own allocations). */
  readonly bills = signal<ReadonlyMap<number, PartyOpenBillsDto>>(new Map());
  /** Receipt: the line whose bill-wise panel is open (-1 none). */
  readonly allocLine = signal(-1);
  readonly today = new Date();

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly rights = signal<FinanceRights>({ view: false, create: false, edit: false, delete: false });
  /** Books lock (ProjectDB 91): vouchers dated on or before it are closed. */
  readonly lockedUpTo = signal<string | null>(null);
  readonly canAdd = computed(() => !!this.rights().create);
  readonly canChange = computed(() => !!this.rights().edit);
  readonly canVoid = computed(() => !!this.rights().delete);
  readonly enabled = signal(true);
  readonly info = signal<VoucherNewDto | null>(null);
  readonly branches = signal<FinanceBranchDto[]>([]);
  readonly costCentres = signal<CostCentreDto[]>([]);
  readonly projects = signal<FinProjectDto[]>([]);
  /** Create on Finance Ledgers: Alt+C in the ledger box opens the Ledger form in a popup. */
  readonly canNewLedger = signal(false);
  /** Create on Finance › Recurring: Alt+R copies the voucher on screen to dates (page 21). */
  readonly canDuplicate = signal(false);
  readonly dupOpen = signal(false);
  /** The Alt+C popup, and the line it puts the new ledger on. */
  readonly ledgerAsk = signal<{ line: number; req: LedgerPopupRequest } | null>(null);
  /** Every active ledger, for the line picker. */
  readonly ledgers = signal<LedgerRowDto[]>([]);

  // ── list ──
  readonly rows = signal<VoucherRowDto[]>([]);
  readonly hasMore = signal(false);
  readonly listBusy = signal(false);
  readonly search = signal('');
  readonly period = signal<Period>('month');
  readonly range = signal({ from: ymd(new Date()), to: ymd(new Date()) });
  readonly showCancelled = signal(false);
  readonly cursor = signal(0);
  private searchTyped = new Subject<string>();
  readonly selectedRow = computed(() => this.rows()[this.cursor()] ?? null);

  // ── form ──
  readonly view = signal<'list' | 'form'>('list');
  readonly mode = signal<TransactionMode>('view');
  readonly form = signal<VoucherDto | null>(null);
  private original = signal('');
  private rev = signal(0);
  private editNext = false;
  private openKey: string | null | undefined = undefined;
  /** The line the cursor is on (the side panel shows its ledger). */
  readonly cur = signal(0);
  /** Lines whose narration box is open (Alt+L, or it has text). */
  readonly narrOpen = signal<ReadonlySet<number>>(new Set());
  /** Ledger balance at the branch, leaving out this voucher; Dr is plus. */
  readonly balances = signal<ReadonlyMap<number, number>>(new Map());
  readonly history = signal<FinanceAuditDto[] | null>(null);
  private historyChanges = new Map<number, HistoryChange[]>();
  readonly historyOf = (a: FinanceAuditDto) => this.historyChanges.get(a.auditId) ?? [];
  /** "Changed by … Reload to see the latest." */
  readonly conflict = signal('');
  readonly cancelAsk = signal(false);
  readonly cancelReason = signal('');
  private narrationAt = -1;

  // ── ledger picker ──
  readonly pickLine = signal(-1);
  readonly pickText = signal('');
  readonly pickCursor = signal(0);
  readonly pickMatches = computed(() => {
    const words = this.pickText().trim().toLowerCase().split(/\s+/).filter(Boolean);
    const line = this.pickLine();
    // Receipt / Payment: the header is cash or bank; the lines are anything else (cash to bank is a Contra)
    const party = this.form()?.lines[0]?.ledgerId;
    const all = this.isCashBank
      ? this.ledgers().filter(l => (line === 0) === (l.ledgerKind === 2 || l.ledgerKind === 3))
      // a note: the party is a customer / supplier; its lines are neither cash / bank nor the party
      : this.isNote
      ? this.ledgers().filter(l => line === 0 ? l.ledgerKind === 1 : l.ledgerKind !== 2 && l.ledgerKind !== 3 && l.ledgerId !== party)
      : this.ledgers();
    const hit = words.length
      ? all.filter(l => { const t = `${l.name} ${l.alias ?? ''} ${l.groupName}`.toLowerCase(); return words.every(w => t.includes(w)); })
      : all;
    return hit.slice(0, 40);
  });

  readonly editing = computed(() => this.mode() !== 'view');
  /** ?approval=12: a voucher (or a change of one) that waits for approval and is not in the books. */
  readonly waiting = signal<ApprovalRow | null>(null);
  readonly isNew = computed(() => (this.form()?.voucherId ?? 0) === 0 && !(this.waiting() && this.mode() === 'view'));
  /** Payment: what waits for approval already, per party on the lines. */
  private partyWaiting = signal<ReadonlyMap<number, ApprovalWaiting[]>>(new Map());
  readonly waitingNotes = computed(() => !this.editing() ? [] : [...new Map(this.lines().slice(1).map(l => [l.ledgerId, l.ledgerName ?? ''] as const))]
    .map(([id, name]) => waitingText(this.partyWaiting().get(id) ?? [], name)).filter(Boolean));
  readonly cancelled = computed(() => this.form()?.status === VOUCHER_STATUS.cancelled);
  /** A new array on every change (rev), so the totals and the panel follow each keystroke. */
  readonly lines = computed(() => { this.rev(); return [...(this.form()?.lines ?? [])]; });
  readonly sum = computed(() => totals(this.lines()));
  readonly dirty = computed(() => { this.rev(); const f = this.form(); return !!f && this.editing() && JSON.stringify(f) !== this.original(); });
  readonly series = computed<VoucherSeriesPickDto | null>(() => {
    this.rev();
    const f = this.form();
    return this.info()?.series.find(s => s.seriesId === f?.seriesId) ?? null;
  });
  readonly branchName = computed(() => {
    const f = this.form();
    const id = f?.locationId || this.info()?.locationId;
    return f?.locationName || this.branches().find(b => b.locationId === id)?.locationName || '';
  });
  /** The side panel: the ledger of the line the cursor is on. */
  readonly panel = computed(() => {
    this.rev();
    const ls = this.lines();
    const at = ls[this.cur()];
    // on an empty line: the nearest line above with a ledger
    const l = at?.ledgerId ? at : ls.slice(0, this.cur() + 1).reverse().find(x => x.ledgerId > 0) ?? ls.find(x => x.ledgerId > 0);
    if (!l || !l.ledgerId) return null;
    const bal = this.balances().get(l.ledgerId);
    const mine = round2(ls.filter(x => x.ledgerId === l.ledgerId).reduce((s, x) => s + (x.drCr === 'C' ? -1 : 1) * (+x.amount || 0), 0));
    const party = this.isHeadered ? this.bills().get(l.ledgerId) : undefined;
    const oldest = party?.bills.filter(b => b.refKind !== ALLOC.advance && overdueDays(b.dueDate, this.today) > 0)
      .sort((a, b) => ymd(a.dueDate).localeCompare(ymd(b.dueDate)))[0];
    return {
      line: ls.indexOf(l) + 1, label: lineLabel(this.type, ls.indexOf(l) + 1), name: l.ledgerName ?? '', balance: bal, mine, after: bal == null ? null : round2(bal + mine),
      overdue: party?.isBillWise ? +party.overdue : null, oldest: oldest ? `${oldest.refNo} · ${overdueDays(oldest.dueDate, this.today)} days` : null,
    };
  });
  /** Receipt / Payment: the Received in / Paid from ledger, before and after this voucher. */
  readonly receivedIn = computed(() => {
    this.rev();
    const h = this.isHeadered ? this.lines()[0] : null;
    if (!h?.ledgerId) return null;
    const bal = this.balances().get(h.ledgerId);
    const mine = (h.drCr === 'C' ? -1 : 1) * (+h.amount || 0);
    return { name: h.ledgerName ?? '', balance: bal, after: bal == null ? null : round2(bal + mine) };
  });
  /** Receipt / Payment: the lines below the header, with their index in the voucher. */
  readonly bodyLines = computed(() => this.lines().map((l, i) => ({ l, i })).filter(x => !this.isHeadered || x.i > 0));

  // ── toolbar ──
  readonly toolbarMode = computed<TransactionMode>(() => this.view() === 'list' ? 'view' : this.mode() === 'new' ? 'edit' : this.mode());
  readonly label = computed(() => this.view() === 'list' ? this.typeName : this.waiting() ? (this.form()?.voucherNo ? `Change of ${this.form()!.voucherNo}` : this.typeName) : this.isNew() ? `New ${this.typeName.toLowerCase()}` : this.form()?.voucherNo ?? this.typeName);
  readonly caption = computed(() => this.view() === 'list' ? 'Finance › Vouchers' : `Finance › Vouchers › ${this.typeName}`);
  /** The voucher on screen is in the locked period: read only. */
  readonly locked = computed(() => !!this.form() && !this.waiting() && !this.isNew() && this.mode() === 'view' && isLockedDay(this.form()!.voucherDate, this.lockedUpTo()));
  readonly canEdit = computed(() => this.view() === 'form' && this.waiting() ? this.canCorrect() : this.canChange() && (this.view() === 'list'
    ? !!this.selectedRow() && this.selectedRow()!.status !== VOUCHER_STATUS.cancelled && !isLockedDay(this.selectedRow()!.voucherDate, this.lockedUpTo())
    : this.mode() === 'view' && !!this.form() && !this.isNew() && !this.cancelled() && !this.locked()));
  /** What waits is corrected by the person who entered it. */
  private canCorrect(): boolean {
    const w = this.waiting();
    return !!w && this.mode() === 'view' && w.isMine && (w.state === APPROVAL_STATE.waiting || w.state === APPROVAL_STATE.sentBack) && (w.isChange ? this.canChange() : this.canAdd());
  }
  readonly canSave = computed(() => this.view() === 'form' && this.editing() && (this.isNew() ? this.canAdd() : this.canChange()));
  readonly canCancel = computed(() => {
    if (!this.canVoid()) return false;
    if (this.view() === 'list') { const r = this.selectedRow(); return !!r && r.status !== VOUCHER_STATUS.cancelled && !isLockedDay(r.voucherDate, this.lockedUpTo()); }
    return this.mode() === 'view' && !!this.form() && !this.waiting() && !this.isNew() && !this.cancelled() && !this.locked();
  });
  readonly position = computed(() => this.view() === 'list' || this.editing()
    ? { prev: null, next: null }
    : { prev: this.form()?.previousId ?? null, next: this.form()?.nextId ?? null });

  constructor() {
    this.searchTyped.pipe(debounceTime(250), takeUntilDestroyed(this.destroyRef)).subscribe(() => this.loadList());
    forkJoin({ me: this.api.me(), structure: this.api.getStructure(), info: softRefusal(this.api.newVoucher(this.type)) }).subscribe({
      next: r => {
        const key = RIGHT_OF[this.type];
        const rt = r.me.data?.[key];
        this.enabled.set(!!r.me.data?.enabled);
        this.lockedUpTo.set(r.me.data?.lockedUpTo ?? null);
        this.rights.set({ view: !!rt?.view, create: !!rt?.create, edit: !!rt?.edit, delete: !!rt?.delete });
        this.canNewLedger.set(!!r.me.data?.ledgers?.create);
        this.canDuplicate.set(!!r.me.data?.recurring?.create && !!rt?.create);
        if (!rt?.view) { this.error.set(`You do not have View on Finance › ${this.typeName}. Ask the owner to tick it in Users & Roles.`); this.loading.set(false); return; }
        this.branches.set(r.structure.data?.branches ?? []);
        this.costCentres.set((r.structure.data?.costCentres ?? []).filter(c => c.isActive));
        this.projects.set((r.structure.data?.projects ?? []).filter(p => p.isActive && p.status === 1));
        if (r.info.success && r.info.data) this.info.set(r.info.data);
        this.loading.set(false);
        this.loadLedgers();
        this.loadList();
        this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(p => {
          const key = p.get('open') ?? (Number(p.get('approval')) > 0 ? 'approval' + Number(p.get('approval')) : null);
          if (key !== this.openKey) { this.readFrom(p); this.openKey = key; this.openFromRoute(key); }
        });
      },
      error: () => { this.error.set('Could not load Finance. Please try again.'); this.loading.set(false); },
    });
  }

  // ── list ──

  private query(skip: number, take: number) {
    const { from, to } = periodRange(this.period(), new Date(), this.range());
    return { type: this.type, from: from || null, to: to || null, search: this.search().trim() || null, cancelled: this.showCancelled(), skip, take };
  }

  loadList(more = false): void {
    this.listBusy.set(true);
    this.api.listVouchers(this.query(more ? this.rows().length : 0, PAGE)).subscribe({
      next: r => {
        this.listBusy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the vouchers.', 'error'); return; }
        this.rows.set(more ? [...this.rows(), ...r.data.rows] : r.data.rows);
        this.hasMore.set(r.data.hasMore);
        if (!more) this.cursor.set(0);
      },
      error: () => { this.listBusy.set(false); this.toasts.flash('Could not load the vouchers.', 'error'); },
    });
  }

  onSearch(v: string): void { this.search.set(v); this.searchTyped.next(v); }
  setPeriod(p: Period): void { this.period.set(p); if (p !== 'range') this.loadList(); }
  setRange(part: 'from' | 'to', v: string): void { this.range.set({ ...this.range(), [part]: v }); if (this.range().from && this.range().to) this.loadList(); }
  toggleCancelled(): void { this.showCancelled.set(!this.showCancelled()); this.loadList(); }
  pick(i: number): void { this.cursor.set(i); }
  open(id: number | 'new' | null, replaceUrl = false): Promise<boolean> {
    return this.router.navigate([], { relativeTo: this.route, queryParams: { open: id, approval: null }, queryParamsHandling: 'merge', replaceUrl });
  }
  private openWaiting(id: number): Promise<boolean> {
    return this.router.navigate([], { relativeTo: this.route, queryParams: { open: null, approval: id, edit: null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  /** Every voucher of the filters, page by page (Excel and the list print). */
  private async allRows(): Promise<VoucherRowDto[]> {
    let rows: VoucherRowDto[] = [];
    for (let i = 0; i < 50; i++) {
      const r: ApiResponse<VoucherPageDto> = await firstValueFrom(this.api.listVouchers(this.query(rows.length, 1000)));
      if (!r.success || !r.data) throw new Error(r.message || 'Could not load the vouchers.');
      rows = rows.concat(r.data.rows);
      if (!r.data.hasMore || !r.data.rows.length) break;
    }
    return rows;
  }

  private filterText(): string {
    const { from, to } = periodRange(this.period(), new Date(), this.range());
    return [`${dmy(from)} to ${dmy(to)}`, this.search().trim() ? 'Find: ' + this.search().trim() : '', this.showCancelled() ? 'With cancelled' : ''].filter(Boolean).join(' · ');
  }

  async exportList(): Promise<void> {
    try {
      const rows = (await this.allRows()).map(r => ({
        date: dmy(r.voucherDate), number: r.voucherNo ?? '', ledgers: ledgersText(r).text + (ledgersText(r).more ? ` + ${ledgersText(r).more} more` : ''),
        reference: r.reference ?? '', amount: r.amount, narration: r.narration ?? '', status: r.status === VOUCHER_STATUS.cancelled ? 'Cancelled' : 'Saved',
      }));
      const d = ymd(new Date());
      await exportExcel({
        key: 'vouchers-' + this.type, title: this.typeName, filters: this.filterText(), companyName: '', rows, fileName: `${this.typeName}-${d}.xlsx`,
        columns: [
          { key: 'date', title: 'Date' }, { key: 'number', title: 'Number' }, { key: 'ledgers', title: 'Ledgers' }, { key: 'reference', title: 'Reference' },
          { key: 'amount', title: 'Amount', kind: 'money' }, { key: 'narration', title: 'Narration' }, { key: 'status', title: 'Status' },
        ],
      });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }

  // ── ledgers for the picker ──

  private async loadLedgers(): Promise<void> {
    let all: LedgerRowDto[] = [];
    let after: string | null = null;
    for (let i = 0; i < 20; i++) {
      const r: ApiResponse<LedgerPageDto> | null = await firstValueFrom(this.api.listLedgers({ take: 1000, afterName: after, filter: this.isContra ? 'bank' : null })).catch(() => null);
      if (!r?.success || !r.data) break;
      all = all.concat(r.data.rows);
      if (!r.data.hasMore || !r.data.rows.length) break;
      after = r.data.rows[r.data.rows.length - 1].name;
    }
    this.ledgers.set(all.filter(l => l.isActive));
    // a new receipt opened before the ledgers came: its Received in is filled now
    if (this.editing() && this.fillLastIn(this.form())) { this.touch(); this.loadBalance(this.form()!.lines[0].ledgerId); }
    // a new voucher from the ledger report: its ledger, now that the ledgers are here
    this.applyPrefill();
  }

  // ── form ──

  // ── opened from a report (the ledger report): ?open=12&edit=1 / ?open=new&ledger=28&date= / ?open=new&copy=12 / &cancel=1,
  //    with &back=<the report's URL>&backName=<ledger>: Esc, Save and Cancel go back there ──

  /** The report this voucher was opened from, and the ledger it is about. */
  readonly backTo = signal<{ url: string; name: string } | null>(null);
  private prefill: { ledgerId: number; date: string | null } | null = null;
  /** From a line of the bank statement (Bank Reconciliation): the amount, the side of the bank, and how it was paid. */
  private fromBank: { ledgerId: number; amount: number; side: Side; type: number | null; no: string | null; narration: string | null } | null = null;
  private copyOf = 0;
  private cancelNext = false;

  private readFrom(p: ParamMap): void {
    const back = p.get('back');
    // only a page of this app (a path, never another site)
    this.backTo.set(back && /^\/finance\//.test(back) ? { url: back, name: p.get('backName') || 'Report' } : null);
    const open = p.get('open') ?? p.get('approval');
    if (open && open !== 'new') {
      this.editNext = this.editNext || p.get('edit') === '1';
      this.cancelNext = p.get('cancel') === '1';
    }
    const ledger = Number(p.get('ledger')) || 0;
    const date = p.get('date');
    this.prefill = open === 'new' && ledger > 0 ? { ledgerId: ledger, date: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null } : null;
    const amount = Number(p.get('amount')) || 0, side = p.get('side');
    this.fromBank = this.prefill && amount > 0 && (side === 'D' || side === 'C')
      ? { ledgerId: ledger, amount: Math.round(amount * 100) / 100, side, type: Number(p.get('ins')) || null, no: p.get('insNo')?.slice(0, 30) || null, narration: p.get('narr')?.slice(0, 200) || null } : null;
    this.copyOf = open === 'new' ? Number(p.get('copy')) || 0 : 0;
  }

  /** Back to the report: the voucher saved there is marked; the one just looked at is selected again. */
  goBack(mark?: number | null): void {
    const b = this.backTo();
    if (!b) return;
    const url = this.router.parseUrl(b.url);
    const row = mark || this.form()?.voucherId || null;
    url.queryParams = { ...url.queryParams, mark: mark || null, row };
    if (!mark) delete url.queryParams['mark'];
    if (!row) delete url.queryParams['row'];
    this.router.navigateByUrl(url);
  }

  /** A new voucher from the report: the ledger goes where it belongs on this type. */
  private applyPrefill(): void {
    const f = this.form();
    const p = this.prefill;
    if (!f || !p || !this.isNew()) return;
    const r = this.ledgers().find(l => l.ledgerId === p.ledgerId);
    if (!r) return;
    this.prefill = null;
    const cashBank = r.ledgerKind === 2 || r.ledgerKind === 3;
    const at = this.isCashBank ? (cashBank ? 0 : 1) : this.isNote ? (r.ledgerKind === 1 ? 0 : 1) : 0;
    if (this.isHeadered && at === 1 && !f.lines[1]) return;
    if (this.isNote && cashBank) return;
    if (this.isContra && !cashBank) return;
    this.pickLedger(at, r);
    this.applyFromBank(f, at);
    // what the report filled is the starting point, not a change
    this.original.set(JSON.stringify(f));
  }

  private applyFromBank(f: VoucherDto, at: number): void {
    const b = this.fromBank;
    this.fromBank = null;
    if (!b || f.lines[at]?.ledgerId !== b.ledgerId) return;
    const bank = f.lines[at], other = f.lines[at === 0 ? 1 : 0];
    Object.assign(bank, { drCr: b.side, amount: b.amount, instrumentType: b.type, instrumentNo: b.no, instrumentDate: f.voucherDate });
    if (other) Object.assign(other, { drCr: b.side === 'D' ? 'C' : 'D', amount: b.amount });
    f.narration = b.narration;
    this.touch();
    if (other) this.focusLine(at === 0 ? 1 : 0, 'ledger');
  }

  /** Duplicate (Alt+2 on the report): the lines of a saved voucher as a new one; no bills, no number. */
  private applyCopy(id: number): void {
    this.api.getVoucher(id, this.type).subscribe(r => {
      const f = this.form();
      if (!r.success || !r.data || !f || !this.isNew()) return;
      f.reference = r.data.reference ?? null;
      f.narration = r.data.narration ?? null;
      f.noteReason = r.data.noteReason ?? null;
      f.lines = (r.data.lines ?? []).map((l, i) => ({ ...l, lineNum: i + 1, amount: +l.amount, allocations: [], isBillWise: null,
        instrumentNo: null, instrumentDate: null, drawnOn: null }));
      this.original.set('');
      this.touch();
      this.loadBalances();
      this.focusLine(this.isHeadered ? 1 : 0, 'amount');
    });
  }

  private openFromRoute(id: string | null): void {
    this.conflict.set('');
    this.cancelAsk.set(false);
    this.history.set(null);
    this.waiting.set(null);
    if (!id) { this.view.set('list'); this.form.set(null); this.mode.set('view'); return; }
    this.view.set('form');
    if (id === 'new') {
      this.startNew();
      if (this.prefill?.date && this.form()) { this.dateChanged(this.prefill.date); this.original.set(JSON.stringify(this.form())); }
      if (this.copyOf) { this.applyCopy(this.copyOf); this.copyOf = 0; }
      else this.applyPrefill();
      return;
    }
    if (id.startsWith('approval')) this.loadWaiting(Number(id.slice(8)), this.editNext);
    else this.loadVoucher(Number(id), this.editNext && this.canChange());
    this.editNext = false;
  }

  /** What waits for approval, as it was typed; the person who entered it can correct it. */
  private loadWaiting(id: number, edit = false): void {
    this.busy.set(true);
    this.api.approval('R', id).subscribe({
      next: r => {
        this.busy.set(false);
        const row = r.data?.row, v = r.data?.voucher as VoucherDto | undefined;
        if (!r.success || !row || !v || row.voucherTypeId !== this.type || row.state === APPROVAL_STATE.withdrawn) { this.toasts.flash(r.message || 'Not found.', 'error'); this.open(null, true); return; }
        // approved in the meantime: it is in the books
        if (row.state === APPROVAL_STATE.approved) { if (row.voucherId) this.open(row.voucherId, true); else this.open(null, true); return; }
        v.voucherDate = ymd(v.voucherDate);
        v.lines = (v.lines ?? []).map(l => ({ ...l, amount: +l.amount, instrumentDate: l.instrumentDate ? ymd(l.instrumentDate) : null, allocations: (l.allocations ?? []).map(a => ({ ...a, amount: +a.amount })) }));
        v.approvalId = row.id;
        v.approvalVersion = row.version;
        this.waiting.set(row);
        this.mode.set('view');
        this.setForm(v, edit && this.canCorrect() ? 'edit' : 'view');
        if (v.voucherId) this.loadHistory(v.voucherId); else this.history.set([]);
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not open the voucher.', 'error'); },
    });
  }
  /** Payment: is another one for this party waiting already? */
  private askWaiting(ledgerId: number): void {
    if (this.type !== VOUCHER_TYPE.payment || !ledgerId) return;
    this.api.approvalsWaiting(this.type, ledgerId, this.waiting()?.id ?? 0).subscribe({ next: r => this.partyWaiting.set(new Map([...this.partyWaiting(), [ledgerId, r.success && r.data ? r.data : []]])), error: () => undefined });
  }

  private loadVoucher(id: number, edit = false): void {
    this.busy.set(true);
    this.api.getVoucher(id, this.type).subscribe({
      next: r => {
        this.busy.set(false);
        // a Debit Note with items is a purchase return: it opens on its own page
        if (!r.success && /is a purchase return/.test(r.message ?? '')) { this.router.navigate(['/finance/vouchers/purchase-return'], { queryParams: { open: id }, replaceUrl: true }); return; }
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Voucher not found.', 'error'); this.open(null); return; }
        const v = r.data;
        v.voucherDate = ymd(v.voucherDate);
        v.lines = (v.lines ?? []).map(l => ({ ...l, amount: +l.amount, allocations: (l.allocations ?? []).map(a => ({ ...a, amount: +a.amount })) }));
        this.setForm(v, edit && v.status !== VOUCHER_STATUS.cancelled ? 'edit' : 'view');
        const at = this.rows().findIndex(x => x.voucherId === id);
        if (at >= 0) this.cursor.set(at);
        this.loadHistory(id);
        if (this.cancelNext) { this.cancelNext = false; setTimeout(() => this.askCancel(), 100); }
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not open the voucher.', 'error'); },
    });
  }

  private setForm(v: VoucherDto, mode: TransactionMode): void {
    this.form.set(v);
    this.original.set(JSON.stringify(v));
    this.mode.set(mode);
    this.cur.set(0);
    this.narrOpen.set(new Set(v.lines.map((l, i) => l.lineNarration ? i : -1).filter(i => i >= 0)));
    this.allocLine.set(-1);
    this.rev.update(x => x + 1);
    this.loadBalances();
    if (this.isCashBank) { this.bills.set(new Map()); v.lines.slice(1).filter(l => l.ledgerId && (l.isBillWise || l.ledgerKind === 1)).forEach(l => this.loadBills(l.ledgerId)); }
    if (this.isNote) { this.bills.set(new Map()); if (v.lines[0]?.ledgerId) this.loadBills(v.lines[0].ledgerId); }
    if (mode !== 'view') this.partiesWaiting();
    if (mode !== 'view') this.focusLine(this.isHeadered && v.lines[0]?.ledgerId ? 1 : 0, this.isHeadered ? 'ledger' : 'side');
  }
  private partiesWaiting(): void { new Set(this.form()?.lines.slice(1).map(l => l.ledgerId)).forEach(id => this.askWaiting(id)); }

  private startNew(): void {
    const info = this.info();
    if (!info || !info.series.length) {
      this.toasts.flash(`No ${this.typeName} series at this branch. Add one in Finance Settings › Numbering.`, 'error');
      this.open(null, true);
      return;
    }
    const v: VoucherDto = {
      voucherId: 0, version: null, voucherTypeId: this.type, seriesId: info.seriesId ?? info.series[0].seriesId, locationId: info.locationId,
      voucherNo: null, manualNo: null, voucherDate: ymd(info.voucherDate), reference: null, narration: null, amount: 0, status: VOUCHER_STATUS.saved,
      noteReason: null,
      lines: this.isHeadered ? [blankLine(1, this.lineSide === 'C' ? 'D' : 'C'), blankLine(2, this.lineSide)] : [blankLine(1, 'D'), blankLine(2, 'C')],
    };
    // Receipt / Payment: the cash / bank last used at this branch comes first
    this.fillLastIn(v);
    this.setForm(v, 'new');
    this.history.set([]);
  }

  touch(): void { const f = this.form(); if (f && this.isHeadered && this.editing()) withHeaderTotal(f); this.rev.update(x => x + 1); }
  setReason(id: number | null): void { const f = this.form(); if (f) { f.noteReason = id ? Number(id) : null; this.touch(); } }
  /** The cash / bank last used, per type and branch (a Receipt's and a Payment's apart). */
  private lastInKey(loc: number): string { return this.isReceipt ? `fin.receipt.in.${loc}` : `fin.payment.from.${loc}`; }
  /** A new receipt / payment starts with the cash / bank last used at its branch (once the ledgers are there). */
  private fillLastIn(v: VoucherDto | null): boolean {
    if (!this.isCashBank || !v || v.voucherId || v.lines[0]?.ledgerId) return false;
    const last = this.ledgers().find(l => l.ledgerId === Number(localStorage.getItem(this.lastInKey(v.locationId))) && (l.ledgerKind === 2 || l.ledgerKind === 3));
    if (!last) return false;
    Object.assign(v.lines[0], { ledgerId: last.ledgerId, ledgerName: last.name, groupName: last.groupName, trackBy: last.trackBy ?? 0, ledgerKind: last.ledgerKind });
    return true;
  }

  /** The date changed on a new voucher: the next number of that period (the FY or month the series restarts on). */
  dateChanged(v: string): void {
    const f = this.form();
    if (!f) return;
    f.voucherDate = v;
    this.touch();
    if (!this.isNew() || !v) return;
    this.api.newVoucher(this.type, v).subscribe(r => { if (r.success && r.data) { const n = this.info()?.narrations; this.info.set({ ...r.data, narrations: n?.length ? n : r.data.narrations }); this.touch(); } });
  }

  setSeries(id: number): void { const f = this.form(); if (f) { f.seriesId = Number(id); f.manualNo = null; this.touch(); } }

  // ── lines ──

  focusOn(i: number): void { this.cur.set(i); }

  setSide(i: number, s: Side): void {
    const f = this.form();
    if (!f || !this.editing()) return;
    f.lines[i].drCr = s;
    this.touch();
  }

  /** In the Dr / Cr box: D, Dr, By → debit; C, Cr, To → credit; Space switches. */
  sideKey(i: number, e: KeyboardEvent): void {
    if (e.ctrlKey || e.altKey || e.metaKey || e.key.length !== 1) return;
    e.preventDefault();
    const l = this.form()?.lines[i];
    if (!l) return;
    const s = e.key === ' ' ? (l.drCr === 'D' ? 'C' : 'D') : sideOf(e.key);
    if (s) { this.setSide(i, s); if (e.key !== ' ') this.focusLine(i, 'ledger'); }
  }

  /** Typing in the Debit box makes the line a debit; in the Credit box a credit. */
  setAmount(i: number, side: Side, v: number | string | null): void {
    const f = this.form();
    if (!f || !this.editing()) return;
    const l = f.lines[i];
    l.drCr = this.isHeadered ? this.lineSide : side;
    l.amount = v === null || v === '' ? 0 : +v;
    this.touch();
  }

  amountOf(l: VoucherLineDto, side: Side): number | null { return l.drCr === side && (+l.amount || 0) ? +l.amount : null; }

  /** Enter in the amount: the next line, or a new line offered with the difference, or the Narration when balanced. */
  amountEnter(i: number, e: Event): void {
    e.preventDefault();
    const f = this.form();
    if (!f) return;
    // Receipt / Payment: a bill-wise party's amount opens its bills
    if (this.isCashBank && this.isBillWise(f.lines[i]) && (+f.lines[i].amount || 0) > 0) { this.openAlloc(i); return; }
    if (i < f.lines.length - 1) { this.focusLine(i + 1, 'ledger'); return; }
    if (!this.isHeadered && this.sum().diff === 0 && f.lines.filter(lineUsed).length >= 2) { this.focusNarration(); return; }
    this.addLine();
  }

  addLine(): void {
    const f = this.form();
    if (!f || !this.editing()) return;
    if (f.lines.length >= MAX_LINES) { this.toasts.flash(`A voucher has at most ${MAX_LINES} lines.`, 'error'); return; }
    f.lines = [...f.lines, this.isHeadered ? blankLine(f.lines.length + 1, this.lineSide) : offeredLine(f.lines.filter(lineUsed))];
    f.lines.forEach((l, n) => l.lineNum = n + 1);
    this.touch();
    this.focusLine(f.lines.length - 1, 'ledger');
  }

  removeLine(i: number): void {
    const f = this.form();
    if (!f || !this.editing()) return;
    if (this.isHeadered && i === 0) return;
    f.lines = f.lines.filter((_, n) => n !== i);
    if (f.lines.length < 2) f.lines.push(this.isHeadered ? blankLine(2, this.lineSide) : offeredLine(f.lines));
    if (this.allocLine() === i) this.allocLine.set(-1);
    f.lines.forEach((l, n) => l.lineNum = n + 1);
    this.narrOpen.set(new Set(f.lines.map((l, n) => l.lineNarration ? n : -1).filter(n => n >= 0)));
    this.cur.set(Math.min(this.cur(), f.lines.length - 1));
    this.touch();
  }

  /** Alt+L: the narration box of the line the cursor is on. */
  openLineNarration(i = this.cur()): void {
    if (!this.editing() || !this.form()?.lines[i]) return;
    this.narrOpen.set(new Set([...this.narrOpen(), i]));
    this.touch();
    setTimeout(() => (this.host.nativeElement.querySelector(`[name="ln${i}"]`) as HTMLElement | null)?.focus());
  }
  narrShown(i: number): boolean { this.rev(); return this.narrOpen().has(i) || !!this.form()?.lines[i]?.lineNarration; }

  /** Cost centre (TrackBy 1) or project (TrackBy 2) choices of the voucher's branch. */
  trackOptions(l: VoucherLineDto): { id: number; name: string }[] {
    const loc = this.form()?.locationId;
    if (l.trackBy === 1) return this.costCentres().filter(c => c.locationId === loc).map(c => ({ id: c.costCentreId, name: c.name }));
    if (l.trackBy === 2) return this.projects().filter(p => p.locationId === loc).map(p => ({ id: p.finProjectId, name: p.name }));
    return [];
  }
  trackValue(l: VoucherLineDto): number | null { return l.trackBy === 1 ? l.costCentreId ?? null : l.trackBy === 2 ? l.finProjectId ?? null : null; }
  setTrack(i: number, id: number | null): void {
    const f = this.form();
    if (!f) return;
    const l = f.lines[i];
    const v = id ? Number(id) : null;
    if (l.trackBy === 1) { l.costCentreId = v; l.costCentreName = this.costCentres().find(c => c.costCentreId === v)?.name ?? null; }
    if (l.trackBy === 2) { l.finProjectId = v; l.projectName = this.projects().find(p => p.finProjectId === v)?.name ?? null; }
    this.touch();
  }
  trackText(l: VoucherLineDto): string { return l.trackBy === 1 ? l.costCentreName ?? '' : l.trackBy === 2 ? l.projectName ?? '' : ''; }

  // ── ledger picker (type any part of the name, alias or group; ↑ ↓ Enter picks; Esc closes) ──

  ledgerFocus(i: number, e: FocusEvent): void {
    this.cur.set(i);
    // the list opens at once on an empty line; on a chosen ledger when typing or ↓
    this.pickLine.set(this.form()?.lines[i]?.ledgerId ? -1 : i);
    this.pickText.set('');
    this.pickCursor.set(0);
    (e.target as HTMLInputElement).select();
  }
  ledgerTyped(i: number, v: string): void { this.pickLine.set(i); this.pickText.set(v); this.pickCursor.set(0); }
  ledgerBlur(i: number, input: HTMLInputElement): void {
    setTimeout(() => {
      if (this.pickLine() === i) this.pickLine.set(-1);
      input.value = this.form()?.lines[i]?.ledgerName ?? '';
    }, 150);
  }
  ledgerKey(i: number, e: KeyboardEvent): void {
    const list = this.pickMatches();
    if (isCreateKey(e)) { e.preventDefault(); e.stopPropagation(); this.openCreate(i); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (this.pickLine() !== i) { this.pickLine.set(i); return; }
      const n = list.length;
      if (n) this.pickCursor.set((this.pickCursor() + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
      setTimeout(() => (this.host.nativeElement.querySelector('.lp-list .on') as HTMLElement | null)?.scrollIntoView({ block: 'nearest' }));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const l = this.form()?.lines[i];
      // Enter on an empty last line: the lines are done, go to the Narration
      if (l && !l.ledgerId && !this.pickText().trim() && i === (this.form()!.lines.length - 1) && this.form()!.lines.filter(lineUsed).length >= 2) {
        this.pickLine.set(-1);
        if (this.isNote && this.isBillWise(this.form()!.lines[0]) && !(this.form()!.lines[0].allocations?.length)) { this.openAlloc(0); return; }
        this.focusNarration(); return;
      }
      const hit = this.pickLine() === i ? list[this.pickCursor()] : null;
      if (hit) this.pickLedger(i, hit);
      else if (this.pickLine() === i && this.pickText().trim() && this.canNewLedger()) this.openCreate(i);
      else if (l?.ledgerId) this.focusLine(i, 'amount');
    } else if (e.key === 'Escape' && this.pickLine() === i) {
      e.preventDefault();
      e.stopPropagation();
      this.pickLine.set(-1);
    }
  }
  pickLedger(i: number, r: LedgerRowDto): void {
    const f = this.form();
    if (!f) return;
    const l = f.lines[i];
    l.ledgerId = r.ledgerId;
    l.ledgerName = r.name;
    l.groupName = r.groupName;
    l.trackBy = r.trackBy ?? 0;
    l.ledgerKind = r.ledgerKind ?? null;
    // the instrument stays only on a bank line
    if (l.ledgerKind !== 2) { l.instrumentType = null; l.instrumentNo = null; l.instrumentDate = null; l.drawnOn = null; }
    // another party: its allocations go
    l.allocations = [];
    l.isBillWise = null;
    if (this.isCashBank && i === 0) localStorage.setItem(this.lastInKey(f.locationId), String(r.ledgerId));
    if (this.isCashBank && i > 0 && r.ledgerKind === 1) this.loadBills(r.ledgerId);
    if (this.isNote && i === 0) this.loadBills(r.ledgerId);
    if (i > 0) this.askWaiting(r.ledgerId);
    l.costCentreId = null; l.costCentreName = null; l.finProjectId = null; l.projectName = null;
    // the branch's default cost centre / project is offered
    const opts = this.trackOptions(l);
    if (l.trackBy === 1) { const d = this.costCentres().find(c => c.locationId === f.locationId && c.isDefault); if (d) this.setTrack(i, d.costCentreId); }
    if (l.trackBy === 2 && opts.length === 1) this.setTrack(i, opts[0].id);
    this.pickLine.set(-1);
    this.pickText.set('');
    this.touch();
    this.loadBalance(r.ledgerId);
    // Receipt / Payment line 1 has no amount box: a bank goes on to its mode, cash to the first party line
    if (this.isCashBank && i === 0) {
      if (l.ledgerKind === 2) this.focusField('insType0');
      else if (f.lines.length > 1) this.focusLine(1, 'ledger');
      else this.addLine();
      return;
    }
    // a note's party goes on to the reason
    if (this.isNote && i === 0) { this.focusField('noteReason'); return; }
    this.focusLine(i, l.trackBy ? 'track' : 'amount');
  }

  /** "CHQ", "NEFT" … for the Receipt / Payment list. */
  insShort(type: number | null | undefined): string { return type === 1 ? 'CHQ' : (INSTRUMENTS.find(x => x.id === type)?.name ?? '').toUpperCase(); }

  /** "CHEQUE" and "000231 · 20-12-2026" of a saved bank line. */
  insName(l: VoucherLineDto): string { return (INSTRUMENTS.find(x => x.id === l.instrumentType)?.name ?? 'Other').toUpperCase(); }
  insRest(l: VoucherLineDto): string { return [l.instrumentNo ?? '', l.instrumentDate ? dmy(l.instrumentDate) : ''].filter(Boolean).join(' · '); }

  /** The instrument of a bank line (Contra): typing a number or a type fills the date with the voucher date. */
  setInstrument(i: number, patch: Partial<VoucherLineDto>): void {
    const f = this.form();
    const l = f?.lines[i];
    if (!f || !l) return;
    Object.assign(l, patch);
    if ((l.instrumentType || (l.instrumentNo ?? '').trim()) && !l.instrumentDate) l.instrumentDate = f.voucherDate;
    this.touch();
  }

  // ── Alt+C: a new ledger in a popup; the voucher stays as it is behind it ──

  openCreate(i: number): void {
    if (!this.editing()) return;
    if (!this.canNewLedger()) { this.toasts.flash('You cannot create ledgers. Ask the owner to tick Create on Finance Ledgers in Users & Roles.', 'error'); return; }
    const typed = this.pickLine() === i ? this.pickText().trim() : '';
    this.pickLine.set(-1);
    this.cur.set(i);
    this.ledgerAsk.set({ line: i, req: { name: typed, from: `${this.typeName} · ${lineLabel(this.type, i + 1).toLowerCase()}`, bank: this.isContra || (this.isCashBank && i === 0) } });
  }
  onLedgerCreated(r: LedgerRowDto): void {
    const at = this.ledgerAsk()?.line ?? this.cur();
    this.ledgerAsk.set(null);
    const cashBank = r.ledgerKind === 2 || r.ledgerKind === 3;
    if (this.isNote && ((at === 0 && r.ledgerKind !== 1) || (at > 0 && cashBank))) {
      this.toasts.flash(at === 0 ? `${r.name} is saved, but the party of a note is a customer or supplier ledger.` : `${r.name} is saved. A cash or bank ledger goes on a Receipt or Payment, not on a note.`, 'error');
      this.ledgers.set([...this.ledgers().filter(l => l.ledgerId !== r.ledgerId), r].sort((a, b) => a.name.localeCompare(b.name)));
      this.focusLine(at, 'ledger');
      return;
    }
    if ((this.isContra || (this.isCashBank && at === 0)) && !cashBank) {
      this.toasts.flash(`${r.name} is saved, but ${this.isContra ? 'Contra takes' : this.W.head + ' takes'} only cash and bank ledgers.`, 'error');
      if (this.isCashBank) this.ledgers.set([...this.ledgers().filter(l => l.ledgerId !== r.ledgerId), r].sort((a, b) => a.name.localeCompare(b.name)));
      this.focusLine(at, 'ledger');
      return;
    }
    if (this.isCashBank && at > 0 && cashBank) {
      this.toasts.flash(`${r.name} is saved. A cash or bank ledger goes on a Contra, not on a ${this.typeName.toLowerCase()} line.`, 'error');
      this.ledgers.set([...this.ledgers().filter(l => l.ledgerId !== r.ledgerId), r].sort((a, b) => a.name.localeCompare(b.name)));
      this.focusLine(at, 'ledger');
      return;
    }
    this.ledgers.set([...this.ledgers().filter(l => l.ledgerId !== r.ledgerId), r].sort((a, b) => a.name.localeCompare(b.name)));
    if (this.form()?.lines[at]) this.pickLedger(at, r);
  }
  onLedgerClosed(): void {
    const at = this.ledgerAsk()?.line ?? this.cur();
    this.ledgerAsk.set(null);
    this.focusLine(at, 'ledger');
  }

  // ── Receipt / Payment: bill-wise allocation (Enter after the amount or Alt+B opens the party's bills) ──

  private loadBills(ledgerId: number): void {
    const vid = this.form()?.voucherId || null;
    this.api.openBills(this.type, ledgerId, vid).subscribe(r => {
      if (!r.success || !r.data) return;
      const m = new Map(this.bills());
      m.set(ledgerId, { ...r.data, overdue: +r.data.overdue, bills: r.data.bills.map(b => ({ ...b, original: +b.original, pending: +b.pending })) });
      this.bills.set(m);
      this.touch();
    });
  }
  isBillWise(l: VoucherLineDto | undefined): boolean { return !!l?.ledgerId && (!!this.bills().get(l.ledgerId)?.isBillWise || !!l.isBillWise); }
  /** The bills shown in the panel: the open ones, plus any this line settles that are no longer listed. */
  billsOf(l: VoucherLineDto): OpenBillDto[] { this.rev(); return this.bills().get(l.ledgerId)?.bills ?? []; }
  allocFor(l: VoucherLineDto, b: OpenBillDto): BillAllocationDto | undefined { return allocOf(l, b); }
  /** Allocations that are not a listed bill: New ref, Advance, On account (and an Against whose bill is not listed). */
  extraAllocs(l: VoucherLineDto): BillAllocationDto[] {
    this.rev();
    const bills = this.billsOf(l);
    return (l.allocations ?? []).filter(a => a.allocType !== ALLOC.against || !bills.some(b => allocOf({ allocations: [a] }, b)));
  }
  overdueDays(due: string | null | undefined): number { return overdueDays(due, this.today); }

  openAlloc(i = this.cur()): void {
    if (this.isNote) i = 0;
    const l2 = this.form()?.lines[i];
    if (!this.isHeadered || !l2 || (this.isCashBank && i === 0)) return;
    if (this.isNote && !(+l2.amount > 0)) { this.toasts.flash('Enter the lines first: the note total is settled against the bills.'); return; }
    if (!this.isBillWise(l2)) { if (l2.ledgerId) this.toasts.flash(`${l2.ledgerName} is not bill-wise: the amount posts on account.`); return; }
    this.allocLine.set(i);
    this.cur.set(i);
    setTimeout(() => (this.host.nativeElement.querySelector('.alloc input, .alloc button.tk') as HTMLElement | null)?.focus());
  }
  closeAlloc(): void {
    const i = this.allocLine();
    if (i < 0) return;
    this.allocLine.set(-1);
    const f = this.form();
    if (!f) return;
    if (this.isNote) { this.focusNarration(); return; }
    if (i < f.lines.length - 1) this.focusLine(i + 1, 'ledger'); else this.addLine();
  }
  /** Tick a bill; a ticked bill's amount box takes the focus, so Enter then puts the rest on account. */
  toggleBill(i: number, b: OpenBillDto, e?: Event): void {
    const l = this.form()?.lines[i];
    if (!l || !this.editing()) return;
    toggleBill(l, b);
    this.touch();
    const row = (e?.target as HTMLElement | null)?.closest('tr');
    if (row) setTimeout(() => (row.querySelector('input') as HTMLInputElement | null)?.select());
  }
  setAllocAmount(i: number, a: BillAllocationDto, v: number | string | null, pending?: number, box?: HTMLInputElement): void {
    if (!this.editing()) return;
    let n = v === null || v === '' ? 0 : round2(+v);
    if (pending != null && n > pending) {
      this.toasts.flash(`${a.refNo ?? 'This bill'} has ${money(pending)} pending. You typed ${money(n)}.`, 'error');
      n = pending;
      // the box keeps what was typed when the bound amount does not change: show the cut amount
      if (box) setTimeout(() => (box.value = String(n)));
    }
    a.amount = n;
    this.touch();
  }
  setAllocRef(a: BillAllocationDto, patch: Partial<BillAllocationDto>): void { Object.assign(a, patch); this.touch(); }
  /** + New ref / Advance / On account: the amount is what is left of the line. */
  addAlloc(i: number, type: number): void {
    const l = this.form()?.lines[i];
    if (!l || !this.editing()) return;
    if (type === ALLOC.onAccount) { const had = (l.allocations ?? []).find(a => a.allocType === ALLOC.onAccount); if (had) { had.amount = round2(had.amount + Math.max(0, allocTotals(l).left)); this.touch(); return; } }
    const left = Math.max(0, allocTotals(l).left);
    const due = type === ALLOC.newRef ? this.dueOf(l) : null;
    l.allocations = [...(l.allocations ?? []), { allocType: type, amount: left, refNo: null, dueDate: due }];
    this.touch();
    setTimeout(() => (this.host.nativeElement.querySelector('.alloc .x-row:last-of-type input') as HTMLElement | null)?.focus());
  }
  removeAlloc(i: number, a: BillAllocationDto): void {
    const l = this.form()?.lines[i];
    if (!l || !this.editing()) return;
    l.allocations = (l.allocations ?? []).filter(x => x !== a);
    this.touch();
  }
  /** Enter in the panel: what is left goes on account; with nothing left the panel closes. */
  allocEnter(i: number, e: Event): void {
    e.preventDefault();
    const l = this.form()?.lines[i];
    if (!l) return;
    if (allocTotals(l).left > 0) { this.addAlloc(i, ALLOC.onAccount); return; }
    if (allocTotals(l).left === 0) this.closeAlloc();
  }
  /** ↑ ↓ in the bill-wise box go to the bill above or below: from an amount to its amount (its tick when not settled), from a tick to its tick. */
  allocMove(e: KeyboardEvent): void {
    if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    const at = e.target as HTMLElement, row = at.closest('tr');
    if (!row || at.matches('input[type=date]')) return;      // a date keeps its own ↑ ↓
    e.preventDefault();
    const next = e.key === 'ArrowUp' ? row.previousElementSibling : row.nextElementSibling;
    const tick = next?.querySelector<HTMLElement>('.tk'), amount = next?.querySelector<HTMLInputElement>('input[type=number]');
    const to = at.matches('.tk') ? tick ?? amount : amount ?? tick;
    to?.focus();
    if (to instanceof HTMLInputElement) to.select();
  }
  private dueOf(l: VoucherLineDto): string {
    const d = new Date((this.form()?.voucherDate || ymd(new Date())) + 'T00:00:00');
    d.setDate(d.getDate() + (this.bills().get(l.ledgerId)?.creditDays ?? 0));
    return ymd(d);
  }

  // ── balances ──

  private loadBalances(): void {
    this.balances.set(new Map());
    const ids = [...new Set((this.form()?.lines ?? []).map(l => l.ledgerId).filter(id => id > 0))];
    ids.forEach(id => this.loadBalance(id));
  }
  private loadBalance(id: number): void {
    const vid = this.form()?.voucherId || null;
    this.api.ledgerBalance(id, vid).subscribe(r => {
      if (!r.success || !r.data) return;
      const m = new Map(this.balances());
      m.set(id, +r.data.balance);
      this.balances.set(m);
    });
  }
  balanceOf(id: number): number | null { const b = this.balances().get(id); return b == null ? null : b; }

  // ── narration (↑ in an empty box recalls the last ones) ──

  narrationKey(e: KeyboardEvent): void {
    const f = this.form();
    const recent = this.info()?.narrations ?? [];
    if (!f || !this.editing() || !recent.length) return;
    if (e.key === 'ArrowUp' && (!f.narration || this.narrationAt >= 0)) {
      e.preventDefault();
      this.narrationAt = (this.narrationAt + 1) % recent.length;
      f.narration = recent[this.narrationAt];
      this.touch();
    } else if (e.key.length === 1 || e.key === 'Backspace') this.narrationAt = -1;
  }
  useNarration(t: string): void { const f = this.form(); if (f && this.editing()) { f.narration = t; this.touch(); this.focusNarration(); } }

  // ── toolbar actions ──

  async onNew(): Promise<void> {
    if (!this.canAdd() || !(await this.confirmLeave())) return;
    if (this.view() === 'form' && this.isNew()) { this.startNew(); return; }
    this.open('new');
  }

  onEdit(): void {
    if (this.waiting() ? !this.canCorrect() : !this.canChange()) return;
    if (this.view() === 'list') {
      const r = this.selectedRow();
      if (r && r.status !== VOUCHER_STATUS.cancelled) { this.editNext = true; this.open(r.voucherId); }
      return;
    }
    const f = this.form();
    if (f && !this.cancelled()) { this.mode.set('edit'); this.original.set(JSON.stringify(f)); this.partiesWaiting(); this.focusLine(0, 'ledger'); }
  }

  async onDiscard(): Promise<void> {
    this.conflict.set('');
    if (this.backTo()) { if ((await this.confirmLeave())) this.goBack(); return; }
    if (!(await this.confirmLeave())) return;
    if (this.mode() === 'new') { this.open(null); return; }
    const o = this.original();
    if (o) this.setForm(JSON.parse(o), 'view');
  }

  onSave(): void {
    const f = this.form();
    if (!f || !this.canSave() || this.busy()) return;
    if (!this.enabled()) { this.toasts.flash('Finance is not switched on for this tenant yet.', 'error'); return; }
    if (this.isNew() && this.series()?.method === 3 && !(f.manualNo ?? '').trim()) { this.toasts.flash('Enter the voucher number: this series is numbered by hand.', 'error'); this.focusField('manualNo'); return; }
    if (isLockedDay(f.voucherDate, this.lockedUpTo())) { this.toasts.flash(lockedMessage(this.lockedUpTo()!), 'error'); this.focusField('voucherDate'); return; }
    const p = voucherProblem(f);
    if (p) { this.toasts.flash(p.text, 'error'); if (p.line) this.focusLine(p.line - 1, 'ledger'); return; }
    this.busy.set(true);
    this.conflict.set('');
    this.api.saveVoucher(toSave(f)).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) {
          const m = r.message || 'Not saved.';
          if (/^Changed by /.test(m)) this.conflict.set(m);
          this.toasts.flash(m, 'error');
          return;
        }
        this.toasts.flash(r.message || `${r.data.voucherNo} saved.`);
        const id = r.data.voucherId, waits = r.data.approvalId;
        if (waits) {
          // not in the books: no number, nothing posted
          this.original.set(JSON.stringify(this.form()));
          if (this.backTo()) { this.goBack(); return; }
          this.partyWaiting.set(new Map());
          if (this.waiting()?.id === waits) this.loadWaiting(waits); else this.openWaiting(waits);
          return;
        }
        if (this.backTo()) { this.original.set(JSON.stringify(this.form())); this.goBack(id); return; }
        this.loadList();
        this.refreshInfo();
        if (f.voucherId === id) this.loadVoucher(id);
        else this.open(id, true);
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not saved.', 'error'); },
    });
  }

  /** Reload after a conflict: the latest copy, ready to change again. */
  reload(): void {
    const id = this.form()?.voucherId;
    this.conflict.set('');
    const w = this.waiting();
    if (w) this.loadWaiting(w.id, true);
    else if (id) this.loadVoucher(id, true);
  }

  private refreshInfo(): void {
    this.api.newVoucher(this.type).subscribe(r => { if (r.success && r.data) this.info.set(r.data); });
  }

  /** Cancel (Alt+D): asks for the reason. The number is kept; the amounts no longer count. */
  onCancelDoc(): void {
    if (!this.canCancel()) return;
    if (this.view() === 'list') {
      const r = this.selectedRow();
      if (!r) return;
      this.open(r.voucherId).then(() => setTimeout(() => this.askCancel(), 300));
      return;
    }
    this.askCancel();
  }
  private askCancel(): void {
    if (!this.canCancel()) return;
    this.cancelReason.set('');
    this.cancelAsk.set(true);
    setTimeout(() => (this.host.nativeElement.querySelector('[name="cancelReason"]') as HTMLElement | null)?.focus());
  }
  confirmCancel(): void {
    const f = this.form();
    const reason = this.cancelReason().trim();
    if (!f || this.busy()) return;
    if (!reason) { this.toasts.flash('Enter the reason for cancelling.', 'error'); return; }
    this.busy.set(true);
    this.api.cancelVoucher(f.voucherId, { version: f.version, reason }, this.type).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { const m = r.message || 'Not cancelled.'; if (/^Changed by /.test(m)) this.conflict.set(m); this.toasts.flash(m, 'error'); return; }
        this.cancelAsk.set(false);
        this.toasts.flash(r.message || `${f.voucherNo} cancelled.`);
        if (this.backTo()) { this.goBack(f.voucherId); return; }
        this.loadList();
        this.loadVoucher(f.voucherId);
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
  async backToList(): Promise<void> { if ((await this.confirmLeave())) this.open(null); }
  private async confirmLeave(): Promise<boolean> { return !this.dirty() || (await this.ask.confirm('Leave without saving the changes?')); }

  // ── print (Alt+P): framed by the tenant's letterhead, never the screen ──

  onPrint(): void {
    if (this.view() === 'form' && this.form() && !this.isNew()) this.printer.print(this.voucherPrint());
    else if (this.view() === 'list') this.printer.print(() => this.listPrint());
  }

  private voucherPrint(): FinancePrintDoc {
    const f = this.form()!, doc = voucherPrintDoc(this.waiting() ? { ...f, voucherNo: f.voucherNo ?? 'On approval' } : f, this.typeName, this.branchName());
    if (this.waiting()) doc.blocks.unshift({ kind: 'note', text: f.voucherNo ? 'WAITING FOR APPROVAL · This change is not in the books.' : 'WAITING FOR APPROVAL · Not in the books.' });
    return doc;
  }

  private async listPrint(): Promise<FinancePrintDoc> {
    const rows = await this.allRows();
    const live = rows.filter(r => r.status !== VOUCHER_STATUS.cancelled);
    const total = round2(live.reduce((s, r) => s + (+r.amount || 0), 0));
    return {
      title: this.typeName, subtitle: this.filterText(), landscape: true, blocks: [{
        kind: 'table',
        columns: [{ title: 'Date' }, { title: 'Number', mono: true }, { title: 'Ledgers' }, { title: 'Amount', right: true }, { title: 'Narration' }, { title: 'Status' }],
        rows: [
          ...rows.map(r => ({ cells: [dmy(r.voucherDate), r.voucherNo ?? '', ledgersText(r).text + (ledgersText(r).more ? ` + ${ledgersText(r).more} more` : ''),
            money(r.amount), r.narration ?? '', r.status === VOUCHER_STATUS.cancelled ? 'Cancelled' : 'Saved'] })),
          { cls: 'total', cells: [`${live.length} ${live.length === 1 ? 'voucher' : 'vouchers'}`, '', 'Total (cancelled left out)', money(total), '', ''] },
        ],
      }],
    };
  }

  // ── Duplicate to dates (Alt+R, page 21) ──

  openDuplicate(): void {
    const f = this.form();
    if (!f || this.waiting() || this.isNew() || this.editing()) return;
    if (this.cancelled()) { this.toasts.flash('A cancelled voucher cannot be copied.', 'error'); return; }
    if (!this.canDuplicate()) { this.toasts.flash(`You need Create on Finance › Recurring and on Finance › ${this.typeName} to copy vouchers. Ask the owner to tick them in Users & Roles.`, 'error'); return; }
    this.dupOpen.set(true);
  }
  duplicated(): void { this.dupOpen.set(false); this.loadList(); this.refreshInfo(); }

  // ── history ──

  private loadHistory(id: number): void {
    this.api.voucherHistory(id, this.type).subscribe(r => {
      const h = voucherHistory(r.success && r.data ? r.data : [], this.type);
      this.historyChanges = h.changes;
      this.history.set(h.items);
    });
  }

  // ── keys: F7 new, F2 date, Alt+L line narration, Esc discard / close, ↑ ↓ Enter in the list ──

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented || this.dupOpen()) return;
    if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'r' && this.view() === 'form' && !this.editing()) { e.preventDefault(); this.openDuplicate(); return; }
    const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
    if (isKey(e, this.newKey)) { e.preventDefault(); this.onNew(); return; }
    if (this.cancelAsk()) {
      if (e.key === 'Escape') { e.preventDefault(); this.cancelAsk.set(false); }
      return;
    }
    if (this.allocLine() >= 0 && e.key === 'Escape') { e.preventDefault(); this.closeAlloc(); return; }
    if (this.isHeadered && this.view() === 'form' && e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'b') { e.preventDefault(); this.openAlloc(); return; }
    if (this.view() === 'form' && this.editing()) {
      if (isCreateKey(e)) { e.preventDefault(); this.openCreate(this.cur()); return; }
      if (plain && e.key === 'F2') { e.preventDefault(); this.focusField('voucherDate'); return; }
      if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'l') { e.preventDefault(); this.openLineNarration(); return; }
      if (e.key === 'Escape') { e.preventDefault(); this.onDiscard(); return; }
      return;
    }
    // opened from a report: Esc goes back to it
    if (this.view() === 'form' && this.backTo() && e.key === 'Escape') { e.preventDefault(); this.goBack(); return; }
    if (this.view() !== 'list') return;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement | null)?.tagName ?? '');
    const inSearch = (e.target as HTMLElement | null)?.classList?.contains('find-box');
    if (typing && !inSearch) return;
    const n = this.rows().length;
    if (e.key === 'ArrowDown' && n) { e.preventDefault(); this.cursor.set(Math.min(n - 1, this.cursor() + 1)); this.scrollCursor(); }
    else if (e.key === 'ArrowUp' && n) { e.preventDefault(); this.cursor.set(Math.max(0, this.cursor() - 1)); this.scrollCursor(); }
    else if (e.key === 'Enter' && this.selectedRow()) { e.preventDefault(); this.open(this.selectedRow()!.voucherId); }
  }

  // ── helpers ──

  private focusFind(): void { setTimeout(() => (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus()); }
  private focusNarration(): void { setTimeout(() => (this.host.nativeElement.querySelector('[name="narration"]') as HTMLElement | null)?.focus()); }
  private focusField(name: string): void { setTimeout(() => (this.host.nativeElement.querySelector(`[name="${name}"]`) as HTMLElement | null)?.focus()); }
  /** A box of line i: side, ledger, track, amount (the one on the line's side). */
  focusLine(i: number, part: 'side' | 'ledger' | 'track' | 'amount'): void {
    this.cur.set(i);
    setTimeout(() => {
      const l = this.form()?.lines[i];
      const name = part === 'amount' ? `${l?.drCr === 'C' ? 'cr' : 'dr'}${i}` : `${part}${i}`;
      (this.host.nativeElement.querySelector(`[name="${name}"]`) as HTMLElement | null)?.focus();
    });
  }
  private scrollCursor(): void { setTimeout(() => (this.host.nativeElement.querySelector('tr.sel') as HTMLElement | null)?.scrollIntoView({ block: 'nearest' })); }
}
