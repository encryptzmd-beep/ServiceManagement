import { daysLeft } from './tenant-helpers';

/** One application of a tenant on the Subscriptions list, as a chip. */
export interface PlanChip { app: string; plan: string; state: string; count: number; tone: 'active' | 'free' | 'grace' | 'trial' | 'bad'; text: string; }

/**
 * "Sales: Free (Free) · CRM: Basic (Active)" → one chip per application and plan. The separator is
 * also read when it was stored as "Â·" (a script once read as the wrong code page); the same
 * application and plan twice (two branches) becomes one chip with ×2.
 */
export function planChips(plans: string | null | undefined): PlanChip[] {
  if (!plans?.trim()) return [];
  const chips: PlanChip[] = [];
  for (const part of plans.split(/\s*Â?·\s*/)) {
    const p = part.trim();
    if (!p) continue;
    const m = /^(.*?):\s*(.*?)\s*\(([^()]*)\)$/.exec(p);
    const app = m ? m[1].trim() : p;
    const plan = m ? m[2].trim() : '';
    const state = m ? m[3].trim() : '';
    const same = chips.find(c => c.app === app && c.plan === plan && c.state === state);
    if (same) { same.count++; continue; }
    chips.push({ app, plan, state, count: 1, tone: planTone(state), text: planText(plan, state) });
  }
  return chips;
}

/** The colour of a chip: paid and active, free, in grace days, on trial, or stopped. */
export function planTone(state: string): PlanChip['tone'] {
  switch (state) {
    case 'Active': return 'active';
    case 'Free': return 'free';
    case 'Grace': return 'grace';
    case 'Trial': return 'trial';
    default: return 'bad';
  }
}

/** "Basic", "Free", "Basic · grace", "Pro · trial". */
export function planText(plan: string, state: string): string {
  if (!state || state === 'Active' || state === 'Free') return plan || state;
  return `${plan} · ${state.toLowerCase()}`;
}

/** Two letters for the tenant's square. */
export function tenantInitials(name: string): string {
  const words = (name ?? '').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  return (words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[1][0]).toUpperCase();
}

/** The users figure and how full the licence is (null: no limit). */
export function usersMeter(used: number, licensed: number | null): { text: string; pct: number | null; full: boolean } {
  if (licensed === null) return { text: `${used} · no limit`, pct: null, full: false };
  const pct = licensed > 0 ? Math.min(100, Math.round((used / licensed) * 100)) : 100;
  return { text: `${used} of ${licensed}`, pct, full: used >= licensed };
}

/** The next end date as "1 May 2027" and "in 139 days"; soon within 7 days. */
export function endFacts(day: string | null, today: string): { date: string; left: string; soon: boolean } | null {
  if (!day) return null;
  const d = daysLeft(day, today);
  const date = new Date(day.slice(0, 10) + 'T00:00:00Z')
    .toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const left = d === null ? '' : d < 0 ? `${-d} ${-d === 1 ? 'day' : 'days'} ago` : d === 0 ? 'today' : `in ${d} ${d === 1 ? 'day' : 'days'}`;
  return { date, left, soon: d !== null && d <= 7 };
}

/** The database build state in words; empty when it is ready. */
export function buildText(provisionStatus: string): string {
  switch (provisionStatus) {
    case 'Ready': case '': return '';
    case 'None': return 'Not built';
    case 'Failed': return 'Build failed';
    case 'Pending': case 'Provisioning': return 'Building';
    default: return provisionStatus;
  }
}
