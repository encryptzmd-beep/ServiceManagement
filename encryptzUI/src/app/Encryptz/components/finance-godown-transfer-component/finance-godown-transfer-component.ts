import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, ParamMap, Router, RouterLink } from '@angular/router';
import { Subject, debounceTime, firstValueFrom, forkJoin } from 'rxjs';
import { ApiResponse } from '../../Models/ApiModels';
import { FinanceAuditDto, FinanceRights, GodownDto, VoucherNewDto } from '../../Models/FinanceModels';
import { GodownStockRow, GodownTransfer, GodownTransferPage, GodownTransferRow } from '../../Models/GodownTransferModels';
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
  CANCELLED, MoveLine, after, batchText, fromSaved, fromStock, itemText, left, lineKey, lineValue, matches, mergeStock, rowItems, scanned, serialRows, setQty, setSerials, statusClass, statusName,
  sumMoves, takeAll, tickSerial, toSave, transferHistory, transferProblem, usable,
} from './godown-transfer-rules';

const PAGE = 100;

/**
 * Finance › Inventory › Godown Transfer (page 40, approved mock docs/mockups/finance-godown-transfer.html, ProjectDB 105).
 * Goods moved from one godown of the branch to another: Save moves them at once. The stock of the branch and its value stay the same and
 * nothing is posted. Only what is in the From godown on the date is offered. ?open=new | <voucher id>; &back= returns to where it came from.
 * Keys: Alt+N new, Alt+E edit, Ctrl+A save, Alt+O pick from stock, Esc discard, Alt+D cancel, Alt+P print, Ctrl+F find; Enter next box, = all of it.
 */
