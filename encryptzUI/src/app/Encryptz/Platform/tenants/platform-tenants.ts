import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Subject, debounceTime, finalize } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { BillingState, PlatformConsoleApi, TenantRow, apiMessage } from '../platform-api';
import { PlatformSessionService } from '../platform-session';
import { indiaToday, isoDate } from '../plans/catalogue-helpers';
import { daysLeft, usersLabel } from './tenant-helpers';

const PAGE = 50;

/**
 * Subscriptions (tenants.view): every tenant with its partner, plans, users and the next end date,
 * newest first. Unassigned tenants are not limited in any way until a plan is set.
 */
@Component({
  selector: 'app-platform-tenants',
  standalone: true,
  imports: [FormsModule, RouterLink],
  templateUrl: './platform-tenants.html',
  styleUrl: './platform-tenants.scss',
})
export class PlatformTenantsComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  readonly session = inject(PlatformSessionService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  rows = signal<TenantRow[]>([]);
  loading = signal(true);
  more = signal(false);
  error = signal('');
  search = signal('');
  billingState = signal<BillingState | ''>('');
  /** Set from Sales partners (?partnerId=…&partner=name): only that partner's tenants. */
  partnerId = signal<number | null>(null);
  partnerName = signal('');
  readonly today = indiaToday();
  readonly canCreate = computed(() => { this.session.me(); return this.session.has('tenants.create'); });

  private searches = new Subject<void>();

  constructor() {
    this.searches.pipe(debounceTime(300), takeUntilDestroyed()).subscribe(() => this.load());
  }

  ngOnInit(): void {
    const q = this.route.snapshot.queryParamMap;
    const id = Number(q.get('partnerId'));
    if (Number.isInteger(id) && id > 0) {
      this.partnerId.set(id);
      this.partnerName.set((q.get('partner') ?? '').slice(0, 200) || `Partner ${id}`);
    }
    this.load();
  }

  clearPartner(): void {
    this.partnerId.set(null);
    this.partnerName.set('');
    this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
    this.load();
  }

  load(append = false): void {
    this.loading.set(true);
    this.error.set('');
    const last = append ? this.rows()[this.rows().length - 1]?.companyId : null;
    this.api.tenants({ search: this.search().trim(), billingState: this.billingState(), partnerId: this.partnerId(), afterId: last, take: PAGE })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: res => {
          if (!res.success) { this.error.set(res.message || 'Could not load the tenants.'); return; }
          const page = res.data ?? [];
          this.rows.set(append ? [...this.rows(), ...page] : page);
          this.more.set(page.length === PAGE);
        },
        error: err => this.error.set(apiMessage(err, 'Could not load the tenants.')),
      });
  }

  onSearch(value: string): void { this.search.set(value); this.searches.next(); }
  onState(value: BillingState | ''): void { this.billingState.set(value); this.load(); }

  users(r: TenantRow): string { return usersLabel(r.usedUsers, r.licensedUsers); }
  over(r: TenantRow): boolean { return r.licensedUsers !== null && r.usedUsers > r.licensedUsers; }
  ends(r: TenantRow): string { return isoDate(r.nextEndsOn); }
  soon(r: TenantRow): boolean { const d = daysLeft(r.nextEndsOn, this.today); return d !== null && d <= 7; }
}
