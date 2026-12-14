import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import {
  BILLING_CYCLES, BillingCycle, BillingProfile, PAYMENT_MODES, PaymentLine, PlatformConsoleApi, RecordPayment,
  TenantDetail, TenantOperations, TenantOptions, UpgradeRequest, apiMessage,
} from '../platform-api';
import { PlatformStepUpService } from '../platform-step-up';
import { ToastService } from '../../Services/toast-service';
import { indiaToday, isoDate, tierLabel } from '../plans/catalogue-helpers';
import { sendWithCode } from '../tenants/tenant-helpers';
import { GST_STATES, lineAmount, lineGst, nextPeriodStart, paymentProblem, paymentTotals, periodEnd } from './billing-helpers';

/** A line of the form: the line itself, and whether its description and amount still follow the choices. */
interface FormLine extends PaymentLine {
  key: number; autoText: boolean; autoAmount: boolean;
  /** The request the line is for: its plan and cycle keep the price shown when they were chosen. */
  asked?: UpgradeRequest;
}

/**
 * Record a payment of a tenant (payments.record, with the e-mailed code). Each line is a plan of
 * an application for some billing periods, or the extra users in all; amounts come from the price
 * list of the day and can be changed. Saving issues the GST invoice, sets the plans Active until
 * the end of their lines and the extra users until theirs, and shows the invoice. Saving twice
 * (double click, retry) records it once: the form carries one request key.
 */
@Component({
  selector: 'app-platform-payment',
  standalone: true,
  imports: [FormsModule, RouterLink, DecimalPipe],
  templateUrl: './platform-payment.html',
  styleUrl: './billing.scss',
})
export class PlatformPaymentComponent implements OnInit {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private api = inject(PlatformConsoleApi);
  private stepUp = inject(PlatformStepUpService);
  private toasts = inject(ToastService);

  readonly today = indiaToday();
  readonly cycles = BILLING_CYCLES;
  readonly tierLabel = tierLabel;
  readonly modes = PAYMENT_MODES;
  readonly states = GST_STATES;

  companyId = 0;
  detail = signal<TenantDetail | null>(null);
  options = signal<TenantOptions | null>(null);
  ops = signal<TenantOperations | null>(null);
  profile = signal<BillingProfile | null>(null);
  request = signal<UpgradeRequest | null>(null);
  loading = signal(true);
  error = signal('');
  saving = signal(false);
  formError = signal('');

  form = signal<Omit<RecordPayment, 'lines'>>({
    requestKey: crypto.randomUUID(), companyId: 0, mode: 'BankTransfer', reference: '', paidOn: indiaToday(), notes: '',
    buyerName: '', buyerGstin: '', buyerStateCode: '', buyerAddress: '', upgradeRequestId: null,
  });
  lines = signal<FormLine[]>([]);
  private nextKey = 1;

  readonly interState = computed(() => !!this.profile() && this.form().buyerStateCode !== '' && this.form().buyerStateCode !== this.profile()!.sellerStateCode);
  readonly totals = computed(() => paymentTotals(this.lines(), this.interState()));
  readonly sellerMissing = computed(() => { const p = this.profile(); return !!p && (!p.sellerName || !p.sellerGstin || !p.sellerAddress); });
  readonly hasUsersLine = computed(() => this.lines().some(l => l.kind === 'Users'));

  ngOnInit(): void {
    this.companyId = Number(this.route.snapshot.paramMap.get('id')) || 0;
    const requestId = Number(this.route.snapshot.queryParamMap.get('request')) || null;
    forkJoin({
      detail: this.api.tenant(this.companyId), options: this.api.tenantOptions(),
      ops: this.api.tenantOperations(this.companyId), profile: this.api.billingProfile(),
    }).subscribe({
      next: r => {
        this.loading.set(false);
        if (!r.detail.success || !r.detail.data) { this.error.set(r.detail.message || 'Could not load the tenant.'); return; }
        this.detail.set(r.detail.data);
        this.options.set(r.options.data ?? null);
        this.ops.set(r.ops.data ?? null);
        this.profile.set(r.profile.data ?? null);
        const req = (r.ops.data?.upgradeRequests ?? []).find(u => u.upgradeRequestId === requestId && u.status === 'Open') ?? null;
        this.request.set(req);
        this.start(req);
      },
      error: err => { this.loading.set(false); this.error.set(apiMessage(err, 'Could not load the tenant.')); },
    });
  }

