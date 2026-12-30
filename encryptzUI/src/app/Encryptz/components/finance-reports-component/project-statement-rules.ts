import { ProjectFigures, ProjectStatementCentre, ProjectStatementLine, ProjectStatementList, ProjectStatementProject, ProjectStatementRow } from '../../Models/ProjectStatementModels';
import { marginOf } from './gross-profit-rules';
import { qty, round2 } from './stock-summary-rules';

/** Project Statement (page 50, approved mock docs/mockups/finance-project-statement.html). */
export type StatementTab = 'project' | 'centre' | 'compare';
export const STATEMENT_TABS: { id: StatementTab; name: string }[] = [{ id: 'project', name: 'Projects' }, { id: 'centre', name: 'Cost centres' }, { id: 'compare', name: 'Compare' }];
export type StatementPeriod = 'month' | 'fy' | 'whole' | 'range';
export const STATEMENT_PERIODS: { id: StatementPeriod; name: string }[] = [{ id: 'month', name: 'This month' }, { id: 'fy', name: 'This FY' }, { id: 'whole', name: 'Whole project' }, { id: 'range', name: 'From – To' }];
export type ProjectShow = 'all' | 'open' | 'closed';
export const PROJECT_SHOWS: { id: ProjectShow; name: string }[] = [{ id: 'all', name: 'Open and closed' }, { id: 'open', name: 'Open' }, { id: 'closed', name: 'Closed' }];
export const SECTIONS: { id: number; name: string }[] = [{ id: 1, name: 'Income' }, { id: 2, name: 'Goods sold (cost)' }, { id: 3, name: 'Material' }, { id: 4, name: 'Expenses' }];
export const NOT_FOR_PROJECT = 'Not for a project';
export const ON_CENTRE = 'On the cost centre itself';
export const MAX_COMPARE = 5;

const KEYS = ['income', 'goods', 'material', 'expenses'] as const;
export function sumFigures(rows: Pick<ProjectFigures, typeof KEYS[number]>[]): ProjectFigures {
  const s = (k: typeof KEYS[number]) => round2(rows.reduce((t, r) => t + +r[k], 0));
  const f = { income: s('income'), goods: s('goods'), material: s('material'), expenses: s('expenses') };
  const profit = round2(f.income - f.goods - f.material - f.expenses);
  return { ...f, profit, margin: marginOf(f.income, profit) };
}
export const costOf = (f: ProjectFigures): number => round2(+f.goods + +f.material + +f.expenses);

const has = (f: string, ...v: (string | null | undefined)[]) => !f || v.some(x => (x ?? '').toLowerCase().includes(f));

/** A project of the Projects tab; id 0 is the last row, "Not for a project". */
export interface ProjectLine extends ProjectFigures { id: number; name: string; customer: string; centre: string; isOpen: boolean; }
/** Every open project, and a closed one with figures in the period; what is for no project comes last. */
export function projectLines(d: ProjectStatementList, show: ProjectShow, find: string): ProjectLine[] {
  const f = find.trim().toLowerCase(), cc = new Map(d.costCentres.map(c => [c.costCentreId, c.name])), of = (id: number) => d.rows.filter(r => r.finProjectId === id);
  const out: ProjectLine[] = d.projects.filter(p => (p.isOpen || of(p.finProjectId).length) && (show === 'all' || p.isOpen === (show === 'open')) && has(f, p.name, p.customerName, cc.get(p.costCentreId)))
    .map(p => ({ id: p.finProjectId, name: p.name, customer: p.customerName ?? '', centre: cc.get(p.costCentreId) ?? '', isOpen: p.isOpen, ...sumFigures(of(p.finProjectId)) }));
  if (show === 'all' && of(0).length && has(f, NOT_FOR_PROJECT)) out.push({ id: 0, name: NOT_FOR_PROJECT, customer: '', centre: '', isOpen: true, ...sumFigures(of(0)) });
  return out;
}

