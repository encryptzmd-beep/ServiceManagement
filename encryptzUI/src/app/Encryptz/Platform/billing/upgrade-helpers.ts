import { UpgradeRequest, UpgradeStatus } from '../platform-api';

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
  return [r.companyName, r.companyCode, r.partnerName, r.requestedByName, r.requestedByEmail, wantedText(r), r.note]
    .some(v => (v ?? '').toLowerCase().includes(q));
}
