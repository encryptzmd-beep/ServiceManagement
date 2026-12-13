import { PlatformNotification } from '../platform-api';

/** The round icon of a support notification: its Material icon and colour class. */
export function notifyIcon(kind: PlatformNotification['kind'], title = ''): { icon: string; tone: 'n' | 'r' | 'g' } {
  if (kind === 'NewTicket' && title.startsWith('Call back')) return { icon: 'call', tone: 'r' };   // MainDB 78
  switch (kind) {
    case 'CustomerReply': return { icon: 'reply', tone: 'r' };
    case 'HandedOver': return { icon: 'arrow_forward', tone: 'n' };
    case 'Resolved': return { icon: 'check', tone: 'g' };
    default: return { icon: 'add', tone: 'n' };
  }
}

/**
 * How long ago a notification came, in plain words: "Just now", "5 min ago", "2 h ago",
 * "Yesterday", or the date. Both times are India time as the database writes them.
 */
export function timeAgo(when: string | Date, now: Date = new Date()): string {
  const at = typeof when === 'string' ? new Date(when) : when;
  if (isNaN(at.getTime())) return '';
  const minutes = Math.floor((now.getTime() - at.getTime()) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24 && at.getDate() === now.getDate()) return `${hours} h ago`;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (at.getFullYear() === yesterday.getFullYear() && at.getMonth() === yesterday.getMonth() && at.getDate() === yesterday.getDate()) {
    return 'Yesterday';
  }
  return at.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}
