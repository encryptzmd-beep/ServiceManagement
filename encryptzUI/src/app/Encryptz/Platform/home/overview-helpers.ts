import { DashboardTile, PlatformOverview } from '../platform-api';

/** What a card or a figure opens: the list behind it. */
export type OverviewList =
  | { kind: 'tile'; tile: DashboardTile; title: string }
  | { kind: 'risk'; title: string }
  | { kind: 'users'; title: string }
  | { kind: 'tickets'; filter: 'new' | 'unassigned' | 'open'; title: string }
  | { kind: 'payments'; title: string };

export type Tone = 'crit' | 'warn' | 'ok';

export interface AttentionCard {
  key: string; count: number; label: string; hint: string; tone: Tone; action: string; list: OverviewList; urgent?: number;
}

/**
 * The "Needs attention" cards a user may see, in the order of the mock. A card at 0 turns grey
 * ('ok') and stays; a card of a block without its permission is left out.
 */
export function attentionCards(o: PlatformOverview): AttentionCard[] {
  const cards: AttentionCard[] = [];
  const tone = (n: number, t: Tone): Tone => (n > 0 ? t : 'ok');
  const s = o.support, t = o.tenants;
  if (s) {
    cards.push({ key: 'new', count: s.new, label: 'New tickets', hint: s.new ? 'Not read yet' : 'All read', tone: tone(s.new, 'crit'),
      action: 'Open', urgent: s.urgentNew, list: { kind: 'tickets', filter: 'new', title: 'New tickets' } });
    cards.push({ key: 'unassigned', count: s.unassigned, label: 'Tickets unassigned', hint: 'Open, nobody on them', tone: tone(s.unassigned, 'crit'),
      action: 'Assign', list: { kind: 'tickets', filter: 'unassigned', title: 'Tickets nobody is on' } });
  }
  if (t) {
    cards.push({ key: 'grace', count: t.inGrace, label: 'Subscriptions expired', hint: 'In grace days, pay or drop', tone: tone(t.inGrace, 'crit'),
      action: 'View', list: { kind: 'tile', tile: 'InGrace', title: 'Subscriptions in grace days' } });
    cards.push({ key: 'exp30', count: t.expiring30, label: 'Expiring in 30 days', hint: 'Renewal due', tone: tone(t.expiring30, 'warn'),
      action: 'View', list: { kind: 'tile', tile: 'Expiring30', title: 'Subscriptions expiring in 30 days' } });
    cards.push({ key: 'trials', count: t.trialsEnding, label: 'Trials ending in 7 days', hint: 'Talk to them before it ends', tone: tone(t.trialsEnding, 'warn'),
      action: 'View', list: { kind: 'tile', tile: 'TrialsEnding', title: 'Trials ending in 7 days' } });
    cards.push({ key: 'upgrades', count: t.upgradeRequests, label: 'Upgrade requests', hint: 'Waiting for a reply', tone: tone(t.upgradeRequests, 'warn'),
      action: 'Reply', list: { kind: 'tile', tile: 'UpgradeRequests', title: 'Upgrade requests' } });
    cards.push({ key: 'risk', count: t.atRisk, label: 'Tenants at risk', hint: 'Use dropped or inactive 14 days', tone: tone(t.atRisk, 'warn'),
      action: 'View', list: { kind: 'risk', title: 'Tenants at risk' } });
    cards.push({ key: 'failed', count: t.provisionFailed, label: 'Set-up failed', hint: t.provisionFailed ? 'Database not ready' : 'All databases ready',
      tone: tone(t.provisionFailed, 'crit'), action: 'View', list: { kind: 'tile', tile: 'ProvisionFailed', title: 'Set-up failed' } });
  }
  return cards;
}

export interface Kpi { key: string; label: string; value: string; delta: string; up: boolean | null; good: boolean; note: string; spark: number[]; list: OverviewList; }

