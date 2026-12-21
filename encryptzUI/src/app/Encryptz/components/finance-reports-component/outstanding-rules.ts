import { AccountGroupDto, OutstandingBillDto, OutstandingDto, OutstandingPartyDto, OutstandingSideDto } from '../../Models/FinanceModels';
import { money } from '../finance-ledgers-component/finance-masters';

/** The ageing columns, in order; by bill date there is no "Not due" (0–30 is the first). */
export interface AgeCol { key: 'notDue' | 'days30' | 'days60' | 'days90' | 'over90'; title: string; }
export function ageCols(basis: 'due' | 'bill'): AgeCol[] {
  const cols: AgeCol[] = [
    { key: 'notDue', title: 'Not due' }, { key: 'days30', title: basis === 'bill' ? '0–30' : '1–30' }, { key: 'days60', title: '31–60' },
    { key: 'days90', title: '61–90' }, { key: 'over90', title: 'Over 90' },
  ];
  return basis === 'bill' ? cols.slice(1) : cols;
}

/** An amount of the list: advances and on account are minus, shown in brackets; nothing is blank. */
export function amt(n: number | null | undefined): string {
  const v = Math.round((+(n ?? 0)) * 100) / 100;
  if (v === 0) return '';
  return v < 0 ? `(${money(-v)})` : money(v);
}

export function sideOf(o: OutstandingDto | null, side: 'D' | 'C'): OutstandingSideDto | null {
  return o ? (side === 'D' ? o.receivables : o.payables) : null;
}

/** The parties shown: the find (name, group, mobile, an amount) and Overdue only. */
export function partiesShown(parties: OutstandingPartyDto[], find: string, overdueOnly: boolean): OutstandingPartyDto[] {
  const f = find.trim().toLowerCase();
  return parties.filter(p => (!overdueOnly || p.overdue > 0) && (!f
    || (p.name ?? '').toLowerCase().includes(f) || (p.groupName ?? '').toLowerCase().includes(f)
    || (p.mobile ?? '').replace(/\s/g, '').includes(f.replace(/\s/g, '')) || money(p.pending).includes(f) || String(p.pending).includes(f)));
}

/** The totals of the parties shown. */
export function totalOf(parties: OutstandingPartyDto[]): Omit<OutstandingPartyDto, 'ledgerId' | 'name' | 'groupName' | 'isBillWise' | 'creditDays' | 'mobile' | 'lines'> {
  const t = { notDue: 0, days30: 0, days60: 0, days90: 0, over90: 0, onAccount: 0, pending: 0, overdue: 0, bills: 0, balance: 0 };
  for (const p of parties) for (const k of Object.keys(t) as (keyof typeof t)[]) t[k] += +(p[k] ?? 0);
  return t;
}

/** Bill-wise view: every open bill of the bill-wise parties, oldest due first. */
export interface BillRow { party: OutstandingPartyDto; bill: OutstandingBillDto; }
export function billWise(parties: OutstandingPartyDto[], overdueOnly: boolean): BillRow[] {
  const rows: BillRow[] = [];
  for (const p of parties) {
    if (!p.isBillWise) continue;
    for (const b of p.lines) if (b.kind === 'bill' && (!overdueOnly || (b.overdueDays ?? 0) > 0)) rows.push({ party: p, bill: b });
  }
  const at = (b: OutstandingBillDto) => (b.dueDate ?? b.refDate ?? '').slice(0, 10);
  return rows.sort((a, b) => at(a.bill).localeCompare(at(b.bill)) || (a.bill.refDate ?? '').localeCompare(b.bill.refDate ?? '')
    || (a.party.name ?? '').localeCompare(b.party.name ?? ''));
}

/** The line under a party's name: credit days, mobile; "not bill-wise". */
export function partyNote(p: OutstandingPartyDto): string {
  return [p.isBillWise ? (p.creditDays ? `Credit ${p.creditDays} days` : '') : 'not bill-wise', p.mobile ?? ''].filter(Boolean).join(' · ');
}

/** Phone: "2 bills · 12,500.00 overdue". */
export function phoneNote(p: OutstandingPartyDto): string {
  const bills = p.isBillWise ? `${p.bills} bill${p.bills === 1 ? '' : 's'}` : 'not bill-wise';
  return p.overdue > 0 ? `${bills} · ${money(p.overdue)} overdue` : `${bills} · not due`;
}

/** The ledger's balance with Dr / Cr: receivables are debit, payables credit. */
export function balanceText(p: OutstandingPartyDto, side: 'D' | 'C'): string {
  return p.balance ? `${money(p.balance)} ${side === 'D' ? 'Dr' : 'Cr'}` : '0.00';
}

/** The text of a line's ref: the bill number, "Opening balance", "On account". */
export function lineRef(b: OutstandingBillDto): string {
  if (b.kind === 'onaccount') return 'On account';
  return b.refNo || (b.kind === 'advance' ? 'Advance' : '—');
}

/** The groups the picker offers: the party groups and their sub-groups, each with its depth. */
export function partyGroups(groups: AccountGroupDto[]): { id: number; name: string; depth: number }[] {
  const out: { id: number; name: string; depth: number }[] = [];
  const kids = (id: number) => groups.filter(g => g.parentGroupId === id && g.isActive).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  const walk = (g: AccountGroupDto, depth: number) => { out.push({ id: g.groupId, name: g.name, depth }); for (const k of kids(g.groupId)) walk(k, depth + 1); };
  const tops = groups.filter(g => g.ledgerKind === 1 && g.isActive && !groups.some(p => p.groupId === g.parentGroupId && p.ledgerKind === 1));
  for (const g of tops.sort((a, b) => a.name.localeCompare(b.name))) walk(g, 0);
  return out;
}

/** The party statement (Ctrl+P): the open bills, then the advances / on account, the total due and the overdue. */
export function statementRows(p: OutstandingPartyDto): { cells: string[]; cls?: string }[] {
  const dmy = (d: string | null) => d ? `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}` : '';
  const rows: { cells: string[]; cls?: string }[] = [];
  for (const b of p.lines.filter(x => x.kind === 'bill' || x.kind === 'entry')) {
    rows.push({ cells: [dmy(b.refDate), lineRef(b), dmy(b.dueDate), money(b.original), money(b.pending), b.overdueDays ? `${b.overdueDays} days` : '\u00a0'] });
  }
  for (const b of p.lines.filter(x => x.kind === 'advance' || x.kind === 'onaccount')) {
    const what = b.kind === 'advance' ? `Less: advance ${b.refNo ?? ''}${b.voucherNo ? ' (' + b.voucherNo + ')' : ''}` : (b.pending < 0 ? 'Less: received on account' : 'On account');
    rows.push({ cells: [what.trim(), '\u00a0', '\u00a0', '\u00a0', amt(b.pending), '\u00a0'] });
  }
  rows.push({ cls: 'total', cells: [`Total due${p.overdue > 0 ? ' · of which overdue ' + money(p.overdue) : ''}`, '', '', '', money(p.pending), ''] });
  return rows;
}
