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
import { sendWithCode } from '../tenants/tenant-helpers';
import { TenantPickerComponent, TenantPick } from '../tenants/tenant-picker';
import { draftProblem, makeKey, modeLabel, targetClass, when } from './script-helpers';

/**
 * One company script (/platform/scripts/:id, or /new): a draft is written and saved here, tried on
 * a test database (Test run), published, and then run on the chosen companies or on every company
 * that does not have it yet. A published script is never changed: a fix is a new script.
 */
@Component({
  selector: 'app-platform-script',
  standalone: true,
  imports: [FormsModule, RouterLink, TenantPickerComponent],
  templateUrl: './platform-script.html',
  styleUrls: ['../billing/billing.scss', './scripts.scss'],
})
export class PlatformScriptComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private toasts = inject(ToastService);
  private stepUp = inject(PlatformStepUpService);
  readonly session = inject(PlatformSessionService);

  scriptId = signal(0);
  detail = signal<DbScriptDetail | null>(null);
  form = signal<SaveDbScript>({ scriptId: 0, scriptKey: '', title: '', description: null, body: '', runOrder: 0, rowVer: null });
  keyTouched = signal(false);
  loading = signal(true);
  error = signal('');
  saving = signal(false);
  formError = signal('');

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
  readonly isNew = computed(() => this.scriptId() === 0);
  readonly isDraft = computed(() => this.isNew() || this.detail()?.status === 'Draft');
  readonly editable = computed(() => this.isDraft() && this.canEdit());
  /** The text on screen is what was saved (a test or publish is of the saved text). */
  readonly unsaved = computed(() => {
    const d = this.detail(), f = this.form();
    return !d || d.body !== f.body || d.title !== f.title || (d.description ?? '') !== (f.description ?? '') || d.scriptKey !== f.scriptKey;
  });
  readonly plans = computed(() => {
    const m = this.query().moduleId;
    return (this.options()?.plans ?? []).filter(p => !m || p.moduleId === m);
  });
  readonly pickable = computed(() => this.targets().filter(t => !t.applied));

  ngOnInit(): void {
    this.route.paramMap.subscribe(p => {
      const raw = p.get('id');
      const id = raw === 'new' ? 0 : Number(raw);
      this.scriptId.set(Number.isInteger(id) && id > 0 ? id : 0);
      this.load();
    });
  }

  load(): void {
    this.error.set('');
    this.formError.set('');
    if (this.isNew()) {
      this.detail.set(null);
      this.loading.set(true);
      this.api.dbScriptNextNumber().pipe(finalize(() => this.loading.set(false))).subscribe({
        next: res => {
          const n = res.success ? res.data : 55;
          this.form.set({ scriptId: 0, scriptKey: makeKey(n, ''), title: '', description: null, body: '', runOrder: n, rowVer: null });
          this.keyTouched.set(false);
        },
        error: err => this.error.set(apiMessage(err, 'Could not load.')),
      });
      return;
    }
    this.loading.set(true);
    this.api.dbScript(this.scriptId()).pipe(finalize(() => this.loading.set(false))).subscribe({
      next: res => {
        if (!res.success || !res.data) { this.error.set(res.message || 'The script was not found.'); return; }
        const d = res.data;
        this.detail.set(d);
        this.form.set({ scriptId: d.scriptId, scriptKey: d.scriptKey, title: d.title, description: d.description, body: d.body, runOrder: d.runOrder, rowVer: d.rowVer });
        this.keyTouched.set(true);
        if (d.status !== 'Retired') this.loadTestDbs();
        if (d.status === 'Published' && this.canRun()) {
          if (!this.options()) this.api.tenantOptions().subscribe({ next: r => { if (r.success) this.options.set(r.data ?? null); } });
          this.loadTargets();
        }
      },
      error: err => this.error.set(apiMessage(err, 'Could not load the script.')),
    });
  }

  // ── the draft ──

  set(change: Partial<SaveDbScript>): void {
    const next = { ...this.form(), ...change };
    if ('runOrder' in change) next.runOrder = Number(change.runOrder) || 0;
    if (!this.keyTouched() && ('title' in change || 'runOrder' in change)) next.scriptKey = makeKey(next.runOrder, next.title);
    this.form.set(next);
  }

  setKey(key: string): void { this.keyTouched.set(true); this.form.set({ ...this.form(), scriptKey: key }); }

  save(): void {
    if (this.saving()) return;
    const f = this.form();
    const body: SaveDbScript = { ...f, title: f.title.trim(), scriptKey: f.scriptKey.trim(), description: f.description?.trim() || null };
    const problem = draftProblem(body);
    if (problem) { this.formError.set(problem); return; }
    this.formError.set('');
    this.saving.set(true);
    this.api.saveDbScript(body).pipe(finalize(() => this.saving.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.formError.set(res.message || 'Could not save.'); return; }
        this.toasts.flash(res.message || 'Saved.');
        if (this.isNew()) void this.router.navigate(['/platform/scripts', res.data]);
        else this.load();
      },
      error: err => this.formError.set(apiMessage(err, 'Could not save.')),
    });
  }

  remove(): void {
    const d = this.detail();
    if (!d || this.saving() || !confirm(`Delete the draft ${d.scriptKey}?`)) return;
    this.saving.set(true);
    this.api.deleteDbScript(d.scriptId, d.rowVer).pipe(finalize(() => this.saving.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.formError.set(res.message || 'Could not delete.'); return; }
        this.toasts.flash(res.message || 'Deleted.');
        void this.router.navigate(['/platform/scripts']);
      },
      error: err => this.formError.set(apiMessage(err, 'Could not delete.')),
    });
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
    if (this.unsaved()) { this.testError.set('Save the script first: the saved text is what runs.'); return; }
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

  publish(): void {
    const d = this.detail();
    if (!d || this.saving()) return;
    if (!confirm(`Publish ${d.scriptKey}? It cannot be changed after this, and new company databases get it.`)) return;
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

  run(mode: 'Selected' | 'AllPending'): void {
    const d = this.detail();
    if (!d || this.saving()) return;
    const ids = [...this.chosen()];
    if (mode === 'Selected' && ids.length === 0) { this.runError.set('Choose at least one company.'); return; }
    const what = mode === 'Selected' ? `${ids.length} ${ids.length === 1 ? 'company' : 'companies'}` : 'every company that does not have it yet';
    if (!confirm(`Run ${d.scriptKey} on ${what}?`)) return;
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