/** Change from the earlier figure: "▲ 12%" or "▼ 3" (whole numbers when `percent` is false). */
export function change(now: number, before: number, percent: boolean): { text: string; up: boolean | null } {
  if (now === before) return { text: 'no change', up: null };
  const up = now > before;
  const arrow = up ? '▲' : '▼';
  if (!percent) return { text: `${arrow} ${Math.abs(now - before)}`, up };
  if (before === 0) return { text: `${arrow} new`, up };
  return { text: `${arrow} ${Math.round(Math.abs(now - before) * 100 / before)}%`, up };
}

/** Indian money, short: ₹950, ₹12.5 K, ₹3.42 L, ₹1.20 Cr. */
export function money(n: number): string {
  const a = Math.abs(n), sign = n < 0 ? '-' : '';
  if (a >= 1e7) return `${sign}₹${(a / 1e7).toFixed(2)} Cr`;
  if (a >= 1e5) return `${sign}₹${(a / 1e5).toFixed(2)} L`;
  if (a >= 1e3) return `${sign}₹${(a / 1e3).toFixed(1)} K`;
  return `${sign}₹${Math.round(a)}`;
}

export function whole(n: number): string { return Math.round(n).toLocaleString('en-IN'); }

/** The key figures a user may see. Each opens a list. */
export function kpis(o: PlatformOverview): Kpi[] {
  const out: Kpi[] = [];
  const t = o.tenants, m = o.money, s = o.support;
  if (t) {
    out.push({ key: 'active', label: 'Active tenants', value: whole(t.activeTenants), delta: t.newThisMonth ? `▲ ${t.newThisMonth}` : '',
      up: t.newThisMonth ? true : null, good: true, note: t.newThisMonth ? 'new this month' : 'none new this month',
      spark: cumulative(t.activeTenants, t.newByMonth.map(x => x.tenants)), list: { kind: 'tile', tile: 'ActiveTenants', title: 'Active tenants' } });
  }
  if (m) {
    const c = change(m.receivedThisMonth, m.receivedLastMonth, true);
    out.push({ key: 'money', label: 'Received this month', value: money(m.receivedThisMonth), delta: c.up === null ? '' : c.text, up: c.up,
      good: c.up !== false, note: c.up === null ? 'same as last month' : 'on last month', spark: m.byMonth.map(x => x.amount),
      list: { kind: 'payments', title: 'Payments this month' } });
  }
  if (t) {
    out.push({ key: 'trials', label: 'Trials running', value: whole(t.trialsRunning), delta: t.trialsEnding ? `${t.trialsEnding}` : '', up: null, good: true,
      note: t.trialsEnding ? 'end in 7 days' : 'none end this week', spark: [], list: { kind: 'tile', tile: 'TrialsRunning', title: 'Trials running' } });
  }
  if (s) {
    const c = change(s.opened7, s.openedBefore7, false);
    out.push({ key: 'tickets', label: 'Open tickets', value: whole(s.open), delta: c.up === null ? '' : c.text, up: c.up,
      good: c.up !== true, note: c.up === null ? 'opened as many as last week' : 'opened on last week', spark: s.byWeek.map(x => x.opened),
      list: { kind: 'tickets', filter: 'open', title: 'Open tickets' } });
  }
  if (t) {
    const c = change(t.activeUsers7, t.activeUsersBefore7, true);
    out.push({ key: 'users', label: 'Active users, 7 days', value: whole(t.activeUsers7), delta: c.up === null ? '' : c.text, up: c.up,
      good: c.up !== false, note: c.up === null ? 'same as the week before' : 'on the week before', spark: [],
      list: { kind: 'users', title: 'Tenants by active users, 7 days' } });
  }
  return out;
}

/** Tenants at the end of each month, counted back from today's total and the new ones per month. */
export function cumulative(total: number, newPerMonth: number[]): number[] {
  const out: number[] = [];
  let n = total;
  for (let i = newPerMonth.length - 1; i >= 0; i--) { out.unshift(n); n -= newPerMonth[i]; }
  return out;
}

/** A polyline for a small trend: points across `w` × `h`, the lowest value at the bottom. */
export function sparkPoints(values: number[], w = 160, h = 28): string {
  if (values.length < 2) return '';
  const min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  return values.map((v, i) => `${round(i * w / (values.length - 1))},${round(h - 3 - (v - min) * (h - 6) / span)}`).join(' ');
}

