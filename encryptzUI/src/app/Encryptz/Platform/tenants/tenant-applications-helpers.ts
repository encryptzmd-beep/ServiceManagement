import { BillingCycle, CataloguePlan, DEFAULT_TIERS, PutOnPlans, SetSubscription, SubscriptionMode, TenantSubscription } from '../platform-api';
import { addDays, cycleEnd, endsOn } from './tenant-helpers';

/** One application of a tenant as the Tenants list shows it (MainDB 70: 'Name~Tier~State|…'). */
export interface AppChip { name: string; tier: string; state: string; }

export function parseApplications(text: string | null | undefined): AppChip[] {
  if (!text) return [];
  return text.split('|').filter(Boolean).map(part => {
    const [name = '', tier = '', state = ''] = part.split('~');
    return { name: name.trim(), tier: tier.trim(), state: state.trim() };
  }).filter(a => a.name);
}

/** "CRM · Basic", "Sales · Standard trial", "Job Consultancy · free (Enterprise menus)", "Operations · not billed". */
export function chipLabel(a: AppChip): string {
  if (a.state === 'NotBilled') return `${a.name} · not billed`;
  const tier = a.tier || 'plan';
  if (a.state === 'Trial') return `${a.name} · ${tier} trial`;
  if (a.state === 'Grace') return `${a.name} · ${tier}, grace days`;
  if (a.state === 'Free') return a.tier ? `${a.name} · free (${a.tier} menus)` : `${a.name} · free`;
  return `${a.name} · ${tier}`;
}

/** Colour of a chip: trial and grace stand out, an application without a plan is grey. */
export function chipTone(a: AppChip): 'app' | 'trial' | 'grey' {
  return a.state === 'Trial' || a.state === 'Grace' ? 'trial' : a.state === 'NotBilled' ? 'grey' : 'app';
}

/** The tiers an application has active plans in, lowest first, with the plan each tier button picks. */
export function tierChoices(plans: CataloguePlan[], moduleId: number): { tierId: number; tierName: string; plan: CataloguePlan }[] {
  const mine = plans.filter(p => p.moduleId === moduleId && p.isActive !== false);
  return DEFAULT_TIERS
    .map(t => {
      const inTier = mine.filter(p => p.tierId === t.tierId).sort((a, b) => Number(a.isFree) - Number(b.isFree) || a.sortOrder - b.sortOrder);
      return inTier.length ? { tierId: t.tierId, tierName: t.tierName, plan: inTier[0] } : null;
    })
    .filter((x): x is { tierId: number; tierName: string; plan: CataloguePlan } => x !== null);
}

/** Where a change applies (MainDB 75): the branch's id (null = the Head Office plan) and its name for the review list. */
export interface AtBranch { locationId?: number | null; branch?: string; }

/** A change waiting in the Applications popup (one per application and branch). */
export type AppChange = AtBranch & (
  | { kind: 'tier'; moduleId: number; moduleName: string; sub: TenantSubscription; planId: number }
  | { kind: 'add'; moduleId: number; moduleName: string; planId: number; mode: SubscriptionMode; billingCycle: BillingCycle; endsOn: string | null }
  | { kind: 'extend'; moduleId: number; moduleName: string; sub: TenantSubscription; newEndsOn: string }
  | { kind: 'remove'; moduleId: number; moduleName: string; sub: TenantSubscription; userCount: number }
  | { kind: 'switch'; moduleId: number; moduleName: string; moduleKey: string; on: boolean; userCount: number }
  /** Put on plans: an application it uses that gets no plan. */
  | { kind: 'off'; moduleId: number; moduleName: string; userCount: number });

/** The key of a waiting change: the application, and the branch when it is not the head office. */
export function changeKey(moduleId: number, locationId: number | null | undefined): string {
  return locationId ? `${locationId}:${moduleId}` : String(moduleId);
}

/** How a subscription runs now, as the plan form names it. */
export function modeOf(sub: Pick<TenantSubscription, 'state'>): SubscriptionMode {
  return sub.state === 'Free' ? 'Free' : sub.state === 'Trial' ? 'Trial' : 'Paid';
}

/**
 * The plan form for a tier change: the new plan, the subscription otherwise as it is (trial stays a
 * trial to the same day, paid keeps its cycle and end). A free plan has no end; leaving a free plan
 * starts the new plan's trial.
 */
export function tierChangeBody(sub: TenantSubscription, plan: CataloguePlan, today: string, reason: string): SetSubscription {
  let mode: SubscriptionMode = modeOf(sub);
  let ends: string | null = endsOn(sub);
  if (plan.isFree) { mode = 'Free'; ends = null; }
  else if (mode === 'Free') { mode = 'Trial'; ends = addDays(today, plan.trialDays || 14); }
  else if (!ends || ends <= today) ends = mode === 'Paid' ? cycleEnd(today, (sub.billingCycle as BillingCycle) || 'Yearly') : addDays(today, plan.trialDays || 14);
  return {
    moduleId: sub.moduleId, planId: plan.planId, mode,
    billingCycle: mode === 'Paid' ? ((sub.billingCycle as BillingCycle) || 'Yearly') : null,
    endsOn: mode === 'Free' ? null : ends, reason, rowVer: sub.rowVer, locationId: sub.locationId ?? null,
  };
}

/** The plan form for a new application. */
export function addBody(c: Extract<AppChange, { kind: 'add' }>, reason: string): SetSubscription {
  return {
    moduleId: c.moduleId, planId: c.planId, mode: c.mode,
    billingCycle: c.mode === 'Paid' ? c.billingCycle : null, endsOn: c.mode === 'Free' ? null : c.endsOn, reason, rowVer: null,
    locationId: c.locationId ?? null,
  };
}

