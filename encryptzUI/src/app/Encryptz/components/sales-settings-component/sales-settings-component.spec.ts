import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { CrmService } from '../../Services/crm-service';
import { SalesSettingsComponent } from './sales-settings-component';

describe('SalesSettingsComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  let crm: any;

  const create = () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [SalesSettingsComponent], providers: [provideRouter([]), { provide: CrmService, useValue: crm }] });
    const fixture = TestBed.createComponent(SalesSettingsComponent);
    fixture.detectChanges();
    return fixture;
  };

  beforeEach(() => {
    crm = {
      getPrintSettings: () => ok({ 'Print.QuotationValidity': '14d', 'Print.QuotationPrices': 'inclusive' }),
      saveQuotationDefaults: vi.fn(() => ok(2)),
    };
  });

  it('shows the quotation defaults and saves a change', () => {
    const f = create();
    const c = f.componentInstance;
    expect(c.validity()).toBe('14d');
    expect(c.prices()).toBe('inclusive');
    expect(c.defaultsChanged()).toBe(false);
    expect((f.nativeElement as HTMLElement).textContent).toContain('Quotation defaults');

    c.validity.set('1m');
    c.prices.set('exclusive');
    expect(c.defaultsChanged()).toBe(true);
    c.saveDefaults();
    expect(crm.saveQuotationDefaults).toHaveBeenCalledWith({ validity: '1m', prices: 'exclusive' });
    expect(c.defaultsChanged()).toBe(false);
  });
});
