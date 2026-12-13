import { TenantHealthRow } from '../platform-api';
import { ago, riskLabel, trend } from './usage-helpers';

// Tenant health list (redesign 2026-12-13): the tabs, the four figures and the words of a row, kept apart for tests.

/** What the list shows: the three tabs, and the figures that also filter it. */
export type HealthView = 'AtRisk' | 'Never' | 'All' | 'Week' | 'NoActivity' | 'Falling';

export const HEALTH_TABS: { value: HealthView; label: string }[] = [
  { value: 'AtRisk', label: 'At risk' },
  { value: 'Never', label: 'Never used' },
  { value: 'All', label: 'All' },
];

/** Whether a tenant belongs to a view. */
export function inHealthView(r: TenantHealthRow, view: HealthView): boolean {
  switch (view) {
    case 'AtRisk': return r.risk !== null;
    case 'Never': return !r.lastActivityAt;
    case 'Week': return r.sessions7 > 0;
    case 'NoActivity': return r.risk === 'NoActivity';
    case 'Falling': return r.risk === 'Falling';
    default: return true;
  }
}

export interface HealthFigures { all: number; week: number; noActivity: number; falling: number; atRisk: number; never: number; }

export function healthFigures(rows: TenantHealthRow[]): HealthFigures {
  const n = (v: HealthView) => rows.filter(r => inHealthView(r, v)).length;
  return { all: rows.length, week: n('Week'), noActivity: n('NoActivity'), falling: n('Falling'), atRisk: n('AtRisk'), never: n('Never') };
}

/** "12 Dec 2026" from an India time string. */
export function shortDate(v: string | null | undefined): string {
  if (!v) return '';
  const d = new Date(v.slice(0, 10) + 'T00:00:00');
  return isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** The two lines of the Last activity column: "Yesterday" / "21:24", or "Never" / "joined 15 Jul 2026". */
export function lastActivity(r: TenantHealthRow, today: string): { main: string; sub: string; never: boolean } {
  if (!r.lastActivityAt) return { main: 'Never', sub: r.createdAt ? `joined ${shortDate(r.createdAt)}` : '', never: true };
  const words = ago(r.lastActivityAt, today);
  const time = r.lastActivityAt.slice(11, 16);
  const old = !['today', 'yesterday'].includes(words);
  return { main: words[0].toUpperCase() + words.slice(1), sub: old ? `${shortDate(r.lastActivityAt)}${time ? ', ' + time : ''}` : time, never: false };
}

/** "1 user · 2 sessions". */
export function weekText(r: TenantHealthRow): string {
  return `${r.activeUsers7} user${r.activeUsers7 === 1 ? '' : 's'} · ${r.sessions7} session${r.sessions7 === 1 ? '' : 's'}`;
}

/** The trend chip: text and tone (up, down, new), or null when there is nothing to compare. */
export function trendChip(r: TenantHealthRow): { text: string; tone: 'up' | 'down' | 'new' | 'flat' } | null {
  const t = trend(r);
  if (!t) return null;
  return { text: t, tone: t === 'new' ? 'new' : t.startsWith('+') ? 'up' : t.startsWith('−') ? 'down' : 'flat' };
}

/** The health pill: at risk (red or amber), not started, active this week, or quiet. */
export function healthPill(r: TenantHealthRow): { text: string; tone: 'bad' | 'warn' | 'new' | 'ok' | 'quiet' } {
  if (r.risk) return { text: riskLabel(r.risk), tone: r.risk === 'NoActivity' ? 'bad' : 'warn' };
  if (!r.lastActivityAt) return { text: 'Not started', tone: 'new' };
  return r.sessions7 > 0 ? { text: 'Active', tone: 'ok' } : { text: 'Quiet this week', tone: 'quiet' };
}
