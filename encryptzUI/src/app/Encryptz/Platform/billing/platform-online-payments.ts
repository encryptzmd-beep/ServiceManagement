import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Subject, debounceTime, finalize } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { money } from '../../components/shared/pay/pay-helpers';
import { OnlinePaymentPage, OnlinePaymentRow, OnlinePaymentTab, PlatformConsoleApi, apiMessage } from '../platform-api';

const PAGE = 50;
const TABS: { value: OnlinePaymentTab; label: string; count: keyof OnlinePaymentPage['counts'] }[] = [
  { value: 'All', label: 'All', count: 'all' }, { value: 'NeedsYou', label: 'Needs you', count: 'needsYou' },
  { value: 'Paid', label: 'Paid', count: 'paid' }, { value: 'NotFinished', label: 'Not finished', count: 'notFinished' },
];
const SOURCE: Record<OnlinePaymentRow['source'], string> = { SignUp: 'sign-up', Tenant: 'Subscription tab', Link: 'payment link' };
const STATE: Record<OnlinePaymentRow['state'], { text: string; tone: '' | 'ok' | 'bad' }> = {
  Open: { text: 'Not finished', tone: '' }, Received: { text: 'Not recorded', tone: 'bad' }, Paid: { text: 'Paid', tone: 'ok' },
  Twice: { text: 'Paid twice', tone: 'bad' }, Refunded: { text: 'Refunded', tone: '' }, Test: { text: 'Test', tone: '' },
};

/** "pay_Q1… · UPI · sign-up", or only where it came from while nothing was paid. */
export function paymentDetail(r: OnlinePaymentRow): string {
  const source = SOURCE[r.source];
  return r.gatewayPaymentId ? [r.gatewayPaymentId, r.method, source].filter(Boolean).join(' · ') : source.charAt(0).toUpperCase() + source.slice(1);
}

