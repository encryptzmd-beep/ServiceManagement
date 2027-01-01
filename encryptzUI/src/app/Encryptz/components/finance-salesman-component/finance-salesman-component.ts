import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { forkJoin } from 'rxjs';
import { FinanceAuditDto, GodownBranchDto, SalesmanDto, SalesmanUserDto } from '../../Models/FinanceModels';
import { AuthService } from '../../Auth/auth-service';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { FinanceHistoryComponent } from '../finance-shell-component/finance-history';
import { FinancePrintService, PrintRow } from '../finance-shell-component/finance-print';
import { TransactionMode, TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { DialogService } from '../../Services/dialog-service';

export interface SalesmanForm {
  salesmanId: number; locationId: number; name: string; code: string; mobile: string; email: string;
  userId: number | null; isActive: boolean; version?: number | null;
}

/** "9000000101" → "90000 00101". */
export function mobileText(m: string | null | undefined): string {
  return m && m.length === 10 ? `${m.slice(0, 5)} ${m.slice(5)}` : m ?? '';
}

/** The same checks the API makes, so the form says what is wrong before saving. */
export function salesmanProblem(f: SalesmanForm, salesmen: SalesmanDto[], users: SalesmanUserDto[], branchName: string): string | null {
  const name = f.name.trim();
  const code = f.code.trim().toUpperCase();
  const mobile = f.mobile.replace(/[\s-]/g, '');
  const others = salesmen.filter(s => s.salesmanId !== f.salesmanId && s.locationId === f.locationId);
  if (!name) return "Enter the salesman's name.";
  if (name.length > 60) return 'The name is at most 60 characters.';
  if (others.some(s => s.name.toLowerCase() === name.toLowerCase())) return `"${name}" is already a salesman in ${branchName}.`;
  if (code.length > 10) return 'The code is at most 10 characters.';
  if (code && !/^[A-Z0-9][A-Z0-9./-]*$/.test(code)) return 'The code has letters and digits, with . / or - (no spaces).';
  if (code && others.some(s => (s.code ?? '').toUpperCase() === code)) return `Code "${code}" is already used in ${branchName}.`;
  if (mobile && !/^[0-9]{10}$/.test(mobile)) return 'Enter a 10-digit mobile number.';
  if (f.email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim())) return 'Enter a valid e-mail address.';
  const linked = f.userId ? others.find(s => s.userId === f.userId) : null;
  if (linked) return `${users.find(u => u.userId === f.userId)?.fullName ?? 'This user'} is already linked to ${linked.name} in ${branchName}.`;
  return null;
}

/**
 * Finance › Masters › Salesman: the salesmen of each branch, with an optional link to an ERP staff user
 * (that user's sales vouchers fill in the salesman). Keys: Alt+N new, Alt+E edit, Ctrl+A save, Esc discard,
 * Alt+D deactivate, ↑ ↓ / PgUp PgDn move, Ctrl+F find.
 */
