import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import { FinanceAuditDto, GodownBranchDto, GodownDto, LedgerRowDto } from '../../Models/FinanceModels';
import { AuthService } from '../../Auth/auth-service';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { LedgerPopupComponent, isCreateKey } from '../finance-ledgers-component/ledger-popup';
import { LedgerPopupRequest } from '../finance-ledgers-component/finance-ledgers-component';
import { FinanceHistoryComponent } from '../finance-shell-component/finance-history';
import { FinancePrintService, PrintRow } from '../finance-shell-component/finance-print';
import { TransactionMode, TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { DialogService } from '../../Services/dialog-service';

export interface GodownForm {
  godownId: number; locationId: number; name: string; kind: number; ledgerId: number | null; ledgerName: string | null;
  address: string; isDefault: boolean; isActive: boolean; version?: number | null;
}

/** All · Own · System (Main godown, In transit). */
export type GodownFilter = 'all' | 'own' | 'system';

export const IN_TRANSIT = 9;
export const JOB_WORKER = 5;
/** The types a person may pick (In transit is the system's own). */
export const GODOWN_KINDS: { id: number; label: string }[] = [
  { id: 1, label: 'Main' }, { id: 2, label: 'Store' }, { id: 3, label: 'Shop' }, { id: 4, label: 'Production' }, { id: 5, label: 'Job worker' },
];
export function kindName(kind: number): string { return kind === IN_TRANSIT ? 'In transit' : GODOWN_KINDS.find(k => k.id === kind)?.label ?? String(kind); }

/** The same checks the API makes, so the form says what is wrong before saving. */
export function godownProblem(f: GodownForm, godowns: GodownDto[], branchName: string): string | null {
  const name = f.name.trim();
  if (!name) return 'Enter the godown name.';
  if (name.length > 60) return 'The name is at most 60 characters.';
  if (godowns.some(g => g.godownId !== f.godownId && g.locationId === f.locationId && g.name.toLowerCase() === name.toLowerCase()))
    return `"${name}" is already a godown in ${branchName}.`;
  if (!GODOWN_KINDS.some(k => k.id === f.kind)) return 'Choose the type of godown.';
  if (f.kind === JOB_WORKER && !f.ledgerId) return "Pick the job worker's ledger.";
  if (f.address.trim().length > 250) return 'The address is at most 250 characters.';
  return null;
}

/**
 * Finance › Masters › Godowns: the godowns of each branch. Every branch has one default (★) and its own
 * In transit (locked, used only by branch transfers). New godowns only when Finance Settings › Inventory ›
 * Multiple godowns is on. Keys: Alt+N new, Alt+E edit, Ctrl+A save, Esc discard, Alt+D deactivate,
 * ↑ ↓ / PgUp PgDn move, Ctrl+F find.
 */
@Component({
  selector: 'app-finance-godowns',
  standalone: true,
  imports: [FormsModule, RouterLink, TransactionToolbarComponent, FinanceHistoryComponent, LedgerPopupComponent],
  templateUrl: './finance-godowns-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-godowns-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceGodownsComponent {
  private ask = inject(DialogService);
  private api = inject(FinanceService);
  private auth = inject(AuthService);
  private toasts = inject(ToastService);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);

  readonly kinds = GODOWN_KINDS;
  readonly kindName = kindName;
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  /** From Users & Roles (Finance › Godowns); the API checks every save again. */
  readonly canAdd = signal(false);
  readonly canChange = signal(false);
  readonly readOnly = computed(() => !this.canAdd() && !this.canChange());
  readonly multiple = signal(false);
  readonly branches = signal<GodownBranchDto[]>([]);
  readonly godowns = signal<GodownDto[]>([]);
  readonly branchId = signal<number | null>(null);
  readonly search = signal('');
  readonly filter = signal<GodownFilter>('all');
  readonly showInactive = signal(false);
  readonly selectedId = signal<number | null>(null);
  readonly mode = signal<TransactionMode>('view');
  readonly form = signal<GodownForm | null>(null);
  readonly formError = signal('');
  readonly history = signal<FinanceAuditDto[] | null>(null);
  // the job worker's ledger picker
  readonly partyText = signal('');
  readonly partyOpen = signal(false);
  /** Alt+C in the party box: the Ledger form in a popup (Create on Finance Ledgers). */
  readonly canNewLedger = signal(false);
  readonly ledgerAsk = signal<LedgerPopupRequest | null>(null);
  readonly partyMatches = signal<LedgerRowDto[]>([]);
  readonly partyCursor = signal(0);
  private partySeq = 0;

  readonly branch = computed(() => this.branches().find(b => b.locationId === this.branchId()) ?? null);
  readonly branchName = computed(() => this.branch()?.locationName ?? '');
  readonly gstNote = computed(() => `GSTIN and state come from the branch ${this.branchName()}${this.branch()?.gstin ? ' (' + this.branch()!.gstin + ')' : ''}.`);
  readonly inBranch = computed(() => this.godowns().filter(g => g.locationId === this.branchId()));
  readonly counts = computed(() => {
    const live = this.inBranch().filter(g => g.isActive || this.showInactive());
    return { all: live.length, own: live.filter(g => !g.isSystem).length, system: live.filter(g => g.isSystem).length };
  });
  readonly shown = computed(() => {
    const q = this.search().trim().toLowerCase();
    const f = this.filter();
    return this.inBranch().filter(g =>
      (g.isActive || this.showInactive())
      && (f === 'all' || (f === 'system') === g.isSystem)
      && (!q || g.name.toLowerCase().includes(q) || (g.address ?? '').toLowerCase().includes(q) || (g.ledgerName ?? '').toLowerCase().includes(q)));
  });
  readonly selected = computed(() => this.godowns().find(g => g.godownId === this.selectedId()) ?? null);
  readonly editing = computed(() => this.mode() !== 'view');
  readonly canSave = computed(() => this.editing() && (this.mode() === 'new' ? this.canAdd() : this.canChange()));
  /** In transit: nothing can change. */
  readonly transit = computed(() => this.selected()?.kind === IN_TRANSIT);
  /** The default stays the default until another takes it. */
  readonly defaultLocked = computed(() => this.mode() === 'edit' && !!this.selected()?.isDefault);

  // ── toolbar ──
  readonly toolbarMode = computed<TransactionMode>(() => this.mode() === 'new' ? 'edit' : this.mode());
  readonly label = computed(() => this.mode() === 'new' ? 'New godown' : this.selected()?.name ?? 'Godowns');
  readonly canNew = computed(() => this.canAdd() && this.multiple() && !!this.branchId());
  readonly canEdit = computed(() => this.canChange() && this.mode() === 'view' && !!this.selected() && !this.transit());
  readonly canCancel = computed(() => this.canChange() && this.mode() === 'view' && !!this.selected() && !this.transit() && !this.selected()!.isDefault);
  readonly cancelLabel = computed(() => this.selected()?.isActive === false ? 'Activate' : 'Deactivate');
  readonly position = computed(() => {
    const list = this.shown();
    const at = list.findIndex(g => g.godownId === this.selectedId());
    return { prev: at > 0 ? list[at - 1].godownId : null, next: at >= 0 && at < list.length - 1 ? list[at + 1].godownId : null };
  });

  /** What is in the selected godown, in words; null while it loads. */
  readonly stock = signal<string | null>(null);

  constructor() { this.load(); }

  load(selectId?: number): void {
    this.loading.set(this.godowns().length === 0);
    forkJoin({ me: this.api.me(), page: this.api.getGodowns() }).subscribe({
      next: r => {
        this.loading.set(false);
        if (!r.page.success || !r.page.data) { this.error.set(r.page.message || 'Could not load the godowns.'); return; }
        this.canAdd.set(!!r.me.data?.godowns?.create);
        this.canNewLedger.set(!!r.me.data?.ledgers?.create);
        this.canChange.set(!!r.me.data?.godowns?.edit);
        const d = r.page.data;
        this.multiple.set(d.multipleGodowns);
        this.branches.set(d.branches ?? []);
        this.godowns.set(d.godowns ?? []);
        if (!this.branches().some(b => b.locationId === this.branchId()))
          this.branchId.set((this.branches().find(b => b.locationId === this.auth.selectedLocationId()) ?? this.branches().find(b => b.isHeadOffice) ?? this.branches()[0])?.locationId ?? null);
        const keep = selectId ?? this.selectedId();
        this.select(this.shown().some(g => g.godownId === keep) ? keep! : this.shown()[0]?.godownId ?? null);
      },
      error: () => { this.loading.set(false); this.error.set('Could not load the godowns. Please try again.'); },
    });
  }

  setBranch(id: number): void {
    if (this.editing()) return;
    this.branchId.set(+id);
    this.select(this.shown()[0]?.godownId ?? null);
  }

  select(id: number | null): void {
    if (this.editing()) return;
    this.selectedId.set(id);
    this.history.set(null);
    this.stock.set(null);
    if (id) this.api.godownInUse(id).subscribe({ next: r => { if (this.selectedId() === id) this.stock.set(r.data || 'None'); }, error: () => {} });
    if (id) this.api.getAudit('Godown', id).subscribe(r => this.history.set(r.success && r.data ? r.data : []));
  }

  setFilter(f: GodownFilter): void { this.filter.set(f); }

  // ── toolbar actions ──

  onNew(): void {
    if (!this.canNew() || this.editing()) return;
    this.form.set({ godownId: 0, locationId: this.branchId()!, name: '', kind: 2, ledgerId: null, ledgerName: null, address: '', isDefault: false, isActive: true });
    this.formError.set('');
    this.mode.set('new');
    this.focus('godownName');
  }

  onEdit(): void {
    const g = this.selected();
    if (!this.canEdit() || !g) return;
    this.form.set({ godownId: g.godownId, locationId: g.locationId, name: g.name, kind: g.kind, ledgerId: g.ledgerId ?? null, ledgerName: g.ledgerName ?? null,
      address: g.address ?? '', isDefault: g.isDefault, isActive: g.isActive, version: g.version });
    this.formError.set('');
    this.mode.set('edit');
    this.focus('godownName');
  }

  onDiscard(): void { this.form.set(null); this.formError.set(''); this.partyOpen.set(false); this.mode.set('view'); }

  onSave(): void {
    const f = this.form();
    if (!f || !this.canSave() || this.busy()) return;
    const problem = godownProblem(f, this.godowns(), this.branchName());
    if (problem) { this.formError.set(problem); return; }
    this.saveGodown({ ...f, name: f.name.trim(), address: f.address.trim(), ledgerId: f.kind === JOB_WORKER ? f.ledgerId : null });
  }

  async onCancelDoc(): Promise<void> {
    const g = this.selected();
    if (!g || !this.canCancel()) return;
    const on = !g.isActive;
    if (!(await this.ask.confirm(`${on ? 'Activate' : 'Deactivate'} ${g.name}?`))) return;
    this.saveGodown({ godownId: g.godownId, locationId: g.locationId, name: g.name, kind: g.kind, ledgerId: g.ledgerId ?? null, ledgerName: g.ledgerName ?? null,
      address: g.address ?? '', isDefault: false, isActive: on, version: g.version });
  }

  private saveGodown(body: GodownForm): void {
    this.busy.set(true);
    this.api.saveGodown(body as Partial<GodownDto>).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { if (this.editing()) this.formError.set(r.message || 'Not saved.'); else this.toasts.flash(r.message || 'Not saved.', 'error'); return; }
        this.toasts.flash(r.message || 'Godown saved.');
        if (!body.isActive) this.showInactive.set(true);
        this.form.set(null);
        this.formError.set('');
        this.mode.set('view');
        this.load(r.data ?? undefined);
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not saved.', 'error'); },
    });
  }

  onPrevious(): void { const id = this.position().prev; if (id) { this.select(id); this.scrollSel(); } }
  onNext(): void { const id = this.position().next; if (id) { this.select(id); this.scrollSel(); } }

  /** Print (Alt+P): the godowns of the branch as filtered, inside the tenant's letterhead. Never the screen. */
  onPrint(): void {
    const rows: PrintRow[] = this.shown().map(g => ({ cells: [
      g.name + (g.isDefault ? ' ★' : '') + (g.isActive ? '' : ' (inactive)'), kindName(g.kind) + (g.ledgerName ? ' · ' + g.ledgerName : ''),
      g.address || 'Branch address',
    ] }));
    this.printer.print({
      title: 'Godowns',
      subtitle: [this.branchName(), `${rows.length} godowns`].filter(Boolean).join(' · '),
      blocks: [{ kind: 'table', columns: [{ title: 'Godown' }, { title: 'Type' }, { title: 'Address' }], rows }],
    });
  }
  onFind(): void { setTimeout(() => (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus()); }

  patch(change: Partial<GodownForm>): void {
    const f = this.form();
    if (!f) return;
    this.form.set({ ...f, ...change });
    this.formError.set('');
  }
  setKind(kind: number): void {
    this.patch({ kind: +kind, ...(+kind !== JOB_WORKER ? { ledgerId: null, ledgerName: null } : {}) });
  }

  // ── the job worker's ledger: party ledgers, found as you type ──

  partyInput(v: string): void { this.partyText.set(v); this.partyOpen.set(true); this.partyCursor.set(0); this.searchParties(v); }
  partyFocus(): void { this.partyOpen.set(true); this.searchParties(this.partyText()); }
  partyBlur(): void { setTimeout(() => this.partyOpen.set(false), 120); }
  partyKey(e: KeyboardEvent): void {
    const list = this.partyMatches();
    if (isCreateKey(e)) { e.preventDefault(); e.stopPropagation(); this.openCreate(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!this.partyOpen()) { this.partyFocus(); return; }
      const n = list.length;
      if (n) this.partyCursor.set((this.partyCursor() + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
    } else if (e.key === 'Enter' && this.partyOpen()) {
      e.preventDefault();
      const l = list[this.partyCursor()];
      if (l) this.pickParty(l);
      else if (this.partyText().trim() && this.canNewLedger()) this.openCreate();
    } else if (e.key === 'Escape' && this.partyOpen()) {
      e.preventDefault();
      e.stopPropagation();
      this.partyOpen.set(false);
    }
  }
  pickParty(l: LedgerRowDto | null): void {
    this.patch({ ledgerId: l?.ledgerId ?? null, ledgerName: l?.name ?? null });
    this.partyOpen.set(false);
    this.partyText.set('');
  }
  /** Alt+C: a new party ledger (a job worker starts as a supplier) in a popup; the godown form stays as typed. */
  openCreate(): void {
    if (!this.canNewLedger()) { this.toasts.flash('You cannot create ledgers. Ask the owner to tick Create on Finance Ledgers in Users & Roles.', 'error'); return; }
    this.partyOpen.set(false);
    this.ledgerAsk.set({ name: this.partyText().trim(), party: 2, from: 'Godowns · job worker' });
  }
  onLedgerCreated(l: LedgerRowDto): void { this.ledgerAsk.set(null); this.pickParty(l); }
  onLedgerClosed(): void { this.ledgerAsk.set(null); setTimeout(() => (document.getElementById('gd-party') as HTMLElement | null)?.focus()); }

  private searchParties(q: string): void {
    const seq = ++this.partySeq;
    this.api.listLedgers({ search: q.trim() || undefined, filter: 'party', take: 20 }).subscribe({
      next: r => { if (seq === this.partySeq) this.partyMatches.set(r.data?.rows ?? []); },
      error: () => { if (seq === this.partySeq) this.partyMatches.set([]); },
    });
  }

  /** Esc = Discard; ↑ ↓ move in the list. */
  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented) return;
    if (e.key === 'Escape' && this.editing()) { e.preventDefault(); this.onDiscard(); return; }
    const t = e.target as HTMLElement | null;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? '') && !t?.classList?.contains('find-box');
    if (typing || this.editing()) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); this.onNext(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); this.onPrevious(); }
    else if (e.key === 'Enter' && this.selected() && t?.classList?.contains('find-box') !== true) { e.preventDefault(); this.onEdit(); }
  }

  /** For the History timeline (keeps `this`). */
  readonly historyOf = (a: FinanceAuditDto) => this.changesOf(a);

  changesOf(a: FinanceAuditDto): { field: string; old: string; new: string }[] {
    const text = (field: string, v: unknown) => {
      if (v === '' || v == null) return '—';
      if (field === 'Active' || field === 'Default') return String(v) === '1' ? 'Yes' : String(v) === '0' ? 'No' : String(v);
      return String(v);
    };
    try {
      return (JSON.parse(a.changes || '[]') as { field: string; old: unknown; new: unknown }[])
        .map(c => ({ field: c.field, old: text(c.field, c.old), new: text(c.field, c.new) }));
    } catch { return []; }
  }

  private focus(name: string): void { setTimeout(() => (this.host.nativeElement.querySelector(`[name="${name}"]`) as HTMLElement | null)?.focus()); }
  private scrollSel(): void { setTimeout(() => (this.host.nativeElement.querySelector('.g.sel') as HTMLElement | null)?.scrollIntoView({ block: 'nearest' })); }
}
