import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Observable } from 'rxjs';
import {
  PlatformConsoleApi, ReportChoices, ReportOnboardingRow, ReportSmsRow, ReportTicketRow, apiMessage,
} from '../platform-api';
import { ApiResult, PlatformSessionService } from '../platform-session';
import { indiaToday } from '../plans/catalogue-helpers';
import {
  DETAILS, GROUPS, PERIODS, Period, REPORT_PAGE, REPORT_TITLE, ReportFigure, ReportGroup, ReportKind, ReportTable,
  dmy, dmyTime, groupTitle, onboardingFigures, onboardingTable, periodRange, reportFileName, smsFigures, smsTable,
  summaryRows, ticketFigures, ticketTable,
} from './report-helpers';
import { ReportDoc, downloadExcel, downloadPdf, loadLogo, printReport } from './report-export';

type AnyRow = ReportTicketRow | ReportOnboardingRow | ReportSmsRow;

/**
 * Reports (MainDB 83): support tickets, tenant onboarding and the SMS log for a period, grouped the way
 * the user chooses, one sidebar item each (/platform/reports/tickets, /onboarding, /sms). Summary shows the
 * grouped table; Detailed shows the records group by group (a summary row opens Detailed on its group). One view is
 * on screen at a time, and Excel, PDF and Print give the view on screen. Each page needs its permission (support.tickets,
 * tenants.view, settings.manage, checked by the route); the grouping is kept in the address.
 */
