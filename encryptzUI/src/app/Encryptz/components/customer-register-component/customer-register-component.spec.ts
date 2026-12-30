import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { of, throwError } from 'rxjs';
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
    return { fixture, c: fixture.componentInstance, register, sendRegistrationMobileOtp };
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

  /** The mobile is a customer the office added: the API answers 400 with the state. */
  const refuse = (register: any, state: string, maskedEmail?: string) =>
    register.mockReturnValueOnce(throwError(() => ({ status: 400, error: { success: false, message: 'refused', data: { state, maskedEmail } } })));
  const known = (fixture: any) => { fixture.detectChanges(); return (fixture.nativeElement.querySelector('.known')?.textContent ?? '').replace(/\s+/g, ' ').trim(); };

  it('a customer the office added needs the SMS code, then signs in with the new e-mail', () => {
    const { fixture, c, register } = create(true);
    const go = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    c.tenantSelected.set(true);
    fill(c);
    refuse(register, 'NeedMobileCode');
    c.onSubmit();
    expect(known(fixture)).toContain('You are already a customer here. Press Send SMS code');
    expect(c.errorMessage()).toBeNull();
    expect(c.codeReady()).toBe(false);                    // the e-mail code is not enough here
    c.requestMobileOtp();
    c.mobileOtpCode = '654321';
    expect(known(fixture)).toContain('Enter the SMS code sent to this mobile');
    expect(c.codeReady()).toBe(true);
    register.mockReturnValueOnce(of({ success: true, message: 'ok', data: { message: 'ok', state: 'Ready' } }) as any);
    c.onSubmit();
    expect(go).toHaveBeenCalledWith(['/customer/login'], { state: { accountReady: true, email: 'rahul@example.invalid' } });
  });

  it('says that the mobile has an account, and forgets it when the mobile is changed', () => {
    const { fixture, c, register } = create(true);
    c.tenantSelected.set(true);
    fill(c);
    refuse(register, 'HasAccount', 'a•••@example.invalid');
    c.onSubmit();
    expect(known(fixture)).toContain('This mobile has an account already, with the e-mail a•••@example.invalid. Sign in');
    c.mobileChanged();
    expect(known(fixture)).toBe('');
  });

  it('with SMS off, sends the customer to the office for the e-mail', () => {
    const { fixture, c, register } = create();
    c.tenantSelected.set(true);
    fill(c);
    refuse(register, 'NoSms');
    c.onSubmit();
    expect(known(fixture)).toContain('Ask them to add it first');
  });

  it('shows the reason of any other refusal', () => {
    const { c, register } = create();
    fill(c);
    register.mockReturnValueOnce(throwError(() => ({ status: 400, error: { success: false, message: 'The verification code is invalid or expired' } })) as any);
    c.onSubmit();
    expect(c.errorMessage()).toBe('The verification code is invalid or expired');
    expect(c.existing()).toBeNull();
  });
});
