import { FinanceMe } from '../../Models/FinanceModels';

/** A tile of a hub page: the letter opens it; right = the /me rights it needs View on; no path = Soon. */
export interface HubTile { key?: string; name: string; hint: string; path?: string; query?: Record<string, string | number>; right?: keyof FinanceMe; }
export interface HubSection { title: string; tiles: HubTile[]; }

/** Accounts (Ctrl+R): the account books and the statements. */
export const ACCOUNTS_HUB: HubSection[] = [
  { title: 'Books', tiles: [
    { key: 'G', name: 'Group Summary', hint: "A group's sub-groups and ledgers: opening, debit, credit, closing", path: '/finance/reports/accounts/group-summary', right: 'accounts' },
    { key: 'V', name: 'Group Vouchers', hint: 'Every entry of the ledgers of a group, with the running balance', path: '/finance/reports/accounts/group-vouchers', right: 'accounts' },
    { key: 'L', name: 'Ledger', hint: 'One ledger: entries, running balance, bills', path: '/finance/reports/ledger', right: 'ledgerReport' },
    { key: 'C', name: 'Cash / Bank book', hint: 'Every cash and bank ledger, in, out and balance', path: '/finance/reports/cash-bank', right: 'cashBank' },
    { key: 'D', name: 'Daybook', hint: 'Every voucher of a day or period', path: '/finance/reports/daybook', right: 'daybook' },
    { key: 'T', name: 'Trial Balance', hint: 'Every group and ledger, debit and credit', path: '/finance/reports/trial-balance', right: 'trialBalance' },
  ] },
  { title: 'Statements', tiles: [
    { key: 'B', name: 'Balance Sheet', hint: 'Capital, liabilities and assets as at a date', path: '/finance/reports/balance-sheet', right: 'balanceSheet' },
    { key: 'P', name: 'Profit & Loss', hint: 'Gross and nett profit of a period', path: '/finance/reports/profit-loss', right: 'profitLoss' },
    { key: 'O', name: 'Outstanding', hint: 'Receivables and payables, bill-wise, ageing', path: '/finance/reports/outstanding', right: 'outstanding' },
  ] },
];

/** Registers: the voucher registers there are today (the Voucher Register on one type); Sales and Purchase come with their vouchers. */
export const REGISTERS_HUB: HubSection[] = [
  { title: 'Registers', tiles: [
    { key: 'A', name: 'All vouchers', hint: 'Voucher Register, every type', path: '/finance/vouchers/register', right: 'voucherRegister' },
    { key: 'R', name: 'Receipt register', hint: 'Voucher Register, Receipt', path: '/finance/vouchers/register', query: { t: 3 }, right: 'receipt' },
    { key: 'Y', name: 'Payment register', hint: 'Voucher Register, Payment', path: '/finance/vouchers/register', query: { t: 4 }, right: 'payment' },
    { key: 'J', name: 'Journal register', hint: 'Voucher Register, Journal', path: '/finance/vouchers/register', query: { t: 5 }, right: 'journal' },
    { key: 'C', name: 'Contra register', hint: 'Voucher Register, Contra', path: '/finance/vouchers/register', query: { t: 6 }, right: 'contra' },
    { key: 'S', name: 'Sales register', hint: 'Invoices less returns, by month, with GST', path: '/finance/reports/sales-register', right: 'salesRegister' },
    { key: 'U', name: 'Purchase register', hint: 'Bills less returns, by month, with GST', path: '/finance/reports/purchase-register', right: 'purchaseRegister' },
  ] },
];

function canView(me: FinanceMe | null, right: keyof FinanceMe | undefined): boolean {
  if (!right) return true;
  const r = me?.[right] as { view?: boolean } | undefined;
  return !!r?.view;
}

/** The tiles the caller may open (a type register also needs the Voucher Register); Soon tiles stay, greyed. */
export function hubFor(sections: HubSection[], me: FinanceMe | null): HubSection[] {
  return sections.map(s => ({
    ...s, tiles: s.tiles.filter(t => !t.path || (canView(me, t.right) && (t.path !== '/finance/vouchers/register' || canView(me, 'voucherRegister')))),
  })).filter(s => s.tiles.length);
}