@Component({
  selector: 'app-platform-reports',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './platform-reports.html',
  styleUrls: ['./platform-reports.scss'],
})
export class PlatformReportsComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private session = inject(PlatformSessionService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly periods = PERIODS;
  readonly today = indiaToday();

  choices = signal<ReportChoices | null>(null);
  kind = signal<ReportKind>('tickets');
  by = signal('tenant');
  period = signal<Period>('thisMonth');
  from = signal(periodRange('thisMonth', this.today).from);
  to = signal(this.today);
  partnerId = signal<number | null>(null);
  moduleId = signal<number | null>(null);

  rows = signal<AnyRow[]>([]);
  loggedSince = signal<string | null>(null);
  /** Summary (the grouped table) or Detailed (the records, group by group). */
  view = signal<'summary' | 'detailed'>('summary');
  /** In Detailed: the one group shown (a summary row was pressed), or null for every group. */
  open = signal<string | null>(null);
  loading = signal(false);
  error = signal('');
  busy = signal('');
  /** A download or print that did not work; shown above the figures, the report stays. */
  actionError = signal('');
  /** The logo for the downloads and print, read once. */
  private logo: string | null = null;

  readonly groups = computed(() => GROUPS[this.kind()]);
  readonly scoped = computed(() => this.kind() !== 'sms');

  readonly table = computed<ReportTable<AnyRow>>(() => {
    const r = this.rows();
    switch (this.kind()) {
      case 'onboarding': return onboardingTable(r as ReportOnboardingRow[], this.by()) as ReportTable<AnyRow>;
      case 'sms': return smsTable(r as ReportSmsRow[], this.by()) as ReportTable<AnyRow>;
      default: return ticketTable(r as ReportTicketRow[], this.by()) as ReportTable<AnyRow>;
    }
  });

  readonly figures = computed<ReportFigure[]>(() => {
    const r = this.rows();
    switch (this.kind()) {
      case 'onboarding': return onboardingFigures(r as ReportOnboardingRow[]);
      case 'sms': return smsFigures(r as ReportSmsRow[]);
      default: return ticketFigures(r as ReportTicketRow[]);
    }
  });

  readonly openGroup = computed<ReportGroup<AnyRow> | null>(() => this.table().groups.find(g => g.key === this.open()) ?? null);
  readonly detail = computed(() => DETAILS[this.kind()]);
  /** The groups the Detailed view lists: the one picked, or all of them. */
  readonly detailGroups = computed(() => {
    const g = this.openGroup();
    return (g ? [g] : this.table().groups).map(x => ({ group: x, cells: x.rows.map(r => this.detail().cells(r)) }));
  });
  readonly noun = computed(() => this.kind() === 'tickets' ? 'tickets' : this.kind() === 'onboarding' ? 'tenants' : 'SMS');
  /** "1 ticket", "3 tickets" */
  count(n: number): string {
    const one = this.kind() === 'tickets' ? 'ticket' : this.kind() === 'onboarding' ? 'tenant' : 'SMS';
    return `${n} ${n === 1 ? one : this.noun()}`;
  }
  readonly smsSince = computed(() => dmy(this.loggedSince()));

  readonly page = computed(() => REPORT_PAGE[this.kind()]);

  ngOnInit(): void {
    void loadLogo().then(l => this.logo = l);
    const q = this.route.snapshot.queryParamMap;
    const kind = this.route.snapshot.data['kind'] as ReportKind | undefined;
    if (kind && GROUPS[kind]) this.kind.set(kind);
    if (q.get('view') === 'detailed') this.view.set('detailed');
    const by = q.get('by');
    if (by && GROUPS[this.kind()].some(g => g.key === by)) this.by.set(by);
    else this.by.set(GROUPS[this.kind()][0].key);

    this.api.reportChoices().subscribe({
      next: res => {
        if (!res.success || !res.data) { this.error.set(res.message || 'The reports could not be opened.'); return; }
        this.choices.set(res.data);
        this.load();
      },
      error: err => this.error.set(apiMessage(err, 'The reports could not be opened.')),
    });
  }

  setBy(by: string): void { this.by.set(by); this.open.set(null); this.keep(); }

  setPeriod(p: Period): void {
    this.period.set(p);
    if (p !== 'custom') { const r = periodRange(p, this.today); this.from.set(r.from); this.to.set(r.to); this.load(); }
  }

  setDate(which: 'from' | 'to', v: string): void {
    (which === 'from' ? this.from : this.to).set(v);
    this.period.set('custom');
    if (this.from() && this.to()) this.load();
  }

  setScope(which: 'partner' | 'module', v: number | null): void {
    (which === 'partner' ? this.partnerId : this.moduleId).set(v ? Number(v) : null);
    this.load();
  }

  /** A summary row: open the Detailed view on that group. */
  toggle(g: ReportGroup<AnyRow>): void { this.open.set(g.key); this.setView('detailed'); }

  setView(v: 'summary' | 'detailed'): void {
    if (v === 'summary') this.open.set(null);
    this.view.set(v);
    this.keep();
  }

  load(): void {
    const q = { from: this.from(), to: this.to(), partnerId: this.partnerId(), moduleId: this.moduleId() };
    this.loading.set(true);
    this.error.set('');
    this.open.set(null);
    const k = this.kind();
    const call: Observable<ApiResult<unknown>> = k === 'onboarding' ? this.api.reportOnboarding(q)
      : k === 'sms' ? this.api.reportSms(q) : this.api.reportTickets(q);
    call.subscribe({
      next: res => {
        if (this.kind() !== k) return;
        this.loading.set(false);
        if (!res.success) { this.rows.set([]); this.error.set(res.message || 'The report could not be read.'); return; }
        if (k === 'sms') {
          const page = res.data as { rows: ReportSmsRow[]; loggedSince: string | null };
          this.rows.set(page?.rows ?? []);
          this.loggedSince.set(page?.loggedSince ?? null);
        } else {
          this.rows.set((res.data as AnyRow[]) ?? []);
        }
      },
      error: err => { this.loading.set(false); this.rows.set([]); this.error.set(apiMessage(err, 'The report could not be read.')); },
    });
  }

  private keep(): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams: { by: this.by(), view: this.view() === 'detailed' ? 'detailed' : null }, replaceUrl: true });
  }

  filtersText(labels = false): string {
    const parts = [(labels ? 'Period: ' : '') + `${dmy(this.from())} to ${dmy(this.to())}`];
    if (this.scoped()) {
      const c = this.choices();
      const partner = this.partnerId() ? c?.partners.find(p => p.id === this.partnerId())?.name ?? 'One partner' : 'All partners';
      const app = this.moduleId() ? c?.applications.find(a => a.id === this.moduleId())?.name ?? 'One application' : 'All applications';
      parts.push(labels ? `Sales partner: ${partner}` : partner, labels ? `Application: ${app}` : app);
    }
    return parts.join(' · ');
  }

  private doc(): ReportDoc {
    const detailed = this.view() === 'detailed';
    const now = new Date();
    const at = `${dmy(indiaToday(now))} ${new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }).format(now)}`;
    return {
      company: this.choices()?.company ?? { name: 'Encryptz' },
      logo: this.logo,
      report: this.page().title,
      title: `${REPORT_TITLE[this.kind()]} by ${groupTitle(this.by()).toLowerCase()}`,
      subtitle: this.filtersText(true),
      generatedAt: at,
      generatedBy: this.session.me()?.fullName ?? 'a platform user',
      fileName: reportFileName(this.kind(), this.by(), this.from(), this.to()) + (detailed ? '_detailed' : ''),
      view: detailed ? 'Details' : 'Summary',
      blocks: detailed
        ? this.detailGroups().map(d => ({ heading: `${d.group.label}: ${this.count(d.group.rows.length)}`, rows: [this.detail().columns, ...d.cells], total: false }))
        : [{ heading: 'Summary', rows: summaryRows(this.table(), this.by()), total: true }],
    };
  }

  async excel(): Promise<void> { await this.run('excel', () => downloadExcel(this.doc())); }

  async pdf(): Promise<void> { await this.run('pdf', () => downloadPdf(this.doc())); }

  print(): void {
    this.actionError.set('');
    if (!printReport(this.doc())) this.actionError.set('The report could not be printed. Try again.');
  }

  private async run(what: string, job: () => Promise<void>): Promise<void> {
    this.busy.set(what);
    this.actionError.set('');
    try { await job(); } catch { this.actionError.set('The file could not be made. Try again.'); } finally { this.busy.set(''); }
  }

  readonly dmyTime = dmyTime;
  readonly groupTitle = groupTitle;
}
