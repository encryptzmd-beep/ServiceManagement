import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import {
  BILLING_CYCLES, BillingCycle, CreateTenant, CreateTenantPayment, CreateTenantProduct, CreateTenantResult, PAYMENT_MODES, PaymentReady,
  PlatformConsoleApi, TenantOptions,
} from '../platform-api';
import { PlatformSessionService } from '../platform-session';
import { ToastService } from '../../Services/toast-service';
import { PayBuyer } from '../../Services/online-payment';
import { BillToComponent } from '../../components/shared/pay/bill-to';
import { PayStateComponent } from '../../components/shared/pay/pay-state';
import { PaySumComponent } from '../../components/shared/pay/pay-sum';
import { emptyBuyer, money, payTotal } from '../../components/shared/pay/pay-helpers';
import { PlatformStepUpService } from '../platform-step-up';
import { indiaToday, onlyFreePlans, planOptionLabel, priceOn, tierLabel } from '../plans/catalogue-helpers';
import { addDays, createTenantProblem, newRequestKey, sendWithCode } from './tenant-helpers';

export const CREATE_STEPS = ['Business', 'Partner', 'Owner', 'Applications', 'Users', 'Branch, server', 'Payment', 'Check'];

/**
 * Create Tenant (tenants.create): company, partner, owner, applications with their plans, extra
 * users, first branch and database server, then one save with the e-mailed code. The request key
 * is made when the wizard opens, so a double click or a retry creates one tenant. An owner who
 * already has an account becomes the administrator at once; anyone else gets an invitation.
 * With a paid plan there is a Payment step (MainDB 85, mock razorpay-onboarding.html B1 to B3): no payment
 * now, already received (recorded with its GST invoice) or a payment link to the owner. A paid plan always
 * starts on its free days; a payment covers the period after them.
 */
