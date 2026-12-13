import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { finalize, map } from 'rxjs';
import { DbScriptRow, DbScriptTarget, PlatformConsoleApi, ShippedDbScript, apiMessage } from '../platform-api';
import { PlatformSessionService } from '../platform-session';
import { PlatformStepUpService } from '../platform-step-up';
import { ToastService } from '../../Services/toast-service';
import { DialogService } from '../../Services/dialog-service';
import { sendWithCode } from '../tenants/tenant-helpers';
import { TenantPickerComponent, TenantPick } from '../tenants/tenant-picker';
import { hasNumber, targetClass, when } from './script-helpers';
import { ScriptEditorComponent } from './script-editor';

export type ScriptTab = 'All' | 'Published' | 'Draft' | 'Retired' | 'Files';

/** One row of the list, with what the template shows. */
export interface ScriptView { row: DbScriptRow; numbered: boolean; total: number; waiting: number; percent: number; }

/** A script with how many companies have it: total = have it + waiting. */
export function scriptView(row: DbScriptRow): ScriptView {
  const waiting = row.status === 'Published' ? Math.max(0, row.pendingCount) : 0;
  const total = row.appliedCount + waiting;
  return { row, numbered: hasNumber(row.runOrder), total, waiting, percent: total ? Math.round(row.appliedCount * 100 / total) : 0 };
}

/** The search matches the number, the title or the key. */
export function scriptMatches(row: { runOrder?: number; number?: number; title: string; scriptKey: string }, text: string): boolean {
  const q = text.trim().toLowerCase();
  if (!q) return true;
  const no = row.number ?? row.runOrder ?? 0;
  return (no > 0 && String(no) === q) || row.title.toLowerCase().includes(q) || row.scriptKey.toLowerCase().includes(q);
}

/**
 * Database scripts (scripts.view), redesigned 2026-12-13: a strip for the files shipped with this
 * version that are not in the list yet (Import brings them in), tabs All / Published / Drafts /
 * Retired / Shipped files with counts, search, one table (drafts carry Edit and Delete), and the test
 * databases a script is tried on before it is published. A draft has no number: it gets the next one
 * when it is published (MainDB 80).
 */
