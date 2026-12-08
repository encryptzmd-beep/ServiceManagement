import { TenantHealthRow, TenantRisk, TenantUsageDay } from '../platform-api';

// Tenant health and usage (MainDB 52): the words and the chart geometry, kept apart from the pages for tests.

export const RISK_LABEL: Record<TenantRisk, string> = {
  NoActivity: 'No activity for 14 days',
  Falling: 'Use falling, trial ending',
};

export function riskLabel(risk: TenantRisk | null): string { return risk ? RISK_LABEL[risk] ?? risk : ''; }

/** How long ago, in words, from India time strings: 'today', 'yesterday', '5 days ago', 'never'. */
export function ago(v: string | null | undefined, today: string): string {
  if (!v) return 'never';
  const days = Math.round((Date.parse(today.slice(0, 10)) - Date.parse(v.slice(0, 10))) / 86_400_000);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
}

/** The change of the last 7 days against the 7 before: '+40%', '−50%', 'new', '' when both are 0. */
export function trend(row: Pick<TenantHealthRow, 'sessions7' | 'sessionsBefore7'>): string {
  const { sessions7: now, sessionsBefore7: before } = row;
  if (before === 0) return now > 0 ? 'new' : '';
  const pct = Math.round(((now - before) / before) * 100);
  return pct === 0 ? '0%' : pct > 0 ? `+${pct}%` : `−${-pct}%`;
}

/** The new records of a day (null when the night has not counted them). */
export function newRecords(d: TenantUsageDay): number | null {
  return d.collected && (d.newComplaints !== null || d.newSalesOrders !== null || d.newLeads !== null)
    ? (d.newComplaints ?? 0) + (d.newSalesOrders ?? 0) + (d.newLeads ?? 0)
    : null;
}

/** A round top for the axis: 0 → 4, 7 → 8, 13 → 15, 230 → 250. */
export function niceMax(max: number): number {
  if (max <= 4) return 4;
  const step = Math.pow(10, Math.floor(Math.log10(max)));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * step >= max) return m * step;
  return 10 * step;
}

export interface Bar { x: number; y: number; w: number; h: number; path: string; hitX: number; hitW: number; }

export const CHART = { width: 600, height: 150, top: 8, bottom: 22, left: 30, right: 4, barMax: 14, radius: 4 } as const;

/**
 * The columns of the 30-day chart in an SVG of CHART.width by CHART.height: one per day, at most 14 units
 * wide, the top rounded (4) and the foot square on the baseline; an empty day has no column. Each has a hit
 * area as wide as its day for the tooltip.
 */
export function bars(values: number[], top: number): Bar[] {
  const plotW = CHART.width - CHART.left - CHART.right;
  const plotH = CHART.height - CHART.top - CHART.bottom;
  const slot = values.length ? plotW / values.length : plotW;
  const w = Math.min(CHART.barMax, Math.max(2, slot - 4));
  return values.map((v, i) => {
    const h = top > 0 ? Math.round((Math.max(0, v) / top) * plotH * 10) / 10 : 0;
    const x = Math.round((CHART.left + i * slot + (slot - w) / 2) * 10) / 10;
    const y = CHART.top + plotH - h;
    const r = Math.min(CHART.radius, h, w / 2);
    const path = h <= 0 ? '' :
      `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
    return { x, y, w, h, path, hitX: CHART.left + i * slot, hitW: slot };
  });
}

/** '2026-12-08' → '8 Dec'. */
export function dayLabel(v: string): string {
  const [, m, d] = v.slice(0, 10).split('-').map(Number);
  return `${d} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1] ?? ''}`;
}
