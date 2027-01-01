import { AccountGroupDto, LEDGER_KIND, LedgerRowDto } from '../../Models/FinanceModels';

/** Finance › Masters: what the groups and ledgers pages share (no Angular, tested on its own). */

export const NATURES: Record<number, { name: string; letter: string }> = {
  1: { name: 'Asset', letter: 'A' }, 2: { name: 'Liability', letter: 'L' }, 3: { name: 'Income', letter: 'I' }, 4: { name: 'Expense', letter: 'E' },
};

export const PARTY_ROLES = [{ id: 1, name: 'Customer' }, { id: 2, name: 'Supplier' }, { id: 3, name: 'Both' }];
export const GST_REG_TYPES = [
  { id: 1, name: 'Regular' }, { id: 2, name: 'Composition' }, { id: 3, name: 'Unregistered' }, { id: 4, name: 'Consumer' }, { id: 5, name: 'SEZ unit / developer' },
  { id: 6, name: 'UIN holder (embassy, UN body)' }, { id: 7, name: 'Overseas (outside India)' },
];
/** The registrations a GST-registered party can have (unregistered = the "GST registered" tick off; outside India = state 96). */
export const GST_REG_PICK = GST_REG_TYPES.filter(t => t.id === 1 || t.id === 2 || t.id === 5 || t.id === 6);
/** A registered GST type: Regular, Composition, SEZ or UIN holder. */
export const isGstRegistered = (regType: number | null | undefined, gstin: string | null | undefined): boolean =>
  regType === 1 || regType === 2 || regType === 5 || regType === 6 || (regType == null && !!gstin);
/** The state code of a party outside India. */
export const OUTSIDE_INDIA = '96';
/** How sales to a party are taxed (the GST engine's supply types). */
export const GST_SUPPLY_TYPES = [
  { id: 1, name: 'Normal (CGST + SGST or IGST)' }, { id: 2, name: 'Export under LUT / bond (no IGST)' }, { id: 3, name: 'Export with IGST paid (refund later)' },
  { id: 4, name: 'SEZ under LUT / bond (no IGST)' }, { id: 5, name: 'SEZ with IGST paid' }, { id: 6, name: 'Deemed export (tax charged, buyer claims refund)' },
  { id: 7, name: 'Merchant export (0.1%)' },
];
/** The supply types that fit a registration (the API and the GST engine refuse the others). */
export function supplyTypesFor(regType: number | null | undefined): { id: number; name: string }[] {
  const ids = regType === 7 ? [2, 3] : regType === 5 ? [4, 5] : regType === 1 ? [1, 6, 7] : [1];
  return GST_SUPPLY_TYPES.filter(t => ids.includes(t.id));
}
/** The supply type a ledger starts with, or keeps when it still fits: overseas → export under LUT, SEZ → SEZ with IGST, else Normal. */
export function fitSupplyType(regType: number | null | undefined, current: number | null | undefined): number {
  const ok = supplyTypesFor(regType).map(t => t.id);
  if (current && ok.includes(current)) return current;
  return regType === 7 ? 2 : regType === 5 ? 5 : 1;
}
export const TAX_TYPES = [
  { id: 1, name: 'CGST' }, { id: 2, name: 'SGST' }, { id: 3, name: 'IGST' }, { id: 4, name: 'Cess' }, { id: 5, name: 'TDS' }, { id: 6, name: 'TCS' }, { id: 9, name: 'Other' },
];

/** The type chips of the ledger list (the API knows the same keys). */
export const LEDGER_FILTERS = [
  { id: '', name: 'All' }, { id: 'party', name: 'Parties' }, { id: 'bank', name: 'Bank & cash' }, { id: 'tax', name: 'Tax' },
  { id: 'income', name: 'Income' }, { id: 'expense', name: 'Expense' },
];

/** A group in tree order, with its depth and its path (Current Assets › Sundry Debtors). */
export interface GroupNode { group: AccountGroupDto; level: number; path: string; }

/** The groups in Balance Sheet / P&L order, each followed by its sub-groups. */
export function groupTree(groups: AccountGroupDto[]): GroupNode[] {
  const byParent = new Map<number | null, AccountGroupDto[]>();
  const ids = new Set(groups.map(g => g.groupId));
  for (const g of groups) {
    const parent = g.parentGroupId != null && ids.has(g.parentGroupId) ? g.parentGroupId : null;
    byParent.set(parent, [...(byParent.get(parent) ?? []), g]);
  }
  const order = (a: AccountGroupDto, b: AccountGroupDto) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name);
  const out: GroupNode[] = [];
  const walk = (parent: number | null, level: number, path: string) => {
    for (const g of (byParent.get(parent) ?? []).sort(order)) {
      const p = path ? `${path} › ${g.name}` : g.name;
      out.push({ group: g, level, path: p });
      walk(g.groupId, level + 1, p);
    }
  };
  walk(null, 0, '');
  return out;
}

