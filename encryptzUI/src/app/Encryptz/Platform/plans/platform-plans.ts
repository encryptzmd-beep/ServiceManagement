import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Observable, concatMap, finalize, from, last, of, switchMap, takeWhile } from 'rxjs';
import {
  BILLING_CYCLES, BillingCycle, BranchPriceRow, CataloguePage, CataloguePlan, DEFAULT_TIERS, PlatformConsoleApi, PriceRow,
  SavePlan, SetPrice, apiMessage, needsStepUp,
} from '../platform-api';
import { sendWithCode } from '../tenants/tenant-helpers';
import { PlatformStepUpService } from '../platform-step-up';
import { ApiResult } from '../platform-session';
import { ToastService } from '../../Services/toast-service';
import {
  featureValueLabel, visibleFeatures, indiaToday, isoDate, nextPrice, perCycle, planProblem, priceOn, priceProblem, rupees,
} from './catalogue-helpers';

type Tab = 'plans' | 'licenses';

/** Give a raised feature value to the companies already on the plan (one at a time: count first, then the code). */
interface GiveOffer {
  planId: number; planName: string; items: { key: string; name: string }[];
  preview: { key: string; name: string; companies: number } | null; message: string; error: string; busy: boolean;
}

/**
 * One billing cycle in a panel's price table. offered = the tick box (we sell this cycle); sold = it was sold when the
 * panel opened. Ticked and sold: an empty price keeps it. Ticked, not sold: a price is needed. Unticked and sold: it stops from the date.
 */
export interface PriceDraftRow { cycle: BillingCycle; label: string; price: number | string | null; from: string; offered: boolean; sold: boolean; }

/** The prices in the open panel: of a plan, of the user license or of the branch license. stopConfirmed: Save was pressed once with a cycle to stop. */
export interface PriceDraft { rows: PriceDraftRow[]; gstPercent: number; more: boolean; history: boolean; stopConfirmed: boolean; }

/** The user or branch license panel. */
interface LicenseForm { kind: 'user' | 'branch'; title: string; }

/** What a plan's price cell shows in the compare table. */
export interface PriceCell { text: string; small: string; kind: 'free' | 'price' | 'notsold' | 'missing'; }

/**
 * Plans and prices (plans.manage): pick an application on the left and see its plans side by side
 * (tier, trial, ads, prices, features). Features themselves are added and edited on the Features page. Edit plan holds the details and the prices, with one save.
 * The second tab holds the platform-wide price of a user license and of an extra branch.
 * Every change asks for the e-mailed code. A price that has started is never changed: a new
 * price from a later date ends it.
 */
