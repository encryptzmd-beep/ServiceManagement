import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import {
  CompanyBackups, DbMaintenanceCompany, DbMaintenanceLogQuery, DbMaintenanceLogRow, DbScriptRow, DbToolResult, DbUpdateDetail,
  DbUpdateMode, DbUpdateRow, PlatformConsoleApi, apiMessage,
} from '../platform-api';
import { PlatformSessionService } from '../platform-session';
import { PlatformStepUpService } from '../platform-step-up';
import { ToastService } from '../../Services/toast-service';
import { DialogService } from '../../Services/dialog-service';
import { sendWithCode } from '../tenants/tenant-helpers';
import { when } from '../scripts/script-helpers';
import { CompanyLine, DB_TOOLS, UPDATE_REFRESH_MS, cellLabel, cellTone, companyLines, planText, plannedScripts } from './db-maintenance-helpers';

export type DbTab = 'run' | 'log' | 'tools';

/**
 * DB maintenance (/platform/db-maintenance, scripts.run), 2026-12-13, after the DB Maintenance page
 * of the Zelova console: Run scripts (choose companies and what to run; every company gets the
 * scripts it does not have, in number order; a company stops at its first failure and the next
 * company goes on), Execution log (every script run on every company) and DB tools (tenants.database:
 * file sizes, indexes, shrink, back up now). The runs themselves are the script runner's (MainDB 81).
 */
