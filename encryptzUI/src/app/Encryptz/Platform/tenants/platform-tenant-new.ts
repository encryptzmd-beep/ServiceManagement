import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import {
  BILLING_CYCLES, BillingCycle, CreateTenant, CreateTenantProduct, CreateTenantResult, PlatformConsoleApi, SubscriptionMode,
  TenantOptions,
} from '../platform-api';
import { PlatformStepUpService } from '../platform-step-up';
import { indiaToday, onlyFreePlans, planOptionLabel, tierLabel } from '../plans/catalogue-helpers';
import { addDays, createTenantProblem, cycleEnd, newRequestKey, sendWithCode } from './tenant-helpers';

export const CREATE_STEPS = ['Company', 'Partner', 'Owner', 'Applications', 'Users', 'Branch and server', 'Check'];

/**
 * Create Tenant (tenants.create): company, partner, owner, applications with their plans, extra
 * users, first branch and database server, then one save with the e-mailed code. The request key
 * is made when the wizard opens, so a double click or a retry creates one tenant. An owner who
 * already has an account becomes the administrator at once; anyone else gets an invitation.
 */
@Component({
  selector: 'app-platform-tenant-new',
  standalone: true,
  imports: [FormsModule, RouterLink],
  templateUrl: './platform-tenant-new.html',
  styleUrl: './platform-tenant-new.scss',
})
export class PlatformTenantNewComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private stepUp = inject(PlatformStepUpService);

  readonly steps = CREATE_STEPS;
  readonly cycles = BILLING_CYCLES;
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
  });

  readonly products = computed(() => (this.options()?.products ?? []).filter(p => p.isReleased));
  readonly partnerName = computed(() => (this.options()?.partners ?? []).find(p => p.partnerId === this.form().partnerId)?.partnerName ?? '');

  ngOnInit(): void {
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
    const mode: SubscriptionMode = !plan || plan.isFree ? 'Free' : 'Trial';
    this.patch({ products: [...rest, { moduleId, planId: plan?.planId ?? 0, mode, billingCycle: null,
                                       endsOn: mode === 'Free' ? null : addDays(this.today, plan?.trialDays || 14) }] });
  }

  setProduct(moduleId: number, change: Partial<CreateTenantProduct>): void {
    this.patch({ products: this.form().products.map(p => {
      if (p.moduleId !== moduleId) return p;
      const next = { ...p, ...change };
      const plan = (this.options()?.plans ?? []).find(x => x.planId === Number(next.planId));
      next.planId = Number(next.planId);
      if (plan?.isFree) next.mode = 'Free';
      else if (next.mode === 'Free') next.mode = 'Trial';
      if (change.mode || change.planId) {
        next.endsOn = next.mode === 'Free' ? null
          : next.mode === 'Paid' ? cycleEnd(this.today, next.billingCycle ?? 'Yearly')
          : addDays(this.today, plan?.trialDays || 14);
        if (next.mode === 'Paid' && !next.billingCycle) next.billingCycle = 'Yearly';
      }
      if (change.billingCycle) next.endsOn = cycleEnd(this.today, change.billingCycle as BillingCycle);
      if (next.mode !== 'Paid') next.billingCycle = null;
      return next;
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
    this.step.set(Math.min(this.step() + 1, this.steps.length - 1));
  }

  back(): void { this.error.set(''); this.step.set(Math.max(0, this.step() - 1)); }

  goTo(i: number): void {
    if (i > this.step()) { const p = this.problemUpTo(i - 1); if (p) { this.error.set(p.message); this.step.set(p.step); return; } }
    this.error.set('');
    this.step.set(i);
  }

  create(): void {
    const f = this.form();
    const p = createTenantProblem(f, this.today);
    if (p) { this.error.set(p.message); this.step.set(p.step); return; }
    if (this.saving()) return;
    const body: CreateTenant = {
      ...f, companyName: f.companyName.trim(), companyCode: f.companyCode.trim().toUpperCase(), ownerEmail: f.ownerEmail.trim(),
      purchasedUsers: Number(f.purchasedUsers) || 0, licenseValidUntil: Number(f.purchasedUsers) > 0 ? f.licenseValidUntil : null,
    };
    this.error.set('');
    void sendWithCode(this.stepUp, () => this.api.createTenant(body), {
      ok: res => this.result.set(res.data ?? null),
      fail: message => this.error.set(message),
      busy: b => this.saving.set(b),
    });
  }
}
