import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { AuthService } from '../../Auth/auth-service';
import { RegisterComponent } from './register-component';

describe('RegisterComponent invite link', () => {
  const create = (query: Record<string, string>) => {
    const selfRegister = vi.fn(() => of({ success: true, message: 'ok', data: { userId: 1 } }));
    const sendRegistrationEmailOtp = vi.fn(() => of({ success: true, message: 'sent' }));
    const verifyRegistrationEmailOtp = vi.fn(() => of({ success: true, message: 'verified' }));
    TestBed.configureTestingModule({
      imports: [RegisterComponent],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { selfRegister, sendRegistrationEmailOtp, verifyRegistrationEmailOtp } },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(query) } } },
      ],
    });
    const fixture = TestBed.createComponent(RegisterComponent);
    fixture.detectChanges();
    return { fixture, selfRegister, sendRegistrationEmailOtp, verifyRegistrationEmailOtp };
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
});
