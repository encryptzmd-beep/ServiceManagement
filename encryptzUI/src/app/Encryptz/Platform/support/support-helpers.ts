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
