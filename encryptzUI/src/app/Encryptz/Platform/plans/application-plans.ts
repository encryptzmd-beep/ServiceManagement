import { Component, OnInit, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { finalize } from 'rxjs';
import { CataloguePage, CataloguePlan, DEFAULT_TIERS, PlatformConsoleApi, SavePlan, apiMessage } from '../platform-api';
import { PlatformStepUpService } from '../platform-step-up';
import { sendWithCode } from '../tenants/tenant-helpers';
import { indiaToday, planProblem, priceOn, rupees, visibleFeatures } from './catalogue-helpers';
import { DialogService } from '../../Services/dialog-service';

/**
 * The plans of one application, inside Edit Application (plans.manage): the table (Plan, Kind, Tier,
 * Monthly price, Status), Add plan, Edit, Prices and Remove. The form has the fields of Plans and prices
 * (without users: a plan no longer includes users). Every save and remove asks for the e-mailed code.
 * Prices… opens Plans and prices on this plan: the price history lives there.
 */
@Component({
  selector: 'app-application-plans',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './application-plans.html',
  styleUrl: './application-plans.scss',
})
export class ApplicationPlansComponent implements OnInit {
  private ask = inject(DialogService);
  private api = inject(PlatformConsoleApi);
  private stepUp = inject(PlatformStepUpService);
  private router = inject(Router);

  readonly moduleId = input.required<number>();
  readonly moduleName = input('');
  /** The number of active plans once read (null while reading): the release rule of the application uses it. */
  readonly activePlans = output<number | null>();
  /** The title of the plan form while it is open, '' on the list. */
  readonly formTitle = output<string>();

  readonly rupees = rupees;
  page = signal<CataloguePage | null>(null);
  loading = signal(true);
  error = signal('');
  notice = signal('');
  planForm = signal<SavePlan | null>(null);
  saving = signal(false);
  formError = signal('');
  private today = indiaToday();

  readonly plans = computed(() => (this.page()?.plans ?? []).filter(p => p.moduleId === this.moduleId())
    .sort((a, b) => a.sortOrder - b.sortOrder || a.planId - b.planId));
  readonly features = computed(() => visibleFeatures((this.page()?.features ?? []).filter(f => f.moduleId === this.moduleId() && f.isActive)));
  readonly tiers = computed(() => this.page()?.tiers?.length ? this.page()!.tiers! : DEFAULT_TIERS);

  constructor() {
    // another application opened in the same dialog: read its plans
    effect(() => { this.moduleId(); untracked(() => { this.planForm.set(null); this.formTitle.emit(''); this.notice.set(''); this.load(); }); });
  }

  ngOnInit(): void { /* the effect reads the plans */ }

  tierName(tierId: number | undefined): string { return this.tiers().find(t => t.tierId === tierId)?.tierName ?? ''; }

  monthly(p: CataloguePlan): string {
    if (p.isFree) return '—';
    const now = priceOn((this.page()?.prices ?? []).filter(x => x.planId === p.planId), 'Monthly', this.today);
    return now ? `${rupees(now.price)} + GST` : 'No price';
  }

  load(): void {
    if (!this.moduleId()) { this.loading.set(false); return; }
    this.loading.set(true);
    this.error.set('');
    this.activePlans.emit(null);
    this.api.catalogue().pipe(finalize(() => this.loading.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.error.set(res.message || 'Could not load the plans.'); return; }
        this.page.set(res.data);
        this.activePlans.emit(this.plans().filter(p => p.isActive).length);
      },
      error: err => this.error.set(apiMessage(err, 'Could not load the plans.')),
    });
  }

  // ── the plan form ───────────────────────────────────────────────

  add(): void {
    const order = Math.max(0, ...this.plans().map(p => p.sortOrder)) + 1;
    this.open({
      planId: 0, moduleId: this.moduleId(), planCode: '', planName: '', sortOrder: order, description: '',
      isFree: false, isDefaultTrial: false, trialDays: 0, graceDays: 7, tierId: 4,
      showAds: false, isPublic: true, isActive: true, rowVer: null, features: [],
    }, `Add plan · ${this.moduleName()}`);
  }

  edit(p: CataloguePlan): void {
    this.open({
      ...p, rowVer: p.rowVer, tierId: p.tierId ?? 4,
      features: (this.page()?.planFeatures ?? []).filter(v => v.planId === p.planId).map(v => ({ featureKey: v.featureKey, value: v.value })),
    }, `Edit plan · ${this.moduleName()}`);
  }

  private open(f: SavePlan, title: string): void {
    this.formError.set('');
    this.notice.set('');
    this.planForm.set(f);
    this.formTitle.emit(title);
  }

  back(): void {
    if (this.saving()) return;
    this.planForm.set(null);
    this.formTitle.emit('');
  }

  patchPlan(change: Partial<SavePlan>): void {
    const f = this.planForm();
    if (f) this.planForm.set({ ...f, ...change });
  }

  formValue(key: string): number | undefined { return this.planForm()?.features.find(v => v.featureKey === key)?.value; }

  setFeature(key: string, value: number | null): void {
    const f = this.planForm();
    if (!f) return;
    const rest = f.features.filter(v => v.featureKey !== key);
    this.patchPlan({ features: value === null ? rest : [...rest, { featureKey: key, value }] });
  }

  async savePlan(): Promise<void> {
    const f = this.planForm();
    if (!f || this.saving()) return;
    const body: SavePlan = {
      ...f, planCode: f.planCode.trim().toUpperCase(), planName: f.planName.trim(), description: f.description.trim(),
      trialDays: f.isFree ? 0 : Number(f.trialDays), graceDays: Number(f.graceDays), tierId: Number(f.tierId),
      sortOrder: Number(f.sortOrder) || 0, isDefaultTrial: f.isFree ? false : f.isDefaultTrial,
      features: f.features.map(v => ({ featureKey: v.featureKey, value: Number(v.value) })),
    };
    const problem = planProblem(body);
    if (problem) { this.formError.set(problem); return; }
    this.formError.set('');
    await sendWithCode(this.stepUp, () => this.api.savePlan(body), {
      ok: res => { this.notice.set(res.message || 'Plan saved.'); this.planForm.set(null); this.formTitle.emit(''); this.load(); },
      fail: message => this.formError.set(message),
      busy: b => this.saving.set(b),
    });
  }

  // ── prices and remove ───────────────────────────────────────────

  /** The price history is kept on Plans and prices: opens it on this plan. */
  prices(p: CataloguePlan): void {
    void this.router.navigate(['/platform/plans'], { queryParams: { module: this.moduleId(), price: p.planId } });
  }

  async remove(p: CataloguePlan): Promise<void> {
    if (this.saving()) return;
    if (!(await this.ask.confirm(`Remove ${p.planName}? A plan no company has used is deleted. A plan a company has used is switched off (Inactive): its companies keep it until they change plan.`))) return;
    this.error.set('');
    this.notice.set('');
    await sendWithCode(this.stepUp, () => this.api.removePlan(p.planId), {
      ok: res => {
        this.notice.set(res.message || (res.data === 'deleted' ? 'The plan was deleted.' : 'The plan was switched off (Inactive).'));
        this.load();
      },
      fail: message => this.error.set(message),
      busy: b => this.saving.set(b),
    });
  }
}
