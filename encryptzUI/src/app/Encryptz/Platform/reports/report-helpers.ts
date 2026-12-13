import type { ReportOnboardingRow, ReportSmsRow, ReportTicketRow } from '../platform-api';

/** The three reports of the Reports page (MainDB 83). */
export type ReportKind = 'tickets' | 'onboarding' | 'sms';

/** What each report can be grouped by, in the order of the buttons. */
export const GROUPS: Record<ReportKind, { key: string; label: string }[]> = {
  tickets: [
    { key: 'tenant', label: 'Tenant' }, { key: 'agent', label: 'Agent' }, { key: 'application', label: 'Application' },
    { key: 'status', label: 'Status' }, { key: 'partner', label: 'Sales partner' },
  ],
  onboarding: [
    { key: 'partner', label: 'Sales partner' }, { key: 'month', label: 'Month' }, { key: 'quarter', label: 'Quarter' },
    { key: 'year', label: 'Year' }, { key: 'day', label: 'Day' },
  ],
  sms: [
    { key: 'tenant', label: 'Tenant' }, { key: 'type', label: 'Type' }, { key: 'day', label: 'Day' }, { key: 'month', label: 'Month' },
  ],
};

export type Period = 'thisMonth' | 'lastMonth' | 'thisQuarter' | 'last12' | 'thisYear' | 'lastYear' | 'custom';

export const PERIODS: { key: Period; label: string }[] = [
  { key: 'thisMonth', label: 'This month' }, { key: 'lastMonth', label: 'Last month' },
  { key: 'thisQuarter', label: 'This quarter' }, { key: 'last12', label: 'Last 12 months' },
  { key: 'thisYear', label: 'This year' }, { key: 'lastYear', label: 'Last year' }, { key: 'custom', label: 'Choose dates' },
];

const p2 = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => { const t = new Date(Date.UTC(y, m, d)); return `${t.getUTCFullYear()}-${p2(t.getUTCMonth() + 1)}-${p2(t.getUTCDate())}`; };

