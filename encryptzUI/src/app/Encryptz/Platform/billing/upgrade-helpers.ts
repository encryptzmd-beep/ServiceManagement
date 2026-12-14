import { TenantDetail, UpgradeRequest, UpgradeStatus } from '../platform-api';

// Upgrade requests list (redesign 2026-12-13): the tabs, search and the words of a row, kept apart for tests.

export type UpgradeTab = UpgradeStatus | 'All';

export const UPGRADE_TABS: { value: UpgradeTab; label: string }[] = [
  { value: 'Open', label: 'Open' },
  { value: 'Done', label: 'Done' },
  { value: 'Declined', label: 'Declined' },
  { value: 'All', label: 'All' },
];

/** An open request older than this many days shows in red. */
export const LATE_DAYS = 3;

/** "2 more users" or "CRM: Pro". */
export function wantedText(r: Pick<UpgradeRequest, 'kind' | 'wantedUsers' | 'moduleName' | 'wantedPlanName'>): string {
  return r.kind === 'Users'
    ? `${r.wantedUsers} more ${r.wantedUsers === 1 ? 'user' : 'users'}`
    : `${r.moduleName ?? 'Application'}: ${r.wantedPlanName ?? 'another plan'}`;
}

/** Whole days from an India time string to today (never below 0). */
export function daysSince(v: string | null | undefined, today: string): number {
  if (!v) return 0;
  const d = Math.round((Date.parse(today.slice(0, 10)) - Date.parse(v.slice(0, 10))) / 86_400_000);
  return isNaN(d) ? 0 : Math.max(0, d);
}

