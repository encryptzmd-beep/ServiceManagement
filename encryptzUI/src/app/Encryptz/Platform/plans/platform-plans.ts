import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { Observable, finalize } from 'rxjs';
import {
  BILLING_CYCLES, BillingCycle, BranchPriceRow, CatalogueFeature, CataloguePage, CataloguePlan, DEFAULT_TIERS, PlatformConsoleApi, PriceRow,
  SaveFeature, SavePlan, SetPrice, apiMessage, needsStepUp,
} from '../platform-api';
import { sendWithCode } from '../tenants/tenant-helpers';
import { PlatformStepUpService } from '../platform-step-up';
import { ApiResult } from '../platform-session';
import { ToastService } from '../../Services/toast-service';
import {
  featureProblem, featureValueLabel, visibleFeatures, indiaToday, isoDate, nextPrice, perCycle, planProblem, priceOn, priceProblem, rupees,
} from './catalogue-helpers';

type Tab = 'plans' | 'licenses' | 'branches';

/** Give a raised feature value to the companies already on the plan (one at a time: count first, then the code). */
interface GiveOffer {
  planId: number; planName: string; items: { key: string; name: string }[];
  preview: { key: string; name: string; companies: number } | null; message: string; error: string; busy: boolean;
}

/** The price form: for a plan (planId > 0), for the user license (planId 0) or for the branch license (planId -1). */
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
  /** Prices… in Edit Application opens this page with ?module=<id>&price=<planId>. */
  private openWith = inject(ActivatedRoute, { optional: true })?.snapshot?.queryParamMap ?? null;

  readonly cycles = BILLING_CYCLES;
  readonly rupees = rupees;
  readonly perCycle = perCycle;
  readonly isoDate = isoDate;
  readonly featureValueLabel = featureValueLabel;

  tab = signal<Tab>('plans');
  page = signal<CataloguePage | null>(null);
  licensePrices = signal<PriceRow[]>([]);
  branchPrices = signal<BranchPriceRow[]>([]);
  giveOffer = signal<GiveOffer | null>(null);
  loading = signal(true);
  error = signal('');
  moduleId = signal(0);
  today = signal(indiaToday());

  planForm = signal<SavePlan | null>(null);
  priceForm = signal<PriceForm | null>(null);
  featureForm = signal<(SaveFeature & { isNew: boolean }) | null>(null);
  saving = signal(false);
  formError = signal('');

  readonly tiers = computed(() => this.page()?.tiers?.length ? this.page()!.tiers! : DEFAULT_TIERS);
  tierName(tierId: number | undefined): string { return this.tiers().find(t => t.tierId === tierId)?.tierName ?? ''; }

  readonly products = computed(() => this.page()?.products ?? []);
  readonly product = computed(() => this.products().find(p => p.moduleId === this.moduleId()) ?? null);
  readonly plans = computed(() => (this.page()?.plans ?? []).filter(p => p.moduleId === this.moduleId()));
  readonly features = computed(() => visibleFeatures((this.page()?.features ?? []).filter(f => f.moduleId === this.moduleId())));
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
    const rows: PriceRow[] = f.planId > 0 ? this.pricesOf(f.planId) : f.planId === 0 ? this.licensePrices() : this.branchPrices();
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
        const wanted = this.openWith; this.openWith = null;
        const module = Number(wanted?.get('module')), price = Number(wanted?.get('price'));
        if (module && res.data.products.some(p => p.moduleId === module)) this.moduleId.set(module);
        if (price && res.data.plans.some(p => p.planId === price)) this.openPrice(price);
      },
      error: err => this.error.set(apiMessage(err, 'Could not load the plans.')),
    });
    this.api.licensePrices().subscribe({
      next: res => this.licensePrices.set(res.success ? res.data ?? [] : []),
      error: () => this.licensePrices.set([]),
    });
    this.api.branchLicensePrices().subscribe({
      next: res => this.branchPrices.set(res.success ? res.data ?? [] : []),
      error: () => this.branchPrices.set([]),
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
      isFree: false, isDefaultTrial: false, trialDays: 0, graceDays: 7, tierId: 4,
      showAds: false, isPublic: true, isActive: true, rowVer: null, features: [],
    });
  }

  editPlan(p: CataloguePlan): void {
    this.openPlan({
      ...p, rowVer: p.rowVer, tierId: p.tierId ?? 4,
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
      trialDays: f.isFree ? 0 : Number(f.trialDays), graceDays: Number(f.graceDays), tierId: Number(f.tierId),
      sortOrder: Number(f.sortOrder) || 0, isDefaultTrial: f.isFree ? false : f.isDefaultTrial,
      // values of inactive features are kept as they are
      features: f.features.map(v => ({ featureKey: v.featureKey, value: Number(v.value) })),
    };
    const problem = planProblem(body);
    if (problem) { this.formError.set(problem); return; }
    const raised = body.planId > 0 ? this.raisedFeatures(body) : [];
    this.submit(() => this.api.savePlan(body), () => {
      this.planForm.set(null);
      if (raised.length) this.giveOffer.set({ planId: body.planId, planName: body.planName, items: raised, preview: null, message: '', error: '', busy: false });
    });
  }

  /** The features whose value this save raises (switched on, a bigger limit, no limit): offered to the companies already on the plan. */
  private raisedFeatures(body: SavePlan): { key: string; name: string }[] {
    const raised: { key: string; name: string }[] = [];
    for (const v of body.features) {
      const old = this.valueOf(body.planId, v.featureKey) ?? 0;
      const up = v.value === -1 ? old !== -1 : old !== -1 && v.value > old;
      const feat = this.features().find(x => x.featureKey === v.featureKey);
      if (up && v.value !== 0 && feat) raised.push({ key: v.featureKey, name: feat.name });
    }
    return raised;
  }

  // ── give a raised feature value to the companies already on the plan ─

  /** Reads the count (no code yet). */
  giveStart(key: string): Promise<void> {
    const o = this.giveOffer();
    if (!o) return Promise.resolve();
    const item = o.items.find(i => i.key === key);
    this.giveOffer.set({ ...o, preview: null, message: '', error: '' });
    return new Promise(resolve => this.api.featureGrantPreview(o.planId, key).subscribe({
      next: res => {
        if (res.success) this.giveOffer.update(x => x && { ...x, preview: { key, name: item?.name ?? key, companies: res.data?.companies ?? 0 } });
        else this.giveOffer.update(x => x && { ...x, error: res.message || 'Could not count the companies.' });
        resolve();
      },
      error: err => { this.giveOffer.update(x => x && { ...x, error: apiMessage(err, 'Could not count the companies.') }); resolve(); },
    }));
  }

  /** Asks for the code, then gives it. */
  async giveConfirm(): Promise<void> {
    const o = this.giveOffer();
    const p = o?.preview;
    if (!o || !p) return;
    await sendWithCode(this.stepUp, () => this.api.grantFeature(o.planId, p.key), {
      ok: res => this.giveOffer.update(x => x && { ...x, preview: null, error: '', message: `${p.name} given to ${res.data?.companies ?? 0} companies.` }),
      fail: message => this.giveOffer.update(x => x && { ...x, error: message }),
      busy: b => this.giveOffer.update(x => x && { ...x, busy: b }),
    });
  }

  closeGive(): void { this.giveOffer.set(null); }

  // ── price form ───────────────────────────────────────────────────

  openPrice(planId: number, cycle: BillingCycle = 'Monthly'): void {
    const plan = (this.page()?.plans ?? []).find(p => p.planId === planId);
    this.formError.set('');
    const rows: PriceRow[] = planId > 0 ? this.pricesOf(planId) : planId === 0 ? this.licensePrices() : this.branchPrices();
    const now = priceOn(rows, cycle, this.today());
    this.priceForm.set({
      title: planId > 0 ? `Prices of ${plan?.planName ?? 'the plan'}` : planId === 0 ? 'Price of an extra user' : 'Price of an extra branch',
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
      planId: Math.max(0, f.planId), billingCycle: f.billingCycle, gstPercent: Number(f.gstPercent), effectiveFrom: f.effectiveFrom,
      price: end ? null : (f.price === null || (f.price as unknown) === '' ? NaN : Number(f.price)),
    };
    const problem = priceProblem(body, this.today());
    if (problem) { this.formError.set(problem); return; }
    const call = () => f.planId > 0 ? this.api.setPlanPrice(body) : f.planId === 0 ? this.api.setLicensePrice(body) : this.api.setBranchLicensePrice(body);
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
    this.giveOffer.set(null);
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
