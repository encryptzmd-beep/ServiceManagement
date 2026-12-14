import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { daysUntil, todayIso } from '../../Auth/company-entitlement';
import { cycleOf, dayText, rupees } from '../../Auth/signup-plans';
import { OnlinePaymentService, PayBuyer, PayCalls, PayItem, PayOutcome, PayTenantPage, PayTenantRow } from '../../Services/online-payment';
import { BillToComponent } from '../shared/pay/bill-to';
import { PayStateComponent } from '../shared/pay/pay-state';
import { PaySumComponent } from '../shared/pay/pay-sum';
import { buyerProblem, emptyBuyer, money, paidText, payTotal, periodText } from '../shared/pay/pay-helpers';

/** What the payment form is open for: an application, with the plans and cycles that can be paid. */
interface PayForm { row: PayTenantRow; plans: { planId: number; planName: string; cycles: PayItem[] }[]; planId: number; cycle: string; }

/** "CRM Basic: 5 free days left. Pay before … to keep it." for a plan that ends or has ended. */
export function payNote(r: PayTenantRow, today: string): { lead: string; text: string } | null {
  if (!r.due || !r.endsOn || !['Trial', 'Active', 'Grace'].includes(r.state)) return null;
  const left = daysUntil(r.endsOn, today) ?? 0;
  const name = `${r.moduleName} ${r.planName}`;
  const free = r.freePlanOn ? ` Without a payment it moves to the Free plan on ${dayText(r.freePlanOn)}; your data stays.` : '';
  if (r.state === 'Grace') return { lead: `${name} has ended.`, text: `Pay now to keep it.${free}` };
  const days = `${left} ${r.state === 'Trial' ? 'free ' : ''}${left === 1 ? 'day' : 'days'} left`;
  return { lead: `${name}: ${left <= 0 ? 'the last day' : days}.`, text: `Pay before ${dayText(r.endsOn)} to keep it.${free}` };
}

/**
 * The applications of the Subscription tab when online payments are on (MainDB 85, mock razorpay-onboarding.html
 * A6): what each one runs on, Pay for a plan that needs a payment, Change plan and Upgrade. A change while a paid
 * period runs is asked for, as before.
 */