/** "13 Dec 2026". */
export function dayText(v: string | null | undefined): string {
  if (!v) return '';
  const d = new Date(v.slice(0, 10) + 'T00:00:00');
  return isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** "13 Dec 2026 · today", "9 Dec 2026 · 4 days ago" (the age only while the request is open). */
export function askedText(r: Pick<UpgradeRequest, 'requestedAt' | 'status'>, today: string): string {
  const date = dayText(r.requestedAt);
  if (r.status !== 'Open') return date;
  const n = daysSince(r.requestedAt, today);
  return `${date} · ${n === 0 ? 'today' : n === 1 ? 'yesterday' : `${n} days ago`}`;
}

/** "waiting 4 days" for an open request, and whether it is late. */
export function waiting(r: Pick<UpgradeRequest, 'requestedAt' | 'status'>, today: string): { text: string; late: boolean } | null {
  if (r.status !== 'Open') return null;
  const n = daysSince(r.requestedAt, today);
  return { text: n === 0 ? 'new today' : `waiting ${n} ${n === 1 ? 'day' : 'days'}`, late: n > LATE_DAYS };
}

/** "Yearly, ₹4,999 + GST" for a choice made at sign-up ('' when the request has no price). */
export function priceText(r: Pick<UpgradeRequest, 'billingCycle' | 'price'>): string {
  if (r.price === null || r.price === undefined) return '';
  const n = Number(r.price);
  const price = '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });
  return [r.billingCycle === 'HalfYearly' ? 'Half-yearly' : r.billingCycle, `${price} + GST`].filter(Boolean).join(', ');
}

/** A trial with this many days left, or fewer, shows in red. */
export const TRIAL_LATE_DAYS = 3;

/** "Trial ends 28 Dec 2026 · 14 days left"; null without a running trial. */
export function trialText(r: Pick<UpgradeRequest, 'trialEndsOn' | 'status'>, today: string): { text: string; late: boolean } | null {
  if (r.status !== 'Open' || !r.trialEndsOn) return null;
  const left = Math.round((Date.parse(r.trialEndsOn.slice(0, 10)) - Date.parse(today.slice(0, 10))) / 86_400_000);
  const date = dayText(r.trialEndsOn);
  if (left < 0) return { text: `Trial ended ${date}`, late: true };
  return { text: `Trial ends ${date} · ${left === 0 ? 'today' : `${left} ${left === 1 ? 'day' : 'days'} left`}`, late: left <= TRIAL_LATE_DAYS };
}

/** "14 Dec": a day of the list, without the year. */
const shortDay = (v: string | null | undefined) => dayText(v).replace(/ \d{4}$/, '');

/** The Payment column (MainDB 85): the waiting link, else the trial, else how long the request waits; null once it is closed. */
export function payState(r: UpgradeRequest, today: string): { text: string; tone: '' | 'warn' | 'late' } | null {
  if (r.status !== 'Open') return null;
  if (r.linkState === 'Waiting') return { text: `Link sent ${shortDay(r.linkSentAt)}${r.linkOpenedAt ? ', opened' : ''}`, tone: '' };
  if (r.linkState === 'Expired') return { text: `Link ended ${shortDay(r.linkExpiresAt)}, not paid`, tone: 'warn' };
  const trial = trialText(r, today);
  if (trial) return { text: `Trial ${r.trialEndsOn!.slice(0, 10) < today.slice(0, 10) ? 'ended' : 'ends'} ${shortDay(r.trialEndsOn)}, not paid`, tone: trial.late ? 'late' : 'warn' };
  const w = waiting(r, today)!;
  return { text: w.text[0].toUpperCase() + w.text.slice(1), tone: w.late ? 'late' : '' };
}

/** "Meera Krishnan · 9000041871" under the tenant. */
export const whoText = (r: Pick<UpgradeRequest, 'requestedByName' | 'requestedByMobile' | 'requestedByEmail'>) =>
  [r.requestedByName, r.requestedByMobile || r.requestedByEmail].filter((v, i, a) => v && a.indexOf(v) === i).join(' · ');

/** "5 Dec: Paid by UPI, users added." for a closed request. */
export function closedText(r: Pick<UpgradeRequest, 'closedAt' | 'closeNote' | 'status'>): string {
  if (r.status === 'Open') return '';
  const d = dayText(r.closedAt).replace(/ \d{4}$/, '');
  return [d, r.closeNote].filter(Boolean).join(': ');
}

/** Search on the tenant name and code, who asked and what was asked for. */
export function matchesUpgrade(r: UpgradeRequest, search: string): boolean {
  const q = search.trim().toLowerCase();
  if (!q) return true;
  return [r.companyName, r.companyCode, r.partnerName, r.requestedByName, r.requestedByEmail, r.requestedByMobile, wantedText(r), r.note, r.source === 'SignUp' ? 'sign-up' : '']
    .some(v => (v ?? '').toLowerCase().includes(q));
}

/**
 * What the tenant page opens for a request: the user licences form with the users asked for added,
 * or the plan form of the application on the plan asked for. Passed in the address
 * (?tab=subs&request=…&do=users&users=2 or &do=plan&module=…&plan=…).
 */
export interface UpgradeIntent { request: number; kind: 'Users' | 'Plan'; users: number; moduleId: number; planId: number; }

export function intentParams(r: Pick<UpgradeRequest, 'upgradeRequestId' | 'kind' | 'wantedUsers' | 'moduleId' | 'wantedPlanId'>): Record<string, string | number> {
  return r.kind === 'Users'
    ? { tab: 'subs', request: r.upgradeRequestId, do: 'users', users: r.wantedUsers ?? 0 }
    : { tab: 'subs', request: r.upgradeRequestId, do: 'plan', module: r.moduleId ?? 0, plan: r.wantedPlanId ?? 0 };
}

/** The intent read back from the address; null when it is missing or broken. */
export function readIntent(get: (key: string) => string | null): UpgradeIntent | null {
  const request = Number(get('request'));
  const kind = get('do') === 'users' ? 'Users' : get('do') === 'plan' ? 'Plan' : null;
  if (!request || !kind) return null;
  const users = Number(get('users')) || 0;
  const moduleId = Number(get('module')) || 0;
  const planId = Number(get('plan')) || 0;
  if (kind === 'Users' && users < 1) return null;
  if (kind === 'Plan' && !moduleId) return null;
  return { request, kind, users, moduleId, planId };
}

export interface Compare { now: string; nowSub: string; asked: string; askedSub: string; button: string; }

/**
 * The two boxes of the request panel, now and asked for, and the words of the button that opens the
 * form on the tenant page. Users: in use of licensed, and the licensed users once the request is
 * granted. Plan: the Head Office plan of the application with its state and end, and the plan asked for.
 */
export function compare(r: UpgradeRequest, d: TenantDetail | null): Compare {
  if (r.kind === 'Users') {
    const c = d?.company;
    const want = r.wantedUsers ?? 0;
    if (!c) return { now: '…', nowSub: 'users', asked: `+${want}`, askedSub: 'users', button: 'Change users of this tenant' };
    return c.licensedUsers === null
      ? { now: `${c.usedUsers}`, nowSub: 'users in use · no limit yet', asked: `+${want}`, askedSub: 'extra users', button: 'Change users of this tenant' }
      : { now: `${c.usedUsers} of ${c.licensedUsers}`, nowSub: 'users in use · licensed', asked: `${c.licensedUsers + want}`, askedSub: 'users licensed', button: 'Change users of this tenant' };
  }
  const app = r.moduleName ?? 'Application';
  const subs = (d?.subscriptions ?? []).filter(x => x.moduleId === r.moduleId && x.state !== 'Cancelled');
  const sub = subs.find(x => (x.locationId ?? null) === null) ?? subs[0] ?? null;
  const end = sub ? (sub.state === 'Trial' ? sub.trialEndsOn : sub.state === 'Grace' ? sub.graceEndsOn : sub.periodEndsOn) : null;
  return {
    now: sub ? sub.planName : d ? 'No plan' : '…',
    nowSub: sub ? [sub.state, end ? `ends ${dayText(end)}` : ''].filter(Boolean).join(' · ') : `${app} plan`,
    asked: r.wantedPlanName ?? 'Another plan', askedSub: `${app} plan`, button: `Change the ${app} plan`,
  };
}
