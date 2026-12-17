import { moduleLanding } from './module-route';

describe('moduleLanding', () => {
  const menus = (...paths: string[]) => paths.map(menuPath => ({ menuPath }));

  it('opens Sales with the first page the person has', () => {
    expect(moduleLanding('SALES', 'Manager', menus('sales/orders', '/sales/quotations'))).toBe('/sales/orders');
    expect(moduleLanding('SALES', 'Manager', menus('/sales/quotations'))).toBe('/sales/quotations');
    expect(moduleLanding('SALES', 'Technician', menus('sales/orders', '/sales/quotations'))).toBe('/sales/quotations');
  });

  it('opens Supply Chain with Despatch, or the parts of a Storekeeper', () => {
    expect(moduleLanding('SUPPLYCHAIN', 'Admin')).toBe('/sales/despatch');
    expect(moduleLanding('SUPPLYCHAIN', 'Storekeeper')).toBe('/spare-parts');
    expect(moduleLanding('SUPPLYCHAIN', 'Technician', menus('spare-parts'))).toBe('/spare-parts');
  });

  it('keeps the first pages of CRM and Operations', () => {
    expect(moduleLanding('CRM', 'Manager')).toBe('/crm/dashboard');
    expect(moduleLanding('ACCOUNTS', 'CompanyAdmin')).toBe('/finance/settings');
    expect(moduleLanding('SERVICE', 'Admin')).toBe('/complaints/dashboard');
  });
});
