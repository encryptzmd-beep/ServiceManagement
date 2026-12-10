import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { AuthService } from '../../Auth/auth-service';
import { RegisterComponent } from './register-component';
import { GoogleSignInService } from '../../Auth/google-sign-in';

describe('RegisterComponent invite link', () => {
  let googleClick: ((credential: string) => void) | null = null;
  /** What auth/registration-check answers: by default nothing is taken. */
  let checkAnswer: any = { success: true, message: '', data: { emailTaken: false, mobileTaken: false } };
  beforeEach(() => { checkAnswer = { success: true, message: '', data: { emailTaken: false, mobileTaken: false } }; });
  const create = (query: Record<string, string>, mobileOtp = false, googleClientId = '', googleAnswer: any = null, googleVerifyLater = false) => {
    googleClick = null;
    const selfRegister = vi.fn(() => of({ success: true, message: 'ok', data: { userId: 1 } }));
    const sendRegistrationEmailOtp = vi.fn(() => of({ success: true, message: 'sent' }));
    const verifyRegistrationEmailOtp = vi.fn(() => of({ success: true, message: 'verified' }));
    const getRegistrationOptions = vi.fn(() => of({ success: true, message: '', data: { mobileOtp, googleClientId, googleVerifyLater } }));
    const googleSignIn = vi.fn(() => of(googleAnswer));
    const googleRegister = vi.fn(() => of({ success: true, message: 'Login successful', data: { userId: 9 } }));
    const renderButton = vi.fn((_host: HTMLElement, _clientId: string, onCredential: (c: string) => void) => {
      googleClick = onCredential;
      return Promise.resolve(true);
    });
    const sendRegistrationMobileOtp = vi.fn(() => of({ success: true, message: 'sms sent' }));
    const verifyRegistrationMobileOtp = vi.fn(() => of({ success: true, message: 'mobile verified' }));
    const checkRegistration = vi.fn(() => checkAnswer === 'http-error' ? throwError(() => new Error('offline')) : of(checkAnswer));
    TestBed.configureTestingModule({
      imports: [RegisterComponent],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { selfRegister, sendRegistrationEmailOtp, verifyRegistrationEmailOtp, getRegistrationOptions, sendRegistrationMobileOtp, verifyRegistrationMobileOtp, googleSignIn, googleRegister, checkRegistration } },
        { provide: GoogleSignInService, useValue: { renderButton } },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(query) } } },
      ],
    });
    const fixture = TestBed.createComponent(RegisterComponent);
    fixture.detectChanges();
    return { fixture, selfRegister, sendRegistrationEmailOtp, verifyRegistrationEmailOtp, sendRegistrationMobileOtp, verifyRegistrationMobileOtp, googleSignIn, googleRegister, renderButton, checkRegistration };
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
  it('with SMS on, nothing is created until the e-mail or the mobile is verified', () => {
    const { fixture, selfRegister } = create({}, true);
    const c = fixture.componentInstance;
    fillAccount(c);
    expect(c.contactVerified()).toBe(false);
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
    expect(c.contactVerified()).toBe(true);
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
    expect(c.contactVerified()).toBe(true);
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
    expect(c.contactVerified()).toBe(false);
    c.requestMobileOtp(); // not offered with SMS off; even so, a mobile code does not count
    c.requestOtp();
    c.emailOtpCodeChanged('123456');
    expect(c.contactVerified()).toBe(true);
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

  // ── the wizard ──

  const pane = (fixture: any) => { fixture.detectChanges(false); return fixture.nativeElement as HTMLElement; };

  it('step 1 checks the details and stays put while one is wrong', () => {
    const { fixture, sendRegistrationEmailOtp } = create({});
    const c = fixture.componentInstance;
    c.fullName = 'Anjali Menon'; c.email = 'anjali@example.invalid'; c.mobileNumber = '98765 43210';
    c.password = 'secret1'; c.confirmPassword = 'secret2';
    c.continueToVerify();
    expect(c.step()).toBe(1);
    expect(c.fieldErrors()['confirmPassword']).toContain('do not match');
    expect(sendRegistrationEmailOtp).not.toHaveBeenCalled();
    expect(pane(fixture).querySelector('.stepper-item.current')?.textContent).toContain('Details');
  });

  it('Create Account on step 1 sends the e-mail code and shows where it went; a full code creates the account', () => {
    const { fixture, sendRegistrationEmailOtp, selfRegister } = create({ ref: 'abc' });
    const c = fixture.componentInstance;
    fillAccount(c);
    c.continueToVerify();
    expect(c.step()).toBe(2);
    expect(sendRegistrationEmailOtp).toHaveBeenCalledWith('anjali@example.invalid');
    let el = pane(fixture);
    expect(el.querySelector('.step-verify h1')?.textContent).toContain('Verify your e-mail');
    expect(el.querySelector('.sent-to')?.textContent).toContain('We sent a 6-digit code to');
    expect(el.querySelector('.sent-to')?.textContent).toContain('anjali@example.invalid');
    expect(el.querySelectorAll('.code-box').length).toBe(6);
    expect(el.querySelector('.channel-switch')).toBeNull(); // SMS off

    c.codeChanged('123 456');
    expect(selfRegister).toHaveBeenCalledWith(expect.objectContaining({ emailOtpCode: '123456', referralToken: 'abc' }));
    expect(c.step()).toBe(3);
    el = pane(fixture);
    expect(el.querySelector('.step-done h1')?.textContent).toContain('Account created');
    expect(el.querySelector('.contact-list')?.textContent).toContain('Verified');
    expect(el.querySelector('.contact-list')?.textContent).toContain('Not verified'); // the mobile
  });

  // ── no duplicate accounts ──

  it('an e-mail that is already registered stops on step 1; no code is sent', () => {
    checkAnswer = { success: true, message: '', data: { emailTaken: true, mobileTaken: false } };
    const { fixture, checkRegistration, sendRegistrationEmailOtp, sendRegistrationMobileOtp, selfRegister } = create({}, true);
    const c = fixture.componentInstance;
    fillAccount(c);
    c.continueToVerify();
    expect(checkRegistration).toHaveBeenCalledWith('anjali@example.invalid', '98765 43210');
    expect(c.step()).toBe(1);
    expect(c.fieldErrors()['email']).toContain('already registered');
    expect(sendRegistrationEmailOtp).not.toHaveBeenCalled();
    expect(sendRegistrationMobileOtp).not.toHaveBeenCalled();
    expect(selfRegister).not.toHaveBeenCalled();
    expect(pane(fixture).querySelector('.field-error')?.textContent).toContain('already registered');
  });

  it('a mobile number that is already registered stops on step 1; no SMS is sent', () => {
    checkAnswer = { success: true, message: '', data: { emailTaken: false, mobileTaken: true } };
    const { fixture, sendRegistrationMobileOtp } = create({}, true);
    const c = fixture.componentInstance;
    fillAccount(c);
    c.continueToVerify();
    expect(c.step()).toBe(1);
    expect(c.fieldErrors()['mobileNumber']).toContain('already registered');
    expect(c.fieldErrors()['email']).toBeUndefined();
    expect(sendRegistrationMobileOtp).not.toHaveBeenCalled();
  });

  it('a check the server refuses is shown and nothing is sent', () => {
    checkAnswer = { success: false, message: 'Too many requests', data: null };
    const { fixture, sendRegistrationMobileOtp } = create({}, true);
    const c = fixture.componentInstance;
    fillAccount(c);
    c.continueToVerify();
    expect(c.step()).toBe(1);
    expect(c.error()).toBe('Too many requests');
    expect(sendRegistrationMobileOtp).not.toHaveBeenCalled();
  });

  it('when the check cannot be reached, the wizard goes on (the server checks again at the end)', () => {
    checkAnswer = 'http-error';
    const { fixture, sendRegistrationMobileOtp } = create({}, true);
    const c = fixture.componentInstance;
    fillAccount(c);
    c.continueToVerify();
    expect(c.step()).toBe(2);
    expect(sendRegistrationMobileOtp).toHaveBeenCalledTimes(1);
  });

  it('with SMS on, step 2 starts with the SMS code; the e-mail is a fallback and is verified later', () => {
    const { fixture, sendRegistrationMobileOtp, sendRegistrationEmailOtp, verifyRegistrationMobileOtp, selfRegister } = create({}, true);
    const c = fixture.componentInstance;
    fillAccount(c);
    c.continueToVerify();
    expect(c.channel()).toBe('sms');
    expect(sendRegistrationMobileOtp).toHaveBeenCalledWith('98765 43210');
    expect(sendRegistrationEmailOtp).not.toHaveBeenCalled();
    expect(pane(fixture).querySelector('.step-verify h1')?.textContent).toContain('Verify your mobile');
    expect(pane(fixture).querySelector('.channel-switch')?.textContent).toContain('Verify by e-mail instead');
    expect(pane(fixture).querySelector('.sent-to')?.textContent).toContain('by SMS to');
    expect(pane(fixture).querySelector('.sent-to')?.textContent).toContain('9876543210');
    c.codeChanged('654321');
    expect(verifyRegistrationMobileOtp).toHaveBeenCalledWith('98765 43210', '654321');
    const sent = (selfRegister.mock.calls[0] as any)[0];
    expect(sent.mobileOtpCode).toBe('654321');
    expect(sent.emailOtpCode).toBeUndefined();
    expect(c.step()).toBe(3);
    const list = pane(fixture).querySelector('.contact-list')?.textContent ?? '';
    expect(list).toContain('Verify later'); // the e-mail
    expect(list).toContain('Verified');     // the mobile
  });

  it('with SMS on, step 2 can switch to the e-mail code', () => {
    const { fixture, sendRegistrationEmailOtp } = create({}, true);
    const c = fixture.componentInstance;
    fillAccount(c);
    c.continueToVerify();
    c.switchChannel();
    expect(c.channel()).toBe('email');
    expect(sendRegistrationEmailOtp).toHaveBeenCalledWith('anjali@example.invalid');
  });

  it('Back keeps what was typed, and coming back does not send a second code', () => {
    const { fixture, sendRegistrationEmailOtp } = create({});
    const c = fixture.componentInstance;
    fillAccount(c);
    c.continueToVerify();
    c.backToDetails();
    expect(c.step()).toBe(1);
    expect(c.goingBack()).toBe(true);
    expect(c.fullName).toBe('Anjali Menon');
    c.continueToVerify();
    expect(sendRegistrationEmailOtp).toHaveBeenCalledTimes(1);
    // a changed e-mail needs its own code
    c.backToDetails();
    c.email = 'anjali.m@example.invalid'; c.emailChanged();
    c.continueToVerify();
    expect(sendRegistrationEmailOtp).toHaveBeenCalledTimes(2);
  });

  it('Resend waits for the countdown', () => {
    vi.useFakeTimers();
    try {
      const { fixture, sendRegistrationEmailOtp } = create({});
      const c = fixture.componentInstance;
      fillAccount(c);
      c.continueToVerify();
      expect(c.resendIn()).toBe(30);
      c.resendCode();
      expect(sendRegistrationEmailOtp).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(30000);
      expect(c.resendIn()).toBe(0);
      c.resendCode();
      expect(sendRegistrationEmailOtp).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('an account the server refuses stays on step 2 with the reason', () => {
    const { fixture, selfRegister } = create({});
    selfRegister.mockReturnValue(of({ success: false, message: 'This e-mail is already registered.' }) as any);
    const c = fixture.componentInstance;
    fillAccount(c);
    c.continueToVerify();
    c.codeChanged('123456');
    expect(c.step()).toBe(2);
    expect(pane(fixture).querySelector('.error-msg')?.textContent).toContain('already registered');
  });

  it('a wrong code shakes the boxes and shows the message', () => {
    const { fixture, verifyRegistrationEmailOtp, selfRegister } = create({});
    verifyRegistrationEmailOtp.mockReturnValue(of({ success: false, message: 'The verification code is invalid or expired' }) as any);
    const c = fixture.componentInstance;
    fillAccount(c);
    c.continueToVerify();
    c.codeChanged('111111');
    const el = pane(fixture);
    expect(el.querySelector('.code-boxes')?.classList).toContain('shake');
    expect(el.querySelector('.step-verify .field-error')?.textContent).toContain('invalid or expired');
    expect(selfRegister).not.toHaveBeenCalled();
  });

  // ── Continue with Google ──

  const clientId = '332475330022-abcdefghijklmno.apps.googleusercontent.com';
  const newPerson = { success: true, message: 'Create your account', data: { signUp: { fullName: 'Anjali Menon', email: 'anjali@example.invalid' } } };

  it('shows no Google button while Google sign-in is off', () => {
    const { fixture, renderButton } = create({});
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.google-button')).toBeNull();
    expect(renderButton).not.toHaveBeenCalled();
  });

  it('a Google account that has an account is signed in and goes on', () => {
    const { fixture, renderButton, googleSignIn } = create({}, false, clientId,
      { success: true, message: 'Login successful', data: { login: { userId: 7, isPlatformAdmin: false } } });
    fixture.detectChanges();
    expect(renderButton).toHaveBeenCalledWith(expect.anything(), clientId, expect.any(Function));
    const go = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    googleClick!('google-id-token');
    expect(googleSignIn).toHaveBeenCalledWith('google-id-token');
    expect(go).toHaveBeenCalledWith(['/select-company']);
  });

  it('a new Google account fills in name and e-mail, asks no password, verifies the mobile by SMS and is signed in', () => {
    const { fixture, googleRegister, sendRegistrationMobileOtp, sendRegistrationEmailOtp, selfRegister } = create({ inv: 'K7M2QX9PLR4T' }, true, clientId, newPerson);
    fixture.detectChanges();
    googleClick!('google-id-token');
    const c = fixture.componentInstance;
    expect(c.googleMode()).toBe(true);
    expect(c.fullName).toBe('Anjali Menon');
    expect(c.email).toBe('anjali@example.invalid');
    let el = pane(fixture);
    expect(el.querySelector('.google-note')?.textContent).toContain('anjali@example.invalid');
    expect(el.querySelector('input[name="password"]')).toBeNull();
    expect((el.querySelector('input[name="email"]') as HTMLInputElement).readOnly).toBe(true);

    c.mobileNumber = '98765 43210';
    c.continueToVerify();
    expect(c.step()).toBe(2);
    expect(c.channel()).toBe('sms');
    expect(sendRegistrationMobileOtp).toHaveBeenCalledWith('98765 43210');
    expect(sendRegistrationEmailOtp).not.toHaveBeenCalled();
    expect(pane(fixture).querySelector('.channel-switch')).toBeNull();

    c.codeChanged('654321');
    expect(googleRegister).toHaveBeenCalledWith(expect.objectContaining({
      credential: 'google-id-token', fullName: 'Anjali Menon', mobileNumber: '98765 43210', mobileOtpCode: '654321', inviterKey: 'K7M2QX9PLR4T'
    }));
    expect(selfRegister).not.toHaveBeenCalled();
    expect(c.step()).toBe(3);
    el = pane(fixture);
    expect(el.querySelector('.contact-list')?.textContent).not.toContain('Not verified');
    const go = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    expect(el.querySelector('.step-done .btn-primary')?.textContent).toContain('Continue');
    c.goToLogin();
    expect(go).toHaveBeenCalledWith(['/select-company']);
  });

  it('with SMS off, a new Google account is made as soon as the mobile is typed', () => {
    const { fixture, googleRegister, sendRegistrationMobileOtp } = create({}, false, clientId, newPerson);
    fixture.detectChanges();
    googleClick!('google-id-token');
    const c = fixture.componentInstance;
    c.mobileNumber = '9876543210';
    c.continueToVerify();
    expect(sendRegistrationMobileOtp).not.toHaveBeenCalled();
    expect((googleRegister.mock.calls[0] as any)[0].mobileOtpCode).toBeUndefined();
    expect(c.step()).toBe(3);
  });

  it('offers no Skip while verify later is off', () => {
    const { fixture } = create({}, true, clientId, newPerson);
    fixture.detectChanges();
    googleClick!('google-id-token');
    const c = fixture.componentInstance;
    c.mobileNumber = '9876543210';
    c.continueToVerify();
    fixture.detectChanges();
    expect(c.step()).toBe(2);
    expect(pane(fixture).querySelector('.btn-skip')).toBeNull();
  });

  it('Skip, verify later makes the Google account without the SMS code and shows Verify later', () => {
    const { fixture, googleRegister } = create({}, true, clientId, newPerson, true);
    fixture.detectChanges();
    googleClick!('google-id-token');
    const c = fixture.componentInstance;
    c.mobileNumber = '9876543210';
    c.continueToVerify();
    fixture.detectChanges();
    const skip = pane(fixture).querySelector('.btn-skip') as HTMLButtonElement;
    expect(skip?.textContent).toContain('Skip, verify later');
    skip.click();
    const sent = (googleRegister.mock.calls[0] as any)[0];
    expect(sent.verifyLater).toBe(true);
    expect(sent.mobileOtpCode).toBeUndefined();
    expect(c.step()).toBe(3);
    fixture.detectChanges();
    expect(pane(fixture).querySelector('.contact-list')?.textContent).toContain('Verify later');
  });

  it('the manual form never offers Skip', () => {
    const { fixture } = create({}, true, clientId, null, true);
    const c = fixture.componentInstance;
    c.fullName = 'Rahul Nair'; c.email = 'rahul@example.invalid'; c.mobileNumber = '9876543210';
    c.password = 'secret1'; c.confirmPassword = 'secret1';
    c.continueToVerify();
    fixture.detectChanges();
    expect(c.step()).toBe(2);
    expect(pane(fixture).querySelector('.btn-skip')).toBeNull();
    expect(pane(fixture).querySelector('.channel-switch')).not.toBeNull();
  });

  it('Use another e-mail goes back to the ordinary form', () => {
    const { fixture } = create({}, true, clientId, newPerson);
    fixture.detectChanges();
    googleClick!('google-id-token');
    const c = fixture.componentInstance;
    c.cancelGoogle();
    expect(c.googleMode()).toBe(false);
    expect(c.email).toBe('');
    expect(pane(fixture).querySelector('input[name="password"]')).not.toBeNull();
  });
});
