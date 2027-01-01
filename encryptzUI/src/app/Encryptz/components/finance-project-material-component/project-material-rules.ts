import { FinanceAuditDto, VoucherAuditDto } from '../../Models/FinanceModels';
import { ProjectMaterial, ProjectMaterialLine, ProjectMaterialOpen, ProjectMaterialReportRow, ProjectMaterialRow } from '../../Models/ProjectMaterialModels';
import { MoveLine, fromSaved, lineKey, serialRows } from '../finance-godown-transfer-component/godown-transfer-rules';
import { qtyText } from '../finance-orders-component/order-rules';
import { dmy, isLockedDay, lockedMessage } from '../finance-vouchers-component/voucher-rules';

/** Project Material (page 49, approved mock docs/mockups/finance-project-material.html). The server's ProjectMaterialRules and fin.sp_ProjectMaterial_Issue / _Return check the same. */

export const ISSUE = 1, BACK = 2, CANCELLED = 3;
export type MaterialTab = 'issued' | 'back' | 'project';
export const TABS: { id: MaterialTab; name: string }[] = [{ id: 'issued', name: 'Issued' }, { id: 'back', name: 'Taken back' }, { id: 'project', name: 'By project' }];

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
const round4 = (n: number): number => Math.round((n + Number.EPSILON) * 10000) / 10000;

export const statusText = (r: { status: number; kind: number; partBack?: boolean }): string => r.status === CANCELLED ? 'Cancelled' : r.kind === BACK ? 'Taken back' : r.partBack ? 'Part taken back' : 'Issued';
export const statusTone = (r: { status: number; partBack?: boolean }): string => r.status === CANCELLED ? 'can' : r.partBack ? 'part' : 'done';

/** A line on screen. Of a return: fromQty is what is still with the project, have its serial numbers. */
export interface MaterialLine extends MoveLine { issueLineId?: number | null; issueNo?: string | null; issueId?: number | null; issueDate?: string; issued?: number; back?: number; }
/** The same item can be on several issues: a line of a return is known by its issue line. */
export const materialKey = (l: { itemId: number; batchNo?: string | null; issueLineId?: number | null }): string => l.issueLineId ? `R${l.issueLineId}` : lineKey(l);
export const savedLine = (l: ProjectMaterialLine): MaterialLine => ({ ...fromSaved(l), issueLineId: l.issueLineId, issueNo: l.issueNo, issueId: l.issueId, back: +(l.back ?? 0) });
export const openLine = (o: ProjectMaterialOpen): MaterialLine => ({
  ...o, issueDate: o.issueDate.substring(0, 10), expiryDate: o.expiryDate ? o.expiryDate.substring(0, 10) : null, unitCost: o.unitCost == null ? null : +o.unitCost,
  issued: +o.issued, back: +o.back, fromQty: +o.pending, toQty: 0, qty: 0, have: o.serials ?? [], serials: [], text: '',
});
/** Read again: what is typed stays. */
export function mergeOpen(lines: MaterialLine[], rows: ProjectMaterialOpen[]): MaterialLine[] {
  const by = new Map(lines.map(l => [l.issueLineId, l]));
  return rows.map(r => { const n = openLine(r), l = by.get(r.issueLineId); return l ? { ...n, qty: l.qty, text: l.text, bad: l.bad, serials: l.serials.filter(s => n.have.includes(s)) } : n; });
}

export function materialProblem(m: ProjectMaterial, lines: MaterialLine[], today: string, lockedUpTo: string | null, place: string): string | null {
  const back = m.kind === BACK;
  if (!m.finProjectId) return 'Choose the project.';
  if (!m.voucherDate) return 'Enter the date.';
  if (isLockedDay(m.voucherDate, lockedUpTo)) return lockedMessage(lockedUpTo!);
  if (m.voucherDate > today) return back ? 'Goods cannot come back on a future date.' : 'Goods cannot be issued on a future date.';
  if (!m.godownId) return back ? 'Choose the godown the goods go into.' : 'Choose the godown the goods leave.';
  const bad = lines.find(l => l.bad);
  if (bad) return `Type the quantity of ${bad.itemName} as a number${bad.decimals ? ` with at most ${bad.decimals} decimals` : ''}.`;
  if (back) {
    const typed = lines.filter(l => l.qty > 0);
    if (!typed.length) return 'Type the quantity of what came back.';
    for (const l of typed) {
      if (l.qty > l.fromQty) return `${l.itemName}: only ${qtyText(l.fromQty)} ${l.unitSymbol ?? ''} of ${l.issueNo} can still come back.`;
      if (l.issueDate && m.voucherDate < l.issueDate) return `${l.itemName} was issued on ${dmy(l.issueDate)} (${l.issueNo}): it cannot come back before that.`;
    }
    return null;
  }
  if (!lines.length) return 'Add at least one item to issue.';
  for (const l of lines) {
    const name = `${l.itemName}${l.batchNo ? ` (batch ${l.batchNo})` : ''}`;
    if (l.trackSerial) {
      if (!l.serials.length) return `Tick the serial numbers of ${name} that go out.`;
      const gone = serialRows(l).find(s => s.gone);
      if (gone) return `Serial number ${gone.no} of ${name} is not in ${place}.`;
    }
    if (!(l.qty > 0)) return `Type the quantity of ${name}.`;
  }
  return null;
}
export function materialToSave(m: ProjectMaterial, lines: MaterialLine[]): ProjectMaterial {
  const back = m.kind === BACK;
  return { voucherId: m.voucherId, kind: m.kind, voucherDate: m.voucherDate, finProjectId: m.finProjectId, godownId: m.godownId, handledBy: (m.handledBy ?? '').trim() || null, note: (m.note ?? '').trim() || null,
    status: m.status, version: m.version ?? null, seriesId: m.seriesId ?? null, manualNo: (m.manualNo ?? '').trim() || null,
    lines: (back ? lines.filter(l => l.qty > 0) : lines).map(l => ({ itemId: l.itemId, itemName: l.itemName, batchNo: l.batchNo || null, qty: l.qty, serials: l.trackSerial ? l.serials : [], ...(back ? { issueLineId: l.issueLineId } : {}) })) };
}
export const rowQty = (r: ProjectMaterialRow): string => r.unit ? `${qtyText(+r.qty)} ${r.unit}` : '';

