import { Component, computed, inject, input, effect, signal } from '@angular/core';
import { PlatformConsoleApi, TenantUsageDetail, apiMessage } from '../platform-api';
import { indiaToday } from '../plans/catalogue-helpers';
import { at } from './health-helpers';
import { CHART, ago, bars, dayLabel, newRecords, niceMax } from './usage-helpers';

/**
 * A tenant's use over the last 30 days (MainDB 52), on its page in the console: sessions per day as
 * columns (hover or arrow keys for the day), the totals of the week, the users who worked this week,
 * and the same days as a table.
 */
@Component({
  selector: 'app-tenant-usage',
  standalone: true,
  templateUrl: './tenant-usage.html',
  styleUrl: './tenant-usage.scss',
})
export class TenantUsageComponent {
  private api = inject(PlatformConsoleApi);

  readonly companyId = input.required<number>();

  usage = signal<TenantUsageDetail | null>(null);
  loading = signal(true);
  error = signal('');
  asTable = signal(false);
  hover = signal<number | null>(null);

  readonly chart = CHART;
  readonly at = at;
  readonly label = dayLabel;
  readonly records = newRecords;
  readonly today = indiaToday();

  readonly days = computed(() => this.usage()?.days ?? []);
  readonly top = computed(() => niceMax(Math.max(0, ...this.days().map(d => d.sessions))));
  readonly bars = computed(() => bars(this.days().map(d => d.sessions), this.top()));
  readonly baseline = CHART.height - CHART.bottom;
  readonly midY = CHART.top + (CHART.height - CHART.top - CHART.bottom) / 2;
  readonly week = computed(() => {
    const last = this.days().slice(-7);
    return {
      sessions: last.reduce((n, d) => n + d.sessions, 0),
      users: this.usage()?.users.length ?? 0,
      records: this.days().reduce((n, d) => n + (newRecords(d) ?? 0), 0),
      size: [...this.days()].reverse().find(d => d.dbSizeMb !== null)?.dbSizeMb ?? null,
    };
  });
  readonly lastSeen = computed(() => ago(this.usage()?.lastActivityAt, this.today));
  readonly picked = computed(() => { const i = this.hover(); return i === null ? null : this.days()[i] ?? null; });
  /** The tooltip's left edge in percent of the chart, kept inside it. */
  readonly tipLeft = computed(() => {
    const i = this.hover();
    const b = i === null ? null : this.bars()[i];
    if (!b) return 0;
    return Math.min(78, Math.max(0, ((b.x + b.w / 2) / CHART.width) * 100 - 11));
  });

  constructor() {
    effect(() => this.load(this.companyId()));
  }

  load(companyId = this.companyId()): void {
    this.loading.set(true);
    this.error.set('');
    this.api.tenantUsage(companyId).subscribe({
      next: res => {
        this.loading.set(false);
        if (res.success && res.data) this.usage.set(res.data);
        else this.error.set(res.message || 'The usage could not be loaded.');
      },
      error: err => { this.loading.set(false); this.error.set(apiMessage(err, 'The usage could not be loaded.')); },
    });
  }

  key(e: KeyboardEvent): void {
    const n = this.days().length;
    if (!n) return;
    const i = this.hover() ?? n;
    if (e.key === 'ArrowLeft') this.hover.set(Math.max(0, i - 1));
    else if (e.key === 'ArrowRight') this.hover.set(Math.min(n - 1, this.hover() === null ? n - 1 : i + 1));
    else if (e.key === 'Home') this.hover.set(0);
    else if (e.key === 'End') this.hover.set(n - 1);
    else if (e.key === 'Escape') this.hover.set(null);
    else return;
    e.preventDefault();
  }

  isToday(day: string): boolean { return day.slice(0, 10) === this.today; }
}
