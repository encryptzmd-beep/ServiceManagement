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

/** How the client reached the team when the team wrote the ticket down (MainDB 78): "phone", "e-mail"... */
export function channelText(channel: string | null | undefined): string {
  return channel === 'Email' ? 'e-mail' : channel === 'WhatsApp' ? 'WhatsApp' : channel === 'Other' ? 'another way' : 'phone';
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

/** One line of the ticket history, in words: who (bold), what happened, an optional quoted note. */
export interface HistoryLine { icon: string; tone: 'navy' | 'red' | 'amber' | 'green' | 'grey'; who: string; text: string; note: string | null; }

/** Notes the database writes itself (not typed by a person). */
const SYSTEM_NOTES = ['reply sent', 'took it by replying', 'when the ticket was written down'];

export function historyLine(h: {
  kind: string; actorName: string | null; fromValue: string | null; toValue: string | null;
  fromName: string | null; toName: string | null; note: string | null; files: number;
}): HistoryLine {
  const who = h.actorName ?? '';
  const st = (v: string | null) => supportStatusLabel(v ?? '');
  const typed = h.note && !SYSTEM_NOTES.includes(h.note) ? h.note : null;
  const shots = h.files ? `, ${h.files} screenshot${h.files === 1 ? '' : 's'}` : '';
  switch (h.kind) {
    case 'Raised': {
      const extra = ` (${[h.toValue, shots.slice(2)].filter(Boolean).join(', ')})`;
      const detail = h.toValue || shots ? extra : '';
      // MainDB 78: written down by the team (fromName, fromValue = the channel), or a call back (note)
      if (h.fromName) return { icon: 'add', tone: 'green', who: h.fromName, text: `wrote it down for ${who || 'the client'} (by ${channelText(h.fromValue)})${detail}`, note: null };
      if (h.note) return { icon: 'call', tone: 'amber', who, text: `asked for a call back${detail}`, note: h.note };
      return { icon: 'add', tone: 'green', who, text: `raised the ticket${detail}`, note: null };
    }
    case 'Called': return { icon: 'call', tone: 'green', who, text: `called the client${h.toValue ? ` on ${h.toValue}` : ''}`, note: null };
    case 'Reply': return { icon: 'mail', tone: 'navy', who, text: `replied to the customer${shots ? ` (${shots.slice(2)})` : ''}`, note: null };
    case 'Note': return { icon: 'edit_note', tone: 'amber', who, text: 'added an internal note', note: null };
    case 'CustomerReply': return { icon: 'reply', tone: 'navy', who, text: `replied${shots ? ` (${shots.slice(2)})` : ''}`, note: null };
    case 'Reopened': return { icon: 'replay', tone: 'navy', who, text: `replied, so the ticket is Open again (was ${st(h.fromValue)})`, note: null };
    case 'CustomerClosed': return { icon: 'task_alt', tone: 'green', who, text: 'closed it as solved', note: null };
    case 'AutoClosed': return { icon: 'schedule', tone: 'grey', who: 'Closed automatically', text: 'after 7 days resolved', note: null };
    case 'Status':
      return { icon: 'swap_horiz', tone: h.toValue === 'Resolved' || h.toValue === 'Closed' ? 'green' : h.toValue === 'WaitingOnCustomer' ? 'amber' : 'navy',
               who, text: `changed the status: ${st(h.fromValue)} → ${st(h.toValue)}${h.note === 'reply sent' ? ' (reply sent)' : ''}`, note: null };
    case 'Priority':
      return { icon: 'flag', tone: h.toValue === 'Urgent' ? 'red' : h.toValue === 'High' ? 'amber' : 'grey', who,
               text: `changed the priority: ${h.fromValue ?? 'Normal'} → ${h.toValue ?? 'Normal'}`, note: null };
    case 'Assigned': {
      if (h.note === 'took it by replying') return { icon: 'person', tone: 'navy', who, text: 'took it by replying', note: null };
      const text = !h.toValue ? `put it back in the queue${h.fromName ? ` (was ${h.fromName})` : ''}`
        : h.toName === who && !h.fromValue ? 'took it'
        : h.fromName ? `handed it from ${h.fromName} to ${h.toName ?? 'someone'}` : `assigned it to ${h.toName ?? 'someone'}`;
      return { icon: 'person_add', tone: 'navy', who, text, note: typed };
    }
    default: return { icon: 'info', tone: 'grey', who, text: h.kind, note: typed };
  }
}

/** The people of the hand-over panel whose name, e-mail or role holds every word typed. */
export function matchAssignees<T extends { fullName: string; email?: string | null; role?: string }>(people: T[], search: string): T[] {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return people;
  return people.filter(p => {
    const text = `${p.fullName} ${p.email ?? ''} ${p.role ?? ''}`.toLowerCase();
    return words.every(w => text.includes(w));
  });
}
