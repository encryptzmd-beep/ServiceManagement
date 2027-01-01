import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { CustomerAuthService } from '../../Services/customer-auth-service';
import { CustomerLoginComponent } from './customer-login-component';

describe('CustomerLoginComponent', () => {
  let component: CustomerLoginComponent;
  let fixture: ComponentFixture<CustomerLoginComponent>;

  beforeEach(async () => {
    // opened without a link: the customer is asked for the company code, and nothing is read from the API
    const auth = {
      hasTenantProject: () => false,
      clearTenantSelection: () => {},
      loadTenantLogo: () => {},
      tenantLogo: signal(''),
    };
    await TestBed.configureTestingModule({
      imports: [CustomerLoginComponent],
      providers: [
        provideRouter([]),
        { provide: CustomerAuthService, useValue: auth },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({}), queryParamMap: convertToParamMap({}) } } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(CustomerLoginComponent);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('says the account is ready after registering, with the e-mail filled in', () => {
    expect(component.accountReady()).toBe(false);
    window.history.replaceState({ accountReady: true, email: 'rahul@example.invalid' }, '');
    component.ngOnInit();
    expect(component.accountReady()).toBe(true);
    expect(component.email).toBe('rahul@example.invalid');
    window.history.replaceState({}, '');
  });
});
