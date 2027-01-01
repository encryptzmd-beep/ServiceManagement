/**
 * The Finance menu (docs/finance/Finance-Menus-Workflow.html). Finance has no menus in the database:
 * they are fixed here. An item without a path is not built yet; it is shown greyed out as "Soon".
 */
/** icon (Material icon) and hint (one short line) show in the sub-menu for pages that are built. */
/** right: the FinanceMe rights the link needs View on (hidden without it). */
export interface FinanceMenuItem { label: string; path?: string; key?: string; icon?: string; hint?: string; /** Shows how many vouchers wait for the person. */ count?: 'approvals'; right?: 'auditTrail' | 'gstr1' | 'gstr3b' | 'gstFiled' | 'hsnSummary' | 'gstr2b' | 'bankRec' | 'cheques' | 'numberGaps' | 'projectMaterial' | 'projectStatement' | 'stockAnalysis' | 'grossProfit' | 'branchTransfer' | 'bom' | 'journal' | 'contra' | 'receipt' | 'payment' | 'ledgerReport' | 'daybook' | 'trialBalance' | 'cashBank' | 'profitLoss' | 'balanceSheet' | 'voucherRegister' | 'outstanding' | 'accounts' | 'creditNote' | 'debitNote' | 'recurring' | 'hsn' | 'items' | 'itemGroups' | 'priceLists' | 'booksLock' | 'purchaseOrder' | 'goodsReceived' | 'purchase' | 'purchaseReturn' | 'salesInvoice' | 'deliveryNote' | 'salesReturn' | 'salesRegister' | 'purchaseRegister' | 'stockSummary' | 'closingStock' | 'physicalStock' | 'godownTransfer' | 'stockJournal' | 'jobWork' | 'batchExpiry' | 'serialTracking'; }
/** section: a small heading shown above the group in the open menu. */
export interface FinanceMenuGroup { id: string; label: string; icon: string; section?: string; items: FinanceMenuItem[]; }

