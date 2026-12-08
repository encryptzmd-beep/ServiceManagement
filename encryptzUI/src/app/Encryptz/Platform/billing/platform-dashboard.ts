import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import {
  DashboardFilter, DashboardRow, DashboardTile, DashboardTiles, PlatformConsoleApi, TenantOptions, apiMessage,
} from '../platform-api';
import { PlatformSessionService } from '../platform-session';
import { OnboardingTrialRow, onboardingSteps } from '../platform-api';
import { isoDate } from '../plans/catalogue-helpers';
import { TILES } from './billing-helpers';

/**
 * Dashboard (tenants.view): one number per tile (active tenants, trials ending, grace, dropped to
 * Free, due this month, unassigned, suspended, set-up failed, upgrade requests) and the money
 * received this month, for all tenants or one partner, application or plan. A tile opens the list
 * of its tenants (up to 500), each linking to the tenant.
 */
@Component({
  selector: 'app-platform-dashboard',
  standalone: true,
  imports: [FormsModule, RouterLink, DecimalPipe],
  templateUrl: './platform-dashboard.html',
  styleUrl: './billing.scss',
})
export class PlatformDashboardComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  readonly session = inject(PlatformSessionService);

  readonly tiles = TILES;
  counts = signal<DashboardTiles | null>(null);
  options = signal<TenantOptions | null>(null);
  filter = signal<DashboardFilter>({ partnerId: null, moduleId: null, planId: null });
  loading = signal(true);
  error = signal('');
  tile = signal<DashboardTile | null>(null);
  rows = signal<DashboardRow[]>([]);
  listLoading = signal(false);
  listError = signal('');
  /** The trials with their getting-started progress (MainDB 56). */
  trials = signal<OnboardingTrialRow[]>([]);
  readonly steps = onboardingSteps;

  readonly plans = computed(() => {
    const m = this.filter().moduleId;
    return (this.options()?.plans ?? []).filter(p => !m || p.moduleId === m);
  });
  readonly tileLabel = computed(() => TILES.find(t => t.key === this.tile())?.label ?? '');
  readonly canPay = computed(() => { this.session.me(); return this.session.has('invoices.view'); });

  ngOnInit(): void {
    this.api.tenantOptions().subscribe({ next: res => { if (res.success) this.options.set(res.data ?? null); } });
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.dashboard(this.filter()).pipe(finalize(() => this.loading.set(false))).subscribe({
      next: res => res.success ? this.counts.set(res.data ?? null) : this.error.set(res.message || 'Could not load the dashboard.'),
      error: err => this.error.set(apiMessage(err, 'Could not load the dashboard.')),
    });
    if (this.tile()) this.openTile(this.tile()!);
    this.api.onboardingTrials(this.filter().partnerId).subscribe({
      next: res => this.trials.set(res.success ? res.data ?? [] : []),
      error: () => this.trials.set([]),
    });
  }

  setFilter(change: Partial<DashboardFilter>): void {
    const next = { ...this.filter(), ...change };
    if ('moduleId' in change) next.planId = null;
    for (const k of ['partnerId', 'moduleId', 'planId'] as const) next[k] = next[k] ? Number(next[k]) : null;
    this.filter.set(next);
    this.load();
  }

  count(key: DashboardTile): number {
    const c = this.counts();
    if (!c) return 0;
    return (c as unknown as Record<string, number>)[key.charAt(0).toLowerCase() + key.slice(1)] ?? 0;
  }

  openTile(key: DashboardTile): void {
    this.tile.set(key);
    this.listLoading.set(true);
    this.listError.set('');
    this.api.dashboardList(key, this.filter()).pipe(finalize(() => this.listLoading.set(false))).subscribe({
      next: res => res.success ? this.rows.set(res.data ?? []) : this.listError.set(res.message || 'Could not load the list.'),
      error: err => this.listError.set(apiMessage(err, 'Could not load the list.')),
    });
  }

  closeTile(): void { this.tile.set(null); this.rows.set([]); }
  date(v: string | null | undefined): string { return isoDate(v); }
}
