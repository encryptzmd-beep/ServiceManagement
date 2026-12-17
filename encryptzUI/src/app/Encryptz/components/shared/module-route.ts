import { normalizeMenuPath } from '../../Auth/module-paths';
import { landingRouteForRole } from '../../Auth/scope-flow';
import { MenuItem, ModuleDto } from '../../Models/ApiModels';

/**
 * Applications whose pages need no branch (their data belongs to the whole company):
 * opening one goes straight to its first page.
 */
export const MODULE_HOME: Record<string, string> = {
  JOBCONSULTANCY: '/consultancy/dashboard',
  PAYROLL: '/hr/dashboard',
};

/** Where opening a module goes: its first page, or the branch step of the module. */
export function moduleRoute(module: Pick<ModuleDto, 'moduleKey'>): { commands: string[]; queryParams?: Record<string, string> } {
  const home = MODULE_HOME[(module.moduleKey || '').toUpperCase()];
  return home ? { commands: [home] } : { commands: ['/select-branch'], queryParams: { module: module.moduleKey } };
}

/** The pages these modules open with: the first one the person has in the menu. */
const FIRST_PAGES: Record<string, string[]> = {
  SALES: ['sales/orders', 'sales/quotations', 'sales/customers'],
  SUPPLYCHAIN: ['sales/despatch', 'products', 'spare-parts'],
};
/** The roles the Sales Order and Despatch screens are open to (roleGuard of their routes). */
const OFFICE_ROLES = ['Admin', 'CompanyAdmin', 'ServiceManager', 'Manager'];

/** The first page of a module once its branch is entered (the role decides it for Operations). */
export function moduleLanding(moduleKey: string, role: string, menus: Pick<MenuItem, 'menuPath'>[] = []): string {
  const key = (moduleKey || '').toUpperCase();
  if (key === 'CRM') return '/crm/dashboard';
  if (key === 'ACCOUNTS') return '/finance/settings';

  const pages = FIRST_PAGES[key];
  if (!pages) return landingRouteForRole(role);
  if (key === 'SUPPLYCHAIN' && role === 'Storekeeper') return '/spare-parts';

  const open = OFFICE_ROLES.includes(role) ? pages : pages.filter(p => p !== 'sales/orders' && p !== 'sales/despatch' && p !== 'sales/customers');
  const mine = new Set(menus.map(m => normalizeMenuPath(m.menuPath ?? '')));
  return '/' + (open.find(p => mine.has(p)) ?? open[0]);
}