  /** Fills the buyer from the tenant's last invoice (or its name) and the first lines from the request or the plans. */
  private start(req: UpgradeRequest | null): void {
    const b = this.ops()?.billing;
    const d = this.detail()!;
    this.form.update(f => ({
      ...f, companyId: this.companyId, upgradeRequestId: req?.upgradeRequestId ?? null,
      buyerName: b?.billingName || d.company.companyName, buyerGstin: b?.billingGstin ?? '',
      buyerStateCode: b?.billingStateCode || (b?.billingGstin ?? '').slice(0, 2) || this.profile()?.sellerStateCode || '',
      buyerAddress: b?.billingAddress ?? '',
    }));
    if (req?.kind === 'Users') {
      this.addUsers(d.company.purchasedUsers + (req.wantedUsers ?? 0));
    } else if (req?.kind === 'Plan' && req.moduleId) {
      this.addPlan(req.moduleId, req.wantedPlanId ?? undefined, req);
    } else {
      const paid = d.subscriptions.find(s => s.state !== 'Cancelled' && !s.isFree);
      const first = paid?.moduleId ?? this.options()?.products[0]?.moduleId;
      if (first) this.addPlan(first, paid?.planId);
    }
  }

  // ── lines ───────────────────────────────────────────────────────

  plansOf(moduleId: number | null) { return (this.options()?.plans ?? []).filter(p => p.moduleId === moduleId && !p.isFree && p.isActive); }
  freeModules(line: FormLine) {
    const used = new Set(this.lines().filter(l => l !== line && l.kind === 'Plan').map(l => l.moduleId));
    return (this.options()?.products ?? []).filter(p => !used.has(p.moduleId));
  }
  canAddPlan(): boolean {
    const used = new Set(this.lines().filter(l => l.kind === 'Plan').map(l => l.moduleId));
    return (this.options()?.products ?? []).some(p => !used.has(p.moduleId));
  }

  addPlan(moduleId?: number, planId?: number, asked?: UpgradeRequest): void {
    const used = new Set(this.lines().filter(l => l.kind === 'Plan').map(l => l.moduleId));
    const module = moduleId ?? (this.options()?.products ?? []).find(p => !used.has(p.moduleId))?.moduleId ?? null;
    const plans = this.plansOf(module);
    const plan = plans.find(p => p.planId === planId) ?? plans[0];
    const sub = this.detail()?.subscriptions.find(s => s.moduleId === module && s.state !== 'Cancelled') ?? null;
    const cycle = (asked?.billingCycle as BillingCycle) || (sub?.billingCycle as BillingCycle) || 'Yearly';
    const line: FormLine = {
      key: this.nextKey++, kind: 'Plan', moduleId: module, planId: plan?.planId ?? null, users: null, billingCycle: cycle, periods: 1,
      fromDate: nextPeriodStart(sub, plan?.planId ?? 0, this.today), toDate: '', description: '', taxable: 0, gstPercent: 18,
      autoText: true, autoAmount: true, asked,
    };
    this.lines.update(ls => [...ls, this.refresh(line)]);
  }

  addUsers(total?: number): void {
    if (this.hasUsersLine()) return;
    const c = this.detail()!.company;
    const until = isoDate(c.licensesValidUntil);
    const from = until && until >= this.today && c.purchasedUsers > 0 ? dayAfter(until) : this.today;
    const line: FormLine = {
      key: this.nextKey++, kind: 'Users', moduleId: null, planId: null, users: total ?? Math.max(1, c.purchasedUsers), billingCycle: 'Yearly',
      periods: 1, fromDate: from, toDate: '', description: '', taxable: 0, gstPercent: 18, autoText: true, autoAmount: true,
    };
    this.lines.update(ls => [...ls, this.refresh(line)]);
  }

  removeLine(line: FormLine): void { this.lines.update(ls => ls.filter(l => l !== line)); }

  /** A choice of the line changed: its end date follows, and the text and amount too unless typed over. */
  change(line: FormLine, change: Partial<FormLine>): void {
    let next: FormLine = { ...line, ...change };
    for (const k of ['moduleId', 'planId', 'users', 'periods', 'taxable', 'gstPercent'] as const) {
      if (k in change && next[k] !== null) next = { ...next, [k]: Number(next[k]) };
    }
    if ('moduleId' in change) {
      const sub = this.detail()?.subscriptions.find(s => s.moduleId === next.moduleId && s.state !== 'Cancelled') ?? null;
      const plans = this.plansOf(next.moduleId);
      const plan = plans.find(p => p.planId === sub?.planId) ?? plans[0];
      next = { ...next, planId: plan?.planId ?? null, fromDate: nextPeriodStart(sub, plan?.planId ?? 0, this.today) };
    }
    if ('description' in change) next.autoText = false;
    if ('taxable' in change || 'gstPercent' in change) next.autoAmount = false;
    // a typed end date stays as typed (a period cut short or made longer by agreement)
    this.lines.update(ls => ls.map(l => l === line ? ('toDate' in change ? next : this.refresh(next)) : l));
  }

