import { Observable } from 'rxjs';
import {
  BillingCycle, CreateTenant, SaveFeatureFlag, SetLicenses, SetSubscription, SubscriptionState, TenantSubscription,
  apiMessage, needsStepUp,
} from '../platform-api';
import { ApiResult } from '../platform-session';
import { buyerProblem } from '../../components/shared/pay/pay-helpers';
import { PlatformStepUpService } from '../platform-step-up';

/** The last day of a subscription's current state: trial end, period end or grace end. */
export function endsOn(s: Pick<TenantSubscription, 'state' | 'trialEndsOn' | 'periodEndsOn' | 'graceEndsOn'>): string | null {
  const day = s.state === 'Trial' ? s.trialEndsOn : s.state === 'Active' ? s.periodEndsOn : s.state === 'Grace' ? s.graceEndsOn : null;
  return day ? day.slice(0, 10) : null;
}

/** Whole days from today to the day (negative when past). */
export function daysLeft(day: string | null, today: string): number | null {
  if (!day) return null;
  return Math.round((Date.parse(day.slice(0, 10) + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000);
}

const STATE_LABEL: Record<SubscriptionState, string> = {
  Trial: 'Trial', Active: 'Paid', Grace: 'Grace days', Free: 'Free', Cancelled: 'Cancelled',
};
export function stateLabel(state: SubscriptionState): string { return STATE_LABEL[state] ?? state; }

/** "3 of 5", or "3 (no limit)" for a company that is not limited. */
export function usersLabel(used: number, licensed: number | null): string {
  return licensed === null ? `${used} (no limit)` : `${used} of ${licensed}`;
}

/** yyyy-mm-dd plus whole days (calendar, no time zone). */
export function addDays(day: string, days: number): string {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const CYCLE_MONTHS: Record<BillingCycle, number> = { Monthly: 1, Quarterly: 3, HalfYearly: 6, Yearly: 12 };

/** The last day of one billing cycle that starts on the day (1 Jan monthly → 31 Jan). */
export function cycleEnd(start: string, cycle: BillingCycle): string {
  const d = new Date(start + 'T00:00:00Z');
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + CYCLE_MONTHS[cycle]);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return addDays(d.toISOString().slice(0, 10), -1);
}

/** The check of the plan form, as the API makes it. */
export function subscriptionProblem(s: SetSubscription, today: string): string | null {
  if (!s.moduleId || !s.planId) return 'Choose the application and the plan.';
  if (s.mode === 'Free') return null;
  if (!s.endsOn || s.endsOn <= today) return 'The end date must be after today.';
  if (s.mode === 'Paid' && !s.billingCycle) return 'Choose the billing cycle.';
  if (s.mode === 'Trial' && (daysLeft(s.endsOn, today) ?? 0) > 365) return 'A trial cannot be longer than a year.';
  if (s.reason.length > 400) return 'The reason is up to 400 characters.';
  return null;
}

export function licensesProblem(l: SetLicenses, today: string): string | null {
  const branches = l.purchasedBranches ?? 0;
  if (!Number.isInteger(l.purchasedUsers) || l.purchasedUsers < 0) return 'Give the number of extra users (0 or more).';
  if (!Number.isInteger(branches) || branches < 0) return 'Give the number of extra branches (0 or more).';
  if ((l.purchasedUsers > 0 || branches > 0) && (!l.validUntil || l.validUntil < today)) return 'Extra users and branches need a valid-until date, today or later.';
  return null;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE = /^[A-Z0-9_-]{2,50}$/;

/** The check of the payment step (MainDB 85), as the API makes it; null when fine. */
export function createPaymentProblem(t: CreateTenant, today: string): string | null {
  const p = t.payment;
  if (!p || p.way === 'None') return null;
  if (t.products.some(x => x.mode !== 'Free' && !x.billingCycle)) return 'Choose the billing of each paid plan.';
  if (p.way === 'Link') return EMAIL.test(p.email.trim()) ? null : 'Give the e-mail the payment link goes to.';
  if (!p.paidOn || p.paidOn > today) return 'The payment date cannot be in the future.';
  if (p.mode !== 'Cash' && !p.reference.trim()) return 'Give the reference (UTR, cheque number).';
  return buyerProblem(p.buyer) || null;
}

/** The check of each step of the Create Tenant wizard: the first problem, with its step (0-based). */
export function createTenantProblem(t: CreateTenant, today: string): { step: number; message: string } | null {
  if (!t.companyName.trim()) return { step: 0, message: 'Give the company name.' };
  if (!CODE.test(t.companyCode.trim().toUpperCase())) return { step: 0, message: 'The company code needs 2 to 50 letters, digits, - or _.' };
  if (!t.partnerId) return { step: 1, message: 'Choose the partner.' };
  if (!EMAIL.test(t.ownerEmail.trim())) return { step: 2, message: "Give the owner's e-mail." };
  if (t.products.length === 0) return { step: 3, message: 'Choose at least one application.' };
  for (const p of t.products) {
    if (!p.planId) return { step: 3, message: 'Choose a plan for each application.' };
    if (p.mode !== 'Free' && (!p.endsOn || p.endsOn <= today)) return { step: 3, message: 'Each trial or paid period needs an end date after today.' };
    if (p.mode === 'Paid' && !p.billingCycle) return { step: 3, message: 'Choose the billing cycle of each paid application.' };
  }
  if (!Number.isInteger(t.purchasedUsers) || t.purchasedUsers < 0) return { step: 4, message: 'Give the number of extra users (0 or more).' };
  if (t.purchasedUsers > 0 && (!t.licenseValidUntil || t.licenseValidUntil < today))
    return { step: 4, message: 'Extra users need a valid-until date, today or later.' };
  const payment = createPaymentProblem(t, today);
  if (payment) return { step: 6, message: payment };
  return null;
}

const FLAG_KEY = /^[A-Za-z0-9_.]{2,60}$/;
export function flagProblem(f: SaveFeatureFlag): string | null {
  if (!FLAG_KEY.test(f.flagKey.trim())) return 'The key needs 2 to 60 letters, digits, . or _.';
  if (!f.name.trim()) return 'Give the name.';
  if (f.description.length > 400) return 'The description is up to 400 characters.';
  return null;
}

/** A key for one Create Tenant request (the same key twice creates one tenant). */
export function newRequestKey(): string {
  return crypto.randomUUID();
}

/**
 * Sends a change that needs the e-mailed code: asks for the code when there is no fresh one, and
 * once more when the server says it ran out meanwhile.
 */
/** The checks of the delete form: the typed code must be the tenant's code (any case), and a reason. */
export function deleteProblem(f: { confirmCode: string; reason: string }, companyCode: string): string | null {
  if (!f.confirmCode.trim()) return 'Type the company code to confirm.';
  if (f.confirmCode.trim().toUpperCase() !== companyCode.trim().toUpperCase()) return 'The code does not match. Type ' + companyCode + '.';
  if (!f.reason.trim()) return 'Give the reason.';
  return null;
}

const DELETE_STEPS: Record<string, string> = {
  Queued: 'Waiting to start', Backup: 'Taking the backup', Verify: 'Checking the backup', Drop: 'Removing the database', Done: 'Done',
};

export function deleteStepLabel(step: string | null): string { return step ? DELETE_STEPS[step] ?? step : ''; }

/** 1536 → '1.5 KB'; null → ''. */
export function backupSize(bytes: number | null): string {
  if (bytes === null || bytes === undefined) return '';
  const units = ['bytes', 'KB', 'MB', 'GB', 'TB'];
  let v = bytes, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return i === 0 ? v + ' bytes' : v.toFixed(1).replace(/\.0$/, '') + ' ' + units[i];
}

export async function sendWithCode<T>(stepUp: PlatformStepUpService, call: () => Observable<ApiResult<T>>,
                                      on: { ok: (res: ApiResult<T>) => void; fail: (message: string) => void; busy: (b: boolean) => void },
                                      ask = true): Promise<void> {
  if (ask && !(await stepUp.ensure())) return;
  on.busy(true);
  call().subscribe({
    next: res => {
      on.busy(false);
      if (!res.success) { on.fail(res.message || 'Could not save.'); return; }
      on.ok(res);
    },
    error: async err => {
      on.busy(false);
      if (ask && needsStepUp(err)) {
        stepUp.expired();
        if (await stepUp.ensure()) await sendWithCode(stepUp, call, on, false);
        return;
      }
      on.fail(apiMessage(err, 'Could not save.'));
    },
  });
}
