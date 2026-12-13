import type { SupportQueueRow, TenantProfileMember } from '../platform-api';

/** The tabs of the tenant page, in the order shown. */
export type TenantTab = 'overview' | 'subs' | 'users' | 'branches' | 'tickets' | 'db' | 'payments' | 'history';

export const TENANT_TABS: { key: TenantTab; label: string }[] = [
  { key: 'overview', label: 'Overview' },
  { key: 'subs', label: 'Subscriptions' },
  { key: 'users', label: 'Users and contacts' },
  { key: 'branches', label: 'Branches' },
  { key: 'tickets', label: 'Support tickets' },
  { key: 'db', label: 'Database and server' },
  { key: 'payments', label: 'Payments' },
  { key: 'history', label: 'History' },
];

/** The tabs this person may open: Support tickets needs support.tickets. */
export function tabsFor(canTickets: boolean): { key: TenantTab; label: string }[] {
  return TENANT_TABS.filter(t => t.key !== 'tickets' || canTickets);
}

/** A tab from the address (?tab=), or Overview when it is unknown or not allowed. */
export function tabFrom(value: string | null, canTickets: boolean): TenantTab {
  return tabsFor(canTickets).find(t => t.key === value)?.key ?? 'overview';
}

const isAdmin = (m: TenantProfileMember) => ['Admin', 'CompanyAdmin'].includes(m.roleInCompany.trim());

/** The main contacts: who created the company and the active administrators (at most 4). */
export function contactsOf(members: TenantProfileMember[]): TenantProfileMember[] {
  return members.filter(m => m.isActive && (m.isCreator || isAdmin(m)))
    .sort((a, b) => Number(b.isCreator) - Number(a.isCreator)).slice(0, 4);
}

/** Members whose name, e-mail, mobile or Individual ID holds the words. */
export function filterMembers(members: TenantProfileMember[], search: string): TenantProfileMember[] {
  const q = search.trim().toLowerCase();
  if (!q) return members;
  return members.filter(m => [m.fullName, m.email, m.mobileNumber, m.individualId].some(v => (v ?? '').toLowerCase().includes(q)));
}

/** Open or waiting on the customer. */
export function isOpenTicket(t: SupportQueueRow): boolean { return t.status === 'Open' || t.status === 'WaitingOnCustomer'; }

/** status: '' all, 'active' open or waiting, or one status; search: subject or number. */
export function filterTickets(rows: SupportQueueRow[], status: string, search: string): SupportQueueRow[] {
  const q = search.trim().toLowerCase();
  return rows.filter(t => (!status || (status === 'active' ? isOpenTicket(t) : t.status === status))
    && (!q || t.subject.toLowerCase().includes(q) || t.ticketNo.toLowerCase().includes(q)));
}

/** "today 09:12", "yesterday", "08 Dec 2026": a time sent in India time, seen from today (India). */
export function whenText(value: string | null, today: string): string {
  if (!value) return '—';
  const day = value.slice(0, 10);
  if (day === today) return `today ${value.slice(11, 16)}`;
  const y = new Date(today + 'T00:00:00Z'); y.setUTCDate(y.getUTCDate() - 1);
  if (day === y.toISOString().slice(0, 10)) return 'yesterday';
  const d = new Date(day + 'T00:00:00Z');
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** Two letters for a person's badge. */
export function initialsOf(name: string): string {
  return (name || '').split(/[\s@.]+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('') || '?';
}