@Component({
  selector: 'app-finance-salesman',
  standalone: true,
  imports: [FormsModule, TransactionToolbarComponent, FinanceHistoryComponent],
  templateUrl: './finance-salesman-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-salesman-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceSalesmanComponent {
  private ask = inject(DialogService);
  private api = inject(FinanceService);
  private auth = inject(AuthService);
  private toasts = inject(ToastService);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);

  readonly mobileText = mobileText;
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  /** From Users & Roles (Finance › Salesman); the API checks every save again. */
  readonly canAdd = signal(false);
  readonly canChange = signal(false);
  readonly readOnly = computed(() => !this.canAdd() && !this.canChange());
  readonly branches = signal<GodownBranchDto[]>([]);
  readonly salesmen = signal<SalesmanDto[]>([]);
  readonly users = signal<SalesmanUserDto[]>([]);
  readonly branchId = signal<number | null>(null);
  readonly search = signal('');
  readonly showInactive = signal(false);
  readonly selectedId = signal<number | null>(null);
  readonly mode = signal<TransactionMode>('view');
  readonly form = signal<SalesmanForm | null>(null);
  readonly formError = signal('');
  readonly history = signal<FinanceAuditDto[] | null>(null);

  readonly branch = computed(() => this.branches().find(b => b.locationId === this.branchId()) ?? null);
  readonly branchName = computed(() => this.branch()?.locationName ?? '');
  readonly inBranch = computed(() => this.salesmen().filter(s => s.locationId === this.branchId()));
  readonly count = computed(() => this.inBranch().filter(s => s.isActive || this.showInactive()).length);
  readonly shown = computed(() => {
    const q = this.search().trim().toLowerCase();
    const digits = q.replace(/\s/g, '');
    return this.inBranch().filter(s =>
      (s.isActive || this.showInactive())
      && (!q || s.name.toLowerCase().includes(q) || (s.code ?? '').toLowerCase().includes(q)
          || (!!digits && (s.mobile ?? '').includes(digits)) || (s.userName ?? '').toLowerCase().includes(q)));
  });
  readonly selected = computed(() => this.salesmen().find(s => s.salesmanId === this.selectedId()) ?? null);
  readonly editing = computed(() => this.mode() !== 'view');
  readonly canSave = computed(() => this.editing() && (this.mode() === 'new' ? this.canAdd() : this.canChange()));

  // ── toolbar ──
  readonly toolbarMode = computed<TransactionMode>(() => this.mode() === 'new' ? 'edit' : this.mode());
  readonly label = computed(() => this.mode() === 'new' ? 'New salesman' : this.selected()?.name ?? 'Salesman');
  readonly canNew = computed(() => this.canAdd() && !!this.branchId());
  readonly canEdit = computed(() => this.canChange() && this.mode() === 'view' && !!this.selected());
  readonly canCancel = computed(() => this.canChange() && this.mode() === 'view' && !!this.selected());
  readonly cancelLabel = computed(() => this.selected()?.isActive === false ? 'Activate' : 'Deactivate');
  readonly position = computed(() => {
    const list = this.shown();
    const at = list.findIndex(s => s.salesmanId === this.selectedId());
    return { prev: at > 0 ? list[at - 1].salesmanId : null, next: at >= 0 && at < list.length - 1 ? list[at + 1].salesmanId : null };
  });

  constructor() { this.load(); }

  load(selectId?: number): void {
    this.loading.set(this.salesmen().length === 0 && this.branches().length === 0);
    forkJoin({ me: this.api.me(), page: this.api.getSalesmen() }).subscribe({
      next: r => {
        this.loading.set(false);
        if (!r.page.success || !r.page.data) { this.error.set(r.page.message || 'Could not load the salesmen.'); return; }
        this.canAdd.set(!!r.me.data?.salesman?.create);
        this.canChange.set(!!r.me.data?.salesman?.edit);
        const d = r.page.data;
        this.branches.set(d.branches ?? []);
        this.salesmen.set(d.salesmen ?? []);
        this.users.set(d.users ?? []);
        if (!this.branches().some(b => b.locationId === this.branchId()))
          this.branchId.set((this.branches().find(b => b.locationId === this.auth.selectedLocationId()) ?? this.branches().find(b => b.isHeadOffice) ?? this.branches()[0])?.locationId ?? null);
        const keep = selectId ?? this.selectedId();
        this.select(this.shown().some(s => s.salesmanId === keep) ? keep! : this.shown()[0]?.salesmanId ?? null);
      },
      error: () => { this.loading.set(false); this.error.set('Could not load the salesmen. Please try again.'); },
    });
  }

  setBranch(id: number): void {
    if (this.editing()) return;
    this.branchId.set(+id);
    this.select(this.shown()[0]?.salesmanId ?? null);
  }

  select(id: number | null): void {
    if (this.editing()) return;
    this.selectedId.set(id);
    this.history.set(null);
    if (id) this.api.getAudit('Salesman', id).subscribe(r => this.history.set(r.success && r.data ? r.data : []));
  }

  /** Users offered for the link: not already linked to another salesman of this branch. */
  readonly freeUsers = computed(() => {
    const f = this.form();
    const taken = new Set(this.inBranch().filter(s => s.salesmanId !== f?.salesmanId && s.userId).map(s => s.userId));
    return this.users().filter(u => !taken.has(u.userId));
  });

  // ── toolbar actions ──

  onNew(): void {
    if (!this.canNew() || this.editing()) return;
    this.form.set({ salesmanId: 0, locationId: this.branchId()!, name: '', code: '', mobile: '', email: '', userId: null, isActive: true });
    this.formError.set('');
    this.mode.set('new');
    this.focus('salesmanName');
  }

  onEdit(): void {
    const s = this.selected();
    if (!this.canEdit() || !s) return;
    this.form.set({ salesmanId: s.salesmanId, locationId: s.locationId, name: s.name, code: s.code ?? '', mobile: mobileText(s.mobile), email: s.email ?? '',
      userId: s.userId ?? null, isActive: s.isActive, version: s.version });
    this.formError.set('');
    this.mode.set('edit');
    this.focus('salesmanName');
  }

  onDiscard(): void { this.form.set(null); this.formError.set(''); this.mode.set('view'); }

  onSave(): void {
    const f = this.form();
    if (!f || !this.canSave() || this.busy()) return;
    const problem = salesmanProblem(f, this.salesmen(), this.users(), this.branchName());
    if (problem) { this.formError.set(problem); return; }
    this.saveSalesman({ ...f, name: f.name.trim(), code: f.code.trim().toUpperCase(), mobile: f.mobile.replace(/[\s-]/g, ''), email: f.email.trim() });
  }

  async onCancelDoc(): Promise<void> {
    const s = this.selected();
    if (!s || !this.canCancel()) return;
    const on = !s.isActive;
    if (!(await this.ask.confirm(`${on ? 'Activate' : 'Deactivate'} ${s.name}?`))) return;
    this.saveSalesman({ salesmanId: s.salesmanId, locationId: s.locationId, name: s.name, code: s.code ?? '', mobile: s.mobile ?? '', email: s.email ?? '',
      userId: s.userId ?? null, isActive: on, version: s.version });
  }

  private saveSalesman(body: SalesmanForm): void {
    this.busy.set(true);
    this.api.saveSalesman(body as Partial<SalesmanDto>).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { if (this.editing()) this.formError.set(r.message || 'Not saved.'); else this.toasts.flash(r.message || 'Not saved.', 'error'); return; }
        this.toasts.flash(r.message || 'Salesman saved.');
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

  /** Print (Alt+P): the salesmen of the branch as filtered, inside the tenant's letterhead. Never the screen. */
  onPrint(): void {
    const rows: PrintRow[] = this.shown().map(s => ({ cells: [
      s.name + (s.isActive ? '' : ' (inactive)'), s.code ?? '', mobileText(s.mobile), s.email ?? '', s.userName ?? '',
    ] }));
    this.printer.print({
      title: 'Salesmen',
      subtitle: [this.branchName(), `${rows.length} salesmen`].filter(Boolean).join(' · '),
      blocks: [{ kind: 'table', columns: [{ title: 'Salesman' }, { title: 'Code' }, { title: 'Mobile' }, { title: 'E-mail' }, { title: 'ERP user' }], rows }],
    });
  }
  onFind(): void { setTimeout(() => (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus()); }

  patch(change: Partial<SalesmanForm>): void {
    const f = this.form();
    if (!f) return;
    this.form.set({ ...f, ...change });
    this.formError.set('');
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
      if (field === 'Active') return String(v) === '1' ? 'Yes' : String(v) === '0' ? 'No' : String(v);
      if (field === 'Mobile') return mobileText(String(v));
      return String(v);
    };
    try {
      return (JSON.parse(a.changes || '[]') as { field: string; old: unknown; new: unknown }[])
        .map(c => ({ field: c.field, old: text(c.field, c.old), new: text(c.field, c.new) }));
    } catch { return []; }
  }

  private focus(name: string): void { setTimeout(() => (this.host.nativeElement.querySelector(`[name="${name}"]`) as HTMLElement | null)?.focus()); }
  private scrollSel(): void { setTimeout(() => (this.host.nativeElement.querySelector('.s.sel') as HTMLElement | null)?.scrollIntoView({ block: 'nearest' })); }
}
