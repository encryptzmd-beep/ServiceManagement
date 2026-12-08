import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { apiErrorMessage } from '../../Auth/api-error';
import {
  CompanyEntitlement, CompanyEntitlementApi, overUserLimit, planNeedsAction, planStatus, todayIso, usersText,
} from '../../Auth/company-entitlement';

/**
 * Admin > Subscription: the company's applications with their plan and end date, and its users
 * used / licensed. Read-only: plans and extra users are changed by Encryptz or the company's
 * partner on the platform. A company not on a plan yet sees that nothing is limited.
 */
@Component({
  selector: 'app-company-subscription',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (loading()) {
      <section class="ps-card"><div class="ps-state">Loading the subscription...</div></section>
    } @else if (error()) {
      <section class="ps-card"><div class="ps-state" role="alert">{{ error() }}
        <button type="button" class="ps-btn" (click)="load()">Try again</button></div></section>
    } @else if (data(); as d) {
      @if (!d.isAdmin) {
        <section class="ps-card"><div class="ps-state">Only the company's administrators see the subscription.</div></section>
      } @else if (d.billingState !== 'Managed') {
        <section class="ps-card">
          <header><h2>Not on a plan yet</h2>
            <p>Your company uses Encryptz without a plan: nothing is limited. When a plan is set up for you, it is shown here.</p></header>
          <p class="sb-users">{{ users() }}</p>
        </section>
      } @else {
        @if (over()) {
          <p class="sb-alert" role="alert">
            <span class="material-icons" aria-hidden="true">warning</span>
            The company has more active users than its plan allows. Until a user is deactivated or more users are bought,
            only administrators can work.
          </p>
        }
        <section class="ps-card">
          <header><h2>Applications</h2><p>The plan of each application and until when it runs.</p></header>
          @if (d.plans.length === 0) {
            <div class="ps-state">No plan yet.</div>
          } @else {
            <div class="sb-list">
              @for (p of d.plans; track p.moduleKey) {
                <div class="sb-row" [class.warn]="needsAction(p)">
                  <div class="sb-name"><strong>{{ p.moduleName }}</strong><small>{{ p.planName }}@if (p.billingCycle) { · {{ p.billingCycle }} }</small></div>
                  <div class="sb-state">{{ status(p) }}</div>
                </div>
              }
            </div>
          }
        </section>

        <section class="ps-card">
          <header><h2>Users</h2><p>Active users of the company against the users of its plans and any extra users bought.</p></header>
          <p class="sb-users" [class.warn]="over()">{{ users() }}</p>
          @if (d.purchasedUsers > 0) {
            <p class="sb-note">Includes {{ d.purchasedUsers }} extra user{{ d.purchasedUsers === 1 ? '' : 's' }}
              @if (d.licensesValidUntil) { valid until {{ d.licensesValidUntil.slice(0, 10) }} }.</p>
          }
        </section>

        <p class="sb-note">To change a plan or add users, contact Encryptz or your sales partner.</p>
      }
    }
  `,
  styleUrl: './company-print-settings.scss',
  styles: [`
    .sb-list { display: flex; flex-direction: column; }
    .sb-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 16px;
      padding: 12px 0; border-top: 1px solid var(--fx-border, #e2e8f0);
      &:first-child { border-top: 0; padding-top: 0; }
      &.warn .sb-state { color: var(--fx-brand-red, #D42B2B); font-weight: 600; } }
    .sb-name { display: flex; flex-direction: column; gap: 2px; min-width: 0;
      strong { font-size: 14px; } small { font-size: 12px; color: var(--fx-text-secondary, #5a6a7e); } }
    .sb-state { font-size: 13px; color: #334155; }
    .ps-card .sb-users { margin: 0; font-size: 20px; font-weight: 700; color: var(--fx-brand-navy, #1B4A7A);
      &.warn { color: var(--fx-brand-red, #D42B2B); } }
    .sb-note, .ps-card .sb-note { margin: 6px 0 0; font-size: 12.5px; color: var(--fx-text-secondary, #5a6a7e); }
    .sb-alert { display: flex; gap: 8px; align-items: flex-start; margin: 0 0 14px; padding: 10px 12px; border: 1px solid #f3c2c2;
      border-radius: 8px; background: #fdf1f1; color: #8a1f1f; font-size: 13px;
      .material-icons { font-size: 18px; color: var(--fx-brand-red, #D42B2B); } }
  `],
})
export class CompanySubscriptionComponent implements OnInit {
  private api = inject(CompanyEntitlementApi);
  private destroyRef = inject(DestroyRef);
  private today = todayIso();

  loading = signal(true);
  error = signal('');
  data = signal<CompanyEntitlement | null>(null);
  readonly users = computed(() => this.data() ? usersText(this.data()!) : '');
  readonly over = computed(() => !!this.data() && overUserLimit(this.data()!));

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.entitlement().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: res => {
        this.loading.set(false);
        if (res.success && res.data) this.data.set(res.data);
        else this.error.set(res.message || 'The subscription could not be read');
      },
      error: err => { this.loading.set(false); this.error.set(apiErrorMessage(err, 'The subscription could not be read')); },
    });
  }

  status(p: CompanyEntitlement['plans'][number]): string { return planStatus(p, this.today); }
  needsAction(p: CompanyEntitlement['plans'][number]): boolean { return planNeedsAction(p, this.today); }
}