@Component({
  selector: 'app-finance-godown-transfer',
  standalone: true,
  imports: [FormsModule, RouterLink, TransactionToolbarComponent, FinanceHistoryComponent, FloatListDirective],
  templateUrl: './finance-godown-transfer-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', '../finance-vouchers-component/finance-voucher-component.scss',
    '../finance-orders-component/finance-order-component.scss', '../finance-stock-count-component/finance-stock-count-component.scss', './finance-godown-transfer-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceGodownTransferComponent {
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
  readonly rowItems = rowItems;
  readonly batchText = batchText;
  readonly keyOf = lineKey;
  readonly left = left;
  readonly after = after;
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
  readonly page = signal<GodownTransferPage | null>(null);
  readonly rows = signal<GodownTransferRow[]>([]);
  readonly listBusy = signal(false);
  readonly godownId = signal(0);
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
  readonly form = signal<GodownTransfer | null>(null);
  private readonly all = signal<MoveLine[]>([]);
  private readonly rev = signal(0);
  private original = '';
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
  readonly sum = computed(() => sumMoves(this.lines(), !this.editing()));
  readonly branchGodowns = computed(() => this.godowns().filter(g => g.locationId === this.info()?.locationId));
  readonly choices = computed(() => { this.rev(); const f = this.form(); return this.branchGodowns().filter(g => usable(g) || g.godownId === f?.fromGodownId || g.godownId === f?.toGodownId); });
  readonly oneGodown = computed(() => !!this.info() && this.branchGodowns().filter(usable).length < 2);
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
    const on = new Set(this.lines().map(lineKey));
    return this.stock().filter(r => !on.has(lineKey(r)) && matches(r, this.addText())).slice(0, 50);
  });
  readonly serialLine = signal<MoveLine | null>(null);
  readonly serialText = signal('');
  readonly serialList = computed(() => { this.rev(); const l = this.serialLine(); return l ? serialRows(l) : []; });
  /** Pick from stock: a copy of every row in the godown; Add to transfer puts them on the lines. */
  readonly picks = signal<MoveLine[] | null>(null);
  readonly pickFind = signal('');
  readonly pickRows = computed(() => { this.rev(); return (this.picks() ?? []).filter(l => matches(l, this.pickFind())); });
  readonly pickCount = computed(() => { this.rev(); return (this.picks() ?? []).filter(l => l.qty > 0 || l.bad).length; });

  // ── toolbar ──
  readonly toolbarMode = computed<TransactionMode>(() => this.view() === 'list' ? 'view' : this.mode() === 'new' ? 'edit' : this.mode());
  readonly label = computed(() => { this.rev(); return this.view() === 'list' ? 'Godown Transfer' : this.form()?.voucherNo ?? 'New transfer'; });
  readonly caption = computed(() => this.view() === 'list' ? 'Finance › Inventory' : 'Finance › Inventory › Godown Transfer');
  readonly canAdd = computed(() => !!this.rights().create && !this.oneGodown());
  private readonly rowOpen = (r: GodownTransferRow | null): boolean => !!r && r.status !== CANCELLED && !isLockedDay(r.voucherDate, this.lockedUpTo());
  private readonly changeable = computed(() => this.view() === 'list' ? this.rowOpen(this.selectedRow()) : this.mode() === 'view' && !this.isNew() && this.status() !== CANCELLED && !this.locked());
  readonly canEdit = computed(() => !!this.rights().edit && this.changeable());
  readonly canCancel = computed(() => !!this.rights().delete && this.changeable());
  readonly canSave = computed(() => this.view() === 'form' && this.editing() && !!(this.isNew() ? this.rights().create : this.rights().edit));
  readonly position = computed(() => { this.rev(); return this.view() === 'list' || this.editing() ? { prev: null, next: null } : { prev: this.form()?.previousId ?? null, next: this.form()?.nextId ?? null }; });

  constructor() {
    this.searchTyped.pipe(debounceTime(250), takeUntilDestroyed(this.destroyRef)).subscribe(() => this.loadList());
    forkJoin({ me: this.api.me(), info: this.api.newGodownTransfer(), godowns: this.api.getGodowns() }).subscribe({
      next: r => {
        this.loading.set(false);
        const rt = r.me.data?.godownTransfer;
        this.rights.set({ view: !!rt?.view, create: !!rt?.create, edit: !!rt?.edit, delete: !!rt?.delete });
        this.lockedUpTo.set(r.me.data?.lockedUpTo ?? null);
        if (!this.rights().view) { this.error.set('You do not have View on Finance › Godown Transfer. Ask the owner to tick it in Users & Roles.'); return; }
        if (!r.info.success || !r.info.data) { this.error.set(r.info.message || 'Could not load Godown Transfer.'); return; }
        this.info.set(r.info.data);
        this.godowns.set(r.godowns.data?.godowns ?? []);
        this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(p => this.onRoute(p));
      },
      error: e => {
        this.loading.set(false);
        this.error.set(e?.status === 403 ? 'You do not have View on Finance › Godown Transfer. Ask the owner to tick it in Users & Roles.' : 'Could not load Godown Transfer. Please try again.');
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
    if (!key) { this.view.set('list'); this.form.set(null); this.all.set([]); this.mode.set('view'); this.loadList(); return; }
    this.view.set('form');
    if (key === 'new') { this.startNew(); return; }
    const edit = this.editNext;
    this.editNext = false;
    this.load(Number(key), edit);
  }
  private closeDialogs(): void { this.cancelAsk.set(false); this.serialLine.set(null); this.picks.set(null); this.addOpen.set(false); }

  // ── list ──

  private query(skip: number, take: number) {
    const { from, to } = periodRange(this.period(), new Date(), this.range());
    return { godownId: this.godownId() || null, showCancelled: this.showCancelled(), from: from || null, to: to || null, search: this.search().trim() || null, skip, take };
  }
  loadList(more = false): void {
    this.listBusy.set(true);
    this.api.listGodownTransfers(this.query(more ? this.rows().length : 0, PAGE)).subscribe({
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
  setGodown(id: number): void { this.godownId.set(+id); this.loadList(); }
  toggleCancelled(): void { this.showCancelled.set(!this.showCancelled()); this.loadList(); }
  setPeriod(p: Period): void { this.period.set(p); if (p !== 'range') this.loadList(); }
  setRange(part: 'from' | 'to', v: string): void { this.range.set({ ...this.range(), [part]: v }); if (this.range().from && this.range().to) this.loadList(); }
  open(id: number | 'new' | null, replaceUrl = false): Promise<boolean> {
    return this.router.navigate([], { relativeTo: this.route, queryParams: { open: id }, queryParamsHandling: 'merge', replaceUrl });
  }

  // ── opening a transfer ──

  private startNew(): void {
    if (!this.canAdd()) {
      if (!this.oneGodown()) this.toasts.flash('You do not have Create on Finance › Godown Transfer.', 'error');
      this.open(null, true);
      return;
    }
    const g = this.branchGodowns().filter(usable), from = g.find(x => x.isDefault) ?? g[0];
    this.history.set(null);
    this.show({ voucherId: 0, voucherDate: this.today, fromGodownId: from.godownId, toGodownId: g.length === 2 ? g.find(x => x !== from)!.godownId : 0, movedBy: '', note: '', status: 1, lines: [] }, 'new');
    this.loadStock();
    this.focus('fromGodownId');
  }

  private load(id: number, edit = false): void {
    this.busy.set(true);
    this.api.getGodownTransfer(id).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Transfer not found.', 'error'); this.open(null, true); return; }
        const t = r.data;
        t.voucherDate = ymd(t.voucherDate);
        this.showValue.set(!!t.showValue);
        this.show(t, 'view');
        this.api.godownTransferHistory(t.voucherId).subscribe(h => {
          const x = transferHistory(h.success && h.data ? h.data : []);
          this.historyChanges = x.changes;
          this.history.set(x.items);
        });
        if (edit && this.canEdit()) this.startEdit();
        if (this.cancelNext) { this.cancelNext = false; this.askCancel(); }
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not load the transfer.', 'error'); this.open(null, true); },
    });
  }
  private show(t: GodownTransfer, mode: TransactionMode): void {
    this.form.set(t);
    this.all.set(t.lines.map(fromSaved));
    this.stock.set([]);
    this.mode.set(mode);
    this.cur.set(null);
    this.scanText.set(''); this.addText.set('');
    this.original = this.snapshot();
    this.touch();
  }
  private snapshot(): string { const f = this.form(); return f ? JSON.stringify([toSave(f, this.all()), this.all().filter(l => l.bad).map(l => l.text)]) : ''; }
  touch(): void { this.rev.update(v => v + 1); }
  private startEdit(): void { this.mode.set('edit'); this.loadStock(); }

  /** What the From godown has on the date, without this transfer; what is typed stays. */
  loadStock(): void {
    const f = this.form();
    if (!f || !f.fromGodownId || !/^2\d{3}-\d{2}-\d{2}$/.test(f.voucherDate ?? '')) return;
    const key = JSON.stringify([f.voucherId, f.voucherDate, f.fromGodownId, f.toGodownId]);
    this.stockBusy.set(true);
    this.api.godownStock({ asOn: f.voucherDate!, fromGodownId: f.fromGodownId, toGodownId: f.toGodownId || null, voucherId: f.voucherId || null }).subscribe({
      next: r => {
        const now = this.form();
        if (!now || !this.editing() || key !== JSON.stringify([now.voucherId, now.voucherDate, now.fromGodownId, now.toGodownId])) return;   // changed meanwhile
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
  patch(change: Partial<GodownTransfer>): void {
    const f = this.form();
    if (!f) return;
    Object.assign(f, change);
    this.touch();
    if ('voucherDate' in change || 'fromGodownId' in change || 'toGodownId' in change) this.loadStock();
  }

  // ── lines ──

  value(l: MoveLine): number { return lineValue(l, !this.editing()); }
  type(l: MoveLine, text: string, box?: HTMLInputElement): void {
    setQty(l, text);
    if (box && box.value !== l.text) box.value = l.text;     // "=" becomes the quantity
    this.touch();
  }
  removeLine(l: MoveLine): void { this.all.set(this.all().filter(x => x !== l)); this.touch(); }

  private boxes(sel: string): HTMLElement[] { return [...this.host.nativeElement.querySelectorAll(sel)] as HTMLElement[]; }
  /** Enter: the next quantity box, after the last one the empty line. */
  nextBox(e: Event, by = 1, sel = '.ct .cb'): void {
    e.preventDefault();
    const all = this.boxes(sel), to = all[all.indexOf(e.target as HTMLElement) + by];
    if (to) { to.focus(); (to as HTMLInputElement).select?.(); } else if (by > 0 && sel === '.ct .cb') this.focus('addItem');
  }
  private focusBox(l: MoveLine): void {
    this.cur.set(l);
    setTimeout(() => { const b = this.host.nativeElement.querySelector(`.ct [data-k="${CSS.escape(lineKey(l))}"] .cb`) as HTMLInputElement | null; b?.focus(); b?.select?.(); }, 30);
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
      else { tickSerial(l, hit.serialNo); this.toasts.flash(`${hit.serialNo}: ${l.itemName}, ${qtyText(l.qty)} to move.`); }
      this.touch();
    } else if (l.trackSerial) this.openSerials(l);
    else { setQty(l, String(l.qty + 1)); this.touch(); }
  }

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
    if (!this.editing() || this.picks() || this.serialLine()) return;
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
    if (!f || !this.canSave() || this.busy() || this.stockBusy() || this.serialLine() || this.picks()) return;
    const isNew = !f.voucherId;
    let p = transferProblem(f, this.all(), this.today, this.lockedUpTo(), this.fromName());
    if (!p && isNew && !this.series().length) p = 'Godown Transfer has no number series in this branch. Add one in Finance Settings › Numbering.';
    if (!p && isNew && this.pickedSeries()?.method === 3 && !(f.manualNo ?? '').trim()) p = 'Type the number: this series is numbered by hand.';
    if (p) { this.toasts.flash(p, 'error'); return; }
    if (isNew) f.seriesId = this.pickedSeries()?.seriesId ?? null;
    this.busy.set(true);
    this.conflict.set('');
    this.api.saveGodownTransfer(toSave(f, this.all())).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.refused(r); return; }
        this.toasts.flash(r.message || 'Transfer saved.');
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
    this.api.cancelGodownTransfer(f.voucherId, { version: f.version, reason }).subscribe({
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
    const f = this.form()!, line = '…………………………';
    const blocks: FinancePrintDoc['blocks'] = [
      { kind: 'fields', fields: [['Number', f.voucherNo ?? 'Not saved yet'], ['Date', dmy(f.voucherDate)], ['From', this.fromName()], ['To', this.toName()], ['Moved by', f.movedBy ?? ''], ['Note', f.note ?? '']] },
      { kind: 'table', columns: [{ title: '#' }, { title: 'Item' }, { title: 'Batch / serial numbers' }, { title: 'Quantity', right: true }],
        rows: [...this.lines().map((l, n) => ({ cells: [String(n + 1), itemText(l), [batchText(l), l.serials.join(', ')].filter(Boolean).join(' · '), `${qtyText(l.qty)} ${l.unitSymbol ?? ''}`] })),
          { cls: 'total', cells: ['', 'Total', '', this.sum().qty] }] },
      { kind: 'note', text: `Given by ${line}   ·   Received by ${line}` },
    ];
    if (f.status === CANCELLED) blocks.unshift({ kind: 'note', text: `CANCELLED · Reason: ${f.cancelReason ?? ''}` });
    return { title: `Godown Transfer · ${f.voucherNo ?? 'New'}`, subtitle: `${this.fromName()} to ${this.toName()} · ${dmy(f.voucherDate)}`, blocks };
  }
  private async listPrint(): Promise<FinancePrintDoc> {
    let rows: GodownTransferRow[] = [];
    for (let i = 0; i < 50; i++) {
      const r = await firstValueFrom(this.api.listGodownTransfers(this.query(rows.length, 1000)));
      if (!r.success || !r.data) throw new Error(r.message || 'Could not load the transfers.');
      rows = rows.concat(r.data.rows);
      if (!r.data.hasMore) break;
    }
    const v = !!this.page()?.showValue;
    const { from, to } = periodRange(this.period(), new Date(), this.range());
    return {
      title: 'Godown Transfers', subtitle: [this.branchName(), this.nameOf(this.godownId()), from && to ? `${dmy(from)} to ${dmy(to)}` : ''].filter(Boolean).join(' · '), landscape: true,
      blocks: [{ kind: 'table', columns: [{ title: 'Number', mono: true }, { title: 'Date' }, { title: 'From' }, { title: 'To' }, { title: 'Items' }, { title: 'Moved by' },
          ...(v ? [{ title: 'Value at cost', right: true }] : []), { title: 'Status' }, { title: 'By' }],
        rows: rows.map(r => ({ cells: [r.voucherNo ?? '', dmy(r.voucherDate), r.fromGodown ?? '', r.toGodown ?? '', rowItems(r), r.movedBy ?? '', ...(v ? [money(r.value)] : []), statusName(r.status), r.userName ?? ''] })) }],
    };
  }

  // ── keys ──

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented) return;
    if (this.cancelAsk()) { if (e.key === 'Escape') { e.preventDefault(); this.cancelAsk.set(false); } return; }
    if (this.serialLine()) { if (e.key === 'Escape') { e.preventDefault(); this.closeSerials(); } return; }
    if (this.picks()) { if (e.key === 'Escape') { e.preventDefault(); this.picks.set(null); } return; }
    if (this.view() === 'form') {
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
  private focus(name: string): void { setTimeout(() => (this.host.nativeElement.querySelector(`[name="${name}"]`) as HTMLElement | null)?.focus(), 30); }
}
