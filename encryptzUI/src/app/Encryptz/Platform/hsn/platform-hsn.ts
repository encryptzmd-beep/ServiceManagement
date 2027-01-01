import { ChangeDetectionStrategy, Component, ElementRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HsnDetail, HsnImportRow, HsnListRow, HsnRateAdd, HsnSave, HsnStats } from '../../Models/HsnModels';
import { PlatformConsoleApi, apiMessage } from '../platform-api';
import { ToastService } from '../../Services/toast-service';
import { DialogService } from '../../Services/dialog-service';
import { HsnRateDialogComponent } from '../../components/shared/hsn/hsn-rate-dialog';
import { HsnRateTableComponent } from '../../components/shared/hsn/hsn-rate-table';
import { IMPORT_COLUMNS, MAX_IMPORT_ROWS, dmy, downloadSheet, importRows, readSheet, splitText } from '../../components/shared/hsn/hsn-rules';

type Status = '' | 'notverified' | 'norate' | 'coming';

/**
 * Platform console › HSN / SAC (hsn.manage; approved mock docs/mockups/hsn-sac.html, screens 1–4).
 * The standard list every tenant on it reads live. Codes come from the GST portal; the seeded rates were
 * prepared from the CBIC schedules and are Not verified until checked here. A rate change is added
 * with its start date (Alt+R); Mark verified after checking the notification; Import Excel in bulk.
 */