@Component({
  selector: 'app-platform-scripts',
  standalone: true,
  imports: [FormsModule, RouterLink, TenantPickerComponent, ScriptEditorComponent],
  templateUrl: './platform-scripts.html',
  styleUrls: ['../billing/billing.scss', './scripts.scss', './platform-scripts.scss'],
})
export class PlatformScriptsComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private toasts = inject(ToastService);
  private stepUp = inject(PlatformStepUpService);
  private dialog = inject(DialogService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  readonly session = inject(PlatformSessionService);

  readonly tabs: { value: ScriptTab; label: string }[] = [
    { value: 'All', label: 'All' }, { value: 'Published', label: 'Published' }, { value: 'Draft', label: 'Drafts' },
    { value: 'Retired', label: 'Retired' }, { value: 'Files', label: 'Shipped files' },
  ];
  tab = signal<ScriptTab>('All');
  search = signal('');
  busy = signal(false);
  /** The New script / Edit draft popup: null = closed, 0 = a new script, else the draft's id. */
  editing = signal<number | null>(null);

  rows = signal<DbScriptRow[]>([]);
  files = signal<ShippedDbScript[]>([]);
  loading = signal(true);
  error = signal('');
  importing = signal(false);
  importMessages = signal<string[]>([]);

  testDbs = signal<DbScriptTarget[]>([]);
  testBusy = signal(false);
  testError = signal('');

  readonly canEdit = computed(() => { this.session.me(); return this.session.has('scripts.edit'); });
  readonly canMarkTest = computed(() => { this.session.me(); return this.session.has('tenants.database'); });
  readonly waiting = computed(() => this.files().filter(f => f.state !== 'Imported'));
  readonly newFiles = computed(() => this.files().filter(f => f.state === 'New' && !f.problem).length);

  readonly counts = computed<Record<ScriptTab, number>>(() => {
    const r = this.rows();
    return { All: r.length, Published: r.filter(x => x.status === 'Published').length, Draft: r.filter(x => x.status === 'Draft').length,
             Retired: r.filter(x => x.status === 'Retired').length, Files: this.waiting().length };
  });
  readonly tabLabel = computed(() => this.tabs.find(t => t.value === this.tab())!.label);
  readonly view = computed<ScriptView[]>(() => {
    const t = this.tab(), q = this.search();
    return this.rows().filter(r => (t === 'All' || r.status === t) && scriptMatches(r, q)).map(scriptView);
  });
  readonly filesView = computed(() => this.waiting().filter(f => scriptMatches(f, this.search())));
  /** "44 come in as published (baseline), 1 as a draft to test, 1 changed: not imported." */
  readonly fileSummary = computed(() => {
    const w = this.waiting();
    const ok = w.filter(f => f.state === 'New' && !f.problem);
    const pub = ok.filter(f => f.baseline).length, draft = ok.length - pub, bad = w.length - ok.length;
    const parts: string[] = [];
    if (pub) parts.push(`${pub} ${pub === 1 ? 'comes' : 'come'} in as published (every company database has them)`);
    if (draft) parts.push(`${draft} as ${draft === 1 ? 'a draft' : 'drafts'} to test`);
    if (bad) parts.push(`${bad} cannot be imported (see the files)`);
    return parts.join(', ') + '.';
  });

  ngOnInit(): void {
    this.load();
    // /platform/scripts/new and ?new=1 open the New script popup; ?edit=<id> the Edit popup (the script page's Edit).
    const q = this.route.snapshot.queryParamMap;
    const edit = Number(q.get('edit'));
    if (this.canEdit()) {
      if (q.get('new') === '1') this.editing.set(0);
      else if (Number.isInteger(edit) && edit > 0) this.editing.set(edit);
    }
    if (q.has('new') || q.has('edit')) void this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
  }

  openEditor(scriptId: number): void { if (this.canEdit()) this.editing.set(scriptId); }
  closeEditor(): void { this.editing.set(null); }
  /** Saved: the popup closes and the list shows the draft (drafts come first). */
  onSaved(): void {
    this.editing.set(null);
    if (this.tab() !== 'All' && this.tab() !== 'Draft') this.tab.set('All');
    this.load();
  }
  onDeleted(scriptId: number): void {
    this.editing.set(null);
    this.rows.update(list => list.filter(x => x.scriptId !== scriptId));
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.dbScripts().pipe(finalize(() => this.loading.set(false))).subscribe({
      next: res => res.success ? this.rows.set(res.data ?? []) : this.error.set(res.message || 'Could not load the scripts.'),
      error: err => this.error.set(apiMessage(err, 'Could not load the scripts.')),
    });
    this.api.dbScriptFiles().subscribe({ next: res => { if (res.success) this.files.set(res.data ?? []); } });
    this.loadTestDbs();
  }

  loadTestDbs(): void {
    this.api.dbScriptTargets(0, { onlyTest: true }).subscribe({ next: res => { if (res.success) this.testDbs.set(res.data ?? []); } });
  }

  importFiles(): void {
    if (this.importing()) return;
    this.importing.set(true);
    this.importMessages.set([]);
    this.api.importDbScripts().pipe(finalize(() => this.importing.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.error.set(res.message || 'Could not import.'); return; }
        this.importMessages.set(res.data?.messages ?? []);
        this.toasts.flash(res.message || 'Imported.');
        if (this.tab() === 'Files') this.tab.set('All');
        this.load();
      },
      error: err => this.error.set(apiMessage(err, 'Could not import.')),
    });
  }

  /** The companies with a database, for the test-database box (a test database already says so). */
  readonly testSource = (text: string) => this.api.dbScriptTargets(0, { search: text }).pipe(
    map(res => (res.data ?? []).map(c => ({ companyId: c.companyId, companyName: c.companyName, companyCode: c.companyCode,
      note: c.isTestDatabase ? 'already a test database' : (c.partnerName || undefined) }))));

  pickTest(p: TenantPick): void {
    if (this.testDbs().some(t => t.companyId === p.companyId)) { this.testError.set(p.companyName + ' is a test database already.'); return; }
    this.setTest({ companyId: p.companyId } as DbScriptTarget, true);
  }

  setTest(c: DbScriptTarget, isTest: boolean): void {
    if (this.testBusy()) return;
    this.testError.set('');
    void sendWithCode(this.stepUp, () => this.api.setTestDatabase(c.companyId, isTest), {
      ok: res => {
        this.toasts.flash(res.message || 'Saved.');
        this.loadTestDbs();
      },
      fail: message => this.testError.set(message),
      busy: b => this.testBusy.set(b),
    });
  }

  setTab(t: ScriptTab): void { this.tab.set(t); }

  open(r: DbScriptRow): void { void this.router.navigate(['/platform/scripts', r.scriptId]); }

  /** Delete a draft (with its test runs) after asking. The row has no version stamp: it is read first. */
  async remove(r: DbScriptRow): Promise<void> {
    if (this.busy() || r.status !== 'Draft') return;
    const ok = await this.dialog.confirm({
      title: 'Delete this draft?', kind: 'danger', okText: 'Delete draft', cancelText: 'Cancel',
      message: `"${r.title}" and its test runs are deleted. This cannot be undone.`,
    });
    if (!ok) return;
    this.busy.set(true);
    this.api.dbScript(r.scriptId).subscribe({
      next: res => {
        if (!res.success || !res.data) { this.busy.set(false); this.error.set(res.message || 'The script was not found.'); return; }
        this.api.deleteDbScript(r.scriptId, res.data.rowVer).pipe(finalize(() => this.busy.set(false))).subscribe({
          next: del => {
            if (!del.success) { this.error.set(del.message || 'Could not delete.'); return; }
            this.toasts.flash(del.message || 'Draft deleted.');
            this.rows.update(list => list.filter(x => x.scriptId !== r.scriptId));
            this.load();
          },
          error: err => this.error.set(apiMessage(err, 'Could not delete.')),
        });
      },
      error: err => { this.busy.set(false); this.error.set(apiMessage(err, 'Could not delete.')); },
    });
  }

  initials(name: string | null | undefined): string {
    const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return '?';
    return (words.length > 1 ? words[0][0] + words[1][0] : words[0].slice(0, 2)).toUpperCase();
  }

  day(v: string | null): string { return when(v).slice(0, 10); }
  badge(status: string | null): string { return targetClass(status); }
  time(v: string | null): string { return when(v); }
}