// ── By project ──
export interface ProjectUse { id: number; name: string; costCentre: string; customer: string; items: ProjectMaterialReportRow[]; issued: number; back: number; used: number; noCost: boolean; }
export const usedValue = (r: ProjectMaterialReportRow): number => round2(+(r.issuedValue ?? 0) - +(r.backValue ?? 0));
export const usedQty = (r: ProjectMaterialReportRow): number => round4(+r.issued - +r.back);

/** The projects with their items; a find that names an item keeps only the items it names. */
export function byProject(rows: ProjectMaterialReportRow[], find: string): ProjectUse[] {
  const f = find.trim().toLowerCase(), has = (...v: (string | null | undefined)[]) => v.some(x => (x ?? '').toLowerCase().includes(f));
  const map = new Map<number, ProjectUse>();
  for (const r of rows) {
    if (f && !has(r.projectName, r.customerName, r.costCentre) && !has(r.itemName, r.itemCode)) continue;
    let p = map.get(r.finProjectId);
    if (!p) map.set(r.finProjectId, p = { id: r.finProjectId, name: r.projectName ?? '', costCentre: r.costCentre ?? '', customer: r.customerName ?? '', items: [], issued: 0, back: 0, used: 0, noCost: false });
    p.items.push(r);
    p.issued = round2(p.issued + +(r.issuedValue ?? 0)); p.back = round2(p.back + +(r.backValue ?? 0)); p.used = round2(p.issued - p.back); p.noCost ||= r.noCost;
  }
  return [...map.values()];
}
export const sumUse = (list: ProjectUse[]): { issued: number; back: number; used: number } =>
  list.reduce((t, p) => ({ issued: round2(t.issued + p.issued), back: round2(t.back + p.back), used: round2(t.used + p.used) }), { issued: 0, back: 0, used: 0 });

// ── History: each version is a snapshot of the voucher ──
interface SnapItem { item?: string; batch?: string | null; qty?: number; unit?: string; serials?: string | null; issue?: string; }
interface Snap { voucherNo?: string; voucherDate?: string; project?: string; godown?: string; handledBy?: string | null; narration?: string | null; items?: SnapItem[]; reason?: string; }

export function materialHistory(rows: VoucherAuditDto[]): { items: FinanceAuditDto[]; changes: Map<number, { field: string; old: string; new: string }[]> } {
  const asc = [...rows].sort((a, b) => a.version - b.version);
  const changes = new Map<number, { field: string; old: string; new: string }[]>();
  const v = (x: unknown) => (x === null || x === undefined || x === '' ? '—' : String(x));
  const items = (s: Snap) => new Map((s.items ?? []).map(i => [(i.item ?? '') + (i.batch ? ` (${i.batch})` : '') + (i.issue ? ` · ${i.issue}` : ''), `${qtyText(i.qty ?? 0)} ${i.unit ?? ''}${i.serials ? ' · ' + i.serials : ''}`]));
  let p: Snap = {};
  for (const r of asc) {
    let s: Snap = {};
    try { s = JSON.parse(r.snapshot || '{}') ?? {}; } catch { /* an unreadable snapshot shows no fields */ }
    const list: { field: string; old: string; new: string }[] = [];
    if (r.action === 'X') list.push({ field: 'Cancelled', old: '', new: v(s.reason) });
    else {
      const add = (field: string, o: unknown, n: unknown) => { if (v(o) !== v(n)) list.push({ field, old: v(o), new: v(n) }); };
      add('Number', p.voucherNo, s.voucherNo);
      add('Date', p.voucherDate ? dmy(p.voucherDate) : null, s.voucherDate ? dmy(s.voucherDate) : null);
      add('Project', p.project, s.project);
      add('Godown', p.godown, s.godown);
      add('Taken / brought by', p.handledBy, s.handledBy);
      const before = items(p), now = items(s);
      for (const k of new Set([...before.keys(), ...now.keys()])) add(k, before.get(k), now.get(k));
      add('What for', p.narration, s.narration);
      p = s;
    }
    changes.set(r.auditId, list);
  }
  return { changes, items: [...asc].reverse().map(r => ({ auditId: r.auditId, entityName: 'Voucher', entityId: 0, action: r.action, changes: '', userName: r.changedByName, at: r.changedAt })) };
}