/** A tidy top for an axis: 1, 2, 2.5 or 5 times a power of ten, at least the largest value. */
export function niceMax(max: number): number {
  if (max <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(max)));
  for (const f of [1, 2, 2.5, 5, 10]) if (f * p >= max) return f * p;
  return 10 * p;
}

/** An axis of `parts` equal steps from 0, each step 1, 2, 2.5 or 5 times a power of ten (whole steps for counts). */
export function axis(max: number, parts = 3, whole = false): { max: number; step: number } {
  let step = niceMax(Math.max(max, 0) / parts);
  if (whole) step = Math.max(1, Math.ceil(step));
  return { max: step * parts, step };
}

export interface Bar { x: number; y: number; w: number; h: number; label: string; value: number; text: string; last: boolean; }

/** Bars for a column chart in a `width` × `height` plot area (baseline at `height`). */
export function bars(values: { label: string; value: number; text: string }[], width: number, height: number, gap = 10, top?: number): { bars: Bar[]; max: number } {
  const max = top ?? niceMax(Math.max(0, ...values.map(v => v.value)));
  const n = values.length || 1;
  const w = (width - gap * (n - 1)) / n;
  return {
    max,
    bars: values.map((v, i) => {
      const h = round(v.value * height / max);
      return { x: round(i * (w + gap)), y: round(height - h), w: round(w), h, label: v.label, value: v.value, text: v.text, last: i === values.length - 1 };
    }),
  };
}

/** A bar with a rounded top (4px) and a flat base, as an SVG path. */
export function barPath(b: Bar, r = 4): string {
  if (b.h <= 0) return '';
  const rr = Math.min(r, b.h, b.w / 2);
  return `M${b.x} ${b.y + b.h}V${b.y + rr}a${rr} ${rr} 0 0 1 ${rr}-${rr}h${round(b.w - 2 * rr)}a${rr} ${rr} 0 0 1 ${rr} ${rr}V${b.y + b.h}z`;
}

/** Points of a line over `width` × `height` on a 0..max scale. */
export function linePoints(values: number[], width: number, height: number, max: number): { x: number; y: number; v: number }[] {
  const n = values.length;
  return values.map((v, i) => ({ x: round(n < 2 ? width / 2 : i * width / (n - 1)), y: round(height - v * height / max), v }));
}

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-12-01T00:00:00" → "Dec". */
export function monthLabel(iso: string): string { return MONTHS[Number(iso.slice(5, 7)) - 1] ?? ''; }

/** "2026-11-16T00:00:00" → "16 Nov". */
export function dayLabel(iso: string): string { return `${Number(iso.slice(8, 10))} ${monthLabel(iso)}`; }

/** The order and colours of the tenant states (the most serious last, in red). */
export const STATES: { key: 'Paid' | 'Trial' | 'Grace' | 'Free' | 'Suspended'; label: string; color: string }[] = [
  { key: 'Paid', label: 'Paid', color: '#1b4a7a' },
  { key: 'Trial', label: 'Trial', color: '#6f93bd' },
  { key: 'Grace', label: 'In grace', color: '#d98a00' },
  { key: 'Free', label: 'Free', color: '#b7c3d3' },
  { key: 'Suspended', label: 'Suspended', color: '#d42b2b' },
];

/** Whole days from `today` to `date` (negative = past). */
export function daysFrom(today: string, date: string | null): number | null {
  if (!date) return null;
  const a = Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10));
  const b = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10));
  return Math.round((b - a) / 86400000);
}

function round(n: number): number { return Math.round(n * 10) / 10; }

/** The word before the date of a row in a tenant list: when it ends, or when it was asked. */
export function pillPrefix(tile: DashboardTile, state: string): string {
  switch (tile) {
    case 'InGrace': return 'Grace till';
    case 'TrialsEnding': case 'TrialsRunning': return 'Trial ends';
    case 'Expiring30': case 'DueThisMonth': return 'Ends';
    case 'UpgradeRequests': return 'Asked';
    case 'ActiveTenants': case 'NewThisMonth': return state === 'Active' ? 'Since' : '';
    case 'Suspended': return 'Since';
    default: return '';
  }
}
