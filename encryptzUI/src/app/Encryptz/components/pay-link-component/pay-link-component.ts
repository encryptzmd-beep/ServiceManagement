import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { apiErrorMessage } from '../../Auth/api-error';
import { dayText } from '../../Auth/signup-plans';
import { stateName } from '../../Platform/billing/billing-helpers';
import { OnlinePaymentService, PayBuyer, PayCalls, PayLinkPage, PayOutcome } from '../../Services/online-payment';
import { BillToComponent } from '../shared/pay/bill-to';
import { PayStateComponent } from '../shared/pay/pay-state';
import { PaySumComponent } from '../shared/pay/pay-sum';
import { buyerProblem, emptyBuyer, itemText, money, paidText, payTotal, periodText } from '../shared/pay/pay-helpers';

/**
 * /pay/:token: a payment link sent by Encryptz (MainDB 85, mock razorpay-onboarding.html B4). No sign-in:
 * the link is the key. The server says what is paid and what it costs.
 */
@Component({
  selector: 'app-pay-link',
  standalone: true,
  imports: [BillToComponent, PaySumComponent, PayStateComponent],
  template: `
    <header class="pl-top"><img src="logo.png" alt="" /><b>ENCRYPTZ</b></header>
    <main class="pl">
      @if (loading()) {
        <p class="pl-sub" role="status">Loading…</p>
      } @else if (error()) {
        <app-pay-state kind="failed" title="This link cannot be opened"><p>{{ error() }}</p>
          <button type="button" class="pst-btn" (click)="load()">Try again</button></app-pay-state>
      } @else if (page(); as p) {
        @switch (view()) {
          @case ('busy') {
            <app-pay-state kind="busy" title="Opening the payment"><p>Pay in the window of Razorpay.</p></app-pay-state>
          }
          @case ('Paid') {
            <app-pay-state kind="ok" [title]="'Payment received: ' + money(outcome()!.status!.amount)">
              <p>{{ paid() }} @if (outcome()!.status!.invoiceNo; as no) { The invoice {{ no }} was e-mailed to you. }</p>
              @if (outcome()!.status!.invoiceNo) { <button type="button" class="pst-btn" (click)="openInvoice()">Invoice</button> }
            </app-pay-state>
          }
          @case ('Checking') {
            <app-pay-state kind="busy" title="Your payment is being checked">
              <p>It is matched by itself within a few minutes and the invoice comes by e-mail.<br />Do not pay twice.</p>
              <button type="button" class="pst-btn" (click)="checkAgain()" [disabled]="checking()">{{ checking() ? 'Checking…' : 'Check again' }}</button>
            </app-pay-state>
          }
          @case ('Failed') {
            <app-pay-state kind="failed" title="The payment did not go through">
              <p>@if (outcome()!.message) { {{ outcome()!.message }} } @else { If money left your account, it is matched by itself within a few minutes. Do not pay twice. }</p>
              <button type="button" class="pst-btn red" (click)="again()">Try the payment again</button>
            </app-pay-state>
          }
          @default {
            @if (p.linkState === 'Paid') {
              <app-pay-state kind="ok" title="This is already paid"><p>{{ p.companyName }}: nothing to pay. The invoice was e-mailed.</p></app-pay-state>
            } @else if (p.linkState !== 'Waiting') {
              <app-pay-state kind="failed" [title]="p.linkState === 'Expired' ? 'This link has expired' : 'This link no longer works'">
                <p>Ask Encryptz for a new payment link.</p></app-pay-state>
            } @else if (!p.available) {
              <app-pay-state kind="failed" title="Online payment is not available right now"><p>Please try again later, or ask Encryptz how to pay.</p></app-pay-state>
            } @else {
              <h1>Pay for {{ p.companyName }}</h1>
              <p class="pl-sub">Asked by Encryptz on {{ day(p.askedAt) }}. This link works until {{ day(p.worksUntil) }}.</p>
              <div class="pl-two">
                <section class="pl-card">
                  @for (i of p.items; track i.moduleId) { <b>{{ text(i) }}</b><small class="pl-per">{{ period(i) }}</small> }
                  <app-pay-sum [items]="p.items" [buyerState]="buyer().stateCode" [sellerState]="p.sellerStateCode" />
                </section>
                <section class="pl-card">
                  <b>Bill to</b>
                  @if (!editing()) { <button type="button" class="pl-link" (click)="editing.set(true)">Change</button> }
                  @if (editing()) {
                    <app-bill-to [(buyer)]="buyer" />
                  } @else {
                    <dl>
                      <dt>Name</dt><dd>{{ buyer().name }}</dd>
                      <dt>State</dt><dd>{{ state(buyer().stateCode) }}</dd>
                      <dt>GSTIN</dt><dd>{{ buyer().gstin || 'Not given' }}</dd>
                      <dt>Address</dt><dd>{{ buyer().address }}</dd>
                    </dl>
                  }
                </section>
              </div>
              @if (p.isTest) { <p class="pl-sub">Test: no real money is taken.</p> }
              @if (problem()) { <p class="pl-error" role="alert">{{ problem() }}</p> }
              <div class="pl-foot">
                <span>UPI, card or net banking, through Razorpay. No sign-in needed.</span>
                <button type="button" class="pl-pay" (click)="start()">Pay {{ money(total()) }}</button>
              </div>
            }
          }
        }
      }
    </main>
  `,
  styles: [`
    :host { display: block; min-height: 100dvh; background: #f5f7fb; color: #0f1b3d; font-size: 14px; }
    .pl-top { display: flex; align-items: center; gap: 8px; letter-spacing: .02em; padding: 10px 28px; background: #fff; border-bottom: 1px solid #dce3ec; img { display: block; height: 30px; } }
    .pl { padding: 22px 28px 32px; }
    h1 { margin: 0; font-size: 22px; font-weight: 700; overflow-wrap: anywhere; }
    .pl-sub { margin: 4px 0 14px; color: #4d5a70; }
    .pl-two { display: grid; grid-template-columns: 3fr 2fr; gap: 14px; margin: 10px 0 14px; }
    .pl-card { min-width: 0; padding: 16px; background: #fff; border: 1px solid #cfd8e3; border-radius: 8px;
      app-bill-to { margin-top: 12px; } app-pay-sum { margin-top: 8px; } }
    .pl-per { display: block; margin: 4px 0 8px; color: #4d5a70; font-size: 12.5px; }
    .pl-link { float: right; padding: 0; border: 0; background: none; color: #1b4a7a; font: inherit; font-weight: 600; text-decoration: underline; cursor: pointer; }
    dl { display: grid; grid-template-columns: 100px 1fr; gap: 8px; margin: 10px 0 0; } dt { color: #4d5a70; } dd { margin: 0; overflow-wrap: anywhere; }
    .pl-error { margin: 0 0 14px; padding: 10px 14px; background: #fff; border: 1px solid #d42b2b; border-left-width: 3px; border-radius: 6px; color: #a51d1d; }
    .pl-foot { display: flex; align-items: center; justify-content: flex-end; gap: 12px; margin-top: 20px; padding-top: 16px; border-top: 1px solid #dce3ec; color: #4d5a70; }
    .pl-pay { padding: 10px 18px; background: #d42b2b; border: 1px solid #d42b2b; border-radius: 6px; color: #fff; font: inherit; font-weight: 600; cursor: pointer;
      &:focus-visible { outline: 2px solid #1b4a7a; outline-offset: 2px; } }
    @media (max-width: 760px) {
      .pl-top { padding: 10px 16px; } .pl { padding: 18px 16px 28px; }
      .pl-two { grid-template-columns: minmax(0, 1fr); }
      .pl-foot { flex-direction: column; align-items: stretch; } .pl-pay { min-height: 44px; }
    }
  `],
})
export class PayLinkComponent implements OnInit {
  private payments = inject(OnlinePaymentService);
  private router = inject(Router);
  private readonly token = inject(ActivatedRoute).snapshot.paramMap.get('token') ?? '';