/** The group and all its sub-groups (a group cannot move under one of these). */
export function groupAndBelow(groups: AccountGroupDto[], groupId: number): Set<number> {
  const out = new Set<number>([groupId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const g of groups) if (g.parentGroupId != null && out.has(g.parentGroupId) && !out.has(g.groupId)) { out.add(g.groupId); grew = true; }
  }
  return out;
}

/** 1,24,500.00 (Indian grouping). */
export function money(n: number | null | undefined): string {
  return Math.abs(n ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** 1,24,500.00 Dr · 86,300.00 Cr · 0.00 */
export function balanceText(n: number | null | undefined): string {
  const v = n ?? 0;
  return v === 0 ? '0.00' : `${money(v)} ${v > 0 ? 'Dr' : 'Cr'}`;
}

/** The Type column: Party · Customer, Bank, Tax · CGST 9%, Sales … */
/** Which side a tax ledger is used on: Output (sales), Input (purchases) or Both. */
export const TAX_SIDES = [{ id: 3, name: 'Both' }, { id: 1, name: 'Output' }, { id: 2, name: 'Input' }];

export function ledgerType(r: Pick<LedgerRowDto, 'ledgerKind' | 'nature' | 'partyRole' | 'taxType'>): string {
  switch (r.ledgerKind) {
    case LEDGER_KIND.party: return `Party · ${PARTY_ROLES.find(p => p.id === r.partyRole)?.name ?? '—'}`;
    case LEDGER_KIND.bank: return 'Bank';
    case LEDGER_KIND.cash: return 'Cash';
    case LEDGER_KIND.tax: {
      const t = TAX_TYPES.find(x => x.id === r.taxType)?.name ?? 'Tax';
      return `Tax · ${t}`;
    }
    case LEDGER_KIND.sales: return 'Sales';
    case LEDGER_KIND.purchase: return 'Purchase';
    case LEDGER_KIND.stock: return 'Stock';
    default: return NATURES[r.nature]?.name ?? 'Other';
  }
}

/** 94470 55120 */
export function mobileText(m: string | null | undefined): string {
  return m && m.length === 10 ? `${m.slice(0, 5)} ${m.slice(5)}` : (m ?? '');
}

/** PAN inside a GSTIN (characters 3 to 12). */
export function panOfGstin(gstin: string | null | undefined): string | null {
  return gstin && gstin.length === 15 ? gstin.slice(2, 12) : null;
}

export type SortKey = 'name' | 'groupName' | 'type' | 'gstin' | 'mobile' | 'balance' | 'status';

/** Sorts the loaded rows on a column (name is the order the API gives). */
export function sortRows(rows: LedgerRowDto[], key: SortKey, dir: 1 | -1): LedgerRowDto[] {
  const val = (r: LedgerRowDto): string | number => {
    switch (key) {
      case 'balance': return r.balance;
      case 'type': return ledgerType(r);
      case 'status': return r.isActive ? 0 : 1;
      default: return ((r as unknown as Record<string, unknown>)[key] as string | null) ?? '';
    }
  };
  return [...rows].sort((a, b) => {
    const x = val(a), y = val(b);
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
    return (c || a.name.localeCompare(b.name)) * dir;
  });
}

/** The colour family of a ledger in the list: p party, b bank/cash, t tax, i income, e expense, o other. */
export type LedgerTone = 'p' | 'b' | 't' | 'i' | 'e' | 'o';
export function ledgerTone(r: Pick<LedgerRowDto, 'ledgerKind' | 'nature'>): LedgerTone {
  switch (r.ledgerKind) {
    case LEDGER_KIND.party: return 'p';
    case LEDGER_KIND.bank: case LEDGER_KIND.cash: return 'b';
    case LEDGER_KIND.tax: return 't';
    case LEDGER_KIND.sales: return 'i';
    case LEDGER_KIND.purchase: return 'e';
    case LEDGER_KIND.stock: return 'o';
    default: return r.nature === 3 ? 'i' : r.nature === 4 ? 'e' : 'o';
  }
}

/** Two letters for the initials tile: first letters of the first two words, or the first two letters of one word. */
export function initials(name: string | null | undefined): string {
  const w = (name ?? '').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  if (!w.length) return '?';
  return (w.length > 1 ? w[0][0] + w[1][0] : w[0].slice(0, 2)).toUpperCase();
}