/** The From and To dates (yyyy-MM-dd) of a period, counted from today (yyyy-MM-dd). */
export function periodRange(period: Period, today: string): { from: string; to: string } {
  const [y, m] = today.split('-').map(Number);
  const mi = m - 1;
  switch (period) {
    case 'lastMonth': return { from: iso(y, mi - 1, 1), to: iso(y, mi, 0) };
    case 'thisQuarter': { const q = Math.floor(mi / 3) * 3; return { from: iso(y, q, 1), to: today }; }
    case 'last12': return { from: iso(y, mi - 11, 1), to: today };
    case 'thisYear': return { from: iso(y, 0, 1), to: today };
    case 'lastYear': return { from: iso(y - 1, 0, 1), to: iso(y - 1, 11, 31) };
    default: return { from: iso(y, mi, 1), to: today };
  }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 2026-12-13… → 13-12-2026 */
export function dmy(v: string | null | undefined): string {
  if (!v) return '';
  const [y, m, d] = v.slice(0, 10).split('-');
  return `${d}-${m}-${y}`;
}

/** 2026-12-13T15:05:14 → 13-12-2026 15:05 */
export function dmyTime(v: string | null | undefined): string {
  return v ? `${dmy(v)} ${v.slice(11, 16)}` : '';
}

/** The key and label of a date's day, month, quarter or year; keys sort in time order. */
export function timeBucket(v: string, by: string): { key: string; label: string } {
  const y = v.slice(0, 4), m = Number(v.slice(5, 7));
  if (by === 'day') return { key: v.slice(0, 10), label: dmy(v) };
  if (by === 'month') return { key: v.slice(0, 7), label: `${MONTHS[m - 1]} ${y}` };
  if (by === 'quarter') { const q = Math.floor((m - 1) / 3); return { key: `${y}-Q${q + 1}`, label: `${MONTHS[q * 3]}–${MONTHS[q * 3 + 2]} ${y}` }; }
  return { key: y, label: y };
}

export interface ReportCol { key: string; title: string; num?: boolean }

export interface ReportGroup<T = unknown> {
  key: string;
  label: string;
  sub?: string;
  cells: Record<string, string | number>;
  rows: T[];
  /** Share of the rows of the period, 0–100. */
  share: number;
}

export interface ReportTable<T = unknown> {
  heading: string;
  columns: ReportCol[];
  groups: ReportGroup<T>[];
  total: Record<string, string | number>;
}

export interface ReportFigure { label: string; value: string; tone?: 'bad' }

function groupBy<T>(rows: T[], keyOf: (r: T) => { key: string; label: string; sub?: string }): Map<string, { label: string; sub?: string; rows: T[] }> {
  const map = new Map<string, { label: string; sub?: string; rows: T[] }>();
  for (const r of rows) {
    const k = keyOf(r);
    const g = map.get(k.key) ?? { label: k.label, sub: k.sub, rows: [] };
    g.rows.push(r);
    map.set(k.key, g);
  }
  return map;
}

const share = (n: number, total: number) => (total ? Math.round(n * 100 / total) : 0);

const byCountThenName = <T>(a: ReportGroup<T>, b: ReportGroup<T>) =>
  b.rows.length - a.rows.length || a.label.localeCompare(b.label);

const GROUP_TITLE: Record<string, string> = {
  tenant: 'Tenant', agent: 'Agent', application: 'Application', status: 'Status', partner: 'Sales partner',
  day: 'Day', month: 'Month', quarter: 'Quarter', year: 'Year', type: 'Type',
};

export const groupTitle = (by: string) => GROUP_TITLE[by] ?? by;

// ── Support tickets ───────────────────────────────────────────────────────────────────────

export const TICKET_STATUS: Record<string, string> = {
  Open: 'Open', WaitingOnCustomer: 'Waiting on customer', Resolved: 'Resolved', Closed: 'Closed',
};

/** Days from opened to resolved, or null when not resolved. */
export function resolveDays(r: ReportTicketRow): number | null {
  if (!r.resolvedAt) return null;
  return Math.max(0, (Date.parse(r.resolvedAt) - Date.parse(r.createdAt)) / 86_400_000);
}

/** The average time to resolve, "1.6 d", or "—" when none is resolved. */
export function avgResolve(rows: ReportTicketRow[]): string {
  const d = rows.map(resolveDays).filter((x): x is number => x !== null);
  return d.length ? `${(d.reduce((a, b) => a + b, 0) / d.length).toFixed(1)} d` : '—';
}

function ticketCells(rows: ReportTicketRow[]): Record<string, string | number> {
  const n = (s: string) => rows.filter(r => r.status === s).length;
  return { opened: rows.length, open: n('Open'), waiting: n('WaitingOnCustomer'), resolved: n('Resolved'), closed: n('Closed'), avg: avgResolve(rows) };
}

function ticketKey(r: ReportTicketRow, by: string): { key: string; label: string; sub?: string } {
  switch (by) {
    case 'agent': return r.assignedTo ? { key: 'a' + r.assignedTo, label: r.agentName || 'Agent ' + r.assignedTo } : { key: 'none', label: 'Nobody yet' };
    case 'application': return r.moduleId ? { key: 'm' + r.moduleId, label: r.moduleName || 'Application ' + r.moduleId } : { key: 'none', label: 'No application' };
    case 'status': return { key: r.status, label: TICKET_STATUS[r.status] ?? r.status };
    case 'partner': return r.partnerId ? { key: 'p' + r.partnerId, label: r.partnerName || 'Partner ' + r.partnerId } : { key: 'none', label: 'No partner' };
    default: return { key: 'c' + r.companyId, label: r.companyName, sub: [r.companyCode, r.partnerName].filter(Boolean).join(' · ') };
  }
}

const STATUS_ORDER = ['Open', 'WaitingOnCustomer', 'Resolved', 'Closed'];

export function ticketTable(rows: ReportTicketRow[], by: string): ReportTable<ReportTicketRow> {
  const groups = [...groupBy(rows, r => ticketKey(r, by))].map(([key, g]) => ({
    key, label: g.label, sub: g.sub, rows: g.rows, cells: ticketCells(g.rows), share: share(g.rows.length, rows.length),
  }));
  if (by === 'status') groups.sort((a, b) => STATUS_ORDER.indexOf(a.key) - STATUS_ORDER.indexOf(b.key));
  else groups.sort(byCountThenName);
  return {
    heading: 'By ' + groupTitle(by).toLowerCase(),
    columns: [
      { key: 'opened', title: 'Opened', num: true }, { key: 'open', title: 'Open', num: true }, { key: 'waiting', title: 'Waiting', num: true },
      { key: 'resolved', title: 'Resolved', num: true }, { key: 'closed', title: 'Closed', num: true }, { key: 'avg', title: 'Avg to resolve', num: true },
    ],
    groups,
    total: ticketCells(rows),
  };
}

export function ticketFigures(rows: ReportTicketRow[]): ReportFigure[] {
  const c = ticketCells(rows);
  return [
    { label: 'Tickets opened', value: String(c['opened']) },
    { label: 'Still open', value: String(c['open']), tone: Number(c['open']) > 0 ? 'bad' : undefined },
    { label: 'Waiting on customer', value: String(c['waiting']) },
    { label: 'Resolved or closed', value: String(Number(c['resolved']) + Number(c['closed'])) },
    { label: 'Average time to resolve', value: String(c['avg']).replace(' d', ' days') },
  ];
}

// ── Tenant onboarding ─────────────────────────────────────────────────────────────────────

export const TENANT_STATE: Record<string, string> = {
  Trial: 'Trial', Paid: 'Paid', Grace: 'Paid, in grace', Free: 'Free', Suspended: 'Suspended', Deleted: 'Deleted',
};

function onboardCells(rows: ReportOnboardingRow[]): Record<string, string | number> {
  const n = (...s: string[]) => rows.filter(r => s.includes(r.state)).length;
  return {
    added: rows.length, trial: n('Trial'), paid: n('Paid', 'Grace'), free: n('Free'), gone: n('Suspended', 'Deleted'),
    users: rows.reduce((a, r) => a + (r.users ?? 0), 0),
  };
}

export function onboardingTable(rows: ReportOnboardingRow[], by: string): ReportTable<ReportOnboardingRow> {
  const time = by !== 'partner';
  const groups = [...groupBy(rows, r => time ? timeBucket(r.createdAt, by)
    : r.partnerId ? { key: 'p' + r.partnerId, label: r.partnerName || 'Partner ' + r.partnerId } : { key: 'none', label: 'No partner' })]
    .map(([key, g]) => ({ key, label: g.label, sub: g.sub, rows: g.rows, cells: onboardCells(g.rows), share: share(g.rows.length, rows.length) }));
  if (time) {
    groups.sort((a, b) => a.key.localeCompare(b.key));
    let run = 0;
    for (const g of groups) { run += g.rows.length; g.cells['cumulative'] = run; }
  } else {
    groups.sort(byCountThenName);
  }
  const columns: ReportCol[] = [
    { key: 'added', title: 'New tenants', num: true }, { key: 'trial', title: 'Trial now', num: true }, { key: 'paid', title: 'Paid now', num: true },
    { key: 'free', title: 'Free now', num: true }, { key: 'gone', title: 'Suspended / deleted', num: true }, { key: 'users', title: 'Active users', num: true },
  ];
  if (time) columns.push({ key: 'cumulative', title: 'Cumulative', num: true });
  return { heading: 'By ' + groupTitle(by).toLowerCase(), columns, groups, total: onboardCells(rows) };
}

export function onboardingFigures(rows: ReportOnboardingRow[]): ReportFigure[] {
  const c = onboardCells(rows);
  return [
    { label: 'New tenants', value: String(c['added']) },
    { label: 'Still on trial', value: String(c['trial']) },
    { label: 'Paid now', value: String(c['paid']) },
    { label: 'Free plans only', value: String(c['free']) },
    { label: 'Suspended or deleted', value: String(c['gone']), tone: Number(c['gone']) > 0 ? 'bad' : undefined },
  ];
}

// ── SMS log ───────────────────────────────────────────────────────────────────────────────

export const SMS_TYPE: Record<string, { label: string; about: string }> = {
  SignUp: { label: 'Sign-up code', about: 'A new account verifies its mobile' },
  CustomerPortal: { label: 'Customer portal code', about: 'A customer registers on the customer portal' },
  OwnNumber: { label: 'Own number code', about: 'A signed-in user verifies a changed mobile' },
};

const smsLabel = (t: string) => SMS_TYPE[t]?.label ?? t;

function smsCells(rows: ReportSmsRow[]): Record<string, string | number> {
  const tenants = new Set(rows.filter(r => r.companyId).map(r => r.companyId)).size;
  const sent = rows.filter(r => r.sent).length;
  return { total: rows.length, sent, failed: rows.length - sent, tenants };
}

function smsKey(r: ReportSmsRow, by: string): { key: string; label: string; sub?: string } {
  if (by === 'type') return { key: r.smsType, label: smsLabel(r.smsType), sub: SMS_TYPE[r.smsType]?.about };
  if (by === 'day' || by === 'month') return timeBucket(r.sentAt, by);
  return r.companyId ? { key: 'c' + r.companyId, label: r.companyName || 'Tenant ' + r.companyId, sub: r.companyCode ?? undefined }
    : { key: 'none', label: 'No tenant (sign-up or customer portal)' };
}

export function smsTable(rows: ReportSmsRow[], by: string): ReportTable<ReportSmsRow> {
  const groups = [...groupBy(rows, r => smsKey(r, by))].map(([key, g]) => ({
    key, label: g.label, sub: g.sub, rows: g.rows, cells: smsCells(g.rows), share: share(g.rows.length, rows.length),
  }));
  if (by === 'day' || by === 'month') groups.sort((a, b) => a.key.localeCompare(b.key));
  else groups.sort(byCountThenName);
  return {
    heading: 'By ' + groupTitle(by).toLowerCase(),
    columns: [
      { key: 'total', title: 'SMS', num: true }, { key: 'sent', title: 'Sent', num: true },
      { key: 'failed', title: 'Failed', num: true }, { key: 'tenants', title: 'Tenants', num: true },
    ],
    groups,
    total: smsCells(rows),
  };
}

export function smsFigures(rows: ReportSmsRow[]): ReportFigure[] {
  const c = smsCells(rows);
  const days = [...groupBy(rows, r => timeBucket(r.sentAt, 'day')).values()].map(g => g.rows.length);
  return [
    { label: 'SMS', value: String(c['total']) },
    { label: 'Failed', value: String(c['failed']), tone: Number(c['failed']) > 0 ? 'bad' : undefined },
    { label: 'No tenant yet (sign-up, portal)', value: String(rows.filter(r => !r.companyId).length) },
    { label: 'Tenants with SMS', value: String(c['tenants']) },
    { label: 'Busiest day', value: String(days.length ? Math.max(...days) : 0) },
  ];
}

// ── The rows behind a figure (the list under the table, and the Details sheet) ────────────

export interface DetailSpec { columns: string[]; cells: (r: any) => string[]; }

export const DETAILS: Record<ReportKind, DetailSpec> = {
  tickets: {
    columns: ['Ticket', 'Opened', 'Tenant', 'Subject', 'Application', 'Agent', 'Status', 'Resolved'],
    cells: (r: ReportTicketRow) => [r.ticketNo, dmy(r.createdAt), r.companyName, r.subject, r.moduleName ?? '', r.agentName ?? 'Nobody yet',
      TICKET_STATUS[r.status] ?? r.status, dmy(r.resolvedAt)],
  },
  onboarding: {
    columns: ['Tenant', 'Code', 'Created', 'City', 'Sales partner', 'Applications', 'State today', 'Active users'],
    cells: (r: ReportOnboardingRow) => [r.companyName, r.companyCode ?? '', dmy(r.createdAt), r.city ?? '', r.partnerName ?? '',
      r.applications, TENANT_STATE[r.state] ?? r.state, String(r.users)],
  },
  sms: {
    columns: ['Sent at', 'Type', 'Tenant', 'Mobile', 'Result', 'Reason'],
    cells: (r: ReportSmsRow) => [dmyTime(r.sentAt), smsLabel(r.smsType), r.companyName ?? '—', r.mobileMasked, r.sent ? 'Sent' : 'Failed', r.error ?? ''],
  },
};

export const REPORT_TITLE: Record<ReportKind, string> = {
  tickets: 'Support tickets', onboarding: 'Tenant onboarding', sms: 'SMS log',
};

/** Heading and line under it of each report page (one sidebar item each). */
export const REPORT_PAGE: Record<ReportKind, { title: string; about: string }> = {
  tickets: { title: 'Ticket report', about: 'Support tickets opened in the period, grouped the way you choose. Download as Excel or PDF, or print.' },
  onboarding: { title: 'Onboarding report', about: 'Tenants created in the period and their state today. Download as Excel or PDF, or print.' },
  sms: { title: 'SMS log', about: 'Every SMS code the platform sends: sign-up, customer portal and own number. Download as Excel or PDF, or print.' },
};

/** File name of a download: Support-tickets-by-tenant_2026-12-01_2026-12-13 (no extension). */
export function reportFileName(kind: ReportKind, by: string, from: string, to: string): string {
  return `${REPORT_TITLE[kind].replace(/ /g, '-')}-by-${groupTitle(by).toLowerCase().replace(/ /g, '-')}_${from}_${to}`;
}

/** The summary table as plain rows: header, one row per group, then Total. */
export function summaryRows(table: ReportTable, by: string): string[][] {
  const head = [groupTitle(by), ...table.columns.map(c => c.title), 'Share'];
  const body = table.groups.map(g => [g.sub ? `${g.label} (${g.sub})` : g.label, ...table.columns.map(c => String(g.cells[c.key] ?? '')), `${g.share}%`]);
  const total = ['Total', ...table.columns.map(c => c.key === 'cumulative' ? '' : String(table.total[c.key] ?? '')), ''];
  return [head, ...body, total];
}