@Component({
  selector: 'app-platform-tenant-new',
  standalone: true,
  imports: [FormsModule, RouterLink, BillToComponent, PaySumComponent, PayStateComponent],
  templateUrl: './platform-tenant-new.html',
  styleUrl: './platform-tenant-new.scss',
})
export class PlatformTenantNewComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private stepUp = inject(PlatformStepUpService);
  private session = inject(PlatformSessionService);
  private toasts = inject(ToastService);

  readonly modes = PAYMENT_MODES;
  readonly tierLabel = tierLabel;
  readonly planLabel = planOptionLabel;
  readonly onlyFree = onlyFreePlans;
  readonly today = indiaToday();

  options = signal<TenantOptions | null>(null);
  loadError = signal('');
  step = signal(0);
  saving = signal(false);
  error = signal('');
  result = signal<CreateTenantResult | null>(null);

  form = signal<CreateTenant>({
    requestKey: newRequestKey(), companyName: '', companyCode: '', address: '', city: '', phoneNumber: '', firstBranchName: 'Head Office',
    partnerId: 0, ownerEmail: '', ownerMobile: '', ownerName: '', products: [], purchasedUsers: 0, licenseValidUntil: null, dbServerId: null,
    payment: { way: 'None', requestKey: newRequestKey(), mode: 'BankTransfer', paidOn: indiaToday(), reference: '', buyer: emptyBuyer(), email: '' },
  });
  readonly pay = computed(() => this.form().payment!);
  ready = signal<PaymentReady | null>(null);

  readonly paid = computed(() => this.form().products.filter(p => p.mode !== 'Free'));
  /** The Payment step is only for paid plans. */
  readonly steps = computed(() => CREATE_STEPS.filter(s => s !== 'Payment' || this.paid().length > 0));
  readonly stepName = computed(() => this.steps()[this.step()]);
  readonly payItems = computed(() => this.paid().flatMap(p => {
    const price = this.price(p);
    return p.billingCycle && price ? [{ moduleName: this.productName(p.moduleId), planName: this.planName(p.planId), billingCycle: p.billingCycle, price: price.price, gstPercent: price.gstPercent }] : [];
  }));
  readonly payTotal = computed(() => payTotal(this.payItems(), this.pay().way === 'Received' ? this.pay().buyer.stateCode : '', this.ready()?.sellerStateCode ?? '').total);
  /** Why nothing can be received or asked for now; '' when it can. */
  readonly noPayment = computed(() => {
    this.session.me();
    if (!this.session.has('payments.record')) return 'You need the permission to record payments.';
    if (this.ready() && !this.ready()!.seller) return 'Fill in the seller details (name, GSTIN, address) first.';
    return this.payItems().length < this.paid().length ? 'A chosen plan has no price: add it in Plans and prices.' : '';
  });
  readonly noLink = computed(() => this.noPayment() || (this.ready()?.links ? '' : 'Online payments are off. Switch them on under Settings.'));
  readonly summary = computed(() => [this.form().companyName.trim().toUpperCase(),
    this.form().products.map(p => `${this.productName(p.moduleId)} ${this.planName(p.planId)}${p.billingCycle ? ', ' + this.cycleText(p.billingCycle) : ''}`).join('; ')].filter(Boolean).join(' · '));
  readonly money = money;

  readonly products = computed(() => (this.options()?.products ?? []).filter(p => p.isReleased));
  readonly partnerName = computed(() => (this.options()?.partners ?? []).find(p => p.partnerId === this.form().partnerId)?.partnerName ?? '');

  ngOnInit(): void {
    this.api.paymentReady().subscribe({ next: res => this.ready.set(res.data ?? null), error: () => this.ready.set(null) });
    this.api.tenantOptions().subscribe({
      next: res => {
        if (!res.success || !res.data) { this.loadError.set(res.message || 'Could not load the choices.'); return; }
        this.options.set(res.data);
        const direct = res.data.partners.find(p => p.isSystem);
        const server = res.data.servers.find(s => s.isDefault) ?? res.data.servers[0];
        this.patch({ partnerId: direct?.partnerId ?? 0, dbServerId: server?.dbServerId ?? null });
      },
      error: () => this.loadError.set('Could not load the choices.'),
    });
  }

  patch(change: Partial<CreateTenant>): void { this.form.set({ ...this.form(), ...change }); }

  plansOf(moduleId: number) { return (this.options()?.plans ?? []).filter(p => p.moduleId === moduleId); }
  productName(moduleId: number): string { return this.products().find(p => p.moduleId === moduleId)?.moduleName ?? ''; }
  planName(planId: number): string { return (this.options()?.plans ?? []).find(p => p.planId === planId)?.planName ?? ''; }
  serverName(): string { return (this.options()?.servers ?? []).find(s => s.dbServerId === this.form().dbServerId)?.serverName ?? 'default'; }

  chosen(moduleId: number): CreateTenantProduct | undefined { return this.form().products.find(p => p.moduleId === moduleId); }

  toggleProduct(moduleId: number, on: boolean): void {
    const rest = this.form().products.filter(p => p.moduleId !== moduleId);
    if (!on) { this.patch({ products: rest }); return; }
    const plans = this.plansOf(moduleId);
    const plan = plans.find(p => p.isDefaultTrial) ?? plans.find(p => !p.isFree) ?? plans[0];
    this.patch({ products: [...rest, this.follow({ moduleId, planId: plan?.planId ?? 0, mode: 'Trial', billingCycle: null, endsOn: null })] });
  }

  /** What follows from the plan: free, or its free days and a billing it is sold in. */
  private follow(p: CreateTenantProduct): CreateTenantProduct {
    const plan = (this.options()?.plans ?? []).find(x => x.planId === Number(p.planId));
    if (!plan || plan.isFree) return { ...p, planId: Number(p.planId), mode: 'Free', billingCycle: null, endsOn: null };
    const next: CreateTenantProduct = { ...p, planId: plan.planId, mode: 'Trial', endsOn: p.endsOn || addDays(this.today, plan.trialDays || 14) };
    const sold = this.cyclesOf(next);
    return { ...next, billingCycle: sold.some(c => c.key === p.billingCycle) ? p.billingCycle : sold[0]?.key ?? null };
  }

  /** The price of a plan on the day its paid period would start. */
  private price(p: CreateTenantProduct, cycle: BillingCycle | null = p.billingCycle) {
    return cycle ? priceOn((this.options()?.prices ?? []).filter(x => x.planId === p.planId), cycle, addDays(p.endsOn || this.today, 1)) : null;
  }
  cyclesOf(p: CreateTenantProduct) { return BILLING_CYCLES.filter(c => this.price(p, c.key)); }
  cycleText(c: BillingCycle): string { return BILLING_CYCLES.find(x => x.key === c)!.label.toLowerCase(); }
  priceText(p: CreateTenantProduct, c: BillingCycle): string { return money(this.price(p, c)!.price); }

  patchPay(change: Partial<CreateTenantPayment>): void { this.error.set(''); this.patch({ payment: { ...this.pay(), ...change } }); }
  setBuyer(buyer: PayBuyer): void { this.patchPay({ buyer }); }
  modeText(): string { return PAYMENT_MODES.find(m => m.key === this.pay().mode)?.label ?? ''; }

  /** The payment step starts with what was typed before. */
  private fillPayment(): void {
    const f = this.form(), p = this.pay();
    const buyer = p.buyer.name ? p.buyer : { name: f.companyName.trim().toUpperCase(), gstin: '', stateCode: this.ready()?.sellerStateCode ?? '',
                                            address: [f.address.trim(), f.city.trim()].filter(Boolean).join(', ') };
    this.patchPay({ buyer, email: p.email || f.ownerEmail.trim(),
                    way: (p.way === 'Received' && this.noPayment()) || (p.way === 'Link' && this.noLink()) ? 'None' : p.way });
  }

  async copy(text: string, what: string): Promise<void> {
    try { await navigator.clipboard.writeText(text); this.toasts.flash(`${what} copied.`); }
    catch { this.toasts.flash(text); }
  }

  setProduct(moduleId: number, change: Partial<CreateTenantProduct>): void {
    this.patch({ products: this.form().products.map(p => {
      if (p.moduleId !== moduleId) return p;
      // another plan has its own free days
      return change.planId ? this.follow({ ...p, ...change, endsOn: null }) : { ...p, ...change };
    }) });
  }

  isFree(planId: number): boolean { return !!(this.options()?.plans ?? []).find(p => p.planId === planId)?.isFree; }

  /** The first problem in the steps up to and including the given one. */
  private problemUpTo(step: number): { step: number; message: string } | null {
    const p = createTenantProblem(this.form(), this.today);
    return p && p.step <= step ? p : null;
  }

  next(): void {
    const p = this.problemUpTo(this.step());
    if (p) { this.error.set(p.message); this.step.set(p.step); return; }
    this.error.set('');
    this.enter(Math.min(this.step() + 1, this.steps().length - 1));
  }

  private enter(step: number): void {
    this.step.set(step);
    if (this.stepName() === 'Payment') this.fillPayment();
  }

  back(): void { this.error.set(''); this.step.set(Math.max(0, this.step() - 1)); }

  goTo(i: number): void {
    if (i > this.step()) { const p = this.problemUpTo(i - 1); if (p) { this.error.set(p.message); this.step.set(p.step); return; } }
    this.error.set('');
    this.enter(i);
  }

  create(): void {
    const f = this.form();
    const p = createTenantProblem(f, this.today);
    if (p) { this.error.set(p.message); this.step.set(p.step); return; }
    if (this.saving()) return;
    const body: CreateTenant = {
      ...f, companyName: f.companyName.trim(), companyCode: f.companyCode.trim().toUpperCase(), ownerEmail: f.ownerEmail.trim(),
      purchasedUsers: Number(f.purchasedUsers) || 0, licenseValidUntil: Number(f.purchasedUsers) > 0 ? f.licenseValidUntil : null,
      payment: this.paid().length > 0 ? f.payment : null,
    };
    this.error.set('');
    void sendWithCode(this.stepUp, () => this.api.createTenant(body), {
      ok: res => this.result.set(res.data ?? null),
      fail: message => this.error.set(message),
      busy: b => this.saving.set(b),
    });
  }
}
