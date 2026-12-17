/**
 * The Finance menu (docs/finance/Finance-Menus-Workflow.html). Finance has no menus in the database:
 * they are fixed here. An item without a path is not built yet; it is shown greyed out as "Soon".
 */
export interface FinanceMenuItem { label: string; path?: string; key?: string; }
export interface FinanceMenuGroup { id: string; label: string; icon: string; items: FinanceMenuItem[]; }

export const FINANCE_MENU: FinanceMenuGroup[] = [
  { id: 'gateway', label: 'Gateway', icon: 'home', items: [{ label: 'Gateway (Finance home)', key: 'Alt+G' }] },
  {
    id: 'vouchers', label: 'Vouchers', icon: 'receipt_long', items: [
      { label: 'Sales Invoice', key: 'F8' }, { label: 'Purchase', key: 'F9' }, { label: 'Receipt', key: 'F6' },
      { label: 'Payment', key: 'F5' }, { label: 'Journal', key: 'F7' }, { label: 'Contra', key: 'F4' },
      { label: 'Credit Note', key: 'Ctrl+F8' }, { label: 'Debit Note', key: 'Ctrl+F9' }, { label: 'Proforma Invoice', key: 'Alt+F8' },
      { label: 'Delivery Note', key: 'Alt+F6' }, { label: 'Purchase Order', key: 'Alt+F4' }, { label: 'Receipt Note', key: 'Alt+F9' },
      { label: 'Renumber Vouchers', key: 'Ctrl+Alt+N' }, { label: 'Convert Voucher Type', key: 'Ctrl+T' },
      { label: 'Duplicate / Recurring', key: 'Alt+R' }, { label: 'Voucher Register', key: 'Alt+V' },
    ],
  },
  {
    id: 'inventory', label: 'Inventory', icon: 'inventory_2', items: [
      { label: 'Stock Journal', key: 'Alt+F7' }, { label: 'Physical Stock', key: 'Ctrl+F7' }, { label: 'Godown Transfer' },
      { label: 'Branch Transfer' }, { label: 'Job Work' }, { label: 'Material to Project' },
    ],
  },
  { id: 'banking', label: 'Banking', icon: 'account_balance', items: [{ label: 'Bank Reconciliation', key: 'Alt+B' }, { label: 'Cheque Register' }] },
  {
    id: 'masters', label: 'Masters', icon: 'menu_book', items: [
      { label: 'Groups' }, { label: 'Ledgers', key: 'Alt+C' }, { label: 'Items', key: 'Alt+C' }, { label: 'Item Groups, Units, Price Lists' },
      { label: 'Godowns' }, { label: 'BOM' }, { label: 'Cost Centres & Projects', path: '/finance/settings/costs' },
      { label: 'HSN / GST Rates, TDS Sections' }, { label: 'Salesman' }, { label: 'Opening Balances' },
    ],
  },
  {
    id: 'reports', label: 'Reports', icon: 'bar_chart', items: [
      { label: 'Accounts', key: 'Ctrl+R' }, { label: 'Outstanding' }, { label: 'Registers' }, { label: 'Inventory' }, { label: 'Profit' },
    ],
  },
  {
    id: 'gst', label: 'GST & TDS', icon: 'percent', items: [
      { label: 'GSTR-1' }, { label: 'GSTR-3B' }, { label: 'GSTR-2A / 2B Reconciliation' }, { label: 'HSN Summary, Amendments' },
      { label: 'Mark Return Filed' }, { label: 'TDS (26Q)' }, { label: 'TCS (27EQ)' },
    ],
  },
  {
    id: 'audit', label: 'Audit', icon: 'visibility', items: [
      { label: 'Audit Trail' }, { label: 'Deleted Vouchers' }, { label: 'Chronological Errors' }, { label: 'Voucher Number Gaps' }, { label: 'Approvals' },
    ],
  },
  {
    id: 'settings', label: 'Settings', icon: 'settings', items: [
      { label: 'Finance Settings', path: '/finance/settings' }, { label: 'Users & Permissions' }, { label: 'Print Templates' },
      { label: 'Tally Import' }, { label: 'Switch-on Wizard' },
    ],
  },
];

/** The group a page is in (the first group with an item for that path). */
export function financeGroupOf(url: string): string | null {
  const path = (url || '').split(/[?#]/, 1)[0];
  const last = [...FINANCE_MENU].reverse().find(g => g.items.some(i => i.path && path.startsWith(i.path)));
  return last?.id ?? null;
}