/** A new application starts on its default trial plan (else the first paid plan), for the plan's trial days. */
export function newAddChange(moduleId: number, moduleName: string, plans: CataloguePlan[], today: string): Extract<AppChange, { kind: 'add' }> {
  const mine = plans.filter(p => p.moduleId === moduleId && p.isActive !== false);
  const plan = mine.find(p => p.isDefaultTrial) ?? mine.find(p => !p.isFree) ?? mine[0];
  const mode: SubscriptionMode = plan?.isFree ? 'Free' : 'Trial';
  return { kind: 'add', moduleId, moduleName, planId: plan?.planId ?? 0, mode, billingCycle: 'Yearly',
           endsOn: mode === 'Free' ? null : addDays(today, plan?.trialDays || 14) };
}

/** The end date that fits a new mode or cycle of an added application. */
export function addEnds(mode: SubscriptionMode, cycle: BillingCycle, plan: CataloguePlan | undefined, today: string): string | null {
  return mode === 'Free' ? null : mode === 'Paid' ? cycleEnd(today, cycle) : addDays(today, plan?.trialDays || 14);
}

/** The line of the review list. */
export function changeText(c: AppChange, planName: (planId: number) => string, date: (d: string | null) => string): string {
  return (c.branch ? `${c.branch} · ` : '') + changeLine(c, planName, date);
}

function changeLine(c: AppChange, planName: (planId: number) => string, date: (d: string | null) => string): string {
  switch (c.kind) {
    case 'tier': return `${c.moduleName}: ${c.sub.planName} → ${planName(c.planId)}. The new plan's screens and limits apply at once.`;
    case 'add': return `${c.moduleName}: ${planName(c.planId)}, ` +
      (c.mode === 'Free' ? 'no charge.' : c.mode === 'Trial' ? `trial until ${date(c.endsOn)}. Not billed during the trial.` : `paid ${c.billingCycle.toLowerCase()} until ${date(c.endsOn)}.`);
    case 'extend': return `${c.moduleName}: extended to ${date(c.newEndsOn)}.`;
    case 'remove': return `${c.moduleName}: taken away. ${c.userCount} ${c.userCount === 1 ? 'user loses' : 'users lose'} it; the plan is cancelled.`;
    case 'off': return `${c.moduleName}: switched off, no plan. ${c.userCount} ${c.userCount === 1 ? 'user loses' : 'users lose'} it.`;
    case 'switch': return c.on ? `${c.moduleName}: switched on (not billed).`
      : `${c.moduleName}: switched off. ${c.userCount} ${c.userCount === 1 ? 'user loses' : 'users lose'} it until it is switched on again.`;
  }
}

/** A reason is needed when an application is taken away or extended (the API asks for it). */
export function needsReason(changes: AppChange[]): boolean {
  return changes.some(c => c.kind === 'remove' || c.kind === 'extend');
}

/** An application as Put on plans needs it. */
export interface PutModule { moduleId: number; moduleName: string; isEnabled: boolean; userCount: number; }

/**
 * Put on plans starts with a plan for every application the tenant uses and has no plan for: its Free
 * plan (the same menus as today, nothing changes for its users), else its default trial plan. One
 * with no plan in the catalogue can only be switched off. One that already has an open plan keeps it.
 */
export function putOnPlansStart(modules: PutModule[], openSubs: Pick<TenantSubscription, 'moduleId'>[], plans: CataloguePlan[], today: string): Record<string, AppChange> {
  const has = new Set(openSubs.map(s => s.moduleId));
  const out: Record<string, AppChange> = {};
  for (const m of modules) {
    if (!m.isEnabled || has.has(m.moduleId)) continue;
    const mine = plans.filter(p => p.moduleId === m.moduleId && p.isActive !== false);
    const free = mine.find(p => p.isFree);
    if (free) out[m.moduleId] = { kind: 'add', moduleId: m.moduleId, moduleName: m.moduleName, planId: free.planId, mode: 'Free', billingCycle: 'Yearly', endsOn: null };
    else if (mine.length) out[m.moduleId] = newAddChange(m.moduleId, m.moduleName, plans, today);
    else out[m.moduleId] = { kind: 'off', moduleId: m.moduleId, moduleName: m.moduleName, userCount: m.userCount };
  }
  return out;
}

/** The one save of Put on plans. */
export function putOnPlansBody(changes: AppChange[], reason: string): PutOnPlans {
  return {
    plans: changes.filter((c): c is Extract<AppChange, { kind: 'add' }> => c.kind === 'add').map(c => addBody(c, reason)),
    switchOff: changes.filter(c => c.kind === 'off').map(c => c.moduleId),
    reason,
  };
}

/** What still stops Put on plans: an application it uses with neither a plan nor Switch off, or no plan at all. */
export function putOnPlansProblem(modules: PutModule[], openSubs: Pick<TenantSubscription, 'moduleId'>[], changes: Record<string, AppChange>): string | null {
  const has = new Set(openSubs.map(s => s.moduleId));
  const missing = modules.filter(m => m.isEnabled && !has.has(m.moduleId) && !changes[m.moduleId]).map(m => m.moduleName);
  if (missing.length) return `Choose a plan or Switch off for: ${missing.join(', ')}.`;
  if (!Object.values(changes).some(c => c.kind === 'add')) return 'Choose a plan for at least one application.';
  return null;
}
