export const normalizeMenuPath = (path: string) => (path || '').trim().replace(/^\/+|\/+$/g, '').toLowerCase();

const SUPPLY_CHAIN = ['sales/despatch', 'sales/reports/pending', 'sales/reports/despatch', 'sales/reports/modes', 'products', 'spare-parts'];
const under = (path: string, page: string) => path === page || path.startsWith(page + '/');

/**
 * The module whose menu a page is in. The addresses did not change when Sales and Supply Chain became modules
 * of their own, so the path alone does not say it. The API has the same rule (MenuRightRules.ModuleOf).
 */
export function moduleOfMenu(path: string): string {
  const p = normalizeMenuPath((path || '').split(/[?#]/, 1)[0]);
  if (under(p, 'crm')) return 'CRM';
  if (under(p, 'finance')) return 'ACCOUNTS';
  if (under(p, 'consultancy')) return 'JOBCONSULTANCY';
  if (under(p, 'hr')) return 'PAYROLL';
  if (under(p, 'sales/warranty')) return 'SERVICE';
  if (SUPPLY_CHAIN.some(page => under(p, page))) return 'SUPPLYCHAIN';
  if (under(p, 'sales')) return 'SALES';
  return 'SERVICE';
}

const MODULE_NAMES: Record<string, string> = {
  CRM: 'CRM', ACCOUNTS: 'Finance', SALES: 'Sales', SUPPLYCHAIN: 'Supply Chain', SERVICE: 'Operations', JOBCONSULTANCY: 'Job Consultancy', PAYROLL: 'HR & Payroll',
};
export const moduleNameOf = (key: string): string => MODULE_NAMES[(key || '').toUpperCase()] ?? key;

/** The quotation screens are open in Sales and, for the quotations of a lead, in CRM: each stays in its own module. */
export const quotationBase = (url: string | undefined): string =>
  (url ?? '').startsWith('/sales') ? '/sales/quotations' : '/crm/quotations';