@Component({
  selector: 'app-platform-plans',
  standalone: true,
  imports: [FormsModule, NgTemplateOutlet, RouterLink],
  templateUrl: './platform-plans.html',
  styleUrl: './platform-plans.scss',
})
export class PlatformPlansComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private stepUp = inject(PlatformStepUpService);
  private toasts = inject(ToastService);
  /** Prices… in Edit Application opens this page with ?module=<id>&price=<planId>: the plan opens in Edit plan. */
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
  appSearch = signal('');
  today = signal(indiaToday());

  planForm = signal<SavePlan | null>(null);
  licenseForm = signal<LicenseForm | null>(null);
  priceDraft = signal<PriceDraft | null>(null);
  saving = signal(false);
  formError = signal('');
  /** "Monthly will stop from 12 Dec 2026. Press Save again to stop it." before an unticked cycle is ended. */
  stopNotice = signal('');
  /** A plan saved whose price was refused: after the reload Edit plan holds the saved plan (its id and row version), so Save again does not add it twice or clash. */
  private reopenPlanId = 0;

  readonly tiers = computed(() => this.page()?.tiers?.length ? this.page()!.tiers! : DEFAULT_TIERS);
  tierName(tierId: number | undefined): string { return this.tiers().find(t => t.tierId === tierId)?.tierName ?? ''; }

  readonly products = computed(() => this.page()?.products ?? []);
  readonly shownProducts = computed(() => {
    const q = this.appSearch().trim().toLowerCase();
    return q ? this.products().filter(p => p.moduleName.toLowerCase().includes(q)) : this.products();
  });
  readonly product = computed(() => this.products().find(p => p.moduleId === this.moduleId()) ?? null);
  readonly plans = computed(() => (this.page()?.plans ?? []).filter(p => p.moduleId === this.moduleId()));
  readonly features = computed(() => visibleFeatures((this.page()?.features ?? []).filter(f => f.moduleId === this.moduleId())));
  readonly activeFeatures = computed(() => this.features().filter(f => f.isActive));

  /** The cycles that are rows of the compare table: those any plan of the application sells (Monthly and Yearly when none). */
  readonly shownCycles = computed(() => {
    const sold = this.cycles.filter(c => this.plans().some(p => !p.isFree && this.pricesOf(p.planId).some(r => r.billingCycle === c.key)));
    return sold.length ? sold : this.cycles.filter(c => c.key === 'Monthly' || c.key === 'Yearly');
  });

  /** The cycles shown on the user and branch tab: those sold for either (Monthly and Yearly when none). */
  readonly licenseCycles = computed(() => {
    const rows = [...this.licensePrices(), ...this.branchPrices()];
    const sold = this.cycles.filter(c => rows.some(r => r.billingCycle === c.key));
    return sold.length ? sold : this.cycles.filter(c => c.key === 'Monthly' || c.key === 'Yearly');
  });

  /** The plan open in Edit plan (null for a new plan). */
  readonly editedPlan = computed(() => {
    const f = this.planForm();
    return f && f.planId > 0 ? (this.page()?.plans ?? []).find(p => p.planId === f.planId) ?? null : null;
  });

  /** The price history of the open panel, all cycles, newest first. */
  readonly priceHistory = computed(() => {
    const rows = this.panelPrices();
    return [...rows].sort((a, b) => a.billingCycle.localeCompare(b.billingCycle) || isoDate(b.effectiveFrom).localeCompare(isoDate(a.effectiveFrom)));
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
        const plan = price ? res.data.plans.find(p => p.planId === price) : undefined;
        if (plan) { this.moduleId.set(plan.moduleId); this.editPlan(plan); }
        const saved = this.reopenPlanId ? res.data.plans.find(p => p.planId === this.reopenPlanId) : undefined;
        this.reopenPlanId = 0;
        if (saved && [0, saved.planId].includes(this.planForm()?.planId ?? -1)) this.patchPlan({ planId: saved.planId, rowVer: saved.rowVer });
        this.syncDraft();
      },
      error: err => this.error.set(apiMessage(err, 'Could not load the plans.')),
    });
    this.api.licensePrices().subscribe({
      next: res => { this.licensePrices.set(res.success ? res.data ?? [] : []); this.syncDraft(); },
      error: () => this.licensePrices.set([]),
    });
    this.api.branchLicensePrices().subscribe({
      next: res => { this.branchPrices.set(res.success ? res.data ?? [] : []); this.syncDraft(); },
      error: () => this.branchPrices.set([]),
    });
  }

  choose(moduleId: number): void {
    this.moduleId.set(moduleId);
  }

  pricesOf(planId: number): PriceRow[] {
    return (this.page()?.prices ?? []).filter(p => p.planId === planId);
  }

  priceNow(rows: PriceRow[], cycle: BillingCycle): PriceRow | null { return priceOn(rows, cycle, this.today()); }
  priceNext(rows: PriceRow[], cycle: BillingCycle): PriceRow | null { return nextPrice(rows, cycle, this.today()); }

  /** An application with an active paid plan that has no price today or later: red dot in the list. */
  needsPrice(moduleId: number): boolean {
    return (this.page()?.plans ?? []).some(p => p.moduleId === moduleId && p.isActive && !p.isFree
      && !this.cycles.some(c => this.priceNow(this.pricesOf(p.planId), c.key) || this.priceNext(this.pricesOf(p.planId), c.key)));
  }

  /** "₹499 +18% GST", "Free", "Not sold" or "Not set" (a paid plan with no price at all). */
  priceCell(p: CataloguePlan, cycle: BillingCycle): PriceCell {
    if (p.isFree) return { text: 'Free', small: '', kind: 'free' };
    return this.cellOf(this.pricesOf(p.planId), cycle);
  }

  licenseCell(kind: 'user' | 'branch', cycle: BillingCycle): PriceCell {
    return this.cellOf(kind === 'user' ? this.licensePrices() : this.branchPrices(), cycle);
  }

  private cellOf(rows: PriceRow[], cycle: BillingCycle): PriceCell {
    const now = this.priceNow(rows, cycle), next = this.priceNext(rows, cycle);
    const later = next ? `${rupees(next.price)} from ${this.dayLabel(next.effectiveFrom)}`
      : now?.effectiveTo ? `until ${this.dayLabel(now.effectiveTo)}` : '';
    if (now) return { text: rupees(now.price), small: [`+${now.gstPercent}% GST`, later].filter(Boolean).join(' · '), kind: 'price' };
    if (rows.length) return { text: 'Not sold', small: later, kind: 'notsold' };
    return { text: 'Not set', small: later, kind: 'missing' };
  }

  /** "1 Jan 2027". */
  dayLabel(value: string): string {
    const d = isoDate(value);
    if (!d) return '';
    const [y, m, day] = d.split('-').map(Number);
    return `${day} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${y}`;
  }

  cycleLabel(cycle: BillingCycle): string { return this.cycles.find(c => c.key === cycle)?.label ?? cycle; }

  valueOf(planId: number, featureKey: string): number | undefined {
    return this.page()?.planFeatures.find(v => v.planId === planId && v.featureKey === featureKey)?.value;
  }

  // ── plan panel: details and prices ──────────────────────────────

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
    this.stopNotice.set('');
    this.licenseForm.set(null);
    this.priceDraft.set(this.newDraft(f.planId > 0 ? this.pricesOf(f.planId) : []));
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
    const prices = body.isFree ? { changes: [], stops: [], problem: null } : this.priceChanges();
    if (prices.problem) { this.formError.set(prices.problem); return; }
    if (!this.stopsConfirmed(prices.stops)) return;
    const raised = body.planId > 0 ? this.raisedFeatures(body) : [];
    const call = () => this.api.savePlan(body).pipe(switchMap(res => {
      const planId = body.planId > 0 ? body.planId : Number(res.data);
      if (!res.success || !prices.changes.length || !planId) return of(res as ApiResult<unknown>);
      this.reopenPlanId = planId;
      return this.inOrder(prices.changes.map(c => () => this.api.setPlanPrice({ ...c, planId })));
    }));
    this.submit(call, () => {
      this.reopenPlanId = 0;
      this.planForm.set(null);
      this.priceDraft.set(null);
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

  // ── the price table of a panel ──────────────────────────────────

  private newDraft(rows: PriceRow[]): PriceDraft {
    const current = this.cycles.map(c => this.priceNow(rows, c.key)).find(r => !!r);
    return {
      rows: this.cycles.map(c => {
        const sold = !!(this.priceNow(rows, c.key) || this.priceNext(rows, c.key));
        return { cycle: c.key, label: c.label, price: null, from: this.today(), offered: sold, sold };
      }),
      gstPercent: current?.gstPercent ?? 18, more: false, history: false, stopConfirmed: false,
    };
  }

  /** The price rows of the open panel (plan, user license or branch license). */
  panelPrices(): PriceRow[] {
    const lic = this.licenseForm();
    if (lic) return lic.kind === 'user' ? this.licensePrices() : this.branchPrices();
    const f = this.planForm();
    return f && f.planId > 0 ? this.pricesOf(f.planId) : [];
  }

  patchDraft(change: Partial<PriceDraft>): void {
    const d = this.priceDraft();
    if (d) this.priceDraft.set({ ...d, ...change });
  }

  /** A change to a row asks again before a cycle is stopped. */
  patchDraftRow(cycle: BillingCycle, change: Partial<PriceDraftRow>): void {
    const d = this.priceDraft();
    if (!d) return;
    this.stopNotice.set('');
    this.priceDraft.set({ ...d, stopConfirmed: false, rows: d.rows.map(r => r.cycle === cycle ? { ...r, ...change } : r) });
  }

  /**
   * After a save that stopped half way (one price refused), the rows already saved are cleared,
   * so Save again sends only what is left.
   */
  private syncDraft(): void {
    const d = this.priceDraft();
    if (!d) return;
    const rows = this.panelPrices();
    const next = d.rows.map(r => {
      const empty = r.price === null || r.price === '';
      if (r.offered && !empty && rows.some(p => p.billingCycle === r.cycle && isoDate(p.effectiveFrom) === r.from && p.price === Number(r.price)))
        return { ...r, price: null, sold: true };
      if (r.sold && !r.offered && !this.priceNow(rows, r.cycle) && !this.priceNext(rows, r.cycle)) return { ...r, sold: false };
      return r;
    });
    if (next.some((r, i) => r !== d.rows[i])) this.priceDraft.set({ ...d, rows: next });
  }

  /** The tick box: unticked, the new price is cleared. */
  setOffered(cycle: BillingCycle, offered: boolean): void {
    this.patchDraftRow(cycle, offered ? { offered } : { offered, price: null });
  }

  /** The first Save with a cycle to stop only says so; the second Save goes ahead. */
  private stopsConfirmed(stops: PriceDraftRow[]): boolean {
    const d = this.priceDraft();
    if (!stops.length || !d || d.stopConfirmed) return true;
    const list = stops.map(r => `${r.label} will stop from ${this.dayLabel(r.from)}`).join('; ');
    this.formError.set('');
    this.stopNotice.set(`${list}. Press Save again to stop selling ${stops.length === 1 ? 'it' : 'them'}.`);
    this.priceDraft.set({ ...d, stopConfirmed: true });
    return false;
  }

  /**
   * The prices to send: a ticked row with a new price sets it from its date; an unticked row that was sold
   * ends the cycle from its date (stops); a ticked row that was not sold needs a price.
   */
  priceChanges(): { changes: Omit<SetPrice, 'planId'>[]; stops: PriceDraftRow[]; problem: string | null } {
    const d = this.priceDraft();
    if (!d) return { changes: [], stops: [], problem: null };
    const changes: Omit<SetPrice, 'planId'>[] = [];
    const stops: PriceDraftRow[] = [];
    for (const r of d.rows) {
      const empty = r.price === null || r.price === '';
      const stop = r.sold && !r.offered;
      if (r.offered && !r.sold && empty) return { changes: [], stops: [], problem: `${r.label}: Enter the price, or untick it.` };
      if (!stop && (!r.offered || empty)) continue;
      const body: SetPrice = {
        planId: 0, billingCycle: r.cycle, gstPercent: Number(d.gstPercent), effectiveFrom: r.from,
        price: stop ? null : Number(r.price),
      };
      const problem = priceProblem(body, this.today());
      if (problem) return { changes: [], stops: [], problem: `${r.label}: ${problem}` };
      const { planId: _ignored, ...rest } = body;
      changes.push(rest);
      if (stop) stops.push(r);
    }
    return { changes, stops, problem: null };
  }

  // ── user and branch license panel ───────────────────────────────

  openLicense(kind: 'user' | 'branch'): void {
    this.formError.set('');
    this.stopNotice.set('');
    this.planForm.set(null);
    this.licenseForm.set({ kind, title: kind === 'user' ? 'Price per user' : 'Price per extra branch' });
    this.priceDraft.set(this.newDraft(kind === 'user' ? this.licensePrices() : this.branchPrices()));
  }

  saveLicense(): void {
    const lic = this.licenseForm();
    if (!lic || this.saving()) return;
    const prices = this.priceChanges();
    if (prices.problem) { this.formError.set(prices.problem); return; }
    if (!prices.changes.length) { this.formError.set('Enter a new price, tick a cycle to sell it, or untick one to stop it.'); return; }
    if (!this.stopsConfirmed(prices.stops)) return;
    const set = (c: Omit<SetPrice, 'planId'>) => lic.kind === 'user' ? this.api.setLicensePrice({ ...c, planId: 0 }) : this.api.setBranchLicensePrice({ ...c, planId: 0 });
    this.submit(() => this.inOrder(prices.changes.map(c => () => set(c))), () => { this.licenseForm.set(null); this.priceDraft.set(null); });
  }

  /** Runs the calls one after another and stops at the first refusal; gives the last answer. */
  private inOrder(calls: (() => Observable<ApiResult<unknown>>)[]): Observable<ApiResult<unknown>> {
    return from(calls).pipe(concatMap(c => c()), takeWhile(r => r.success, true), last());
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

  closeForms(): void {
    if (this.saving()) return;
    this.stopNotice.set('');
    this.planForm.set(null);
    this.licenseForm.set(null);
    this.priceDraft.set(null);
    this.giveOffer.set(null);
  }

  // ── sending, with the e-mailed code ─────────────────────────────

  private async submit(call: () => Observable<ApiResult<unknown>>, done: () => void): Promise<void> {
    this.formError.set('');
    this.stopNotice.set('');
    if (!(await this.stepUp.ensure())) return;
    this.send(call, done, true);
  }

  private send(call: () => Observable<ApiResult<unknown>>, done: () => void, retryOnStepUp: boolean): void {
    this.saving.set(true);
    call().pipe(finalize(() => this.saving.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.formError.set(res.message || 'Could not save.'); this.load(); return; }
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