@Component({
  selector: 'app-platform-hsn',
  standalone: true,
  imports: [FormsModule, HsnRateDialogComponent, HsnRateTableComponent],
  templateUrl: './platform-hsn.html',
  styleUrl: './platform-hsn.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlatformHsnComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private toasts = inject(ToastService);
  private ask = inject(DialogService);
  private host = inject(ElementRef<HTMLElement>);

  readonly stats = signal<HsnStats | null>(null);
  readonly rows = signal<HsnListRow[]>([]);
  readonly total = signal(0);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly search = signal('');
  readonly kind = signal<'' | 'G' | 'S'>('');
  readonly status = signal<Status>('');
  readonly selectedCode = signal<string | null>(null);
  readonly detail = signal<HsnDetail | null>(null);
  readonly busy = signal(false);

  readonly rateOpen = signal(false);
  readonly rateError = signal('');
  readonly codeForm = signal<HsnSave | null>(null);
  readonly codeError = signal('');
  readonly showChanges = signal(false);

  /** Import: rows as read from the file, then as the API checked them. */
  readonly importOpen = signal(false);
  readonly importFile = signal('');
  readonly importRowsList = signal<HsnImportRow[]>([]);
  readonly importChecked = signal(false);
  readonly importError = signal('');
  readonly importReady = computed(() => this.importRowsList().filter(r => r.ready).length);

  readonly d = dmy;
  readonly split = splitText;
  readonly notVerified = computed(() => this.detail()?.rates.some(r => !r.isVerified && (!r.toDate || r.toDate.slice(0, 10) >= new Date().toISOString().slice(0, 10))) ?? false);
  private timer: ReturnType<typeof setTimeout> | null = null;

  ngOnInit(): void { this.loadStats(); this.load(); }

  loadStats(): void { this.api.hsnStats().subscribe({ next: r => r.success && this.stats.set(r.data ?? null), error: () => {} }); }

  load(more = false): void {
    this.loading.set(!more);
    this.error.set('');
    this.api.hsnList({ search: this.search(), kind: this.kind(), status: this.status(), skip: more ? this.rows().length : 0, take: 50 }).subscribe({
      next: r => {
        this.loading.set(false);
        if (!r.success) { this.error.set(r.message || 'Could not load the list.'); return; }
        const rows = r.data?.rows ?? [];
        this.rows.set(more ? [...this.rows(), ...rows] : rows);
        this.total.set(r.data?.total ?? 0);
        if (!more && !rows.some(x => x.code === this.selectedCode())) this.open(rows[0]?.code ?? null);
      },
      error: e => { this.loading.set(false); this.error.set(apiMessage(e, 'Could not load the list.')); },
    });
  }

  onSearch(v: string): void {
    this.search.set(v);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.load(), 300);
  }
  setKind(k: '' | 'G' | 'S'): void { this.kind.set(k); this.load(); }
  setStatus(s: Status): void { this.status.set(s); this.load(); }

  open(code: string | null): void {
    this.selectedCode.set(code);
    this.detail.set(null);
    this.showChanges.set(false);
    if (!code) return;
    this.api.hsnGet(code).subscribe(r => { if (r.success && this.selectedCode() === code) this.detail.set(r.data ?? null); });
  }

  rateTag(r: HsnListRow): string { return r.allVerified == null ? 'none' : r.allVerified ? 'ok' : 'nv'; }
  rateTagText(r: HsnListRow): string { return r.allVerified == null ? (r.code.length < 4 ? 'Chapter' : 'No rate') : r.allVerified ? 'Verified' : 'Not verified'; }

  // ── a rate change ──
  openRate(): void { if (this.detail()) { this.rateError.set(''); this.rateOpen.set(true); } }
  saveRate(dto: HsnRateAdd): void {
    this.busy.set(true);
    this.api.hsnAddRate(dto).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { this.rateError.set(r.message || 'Not saved.'); return; }
        this.rateOpen.set(false);
        this.toasts.flash(r.message || 'Rate change saved.');
        this.afterChange();
      },
      error: e => { this.busy.set(false); this.rateError.set(apiMessage(e, 'Not saved.')); },
    });
  }

  async verify(): Promise<void> {
    const d = this.detail();
    if (!d || this.busy()) return;
    if (!(await this.ask.confirm(`Mark the rates of ${d.head.code} verified? Do this only after checking them against the notification.`))) return;
    this.busy.set(true);
    this.api.hsnVerify(d.head.hsnSacId).subscribe({
      next: r => { this.busy.set(false); this.toasts.flash(r.message || (r.success ? 'Verified.' : 'Not saved.'), r.success ? undefined : 'error'); if (r.success) this.afterChange(); },
      error: e => { this.busy.set(false); this.toasts.flash(apiMessage(e, 'Not saved.'), 'error'); },
    });
  }

  // ── a code ──
  newCode(): void { this.codeError.set(''); this.codeForm.set({ hsnSacId: 0, code: '', kind: '', description: '', uqc: null, isActive: true, version: null }); }
  editCode(): void {
    const h = this.detail()?.head;
    if (!h) return;
    this.codeError.set('');
    this.codeForm.set({ hsnSacId: h.hsnSacId, code: h.code, kind: h.kind, description: h.description, uqc: h.uqc, isActive: h.isActive, version: h.version });
  }
  patchCode(c: Partial<HsnSave>): void { const f = this.codeForm(); if (f) { this.codeForm.set({ ...f, ...c }); this.codeError.set(''); } }
  saveCode(): void {
    const f = this.codeForm();
    if (!f || this.busy()) return;
    const code = f.code.replace(/[\s.]/g, '');
    if (f.hsnSacId === 0 && !/^(\d{2}|\d{4}|\d{6}|\d{8})$/.test(code)) { this.codeError.set('The code is 2, 4, 6 or 8 digits.'); return; }
    if (!f.description.trim()) { this.codeError.set('Enter the description.'); return; }
    this.busy.set(true);
    this.api.hsnSave({ ...f, code, uqc: f.uqc?.trim() || null }).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { this.codeError.set(r.message || 'Not saved.'); return; }
        this.codeForm.set(null);
        this.toasts.flash(r.message || 'Saved.');
        this.selectedCode.set(code);
        this.afterChange();
      },
      error: e => { this.busy.set(false); this.codeError.set(apiMessage(e, 'Not saved.')); },
    });
  }

  private afterChange(): void {
    this.loadStats();
    this.load();
    const c = this.selectedCode();
    if (c) this.open(c);
  }

  // ── import ──
  openImport(): void { this.importOpen.set(true); this.importRowsList.set([]); this.importChecked.set(false); this.importError.set(''); this.importFile.set(''); }
  template(): void { void downloadSheet('HSN', IMPORT_COLUMNS, [['8507', 'G', 'Electric accumulators', 'NOS', '01-04-2027', '18', '', '', '12/2027-CT(Rate)', 'No']], 'HSN-import-template.xlsx'); }

  async chooseFile(e: Event): Promise<void> {
    const file = (e.target as HTMLInputElement).files?.[0];
    (e.target as HTMLInputElement).value = '';
    if (!file) return;
    this.importError.set('');
    this.importChecked.set(false);
    try {
      const rows = importRows(await readSheet(file));
      if (rows.length === 0) { this.importError.set('The sheet has no rows.'); return; }
      if (rows.length > MAX_IMPORT_ROWS) { this.importError.set(`At most ${MAX_IMPORT_ROWS} rows at a time.`); return; }
      this.importFile.set(file.name);
      this.runImport(rows, false);
    } catch {
      this.importError.set('This file cannot be read. Save it as an Excel workbook (.xlsx) and try again.');
    }
  }

  runImport(rows: HsnImportRow[], apply: boolean): void {
    this.busy.set(true);
    this.api.hsnImport(rows, apply).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { this.importError.set(r.message || 'Not checked.'); return; }
        this.importRowsList.set(r.data?.rows ?? []);
        this.importChecked.set(true);
        if (apply) { this.toasts.flash(r.message || 'Imported.'); this.importOpen.set(false); this.afterChange(); }
      },
      error: e => { this.busy.set(false); this.importError.set(apiMessage(e, 'Not checked.')); },
    });
  }
  applyImport(): void { if (this.importReady() > 0) this.runImport(this.importRowsList().filter(r => r.ready), true); }
  refusedSheet(): void {
    const bad = this.importRowsList().filter(r => !r.ready);
    void downloadSheet('Refused', [...IMPORT_COLUMNS, 'Why'], bad.map(r => [r.code ?? '', r.kind ?? '', r.description ?? '', r.uqc ?? '', r.fromDate ? dmy(r.fromDate) : '',
      r.gstRate?.toString() ?? '', r.cessPercent?.toString() ?? '', r.cessPerUnit?.toString() ?? '', r.source ?? '', r.verified ? 'Yes' : 'No', r.result ?? '']), 'HSN-refused-rows.xlsx');
  }

  /** Excel (⇩): the rows as filtered, up to 2,000. */
  exportList(): void {
    this.api.hsnList({ search: this.search(), kind: this.kind(), status: this.status(), skip: 0, take: 500 }).subscribe(r => {
      const rows = (r.data?.rows ?? []).map(x => [x.code, x.kind === 'S' ? 'SAC' : 'HSN', x.description, x.uqc ?? '', x.rateText, x.hasCess ? 'Yes' : '', this.rateTagText(x), x.sinceDate ? dmy(x.sinceDate) : '']);
      void downloadSheet('HSN', ['Code', 'Type', 'Description', 'UQC', 'GST today', 'Cess', 'Status', 'Since'], rows, 'HSN-SAC.xlsx');
    });
  }

  /** ↑ ↓ move, Enter open, Alt+R add a rate change. */
  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented || this.rateOpen() || this.codeForm() || this.importOpen()) return;
    if (e.altKey && (e.key === 'r' || e.key === 'R')) { e.preventDefault(); this.openRate(); return; }
    const t = e.target as HTMLElement | null;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? '') && !t?.classList.contains('find-box')) return;
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const list = this.rows();
    const at = list.findIndex(r => r.code === this.selectedCode());
    const next = list[e.key === 'ArrowDown' ? Math.min(list.length - 1, at + 1) : Math.max(0, at - 1)];
    if (next) {
      e.preventDefault();
      this.open(next.code);
      setTimeout(() => (this.host.nativeElement.querySelector('tr.sel') as HTMLElement | null)?.scrollIntoView({ block: 'nearest' }));
    }
  }

  changeText(action: string, detail: string | null): string {
    try {
      const j = JSON.parse(detail || '{}');
      if (action === 'RateAdded') return `Rate ${+j.gstRate}% from ${dmy(j.fromDate)}${j.previousRate != null ? ` (was ${+j.previousRate}%)` : ''}`;
      if (action === 'Verified') return `${j.rates} rate(s) verified`;
      if (action === 'Edited') return 'Description or unit changed';
      if (action === 'Created') return 'Code added';
    } catch { /* show the action alone */ }
    return action;
  }
}
