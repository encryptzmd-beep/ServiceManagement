import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { finalize } from 'rxjs';
import { ApiErrorQuery, ApiErrorRow, ApiErrorSummary, PlatformAlert, PlatformConsoleApi, apiMessage } from '../platform-api';
import { ToastService } from '../../Services/toast-service';
import { alertIcon, alertKind, alertLink, at, duration, openFigures, searchAlerts, sortAlerts } from './health-helpers';
import { timeAgo } from '../shell/notify-helpers';

type Tab = 'alerts' | 'errors';
type ErrorFilter = { kind: '' | 'Error' | 'Slow'; companyId: number | null; companyName: string; endpoint: string; search: string };

/**
 * Errors and alerts (health.view, MainDB 51). Alerts: what needs a platform user (many errors, a
 * failed build, script run or delete, a database server not answering); seen and closed here.
 * Errors: failing and slow requests of the last day or week by tenant and endpoint, and the rows.
 */
@Component({
  selector: 'app-platform-health',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './platform-health.html',
  styleUrls: ['../notices/notices.scss', './platform-health.scss'],
})
export class PlatformHealthComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private toasts = inject(ToastService);
  private router = inject(Router);

  tab = signal<Tab>('alerts');

  alerts = signal<PlatformAlert[]>([]);
  allAlerts = signal(false);
  alertsLoading = signal(true);
  alertsError = signal('');
  closing = signal<PlatformAlert | null>(null);
  closeNote = signal('');
  saving = signal(false);
  formError = signal('');

  days = signal<1 | 7>(1);
  summary = signal<ApiErrorSummary | null>(null);
  rows = signal<ApiErrorRow[]>([]);
  more = signal(false);
  errorsLoading = signal(false);
  errorsError = signal('');
  filter = signal<ErrorFilter>(
    { kind: '', companyId: null, companyName: '', endpoint: '', search: '' });
  open = signal<number | null>(null);

  readonly at = at;
  readonly duration = duration;
  readonly kind = alertKind;
  readonly link = alertLink;
  readonly sorted = computed(() => sortAlerts(this.alerts()));
  readonly openCount = computed(() => this.alerts().filter(a => !a.resolvedAt).length);

  // redesign 2026-12-13: figures at the top, search, all clear
  readonly icon = alertIcon;
  readonly ago = timeAgo;
  alertSearch = signal('');
  /** The last 24 hours, for the figures (read once and on Refresh, whatever the tab shows). */
  day = signal<ApiErrorSummary | null>(null);
  checkedAt = signal('');
  readonly figures = computed(() => openFigures(this.alerts()));
  readonly shownAlerts = computed(() => searchAlerts(this.sorted(), this.alertSearch()));
  readonly unseen = computed(() => this.alerts().some(a => !a.isRead && !a.resolvedAt));

  ngOnInit(): void { this.loadAlerts(); this.loadDay(); }

  loadDay(): void {
    this.api.errorSummary(1).subscribe({ next: res => { if (res.success) this.day.set(res.data ?? null); }, error: () => { /* the figures show a dash */ } });
  }

  refresh(): void {
    this.loadAlerts();
    this.loadDay();
    if (this.tab() === 'errors') this.loadErrors();
  }

  /** A figure of errors or slow requests opens the Errors tab with that kind. */
  showErrors(kind: '' | 'Error' | 'Slow'): void {
    this.tab.set('errors');
    if (this.days() !== 1) this.days.set(1);
    this.filter.set({ ...this.filter(), kind });
    this.loadErrors();
  }

  show(tab: Tab): void {
    this.tab.set(tab);
    if (tab === 'errors' && !this.summary()) this.loadErrors();
  }

  // ── alerts ──

  loadAlerts(): void {
    this.alertsLoading.set(true);
    this.alertsError.set('');
    this.api.alerts(this.allAlerts()).pipe(finalize(() => this.alertsLoading.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.alertsError.set(res.message || 'Could not load the alerts.'); return; }
        this.alerts.set(res.data ?? []);
        this.checkedAt.set(new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }));
      },
      error: err => this.alertsError.set(apiMessage(err, 'Could not load the alerts.')),
    });
  }

  toggleAll(all: boolean): void { this.allAlerts.set(all); this.loadAlerts(); }

  seeAll(): void {
    this.api.markAlertsRead(null).subscribe({ next: () => this.alerts.update(l => l.map(a => ({ ...a, isRead: true }))) });
  }

  go(a: PlatformAlert): void {
    if (!a.isRead) {
      this.api.markAlertsRead(a.alertId).subscribe();
      this.alerts.update(l => l.map(x => x.alertId === a.alertId ? { ...x, isRead: true } : x));
    }
    const link = alertLink(a.link);
    if (link) void this.router.navigateByUrl(link);
  }

  askClose(a: PlatformAlert): void { this.formError.set(''); this.closeNote.set(''); this.closing.set(a); }

  close(): void {
    const a = this.closing();
    if (!a || this.saving()) return;
    if (this.closeNote().length > 400) { this.formError.set('The note is up to 400 characters.'); return; }
    this.saving.set(true);
    this.api.resolveAlert(a.alertId, this.closeNote().trim()).pipe(finalize(() => this.saving.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.formError.set(res.message || 'Could not close it.'); return; }
        this.toasts.flash(res.message || 'Alert closed.');
        this.closing.set(null);
        this.loadAlerts();
      },
      error: err => this.formError.set(apiMessage(err, 'Could not close it.')),
    });
  }

  cancelClose(): void { if (!this.saving()) this.closing.set(null); }

  // ── errors ──

  setDays(days: 1 | 7): void { this.days.set(days); this.loadErrors(); }

  loadErrors(): void {
    this.errorsLoading.set(true);
    this.errorsError.set('');
    this.api.errorSummary(this.days()).subscribe({
      next: res => res.success ? this.summary.set(res.data ?? null) : this.errorsError.set(res.message || 'Could not load the errors.'),
      error: err => this.errorsError.set(apiMessage(err, 'Could not load the errors.')),
    });
    this.loadRows(false);
  }

  private query(beforeId: number | null): ApiErrorQuery {
    const f = this.filter();
    return { days: this.days(), kind: f.kind, companyId: f.companyId, endpoint: f.endpoint, search: f.search.trim(), beforeId, take: 50 };
  }

  loadRows(append: boolean): void {
    const last = append ? this.rows()[this.rows().length - 1]?.errorId ?? null : null;
    this.errorsLoading.set(true);
    this.api.errors(this.query(last)).pipe(finalize(() => this.errorsLoading.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.errorsError.set(res.message || 'Could not load the errors.'); return; }
        const data = res.data ?? [];
        this.rows.set(append ? [...this.rows(), ...data] : data);
        this.more.set(data.length === 50);
      },
      error: err => this.errorsError.set(apiMessage(err, 'Could not load the errors.')),
    });
  }

  patchFilter(change: Partial<ErrorFilter>): void {
    this.filter.set({ ...this.filter(), ...change });
    this.loadRows(false);
  }

  byTenant(companyId: number | null, name: string): void { this.patchFilter({ companyId, companyName: companyId ? name : '', endpoint: '' }); }
  byEndpoint(endpoint: string): void { this.patchFilter({ endpoint, companyId: null, companyName: '' }); }
  clearFilter(): void { this.patchFilter({ kind: '', companyId: null, companyName: '', endpoint: '', search: '' }); }
  hasFilter(): boolean { const f = this.filter(); return !!(f.kind || f.companyId || f.endpoint || f.search); }
  toggle(id: number): void { this.open.set(this.open() === id ? null : id); }
}
