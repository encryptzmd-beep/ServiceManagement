/** A dashboard tile as statCards() builds it (only what this file reads). */
export interface DashboardCard { key: string; label: string; value: number; [more: string]: any; }

export type AttentionTone = 'red' | 'orange' | 'amber' | 'blue';

export interface AttentionItem<C extends DashboardCard = DashboardCard> {
  card: C;
  tone: AttentionTone;
  icon: string;
  hint: string;
}

/** "Needs attention now", most urgent first (Hamster proposal §5.1 / §14). */
const RULES: { key: string; tone: AttentionTone; icon: string; hint: string }[] = [
  { key: 'sla',       tone: 'red',    icon: 'warning',          hint: 'SLA breached' },
  { key: 'new',       tone: 'orange', icon: 'fiber_new',        hint: 'New, waiting for a technician' },
  { key: 'hold',      tone: 'orange', icon: 'pause_circle',     hint: 'On hold' },
  { key: 'spare',     tone: 'amber',  icon: 'build_circle',     hint: 'Spare requests waiting' },
  { key: 'schedules', tone: 'blue',   icon: 'event',            hint: 'Visits scheduled today' },
];

export const ATTENTION_KEYS = RULES.map(r => r.key);

/** The attention items with a number above zero, in urgency order; empty when all is clear. */
export function attentionItems<C extends DashboardCard>(cards: C[]): AttentionItem<C>[] {
  const out: AttentionItem<C>[] = [];
  for (const r of RULES) {
    const card = cards.find(c => c.key === r.key);
    if (card && Number(card.value) > 0) out.push({ card, tone: r.tone, icon: r.icon, hint: r.hint });
  }
  return out;
}

/** Service and installation tickets of one count; missing when the company database cannot tell them apart. */
export interface JobSplit { service: number; installation: number; }

/** The split from a tickets page (the list returns both counts under the same filters, company script 34). */
export function jobSplit(page: { installationCount?: number | null; serviceCount?: number | null } | null | undefined): JobSplit | undefined {
  if (!page || page.installationCount == null || page.serviceCount == null) return undefined;
  return { service: Number(page.serviceCount) || 0, installation: Number(page.installationCount) || 0 };
}

/** The tiles whose number is split into service and installation. */
export const SPLIT_KEYS = ['total', 'new', 'inprogress', 'workcompleted', 'closed'];

/** The split of a list whose rows carry their job type (the active assignments); missing when a row does not say. */
export function listSplit(rows: { jobType?: string | null }[]): JobSplit | undefined {
  if (rows.some(r => r.jobType !== 'Service' && r.jobType !== 'Installation')) return undefined;
  const installation = rows.filter(r => r.jobType === 'Installation').length;
  return { service: rows.length - installation, installation };
}

/** The KPI tiles: every card that is not an attention item, in its own order. */
export function kpiCards<C extends DashboardCard>(cards: C[]): C[] {
  return cards.filter(c => !ATTENTION_KEYS.includes(c.key));
}