  private refresh(line: FormLine): FormLine {
    const periods = Math.min(36, Math.max(1, Number(line.periods) || 1));
    const toDate = line.fromDate ? periodEnd(line.fromDate, line.billingCycle, periods) : '';
    const out: FormLine = { ...line, toDate };
    const cycle = this.cycles.find(c => c.key === line.billingCycle)?.label ?? line.billingCycle;
    const span = `${periods} × ${cycle.toLowerCase()}, ${line.fromDate} to ${toDate}`;
    let amount: { taxable: number; gstPercent: number } | null;
    if (line.kind === 'Plan') {
      const module = this.options()?.products.find(p => p.moduleId === line.moduleId)?.moduleName ?? '';
      const plan = this.options()?.plans.find(p => p.planId === line.planId)?.planName ?? '';
      if (line.autoText) out.description = `${module} ${plan} plan (${span})`;
      const a = line.asked;
      amount = a?.price && a.wantedPlanId === line.planId && a.billingCycle === line.billingCycle
        ? { taxable: Math.round(a.price * periods * 100) / 100, gstPercent: a.gstPercent ?? 18 }
        : line.fromDate ? lineAmount(this.pricesOf(line), line.billingCycle, line.fromDate, periods) : null;
    } else {
      const users = Number(line.users) || 0;
      if (line.autoText) out.description = `${users} extra ${users === 1 ? 'user' : 'users'} (${span})`;
      amount = line.fromDate ? lineAmount(this.pricesOf(line), line.billingCycle, line.fromDate, periods, users) : null;
    }
    if (line.autoAmount && amount) { out.taxable = amount.taxable; out.gstPercent = amount.gstPercent; }
    return out;
  }

  private pricesOf(line: FormLine) {
    return line.kind === 'Plan' ? (this.options()?.prices ?? []).filter(p => p.planId === line.planId) : this.options()?.licensePrices ?? [];
  }

  noPrice(line: FormLine): boolean { return !!line.fromDate && !lineAmount(this.pricesOf(line), line.billingCycle, line.fromDate, 1); }

  lineTotal(line: FormLine): number { return lineGst(Number(line.taxable) || 0, Number(line.gstPercent) || 0, this.interState()).total; }

  // ── form ────────────────────────────────────────────────────────

  patch(change: Partial<Omit<RecordPayment, 'lines'>>): void { this.form.update(f => ({ ...f, ...change })); }

  /** Typing a GSTIN chooses its state (its first two digits). */
  onGstin(value: string): void {
    const code = value.trim().slice(0, 2);
    this.patch(this.states.some(s => s.code === code) ? { buyerGstin: value, buyerStateCode: code } : { buyerGstin: value });
  }

  save(): void {
    if (this.saving()) return;
    const f = this.form();
    const body: RecordPayment = {
      ...f, reference: f.reference.trim(), notes: f.notes.trim(), buyerName: f.buyerName.trim(),
      buyerGstin: f.buyerGstin.trim().toUpperCase(), buyerAddress: f.buyerAddress.trim(),
      lines: this.lines().map(({ key: _k, autoText: _t, autoAmount: _a, asked: _r, ...l }) => ({
        ...l, description: l.description.trim(), taxable: Number(l.taxable), gstPercent: Number(l.gstPercent),
        periods: Number(l.periods), users: l.kind === 'Users' ? Number(l.users) : null,
      })),
    };
    const problem = this.sellerMissing() ? 'Fill in the seller details under Payments and invoices first.' : paymentProblem(body, this.today);
    if (problem) { this.formError.set(problem); return; }
    this.formError.set('');
    void sendWithCode(this.stepUp, () => this.api.recordPayment(body), {
      ok: res => {
        const r = res.data!;
        this.toasts.flash(r.repeated ? `Already recorded: invoice ${r.invoiceNo}.` : `Payment recorded: invoice ${r.invoiceNo}.`);
        void this.router.navigate(['/platform/invoice', r.invoiceId]);
      },
      fail: message => this.formError.set(message),
      busy: b => this.saving.set(b),
    });
  }
}

function dayAfter(day: string): string {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
