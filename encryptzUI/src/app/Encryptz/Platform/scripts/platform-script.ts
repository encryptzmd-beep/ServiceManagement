import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import {
  DbScriptDetail, DbScriptTarget, DbScriptTargetQuery, PlatformConsoleApi, SaveDbScript, TenantOptions, apiMessage,
} from '../platform-api';
import { PlatformSessionService } from '../platform-session';
import { PlatformStepUpService } from '../platform-step-up';
import { ToastService } from '../../Services/toast-service';
import { DialogService } from '../../Services/dialog-service';
import { sendWithCode } from '../tenants/tenant-helpers';
import { TenantPickerComponent, TenantPick } from '../tenants/tenant-picker';
import { hasNumber, makeKey, modeLabel, targetClass, when } from './script-helpers';
import { ScriptEditorComponent } from './script-editor';

/**
 * One company script (/platform/scripts/:id): a draft (written and changed in the Edit popup; no number:
 * the number is given when it is published, MainDB 80) is tried on
 * a test database (Test run), published, and then run on the chosen companies or on every company
 * that does not have it yet. A published script is never changed: a fix is a new script.
 */
@Component({
  selector: 'app-platform-script',
  standalone: true,
  imports: [FormsModule, RouterLink, TenantPickerComponent, ScriptEditorComponent],
  templateUrl: './platform-script.html',
  styleUrls: ['../billing/billing.scss', './scripts.scss'],
})
export class PlatformScriptComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private toasts = inject(ToastService);
  private stepUp = inject(PlatformStepUpService);
  private dialog = inject(DialogService);
  readonly session = inject(PlatformSessionService);

  scriptId = signal(0);
  detail = signal<DbScriptDetail | null>(null);
  form = signal<SaveDbScript>({ scriptId: 0, scriptKey: '', title: '', description: null, body: '', runOrder: 0, rowVer: null });
  /** The number a console draft gets if it is published now (shown on Publish). */
  nextNumber = signal<number | null>(null);
  loading = signal(true);
  error = signal('');
  saving = signal(false);
  formError = signal('');
  /** The Edit draft popup is open. */
  editing = signal(false);

  testDbs = signal<DbScriptTarget[]>([]);
  /** The test databases for the searchable box, with their last test. */
  testPicks = computed<TenantPick[]>(() => this.testDbs().map(t => ({ companyId: t.companyId, companyName: t.companyName, companyCode: t.companyCode,
    note: t.lastStatus ? 'last test ' + t.lastStatus : undefined })));
  testPick = computed<TenantPick | null>(() => this.testPicks().find(p => p.companyId === this.testDb()) ?? null);
  testDb = signal<number | null>(null);
  testError = signal('');

  options = signal<TenantOptions | null>(null);
  query = signal<DbScriptTargetQuery>({ partnerId: null, moduleId: null, planId: null, search: '', onlyPending: true });
  targets = signal<DbScriptTarget[]>([]);
  targetsLoading = signal(false);
  chosen = signal<Set<number>>(new Set());
  stopOnFailure = signal(true);
  runError = signal('');

  retiring = signal<string | null>(null);
  retireError = signal('');

  readonly canEdit = computed(() => { this.session.me(); return this.session.has('scripts.edit'); });
  readonly canPublish = computed(() => { this.session.me(); return this.session.has('scripts.publish'); });
  readonly canRun = computed(() => { this.session.me(); return this.session.has('scripts.run'); });
  readonly editable = computed(() => this.detail()?.status === 'Draft' && this.canEdit());
  /** A console draft: numbered when it is published. A shipped file keeps the number of its file. */
  readonly numbered = computed(() => hasNumber(this.form().runOrder));
  /** The key it will have once published. */
  readonly publishedKey = computed(() => {
    const d = this.detail(), n = this.nextNumber();
    if (!d) return '';
    return hasNumber(d.runOrder) || !n ? d.scriptKey : makeKey(n, this.form().title);
  });
  readonly publishedNumber = computed(() => {
    const d = this.detail();
    return d && hasNumber(d.runOrder) ? d.runOrder : this.nextNumber();
  });
  readonly plans = computed(() => {
    const m = this.query().moduleId;
    return (this.options()?.plans ?? []).filter(p => !m || p.moduleId === m);
  });
  readonly pickable = computed(() => this.targets().filter(t => !t.applied));

  ngOnInit(): void {
    this.route.paramMap.subscribe(p => {
      const id = Number(p.get('id'));
      this.scriptId.set(Number.isInteger(id) && id > 0 ? id : 0);
      this.editing.set(false);
      this.load();
    });
  }

  load(): void {
    this.error.set('');
    this.formError.set('');
    if (!this.scriptId()) { this.detail.set(null); this.loading.set(false); this.error.set('The script was not found.'); return; }
    this.loading.set(true);
    this.api.dbScript(this.scriptId()).pipe(finalize(() => this.loading.set(false))).subscribe({
      next: res => {
        if (!res.success || !res.data) { this.error.set(res.message || 'The script was not found.'); return; }
        const d = res.data;
        this.detail.set(d);
        this.form.set({ scriptId: d.scriptId, scriptKey: d.scriptKey, title: d.title, description: d.description, body: d.body, runOrder: d.runOrder, rowVer: d.rowVer });
        if (d.status !== 'Retired') this.loadTestDbs();
        if (d.status === 'Draft' && !hasNumber(d.runOrder))
          this.api.dbScriptNextNumber().subscribe({ next: r => this.nextNumber.set(r.success ? r.data : null) });
        if (d.status === 'Published' && this.canRun()) {
          if (!this.options()) this.api.tenantOptions().subscribe({ next: r => { if (r.success) this.options.set(r.data ?? null); } });
          this.loadTargets();
        }
      },
      error: err => this.error.set(apiMessage(err, 'Could not load the script.')),
    });
  }

  // ── the draft (changed in the Edit popup) ──

  afterDelete(): void {
    this.editing.set(false);
    void this.router.navigate(['/platform/scripts']);
  }

  // ── test and publish ──

  loadTestDbs(): void {
    this.api.dbScriptTargets(this.scriptId(), { onlyTest: true }).subscribe({
      next: res => {
        if (!res.success) return;
        this.testDbs.set(res.data ?? []);
        if (!this.testDb() && (res.data ?? []).length > 0) this.testDb.set(res.data![0].companyId);
      },
    });
  }

  test(): void {
    const id = this.testDb();
    if (!id) { this.testError.set('Choose the test database.'); return; }
    this.testError.set('');
    this.saving.set(true);
    this.api.testDbScript(this.scriptId(), id).pipe(finalize(() => this.saving.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.testError.set(res.message || 'Could not start the test.'); return; }
        void this.router.navigate(['/platform/scripts/runs', res.data.runId]);
      },
      error: err => this.testError.set(apiMessage(err, 'Could not start the test.')),
    });
  }

  async publish(): Promise<void> {
    const d = this.detail();
    if (!d || this.saving()) return;
    const n = this.publishedNumber();
    const ok = await this.dialog.confirm({
      title: 'Publish this script?', okText: n ? `Publish as ${n}` : 'Publish', cancelText: 'Cancel',
      message: (n ? `It gets number ${n} and the key ${this.publishedKey()}. ` : '') +
        'A published script is never changed, and new company databases get it. The test database that ran it keeps it.',
    });
    if (!ok) return;
    this.formError.set('');
    void sendWithCode(this.stepUp, () => this.api.publishDbScript(d.scriptId, d.rowVer), {
      ok: res => { this.toasts.flash(res.message || 'Published.'); this.load(); },
      fail: message => this.formError.set(message),
      busy: b => this.saving.set(b),
    });
  }

  openRetire(): void { this.retireError.set(''); this.retiring.set(''); }
  closeRetire(): void { if (!this.saving()) this.retiring.set(null); }

  retire(): void {
    const d = this.detail(), reason = (this.retiring() ?? '').trim();
    if (!d || this.saving()) return;
    if (!reason) { this.retireError.set('Give the reason.'); return; }
    void sendWithCode(this.stepUp, () => this.api.retireDbScript(d.scriptId, reason), {
      ok: res => { this.toasts.flash(res.message || 'Retired.'); this.retiring.set(null); this.load(); },
      fail: message => this.retireError.set(message),
      busy: b => this.saving.set(b),
    });
  }

  // ── run on the companies ──

  setQuery(change: Partial<DbScriptTargetQuery>): void {
    const next = { ...this.query(), ...change };
    for (const k of ['partnerId', 'moduleId', 'planId'] as const) next[k] = next[k] ? Number(next[k]) : null;
    if ('moduleId' in change && next.planId && !this.plans().some(p => p.planId === next.planId)) next.planId = null;
    this.query.set(next);
    if (!('search' in change)) this.loadTargets();
  }

  loadTargets(): void {
    this.targetsLoading.set(true);
    this.api.dbScriptTargets(this.scriptId(), this.query()).pipe(finalize(() => this.targetsLoading.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.runError.set(res.message || 'Could not load the companies.'); return; }
        this.targets.set(res.data ?? []);
        const ids = new Set((res.data ?? []).map(t => t.companyId));
        this.chosen.set(new Set([...this.chosen()].filter(id => ids.has(id))));
      },
      error: err => this.runError.set(apiMessage(err, 'Could not load the companies.')),
    });
  }

  toggle(id: number, on: boolean): void {
    const next = new Set(this.chosen());
    if (on) next.add(id); else next.delete(id);
    this.chosen.set(next);
  }

  chooseAll(on: boolean): void { this.chosen.set(on ? new Set(this.pickable().map(t => t.companyId)) : new Set()); }

  async run(mode: 'Selected' | 'AllPending'): Promise<void> {
    const d = this.detail();
    if (!d || this.saving()) return;
    const ids = [...this.chosen()];
    if (mode === 'Selected' && ids.length === 0) { this.runError.set('Choose at least one company.'); return; }
    const what = mode === 'Selected' ? `${ids.length} ${ids.length === 1 ? 'company' : 'companies'}` : 'every company that does not have it yet';
    if (!(await this.dialog.confirm(`Run ${d.scriptKey} on ${what}?`))) return;
    this.runError.set('');
    void sendWithCode(this.stepUp, () => this.api.startDbScriptRun(d.scriptId, {
      mode, companyIds: mode === 'Selected' ? ids : null, stopOnFailure: this.stopOnFailure(),
    }), {
      ok: res => void this.router.navigate(['/platform/scripts/runs', res.data.runId]),
      fail: message => this.runError.set(message),
      busy: b => this.saving.set(b),
    });
  }

  mode(m: string): string { return modeLabel(m); }
  badge(status: string | null): string { return 'bl-badge ' + targetClass(status); }
  time(v: string | null): string { return when(v); }
}
