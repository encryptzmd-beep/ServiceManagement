import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { CustomerAuthService } from '../../Services/customer-auth-service';
import { CustomerRegisterComponent } from './customer-register-component';

describe('CustomerRegisterComponent', () => {
  const create = (mobileOtp = false) => {
    const register = vi.fn(() => of({ success: true, message: 'ok', data: { message: 'ok' } }));
    const sendRegistrationEmailOtp = vi.fn(() => of({ success: true, message: 'sent' }));
    const sendRegistrationMobileOtp = vi.fn(() => of({ success: true, message: 'sms sent' }));
    const auth = {
      register,
      sendRegistrationEmailOtp,
      sendRegistrationMobileOtp,
      getRegistrationOptions: vi.fn(() => of({ success: true, message: '', data: { mobileOtp } })),
      hasTenantProject: vi.fn(() => false),
      clearTenantSelection: vi.fn(),
      loadTenantLogo: vi.fn(),
      tenantLogo: signal(''),
    };
    TestBed.configureTestingModule({
      imports: [CustomerRegisterComponent],
      providers: [
        provideRouter([]),
        { provide: CustomerAuthService, useValue: auth },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({}), queryParamMap: convertToParamMap({}) } } },
      ],
    });
    const fixture = TestBed.createComponent(CustomerRegisterComponent);
    fixture.detectChanges();
    return { c: fixture.componentInstance, register, sendRegistrationMobileOtp };
  };

  const fill = (c: CustomerRegisterComponent) => {
    c.fullName = 'Rahul Nair'; c.email = 'rahul@example.invalid'; c.mobileNumber = '9876543210';
    c.password = 'secret1'; c.confirmPassword = 'secret1';
    c.requestRegistrationOtp();
    c.emailOtpCode = c.digits('123 456');
  };

  it('should create', () => {
    expect(create().c).toBeTruthy();
  });

  it('sends no SMS code while mobile verification is off', () => {
    const { c, register } = create();
    fill(c);
    c.onSubmit();
    expect(c.mobileOtpRequired()).toBe(false);
    expect((register.mock.calls[0] as any)[0].MobileOtpCode).toBeUndefined();
    expect((register.mock.calls[0] as any)[0].EmailOtpCode).toBe('123456');
  });

  it('with SMS on, the e-mail code alone is enough', () => {
    const { c, register } = create(true);
    fill(c);
    expect(c.codeReady()).toBe(true);
    c.onSubmit();
    expect((register.mock.calls[0] as any)[0].EmailOtpCode).toBe('123456');
    expect((register.mock.calls[0] as any)[0].MobileOtpCode).toBeUndefined();
  });

  it('with SMS on, the SMS code alone is enough', () => {
    const { c, register, sendRegistrationMobileOtp } = create(true);
    c.fullName = 'Rahul Nair'; c.email = 'rahul@example.invalid'; c.mobileNumber = '9876543210';
    c.password = 'secret1'; c.confirmPassword = 'secret1';
    expect(c.codeReady()).toBe(false);
    c.onSubmit();
    expect(register).not.toHaveBeenCalled();

    c.requestMobileOtp();
    expect(sendRegistrationMobileOtp).toHaveBeenCalledWith('9876543210');
    c.mobileOtpCode = c.digits('654-321');
    expect(c.codeReady()).toBe(true);
    c.onSubmit();
    expect((register.mock.calls[0] as any)[0].MobileOtpCode).toBe('654321');
    expect((register.mock.calls[0] as any)[0].EmailOtpCode).toBeUndefined();
  });

  it('with SMS off, an SMS code is not enough', () => {
    const { c } = create(false);
    c.email = 'rahul@example.invalid'; c.mobileNumber = '9876543210';
    c.mobileOtpCode = '654321';
    expect(c.codeReady()).toBe(false);
  });
});