/** "14 Dec, 11:42". */
export function shortTime(at: string): string {
  const d = new Date(at);
  return isNaN(d.getTime()) ? '' : `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
}

/** What somebody has to do about a payment; '' when nothing. */
export function needsText(r: OnlinePaymentRow): string {
  if (r.state === 'Twice') return `Paid twice by ${r.companyName}. Refund it in the Razorpay dashboard; it shows here as Refunded.`;
  return r.state === 'Received' ? `${r.companyName}: the money is with Razorpay but the payment is not recorded. It is tried again by itself. ${r.problem ?? ''}`.trim() : '';
}

/** Online payments (invoices.view, MainDB 85; mock razorpay-onboarding.html C1). Read only: money is given back in the Razorpay dashboard. */
@Component({
  selector: 'app-platform-online-payments',
  standalone: true,
  imports: [FormsModule, RouterLink],
  template: `
    <section class="op">
      <header class="op-head">
        <div><h1>Online payments</h1><p>Every Razorpay payment, matched with its tenant and invoice.</p></div>
        <button class="op-btn" type="button" (click)="load()" [disabled]="loading()"><span class="material-icons" aria-hidden="true">refresh</span><span class="op-wide">Refresh</span></button>
      </header>

      @if (mode() === 'Off') { <p class="op-note">Online payments are off. Switch them on under <a [routerLink]="['/platform/admin']" [queryParams]="{ section: 'settings' }">Settings</a>.</p> }
      @if (mode() === 'Test') { <p class="op-note"><b>Test.</b> No real money is taken, and customers do not see Pay now.</p> }
      @if (needs().length > 0) {
        <p class="op-note red" role="status"><b>{{ counts().needsYou }} {{ counts().needsYou === 1 ? 'payment needs' : 'payments need' }} you.</b>&ngsp;
          @for (n of needs(); track $index) { <span>{{ n }}</span> }</p>
      }

      <div class="op-card">
        <div class="op-bar">
          <div class="op-tabs" role="tablist" aria-label="Payments">
            @for (t of tabs; track t.value) {
              <button type="button" role="tab" [class.on]="tab() === t.value" [attr.aria-selected]="tab() === t.value" (click)="setTab(t.value)">{{ t.label }} <span class="op-n">{{ counts()[t.count] }}</span></button>
            }
          </div>
          <label class="op-search"><span class="material-icons" aria-hidden="true">search</span>
            <input type="search" maxlength="100" placeholder="Search tenant, payment or invoice" aria-label="Search payments" [ngModel]="search()" (ngModelChange)="search.set($event); typed.next()" /></label>
        </div>

        @if (error()) {
          <p class="op-msg red" role="alert">{{ error() }} <button class="op-link" type="button" (click)="load()">Try again</button></p>
        } @else if (rows().length === 0) {
          <p class="op-msg">{{ loading() ? 'Loading…' : search() ? 'No payment matches.' : 'No payment here.' }}</p>
        } @else {
          <table>
            <thead><tr><th>Date</th><th>Tenant</th><th>Amount</th><th>State</th><th>Invoice</th></tr></thead>
            <tbody>
              @for (r of rows(); track $index) {
                <tr>
                  <td>{{ time(r.at) }}</td>
                  <td><a [routerLink]="['/platform/tenants', r.companyId]">{{ r.companyName }}</a><small>{{ detail(r) }}</small></td>
                  <td>{{ money(r.amount) }}</td>
                  <td><span class="op-st" [attr.data-tone]="state(r).tone">{{ state(r).text }}</span>@if (r.isTest && r.state !== 'Test') { <span class="op-st">Test</span> }
                    @if (r.state === 'Received' && r.problem) { <small>{{ r.problem }}</small> }</td>
                  <td>@if (r.invoiceId) { <a [routerLink]="['/platform/invoice', r.invoiceId]">{{ r.invoiceNo }}</a> } @else { None }</td>
                </tr>
              }
            </tbody>
          </table>
          @if (rows().length < counts()[countKey()] && !search()) { <p class="op-msg"><button class="op-btn" type="button" (click)="load(true)" [disabled]="loading()">Show more</button></p> }
        }
      </div>
    </section>
  `,
  styleUrl: './platform-online-payments.scss',
})
export class PlatformOnlinePaymentsComponent implements OnInit {
  private api = inject(PlatformConsoleApi);

  readonly tabs = TABS;
  readonly tab = signal<OnlinePaymentTab>('All');
  readonly search = signal('');
  readonly rows = signal<OnlinePaymentRow[]>([]);
  readonly counts = signal<OnlinePaymentPage['counts']>({ all: 0, needsYou: 0, paid: 0, notFinished: 0 });
  readonly mode = signal<OnlinePaymentPage['mode'] | ''>('');
  readonly loading = signal(false);
  readonly error = signal('');
  readonly typed = new Subject<void>();

  readonly countKey = computed(() => TABS.find(t => t.value === this.tab())!.count);
  readonly needs = computed(() => this.rows().map(needsText).filter(Boolean).slice(0, 3));
  readonly money = money;
  readonly time = shortTime;
  readonly detail = paymentDetail;
  state(r: OnlinePaymentRow) { return STATE[r.state] ?? { text: r.state, tone: '' }; }

  constructor() { this.typed.pipe(debounceTime(300), takeUntilDestroyed()).subscribe(() => this.load()); }
  ngOnInit(): void { this.load(); }

  setTab(t: OnlinePaymentTab): void { this.tab.set(t); this.load(); }

  load(more = false): void {
    const tab = this.tab(), search = this.search().trim();
    this.loading.set(true);
    this.error.set('');
    this.api.onlinePayments(tab, search, more ? this.rows().length : 0, PAGE).pipe(finalize(() => this.loading.set(false))).subscribe({
      next: res => {
        if (tab !== this.tab() || search !== this.search().trim()) return;      // an older answer
        if (!res.success || !res.data) { this.error.set(res.message || 'Could not load the payments.'); return; }
        this.rows.set(more ? [...this.rows(), ...res.data.rows] : res.data.rows);
        this.counts.set(res.data.counts);
        this.mode.set(res.data.mode);
      },
      error: err => this.error.set(apiMessage(err, 'Could not load the payments.')),
    });
  }
}
