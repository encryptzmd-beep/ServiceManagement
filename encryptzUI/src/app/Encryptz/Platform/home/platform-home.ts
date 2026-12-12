import { Component, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { finalize, forkJoin, of } from 'rxjs';
import { PlatformConsoleApi, PlatformOverview, TenantOptions, apiMessage } from '../platform-api';
import { PlatformSessionService } from '../platform-session';
import {
  AttentionCard, Kpi, OverviewList, STATES, pillPrefix, attentionCards, barPath, bars, dayLabel, daysFrom, kpis, linePoints, money, monthLabel,
  axis, sparkPoints, whole,
} from './overview-helpers';
import { OverviewWidthDirective } from './width.directive';

/** One row of the list a card opens: a tenant (to its page) or a ticket (to the ticket). */
interface ListRow { title: string; sub: string; meta: string; pill: string; tone: '' | 'crit' | 'warn'; link: (string | number)[]; }

/**
 * The first page of the platform console: an overview dashboard (MainDB 69). Needs attention
 * first, then the key figures, the trends and two short lists. Every card and figure opens its
 * list; a tenant row opens the tenant, a ticket row opens the ticket. A block shows only with its
 * permission (tenants.view, invoices.view, support.tickets); the API leaves the others out too.
 */
@Component({
  selector: 'app-platform-home',
  standalone: true,
  imports: [RouterLink, FormsModule, OverviewWidthDirective],
  templateUrl: './platform-home.html',
  styleUrl: './platform-home.scss',
})
export class PlatformHomeComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private session = inject(PlatformSessionService);

  readonly firstName = computed(() => (this.session.me()?.fullName ?? '').split(/\s+/)[0] || 'there');
  readonly data = signal<PlatformOverview | null>(null);
  readonly options = signal<TenantOptions | null>(null);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly loadedAt = signal<Date | null>(null);
  partnerId: number | null = null;
  moduleId: number | null = null;

  readonly list = signal<OverviewList | null>(null);
  readonly rows = signal<ListRow[]>([]);
  readonly listLoading = signal(false);
  readonly listError = signal('');

  readonly states = STATES;
  readonly money = money;
  readonly whole = whole;
  readonly sparkPoints = sparkPoints;
  readonly barPath = barPath;

  readonly cards = computed<AttentionCard[]>(() => (this.data() ? attentionCards(this.data()!) : []));
  readonly figures = computed<Kpi[]>(() => (this.data() ? kpis(this.data()!) : []));
  readonly nothing = computed(() => !!this.data() && !this.data()!.tenants && !this.data()!.money && !this.data()!.support);

  /** The width each chart has on the screen (from OverviewWidthDirective); the height is fixed. */
  readonly moneyW = signal(560);
  readonly ticketW = signal(380);
  readonly newW = signal(300);

  /** Money by month: bars in the width there is, 150px high; every other month named when tight. */
  readonly moneyChart = computed(() => {
    const m = this.data()?.money;
    if (!m) return null;
    const W = Math.max(260, this.moneyW()), left = 56, ph = 150, pw = W - left - 6;
    const top = axis(Math.max(1, ...m.byMonth.map(x => x.amount))).max;
    const slot = pw / Math.max(1, m.byMonth.length);
    const c = bars(m.byMonth.map(x => ({ label: monthLabel(x.month), value: x.amount, text: money(x.amount) })), pw, ph, Math.max(4, Math.round(slot * 0.22)), top);
    const every = slot < 30 ? 2 : 1;
    return {
      ...c, W, H: ph + 52, left, pw, ph,
      named: c.bars.map((_, i) => (c.bars.length - 1 - i) % every === 0),
      ticks: [0, 1, 2, 3].map(i => ({ y: ph - i * ph / 3, text: money(c.max * i / 3) })),
    };
  });

  /** Tickets by week, opened and resolved, in the width there is, 150px high. */
  readonly ticketChart = computed(() => {
    const s = this.data()?.support;
    if (!s) return null;
    const W = Math.max(260, this.ticketW()), left = 30, right = 12, ph = 150, pw = W - left - right;
    const max = axis(Math.max(1, ...s.byWeek.map(w => Math.max(w.opened, w.resolved))), 3, true).max;
    const opened = linePoints(s.byWeek.map(w => w.opened), pw, ph, max);
    const resolved = linePoints(s.byWeek.map(w => w.resolved), pw, ph, max);
    const slot = pw / Math.max(1, s.byWeek.length - 1);
    const every = slot < 64 ? 2 : 1;
    const last = s.byWeek.length - 1;
    return {
      W, H: ph + 36, left, pw, ph, max, opened, resolved, hit: Math.max(16, slot),
      openedLine: opened.map(p => `${p.x},${p.y}`).join(' '),
      resolvedLine: resolved.map(p => `${p.x},${p.y}`).join(' '),
      ticks: [0, 1, 2, 3].map(i => ({ y: ph - i * ph / 3, text: whole(max * i / 3) })),
      weeks: s.byWeek.map((w, i) => ({
        x: opened[i].x, label: i === last ? 'This week' : dayLabel(w.weekStart), w,
        named: (last - i) % every === 0, anchor: i === last ? 'end' : i === 0 ? 'start' : 'middle',
      })),
    };
  });

  /** New tenants by month, in the width there is, 110px high. */
  readonly newChart = computed(() => {
    const t = this.data()?.tenants;
    if (!t) return null;
    const W = Math.max(220, this.newW()), pw = W - 4, ph = 110;
    const slot = pw / Math.max(1, t.newByMonth.length);
    const c = bars(t.newByMonth.map(x => ({ label: monthLabel(x.month), value: x.tenants, text: String(x.tenants) })), pw, ph, Math.max(6, Math.round(slot * 0.3)));
    return { ...c, W, H: ph + 40, pw, ph };
  });

  readonly stateParts = computed(() => {
    const t = this.data()?.tenants;
    if (!t) return [];
    return STATES.map(s => ({ ...s, n: t.byState.find(x => x.state === s.key)?.tenants ?? 0 }));
  });
  readonly stateTotal = computed(() => this.stateParts().reduce((a, s) => a + s.n, 0));

  readonly moduleBars = computed(() => {
    const t = this.data()?.tenants;
    if (!t) return [];
    const max = Math.max(1, ...t.byModule.map(m => m.subscriptions));
    return t.byModule.slice(0, 6).map(m => ({ ...m, pct: Math.round(m.subscriptions * 100 / max) }));
  });

  ngOnInit(): void {
    if (this.session.has('tenants.view')) {
      this.api.tenantOptions().subscribe({ next: res => { if (res.success) this.options.set(res.data ?? null); } });
    }
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.overview({ partnerId: this.partnerId, moduleId: this.moduleId }).pipe(finalize(() => this.loading.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.error.set(res.message || 'Could not load the overview.'); return; }
        this.data.set(res.data ?? null);
        this.loadedAt.set(new Date());
        if (this.list()) this.open(this.list()!);
      },
      error: err => this.error.set(apiMessage(err, 'Could not load the overview.')),
    });
  }

  setFilter(): void {
    this.partnerId = this.partnerId ? Number(this.partnerId) : null;
    this.moduleId = this.moduleId ? Number(this.moduleId) : null;
    this.load();
  }

  updated(): string {
    const at = this.loadedAt();
    return at ? at.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '';
  }

  todayText(): string {
    const t = this.data()?.today;
    if (!t) return '';
    return new Date(t.slice(0, 10) + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  }

  /** Opens the list behind a card or a figure. */
  open(list: OverviewList): void {
    this.list.set(list);
    this.rows.set([]);
    this.listError.set('');
    this.listLoading.set(true);
    const fail = (err: unknown) => this.listError.set(apiMessage(err, 'Could not load the list.'));
    const filter = { partnerId: this.partnerId, moduleId: this.moduleId, planId: null };
    const today = this.data()?.today ?? '';

    switch (list.kind) {
      case 'tile':
        this.api.dashboardList(list.tile, filter).pipe(finalize(() => this.listLoading.set(false))).subscribe({
          next: res => res.success ? this.rows.set((res.data ?? []).map(r => {
            const d = daysFrom(today, r.endsOn);
            const dated = list.tile !== 'ActiveTenants' && list.tile !== 'NewThisMonth' && list.tile !== 'Suspended' && list.tile !== 'ProvisionFailed';
            return {
              title: r.companyName,
              sub: [r.moduleName, r.planName, r.detail].filter(Boolean).join(' · ') || r.partnerName,
              meta: r.companyCode,
              pill: r.endsOn ? `${pillPrefix(list.tile, r.state)} ${dayLabel(r.endsOn)}`.trim() : r.state,
              tone: list.tile === 'InGrace' || list.tile === 'ProvisionFailed' ? 'crit'
                : dated && d !== null && d < 0 ? 'crit' : dated && d !== null && d <= 7 ? 'warn' : '',
              link: ['/platform/tenants', r.companyId],
            } as ListRow;
          })) : this.listError.set(res.message || 'Could not load the list.'),
          error: fail,
        });
        break;
      case 'risk':
      case 'users':
        // the health list knows no application: with one chosen, keep the tenants that have it
        forkJoin({
          health: this.api.tenantHealth(list.kind === 'risk' ? 'AtRisk' : 'All', '', this.partnerId),
          scope: this.moduleId ? this.api.dashboardList('ActiveTenants', filter) : of(null),
        }).pipe(finalize(() => this.listLoading.set(false))).subscribe({
          next: ({ health: res, scope }) => {
            if (!res.success) { this.listError.set(res.message || 'Could not load the list.'); return; }
            let data = res.data ?? [];
            if (scope) { const ids = new Set((scope.data ?? []).map(r => r.companyId)); data = data.filter(r => ids.has(r.companyId)); }
            if (list.kind === 'users') data = [...data].filter(r => r.activeUsers7 > 0).sort((a, b) => b.activeUsers7 - a.activeUsers7);
            this.rows.set(data.map(r => ({
              title: r.companyName,
              sub: list.kind === 'risk'
                ? (r.risk === 'NoActivity' ? 'Nobody active for 14 days' : 'Trial ends soon and use fell by half')
                : `${r.sessions7} sessions in 7 days`,
              meta: r.companyCode ?? '',
              pill: list.kind === 'users' ? `${r.activeUsers7} ${r.activeUsers7 === 1 ? 'user' : 'users'}` : (r.lastActivityAt ? `Last ${dayLabel(r.lastActivityAt)}` : 'Never used'),
              tone: list.kind === 'risk' ? 'warn' : '',
              link: ['/platform/tenants', r.companyId],
            })));
          },
          error: fail,
        });
        break;
      case 'tickets':
        this.api.supportQueue({ status: 'Active', assigned: list.filter === 'unassigned' ? 'None' : 'All', search: '' }).pipe(finalize(() => this.listLoading.set(false))).subscribe({
          next: res => {
            if (!res.success) { this.listError.set(res.message || 'Could not load the list.'); return; }
            const data = (res.data?.rows ?? []).filter(r => list.filter !== 'new' || r.platformUnread);
            this.rows.set(data.map(r => ({
              title: `${r.ticketNo} · ${r.subject}`,
              sub: `${r.companyName ?? ''} · ${r.status === 'WaitingOnCustomer' ? 'Waiting on customer' : r.status}`,
              meta: r.assignedToName ? `On ${r.assignedToName}` : 'Nobody on it',
              pill: r.priority,
              tone: r.priority === 'Urgent' ? 'crit' : r.priority === 'High' ? 'warn' : '',
              link: ['/platform/support', r.ticketId],
            })));
          },
          error: fail,
        });
        break;
      case 'payments': {
        const from = today.slice(0, 8) + '01';
        this.api.invoices({ from, to: today.slice(0, 10), partnerId: this.partnerId, take: 200 }).pipe(finalize(() => this.listLoading.set(false))).subscribe({
          next: res => res.success ? this.rows.set((res.data ?? []).map(r => ({
            title: r.companyName,
            sub: `${r.invoiceNo} · ${r.mode}${r.reference ? ' · ' + r.reference : ''}`,
            meta: dayLabel(r.paidOn),
            pill: money(r.total),
            tone: '',
            link: ['/platform/tenants', r.companyId],
          } as ListRow))) : this.listError.set(res.message || 'Could not load the list.'),
          error: fail,
        });
        break;
      }
    }
  }

  @HostListener('document:keydown.escape')
  close(): void { this.list.set(null); }

  endsText(r: { state: string; endsOn: string | null; graceEndsOn: string | null }): string {
    const today = this.data()?.today ?? '';
    if (r.state === 'Grace') return `Ended ${r.endsOn ? dayLabel(r.endsOn) : ''}`.trim();
    const d = daysFrom(today, r.endsOn);
    return r.endsOn ? (d === 0 ? 'Today' : dayLabel(r.endsOn)) : '';
  }

  endsTone(r: { state: string; endsOn: string | null }): string {
    if (r.state === 'Grace') return 'p-u';
    const d = daysFrom(this.data()?.today ?? '', r.endsOn);
    return d !== null && d <= 14 ? 'p-h' : 'p-n';
  }
}
