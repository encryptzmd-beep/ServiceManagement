import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, computed, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, ParamMap, Router, RouterLink } from '@angular/router';
import { Subject, debounceTime, firstValueFrom, forkJoin } from 'rxjs';
import { ApiResponse } from '../../Models/ApiModels';
import { FinanceAuditDto, FinanceRights, GodownDto, VoucherNewDto } from '../../Models/FinanceModels';
import { GodownStockRow } from '../../Models/GodownTransferModels';
import { ProjectMaterial, ProjectMaterialListQuery, ProjectMaterialPage, ProjectMaterialProject, ProjectMaterialRow } from '../../Models/ProjectMaterialModels';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { exportExcel } from '../crm-reports-component/crm-export';
import { money } from '../finance-ledgers-component/finance-masters';
import { qtyText } from '../finance-orders-component/order-rules';
import { batchText, fromStock, itemText, left, lineKey, lineValue, matches, mergeStock, scanned, serialRows, setQty, setSerials, sumMoves, takeAll, tickSerial, usable } from '../finance-godown-transfer-component/godown-transfer-rules';
import { FinanceBackTo, financeBackTo, financeBackUrl } from '../finance-shell-component/finance-back';
import { FinanceHistoryComponent, HistoryChange } from '../finance-shell-component/finance-history';
import { FinancePrintDoc, FinancePrintService } from '../finance-shell-component/finance-print';
import { FloatListDirective } from '../finance-shell-component/float-list.directive';
import { PERIODS, Period, dmy, isLockedDay, periodRange, ymd } from '../finance-vouchers-component/voucher-rules';
import { TransactionMode, TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { ProjectMaterialReportComponent, ReportState } from './project-material-report';
import { BACK, CANCELLED, ISSUE, MaterialLine, MaterialTab, TABS, materialHistory, materialKey, materialProblem, materialToSave, mergeOpen, rowQty, savedLine, statusText, statusTone } from './project-material-rules';

const PAGE = 100;

/**
 * Finance › Inventory › Project Material (page 49, approved mock docs/mockups/finance-project-material.html, ProjectDB 117).
 * Goods issued from the stock to a project, what comes back from it, and what each project used at the cost of the stock. Nothing is posted.
 * An issue can be changed while nothing came back from it; a return is cancelled and made again.
 * ?open=new | back | <voucher id>; &project= for a new one; ?tab=back | project; &back= returns to where it came from.
 * Keys: Alt+N issue, Alt+R take back, Alt+E edit (Excel on By project), Ctrl+A save, Alt+O pick from stock, F2 date, Esc, Alt+D cancel, Alt+P print, Ctrl+F find.
 */
@Component({
  selector: 'app-finance-project-material',
  standalone: true,
  imports: [FormsModule, NgTemplateOutlet, RouterLink, TransactionToolbarComponent, FinanceHistoryComponent, FloatListDirective, ProjectMaterialReportComponent],
  templateUrl: './finance-project-material-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', '../finance-vouchers-component/finance-voucher-component.scss',
    '../finance-orders-component/finance-order-component.scss', '../finance-stock-count-component/finance-stock-count-component.scss', '../finance-godown-transfer-component/finance-godown-transfer-component.scss',
    './finance-project-material-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceProjectMaterialComponent {
  private ask = inject(DialogService);
  private api = inject(FinanceService);
  private toasts = inject(ToastService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private host = inject(ElementRef<HTMLElement>);
  private destroyRef = inject(DestroyRef);
  private printer = inject(FinancePrintService);
  readonly report = viewChild(ProjectMaterialReportComponent);

  readonly money = money;
  readonly dmy = dmy;
  readonly qtyText = qtyText;
  readonly statusText = statusText;
  readonly statusTone = statusTone;
  readonly rowQty = rowQty;
  readonly batchText = batchText;
  readonly keyOf = materialKey;
  readonly left = left;
  readonly periods = PERIODS;
  readonly tabs = TABS;
  readonly CANCELLED = CANCELLED;
  readonly abs = Math.abs;
  readonly today = ymd(new Date());

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly rights = signal<FinanceRights>({ view: false, create: false, edit: false, delete: false });
  readonly lockedUpTo = signal<string | null>(null);
  readonly issueInfo = signal<VoucherNewDto | null>(null);
  readonly backInfo = signal<VoucherNewDto | null>(null);
  readonly godowns = signal<GodownDto[]>([]);
  readonly projects = signal<ProjectMaterialProject[]>([]);

  // ── lists ──
  readonly tab = signal<MaterialTab>('issued');
  readonly page = signal<ProjectMaterialPage | null>(null);
  readonly rows = signal<ProjectMaterialRow[]>([]);
  readonly listBusy = signal(false);
  readonly projectId = signal(0);
  readonly showCancelled = signal(false);
  readonly search = signal('');
  readonly period = signal<Period>('fy');
  readonly range = signal({ from: this.today, to: this.today });
  readonly filters = signal(false);
  readonly cursor = signal(0);
  private searchTyped = new Subject<string>();
  private asked = 0;
  readonly selectedRow = computed(() => this.tab() === 'project' ? null : this.rows()[this.cursor()] ?? null);
  /** What was open on By project, kept while a voucher is looked at. */
  readonly reportState: ReportState = { open: new Set(), cursor: '', item: null };
  reportExcel(): void { this.report()?.onExcel(); }
  readonly dates = computed(() => periodRange(this.period(), new Date(), this.range()));

  // ── one issue or return ──
  readonly view = signal<'list' | 'form'>('list');
  readonly mode = signal<TransactionMode>('view');
  readonly form = signal<ProjectMaterial | null>(null);
  private readonly all = signal<MaterialLine[]>([]);
  private readonly rev = signal(0);
  private original = '';
  private openKey: string | null | undefined = undefined;
  private editNext = false;
  private cancelNext = false;
  /** What the voucher cost when it was opened: it is in the material so far of its project. */
  private savedCost = { project: 0, value: 0 };
  readonly stock = signal<GodownStockRow[]>([]);
  readonly stockBusy = signal(false);
  readonly showValue = signal(false);
  readonly cur = signal<MaterialLine | null>(null);
  readonly history = signal<FinanceAuditDto[] | null>(null);
  private historyChanges = new Map<number, HistoryChange[]>();
  readonly historyOf = (a: FinanceAuditDto): HistoryChange[] => this.historyChanges.get(a.auditId) ?? [];
  readonly conflict = signal('');
  readonly warnings = signal<string[]>([]);
  readonly cancelAsk = signal(false);
  readonly reason = signal('');

  readonly editing = computed(() => this.mode() !== 'view');
  readonly isNew = computed(() => { this.rev(); return !this.form()?.voucherId; });
  readonly isBack = computed(() => { this.rev(); return this.form()?.kind === BACK; });
  readonly status = computed(() => { this.rev(); return this.form()?.status ?? 1; });
  readonly lines = computed(() => { this.rev(); return [...this.all()]; });
  readonly sum = computed(() => sumMoves(this.lines().filter(l => l.qty), !this.editing()));
  readonly info = computed(() => this.isBack() ? this.backInfo() : this.issueInfo());
  readonly branchGodowns = computed(() => this.godowns().filter(g => g.locationId === this.issueInfo()?.locationId));
  readonly choices = computed(() => { this.rev(); const f = this.form(); return this.branchGodowns().filter(g => usable(g) || g.godownId === f?.godownId); });
  /** An open project takes material; also a closed one gives it back. */
  readonly projectChoices = computed(() => { this.rev(); const f = this.form(); return this.projects().filter(p => p.finProjectId === f?.finProjectId || (f?.kind === BACK ? p.hasMaterial : p.isOpen)); });
  readonly project = computed(() => { this.rev(); const f = this.form(); return this.projects().find(p => p.finProjectId === f?.finProjectId) ?? null; });
  readonly projectName = computed(() => this.project()?.name ?? this.form()?.projectName ?? '');
  readonly godownName = computed(() => { this.rev(); const f = this.form(); return this.godowns().find(g => g.godownId === f?.godownId)?.name ?? f?.godown ?? ''; });
  readonly branchName = computed(() => this.branchGodowns()[0]?.locationName ?? '');
  /** Material of the project: before, with this voucher, after. */
  readonly projectCost = computed(() => {
    this.rev();
    const f = this.form(), p = this.project(), now = f?.kind === BACK ? -this.sum().value : this.sum().value;
    if (!f || !p) return null;
    const so = Math.round((+(p.value ?? 0) - (this.savedCost.project === p.finProjectId ? this.savedCost.value : 0)) * 100) / 100;
    return { before: so, now, after: Math.round((so + now) * 100) / 100 };
  });
  readonly locked = computed(() => { this.rev(); const f = this.form(); return !!f && !this.isNew() && isLockedDay(f.voucherDate, this.lockedUpTo()); });
  readonly dirty = computed(() => { this.rev(); return !!this.form() && this.editing() && this.snapshot() !== this.original; });
  readonly series = computed(() => this.info()?.series ?? []);
  readonly pickedSeries = computed(() => { this.rev(); const id = this.form()?.seriesId ?? this.info()?.seriesId; return this.series().find(s => s.seriesId === id) ?? this.series()[0] ?? null; });

  // ── adding goods ──
  readonly scanText = signal('');
  readonly addText = signal('');
  readonly addOpen = signal(false);
  readonly addAt = signal(0);
  /** In the godown and not on a line yet. */
  readonly offered = computed(() => {
    if (!this.addOpen()) return [];
    const on = new Set(this.lines().map(materialKey));
    return this.stock().filter(r => !on.has(lineKey(r)) && matches(r, this.addText())).slice(0, 50);
  });
  readonly serialLine = signal<MaterialLine | null>(null);
  readonly serialText = signal('');
  readonly serialList = computed(() => { this.rev(); const l = this.serialLine(); return l ? serialRows(l) : []; });
  /** Where the serial numbers of a line are. */
  readonly serialPlace = computed(() => this.isBack() ? this.projectName() : this.godownName());
  readonly picks = signal<MaterialLine[] | null>(null);
  readonly pickFind = signal('');
  readonly pickRows = computed(() => { this.rev(); return (this.picks() ?? []).filter(l => matches(l, this.pickFind())); });
  readonly pickCount = computed(() => { this.rev(); return (this.picks() ?? []).filter(l => l.qty > 0 || l.bad).length; });

  // ── toolbar ──
  readonly toolbarMode = computed<TransactionMode>(() => this.view() === 'list' ? 'view' : this.mode() === 'new' ? 'edit' : this.mode());
  readonly label = computed(() => { this.rev(); return this.view() === 'list' ? 'Project Material' : this.form()?.voucherNo ?? (this.isBack() ? 'Take back' : 'New issue'); });
  readonly caption = computed(() => this.view() === 'list' ? 'Finance › Inventory' : 'Finance › Inventory › Project Material');
  readonly canAdd = computed(() => !!this.rights().create);
  /** Nothing came back from it: it can be changed. A return can only be cancelled. */
  private readonly rowFree = computed(() => { const r = this.selectedRow(); return !!r && r.status !== CANCELLED && !r.partBack && !isLockedDay(r.voucherDate, this.lockedUpTo()); });
  private readonly docFree = computed(() => { this.rev(); return this.mode() === 'view' && !this.isNew() && this.status() !== CANCELLED && !this.locked() && !this.form()?.returns?.length; });
  readonly canEdit = computed(() => !!this.rights().edit && (this.view() === 'list' ? this.tab() === 'issued' && this.rowFree() : !this.isBack() && this.docFree()));
  readonly canCancel = computed(() => !!this.rights().delete && (this.view() === 'list' ? this.rowFree() : this.docFree()));
  readonly canSave = computed(() => this.view() === 'form' && this.editing() && !!(this.isNew() ? this.rights().create : this.rights().edit));
  readonly canTakeBack = computed(() => { this.rev(); return this.canAdd() && !this.editing() && (this.view() === 'list' || (!this.isBack() && this.status() !== CANCELLED)); });
  readonly position = computed(() => { this.rev(); return this.view() === 'list' || this.editing() ? { prev: null, next: null } : { prev: this.form()?.previousId ?? null, next: this.form()?.nextId ?? null }; });

  constructor() {
    this.searchTyped.pipe(debounceTime(250), takeUntilDestroyed(this.destroyRef)).subscribe(() => { if (this.tab() !== 'project') this.loadList(); });
    const no = 'You do not have View on Finance › Project Material. Ask the owner to tick it in Users & Roles.';
    forkJoin({ me: this.api.me(), issue: this.api.newProjectMaterial(), back: this.api.newProjectMaterial(true), godowns: this.api.getGodowns(), projects: this.api.projectMaterialProjects() }).subscribe({
      next: r => {
        this.loading.set(false);
        const rt = r.me.data?.projectMaterial;
        this.rights.set({ view: !!rt?.view, create: !!rt?.create, edit: !!rt?.edit, delete: !!rt?.delete });
        this.lockedUpTo.set(r.me.data?.lockedUpTo ?? null);
        if (!this.rights().view) { this.error.set(no); return; }
        const failed = [r.issue, r.back, r.projects].find(x => !x.success || !x.data);
        if (failed) { this.error.set(failed.message || 'Could not load Project Material.'); return; }
        this.issueInfo.set(r.issue.data!);
        this.backInfo.set(r.back.data!);
        this.projects.set(r.projects.data!);
        this.godowns.set(r.godowns.data?.godowns ?? []);
        this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(p => this.onRoute(p));
      },
      error: e => { this.loading.set(false); this.error.set(e?.status === 403 ? no : 'Could not load Project Material. Please try again.'); },
    });
  }

  private onRoute(p: ParamMap): void {
    const back = financeBackTo(p.get('back'), p.get('backName'));
    this.backTo.set(back);
    if (this.openKey === undefined) { const t = p.get('tab'); if (t === 'back' || t === 'project') this.tab.set(t); }
    const key = p.get('open');
    if (key === this.openKey) return;
    this.openKey = key;
    this.closeDialogs();
    this.warnings.set([]); this.conflict.set('');
    if (!key) { this.view.set('list'); this.form.set(null); this.all.set([]); this.mode.set('view'); if (this.tab() !== 'project') this.loadList(); return; }
    this.view.set('form');
    if (key === 'new' || key === 'back') { this.startNew(key === 'back' ? BACK : ISSUE, Number(p.get('project')) || 0); return; }
    const edit = this.editNext;
    this.editNext = false;
    this.load(Number(key), edit);
  }
  private closeDialogs(): void { this.cancelAsk.set(false); this.serialLine.set(null); this.picks.set(null); this.addOpen.set(false); }

  // ── lists ──

  private query(skip: number, take: number): ProjectMaterialListQuery {
    const { from, to } = this.dates();
    return { kind: this.tab() === 'back' ? 2 : 1, projectId: this.projectId() || null, showCancelled: this.showCancelled(), from: from || null, to: to || null, search: this.search().trim() || null, skip, take };
  }
  loadList(more = false): void {
    const ask = ++this.asked;
    this.listBusy.set(true);
    this.api.listProjectMaterial(this.query(more ? this.rows().length : 0, PAGE)).subscribe({
      next: r => {
        if (ask !== this.asked) return;                      // an older answer
        this.listBusy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the list.', 'error'); return; }
        this.page.set(r.data);
        this.rows.set(more ? [...this.rows(), ...r.data.rows] : r.data.rows);
        if (!more) this.cursor.set(Math.max(0, Math.min(this.cursor(), r.data.rows.length - 1)));
      },
      error: () => { if (ask !== this.asked) return; this.listBusy.set(false); this.toasts.flash('Could not load the list.', 'error'); },
    });
  }
  private loadProjects(): void { this.api.projectMaterialProjects().subscribe(r => { if (r.success && r.data) this.projects.set(r.data); }); }
  private relist(): void { this.cursor.set(0); if (this.tab() !== 'project') this.loadList(); }
  setTab(t: MaterialTab): void {
    if (t === this.tab()) return;
    this.tab.set(t); this.rows.set([]); this.page.set(null); this.search.set('');
    this.router.navigate([], { relativeTo: this.route, queryParams: { tab: t === 'issued' ? null : t }, queryParamsHandling: 'merge', replaceUrl: true });
    this.relist();
  }
  onSearch(v: string): void { this.search.set(v); this.cursor.set(0); this.searchTyped.next(v); }
  setProject(id: number): void { this.projectId.set(+id); this.relist(); }
  toggleCancelled(): void { this.showCancelled.set(!this.showCancelled()); this.relist(); }
  setPeriod(p: Period): void { this.period.set(p); if (p !== 'range') this.relist(); }
  setRange(part: 'from' | 'to', v: string): void { this.range.set({ ...this.range(), [part]: v }); if (this.range().from && this.range().to) this.relist(); }
  open(id: number | 'new' | 'back' | null, replaceUrl = false, project: number | null = null): Promise<boolean> {
    return this.router.navigate([], { relativeTo: this.route, queryParams: { open: id, project }, queryParamsHandling: 'merge', replaceUrl });
  }

  // ── opening one ──

  private startNew(kind: number, project: number): void {
    if (!this.canAdd()) { this.toasts.flash('You do not have Create on Finance › Project Material.', 'error'); this.open(null, true); return; }
    const g = this.branchGodowns().filter(usable), at = g.find(x => x.isDefault) ?? g[0];
    const ok = this.projects().find(p => p.finProjectId === project && (kind === BACK ? p.hasMaterial : p.isOpen));
    this.history.set(null);
    this.savedCost = { project: 0, value: 0 };
    this.show({ voucherId: 0, kind, voucherDate: this.today, finProjectId: ok?.finProjectId ?? 0, godownId: at?.godownId ?? 0, handledBy: '', note: '', status: 1, lines: [] }, 'new');
    if (kind === BACK) this.loadOpen(); else this.loadStock();
    this.focus(ok ? 'handledBy' : 'finProjectId');
  }

  private load(id: number, edit = false): void {
    this.busy.set(true);
    this.loadProjects();
    this.api.getProjectMaterial(id).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Not found.', 'error'); this.open(null, true); return; }
        const m = r.data;
        m.voucherDate = ymd(m.voucherDate);
        this.showValue.set(!!m.showValue);
        const cost = m.status === CANCELLED ? 0 : m.lines.reduce((t, l) => t + +(l.value ?? 0), 0);
        this.savedCost = { project: m.finProjectId, value: m.kind === BACK ? -cost : cost };
        this.show(m, 'view');
        this.api.projectMaterialHistory(m.voucherId).subscribe(h => {
          const x = materialHistory(h.success && h.data ? h.data : []);
          this.historyChanges = x.changes;
          this.history.set(x.items);
        });
        if (edit && this.canEdit()) this.startEdit();
        if (this.cancelNext) { this.cancelNext = false; this.askCancel(); }
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not load it.', 'error'); this.open(null, true); },
    });
  }
  private show(m: ProjectMaterial, mode: TransactionMode): void {
    this.form.set(m);
    this.all.set(m.lines.map(savedLine));
    this.stock.set([]);
    this.mode.set(mode);
    this.cur.set(null);
    this.scanText.set(''); this.addText.set('');
    this.original = this.snapshot();
    this.touch();
  }
  private snapshot(): string { const f = this.form(); return f ? JSON.stringify([materialToSave(f, this.all()), this.all().filter(l => l.bad).map(l => l.text)]) : ''; }
  touch(): void { this.rev.update(v => v + 1); }
  private startEdit(): void { this.mode.set('edit'); this.loadStock(); }

  /** What the godown has on the date, without this issue; what is typed stays. */
  loadStock(): void {
    const f = this.form();
    if (!f || !f.godownId || !/^2\d{3}-\d{2}-\d{2}$/.test(f.voucherDate ?? '')) return;
    const key = JSON.stringify([f.voucherId, f.voucherDate, f.godownId]);
    this.stockBusy.set(true);
    this.api.projectMaterialStock({ asOn: f.voucherDate!, fromGodownId: f.godownId, voucherId: f.voucherId || null }).subscribe({
      next: r => {
        const now = this.form();
        if (!now || !this.editing() || now.kind !== ISSUE || key !== JSON.stringify([now.voucherId, now.voucherDate, now.godownId])) return;   // changed meanwhile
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
  /** What can still come back from the project. */
  loadOpen(): void {
    const id = this.form()?.finProjectId;
    if (!id) { this.stockBusy.set(false); this.all.set([]); this.touch(); return; }
    this.stockBusy.set(true);
    this.api.projectMaterialOpen(id).subscribe({
      next: r => {
        const now = this.form();
        if (!now || !this.editing() || now.kind !== BACK || now.finProjectId !== id) return;
        this.stockBusy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not read what the project has.', 'error'); return; }
        this.showValue.set(r.data.some(l => l.unitCost != null));
        this.all.set(mergeOpen(this.all(), r.data));
        this.touch();
      },
      error: () => { this.stockBusy.set(false); this.toasts.flash('Could not read what the project has.', 'error'); },
    });
  }
  patch(change: Partial<ProjectMaterial>): void {
    const f = this.form();
    if (!f) return;
    Object.assign(f, change);
    this.touch();
    if (f.kind === ISSUE && ('voucherDate' in change || 'godownId' in change)) this.loadStock();
    if (f.kind === BACK && 'finProjectId' in change) { this.all.set([]); this.loadOpen(); }
  }

  // ── lines ──

  value(l: MaterialLine): number { return lineValue(l, !this.editing()); }
  type(l: MaterialLine, text: string, box?: HTMLInputElement): void {
    setQty(l, text);
    if (box && box.value !== l.text) box.value = l.text;     // "=" becomes the quantity
    this.touch();
  }
  removeLine(l: MaterialLine): void { this.all.set(this.all().filter(x => x !== l)); this.touch(); }

  private boxes(sel: string): HTMLElement[] { return [...this.host.nativeElement.querySelectorAll(sel)] as HTMLElement[]; }
  /** Enter: the next quantity box, after the last one the empty line. */
  nextBox(e: Event, by = 1, sel = '.ct .cb'): void {
    e.preventDefault();
    const all = this.boxes(sel), to = all[all.indexOf(e.target as HTMLElement) + by];
    if (to) { to.focus(); (to as HTMLInputElement).select?.(); } else if (by > 0 && sel === '.ct .cb') this.focus('addItem');
  }
  private focusBox(l: MaterialLine): void {
    this.cur.set(l);
    setTimeout(() => { const b = this.host.nativeElement.querySelector(`.ct [data-k="${CSS.escape(materialKey(l))}"] .cb`) as HTMLInputElement | null; b?.focus(); b?.select?.(); }, 30);
  }
  /** Puts a row of the stock on a line (or goes to the line it is on). */
  private lineOf(r: GodownStockRow): MaterialLine {
    const on = this.all().find(l => lineKey(l) === lineKey(r));
    if (on) return on;
    const l: MaterialLine = fromStock(r);
    this.all.set([...this.all(), l]);
    this.touch();
    return l;
  }
  add(r: GodownStockRow | undefined): void {
    if (!r) { if (this.addText().trim()) this.toasts.flash(`${this.addText().trim()} is not in ${this.godownName()} on this date.`, 'error'); return; }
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
    this.scanText.set('');                                   // the next scan must not be added to this one
    const back = this.isBack(), rows: MaterialLine[] | GodownStockRow[] = back ? this.all().map(l => ({ ...l, serials: l.have })) : this.stock();
    const hit = scanned(rows, t);
    if (!hit) { this.toasts.flash(back ? `${t} is not one line of what ${this.projectName()} has.` : `${t} is not in ${this.godownName()} on this date.`, 'error'); return; }
    const l = back ? this.all().find(x => materialKey(x) === materialKey(hit.row))! : this.lineOf(hit.row);
    this.cur.set(l);
    if (hit.serialNo) {
      if (l.serials.some(s => s.toUpperCase() === hit.serialNo!.toUpperCase())) this.toasts.flash(`${hit.serialNo} is already ticked.`, 'error');
      else { tickSerial(l, hit.serialNo); this.toasts.flash(`${hit.serialNo}: ${l.itemName}, ${qtyText(l.qty)} ticked.`); }
      this.touch();
    } else if (l.trackSerial) this.openSerials(l);
    else { setQty(l, String(l.qty + 1)); this.touch(); }
  }

  // ── serial numbers ──

  openSerials(l: MaterialLine): void { this.cur.set(l); this.serialText.set(''); this.serialLine.set(l); this.focus('serialNo'); }
  tick(no: string): void { const l = this.serialLine(); if (l) { tickSerial(l, no); this.touch(); } }
  tickAll(): void { const l = this.serialLine(); if (l) { takeAll(l); this.touch(); } }
  untickAll(): void { const l = this.serialLine(); if (l) { setSerials(l, []); this.touch(); } }
  scanSerial(e: Event): void {
    e.preventDefault();
    const l = this.serialLine(), t = this.serialText().trim().toUpperCase();
    if (!l || !t) return;
    const s = serialRows(l).find(x => x.no.toUpperCase() === t);
    if (!s || s.gone) this.toasts.flash(`Serial number ${this.serialText().trim()} of ${l.itemName} is not ${this.isBack() ? 'with' : 'in'} ${this.serialPlace()}.`, 'error');
    else if (!s.on) { tickSerial(l, s.no); this.touch(); }
    this.serialText.set('');
  }
  closeSerials(): void { const l = this.serialLine(); this.serialLine.set(null); if (l && !this.picks()) this.focusBox(l); }

  // ── Pick from stock ──

  openPick(): void {
    if (!this.editing() || this.isBack() || this.picks() || this.serialLine()) return;
    if (this.stockBusy()) { this.toasts.flash('Reading the stock. Try again in a moment.'); return; }
    const on = new Map(this.all().map(l => [lineKey(l), l]));
    this.pickFind.set('');
    this.picks.set(this.stock().map(r => { const p = fromStock(r), l = on.get(lineKey(p)); return l ? { ...p, qty: l.qty, text: l.text, bad: l.bad, serials: [...l.serials] } : p; }));
    this.focus('pickFind');
  }
  /** Ticking opens the box; a project seldom takes all of the stock. Pieces with serial numbers are chosen. */
  tickPick(l: MaterialLine): void {
    if (l.qty > 0 || l.bad) { if (l.trackSerial) setSerials(l, []); else setQty(l, ''); }
    else if (l.trackSerial) this.openSerials(l);
    else setQty(l, l.fromQty >= 1 ? '1' : '=');
    this.touch();
  }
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

  onNew(): void { if (this.canAdd() && !this.editing()) this.open('new', false, this.tab() === 'project' || this.view() === 'form' ? null : this.projectId() || null); }
  /** Alt+R: from the project of the issue looked at, the row selected or the filter. */
  takeBack(): void {
    if (!this.canTakeBack()) return;
    const r = this.selectedRow();
    const id = this.view() === 'form' ? this.form()?.finProjectId : this.tab() === 'issued' && r && r.status !== CANCELLED ? r.finProjectId : this.projectId();
    this.open('back', false, id || null);
  }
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
    let p = materialProblem(f, this.all(), this.today, this.lockedUpTo(), this.godownName());
    if (!p && isNew && !this.series().length) p = 'Project Material has no number series in this branch. Add one in Finance Settings › Numbering.';
    if (!p && isNew && this.pickedSeries()?.method === 3 && !(f.manualNo ?? '').trim()) p = 'Type the number: this series is numbered by hand.';
    if (p) { this.toasts.flash(p, 'error'); return; }
    if (isNew) f.seriesId = this.pickedSeries()?.seriesId ?? null;
    this.busy.set(true);
    this.conflict.set('');
    const body = materialToSave(f, this.all());
    (f.kind === BACK ? this.api.returnProjectMaterial(body) : this.api.saveProjectMaterial(body)).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.refused(r); return; }
        this.toasts.flash(r.message || 'Saved.');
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
    if (/Reload to see/.test(m)) this.conflict.set(m);
    this.toasts.flash(m, 'error');
  }
  reload(): void { const id = this.form()?.voucherId; this.conflict.set(''); if (id) this.load(id); else if (this.isBack()) this.loadOpen(); }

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
    this.api.cancelProjectMaterial(f.voucherId, { version: f.version, reason }).subscribe({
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

  // ── print (Alt+P) and Excel ──

  onPrint(): void {
    if (this.view() === 'form') { if (this.form()) this.printer.print(this.slip()); }
    else if (this.tab() === 'project') this.report()?.onPrint();
    else this.printer.print(() => this.listPrint());
  }
  /** Goes with the goods: no cost on it. */
  private slip(): FinancePrintDoc {
    const f = this.form()!, back = f.kind === BACK, line = '…………………………', who = back ? 'Brought by' : 'Taken by';
    const blocks: FinancePrintDoc['blocks'] = [
      { kind: 'fields', fields: [['Number', f.voucherNo ?? 'Not saved yet'], ['Date', dmy(f.voucherDate)], ['Project', this.projectName()], ['Customer', f.customerName ?? ''], [back ? 'Into godown' : 'From godown', this.godownName()], [who, f.handledBy ?? ''], ['What for', f.note ?? '']] },
      { kind: 'table', columns: [{ title: '#' }, { title: 'Item' }, { title: 'Batch / serial numbers' }, ...(back ? [{ title: 'Issued on' }] : []), { title: 'Quantity', right: true }],
        rows: [...this.lines().map((l, n) => ({ cells: [String(n + 1), itemText(l), [batchText(l), l.serials.join(', ')].filter(Boolean).join(' · '), ...(back ? [l.issueNo ?? ''] : []), `${qtyText(l.qty)} ${l.unitSymbol ?? ''}`] })),
          { cls: 'total', cells: ['', 'Total', '', ...(back ? [''] : []), this.sum().qty] }] },
      { kind: 'note', text: `Given by ${line}   ·   Received by ${line}` },
    ];
    if (f.status === CANCELLED) blocks.unshift({ kind: 'note', text: `CANCELLED · Reason: ${f.cancelReason ?? ''}` });
    return { title: `${back ? 'Project Material Return' : 'Project Material Issue'} · ${f.voucherNo ?? 'New'}`, subtitle: `${this.projectName()} · ${dmy(f.voucherDate)}`, blocks };
  }
  private async allRows(): Promise<ProjectMaterialRow[]> {
    let rows: ProjectMaterialRow[] = [];
    for (let i = 0; i < 50; i++) {
      const r = await firstValueFrom(this.api.listProjectMaterial(this.query(rows.length, 1000)));
      if (!r.success || !r.data) throw new Error(r.message || 'Could not load the list.');
      rows = rows.concat(r.data.rows);
      if (!r.data.hasMore) break;
    }
    return rows;
  }
  private listTitle(): string { return this.tab() === 'back' ? 'Material taken back from projects' : 'Material issued to projects'; }
  private listFilter(): string {
    const { from, to } = this.dates();
    return [this.branchName(), this.projects().find(p => p.finProjectId === this.projectId())?.name, from && to ? `${dmy(from)} to ${dmy(to)}` : '', this.search().trim() ? `"${this.search().trim()}"` : ''].filter(Boolean).join(' · ');
  }
  private async listPrint(): Promise<FinancePrintDoc> {
    const rows = await this.allRows(), v = !!this.page()?.showValue, back = this.tab() === 'back', p = this.page();
    return {
      title: this.listTitle(), subtitle: this.listFilter(), landscape: true,
      blocks: [{ kind: 'table', columns: [{ title: 'Date' }, { title: 'Number', mono: true }, { title: 'Project' }, { title: 'Godown' }, { title: back ? 'Brought by' : 'Taken by' }, { title: 'Items' }, ...(v ? [{ title: 'Cost', right: true }] : []), { title: 'Status' }],
        rows: [...rows.map(r => ({ cells: [dmy(r.voucherDate), r.voucherNo ?? '', r.projectName ?? '', r.godown ?? '', r.handledBy ?? '', [r.items, rowQty(r)].filter(Boolean).join(' · '), ...(v ? [r.status === CANCELLED ? '—' : money(r.value)] : []), statusText(r)] })),
          { cls: 'total', cells: ['', '', this.countText(p?.vouchers ?? 0), '', '', '', ...(v ? [money(p?.value)] : []), ''] }] }],
    };
  }
  countText(n: number): string { return this.tab() === 'back' ? `${n} ${n === 1 ? 'return' : 'returns'}` : `${n} ${n === 1 ? 'issue' : 'issues'}`; }
  async onExcel(): Promise<void> {
    try {
      const v = !!this.page()?.showValue, back = this.tab() === 'back';
      const rows = (await this.allRows()).map(r => ({ date: dmy(r.voucherDate), no: r.voucherNo ?? '', project: r.projectName ?? '', godown: r.godown ?? '', who: r.handledBy ?? '', note: r.note ?? '', items: r.items ?? '', qty: r.unit ? +r.qty : null, unit: r.unit ?? '', value: r.status === CANCELLED ? null : +(r.value ?? 0), status: statusText(r), by: r.userName ?? '' }));
      await exportExcel({
        key: `project-material-${this.tab()}`, title: this.listTitle(), filters: this.listFilter(), companyName: '', rows, fileName: `Project-Material-${back ? 'Taken-back' : 'Issued'}-${this.dates().from}-${this.dates().to}.xlsx`,
        columns: [{ key: 'date', title: 'Date' }, { key: 'no', title: 'Number' }, { key: 'project', title: 'Project' }, { key: 'godown', title: 'Godown' }, { key: 'who', title: back ? 'Brought by' : 'Taken by' }, { key: 'note', title: 'What for' }, { key: 'items', title: 'Items' }, { key: 'qty', title: 'Quantity', kind: 'number' }, { key: 'unit', title: 'Unit' },
          ...(v ? [{ key: 'value' as const, title: 'Cost', kind: 'money' as const }] : []), { key: 'status', title: 'Status' }, { key: 'by', title: 'Entered by' }],
      });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }

  // ── keys ──

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented) return;
    if (this.cancelAsk()) { if (e.key === 'Escape') { e.preventDefault(); this.cancelAsk.set(false); } return; }
    if (this.serialLine()) { if (e.key === 'Escape') { e.preventDefault(); this.closeSerials(); } return; }
    if (this.picks()) { if (e.key === 'Escape') { e.preventDefault(); this.picks.set(null); } return; }
    const k = e.key.toLowerCase();
    if (e.altKey && !e.ctrlKey && k === 'r') { e.preventDefault(); this.takeBack(); return; }
    if (this.view() === 'form') {
      if (e.altKey && !e.ctrlKey && k === 'o') { e.preventDefault(); this.openPick(); return; }
      if (e.key === 'F2' && !e.altKey && !e.ctrlKey && this.editing()) { e.preventDefault(); this.focus('voucherDate'); return; }
      if (e.key !== 'Escape') return;
      e.preventDefault();
      if (this.editing()) this.onDiscard(); else this.goBack();
      return;
    }
    if (this.tab() === 'project') return;                    // the report has its own keys
    const t = e.target as HTMLElement | null;
    if (/^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(t?.tagName ?? '') && !t?.classList?.contains('find-box')) return;
    const n = this.rows().length;
    if (e.key === 'ArrowDown' && n) { e.preventDefault(); this.cursor.set(Math.min(n - 1, this.cursor() + 1)); }
    else if (e.key === 'ArrowUp' && n) { e.preventDefault(); this.cursor.set(Math.max(0, this.cursor() - 1)); }
    else if (e.key === 'Enter' && this.selectedRow()) { e.preventDefault(); this.open(this.selectedRow()!.voucherId); }
  }
  private focus(name: string): void { setTimeout(() => (this.host.nativeElement.querySelector(`[name="${name}"]`) as HTMLElement | null)?.focus(), 30); }
}
