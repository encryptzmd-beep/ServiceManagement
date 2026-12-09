import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { AuthService } from '../../Auth/auth-service';
import { RegisterComponent } from './register-component';

describe('RegisterComponent invite link', () => {
  const create = (query: Record<string, string>, mobileOtp = false) => {
    const selfRegister = vi.fn(() => of({ success: true, message: 'ok', data: { userId: 1 } }));
    const sendRegistrationEmailOtp = vi.fn(() => of({ success: true, message: 'sent' }));
    const verifyRegistrationEmailOtp = vi.fn(() => of({ success: true, message: 'verified' }));
    const getRegistrationOptions = vi.fn(() => of({ success: true, message: '', data: { mobileOtp } }));
    const sendRegistrationMobileOtp = vi.fn(() => of({ success: true, message: 'sms sent' }));
    const verifyRegistrationMobileOtp = vi.fn(() => of({ success: true, message: 'mobile verified' }));
    TestBed.configureTestingModule({
      imports: [RegisterComponent],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { selfRegister, sendRegistrationEmailOtp, verifyRegistrationEmailOtp, getRegistrationOptions, sendRegistrationMobileOtp, verifyRegistrationMobileOtp } },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(query) } } },
      ],
    });
    const fixture = TestBed.createComponent(RegisterComponent);
    fixture.detectChanges();
    return { fixture, selfRegister, sendRegistrationEmailOtp, verifyRegistrationEmailOtp, sendRegistrationMobileOtp, verifyRegistrationMobileOtp };
  };

  it('pre-fills the e-mail and sends the referral token', () => {
    const { fixture, selfRegister, sendRegistrationEmailOtp, verifyRegistrationEmailOtp } = create({ ref: 'abc', email: 'f@x.com' });
    const c = fixture.componentInstance;
    expect(c.email).toBe('f@x.com');
    c.fullName = 'Friend'; c.mobileNumber = '9876543210'; c.password = 'secret1'; c.confirmPassword = 'secret1';
    c.requestOtp();
    c.emailOtpCode = '123456';
    c.verifyOtp();
    c.register();
    expect(sendRegistrationEmailOtp).toHaveBeenCalledWith('f@x.com');
    expect(verifyRegistrationEmailOtp).toHaveBeenCalledWith('f@x.com', '123456');
    expect(selfRegister).toHaveBeenCalledWith(expect.objectContaining({ referralToken: 'abc', email: 'f@x.com' }));
    expect(selfRegister).toHaveBeenCalledWith(expect.objectContaining({ emailOtpCode: '123456' }));
  });

  it('sends the inviter key of a shared link', () => {
    const { fixture, selfRegister } = create({ inv: 'K7M2QX9PLR4T' });
    const c = fixture.componentInstance;
    c.fullName = 'F'; c.email = 'f@x.com'; c.mobileNumber = '9876543210'; c.password = 'secret1'; c.confirmPassword = 'secret1';
    c.requestOtp();
    c.emailOtpCode = '654321';
    c.verifyOtp();
    c.register();
    expect(selfRegister).toHaveBeenCalledWith(expect.objectContaining({ inviterKey: 'K7M2QX9PLR4T' }));
    expect((selfRegister.mock.calls[0] as any)[0].referralToken).toBeUndefined();
  });

  it('sends no token without a ref', () => {
    const { fixture, selfRegister } = create({});
    const c = fixture.componentInstance;
    c.fullName = 'F'; c.email = 'f@x.com'; c.mobileNumber = '9876543210'; c.password = 'secret1'; c.confirmPassword = 'secret1';
    c.requestOtp();
    c.emailOtpCode = '123456';
    c.verifyOtp();
    c.register();
    expect((selfRegister.mock.calls[0] as any)[0].referralToken).toBeUndefined();
  });

  it('does not create an account before an e-mail code is sent', () => {
    const { fixture, selfRegister } = create({});
    const c = fixture.componentInstance;
    c.fullName = 'F'; c.email = 'f@x.com'; c.mobileNumber = '9876543210'; c.password = 'secret1'; c.confirmPassword = 'secret1';
    c.emailOtpCode = '123456';
    c.register();
    expect(selfRegister).not.toHaveBeenCalled();
  });

  it('requires the e-mail code to be verified before account creation', () => {
    const { fixture, selfRegister, verifyRegistrationEmailOtp } = create({});
    const c = fixture.componentInstance;
    c.fullName = 'F'; c.email = 'f@x.com'; c.mobileNumber = '9876543210'; c.password = 'secret1'; c.confirmPassword = 'secret1';
    c.requestOtp();
    c.emailOtpCode = '123456';

    c.register();
    expect(selfRegister).not.toHaveBeenCalled();

    c.verifyOtp();
    c.register();
    expect(verifyRegistrationEmailOtp).toHaveBeenCalledWith('f@x.com', '123456');
    expect(selfRegister).toHaveBeenCalledWith(expect.objectContaining({ emailOtpCode: '123456' }));
  });

  it('does not ask for an SMS code while mobile verification is off', () => {
    const { fixture, selfRegister, sendRegistrationMobileOtp } = create({});
    const c = fixture.componentInstance;
    c.fullName = 'Anjali Menon'; c.email = 'anjali@example.invalid'; c.mobileNumber = '9876543210'; c.password = 'secret1'; c.confirmPassword = 'secret1';
    c.requestOtp();
    c.emailOtpCodeChanged('123456');
    c.register();
    expect(c.mobileOtpRequired()).toBe(false);
    expect(sendRegistrationMobileOtp).not.toHaveBeenCalled();
    expect((selfRegister.mock.calls[0] as any)[0].mobileOtpCode).toBeUndefined();
  });

  it('checks a full e-mail code as soon as it is filled in (autofill or paste)', () => {
    const { fixture, verifyRegistrationEmailOtp } = create({});
    const c = fixture.componentInstance;
    c.email = 'anjali@example.invalid';
    c.requestOtp();
    c.emailOtpCodeChanged('123 456');
    expect(c.emailOtpCode).toBe('123456');
    expect(verifyRegistrationEmailOtp).toHaveBeenCalledWith('anjali@example.invalid', '123456');
    expect(c.otpVerified()).toBe(true);
  });

  const fillAccount = (c: any) => {
    c.fullName = 'Anjali Menon'; c.email = 'anjali@example.invalid'; c.mobileNumber = '98765 43210';
    c.password = 'secret1'; c.confirmPassword = 'secret1';
  };
  const createButton = (fixture: any): HTMLButtonElement => {
    fixture.detectChanges(false); // ngModel fields set straight on the component
    return fixture.nativeElement.querySelector('button[type="submit"]');
  };

  it('keeps Create Account disabled until the e-mail or the mobile is verified', () => {
    const { fixture, selfRegister } = create({}, true);
    const c = fixture.componentInstance;
    fillAccount(c);
    expect(createButton(fixture).disabled).toBe(true);
    expect(fixture.nativeElement.querySelector('.verify-hint').textContent).toContain('e-mail or mobile');
    c.register();
    expect(selfRegister).not.toHaveBeenCalled();
    expect(c.fieldErrors()['emailOtpCode']).toContain('e-mail or mobile');
  });

  it('with SMS on, a verified mobile alone creates the account', () => {
    const { fixture, selfRegister, sendRegistrationMobileOtp, verifyRegistrationMobileOtp } = create({}, true);
    const c = fixture.componentInstance;
    expect(c.mobileOtpRequired()).toBe(true);
    fillAccount(c);
    c.requestMobileOtp();
    expect(sendRegistrationMobileOtp).toHaveBeenCalledWith('98765 43210');
    c.mobileOtpCodeChanged('654321');
    expect(verifyRegistrationMobileOtp).toHaveBeenCalledWith('98765 43210', '654321');
    expect(createButton(fixture).disabled).toBe(false);
    c.register();
    const sent = (selfRegister.mock.calls[0] as any)[0];
    expect(sent.mobileOtpCode).toBe('654321');
    expect(sent.emailOtpCode).toBeUndefined();
  });

  it('with SMS on, a verified e-mail alone creates the account', () => {
    const { fixture, selfRegister } = create({}, true);
    const c = fixture.componentInstance;
    fillAccount(c);
    c.requestOtp();
    c.emailOtpCodeChanged('123456');
    expect(createButton(fixture).disabled).toBe(false);
    c.register();
    const sent = (selfRegister.mock.calls[0] as any)[0];
    expect(sent.emailOtpCode).toBe('123456');
    expect(sent.mobileOtpCode).toBeUndefined();
  });

  it('with SMS on, an SMS code that is sent but not verified is pointed out', () => {
    const { fixture, selfRegister, verifyRegistrationMobileOtp } = create({}, true);
    const c = fixture.componentInstance;
    fillAccount(c);
    c.requestMobileOtp();
    verifyRegistrationMobileOtp.mockClear();
    c.register();
    expect(selfRegister).not.toHaveBeenCalled();
    expect(c.fieldErrors()['mobileOtpCode']).toBeTruthy();
    expect(c.fieldErrors()['emailOtpCode']).toBeUndefined();
  });

  it('with SMS off, the e-mail must be verified', () => {
    const { fixture } = create({});
    const c = fixture.componentInstance;
    fillAccount(c);
    expect(createButton(fixture).disabled).toBe(true);
    expect(fixture.nativeElement.querySelector('.verify-hint').textContent).toContain('Verify your e-mail address');
    c.requestOtp();
    c.emailOtpCodeChanged('123456');
    expect(createButton(fixture).disabled).toBe(false);
  });

  it('asks for a new SMS code when the mobile number changes', () => {
    const { fixture } = create({}, true);
    const c = fixture.componentInstance;
    c.mobileNumber = '9876543210';
    c.requestMobileOtp();
    c.mobileOtpCodeChanged('654321');
    expect(c.mobileOtpVerified()).toBe(true);
    c.mobileNumber = '9876543211';
    c.mobileChanged();
    expect(c.mobileOtpSent()).toBe(false);
    expect(c.mobileOtpVerified()).toBe(false);
  });

  it('shows where each code went only after it is sent, not when the page opens', () => {
    const { fixture } = create({}, true);
    const c = fixture.componentInstance;
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.otp-notice')).toBeNull();

    c.email = 'anjali@example.invalid';
    c.requestOtp();
    fixture.detectChanges();
    let note = fixture.nativeElement.querySelector('.otp-notice').textContent;
    expect(note).toContain('sent by e-mail to anjali@example.invalid');
    expect(note).not.toContain('SMS');

    c.mobileNumber = '98765 43210';
    c.requestMobileOtp();
    fixture.detectChanges();
    note = fixture.nativeElement.querySelector('.otp-notice').textContent;
    expect(note).toContain('sent by SMS to 9876543210');
  });
});
