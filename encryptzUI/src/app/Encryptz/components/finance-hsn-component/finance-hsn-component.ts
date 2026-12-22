import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { forkJoin } from 'rxjs';
import { HsnDetail, HsnImportRow, HsnListRow, HsnMode, HsnRateAdd, HsnSave, HsnStdChange } from '../../Models/HsnModels';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { FinancePrintService, PrintRow } from '../finance-shell-component/finance-print';
import { TransactionMode, TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { HsnRateDialogComponent } from '../shared/hsn/hsn-rate-dialog';
import { HsnRateTableComponent } from '../shared/hsn/hsn-rate-table';
import { IMPORT_COLUMNS, MAX_IMPORT_ROWS, cessText, condText, dmy, downloadSheet, importRows, inForce, rateText, readSheet, splitText, todayIso } from '../shared/hsn/hsn-rules';

type Tab = 'list' | 'changes';

/** The same checks the API makes on an own code. */
export function ownCodeProblem(f: HsnSave): string | null {
  const code = f.code.replace(/[\s.]/g, '').toUpperCase();
  if (f.hsnSacId === 0 && !/^[A-Z0-9]{2,20}$/.test(code)) return 'The code is 2 to 20 letters or digits.';
  if (!f.description.trim()) return 'Enter the description.';
  if (f.uqc && !/^[A-Za-z]{3}$/.test(f.uqc.trim())) return 'The unit (UQC) is 3 letters, like NOS or KGS.';
  return null;
}

/** What a standard change is, in words: "New code", "18% from 01-04-2027". */
export function stdChangeText(c: HsnStdChange): string {
  if (c.action === 'Created') return 'New code';
  const when = c.condType ? ` (${condText({ condType: c.condType, condValue: c.condValue, condText: c.condText })})` : '';
  return `${rateText(c.gstRate, c.gstRate)} from ${dmy(c.fromDate)}${when}`;
}

/**
 * Finance › Masters › HSN / SAC (page 22; approved mock docs/mockups/hsn-sac.html, screens 5, 5b, 6).
 * On the Encryptz standard list it is read only and always current. On the tenant's own list codes and
 * rate changes are added here (rights on this menu), and "Standard changes" offers what Encryptz changed
 * since the copy, to take or ignore. Which list is used is chosen in Finance › Settings › GST (owner).
 * Keys: Alt+N new code, Alt+E edit, Ctrl+A save, Esc discard, Alt+R add rate change, ↑ ↓ move, Ctrl+F find, Alt+P print.
 */
@Component({
  selector: 'app-finance-hsn',
  standalone: true,
  imports: [FormsModule, TransactionToolbarComponent, HsnRateDialogComponent, HsnRateTableComponent],
  templateUrl: './finance-hsn-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-hsn-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceHsnComponent {
  private api = inject(FinanceService);
  private toasts = inject(ToastService);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly mode = signal<HsnMode | null>(null);
  readonly own = computed(() => this.mode()?.mode === 'Own');
  readonly canAdd = signal(false);
  readonly canChange = signal(false);
  readonly rows = signal<HsnListRow[]>([]);
  readonly total = signal(0);
  readonly search = signal('');
  readonly kind = signal<'' | 'G' | 'S'>('');
  readonly status = signal('');
  readonly tab = signal<Tab>('list');
  readonly selectedCode = signal<string | null>(null);
  readonly detail = signal<HsnDetail | null>(null);
  readonly today = todayIso();

  readonly edit = signal<TransactionMode>('view');
  readonly form = signal<HsnSave | null>(null);
  readonly formError = signal('');
  readonly rateOpen = signal(false);
  readonly rateError = signal('');

  readonly changes = signal<HsnStdChange[]>([]);
  readonly changeId = signal<number | null>(null);
  readonly change = computed(() => this.changes().find(c => c.hsnSacChangeId === this.changeId()) ?? null);

  readonly importOpen = signal(false);
  readonly importRowsList = signal<HsnImportRow[]>([]);
  readonly importChecked = signal(false);
  readonly importError = signal('');
  readonly importReady = computed(() => this.importRowsList().filter(r => r.ready).length);

  readonly d = dmy;
  readonly split = splitText;
  readonly cess = cessText;
  readonly cond = condText;
  readonly changeText = stdChangeText;

  readonly editing = computed(() => this.edit() !== 'view');
  readonly selected = computed(() => this.rows().find(r => r.code === this.selectedCode()) ?? null);
  readonly notVerified = computed(() => this.detail()?.rates.some(r => !r.isVerified && inForce(r, this.today)) ?? false);
  readonly label = computed(() => this.edit() === 'new' ? 'New code' : this.selectedCode() ?? 'HSN / SAC');
  readonly canNew = computed(() => this.own() && this.canAdd() && !this.editing() && this.tab() === 'list');
  readonly canEdit = computed(() => this.own() && this.canChange() && !this.editing() && !!this.detail() && this.tab() === 'list');
  readonly canSave = computed(() => this.editing() && (this.edit() === 'new' ? this.canAdd() : this.canChange()));
  readonly position = computed(() => {
    const list = this.rows();
    const at = list.findIndex(r => r.code === this.selectedCode());
    return { prev: at > 0 ? at - 1 : null, next: at >= 0 && at < list.length - 1 ? at + 1 : null };
  });
  /** The standard rates in force today, for "Differs from standard". */
  readonly stdToday = computed(() => (this.detail()?.standardRates ?? []).filter(r => inForce(r, this.today)));
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor() { this.start(); }

  start(): void {
    this.loading.set(true);
    forkJoin({ me: this.api.me(), mode: this.api.hsnMode() }).subscribe({
      next: r => {
        if (!r.mode.success) { this.loading.set(false); this.error.set(r.mode.message || 'Could not load the HSN / SAC list.'); return; }
        this.canAdd.set(!!r.me.data?.hsn?.create);
        this.canChange.set(!!r.me.data?.hsn?.edit);
        this.mode.set(r.mode.data ?? null);
        this.load();
      },
      error: () => { this.loading.set(false); this.error.set('Could not load the HSN / SAC list. Please try again.'); },
    });
  }

  load(more = false, selectCode?: string): void {
    this.api.hsnList({ search: this.search(), kind: this.kind(), status: this.status(), skip: more ? this.rows().length : 0, take: 50 }).subscribe({
      next: r => {
        this.loading.set(false);
        if (!r.success) { this.error.set(r.message || 'Could not load the list.'); return; }
        this.error.set('');
        const rows = r.data?.rows ?? [];
        this.rows.set(more ? [...this.rows(), ...rows] : rows);
        this.total.set(r.data?.total ?? 0);
        if (!more) this.open(selectCode ?? (rows.some(x => x.code === this.selectedCode()) ? this.selectedCode() : rows[0]?.code ?? null));
      },
      error: () => { this.loading.set(false); this.error.set('Could not load the list. Please try again.'); },
    });
  }

  loadChanges(): void {
    this.api.hsnStandardChanges().subscribe(r => {
      const list = r.success ? r.data ?? [] : [];
      this.changes.set(list);
      if (!list.some(c => c.hsnSacChangeId === this.changeId())) this.changeId.set(list[0]?.hsnSacChangeId ?? null);
      const m = this.mode();
      if (m) this.mode.set({ ...m, pendingChanges: list.length });
    });
  }

  onSearch(v: string): void {
    this.search.set(v);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.load(), 300);
  }
  setKind(k: '' | 'G' | 'S'): void { this.kind.set(k); this.load(); }
  setStatus(s: string): void { this.status.set(this.status() === s ? '' : s); this.load(); }
  setTab(t: Tab): void { if (this.editing()) return; this.tab.set(t); if (t === 'changes') this.loadChanges(); }

  open(code: string | null): void {
    if (this.editing()) return;
    this.selectedCode.set(code);
    this.detail.set(null);
    if (code) this.api.hsnGet(code).subscribe(r => { if (r.success && this.selectedCode() === code) this.detail.set(r.data ?? null); });
  }

  rateTag(r: HsnListRow): string { return r.allVerified === false ? 'Not verified' : ''; }

  // ── toolbar ──
  onNew(): void {
    if (!this.canNew()) return;
    this.form.set({ hsnSacId: 0, code: '', kind: 'G', description: '', uqc: null, isActive: true, version: null });
    this.formError.set('');
    this.edit.set('new');
    this.focus('hsnCode');
  }
  onEdit(): void {
    const h = this.detail()?.head;
    if (!this.canEdit() || !h) return;
    this.form.set({ hsnSacId: h.hsnSacId, code: h.code, kind: h.kind, description: h.description, uqc: h.uqc, isActive: h.isActive, version: h.version });
    this.formError.set('');
    this.edit.set('edit');
    this.focus('hsnDesc');
  }
  onDiscard(): void { this.form.set(null); this.formError.set(''); this.edit.set('view'); }
  patch(c: Partial<HsnSave>): void { const f = this.form(); if (f) { this.form.set({ ...f, ...c }); this.formError.set(''); } }

  onSave(): void {
    const f = this.form();
    if (!f || !this.canSave() || this.busy()) return;
    const p = ownCodeProblem(f);
    if (p) { this.formError.set(p); return; }
    const code = f.code.replace(/[\s.]/g, '').toUpperCase();
    this.busy.set(true);
    this.api.hsnSave({ ...f, code, uqc: f.uqc?.trim().toUpperCase() || null }).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { this.formError.set(r.message || 'Not saved.'); return; }
        this.toasts.flash(r.message || 'Saved.');
        this.onDiscard();
        this.refreshMode();
        this.load(false, code);
      },
      error: e => { this.busy.set(false); this.formError.set(e?.error?.message || 'Not saved.'); },
    });
  }

  onPrevious(): void { const i = this.position().prev; if (i != null) this.move(i); }
  onNext(): void { const i = this.position().next; if (i != null) this.move(i); }
  private move(i: number): void {
    this.open(this.rows()[i].code);
    setTimeout(() => (this.host.nativeElement.querySelector('.r-row.sel') as HTMLElement | null)?.scrollIntoView({ block: 'nearest' }));
  }
  onFind(): void { setTimeout(() => (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus()); }

  /** Print (Alt+P): the codes shown, inside the tenant's letterhead. */
  onPrint(): void {
    const rows: PrintRow[] = this.rows().map(r => ({ cells: [r.code, r.kind === 'S' ? 'SAC' : 'HSN', r.description, r.rateText, r.hasCess ? 'Yes' : '—'] }));
    const q = this.search().trim();
    this.printer.print({
      title: 'HSN / SAC',
      subtitle: [this.own() ? 'Own list' : 'Encryptz standard list', `Rates as on ${dmy(this.today)}`, q ? 'Find: ' + q : '', `${rows.length} of ${this.total()} codes`].filter(Boolean).join(' · '),
      blocks: [{ kind: 'table', columns: [{ title: 'Code' }, { title: 'Type' }, { title: 'Description' }, { title: 'GST', right: true }, { title: 'Cess' }], rows }],
    });
  }

  // ── rate change (own list) ──
  openRate(): void { if (this.own() && this.canChange() && this.detail() && !this.editing()) { this.rateError.set(''); this.rateOpen.set(true); } }
  saveRate(dto: HsnRateAdd): void {
    this.busy.set(true);
    this.api.hsnAddRate(dto).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { this.rateError.set(r.message || 'Not saved.'); return; }
        this.rateOpen.set(false);
        this.toasts.flash(r.message || 'Rate change saved.');
        this.load(false, this.selectedCode() ?? undefined);
      },
      error: e => { this.busy.set(false); this.rateError.set(e?.error?.message || 'Not saved.'); },
    });
  }

  // ── standard changes ──
  decide(decision: 'take' | 'ignore', ids?: number[]): void {
    const list = ids ?? (this.changeId() ? [this.changeId()!] : []);
    if (!list.length || this.busy() || !this.canChange()) return;
    this.busy.set(true);
    this.api.hsnDecide(list, decision).subscribe({
      next: r => {
        this.busy.set(false);
        this.toasts.flash(r.message || (r.success ? 'Done.' : 'Not saved.'), r.success ? 'success' : 'error');
        if (r.success) { this.loadChanges(); if (decision === 'take') this.load(); }
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not saved.', 'error'); },
    });
  }

  private refreshMode(): void { this.api.hsnMode().subscribe(r => r.success && this.mode.set(r.data ?? null)); }

  // ── import (own list) ──
  openImport(): void { this.importOpen.set(true); this.importRowsList.set([]); this.importChecked.set(false); this.importError.set(''); }
  template(): void { void downloadSheet('HSN', IMPORT_COLUMNS, [['ZELAMC', 'S', 'Annual maintenance contract', '', '01-04-2027', '18', '', '', '', '']], 'HSN-import-template.xlsx'); }
  async chooseFile(e: Event): Promise<void> {
    const file = (e.target as HTMLInputElement).files?.[0];
    (e.target as HTMLInputElement).value = '';
    if (!file) return;
    this.importError.set('');
    try {
      const rows = importRows(await readSheet(file));
      if (rows.length === 0) { this.importError.set('The sheet has no rows.'); return; }
      if (rows.length > MAX_IMPORT_ROWS) { this.importError.set(`At most ${MAX_IMPORT_ROWS} rows at a time.`); return; }
      this.runImport(rows, false);
    } catch { this.importError.set('This file cannot be read. Save it as an Excel workbook (.xlsx) and try again.'); }
  }
  runImport(rows: HsnImportRow[], apply: boolean): void {
    this.busy.set(true);
    this.api.hsnImport(rows, apply).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { this.importError.set(r.message || 'Not checked.'); return; }
        this.importRowsList.set(r.data?.rows ?? []);
        this.importChecked.set(true);
        if (apply) { this.toasts.flash(r.message || 'Imported.'); this.importOpen.set(false); this.refreshMode(); this.load(); }
      },
      error: e => { this.busy.set(false); this.importError.set(e?.error?.message || 'Not checked.'); },
    });
  }
  applyImport(): void { if (this.importReady() > 0) this.runImport(this.importRowsList().filter(r => r.ready), true); }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented || this.rateOpen() || this.importOpen()) return;
    if (e.key === 'Escape' && this.editing()) { e.preventDefault(); this.onDiscard(); return; }
    if (e.altKey && (e.key === 'r' || e.key === 'R')) { e.preventDefault(); this.openRate(); return; }
    const t = e.target as HTMLElement | null;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? '') && !t?.classList?.contains('find-box');
    if (typing || this.editing() || this.tab() !== 'list') return;
    if (e.key === 'ArrowDown') { e.preventDefault(); this.onNext(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); this.onPrevious(); }
  }

  private focus(name: string): void { setTimeout(() => (this.host.nativeElement.querySelector(`[name="${name}"]`) as HTMLElement | null)?.focus()); }
}