  readonly page = signal<PayLinkPage | null>(null);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly buyer = signal<PayBuyer>(emptyBuyer());
  readonly editing = signal(false);
  readonly problem = signal('');
  readonly view = signal<'' | 'busy' | PayOutcome['state']>('');
  readonly outcome = signal<PayOutcome | null>(null);
  readonly checking = signal(false);
  private calls: PayCalls | null = null;

  readonly total = computed(() => payTotal(this.page()?.items ?? [], this.buyer().stateCode, this.page()?.sellerStateCode ?? '').total);
  readonly paid = computed(() => paidText(this.outcome()?.status?.items ?? []));
  readonly money = money;
  readonly day = dayText;
  readonly state = stateName;
  readonly text = itemText;
  readonly period = periodText;

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.payments.openLink(this.token).subscribe({
      next: res => {
        this.loading.set(false);
        if (!res.success || !res.data) { this.error.set(res.message || 'This payment link is not valid.'); return; }
        this.page.set(res.data);
        if (this.buyer().name) return;                        // typed before: kept
        const b = res.data.buyer;
        this.buyer.set({ name: b.name, gstin: b.gstin ?? '', stateCode: b.stateCode, address: b.address ?? '' });
        this.editing.set(!!buyerProblem(this.buyer()));       // something is missing: asked for at once
      },
      error: err => { this.loading.set(false); this.error.set(apiErrorMessage(err, 'The payment link could not be read. Please try again.')); },
    });
  }

  async start(): Promise<void> {
    const problem = buyerProblem(this.buyer());
    this.problem.set(problem);
    if (problem) { this.editing.set(true); return; }
    this.view.set('busy');
    this.calls = this.payments.linkCalls(this.token, this.buyer());
    this.ended(await this.payments.pay(this.calls));
  }

  /** The link is read again: it may have been paid or cancelled meanwhile. */
  again(): void { this.view.set(''); this.load(); }

  async checkAgain(): Promise<void> {
    if (!this.calls || this.checking()) return;
    this.checking.set(true);
    this.ended(await this.payments.check(this.calls, this.outcome()!.orderKey, true));
    this.checking.set(false);
  }

  private ended(o: PayOutcome): void { this.outcome.set(o); this.view.set(o.state); }
  openInvoice(): void { void this.router.navigate(['/pay', this.token, 'invoice', this.outcome()!.orderKey]); }
}
