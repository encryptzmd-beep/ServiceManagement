import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { PlatformConsoleApi, TenantHealthRow, apiMessage } from '../platform-api';
import { indiaToday } from '../plans/catalogue-helpers';
import { ago, riskLabel, trend } from './usage-helpers';

/**
 * Tenant health (tenants.view, MainDB 52): every tenant's last activity and use of the last 7 days
 * against the 7 before, and the tenants at risk (nobody worked for 14 days, or use falling while a
 * trial ends). A tenant opens its page with the 30-day chart.
 */
@Component({
  selector: 'app-tenant-health',
  standalone: true,
  imports: [FormsModule, RouterLink],
  templateUrl: './tenant-health.html',
  styleUrl: '../notices/notices.scss',
})
export class TenantHealthComponent implements OnInit {
  private api = inject(PlatformConsoleApi);

  rows = signal<TenantHealthRow[]>([]);
  filter = signal<'All' | 'AtRisk'>('AtRisk');
  search = signal('');
  loading = signal(true);
  error = signal('');

  readonly today = indiaToday();
  readonly risk = riskLabel;
  readonly trend = trend;
  readonly atRisk = computed(() => this.rows().filter(r => r.risk).length);

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.tenantHealth(this.filter(), this.search()).subscribe({
      next: res => {
        this.loading.set(false);
        if (res.success) this.rows.set(res.data ?? []);
        else this.error.set(res.message || 'The tenants could not be loaded.');
      },
      error: err => { this.loading.set(false); this.error.set(apiMessage(err, 'The tenants could not be loaded.')); },
    });
  }

  setFilter(f: 'All' | 'AtRisk'): void { this.filter.set(f); this.load(); }

  ago(v: string | null): string { return ago(v, this.today); }
}
