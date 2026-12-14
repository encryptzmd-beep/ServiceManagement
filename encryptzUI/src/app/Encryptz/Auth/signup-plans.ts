import { NewCompanyForm, validateNewCompany } from './company-creation';

// Choosing the applications and their plans while creating a business (MainDB 84, SignupChoosePlans).

export type BillingCycle = 'Monthly' | 'Quarterly' | 'HalfYearly' | 'Yearly';

export interface SignupPrice { billingCycle: BillingCycle; price: number; gstPercent: number; trialEndsOn: string; }
export interface SignupPlan {
  planId: number; moduleId: number; planName: string; isFree: boolean; showAds: boolean;
  includedUsers: number; graceDays: number; trialDays: number; points: string[]; prices: SignupPrice[];
}
export interface SignupApplication {
  moduleId: number; moduleKey: string; moduleName: string; description: string | null; icon: string | null; plans: SignupPlan[];
}
/** What is sent for one chosen application; the price is what the customer saw (a changed price is refused). */
export interface SignupProduct { moduleId: number; planId: number; billingCycle: BillingCycle | null; price: number | null; }

export const CYCLES: { key: BillingCycle; label: string; per: string }[] = [
  { key: 'Monthly', label: 'Monthly', per: 'month' },
  { key: 'Quarterly', label: 'Quarterly', per: 'quarter' },
  { key: 'HalfYearly', label: 'Half-yearly', per: 'half year' },
  { key: 'Yearly', label: 'Yearly', per: 'year' },
];
export const cycleOf = (key: BillingCycle) => CYCLES.find(c => c.key === key)!;

/** ₹4,999 or ₹499.50. */
export function rupees(value: number): string {
  const n = Number(value) || 0;
  return '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });
}

export function priceOf(plan: SignupPlan, cycle: BillingCycle): SignupPrice | null {
  return plan.prices.find(p => p.billingCycle === cycle) ?? null;
}

/** The Free plan can always be chosen, a paid one only with a price for the cycle. */
export function canChoose(plan: SignupPlan, cycle: BillingCycle): boolean {
  return plan.isFree || !!priceOf(plan, cycle);
}

/** "Free", "Free, or from ₹499 a month" or "From ₹499 a month". */
export function fromText(app: SignupApplication): string {
  const free = app.plans.some(p => p.isFree);
  for (const c of CYCLES) {
    const prices = app.plans.map(p => priceOf(p, c.key)?.price).filter((v): v is number => v !== undefined);
    if (prices.length === 0) continue;
    const from = `from ${rupees(Math.min(...prices))} a ${c.per}`;
    return free ? `Free, or ${from}` : from.charAt(0).toUpperCase() + from.slice(1);
  }
  return 'Free';
}

/** The billing cycles the paid plans of these applications are sold in. */
export function cyclesOf(apps: SignupApplication[]): typeof CYCLES {
  return CYCLES.filter(c => apps.some(a => a.plans.some(p => !!priceOf(p, c.key))));
}

/** The plan of an application that has only one. Nothing else is chosen for the customer. */
export function onlyPlan(app: SignupApplication): SignupPlan | null {
  return app.plans.length === 1 ? app.plans[0] : null;
}

/** "28 Dec 2026". */
export function dayText(day: string | null | undefined): string {
  if (!day) return '';
  const d = new Date(day.slice(0, 10) + 'T00:00:00');
  return isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

const andList = (names: string[]) => names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];

/** What happens after the trial when the customer does not go on. */
export function afterTrialText(paid: { app: SignupApplication; plan: SignupPlan }[]): string {
  const groups = new Map<number, string[]>();
  for (const p of paid) {
    if (!p.app.plans.some(x => x.isFree)) continue;
    groups.set(p.plan.graceDays, [...(groups.get(p.plan.graceDays) ?? []), p.app.moduleName]);
  }
  return [...groups].map(([days, names]) => {
    const when = days === 0 ? 'the day after the trial' : `${days} ${days === 1 ? 'day' : 'days'} after the trial`;
    return `If you do not continue, ${andList(names)} ${names.length === 1 ? 'moves to its Free plan' : 'move to their Free plans'} ${when}.`;
  }).join(' ');
}

/** The older messages say "company"; the customer's steps say "business". */
export function inBusinessWords(text: string): string {
  return text.replace(/companies/g, 'businesses').replace(/company/g, 'business').replace(/Company/g, 'Business');
}

/** '' when the details can be sent: address, city and phone are required here. */
export function validateBusiness(form: NewCompanyForm): string {
  const problem = validateNewCompany(form);
  if (problem) return inBusinessWords(problem);
  if (!form.address.trim()) return 'Enter the address';
  if (!form.city.trim()) return 'Enter the city';
  if (!form.phoneNumber.trim()) return 'Enter the phone number';
  if (form.phoneNumber.replace(/\D/g, '').length < 6) return 'Check the phone number';
  return '';
}