export const FINANCE_MENU: FinanceMenuGroup[] = [
  { id: 'gateway', label: 'Gateway', icon: 'home', items: [{ label: 'Gateway (Finance home)', path: '/finance/gateway', icon: 'home', hint: 'Money today, what needs attention, the last vouchers', key: 'Alt+G' }] },
  {
    id: 'vouchers', label: 'Vouchers', icon: 'receipt_long', section: 'Books', items: [
      { label: 'Sales Invoice', path: '/finance/vouchers/sales-invoice', key: 'F8', icon: 'point_of_sale', hint: 'A bill to a customer: output GST, the stock out, money received now', right: 'salesInvoice' }, { label: 'Purchase', path: '/finance/vouchers/purchase', key: 'F9', icon: 'receipt_long', hint: "A supplier's bill: input GST, the supplier's balance, stock not received on a GRV", right: 'purchase' }, { label: 'Receipt', path: '/finance/vouchers/receipt', key: 'F6', icon: 'call_received', hint: 'Money received: from a customer, against bills', right: 'receipt' },
      { label: 'Payment', path: '/finance/vouchers/payment', key: 'F5', icon: 'call_made', hint: 'Money paid: to a supplier, against bills, or an expense', right: 'payment' }, { label: 'Journal', path: '/finance/vouchers/journal', key: 'F7', icon: 'receipt_long', hint: 'Adjustments between ledgers, Dr = Cr', right: 'journal' }, { label: 'Contra', path: '/finance/vouchers/contra', key: 'F4', icon: 'sync_alt', hint: 'Cash and bank: deposit, withdrawal, transfer', right: 'contra' },
      { label: 'Credit Note', path: '/finance/vouchers/credit-note', key: 'Ctrl+F8', icon: 'assignment_return', hint: 'Credit a party, accounts only: discount, rate difference', right: 'creditNote' }, { label: 'Sales Return', path: '/finance/vouchers/sales-return', icon: 'assignment_return', hint: 'Goods a customer sends back: stock in, output GST taken back, taken off the invoice', right: 'salesReturn' },
      { label: 'Debit Note', path: '/finance/vouchers/debit-note', key: 'Ctrl+F9', icon: 'assignment_returned', hint: 'Debit a party, accounts only: rate difference, a charge', right: 'debitNote' }, { label: 'Purchase Return', path: '/finance/vouchers/purchase-return', icon: 'assignment_return', hint: 'Goods sent back to a supplier: stock out, GST credit taken back, taken off the bill', right: 'purchaseReturn' }, { label: 'Proforma Invoice', key: 'Alt+F8' },
      { label: 'Delivery Note', path: '/finance/vouchers/delivery-note', key: 'Alt+F6', icon: 'local_shipping', hint: 'Goods sent to a customer before the invoice: a challan, the stock out on despatch when set', right: 'deliveryNote' }, { label: 'Purchase Order', path: '/finance/vouchers/purchase-order', icon: 'shopping_cart', hint: 'Order goods from a supplier: due dates, approval, what is still to come', right: 'purchaseOrder' }, { label: 'Goods Received (GRV)', path: '/finance/vouchers/goods-received', icon: 'inventory', hint: 'Goods that came in from a supplier: stock in, picked from open orders', right: 'goodsReceived' },
      { label: 'Renumber Vouchers', key: 'Ctrl+Alt+N' }, { label: 'Convert Voucher Type', key: 'Ctrl+T' },
      { label: 'Duplicate / Recurring', path: '/finance/vouchers/recurring', key: 'Alt+R', icon: 'event_repeat', hint: 'Copy a voucher to dates; schedules, Due list, batches', right: 'recurring' }, { label: 'Voucher Register', path: '/finance/vouchers/register', key: 'Alt+V', icon: 'list_alt', hint: 'Every voucher by month, in number order; bulk print', right: 'voucherRegister' },
    ],
  },
  {
    id: 'inventory', label: 'Inventory', icon: 'inventory_2', items: [
      { label: 'Stock Journal', path: '/finance/inventory/stock-journal', key: 'Alt+F7', icon: 'construction', hint: 'Use goods, and make other goods from them', right: 'stockJournal' }, { label: 'Physical Stock', path: '/finance/inventory/physical-stock', key: 'Ctrl+F7', icon: 'fact_check', hint: 'Count the goods of a godown and correct the stock to the count', right: 'physicalStock' }, { label: 'Closing Stock', path: '/finance/inventory/closing-stock', icon: 'inventory', hint: 'The value of the stock on a date, for the Profit & Loss and the Balance Sheet', right: 'closingStock' }, { label: 'Godown Transfer', path: '/finance/inventory/godown-transfer', icon: 'swap_horiz', hint: 'Move goods from one godown of the branch to another', right: 'godownTransfer' },
      { label: 'Branch Transfer', path: '/finance/inventory/branch-transfer', icon: 'local_shipping', hint: 'Send goods to another branch, receive them there: challan or tax invoice', right: 'branchTransfer' }, { label: 'Job Work', path: '/finance/inventory/job-work', icon: 'precision_manufacturing', hint: 'Send material to a job worker, receive the finished goods, see what is still there', right: 'jobWork' }, { label: 'Project Material', path: '/finance/inventory/project-material', icon: 'foundation', hint: 'Issue goods from stock to a project, take back what is left, see what each project used', right: 'projectMaterial' },
    ],
  },
  { id: 'banking', label: 'Banking', icon: 'account_balance', items: [{ label: 'Bank Reconciliation', path: '/finance/banking/reconciliation', key: 'Alt+B', icon: 'account_balance', hint: 'A bank account in the books beside the statement of the bank', right: 'bankRec' }, { label: 'Cheque Register', path: '/finance/banking/cheques', icon: 'receipt', hint: 'Cheques received and issued: cleared, post-dated, bounced', right: 'cheques' }] },
  {
    id: 'masters', label: 'Masters', icon: 'menu_book', items: [
      { label: 'Groups', path: '/finance/masters/groups', icon: 'account_tree', hint: "Tally's 28 groups and your own" },
      { label: 'Ledgers', path: '/finance/masters/ledgers', key: 'Alt+L', icon: 'list_alt', hint: 'Parties, bank, tax, income, expense' }, { label: 'Items', path: '/finance/masters/items', key: 'Alt+I', icon: 'inventory_2', hint: 'Goods and services, shared with products and spare parts', right: 'items' }, { label: 'Item Groups', path: '/finance/masters/item-groups', icon: 'account_tree', hint: 'The groups items are filed in, shared with product categories', right: 'itemGroups' }, { label: 'Units', path: '/finance/masters/units', icon: 'straighten', hint: 'Units with their GST UQC' }, { label: 'Price Lists', path: '/finance/masters/price-lists', icon: 'sell', hint: 'Sales rates per list, from a date, with quantity slabs', right: 'priceLists' },
      { label: 'Godowns', path: '/finance/masters/godowns', icon: 'warehouse', hint: 'Godowns of each branch, In transit' }, { label: 'BOM', path: '/finance/masters/bom', icon: 'schema', hint: 'What an item is made of; fills a stock journal', right: 'bom' }, { label: 'Cost Centres & Projects', path: '/finance/settings/costs', icon: 'hub', hint: 'Branch › cost centre › project' },
      { label: 'HSN / SAC', path: '/finance/masters/hsn', icon: 'qr_code_2', hint: 'GST codes and rates: Encryptz standard list or your own', right: 'hsn' }, { label: 'TDS Sections' }, { label: 'Salesman', path: '/finance/masters/salesman', icon: 'badge', hint: 'Salesmen of each branch' },
      { label: 'Opening Balances', path: '/finance/masters/openings', icon: 'account_balance_wallet', hint: 'Ledger openings, party bills, cost centre split' },
    ],
  },
  {
    id: 'reports', label: 'Reports', icon: 'bar_chart', section: 'Reports & returns', items: [
      { label: 'Daybook', path: '/finance/reports/daybook', icon: 'event_note', hint: 'Every voucher of a day or period, in order', right: 'daybook' },
      { label: 'Trial Balance', path: '/finance/reports/trial-balance', icon: 'balance', hint: 'Every group and ledger, debit and credit', right: 'trialBalance' },
      { label: 'Balance Sheet', path: '/finance/reports/balance-sheet', icon: 'account_balance', hint: 'Capital, liabilities and assets as at a date', right: 'balanceSheet' },
      { label: 'Profit & Loss', path: '/finance/reports/profit-loss', icon: 'trending_up', hint: 'Gross and nett profit of a period', right: 'profitLoss' },
      { label: 'Cash / Bank book', path: '/finance/reports/cash-bank', icon: 'account_balance_wallet', hint: 'Every cash and bank ledger, in, out and balance', right: 'cashBank' },
      { label: 'Ledger', path: '/finance/reports/ledger', icon: 'menu_book', hint: 'One ledger: entries, running balance, bills', right: 'ledgerReport' },
      { label: 'Accounts', path: '/finance/reports/accounts', key: 'Ctrl+R', icon: 'library_books', hint: 'Group Summary, Group Vouchers and the books', right: 'accounts' },
      { label: 'Outstanding', path: '/finance/reports/outstanding', icon: 'pending_actions', hint: 'Receivables and payables, bill-wise, ageing', right: 'outstanding' },
      { label: 'Registers', path: '/finance/reports/registers', icon: 'list_alt', hint: 'The voucher registers, type by type', right: 'voucherRegister' },
      { label: 'Sales Register', path: '/finance/reports/sales-register', icon: 'receipt_long', hint: 'Invoices less returns by month, with GST', right: 'salesRegister' },
      { label: 'Purchase Register', path: '/finance/reports/purchase-register', icon: 'inventory', hint: 'Bills less returns by month, with GST (ITC)', right: 'purchaseRegister' },
      { label: 'Stock Summary', path: '/finance/reports/stock-summary', icon: 'inventory_2', hint: 'Stock in quantity and at cost: by group, item, godown, batch', right: 'stockSummary' },
      { label: 'Batch / Expiry', path: '/finance/reports/batches', icon: 'event_busy', hint: 'Batches expired or about to, and who has a batch', right: 'batchExpiry' },
      { label: 'Serial Tracking', path: '/finance/reports/serials', icon: 'qr_code_2', hint: 'Where a serial number is, its warranty and its history', right: 'serialTracking' },
      { label: 'Stock Analysis', path: '/finance/reports/stock-analysis', icon: 'insights', hint: 'What moves, what to buy, how old the stock is', right: 'stockAnalysis' },
      { label: 'Gross Profit', path: '/finance/reports/gross-profit', icon: 'trending_up', hint: 'What was earned by invoice, item and project', right: 'grossProfit' },
      { label: 'Project Statement', path: '/finance/reports/project-statement', icon: 'account_tree', hint: 'What each project and cost centre earned and what it cost', right: 'projectStatement' },
    ],
  },
  {
    id: 'gst', label: 'GST & TDS', icon: 'percent', items: [
      { label: 'GSTR-1', path: '/finance/gst/gstr1', icon: 'request_quote', hint: 'The return of sales of a GSTIN, with the JSON file for the GST portal', right: 'gstr1' }, { label: 'GSTR-3B', path: '/finance/gst/gstr3b', icon: 'account_balance_wallet', hint: 'Tax on sales, input tax credit and what is to be paid, of a GSTIN', right: 'gstr3b' },
      { label: 'Filed Returns', path: '/finance/gst/filed', icon: 'task_alt', hint: 'Which GST returns were filed, and what was changed after that', right: 'gstFiled' }, { label: 'HSN Summary', path: '/finance/gst/hsn-summary', icon: 'tag', hint: 'What was sold and bought, by HSN / SAC code and GST rate', right: 'hsnSummary' }, { label: 'GSTR-2B Reconciliation', path: '/finance/gst/gstr2b', icon: 'compare_arrows', hint: 'What the suppliers filed, beside the purchases in the books', right: 'gstr2b' },
      { label: 'TDS (26Q)' }, { label: 'TCS (27EQ)' },
    ],
  },
  {
    id: 'audit', label: 'Audit', icon: 'visibility', items: [
      { label: 'Audit Trail', path: '/finance/audit/trail', icon: 'history', hint: 'Who changed or cancelled which voucher or master, old → new', right: 'auditTrail' }, { label: 'Deleted Vouchers' }, { label: 'Chronological Errors' }, { label: 'Voucher Number Gaps', path: '/finance/audit/number-gaps', icon: 'format_list_numbered', hint: 'Missing and cancelled numbers of every series', right: 'numberGaps' }, { label: 'Approvals', path: '/finance/audit/approvals', icon: 'fact_check', hint: 'Vouchers that wait for approval: approve or send back', count: 'approvals' },
    ],
  },
  {
    id: 'settings', label: 'Settings', icon: 'settings', items: [
      { label: 'Finance Settings', path: '/finance/settings', icon: 'tune', hint: 'Books, GST, numbering, approvals' },
      { label: 'Books Lock', path: '/finance/settings/books-lock', icon: 'lock', hint: 'Lock the books up to a date; reopen for correction', right: 'booksLock' }, { label: 'Users & Permissions' }, { label: 'Print Templates' },
      { label: 'Tally Import' }, { label: 'Switch-on Wizard' },
    ],
  },
];