export interface CentreLine extends ProjectFigures { id: number; name: string; children: ProjectLine[]; }
/** The cost centres with figures or a project; under each its projects and what is on the cost centre itself. */
export function centreLines(d: ProjectStatementList, find: string): CentreLine[] {
  const f = find.trim().toLowerCase(), of = (r: ProjectStatementRow[]) => sumFigures(r);
  const line = (c: ProjectStatementCentre): CentreLine => {
    const rows = d.rows.filter(r => r.costCentreId === c.costCentreId);
    const mine = d.projects.filter(p => p.costCentreId === c.costCentreId && (p.isOpen || rows.some(r => r.finProjectId === p.finProjectId)));
    const child = (id: number, name: string, p?: ProjectStatementProject): ProjectLine => ({ id, name, customer: p?.customerName ?? '', centre: c.name, isOpen: p?.isOpen ?? true, ...of(rows.filter(r => r.finProjectId === id)) });
    const children = mine.map(p => child(p.finProjectId, p.name, p));
    if (children.length && rows.some(r => r.finProjectId === 0)) children.push(child(0, ON_CENTRE));
    return { id: c.costCentreId, name: c.name, children, ...of(rows) };
  };
  return d.costCentres.map(line).filter(c => c.children.length || d.rows.some(r => r.costCentreId === c.id)).filter(c => has(f, c.name, ...c.children.map(x => x.name)));
}

/** A line of one statement, or of several side by side (amounts in the order of the projects). */
export interface StatementLine { key: string; section: number; kind: string; refId: number; name: string; note: string; amounts: number[]; amount: number; }
export const lineKey = (l: { section: number; kind: string; refId: number }): string => `${l.section}-${l.kind}-${l.refId}`;
/** "4 vouchers", the number when there is only one, the quantity of material. */
export function lineNote(l: ProjectStatementLine): string {
  if (l.kind === 'G') return 'as in Gross Profit';
  if (l.section === 3) return `${qty(l.qty)} ${l.unitSymbol ?? ''}`.trim() + (l.noCost ? ' · cost not known yet' : '');
  return l.vouchers === 0 ? 'opening balance' : l.voucherNo ?? `${l.vouchers} vouchers`;
}
/** The lines of the projects brought together by ledger and item; null in ids = whatever the lines are for (a cost centre). */
export function statementLines(lines: ProjectStatementLine[], ids: number[] | null, find: string): StatementLine[] {
  const m = new Map<string, StatementLine & { from: ProjectStatementLine[] }>(), f = find.trim().toLowerCase();
  for (const l of lines) {
    const key = lineKey(l), at = ids === null ? 0 : ids.indexOf(l.finProjectId);
    if (at < 0) continue;
    let r = m.get(key);
    if (!r) m.set(key, r = { key, section: l.section, kind: l.kind, refId: l.refId, name: (l.name ?? '') + (l.kind === 'I' && l.section === 4 ? ' (service)' : ''), note: '', amounts: (ids ?? [0]).map(() => 0), amount: 0, from: [] });
    r.amounts[at] = round2(r.amounts[at] + +l.amount);
    r.amount = round2(r.amount + +l.amount);
    r.from.push(l);
  }
  // of several projects only the material can be added up: one voucher may be on two of them
  return [...m.values()].map(({ from, ...r }) => ({ ...r, note: from.length === 1 || r.kind === 'G' ? lineNote(from[0]) : r.section === 3 ? lineNote({ ...from[0], qty: from.reduce((t, x) => t + +x.qty, 0), noCost: from.some(x => x.noCost) }) : '' }))
    .filter(r => has(f, r.name, r.note)).sort((a, b) => a.section - b.section || b.amount - a.amount || a.name.localeCompare(b.name));
}
/** The four amounts and the profit of the lines of one project (all when id is null). */
export function statementTotal(lines: ProjectStatementLine[], id: number | null): ProjectFigures {
  const s = (n: number) => lines.filter(l => l.section === n && (id === null || l.finProjectId === id)).reduce((t, l) => t + +l.amount, 0);
  return sumFigures([{ income: s(1), goods: s(2), material: s(3), expenses: s(4) }]);
}
export const sectionAmount = (f: ProjectFigures, section: number): number => [f.income, f.goods, f.material, f.expenses][section - 1];

/** Percent of the income; a dash without income. */
export const shareText = (amount: number, income: number): string => { const m = marginOf(income, amount); return m === null ? '—' : `${m < 0 ? '−' : ''}${Math.abs(m).toFixed(1)}%`; };
/** Ids from the address, each once, at most five. */
export const idsOf = (text: string | null): number[] => [...new Set((text ?? '').split(',').map(Number).filter(n => Number.isInteger(n) && n > 0))].slice(0, MAX_COMPARE);
