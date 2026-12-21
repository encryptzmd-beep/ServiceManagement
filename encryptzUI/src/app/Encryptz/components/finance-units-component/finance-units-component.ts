import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { forkJoin } from 'rxjs';
import { FinanceAuditDto, UnitDto, UqcDto } from '../../Models/FinanceModels';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { FinanceHistoryComponent } from '../finance-shell-component/finance-history';
import { FinancePrintService, PrintRow } from '../finance-shell-component/finance-print';
import { TransactionMode, TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { DialogService } from '../../Services/dialog-service';

interface UnitForm { unitId: number; symbol: string; name: string; uqcCode: string; uqcFactor: number | null; decimals: number; isActive: boolean; version?: number | null; }

/** All · Standard (the 18 seeded units) · Own. */
export type UnitFilter = 'all' | 'system' | 'own';

/** A conversion as people read it: 50, 0.001, 12.5. */
export function factorText(n: number | null | undefined): string {
  if (n == null || !isFinite(n)) return '';
  return (+n.toFixed(6)).toLocaleString('en-IN', { maximumFractionDigits: 6 });
}

/** The same checks the API makes, so the form says what is wrong before saving. */
export function unitProblem(f: UnitForm, units: UnitDto[]): string | null {
  const symbol = f.symbol.trim().toUpperCase();
  if (!symbol) return 'Enter the symbol.';
  if (symbol.length > 15) return 'The symbol is at most 15 characters.';
  if (!/^[A-Z0-9][A-Z0-9./-]*$/.test(symbol)) return 'The symbol has letters and digits, with . / or - (no spaces).';
  if (units.some(u => u.unitId !== f.unitId && u.symbol.toUpperCase() === symbol)) return `"${symbol}" is already a unit.`;
  if (!f.name.trim()) return 'Enter the formal name.';
  if (!f.uqcCode) return 'Choose the GST UQC.';
  if (f.uqcFactor == null || !(f.uqcFactor > 0)) return 'Type what one unit is in the UQC (more than 0).';
  if (Math.round(f.uqcFactor * 1e6) / 1e6 !== f.uqcFactor) return 'The conversion has at most 6 decimals.';
  if (!(f.decimals >= 0 && f.decimals <= 4)) return 'Decimal places are 0 to 4.';
  return null;
}

/**
 * Finance › Masters › Units: units of measure with their GST UQC and conversion (1 BAG50 = 50 KGS).
 * 18 common units are seeded (symbol, UQC and conversion locked). No compound units: conversions
 * between units belong to the item (Items page). Keys: Alt+N new, Alt+E edit, Ctrl+A save, Esc discard,
 * Alt+D deactivate, ↑ ↓ / PgUp PgDn move, Ctrl+F find.
 */
@Component({
  selector: 'app-finance-units',
  standalone: true,
  imports: [FormsModule, TransactionToolbarComponent, FinanceHistoryComponent],
  templateUrl: './finance-units-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-units-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceUnitsComponent {
  private ask = inject(DialogService);
  private api = inject(FinanceService);
  private toasts = inject(ToastService);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  /** From Users & Roles (Finance › Units); the API checks every save again. */
  readonly canAdd = signal(false);
  readonly canChange = signal(false);
  readonly readOnly = computed(() => !this.canAdd() && !this.canChange());
  readonly units = signal<UnitDto[]>([]);
  readonly uqcs = signal<UqcDto[]>([]);
  readonly search = signal('');
  readonly filter = signal<UnitFilter>('all');
  readonly showInactive = signal(false);
  readonly selectedId = signal<number | null>(null);
  readonly mode = signal<TransactionMode>('view');
  readonly form = signal<UnitForm | null>(null);
  readonly formError = signal('');
  readonly history = signal<FinanceAuditDto[] | null>(null);

  readonly counts = computed(() => {
    const live = this.units().filter(u => u.isActive || this.showInactive());
    return { all: live.length, system: live.filter(u => u.isSystem).length, own: live.filter(u => !u.isSystem).length };
  });
  readonly shown = computed(() => {
    const q = this.search().trim().toLowerCase();
    const f = this.filter();
    return this.units().filter(u =>
      (u.isActive || this.showInactive())
      && (f === 'all' || (f === 'system') === u.isSystem)
      && (!q || u.symbol.toLowerCase().includes(q) || u.name.toLowerCase().includes(q)
          || u.uqcCode.toLowerCase().includes(q) || (u.uqcName ?? '').toLowerCase().includes(q)));
  });
  readonly selected = computed(() => this.units().find(u => u.unitId === this.selectedId()) ?? null);
  readonly editing = computed(() => this.mode() !== 'view');
  readonly canSave = computed(() => this.editing() && (this.mode() === 'new' ? this.canAdd() : this.canChange()));
  /** A standard unit keeps its symbol, UQC and conversion. */
  readonly locked = computed(() => this.mode() === 'edit' && !!this.selected()?.isSystem);
  readonly formSymbol = computed(() => (this.form()?.symbol || '').trim().toUpperCase() || 'unit');
  /** "In GST returns, 10 QTL are reported as 1,000 KGS." */
  readonly example = computed(() => {
    const f = this.form();
    if (!f?.uqcCode || !(f.uqcFactor != null && f.uqcFactor > 0)) return '';
    return `In GST returns, 10 ${this.formSymbol()} are reported as ${factorText(10 * f.uqcFactor)} ${f.uqcCode}.`;
  });

  // ── toolbar ──
  readonly toolbarMode = computed<TransactionMode>(() => this.mode() === 'new' ? 'edit' : this.mode());
  readonly label = computed(() => this.mode() === 'new' ? 'New unit' : this.selected()?.symbol ?? 'Units');
  readonly canEdit = computed(() => this.canChange() && this.mode() === 'view' && !!this.selected());
  readonly canCancel = computed(() => this.canChange() && this.mode() === 'view' && !!this.selected());
  readonly cancelLabel = computed(() => this.selected()?.isActive === false ? 'Activate' : 'Deactivate');
  readonly position = computed(() => {
    const list = this.shown();
    const at = list.findIndex(u => u.unitId === this.selectedId());
    return { prev: at > 0 ? list[at - 1].unitId : null, next: at >= 0 && at < list.length - 1 ? list[at + 1].unitId : null };
  });

  constructor() { this.load(); }

  load(selectId?: number): void {
    this.loading.set(this.units().length === 0);
    forkJoin({ me: this.api.me(), units: this.api.getUnits(), uqcs: this.api.getUqcs() }).subscribe({
      next: r => {
        this.loading.set(false);
        if (!r.units.success) { this.error.set(r.units.message || 'Could not load the units.'); return; }
        this.canAdd.set(!!r.me.data?.units?.create);
        this.canChange.set(!!r.me.data?.units?.edit);
        this.units.set(r.units.data ?? []);
        this.uqcs.set(r.uqcs.data ?? []);
        this.select(selectId ?? this.selectedId() ?? this.shown()[0]?.unitId ?? null);
      },
      error: () => { this.loading.set(false); this.error.set('Could not load the units. Please try again.'); },
    });
  }

  select(id: number | null): void {
    if (this.editing()) return;
    this.selectedId.set(id);
    this.history.set(null);
    if (id) this.api.getAudit('Unit', id).subscribe(r => this.history.set(r.success && r.data ? r.data : []));
  }

  setFilter(f: UnitFilter): void { this.filter.set(f); }
  uqcLabel(code: string): string { const q = this.uqcs().find(x => x.code === code); return q ? `${q.code} · ${q.name}` : code; }
  readonly factor = factorText;

  // ── toolbar actions ──

  onNew(): void {
    if (!this.canAdd() || this.editing()) return;
    this.form.set({ unitId: 0, symbol: '', name: '', uqcCode: '', uqcFactor: 1, decimals: 0, isActive: true });
    this.formError.set('');
    this.mode.set('new');
    this.focus('symbol');
  }

  onEdit(): void {
    const u = this.selected();
    if (!this.canEdit() || !u) return;
    this.form.set({ unitId: u.unitId, symbol: u.symbol, name: u.name, uqcCode: u.uqcCode, uqcFactor: u.uqcFactor, decimals: u.decimals, isActive: u.isActive, version: u.version });
    this.formError.set('');
    this.mode.set('edit');
    this.focus(u.isSystem ? 'unitName' : 'symbol');
  }

  onDiscard(): void { this.form.set(null); this.formError.set(''); this.mode.set('view'); }

  onSave(): void {
    const f = this.form();
    if (!f || !this.canSave() || this.busy()) return;
    const problem = unitProblem(f, this.units());
    if (problem) { this.formError.set(problem); return; }
    this.saveUnit({ ...f, symbol: f.symbol.trim().toUpperCase(), name: f.name.trim() });
  }

  async onCancelDoc(): Promise<void> {
    const u = this.selected();
    if (!u || !this.canCancel()) return;
    const on = !u.isActive;
    if (!(await this.ask.confirm(`${on ? 'Activate' : 'Deactivate'} ${u.symbol}?`))) return;
    this.saveUnit({ unitId: u.unitId, symbol: u.symbol, name: u.name, uqcCode: u.uqcCode, uqcFactor: u.uqcFactor, decimals: u.decimals, isActive: on, version: u.version });
  }

  private saveUnit(body: UnitForm): void {
    this.busy.set(true);
    this.api.saveUnit(body as Partial<UnitDto>).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { if (this.editing()) this.formError.set(r.message || 'Not saved.'); else this.toasts.flash(r.message || 'Not saved.', 'error'); return; }
        this.toasts.flash(r.message || 'Unit saved.');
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

  /** Print (Alt+P): the units as filtered, inside the tenant's letterhead. Never the screen. */
  onPrint(): void {
    const rows: PrintRow[] = this.shown().map(u => ({ cells: [
      u.symbol + (u.isSystem ? '' : ' (own)') + (u.isActive ? '' : ' (inactive)'), u.name, `${u.uqcCode} · ${u.uqcName ?? ''}`,
      `${this.factor(u.uqcFactor)} ${u.uqcCode}`, String(u.decimals),
    ] }));
    const q = this.search().trim();
    this.printer.print({
      title: 'Units',
      subtitle: [{ all: 'All units', system: 'Standard units', own: 'Own units' }[this.filter()], q ? 'Find: ' + q : '', `${rows.length} units`].filter(Boolean).join(' · '),
      blocks: [{ kind: 'table', columns: [{ title: 'Symbol' }, { title: 'Formal name' }, { title: 'GST UQC' }, { title: '1 unit =' }, { title: 'Decimals', right: true }], rows }],
    });
  }
  onFind(): void { setTimeout(() => (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus()); }

  patch(change: Partial<UnitForm>): void {
    const f = this.form();
    if (!f) return;
    this.form.set({ ...f, ...change });
    this.formError.set('');
  }
  setFactor(v: string | number | null): void {
    const n = v === '' || v == null ? null : Number(v);
    this.patch({ uqcFactor: n != null && isFinite(n) ? n : null });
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
      return String(v);
    };
    try {
      return (JSON.parse(a.changes || '[]') as { field: string; old: unknown; new: unknown }[])
        .map(c => ({ field: c.field, old: text(c.field, c.old), new: text(c.field, c.new) }));
    } catch { return []; }
  }

  private focus(name: string): void { setTimeout(() => (this.host.nativeElement.querySelector(`[name="${name}"]`) as HTMLElement | null)?.focus()); }
  private scrollSel(): void { setTimeout(() => (this.host.nativeElement.querySelector('.u.sel') as HTMLElement | null)?.scrollIntoView({ block: 'nearest' })); }
}
