import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { PlatformConsoleApi, TenantHealthRow, apiMessage } from '../platform-api';
import { indiaToday } from '../plans/catalogue-helpers';
import { tenantInitials } from '../tenants/subscriptions-helpers';
import { HEALTH_TABS, HealthView, healthFigures, healthPill, inHealthView, lastActivity, trendChip, weekText } from './tenant-health-helpers';

const PAGE = 50;

/**
 * Tenant health (tenants.view, MainDB 52): every tenant's last activity and use of the last 7 days
 * against the 7 before, and the tenants at risk (nobody worked for 14 days, or use falling while a
 * trial ends). Redesigned 2026-12-13: every tenant is read once (the API gives up to 500), the four
 * figures and the tab counts are counted from it, and a figure or a tab filters the table. A tenant
 * opens its page with the 30-day chart.
 */
@Component({
  selector: 'app-tenant-health',
  standalone: true,
  imports: [FormsModule, RouterLink],
  templateUrl: './tenant-health.html',
  styleUrls: ['../notices/notices.scss', './tenant-health.scss'],
})
export class TenantHealthComponent implements OnInit, OnDestroy {
  private api = inject(PlatformConsoleApi);
  private router = inject(Router);
  private timer: ReturnType<typeof setTimeout> | null = null;

  rows = signal<TenantHealthRow[]>([]);
  view = signal<HealthView>('AtRisk');
  search = signal('');
  shown = signal(PAGE);
  loading = signal(true);
  error = signal('');

  readonly tabs = HEALTH_TABS;
  readonly today = indiaToday();
  readonly figures = computed(() => healthFigures(this.rows()));
  readonly list = computed(() => this.rows().filter(r => inHealthView(r, this.view())).map(r => ({
    row: r, initials: tenantInitials(r.companyName), last: lastActivity(r, this.today), week: weekText(r),
    trend: trendChip(r), pill: healthPill(r),
  })));
  readonly visible = computed(() => this.list().slice(0, this.shown()));

  ngOnInit(): void { this.load(); }
  ngOnDestroy(): void { if (this.timer) clearTimeout(this.timer); }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.tenantHealth('All', this.search()).subscribe({
      next: res => {
        this.loading.set(false);
        if (res.success) this.rows.set(res.data ?? []);
        else this.error.set(res.message || 'The tenants could not be loaded.');
      },
      error: err => { this.loading.set(false); this.error.set(apiMessage(err, 'The tenants could not be loaded.')); },
    });
  }

  setView(v: HealthView): void { this.view.set(v); this.shown.set(PAGE); }

  count(v: HealthView): number {
    const f = this.figures();
    return v === 'AtRisk' ? f.atRisk : v === 'Never' ? f.never : f.all;
  }

  onSearch(v: string): void {
    this.search.set(v);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.shown.set(PAGE); this.load(); }, 300);
  }

  more(): void { this.shown.update(n => n + PAGE); }

  open(r: TenantHealthRow): void { this.router.navigate(['/platform/tenants', r.companyId]); }
}
