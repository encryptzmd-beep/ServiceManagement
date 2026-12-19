import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { ApiService } from '../../Services/API/api-service';
import { FinanceService } from '../../Services/finance-service';
import { CustomersComponent } from './customers-component';

/** Customers › History › Finance (F1.7): the customer's ledger and its balance per branch. */
describe('CustomersComponent › Finance tab', () => {
  const ok = (data: any, message = '') => of({ success: true, message, data });
  const who = { customerId: 77, customerName: 'Rahul Nair', mobileNumber: '9847014821' };
  let api: any;
  let finance: any;

  const create = () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [CustomersComponent],
      providers: [provideRouter([]), { provide: ApiService, useValue: api }, { provide: FinanceService, useValue: finance }],
    });
    const f = TestBed.createComponent(CustomersComponent);
    f.detectChanges();
    return f;
  };
  const el = (f: any) => f.nativeElement as HTMLElement;
  const financeTabButton = (f: any) => Array.from(el(f).querySelectorAll('.cu-tab')).find(b => b.textContent?.trim() === 'Finance') as HTMLButtonElement | undefined;

  beforeEach(() => {
    api = {
      listCustomers: () => ok({ items: [], totalCount: 0, totalPages: 1 }),
      customerHistory: () => ok({ complaints: [], orders: [], quotations: [], totalComplaints: 0, totalOrders: 0, totalQuotations: 0 }),
    };
    finance = {
      getCustomerFinanceStatus: vi.fn(() => ok({ visible: true, canCreate: true })),
      getCustomerFinance: vi.fn(() => ok({
        ledger: { ledgerId: 31, name: 'Rahul Nair Edappally', groupName: 'Sundry Debtors', partyRole: 1, isBillWise: true, creditDays: 30,
                  creditLimit: 200000, creditLimitMode: 1, isActive: true, balance: 48500 },
        branches: [{ locationId: 5, locationName: 'HO – Kochi', opening: 32000, balance: 32000 },
                   { locationId: 6, locationName: 'Calicut', opening: 16500, balance: 16500 }],
      })),
      createLedgerForCustomer: vi.fn(() => ok({ ledgerId: 40, nameTaken: false }, 'Ledger created under Sundry Debtors.')),
    };
  });

  it('shows the ledger, the balance per branch and the total', () => {
    const f = create();
    f.componentInstance.openHistory(who);
    f.detectChanges();
    financeTabButton(f)!.click();
    f.detectChanges();
    expect(finance.getCustomerFinance).toHaveBeenCalledWith(77);
    const text = el(f).textContent!;
    expect(text).toContain('Rahul Nair Edappally');
    expect(text).toContain('Sundry Debtors');
    expect(text).toContain('48,500.00 Dr');
    expect(text).toContain('HO – Kochi');
    expect(text).toContain('Open in Finance');
    // asked once for the page, not per customer
    f.componentInstance.openHistory(who);
    expect(finance.getCustomerFinanceStatus).toHaveBeenCalledTimes(1);
  });

  it('has no Finance tab when Finance is off, or for a user without Finance', () => {
    finance.getCustomerFinanceStatus = vi.fn(() => ok({ visible: false, canCreate: false }));
    let f = create();
    f.componentInstance.openHistory(who);
    f.detectChanges();
    expect(financeTabButton(f)).toBeUndefined();

    finance.getCustomerFinanceStatus = vi.fn(() => throwError(() => ({ status: 500 })));
    f = create();
    f.componentInstance.openHistory(who);
    f.detectChanges();
    expect(financeTabButton(f)).toBeUndefined();
  });

  it('a customer without a ledger: Create ledger, and a taken name asks for another', () => {
    finance.getCustomerFinance = vi.fn(() => ok({ ledger: null, branches: [] }));
    finance.createLedgerForCustomer = vi.fn((_id: number, name: string | null) => name === null
      ? of({ success: false, message: '"Rahul Nair" is already the ledger of another customer (Kakkanad, 9895030117).', data: { ledgerId: 0, nameTaken: true } })
      : ok({ ledgerId: 40, nameTaken: false }, 'Ledger created under Sundry Debtors.'));
    const f = create();
    const c = f.componentInstance;
    c.openHistory(who);
    c.showFinance();
    f.detectChanges();
    expect(el(f).textContent).toContain('No Finance ledger yet');

    c.createLedger();
    f.detectChanges();
    expect(c.ledgerAsk()?.problem).toContain('already the ledger of another customer');
    expect(el(f).textContent).toContain('Ledger name');

    c.createLedger('  ');
    expect(c.ledgerAsk()?.problem).toBe('Type the ledger name');

    c.createLedger('Rahul Nair Edappally');
    expect(finance.createLedgerForCustomer).toHaveBeenLastCalledWith(77, 'Rahul Nair Edappally');
    expect(c.ledgerAsk()).toBeNull();
    expect(finance.getCustomerFinance).toHaveBeenCalledTimes(2);
  });

  it('only a user who may create ledgers sees Create ledger', () => {
    finance.getCustomerFinanceStatus = vi.fn(() => ok({ visible: true, canCreate: false }));
    finance.getCustomerFinance = vi.fn(() => ok({ ledger: null, branches: [] }));
    const f = create();
    f.componentInstance.openHistory(who);
    f.componentInstance.showFinance();
    f.detectChanges();
    expect(el(f).textContent).toContain('No Finance ledger yet');
    expect(el(f).textContent).not.toContain('Create ledger');
  });

  it('writes amounts in Indian style with Dr and Cr', () => {
    const c = create().componentInstance;
    expect(c.drCr(4850000)).toBe('48,50,000.00 Dr');
    expect(c.drCr(-1200.5)).toBe('1,200.50 Cr');
    expect(c.drCr(0)).toBe('0.00');
    expect(c.initials('Rahul Nair Edappally')).toBe('RN');
  });
});