@Component({
  selector: 'app-db-maintenance',
  standalone: true,
  imports: [FormsModule, RouterLink],
  templateUrl: './db-maintenance.html',
  styleUrls: ['../billing/billing.scss', './db-maintenance.scss'],
})
export class DbMaintenanceComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private toasts = inject(ToastService);
  private stepUp = inject(PlatformStepUpService);
  private dialog = inject(DialogService);
  private route = inject(ActivatedRoute);
  readonly router = inject(Router);
  readonly session = inject(PlatformSessionService);

  tab = signal<DbTab>('run');
  readonly canTools = computed(() => { this.session.me(); return this.session.has('tenants.database'); });
  readonly canPublish = computed(() => { this.session.me(); return this.session.has('scripts.publish'); });

  // ── run scripts ──
  companies = signal<DbMaintenanceCompany[]>([]);
  scripts = signal<DbScriptRow[]>([]);
  loading = signal(true);
  error = signal('');
  search = signal('');
  onlyBehind = signal(false);
  chosen = signal<Set<number>>(new Set());
  mode = signal<DbUpdateMode>('Published');
  upTo = signal<number | null>(null);
  busy = signal(false);
  runError = signal('');
  updates = signal<DbUpdateRow[]>([]);
  current = signal<DbUpdateDetail | null>(null);
  private timer: ReturnType<typeof setTimeout> | null = null;

  readonly visible = computed(() => {
    const q = this.search().trim().toLowerCase();
    return this.companies().filter(c => (!this.onlyBehind() || c.behind > 0)
      && (!q || c.companyName.toLowerCase().includes(q) || c.companyCode.toLowerCase().includes(q)));
  });
  readonly allChosen = computed(() => this.visible().length > 0 && this.visible().every(c => this.chosen().has(c.companyId)));
  readonly someChosen = computed(() => !this.allChosen() && this.visible().some(c => this.chosen().has(c.companyId)));
  readonly behindCount = computed(() => this.companies().filter(c => c.behind > 0).length);
  readonly plan = computed(() => plannedScripts(this.scripts(), this.mode(), this.upTo()));
  readonly planLabel = computed(() => planText(this.plan()));
  readonly lines = computed<CompanyLine[]>(() => { const d = this.current(); return d ? companyLines(d.scripts, d.cells) : []; });

  // ── log ──
  log = signal<DbMaintenanceLogRow[]>([]);
  logQuery = signal<DbMaintenanceLogQuery>({ companyId: null, status: '', search: '', page: 1 });
  logLoading = signal(false);
  logTotal = signal(0);
  openLog = signal<number | null>(null);
  readonly logPages = computed(() => Math.max(1, Math.ceil(this.logTotal() / 50)));

  // ── tools ──
  readonly tools = DB_TOOLS;
  toolCompany = signal<number | null>(null);
  toolBusy = signal<string | null>(null);
  toolError = signal('');
  toolResult = signal<DbToolResult | null>(null);
  backups = signal<CompanyBackups | null>(null);
  readonly toolPick = computed(() => this.companies().find(c => c.companyId === this.toolCompany()) ?? null);

  constructor() {
    inject(DestroyRef).onDestroy(() => this.stopTimer());
  }

  ngOnInit(): void {
    const t = this.route.snapshot.queryParamMap.get('tab');
    if (t === 'log' || (t === 'tools' && this.canTools())) this.tab.set(t);
    this.load();
    if (this.tab() === 'log') this.loadLog();
  }

  setTab(t: DbTab): void {
    this.tab.set(t);
    void this.router.navigate([], { relativeTo: this.route, queryParams: { tab: t === 'run' ? null : t }, replaceUrl: true });
    if (t === 'log') this.loadLog();
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.dbMaintenanceCompanies().pipe(finalize(() => this.loading.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.error.set(res.message || 'Could not load the companies.'); return; }
        this.companies.set(res.data ?? []);
        const ids = new Set((res.data ?? []).map(c => c.companyId));
        this.chosen.set(new Set([...this.chosen()].filter(id => ids.has(id))));
      },
      error: err => this.error.set(apiMessage(err, 'Could not load the companies.')),
    });
    this.api.dbScripts().subscribe({ next: res => { if (res.success) this.scripts.set(res.data ?? []); } });
    this.loadUpdates();
  }

  loadUpdates(): void {
    this.api.dbUpdates().subscribe({
      next: res => {
        if (!res.success) return;
        this.updates.set(res.data ?? []);
        const running = (res.data ?? []).find(u => u.active > 0);
        if (running && this.current()?.updateId !== running.updateId) this.watch(running.updateId);
      },
    });
  }

  toggle(id: number, on: boolean): void {
    const next = new Set(this.chosen());
    if (on) next.add(id); else next.delete(id);
    this.chosen.set(next);
  }

  toggleAll(): void {
    const next = new Set(this.chosen());
    const all = this.allChosen();
    for (const c of this.visible()) { if (all) next.delete(c.companyId); else next.add(c.companyId); }
    this.chosen.set(next);
  }

  setMode(m: DbUpdateMode): void { this.mode.set(m); this.runError.set(''); }

  async start(): Promise<void> {
    if (this.busy()) return;
    const ids = [...this.chosen()];
    if (ids.length === 0) { this.runError.set('Choose at least one company.'); return; }
    if (this.mode() === 'UpTo' && !(this.upTo() && this.upTo()! > 0)) { this.runError.set('Type the number of the last script to run.'); return; }
    if (this.mode() === 'WithDrafts' && !this.canPublish()) { this.runError.set('Publishing the drafts needs the permission to publish scripts.'); return; }
    const p = this.plan();
    if (p.run.length === 0 && p.drafts.length === 0) { this.runError.set('There is no script to run.'); return; }
    const n = ids.length, what = `${n} ${n === 1 ? 'company' : 'companies'}`;
    const ok = await this.dialog.confirm({
      title: `Update ${what}?`, okText: `Run on ${what}`, cancelText: 'Cancel', kind: 'warning',
      message: `Runs ${this.planLabel()} on every chosen company that does not have them, in number order. ` +
        (p.drafts.length ? 'The tested drafts are published first and cannot be changed after. ' : '') +
        'If a script fails on a company, the rest are not run there and the next company goes on.',
    });
    if (!ok) return;
    this.runError.set('');
    void sendWithCode(this.stepUp, () => this.api.startDbUpdate({ mode: this.mode(), upToNumber: this.mode() === 'UpTo' ? this.upTo() : null, companyIds: ids }), {
      ok: res => {
        this.toasts.flash(res.message || 'Started.');
        if (res.data.updateId) this.watch(res.data.updateId);
        this.load();
      },
      fail: message => this.runError.set(message),
      busy: b => this.busy.set(b),
    });
  }

  /** Follows an update on this page every two seconds until it is over. */
  watch(updateId: number): void {
    this.stopTimer();
    this.api.dbUpdate(updateId).subscribe({
      next: res => {
        if (!res.success || !res.data) return;
        this.current.set(res.data);
        if (res.data.active > 0) this.timer = setTimeout(() => this.watch(updateId), UPDATE_REFRESH_MS);
        else { this.loadUpdates(); this.api.dbMaintenanceCompanies().subscribe({ next: r => { if (r.success) this.companies.set(r.data ?? []); } }); }
      },
    });
  }

  stopUpdate(): void {
    const d = this.current();
    if (!d) return;
    this.api.stopDbUpdate(d.updateId).subscribe({
      next: res => { this.toasts.flash(res.message || 'Stopping.'); this.watch(d.updateId); },
      error: err => this.runError.set(apiMessage(err, 'Could not stop.')),
    });
  }

  private stopTimer(): void { if (this.timer) { clearTimeout(this.timer); this.timer = null; } }

  // ── log ──

  setLog(change: Partial<DbMaintenanceLogQuery>): void {
    this.logQuery.set({ ...this.logQuery(), page: 1, ...change });
    if (!('search' in change)) this.loadLog();
  }

  page(p: number): void { this.logQuery.set({ ...this.logQuery(), page: p }); this.loadLog(); }

  loadLog(): void {
    this.logLoading.set(true);
    this.api.dbMaintenanceLog(this.logQuery()).pipe(finalize(() => this.logLoading.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.error.set(res.message || 'Could not load the log.'); return; }
        this.log.set(res.data ?? []);
        this.logTotal.set(res.data?.[0]?.total ?? 0);
      },
      error: err => this.error.set(apiMessage(err, 'Could not load the log.')),
    });
  }

  // ── tools ──

  pickTool(id: number | null): void {
    this.toolCompany.set(id ? Number(id) : null);
    this.toolResult.set(null);
    this.toolError.set('');
    this.backups.set(null);
    if (this.toolCompany()) this.api.companyBackups(this.toolCompany()!).subscribe({ next: r => { if (r.success) this.backups.set(r.data); } });
  }

  fileSizes(): void {
    const id = this.toolCompany();
    if (!id || this.toolBusy()) return;
    this.toolBusy.set('file_sizes');
    this.toolError.set('');
    this.api.dbFileSizes(id).pipe(finalize(() => this.toolBusy.set(null))).subscribe({
      next: res => res.success ? this.toolResult.set(res.data) : this.toolError.set(res.message || 'Could not read the files.'),
      error: err => this.toolError.set(apiMessage(err, 'Could not read the files.')),
    });
  }

  async runTool(t: (typeof DB_TOOLS)[number]): Promise<void> {
    const c = this.toolPick();
    if (!c || this.toolBusy()) return;
    const ok = await this.dialog.confirm({
      title: `${t.title} on ${c.companyName}?`, okText: t.title, cancelText: 'Cancel', kind: t.warn ? 'danger' : 'warning',
      message: `${t.text} ${t.warn ?? ''} Database ${c.databaseName}.`,
    });
    if (!ok) return;
    this.toolError.set('');
    void sendWithCode(this.stepUp, () => this.api.runDbTool(c.companyId, t.tool), {
      ok: res => { this.toasts.flash(res.message || 'Done.'); this.toolResult.set(res.data); },
      fail: message => this.toolError.set(message),
      busy: b => this.toolBusy.set(b ? t.tool : null),
    });
  }

  backUpNow(): void {
    const c = this.toolPick();
    if (!c || this.toolBusy()) return;
    this.toolBusy.set('backup');
    this.toolError.set('');
    this.api.backUpNow(c.companyId).pipe(finalize(() => this.toolBusy.set(null))).subscribe({
      next: res => {
        if (!res.success) { this.toolError.set(res.message || 'Could not start the backup.'); return; }
        this.toasts.flash(res.message || 'Backup asked for.');
        this.pickTool(c.companyId);
      },
      error: err => this.toolError.set(apiMessage(err, 'Could not start the backup.')),
    });
  }

  // ── view helpers ──
  cell = cellLabel;
  tone = cellTone;
  time(v: string | null): string { return when(v); }
  initials(name: string): string {
    const w = name.trim().split(/\s+/).filter(Boolean);
    return (w.length > 1 ? w[0][0] + w[1][0] : (w[0] ?? '?').slice(0, 2)).toUpperCase();
  }
  pct(used: number, size: number): number { return size > 0 ? Math.round(used * 100 / size) : 0; }
  size(bytes: number | null): string { return bytes == null ? '' : bytes > 1048576 ? (bytes / 1048576).toFixed(1) + ' MB' : Math.round(bytes / 1024) + ' KB'; }
  modeLabel(m: DbUpdateMode, n: number | null): string { return m === 'UpTo' ? `Up to ${n}` : m === 'WithDrafts' ? 'With tested drafts' : 'All published'; }
}
