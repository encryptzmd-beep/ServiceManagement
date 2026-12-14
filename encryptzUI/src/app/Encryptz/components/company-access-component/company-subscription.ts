import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, input, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { apiErrorMessage } from '../../Auth/api-error';
import { ToastService } from '../../Services/toast-service';
import { OnlinePaymentService, PayTenantPage } from '../../Services/online-payment';
import { dayText } from '../../Auth/signup-plans';
import { SubscriptionPayComponent } from './subscription-pay';
import {
  CompanyBilling, CompanyEntitlement, CompanyEntitlementApi, UpgradeRequestCreate, overUserLimit, planNeedsAction, planStatus,
  tierText, todayIso, upgradeProblem, usedOfText, usersText,
} from '../../Auth/company-entitlement';

/**
 * Admin > Subscription: the company's applications with their plan and end date, and its users
 * used / licensed. Plans and extra users are changed by Encryptz or the company's partner on the
 * platform; an administrator of a company on a plan can ask for another plan or more users here
 * (Upgrade / Add users) and print the company's invoices. A company not on a plan yet sees that
 * nothing is limited. When online payments are on (MainDB 85) the applications have their Pay, Change
 * plan and Upgrade buttons and the plans are paid here; switched off, the page works as before.
 */
@Component({
  selector: 'app-company-subscription',
  standalone: true,
  imports: [FormsModule, RouterLink, DecimalPipe, SubscriptionPayComponent],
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
          <header><h2>Your plan</h2><p>The tier of your plan and the users and branches it includes.</p></header>
          <dl class="sb-facts">
            @if (tier()) { <div><dt>Tier</dt><dd>{{ tier() }}</dd></div> }
            <div><dt>Users</dt><dd [class.warn]="over()">{{ usersOf() }}</dd></div>
            <div><dt>Branches</dt><dd>{{ branchesOf() }}</dd></div>
          </dl>
        </section>

        @if (pay(); as p) {
          <app-subscription-pay [page]="p" [canAsk]="askable()" (ask)="openForm('Plan', $event)" (changed)="load()" />
        } @else {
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
        }

        <section class="ps-card">
          <header><h2>Users</h2><p>Active users of the company against the users of its plans and any extra users bought.</p></header>
          <p class="sb-users" [class.warn]="over()">{{ users() }}</p>
          @if (d.purchasedUsers > 0) {
            <p class="sb-note">Includes {{ d.purchasedUsers }} extra user{{ d.purchasedUsers === 1 ? '' : 's' }}
              @if (d.licensesValidUntil) { valid until {{ d.licensesValidUntil.slice(0, 10) }} }.</p>
          }
        </section>

        <section class="ps-card">
          <header id="sb-ask"><h2>{{ pay() ? 'Ask for a change' : 'Upgrade' }}</h2><p>Ask for {{ pay() ? 'more users' : 'another plan or more users' }}. Encryptz or your sales partner contacts you; the change is made when it is paid.</p></header>
          @if (!form()) {
            <div class="sb-actions">
              @if (!pay() && billing()?.planOptions?.length) {
                <button type="button" class="ps-btn" (click)="openForm('Plan')">Upgrade plan</button>
              }
              <button type="button" class="ps-btn" (click)="openForm('Users')">Add users</button>
            </div>
          } @else {
            @let f = form()!;
            <form class="sb-form" (ngSubmit)="send()" novalidate>
              @if (f.kind === 'Plan') {
                <label for="sb-plan">Plan</label>
                <select id="sb-plan" name="plan" [ngModel]="f.wantedPlanId" (ngModelChange)="choosePlan($event)">
                  @for (o of billing()?.planOptions ?? []; track o.planId) {
                    <option [ngValue]="o.planId">{{ o.moduleName }}: {{ o.planName }} ({{ o.includedUsers }} users)</option>
                  }
                </select>
              } @else {
                <label for="sb-users">How many more users</label>
                <input id="sb-users" name="users" type="number" min="1" max="10000" step="1" [ngModel]="f.wantedUsers" (ngModelChange)="patch({ wantedUsers: $event === null ? null : +$event })" />
              }
              <label for="sb-note">Note <small>(optional)</small></label>
              <textarea id="sb-note" name="note" rows="2" maxlength="400" [ngModel]="f.note" (ngModelChange)="patch({ note: $event })"></textarea>
              @if (formError()) { <p class="sb-error" role="alert">{{ formError() }}</p> }
              <div class="sb-actions">
                <button type="button" class="ps-btn" (click)="form.set(null)" [disabled]="sending()">Cancel</button>
                <button type="submit" class="ps-btn sb-primary" [disabled]="sending()">{{ sending() ? 'Sending...' : 'Send request' }}</button>
              </div>
            </form>
          }
          @if (billing()?.upgradeRequests?.length) {
            <div class="sb-list sb-gap">
              @for (r of billing()!.upgradeRequests; track r.upgradeRequestId) {
                <div class="sb-row">
                  <div class="sb-name"><strong>{{ r.kind === 'Users' ? r.wantedUsers + ' more users' : r.moduleName + ': ' + r.wantedPlanName }}</strong>
                    <small>Asked {{ r.requestedAt.slice(0, 10) }}@if (r.requestedByName) { by {{ r.requestedByName }} }@if (r.closeNote) { · {{ r.closeNote }} }</small></div>
                  <div class="sb-state">{{ r.status === 'Open' ? 'Waiting' : r.status }}</div>
                </div>
              }
            </div>
          }
        </section>

        <section class="ps-card">
          <header><h2>{{ pay() ? 'Payments' : 'Invoices' }}</h2><p>Every payment of the {{ pay() ? 'business' : 'company' }}, with its GST invoice to print.</p></header>
          @if (!billing()?.invoices?.length) {
            <div class="ps-state">{{ pay() ? 'No payment yet.' : 'No invoice yet.' }}</div>
          } @else if (pay()) {
            <table class="sb-pays">
              <thead><tr><th>Date</th><th>For</th><th>Invoice</th><th>Amount</th></tr></thead>
              <tbody>
                @for (i of billing()!.invoices; track i.invoiceId) {
                  <tr><td>{{ day(i.invoiceDate) }}</td><td>{{ i.paidFor || i.reference }}</td>
                    <td><a [routerLink]="['/company/invoices', i.invoiceId]">{{ i.invoiceNo }}</a></td><td>₹{{ i.total | number: '1.2-2' }}</td></tr>
                }
              </tbody>
            </table>
          } @else {
            <div class="sb-list">
              @for (i of billing()!.invoices; track i.invoiceId) {
                <div class="sb-row">
                  <div class="sb-name"><strong><a [routerLink]="['/company/invoices', i.invoiceId]">{{ i.invoiceNo }}</a></strong>
                    <small>{{ i.invoiceDate.slice(0, 10) }}@if (i.reference) { · {{ i.reference }} }</small></div>
                  <div class="sb-state">₹{{ i.total | number: '1.2-2' }}</div>
                </div>
              }
            </div>
          }
        </section>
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
    .sb-actions { display: flex; gap: 8px; flex-wrap: wrap; }
    .sb-gap { margin-top: 14px; }
    .sb-facts { display: flex; flex-wrap: wrap; gap: 10px 32px; margin: 0;
      div { min-width: 0; } dt { font-size: 12px; color: var(--fx-text-secondary, #5a6a7e); }
      dd { margin: 2px 0 0; font-size: 18px; font-weight: 700; color: var(--fx-brand-navy, #1B4A7A); overflow-wrap: anywhere; &.warn { color: var(--fx-brand-red, #D42B2B); } } }
    .sb-form { display: flex; flex-direction: column; gap: 6px; max-width: 460px;
      label { font-size: 13px; font-weight: 600; color: #33415c; small { font-weight: 400; color: #5a6a7e; } }
      select, input, textarea { width: 100%; box-sizing: border-box; padding: 8px 10px; border: 1px solid #dce3ec; border-radius: 8px; font: inherit; font-size: 14px; }
      .sb-actions { margin-top: 6px; } }
    .sb-primary { background: var(--fx-brand-navy, #1B4A7A); border-color: var(--fx-brand-navy, #1B4A7A); color: #fff; }
    .sb-error { margin: 0; font-size: 13px; color: #b42318; }
    .sb-pays { width: 100%; border-collapse: collapse; font-size: 14px;
      th { padding: 8px; border-bottom: 1px solid #e6ebf2; color: #4d5a70; font-size: 12px; font-weight: 600; text-align: left; text-transform: uppercase; }
      td { padding: 10px 8px; border-bottom: 1px solid #e6ebf2; text-align: left; } tr:last-child td { border-bottom: 0; }
      a { color: var(--fx-brand-navy, #1B4A7A); font-weight: 600; } }
    @media (max-width: 560px) { .sb-pays { thead { display: none; } tbody, tr, td { display: block; } tr { padding: 10px 0; border-bottom: 1px solid #e6ebf2; &:last-child { border-bottom: 0; } } td { padding: 2px 0; border: 0; } } }
    .sb-name a { color: var(--fx-brand-navy, #1B4A7A); }
    .sb-alert { display: flex; gap: 8px; align-items: flex-start; margin: 0 0 14px; padding: 10px 12px; border: 1px solid #f3c2c2;
      border-radius: 8px; background: #fdf1f1; color: #8a1f1f; font-size: 13px;
      .material-icons { font-size: 18px; color: var(--fx-brand-red, #D42B2B); } }
  `],
})
export class CompanySubscriptionComponent implements OnInit {
  private api = inject(CompanyEntitlementApi);
  private destroyRef = inject(DestroyRef);
  private today = todayIso();
  private toasts = inject(ToastService);
  private payments = inject(OnlinePaymentService);

  /** Active branches of the company, from the Users & Roles overview the page sits in; null = not known. */
  usedBranches = input<number | null>(null);

  loading = signal(true);
  error = signal('');
  data = signal<CompanyEntitlement | null>(null);
  readonly users = computed(() => this.data() ? usersText(this.data()!) : '');
  readonly tier = computed(() => this.data() ? tierText(this.data()!) : '');
  readonly usersOf = computed(() => { const d = this.data(); return d ? usedOfText(d.usedUsers, d.licensedUsers, '').trim() : ''; });
  readonly branchesOf = computed(() => { const d = this.data(); return d ? usedOfText(this.usedBranches(), d.licensedBranches, '').trim() : ''; });
  readonly over = computed(() => !!this.data() && overUserLimit(this.data()!));
  billing = signal<CompanyBilling | null>(null);
  form = signal<UpgradeRequestCreate | null>(null);
  formError = signal('');
  sending = signal(false);
  /** What can be paid here; null while online payments are off. */
  pay = signal<PayTenantPage | null>(null);
  readonly askable = computed(() => [...new Set((this.billing()?.planOptions ?? []).map(o => o.moduleKey))]);
  readonly day = dayText;

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.entitlement().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: res => {
        this.loading.set(false);
        if (res.success && res.data) {
          this.data.set(res.data);
          if (res.data.isAdmin && res.data.billingState === 'Managed') this.loadBilling();
        }
        else this.error.set(res.message || 'The subscription could not be read');
      },
      error: err => { this.loading.set(false); this.error.set(apiErrorMessage(err, 'The subscription could not be read')); },
    });
  }

  loadBilling(): void {
    this.payments.tenantPage().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: res => this.pay.set(res.success && res.data?.available ? res.data : null),
      error: () => this.pay.set(null),
    });
    this.api.billing().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: res => { if (res.success && res.data) this.billing.set(res.data); },
    });
  }

  openForm(kind: 'Plan' | 'Users', moduleKey = ''): void {
    const options = this.billing()?.planOptions ?? [];
    const first = options.find(o => o.moduleKey === moduleKey) ?? options[0];
    if (moduleKey) setTimeout(() => document.getElementById('sb-ask')?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
    this.formError.set('');
    this.form.set(kind === 'Plan'
      ? { kind, moduleKey: first?.moduleKey ?? null, wantedPlanId: first?.planId ?? null, wantedUsers: null, note: '' }
      : { kind, moduleKey: null, wantedPlanId: null, wantedUsers: 1, note: '' });
  }

  patch(change: Partial<UpgradeRequestCreate>): void { const f = this.form(); if (f) this.form.set({ ...f, ...change }); }

  choosePlan(planId: number): void {
    const o = this.billing()?.planOptions.find(x => x.planId === Number(planId));
    this.patch({ wantedPlanId: o?.planId ?? null, moduleKey: o?.moduleKey ?? null });
  }

  send(): void {
    const f = this.form();
    if (!f || this.sending()) return;
    const problem = upgradeProblem(f);
    if (problem) { this.formError.set(problem); return; }
    this.sending.set(true);
    this.api.requestUpgrade({ ...f, note: f.note.trim() }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: res => {
        this.sending.set(false);
        if (!res.success) { this.formError.set(res.message || 'The request could not be sent'); return; }
        this.toasts.flash(res.message || 'Request sent. Encryptz or your sales partner will contact you.');
        this.form.set(null);
        this.loadBilling();
      },
      error: err => { this.sending.set(false); this.formError.set(apiErrorMessage(err, 'The request could not be sent')); },
    });
  }

  status(p: CompanyEntitlement['plans'][number]): string { return planStatus(p, this.today); }
  needsAction(p: CompanyEntitlement['plans'][number]): boolean { return planNeedsAction(p, this.today); }
}
