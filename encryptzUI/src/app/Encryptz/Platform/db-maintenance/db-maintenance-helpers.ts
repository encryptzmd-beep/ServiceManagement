import { DbScriptRow, DbUpdateCell, DbUpdateMode, DbUpdateScript } from '../platform-api';

/** How often a running update is read again. */
export const UPDATE_REFRESH_MS = 2000;

/** The scripts an update runs, in number order (drafts get their numbers when they are published first). */
export interface PlannedScripts { run: DbScriptRow[]; drafts: DbScriptRow[]; untested: DbScriptRow[]; }

export function plannedScripts(all: DbScriptRow[], mode: DbUpdateMode, upTo: number | null): PlannedScripts {
  const published = all.filter(s => s.status === 'Published' && s.runOrder > 0 && (mode !== 'UpTo' || (upTo ?? 0) >= s.runOrder))
    .sort((a, b) => a.runOrder - b.runOrder);
  const drafts = all.filter(s => s.status === 'Draft');
  const tested = mode === 'WithDrafts' ? drafts.filter(s => s.tested).sort((a, b) => a.scriptId - b.scriptId) : [];
  return { run: published, drafts: tested, untested: drafts.filter(s => !s.tested) };
}

/** What the page says will run: "54, 55 and 2 tested drafts". */
export function planText(p: PlannedScripts): string {
  const parts: string[] = [];
  if (p.run.length) parts.push(p.run.length > 6 ? `${p.run.length} published scripts (${p.run[0].runOrder} to ${p.run[p.run.length - 1].runOrder})` : p.run.map(s => s.runOrder).join(', '));
  if (p.drafts.length) parts.push(`${p.drafts.length} tested ${p.drafts.length === 1 ? 'draft' : 'drafts'} (published first)`);
  return parts.length ? parts.join(' and ') : 'nothing';
}

/** One company's row of an update: its cell per script, and how it ended. */
export interface CompanyLine {
  companyId: number; companyName: string; companyCode: string; isTestDatabase: boolean;
  cells: (DbUpdateCell | null)[];
  result: 'Up to date' | 'Stopped' | 'Running' | 'Waiting';
  stoppedAt: number | null;
}

export function companyLines(scripts: DbUpdateScript[], cells: DbUpdateCell[]): CompanyLine[] {
  const byCompany = new Map<number, DbUpdateCell[]>();
  for (const c of cells) {
    const list = byCompany.get(c.companyId) ?? [];
    list.push(c);
    byCompany.set(c.companyId, list);
  }
  const lines: CompanyLine[] = [];
  for (const [companyId, own] of byCompany) {
    const first = own[0];
    const row = scripts.map(s => own.find(c => c.runId === s.runId) ?? null);
    const failedAt = scripts.findIndex((s, i) => row[i]?.status === 'Failed');
    const active = own.some(c => c.status === 'Running');
    const waiting = own.some(c => c.status === 'Queued');
    const stopped = failedAt >= 0 || own.some(c => c.status === 'Skipped' && (c.message ?? '').startsWith('Stopped'));
    lines.push({
      companyId, companyName: first.companyName, companyCode: first.companyCode, isTestDatabase: first.isTestDatabase, cells: row,
      result: active ? 'Running' : stopped ? 'Stopped' : waiting ? 'Waiting' : 'Up to date',
      stoppedAt: failedAt >= 0 ? scripts[failedAt].runOrder : null,
    });
  }
  const order = { Stopped: 0, Running: 1, Waiting: 2, 'Up to date': 3 } as const;
  return lines.sort((a, b) => order[a.result] - order[b.result] || a.companyName.localeCompare(b.companyName));
}

/** The label of a cell: Done, Failed, Had it (it was there already), Not run, Waiting, Running. */
export function cellLabel(c: DbUpdateCell | null): string {
  if (!c) return 'Had it';
  switch (c.status) {
    case 'Succeeded': return 'Done';
    case 'Failed': return 'Failed';
    case 'Running': return 'Running';
    case 'Queued': return 'Waiting';
    default: return (c.message ?? '').startsWith('Already has') ? 'Had it' : 'Not run';
  }
}

/** The pill colour of a cell label. */
export function cellTone(label: string): string {
  switch (label) {
    case 'Done': case 'Up to date': return 'Done';
    case 'Failed': case 'Stopped': return 'Stopped';
    case 'Running': case 'Waiting': return 'Running';
    default: return '';
  }
}

export const DB_TOOLS: { tool: 'reorganize_indexes' | 'rebuild_indexes' | 'shrink_data' | 'shrink_log'; title: string; text: string; warn?: string }[] = [
  { tool: 'reorganize_indexes', title: 'Reorganize indexes', text: 'Tidies every index of the database while it keeps working. For light fragmentation.' },
  { tool: 'rebuild_indexes', title: 'Rebuild indexes', text: 'Builds every index again and refreshes the statistics. For heavy fragmentation.',
    warn: 'Tables are locked while they are rebuilt: run it when the company is not working.' },
  { tool: 'shrink_data', title: 'Shrink data', text: 'Gives free space in the data files back to the disk, keeping 10% free.',
    warn: 'Leaves the indexes fragmented: reorganize them after.' },
  { tool: 'shrink_log', title: 'Shrink log', text: 'Makes the log file small again after a big change.' },
];
