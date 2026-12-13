/** Support tickets in the console (MainDB 54): the words and the order shown. */
export const SUPPORT_STATUSES = ['Open', 'WaitingOnCustomer', 'Resolved', 'Closed'] as const;
export const SUPPORT_PRIORITIES = ['Normal', 'High', 'Urgent'] as const;

/** The words of a status for the team. */
export function supportStatusLabel(status: string): string {
  return status === 'WaitingOnCustomer' ? 'Waiting on customer' : status;
}

/** "3 h ago", "2 d ago": how long since a time given in India time (as the API sends it). */
export function sinceText(value: string | null, now: Date = new Date()): string {
  if (!value) return '';
  const india = new Date(now.getTime() + (330 + now.getTimezoneOffset()) * 60_000);
  const minutes = Math.max(0, Math.round((india.getTime() - new Date(value).getTime()) / 60_000));
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h ago`;
  return `${Math.round(minutes / 1440)} d ago`;
}

/** The screenshots a team member picked: up to 3 PNG or JPEG pictures of up to 2 MB. */
export { supportFilesProblem } from '../../Services/company-support-service';

/** Up to two capital letters of a name for the round avatar: "Platform Administrator" → "PA". */
export function nameInitials(name: string | null | undefined): string {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
  return words.slice(0, 2).map(w => w[0]!.toUpperCase()).join('');
}

/** The four figures above the queue; each one picks its tab or filter when clicked. */
export interface QueueTile { key: 'Active' | 'Me' | 'None' | 'WaitingOnCustomer'; value: number; label: string; hint: string; tone: 'navy' | 'red' | 'amber'; }

export function queueTiles(c: { open: number; waitingOnCustomer: number; unassigned: number; mine: number } | null | undefined): QueueTile[] {
  const n = c ?? { open: 0, waitingOnCustomer: 0, unassigned: 0, mine: 0 };
  return [
    { key: 'Active', value: n.open + n.waitingOnCustomer, label: 'Active', hint: 'Open or waiting', tone: 'navy' },
    { key: 'Me', value: n.mine, label: 'Mine', hint: 'Assigned to me', tone: 'navy' },
    { key: 'None', value: n.unassigned, label: "Nobody's", hint: 'Not assigned yet', tone: n.unassigned ? 'red' : 'navy' },
    { key: 'WaitingOnCustomer', value: n.waitingOnCustomer, label: 'Waiting on customer', hint: 'The reply is with them', tone: 'amber' },
  ];
}
