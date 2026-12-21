import { Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { NgTemplateOutlet } from '@angular/common';
import { Observable, firstValueFrom } from 'rxjs';
import { CompanyModule, PlatformService } from '../../Services/platform-service';
import {
  BILLING_CYCLES, BillingCycle, CataloguePlan, PlatformConsoleApi, SubscriptionMode, TenantBranch, TenantDetail, TenantOptions, TenantSubscription,
  apiMessage, needsStepUp,
} from '../platform-api';
import { ApiResult } from '../platform-session';
import { PlatformStepUpService } from '../platform-step-up';
import { ToastService } from '../../Services/toast-service';
import { extendProblem } from '../billing/billing-helpers';
import { indiaToday, isoDate, onlyFreePlans, planOptionLabel, tierLabel } from '../plans/catalogue-helpers';
import { EscapeClose } from '../../components/shared/escape-close';
import { addDays, endsOn, stateLabel, subscriptionProblem } from './tenant-helpers';
import {
  AppChange, AtBranch, addBody, addEnds, changeKey, changeText, needsReason, newAddChange, putOnPlansBody, putOnPlansProblem, putOnPlansStart,
  tierChangeBody, tierChoices,
} from './tenant-applications-helpers';
import { branchOfSub, headOfficeOf, plansByBranch, storedLocation } from './tenant-branch-plans';
import { DialogService } from '../../Services/dialog-service';

/** The tenant the popup works on (a row of the Tenants list). */
export interface AppsTenant { companyId: number; companyName: string; companyCode: string; billingState?: string; }

/**
 * Applications of one tenant (Tenants list › Applications).
 *
 * On plans (Managed): what it has with the tier of each plan (Basic … Enterprise buttons), how it runs
 * and to when; applications it can add, each with plan, Trial / Paid and end date; Extend and Take away.
 * No plans yet (Unassigned): the plain tick of each application, not billed; Put on plans gives every
 * application it uses a plan (or Switch off) in one save (MainDB 74).
 * Changes are collected, shown in plain words, and saved together (plans with the e-mailed code).
 */
@Component({
  selector: 'app-tenant-applications',
  standalone: true,
  imports: [FormsModule, EscapeClose, NgTemplateOutlet],
  templateUrl: './tenant-applications.html',
  styleUrl: './tenant-applications.scss',
})
export class TenantApplicationsComponent implements OnInit {
  private ask = inject(DialogService);
  private platform = inject(PlatformService);
  private api = inject(PlatformConsoleApi);
  private stepUp = inject(PlatformStepUpService);
  private toasts = inject(ToastService);

  readonly tenant = input.required<AppsTenant>();
  /** subscriptions.change: tiers, add, take away. */
  readonly canChange = input(false);
  /** subscriptions.extend. */
  readonly canExtend = input(false);
  /** Platform administrator with tenants.edit: the tick of a tenant without plans. */
  readonly canSwitch = input(false);
  /** Closed; true when something was saved (the list reloads). */
  readonly closed = output<boolean>();

  readonly today = indiaToday();
  readonly cycles = BILLING_CYCLES;

  modules = signal<CompanyModule[]>([]);
  detail = signal<TenantDetail | null>(null);
  options = signal<TenantOptions | null>(null);
  loading = signal(true);
  loadError = signal('');
  /** Waiting changes, one per application and branch (changeKey). */
  changes = signal<Record<string, AppChange>>({});
  /** The company's branches (MainDB 75: each has its own plans); null until read or when they cannot be read. */
  branches = signal<TenantBranch[] | null>(null);
  /** The branch whose plans are shown; null = the head office. */
  at = signal<number | null>(null);
  step = signal<'edit' | 'review'>('edit');
  reason = signal('');
  saving = signal(false);
  error = signal('');
  /** Put on plans: a tenant without plans gets a plan for every application it uses. */
  putting = signal(false);
  /** The ⋯ menu that is open (module id). */
  menuFor = signal<number | null>(null);
  private savedAny = false;

  /** On plans: the plans decide, the tick is closed. */
  readonly managed = computed(() =>
    (this.detail()?.company.billingState ?? this.tenant().billingState ?? this.modules()[0]?.billingState) === 'Managed');

  readonly openSubs = computed(() => (this.detail()?.subscriptions ?? []).filter(s => s.state !== 'Cancelled'));
  private moduleOf = (moduleId: number) => this.modules().find(m => m.moduleId === moduleId);

  // ── branches (MainDB 75) ─────────────────────────────────────────
  readonly headOffice = computed(() => headOfficeOf(this.detail()?.company.headOfficeLocationId, this.branches()));
  /** The branch chips (on plans, with more than one branch): name and how many applications each has. */
  readonly branchChips = computed(() => {
    if (!this.managed()) return [];
    const groups = plansByBranch(this.branches(), this.openSubs(), this.headOffice());
    return groups.length > 1 ? groups.map(g => ({ locationId: g.locationId, name: g.name, count: g.subs.length, isHead: g.isHead })) : [];
  });
  readonly multiBranch = computed(() => this.branchChips().length > 1);
  /** The branch shown (the head office when none is picked). */
  readonly atLocation = computed(() => this.at() ?? this.headOffice());
  readonly atName = computed(() => this.branchChips().find(b => b.locationId === this.atLocation())?.name ?? '');
  /** The open plans of the branch shown (all of them while the branches are not known). */
  readonly hereSubs = computed(() => {
    if (!this.multiBranch()) return this.openSubs();
    const ho = this.headOffice();
    return this.openSubs().filter(s => branchOfSub(s, ho) === this.atLocation());
  });
  /** Waiting changes per branch chip. */
  pendingAt(locationId: number | null): number {
    const stored = storedLocation(locationId, this.headOffice());
    return this.changeList().filter(c => (c.locationId ?? null) === stored).length;
  }
  pickBranch(locationId: number | null): void { if (!this.saving()) { this.menuFor.set(null); this.at.set(locationId); } }
  /** Where a new change applies: the branch shown. */
  private here(): AtBranch {
    if (!this.multiBranch()) return {};
    return { locationId: storedLocation(this.atLocation(), this.headOffice()), branch: this.atName() };
  }
  private key(moduleId: number): string { return changeKey(moduleId, this.multiBranch() ? storedLocation(this.atLocation(), this.headOffice()) : null); }

  /** On plans: the applications it has (at the branch shown), with the plan of each. */
  readonly inUse = computed(() => this.hereSubs().map(s => ({ sub: s, module: this.moduleOf(s.moduleId) })));
  /** On plans: released applications it does not have (at the branch shown). */
  readonly addable = computed(() => {
    const has = new Set(this.hereSubs().map(s => s.moduleId));
    return this.modules().filter(m => m.isReleased !== false && !has.has(m.moduleId));
  });
  /** No plans: every application that can be ticked (released, or on and so can be switched off). */
  readonly tickRows = computed(() => this.modules().filter(m => m.isReleased !== false || m.isEnabled));
  /** Coming soon, not had: one line. */
  readonly soon = computed(() => {
    const has = new Set(this.openSubs().map(s => s.moduleId));
    return this.modules().filter(m => m.isReleased === false && !m.isEnabled && !has.has(m.moduleId)).map(m => m.moduleName);
  });

  /** Put on plans: the applications it uses, and any that already have an open plan. */
  readonly putRows = computed(() => {
    const has = new Set(this.openSubs().map(s => s.moduleId));
    return this.modules().filter(m => m.isEnabled || has.has(m.moduleId));
  });
  /** Put on plans: released applications it does not use, to add with a plan. */
  readonly putAddable = computed(() => {
    const has = new Set(this.openSubs().map(s => s.moduleId));
    return this.modules().filter(m => m.isReleased !== false && !m.isEnabled && !has.has(m.moduleId));
  });

  readonly changeList = computed(() => Object.values(this.changes()));
  readonly changeCount = computed(() => this.changeList().length);
  /** Put on plans: how many applications get a plan. */
  readonly planCount = computed(() => this.changeList().filter(c => c.kind === 'add').length);
  readonly reasonNeeded = computed(() => this.putting() || needsReason(this.changeList()));

  ngOnInit(): void { this.load(); }

  load(): void {
    const id = this.tenant().companyId;
    this.loading.set(true);
    this.loadError.set('');
    let pending = 3;
    const done = () => { if (--pending === 0) this.loading.set(false); };
    this.platform.getCompanyModules(id).subscribe({
      next: res => { if (res.success) this.modules.set(res.data ?? []); else this.loadError.set(res.message || 'Could not load the applications.'); done(); },
      error: err => { this.loadError.set(apiMessage(err, 'Could not load the applications.')); done(); },
    });
    this.api.tenant(id).subscribe({
      next: res => { if (res.success) this.detail.set(res.data ?? null); else this.loadError.set(res.message || 'Could not load the tenant.'); done(); },
      error: err => { this.loadError.set(apiMessage(err, 'Could not load the tenant.')); done(); },
    });
    // the branches live in the company database: read them (no chips when they cannot be read)
    this.api.tenantBranches(id).subscribe({
      next: res => this.branches.set(res.success ? res.data ?? [] : null),
      error: () => this.branches.set(null),
    });
    if (this.options()) { done(); return; }
    this.api.tenantOptions().subscribe({
      next: res => { if (res.success) this.options.set(res.data ?? null); done(); },
      error: () => done(),
    });
  }

  // ── display ──────────────────────────────────────────────────────

  private plans(): CataloguePlan[] { return this.options()?.plans ?? []; }
  plansOf(moduleId: number): CataloguePlan[] { return this.plans().filter(p => p.moduleId === moduleId && p.isActive !== false); }
  plan(planId: number): CataloguePlan | undefined { return this.plans().find(p => p.planId === planId); }
  planName = (planId: number) => this.plan(planId)?.planName ?? '';
  tiers(moduleId: number) { return tierChoices(this.plans(), moduleId); }
  tierName(tierId: number | undefined): string { return tierLabel(tierId); }
  readonly planLabel = planOptionLabel;
  readonly onlyFree = onlyFreePlans;
  date = (d: string | null) => isoDate(d) ? new Date(isoDate(d) + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '';
  change(moduleId: number): AppChange | undefined { return this.changes()[this.key(moduleId)]; }
  private changeOf<K extends AppChange['kind']>(moduleId: number, kind: K): Extract<AppChange, { kind: K }> | undefined {
    const c = this.changes()[this.key(moduleId)];
    return c?.kind === kind ? c as Extract<AppChange, { kind: K }> : undefined;
  }
  addOf(moduleId: number) { return this.changeOf(moduleId, 'add'); }
  tierOf(moduleId: number) { return this.changeOf(moduleId, 'tier'); }
  extendOf(moduleId: number) { return this.changeOf(moduleId, 'extend'); }
  switchOf(moduleId: number) { return this.changeOf(moduleId, 'switch'); }
  offOf(moduleId: number) { return this.changeOf(moduleId, 'off'); }
  openSubOf(moduleId: number): TenantSubscription | undefined { return this.openSubs().find(s => s.moduleId === moduleId); }
  text(c: AppChange): string { return changeText(c, this.planName, this.date); }
  /** add / remove / change: the colour of the mark in the review list. */
  signKind(c: AppChange): 'add' | 'remove' | 'change' {
    return c.kind === 'add' || (c.kind === 'switch' && c.on) ? 'add' : c.kind === 'remove' || c.kind === 'switch' || c.kind === 'off' ? 'remove' : 'change';
  }
  sign(c: AppChange): string { const k = this.signKind(c); return k === 'add' ? '+' : k === 'remove' ? '−' : '→'; }
  canExtendSub(s: TenantSubscription): boolean { return ['Trial', 'Active', 'Grace'].includes(s.state); }
  users(n: number | undefined): string { const v = n ?? 0; return `${v} ${v === 1 ? 'user' : 'users'}`; }

  /** The plan a row shows: the waiting tier change, else the plan it is on. */
  shownPlanId(s: TenantSubscription): number {
    const c = this.change(s.moduleId);
    return c?.kind === 'tier' ? c.planId : s.planId;
  }
  shownTierId(s: TenantSubscription): number { return this.plan(this.shownPlanId(s))?.tierId ?? 0; }

  /** "Paid · yearly · to 31 Mar 2027", "Trial · to 26 Dec 2026", "Free". */
  runs(s: TenantSubscription): string {
    const c = this.change(s.moduleId);
    const end = c?.kind === 'extend' ? c.newEndsOn : endsOn(s);
    const parts = [stateLabel(s.state)];
    if (s.state === 'Active' && s.billingCycle) parts.push(BILLING_CYCLES.find(x => x.key === s.billingCycle)?.label.toLowerCase() ?? s.billingCycle);
    if (end) parts.push('to ' + this.date(end));
    return parts.join(' · ');
  }
  tone(s: TenantSubscription): 'on' | 'trial' | 'grey' { return s.state === 'Active' ? 'on' : s.state === 'Free' ? 'grey' : 'trial'; }

  ticked(m: CompanyModule): boolean {
    const c = this.change(m.moduleId);
    return c?.kind === 'switch' ? c.on : m.isEnabled;
  }

  // ── changes ──────────────────────────────────────────────────────

  private put(c: AppChange | null, moduleId: number): void { this.putKey(c, this.key(moduleId)); }

  private putKey(c: AppChange | null, key: string): void {
    this.error.set('');
    this.changes.update(all => {
      const next = { ...all };
      if (c) next[key] = c; else delete next[key];
      return next;
    });
  }

  pickTier(s: TenantSubscription, planId: number): void {
    if (!this.canChange() || this.saving()) return;
    const current = this.change(s.moduleId);
    if (current && current.kind !== 'tier') return;
    this.put(planId === s.planId ? null : { kind: 'tier', moduleId: s.moduleId, moduleName: s.moduleName, sub: s, planId, ...this.here() }, s.moduleId);
  }

  add(m: CompanyModule): void {
    if (!this.canChange() || this.saving()) return;
    this.put({ ...newAddChange(m.moduleId, m.moduleName, this.plans(), this.today), ...this.here() }, m.moduleId);
  }

  setAdd(moduleId: number, patch: { planId?: number; mode?: SubscriptionMode; billingCycle?: BillingCycle; endsOn?: string }): void {
    const c = this.change(moduleId);
    if (c?.kind !== 'add') return;
    const next = { ...c, ...patch };
    if (patch.planId !== undefined) {
      const plan = this.plan(Number(patch.planId));
      next.planId = Number(patch.planId);
      if (plan?.isFree) next.mode = 'Free';
      else if (next.mode === 'Free') next.mode = 'Trial';
      next.endsOn = addEnds(next.mode, next.billingCycle, plan, this.today);
    } else if (patch.mode !== undefined || patch.billingCycle !== undefined) {
      next.endsOn = addEnds(next.mode, next.billingCycle, this.plan(next.planId), this.today);
    }
    this.put(next, moduleId);
  }

  isFree(planId: number): boolean { return !!this.plan(planId)?.isFree; }

  openMenu(moduleId: number): void { this.menuFor.set(this.menuFor() === moduleId ? null : moduleId); }

  extend(s: TenantSubscription): void {
    this.menuFor.set(null);
    if (!this.canExtend() || this.saving()) return;
    const current = endsOn(s);
    const from = current && current >= this.today ? current : this.today;
    this.put({ kind: 'extend', moduleId: s.moduleId, moduleName: s.moduleName, sub: s, newEndsOn: addDays(from, s.state === 'Trial' ? 7 : 30), ...this.here() }, s.moduleId);
  }

  setExtend(moduleId: number, newEndsOn: string): void {
    const c = this.change(moduleId);
    if (c?.kind === 'extend') this.put({ ...c, newEndsOn }, moduleId);
  }

  takeAway(s: TenantSubscription): void {
    this.menuFor.set(null);
    if (!this.canChange() || this.saving()) return;
    this.put({ kind: 'remove', moduleId: s.moduleId, moduleName: s.moduleName, sub: s, userCount: this.moduleOf(s.moduleId)?.userCount ?? 0, ...this.here() }, s.moduleId);
  }

  tick(m: CompanyModule, event: Event): void {
    const box = event.target as HTMLInputElement;
    if (!this.canSwitch() || this.saving() || (m.isReleased === false && !m.isEnabled && box.checked)) { box.checked = this.ticked(m); return; }
    this.put(box.checked === m.isEnabled ? null
      : { kind: 'switch', moduleId: m.moduleId, moduleName: m.moduleName, moduleKey: m.moduleKey, on: box.checked, userCount: m.userCount }, m.moduleId);
  }

  undo(moduleId: number): void { if (!this.saving()) this.put(null, moduleId); }

  // ── put on plans ─────────────────────────────────────────────────

  /** Opens Put on plans: every application it uses starts on its Free plan (ticked changes are dropped). */
  async startPut(): Promise<void> {
    if (!this.canChange() || this.saving() || this.managed()) return;
    if (this.changeCount() && !(await this.ask.confirm('Drop the ticked changes and put the tenant on plans?'))) return;
    this.changes.set(putOnPlansStart(this.modules(), this.openSubs(), this.plans(), this.today));
    this.error.set('');
    this.putting.set(true);
  }

  backToTicks(): void {
    if (this.saving()) return;
    this.changes.set({});
    this.error.set('');
    this.putting.set(false);
  }

  switchOffInstead(m: CompanyModule): void {
    if (!this.saving()) this.put({ kind: 'off', moduleId: m.moduleId, moduleName: m.moduleName, userCount: m.userCount }, m.moduleId);
  }

  /** Back from Switch off to a plan (its Free plan, else its default trial). */
  givePlan(m: CompanyModule): void {
    if (this.saving()) return;
    const c = putOnPlansStart([{ ...m, isEnabled: true }], [], this.plans(), this.today)[m.moduleId];
    if (c?.kind === 'add') this.put(c, m.moduleId);
  }
  discard(): void { if (!this.saving()) { this.changes.set({}); this.error.set(''); } }

  // ── review and save ──────────────────────────────────────────────

  /** The first problem of the waiting changes (the same checks as the API). */
  problem(): string | null {
    const reason = this.reason().trim();
    if (this.putting()) {
      const p = putOnPlansProblem(this.modules(), this.openSubs(), this.changes());
      if (p) return p;
    }
    for (const c of this.changeList()) {
      if (c.kind === 'add') {
        const p = subscriptionProblem(addBody(c, reason), this.today);
        if (p) return `${c.moduleName}: ${p}`;
      } else if (c.kind === 'tier') {
        const plan = this.plan(c.planId);
        if (!plan) return `${c.moduleName}: choose the plan.`;
      } else if (c.kind === 'extend') {
        const p = extendProblem({ newEndsOn: c.newEndsOn, reason: reason || 'x' }, endsOn(c.sub), c.sub.state === 'Grace', this.today);
        if (p) return `${c.moduleName}: ${p}`;
      }
    }
    if (this.reasonNeeded() && !reason) return this.putting() ? 'Give the reason (it goes to the tenant\'s timeline).' : 'Give the reason (needed to take away or extend).';
    if (reason.length > 400) return 'The reason is up to 400 characters.';
    return null;
  }

  review(): void {
    if (!this.changeCount()) return;
    const p = this.problem();
    if (p && !p.startsWith('Give the reason')) { this.error.set(p); return; }
    this.error.set('');
    this.step.set('review');
  }

  back(): void { if (!this.saving()) { this.step.set('edit'); this.error.set(''); } }

  async save(): Promise<void> {
    if (this.saving() || !this.changeCount()) return;
    const p = this.problem();
    if (p) { this.error.set(p); return; }
    this.error.set('');
    const reason = this.reason().trim();
    const companyId = this.tenant().companyId;
    this.saving.set(true);
    if (this.putting()) { await this.savePut(companyId, reason); return; }
    let saved = 0;
    for (const [key, c] of Object.entries(this.changes())) {
      const result = c.kind === 'switch'
        ? await this.plain(this.platform.setCompanyModule(companyId, c.moduleKey, c.on))
        : await this.withCode(this.call(c, companyId, reason));
      if (result !== true) {
        this.saving.set(false);
        if (result !== null) this.error.set(`${c.moduleName}: ${result}` + (saved ? ` (${saved} saved before it.)` : ''));
        if (saved) { this.savedAny = true; this.afterSave(); }
        return;
      }
      saved++;
      this.putKey(null, key);
    }
    this.saving.set(false);
    this.savedAny = true;
    this.toasts.flash(saved === 1 ? '1 change saved.' : `${saved} changes saved.`);
    this.afterSave();
    this.step.set('edit');
    this.reason.set('');
  }

  /** Put on plans: one save, all plans or none. */
  private async savePut(companyId: number, reason: string): Promise<void> {
    const body = putOnPlansBody(this.changeList(), reason);
    const result = await this.withCode(() => this.api.putOnPlans(companyId, body));
    this.saving.set(false);
    if (result !== true) { if (result !== null) this.error.set(result); return; }
    this.changes.set({});
    this.putting.set(false);
    this.savedAny = true;
    this.toasts.flash(`${this.tenant().companyName} is on plans now.`);
    this.step.set('edit');
    this.reason.set('');
    this.afterSave();
  }

  private afterSave(): void { this.load(); }

  private call(c: Exclude<AppChange, { kind: 'switch' }>, companyId: number, reason: string): () => Observable<ApiResult<number>> {
    switch (c.kind) {
      case 'tier': return () => this.api.setSubscription(companyId, tierChangeBody(c.sub, this.plan(c.planId)!, this.today, reason));
      case 'add': return () => this.api.setSubscription(companyId, addBody(c, reason));
      case 'extend': return () => this.api.extendSubscription(companyId, { subscriptionId: c.sub.subscriptionId, newEndsOn: c.newEndsOn, reason, rowVer: c.sub.rowVer });
      case 'remove': return () => this.api.cancelSubscription(companyId, { subscriptionId: c.sub.subscriptionId, reason, rowVer: c.sub.rowVer });
      case 'off': throw new Error('Switch off is saved only with Put on plans.');
    }
  }

  /** true = saved, a message = refused, null = the code was not given (nothing said). */
  private async withCode<T>(call: () => Observable<ApiResult<T>>, retry = true): Promise<true | string | null> {
    if (!(await this.stepUp.ensure())) return null;
    try {
      const res = await firstValueFrom(call());
      return res.success ? true : (res.message || 'Could not save.');
    } catch (err) {
      if (retry && needsStepUp(err)) { this.stepUp.expired(); return this.withCode(call, false); }
      return apiMessage(err, 'Could not save.');
    }
  }

  private async plain(call: Observable<{ success: boolean; message?: string }>): Promise<true | string> {
    try {
      const res = await firstValueFrom(call);
      return res.success ? true : (res.message || 'Could not save.');
    } catch (err) {
      return apiMessage(err, 'Could not save.');
    }
  }

  async close(): Promise<void> {
    if (this.saving()) return;
    if (this.changeCount() && !(await this.ask.confirm('Close without saving the changes?'))) return;
    this.closed.emit(this.savedAny);
  }
}
