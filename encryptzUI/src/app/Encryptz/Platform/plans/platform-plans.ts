import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Observable, finalize } from 'rxjs';
import {
  BILLING_CYCLES, BillingCycle, CatalogueFeature, CataloguePage, CataloguePlan, PlatformConsoleApi, PriceRow,
  SaveFeature, SavePlan, SetPrice, apiMessage, needsStepUp,
} from '../platform-api';
import { PlatformStepUpService } from '../platform-step-up';
import { ApiResult } from '../platform-session';
import { ToastService } from '../../Services/toast-service';
import {
  featureProblem, featureValueLabel, indiaToday, isoDate, nextPrice, perCycle, planProblem, priceOn, priceProblem, rupees,
} from './catalogue-helpers';

type Tab = 'plans' | 'licenses';

/** The price form: for a plan (planId > 0) or for the user license (planId 0). */
interface PriceForm extends SetPrice {
  title: string;
}

/**
 * Plans and prices (plans.manage): the plans of each product with their features and prices,
 * the features a product's plans can have, and the platform-wide price of an extra user.
 * Every change asks for the e-mailed code. A price that has started is never changed: a new
 * price from a later date ends it. Nothing here limits or bills a company yet (Phase 3).
 */
@Component({
  selector: 'app-platform-plans',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './platform-plans.html',
  styleUrl: './platform-plans.scss',
})
export class PlatformPlansComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private stepUp = inject(PlatformStepUpService);
  private toasts = inject(ToastService);

  readonly cycles = BILLING_CYCLES;
  readonly rupees = rupees;
  readonly perCycle = perCycle;
  readonly isoDate = isoDate;
  readonly featureValueLabel = featureValueLabel;

  tab = signal<Tab>('plans');
  page = signal<CataloguePage | null>(null);
  licensePrices = signal<PriceRow[]>([]);
  loading = signal(true);
  error = signal('');
  moduleId = signal(0);
  today = signal(indiaToday());

  planForm = signal<SavePlan | null>(null);
  priceForm = signal<PriceForm | null>(null);
  featureForm = signal<(SaveFeature & { isNew: boolean }) | null>(null);
  saving = signal(false);
  formError = signal('');

  readonly products = computed(() => this.page()?.products ?? []);
  readonly product = computed(() => this.products().find(p => p.moduleId === this.moduleId()) ?? null);
  readonly plans = computed(() => (this.page()?.plans ?? []).filter(p => p.moduleId === this.moduleId()));
  readonly features = computed(() => (this.page()?.features ?? []).filter(f => f.moduleId === this.moduleId()));
  readonly activeFeatures = computed(() => this.features().filter(f => f.isActive));

  /** The plan whose prices are open in the price form. */
  readonly pricePlan = computed(() => {
    const f = this.priceForm();
    return f && f.planId > 0 ? (this.page()?.plans ?? []).find(p => p.planId === f.planId) ?? null : null;
  });

  /** Price history shown under the price form (one cycle, newest first). */
  readonly priceHistory = computed(() => {
    const f = this.priceForm();
    if (!f) return [];
    const rows = f.planId > 0 ? this.pricesOf(f.planId) : this.licensePrices();
    return rows.filter(r => r.billingCycle === f.billingCycle);
  });

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.today.set(indiaToday());
    this.api.catalogue().pipe(finalize(() => this.loading.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.error.set(res.message || 'Could not load the plans.'); return; }
        this.page.set(res.data);
        if (!res.data.products.some(p => p.moduleId === this.moduleId()))
          this.moduleId.set(res.data.products.find(p => p.isReleased)?.moduleId ?? res.data.products[0]?.moduleId ?? 0);
      },
      error: err => this.error.set(apiMessage(err, 'Could not load the plans.')),
    });
    this.api.licensePrices().subscribe({
      next: res => this.licensePrices.set(res.success ? res.data ?? [] : []),
      error: () => this.licensePrices.set([]),
    });
  }

  pricesOf(planId: number): PriceRow[] {
    return (this.page()?.prices ?? []).filter(p => p.planId === planId);
  }

  priceNow(rows: PriceRow[], cycle: BillingCycle): PriceRow | null { return priceOn(rows, cycle, this.today()); }
  priceNext(rows: PriceRow[], cycle: BillingCycle): PriceRow | null { return nextPrice(rows, cycle, this.today()); }

  valueOf(planId: number, featureKey: string): number | undefined {
    return this.page()?.planFeatures.find(v => v.planId === planId && v.featureKey === featureKey)?.value;
  }

  // ── plan form ────────────────────────────────────────────────────

  addPlan(): void {
    const order = Math.max(0, ...this.plans().map(p => p.sortOrder)) + 1;
    this.openPlan({
      planId: 0, moduleId: this.moduleId(), planCode: '', planName: '', sortOrder: order, description: '',
      isFree: false, isDefaultTrial: false, trialDays: 0, graceDays: 7, includedUsers: 1,
      showAds: false, isPublic: true, isActive: true, rowVer: null, features: [],
    });
  }

  editPlan(p: CataloguePlan): void {
    this.openPlan({
      ...p, rowVer: p.rowVer,
      features: (this.page()?.planFeatures ?? []).filter(v => v.planId === p.planId).map(v => ({ featureKey: v.featureKey, value: v.value })),
    });
  }

  private openPlan(f: SavePlan): void {
    this.formError.set('');
    this.planForm.set(f);
  }

  patchPlan(change: Partial<SavePlan>): void {
    const f = this.planForm();
    if (f) this.planForm.set({ ...f, ...change });
  }

  formValue(key: string): number | undefined {
    return this.planForm()?.features.find(v => v.featureKey === key)?.value;
  }

  /** null removes the value (off / 0). */
  setFeature(key: string, value: number | null): void {
    const f = this.planForm();
    if (!f) return;
    const rest = f.features.filter(v => v.featureKey !== key);
    this.patchPlan({ features: value === null ? rest : [...rest, { featureKey: key, value }] });
  }

  savePlan(): void {
    const f = this.planForm();
    if (!f || this.saving()) return;
    const body: SavePlan = {
      ...f, planCode: f.planCode.trim().toUpperCase(), planName: f.planName.trim(), description: f.description.trim(),
      trialDays: f.isFree ? 0 : Number(f.trialDays), graceDays: Number(f.graceDays), includedUsers: Number(f.includedUsers),
      sortOrder: Number(f.sortOrder) || 0, isDefaultTrial: f.isFree ? false : f.isDefaultTrial,
      // values of inactive features are kept as they are
      features: f.features.map(v => ({ featureKey: v.featureKey, value: Number(v.value) })),
    };
    const problem = planProblem(body);
    if (problem) { this.formError.set(problem); return; }
    this.submit(() => this.api.savePlan(body), () => this.planForm.set(null));
  }

  // ── price form ───────────────────────────────────────────────────

  openPrice(planId: number, cycle: BillingCycle = 'Monthly'): void {
    const plan = (this.page()?.plans ?? []).find(p => p.planId === planId);
    this.formError.set('');
    const rows = planId > 0 ? this.pricesOf(planId) : this.licensePrices();
    const now = priceOn(rows, cycle, this.today());
    this.priceForm.set({
      title: planId > 0 ? `Prices of ${plan?.planName ?? 'the plan'}` : 'Price of an extra user',
      planId, billingCycle: cycle, price: now?.price ?? null, gstPercent: now?.gstPercent ?? 18, effectiveFrom: this.today(),
    });
  }

  patchPrice(change: Partial<PriceForm>): void {
    const f = this.priceForm();
    if (f) this.priceForm.set({ ...f, ...change });
  }

  /** end = true: the cycle is no longer sold from the date. */
  savePrice(end: boolean): void {
    const f = this.priceForm();
    if (!f || this.saving()) return;
    const body: SetPrice = {
      planId: f.planId, billingCycle: f.billingCycle, gstPercent: Number(f.gstPercent), effectiveFrom: f.effectiveFrom,
      price: end ? null : (f.price === null || (f.price as unknown) === '' ? NaN : Number(f.price)),
    };
    const problem = priceProblem(body, this.today());
    if (problem) { this.formError.set(problem); return; }
    const call = () => f.planId > 0 ? this.api.setPlanPrice(body) : this.api.setLicensePrice(body);
    this.submit(call, () => this.priceForm.set(null));
  }

  // ── feature form ─────────────────────────────────────────────────

  addFeature(): void {
    const order = Math.max(0, ...this.features().map(f => f.sortOrder)) + 10;
    this.formError.set('');
    this.featureForm.set({ isNew: true, moduleId: this.moduleId(), featureKey: '', name: '', valueType: 'Flag', description: '', sortOrder: order, isActive: true });
  }

  editFeature(f: CatalogueFeature): void {
    this.formError.set('');
    this.featureForm.set({ ...f, isNew: false });
  }

  patchFeature(change: Partial<SaveFeature>): void {
    const f = this.featureForm();
    if (f) this.featureForm.set({ ...f, ...change });
  }

  saveFeature(): void {
    const f = this.featureForm();
    if (!f || this.saving()) return;
    const body: SaveFeature = {
      moduleId: f.moduleId, featureKey: f.featureKey.trim(), name: f.name.trim(), valueType: f.valueType,
      description: f.description.trim(), sortOrder: Number(f.sortOrder) || 0, isActive: f.isActive,
    };
    const problem = featureProblem(body);
    if (problem) { this.formError.set(problem); return; }
    this.submit(() => this.api.saveFeature(body), () => this.featureForm.set(null));
  }

  closeForms(): void {
    if (this.saving()) return;
    this.planForm.set(null);
    this.priceForm.set(null);
    this.featureForm.set(null);
  }

  // ── sending, with the e-mailed code ─────────────────────────────

  private async submit(call: () => Observable<ApiResult<unknown>>, done: () => void): Promise<void> {
    this.formError.set('');
    if (!(await this.stepUp.ensure())) return;
    this.send(call, done, true);
  }

  private send(call: () => Observable<ApiResult<unknown>>, done: () => void, retryOnStepUp: boolean): void {
    this.saving.set(true);
    call().pipe(finalize(() => this.saving.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.formError.set(res.message || 'Could not save.'); return; }
        this.toasts.flash(res.message || 'Saved.');
        done();
        this.load();
      },
      error: async err => {
        if (needsStepUp(err) && retryOnStepUp) {
          this.stepUp.expired();
          if (await this.stepUp.ensure()) this.send(call, done, false);
          return;
        }
        this.formError.set(apiMessage(err, 'Could not save.'));
      },
    });
  }
}