@Component({
  selector: 'app-subscription-pay',
  standalone: true,
  imports: [FormsModule, BillToComponent, PaySumComponent, PayStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (n of notes(); track n.lead) { <p class="sp-note"><b>{{ n.lead }}</b> {{ n.text }}</p> }
    <section class="sp-card">
      @switch (view()) {
        @case ('busy') { <app-pay-state kind="busy" title="Opening the payment"><p>Pay in the window of Razorpay.</p></app-pay-state> }
        @case ('Paid') {
          <app-pay-state kind="ok" [title]="'Payment received: ' + money(outcome()!.status!.amount)">
            <p>{{ paid() }} @if (outcome()!.status!.invoiceNo; as no) { The invoice {{ no }} was e-mailed to you. }</p>
            <button type="button" class="pst-btn red" (click)="close(true)">Back to the subscription</button>
            @if (outcome()!.status!.invoiceNo) { <button type="button" class="pst-btn" (click)="openInvoice()">Invoice</button> }
          </app-pay-state>
        }
        @case ('Checking') {
          <app-pay-state kind="busy" title="Your payment is being checked">
            <p>It is matched by itself within a few minutes and the invoice comes by e-mail.<br />Do not pay twice.</p>
            <button type="button" class="pst-btn" (click)="checkAgain()" [disabled]="checking()">{{ checking() ? 'Checking…' : 'Check again' }}</button>
            <button type="button" class="pst-btn" (click)="close(true)">Back to the subscription</button>
          </app-pay-state>
        }
        @case ('Failed') {
          <app-pay-state kind="failed" title="The payment did not go through">
            <p>Nothing was changed.<br />@if (outcome()!.message) { {{ outcome()!.message }} } @else { If money left your account, it is matched by itself within a few minutes. Do not pay twice. }</p>
            <button type="button" class="pst-btn red" (click)="view.set('')">Try the payment again</button>
            <button type="button" class="pst-btn" (click)="close(true)">Back to the subscription</button>
          </app-pay-state>
        }
        @default {
          @if (form(); as f) {
            <h2>Pay for {{ f.row.moduleName }}</h2>
            <div class="sp-pick">
              <label>Plan
                <select name="payPlan" [ngModel]="f.planId" (ngModelChange)="pickPlan(+$event)">
                  @for (p of f.plans; track p.planId) { <option [ngValue]="p.planId">{{ p.planName }}</option> }
                </select></label>
              <label>Billing
                <select name="payCycle" [ngModel]="f.cycle" (ngModelChange)="pickCycle($event)">
                  @for (c of cyclesOf(f); track c.billingCycle) { <option [ngValue]="c.billingCycle">{{ cycleLabel(c.billingCycle) }}, {{ rupees(c.price) }} + GST</option> }
                </select></label>
            </div>
            @if (item(); as i) { <p class="sp-sub">{{ period(i) }}</p> }
            <h3>Bill to</h3>
            <app-bill-to [(buyer)]="buyer" />
            @if (item(); as i) { <div class="sp-sum"><app-pay-sum [items]="[i]" [buyerState]="buyer().stateCode" [sellerState]="page().sellerStateCode" /></div> }
            @if (page().isTest) { <p class="sp-sub">Test: no real money is taken.</p> }
            @if (problem()) { <p class="sp-error" role="alert">{{ problem() }}</p> }
            <div class="sp-foot">
              <button type="button" class="sp-btn" (click)="close(false)">Cancel</button>
              <span>UPI, card or net banking, through Razorpay</span>
              <button type="button" class="sp-btn red" (click)="start()">Pay {{ money(total()) }}</button>
            </div>
          } @else {
            <table class="sp-list">
              <thead><tr><th>Application</th><th>Plan</th><th>State</th><th><span class="sp-sr">Actions</span></th></tr></thead>
              <tbody>
                @for (r of page().rows; track r.moduleId) {
                  <tr>
                    <td><b>{{ r.moduleName }}</b></td>
                    <td>{{ r.planName }}{{ planCycle(r) }}@if (r.due; as d) { <small>{{ rupees(d.price) }} + GST a {{ per(d.billingCycle) }}</small> }</td>
                    <td><span class="sp-st" [attr.data-st]="r.state">{{ stateText(r) }}</span></td>
                    <td><div class="sp-acts">
                      @if (r.due; as d) { <button type="button" class="sp-btn red sm" (click)="open(r, r.planId, d.billingCycle)">Pay {{ money(dueTotal(d)) }}</button> }
                      @if (r.plans.length > 0) {
                        @if (r.state === 'Free' || hasOther(r)) {
                          <button type="button" class="sp-btn sm" (click)="open(r, firstOther(r))">{{ r.state === 'Free' ? 'Upgrade' : 'Change plan' }}</button>
                        }
                      } @else if (canAsk().includes(r.moduleKey)) {
                        <button type="button" class="sp-btn sm" (click)="ask.emit(r.moduleKey)">Change plan</button>
                      }
                    </div></td>
                  </tr>
                }
              </tbody>
            </table>
          }
        }
      }
    </section>
  `,
  styles: [`
    :host { display: block; color: #0f1b3d; font-size: 14px; container-type: inline-size; }
    .sp-card { margin-bottom: 16px; padding: 16px 18px; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; }
    h2 { margin: 0 0 12px; font-size: 17px; font-weight: 700; } h3 { margin: 16px 0 8px; font-size: 14px; }
    small { display: block; color: #4d5a70; font-size: 12.5px; }
    .sp-note { margin: 0 0 14px; padding: 11px 14px; background: #fff; border: 1px solid #cfd8e3; border-left: 3px solid #1b4a7a; border-radius: 6px; line-height: 1.5; }
    .sp-sub { margin: 8px 0 0; color: #4d5a70; }
    .sp-list { width: 100%; border-collapse: collapse; }
    th { padding: 8px; border-bottom: 1px solid #e6ebf2; color: #4d5a70; font-size: 12px; font-weight: 600; text-align: left; text-transform: uppercase; }
    td { padding: 12px 8px; border-bottom: 1px solid #e6ebf2; text-align: left; vertical-align: top; }
    tr:last-child td { border-bottom: 0; }
    .sp-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
    .sp-st { display: inline-block; padding: 2px 8px; border-radius: 4px; background: #eaf1f8; color: #1b4a7a; font-size: 12px; font-weight: 600; white-space: nowrap;
      &[data-st=Trial] { background: #fdf1de; color: #8a5a00; } &[data-st=Active] { background: #e6f3eb; color: #1e7a45; } &[data-st=Grace] { background: #fdeaea; color: #b02020; } }
    .sp-acts { display: flex; flex-wrap: wrap; gap: 8px; }
    .sp-btn { padding: 10px 18px; background: #fff; border: 1px solid #cfd8e3; border-radius: 6px; color: #0f1b3d; font: inherit; font-weight: 600; cursor: pointer;
      &.red { background: #d42b2b; border-color: #d42b2b; color: #fff; } &.sm { padding: 7px 12px; font-size: 13px; }
      &:focus-visible { outline: 2px solid #1b4a7a; outline-offset: 2px; } }
    .sp-pick { display: grid; grid-template-columns: 1fr 1fr; gap: 16px;
      label { min-width: 0; font-size: 13px; font-weight: 600; }
      select { display: block; box-sizing: border-box; width: 100%; margin-top: 5px; padding: 10px 12px; background: #fff; border: 1px solid #cfd8e3; border-radius: 6px; color: #0f1b3d; font: inherit; font-size: 14px; font-weight: 400; } }
    .sp-sum { margin-top: 14px; padding: 10px; border: 1px solid #cfd8e3; border-radius: 8px; }
    .sp-error { margin: 14px 0 0; padding: 10px 14px; border: 1px solid #d42b2b; border-left-width: 3px; border-radius: 6px; color: #a51d1d; }
    .sp-foot { display: flex; align-items: center; gap: 12px; margin-top: 16px; padding-top: 14px; border-top: 1px solid #dce3ec; span { flex: 1; text-align: right; color: #4d5a70; } }
    @container (max-width: 560px) {
      .sp-pick { grid-template-columns: minmax(0, 1fr); }
      .sp-foot { flex-wrap: wrap; span { order: -1; flex: 0 0 100%; text-align: left; } .sp-btn { flex: 1; min-height: 44px; } }
      .sp-list { thead { display: none; } tr, tbody { display: block; } tr { padding: 10px 0; border-bottom: 1px solid #e6ebf2; } tr:last-child { border-bottom: 0; } td { display: block; padding: 3px 0; border: 0; } }
      .sp-acts { margin-top: 6px; .sp-btn { flex: 1; min-height: 40px; } }
    }
  `],
})
export class SubscriptionPayComponent {
  private payments = inject(OnlinePaymentService);
  private router = inject(Router);

  readonly page = input.required<PayTenantPage>();
  /** Applications whose plan can be asked for (no payment here while a paid period runs). */
  readonly canAsk = input<string[]>([]);
  readonly ask = output<string>();
  /** Something may have been paid: read the subscription again. */
  readonly changed = output<void>();

  private readonly today = todayIso();
  readonly form = signal<PayForm | null>(null);
  readonly buyer = signal<PayBuyer>(emptyBuyer());
  readonly problem = signal('');
  readonly view = signal<'' | 'busy' | PayOutcome['state']>('');
  readonly outcome = signal<PayOutcome | null>(null);
  readonly checking = signal(false);
  private calls: PayCalls | null = null;

  readonly notes = computed(() => this.page().rows.map(r => payNote(r, this.today)).filter(n => n !== null));
  readonly item = computed(() => { const f = this.form(); return f ? this.cyclesOf(f).find(c => c.billingCycle === f.cycle) ?? null : null; });
  readonly total = computed(() => { const i = this.item(); return i ? payTotal([i], this.buyer().stateCode, this.page().sellerStateCode).total : 0; });
  readonly paid = computed(() => paidText(this.outcome()?.status?.items ?? []));
  readonly money = money;
  readonly rupees = rupees;
  readonly period = periodText;

  cyclesOf(f: PayForm): PayItem[] { return f.plans.find(p => p.planId === f.planId)?.cycles ?? []; }
  cycleLabel(c: string): string { return cycleOf(c as PayItem['billingCycle']).label; }
  per(c: string): string { return cycleOf(c as PayItem['billingCycle']).per; }
  dueTotal(d: PayItem): number { return payTotal([d], this.page().buyer.stateCode, this.page().sellerStateCode).total; }
  planCycle(r: PayTenantRow): string { const c = r.billingCycle ?? r.due?.billingCycle; return c && r.state !== 'Free' ? ', ' + this.cycleLabel(c).toLowerCase() : ''; }
  stateText(r: PayTenantRow): string {
    const day = dayText(r.endsOn);
    return r.state === 'Trial' ? `Trial until ${day}` : r.state === 'Active' ? `Paid until ${day}` : r.state === 'Grace' ? `Ended, kept until ${day}` : 'No end date';
  }
  hasOther(r: PayTenantRow): boolean { return r.plans.some(p => p.planId !== r.planId) || (r.plans[0]?.cycles.length ?? 0) > 1; }
  firstOther(r: PayTenantRow): number { return (r.plans.find(p => p.planId !== r.planId) ?? r.plans[0]).planId; }

  private cycleIn(cycles: PayItem[], wanted: string): string { return (cycles.find(c => c.billingCycle === wanted) ?? cycles[0])?.billingCycle ?? ''; }

  open(row: PayTenantRow, planId: number, cycle = ''): void {
    // a paid plan near its end has no other plans to choose from: only its own renewal
    const plans = row.plans.some(p => p.planId === planId) ? row.plans : [{ planId: row.planId, planName: row.planName, cycles: row.due ? [row.due] : [] }];
    const b = this.page().buyer;
    this.buyer.set({ name: b.name, gstin: b.gstin ?? '', stateCode: b.stateCode, address: b.address ?? '' });
    this.problem.set('');
    this.view.set('');
    this.form.set({ row, plans, planId, cycle: this.cycleIn(plans.find(p => p.planId === planId)?.cycles ?? [], cycle) });
  }

  pickPlan(planId: number): void {
    const f = this.form()!;
    this.form.set({ ...f, planId, cycle: this.cycleIn(f.plans.find(p => p.planId === planId)?.cycles ?? [], f.cycle) });
  }
  pickCycle(cycle: string): void { this.form.set({ ...this.form()!, cycle }); }

  async start(): Promise<void> {
    const i = this.item();
    const problem = i ? buyerProblem(this.buyer()) : 'Choose the plan and its billing';
    this.problem.set(problem);
    if (problem || !i) return;
    this.view.set('busy');
    this.calls = this.payments.calls(this.page().companyId, [{ moduleId: i.moduleId, planId: i.planId, billingCycle: i.billingCycle }], this.buyer());
    this.ended(await this.payments.pay(this.calls));
  }

  async checkAgain(): Promise<void> {
    if (!this.calls || this.checking()) return;
    this.checking.set(true);
    this.ended(await this.payments.check(this.calls, this.outcome()!.orderKey, true));
    this.checking.set(false);
  }

  private ended(o: PayOutcome): void { this.outcome.set(o); this.view.set(o.state); }
  close(changed: boolean): void { this.form.set(null); this.view.set(''); if (changed) this.changed.emit(); }
  openInvoice(): void { void this.router.navigate(['/payment-invoice', this.outcome()!.orderKey]); }
}