/** Keys a page uses itself: the menu leaves them to the page there (Alt+L is the line narration on a voucher, Ledgers elsewhere). */
export const PAGE_KEYS: { path: string; keys: string[] }[] = [
  // HSN / SAC: Alt+R adds a rate change to the code on screen
  { path: '/finance/masters/hsn', keys: ['Alt+R'] },
  // Alt+G (Gateway elsewhere). Items: adds a group while editing; Ledgers: the group box; Purchase Order: receive goods
  { path: '/finance/masters/items', keys: ['Alt+G'] }, { path: '/finance/masters/ledgers', keys: ['Alt+G'] }, { path: '/finance/vouchers/purchase-order', keys: ['Alt+G'] },
  // a voucher page: Alt+L line narration, Alt+R duplicate the voucher on screen
  { path: '/finance/vouchers/', keys: ['Alt+L', 'Alt+R'] },
  // the ledger report: F4-F9 make a voucher for the ledger on screen, Alt+I inserts one on the row's date
  { path: '/finance/reports/ledger', keys: ['F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'Alt+I', 'Alt+D', 'Alt+P'] },
  // the Daybook: the same keys, and F2 another day
  { path: '/finance/reports/daybook', keys: ['F2', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'Alt+I', 'Alt+D', 'Alt+P'] },
  // the Trial Balance: new vouchers, Ctrl+B opening and period, Alt+P print
  { path: '/finance/reports/trial-balance', keys: ['F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'Alt+P', 'Ctrl+B'] },
  // the Cash / Bank book: new vouchers with the selected ledger, Alt+P print
  { path: '/finance/reports/cash-bank', keys: ['F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'Alt+P'] },
  // the Profit & Loss: new vouchers, Alt+P print
  { path: '/finance/reports/profit-loss', keys: ['F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'Alt+P'] },
  { path: '/finance/reports/balance-sheet', keys: ['F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'Alt+P'] },
  // Outstanding: F5 / F6 payables / receivables (a new Payment / Receipt in a party's bills), Alt+F5 bill-wise, Ctrl+P the party statement
  { path: '/finance/reports/outstanding', keys: ['F5', 'F6', 'Alt+P', 'Ctrl+P'] },
  // Group Summary and Group Vouchers: new vouchers, Alt+P print
  { path: '/finance/reports/accounts/', keys: ['F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'Alt+P'] },
  // the Voucher Register: new vouchers, Alt+2 duplicate, Alt+D cancel, Alt+P print the ticked
  { path: '/finance/vouchers/register', keys: ['F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'Alt+D', 'Alt+P', 'Alt+V'] },
  // Purchase: Alt+V shows what the bill posts; Goods Received: Alt+B makes the bill
  { path: '/finance/vouchers/purchase', keys: ['Alt+V', 'Alt+U'] },
  { path: '/finance/gst/gstr2b', keys: ['Alt+I'] },   // import the file
  // Bank Reconciliation: Alt+I imports the statement, F4-F6 enter a line of it in the books; the templates: Alt+N
  { path: '/finance/banking/reconciliation', keys: ['Alt+I', 'F4', 'F5', 'F6'] }, { path: '/finance/banking/templates', keys: ['Alt+N'] },
  // Purchase Return: Alt+O the bill lines that can go back, Alt+B the bills it is taken off, Alt+V what it posts
  { path: '/finance/vouchers/purchase-return', keys: ['Alt+O', 'Alt+B', 'Alt+V'] },
  { path: '/finance/vouchers/goods-received', keys: ['Alt+B'] },
  // Physical Stock: Alt+S adjusts the stock
  { path: '/finance/inventory/physical-stock', keys: ['Alt+S'] },
  // Godown Transfer: Alt+O picks from the stock of the From godown
  { path: '/finance/inventory/godown-transfer', keys: ['Alt+O'] },
  // Branch Transfer: Alt+O picks from the stock, Alt+R receives, Alt+B takes back what was not sent, Alt+V the ledger entries
  { path: '/finance/inventory/branch-transfer', keys: ['Alt+O', 'Alt+R', 'Alt+B', 'Alt+V'] },
  // Job Work: Alt+O picks from the stock, Alt+B fills from a BOM, Alt+R receives
  { path: '/finance/inventory/job-work', keys: ['Alt+O', 'Alt+B', 'Alt+R'] },
  // Project Material: Alt+O picks from the stock, Alt+R takes back
  { path: '/finance/inventory/project-material', keys: ['Alt+O', 'Alt+R'] },
  // Stock Journal: Alt+O picks from the stock of the godown the goods are used from
  // and Alt+B fills it from a BOM
  { path: '/finance/inventory/stock-journal', keys: ['Alt+O', 'Alt+B'] },
  // Approvals: Alt+O approve, Alt+B send back
  { path: '/finance/audit/approvals', keys: ['Alt+O', 'Alt+B', 'Alt+E'] },
  // BOM: Alt+M makes the item, in a new stock journal
  { path: '/finance/masters/bom', keys: ['Alt+M', 'Alt+X'] },
  { path: '/finance/vouchers/delivery-note', keys: ['Alt+I', 'Alt+S'] },
  // Sales Invoice: Alt+R received now, Alt+H charge, Alt+S serial numbers, Alt+V what it posts
  { path: '/finance/vouchers/sales-invoice', keys: ['Alt+R', 'Alt+H', 'Alt+S', 'Alt+V', 'Alt+O', 'Alt+U'] },
  // Sales Return: Alt+O the invoice lines that can come back, Alt+B the bills it is taken off, Alt+S serial numbers, Alt+V what it posts
  { path: '/finance/vouchers/sales-return', keys: ['Alt+O', 'Alt+B', 'Alt+S', 'Alt+V'] },
];

export function pageOwnsKey(url: string, key: string): boolean {
  const path = (url || '').split(/[?#]/, 1)[0];
  // a page path owns its sub-paths, not a longer name (purchase is not purchase-order)
  const under = (p: string) => path.startsWith(p) && (p.endsWith('/') || path.length === p.length || path[p.length] === '/');
  return PAGE_KEYS.some(p => under(p.path) && p.keys.includes(key));
}

/** The group a page is in (the first group with an item for that path). */
export function financeGroupOf(url: string): string | null {
  const path = (url || '').split(/[?#]/, 1)[0];
  const last = [...FINANCE_MENU].reverse().find(g => g.items.some(i => i.path && path.startsWith(i.path)));
  return last?.id ?? null;
}
