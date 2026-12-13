import { SupportTicketRow } from '../../Services/company-support-service';

/** The tabs of the Help list. Closed also holds the solved (Resolved) requests. */
export type HelpTab = 'Active' | 'Waiting' | 'Closed' | 'All';

export const HELP_TABS: { key: HelpTab; label: string }[] = [
  { key: 'Active', label: 'Active' },
  { key: 'Waiting', label: 'Waiting on you' },
  { key: 'Closed', label: 'Closed' },
  { key: 'All', label: 'All' },
];

/** True when the request belongs on the tab. */
export function inHelpTab(r: SupportTicketRow, tab: HelpTab): boolean {
  switch (tab) {
    case 'Active': return r.status === 'Open' || r.status === 'WaitingOnCustomer';
    case 'Waiting': return r.status === 'WaitingOnCustomer';
    case 'Closed': return r.status === 'Resolved' || r.status === 'Closed';
    default: return true;
  }
}

/** The requests on the tab whose number, subject, product, person or last message has the words. */
export function helpRows(rows: SupportTicketRow[], tab: HelpTab, search: string): SupportTicketRow[] {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter(r => {
    if (!inHelpTab(r, tab)) return false;
    if (!words.length) return true;
    const text = [r.ticketNo, r.subject, r.moduleName, r.raisedByName, r.lastBody].filter(Boolean).join(' ').toLowerCase();
    return words.every(w => text.includes(w));
  });
}

/** How many requests each tab holds. */
export function helpCounts(rows: SupportTicketRow[]): Record<HelpTab, number> {
  const c: Record<HelpTab, number> = { Active: 0, Waiting: 0, Closed: 0, All: rows.length };
  for (const r of rows) {
    if (inHelpTab(r, 'Active')) c.Active++;
    if (inHelpTab(r, 'Waiting')) c.Waiting++;
    if (inHelpTab(r, 'Closed')) c.Closed++;
  }
  return c;
}

/** The tab to open with: Active while something is open, otherwise All. */
export function firstHelpTab(rows: SupportTicketRow[]): HelpTab {
  return rows.some(r => inHelpTab(r, 'Active')) ? 'Active' : 'All';
}

/** Who wrote the last message, as the list shows it: "You", or the name. */
export function lastAuthor(r: SupportTicketRow): string {
  if (!r.lastBody) return '';
  if (r.lastIsMine) return 'You';
  return r.lastAuthorName || (r.lastAuthorKind === 'Platform' ? 'Encryptz support' : '');
}

/** The first name of the person, for the greeting; empty when unknown. */
export function firstName(fullName: string | null | undefined): string {
  return (fullName ?? '').trim().split(/\s+/)[0] ?? '';
}

/** "just now", "10 min ago", "2 h ago", "yesterday", "3 days ago", then the date. */
export function agoText(iso: string, now: Date = new Date()): string {
  const at = new Date(iso);
  if (isNaN(at.getTime())) return '';
  const min = Math.floor((now.getTime() - at.getTime()) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24);
  if (d === 1) return 'yesterday';
  if (d < 7) return `${d} days ago`;
  return at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: at.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}
