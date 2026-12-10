import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { AuthService } from '../../Auth/auth-service';
import { MobileVerifyService } from '../../Services/mobile-verify-service';
import { MobileVerifyComponent } from './mobile-verify';

describe('MobileVerifyComponent', () => {
  const create = (needsVerify: boolean, verifyAnswer: any = { success: true, message: 'Mobile number verified.', data: { mobileNumber: '9876543210', needsVerify: false } }) => {
    const getMyMobileStatus = vi.fn(() => of({ success: true, message: '', data: { mobileNumber: '9876543210', needsVerify } }));
    const sendMyMobileCode = vi.fn(() => of({ success: true, message: 'Verification code sent by SMS.' }));
    const verifyMyMobile = vi.fn(() => of(verifyAnswer));
    TestBed.configureTestingModule({
      imports: [MobileVerifyComponent],
      providers: [{ provide: AuthService, useValue: { getMyMobileStatus, sendMyMobileCode, verifyMyMobile } }]
    });
    const fixture = TestBed.createComponent(MobileVerifyComponent);
    fixture.detectChanges();
    return { fixture, getMyMobileStatus, sendMyMobileCode, verifyMyMobile, mv: TestBed.inject(MobileVerifyService) };
  };
  const el = (f: any) => f.nativeElement as HTMLElement;

  it('shows nothing for an account with nothing to verify', () => {
    const { fixture, getMyMobileStatus } = create(false);
    expect(getMyMobileStatus).toHaveBeenCalled();
    expect(el(fixture).querySelector('.mvb')).toBeNull();
  });

  it('reminds an account that skipped, and the strip can be hidden', () => {
    const { fixture, mv } = create(true);
    expect(el(fixture).querySelector('.mvb')?.textContent).toContain('Your mobile 9876543210 is not verified yet.');
    (el(fixture).querySelector('.mvb-close') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el(fixture).querySelector('.mvb')).toBeNull();
    expect(mv.pendingMobile()).toBe('9876543210');
  });

  it('Verify now sends the code; the right code verifies and the reminder goes', () => {
    const { fixture, sendMyMobileCode, verifyMyMobile, mv } = create(true);
    (el(fixture).querySelector('.mvb-link') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(sendMyMobileCode).toHaveBeenCalledTimes(1);
    expect(el(fixture).querySelector('.mvd')?.textContent).toContain('We sent a 6-digit code by SMS to');
    fixture.componentInstance.code = '123456';
    fixture.componentInstance.verify();
    fixture.detectChanges();
    expect(verifyMyMobile).toHaveBeenCalledWith('123456');
    expect(mv.pendingMobile()).toBe('');
    expect(el(fixture).querySelector('.mvd')).toBeNull();
    expect(el(fixture).querySelector('.mvb')).toBeNull();
  });

  it('a wrong code keeps the window open with the reason', () => {
    const { fixture, mv } = create(true, { success: false, message: 'The mobile verification code is invalid or expired' });
    mv.open();
    fixture.detectChanges();
    fixture.componentInstance.code = '000000';
    fixture.componentInstance.verify();
    fixture.detectChanges();
    expect(el(fixture).querySelector('.mvd-error')?.textContent).toContain('invalid or expired');
    expect(mv.pendingMobile()).toBe('9876543210');
  });

  it('opened from My Profile (the service), the code is sent once', () => {
    const { fixture, sendMyMobileCode, mv } = create(true);
    mv.open();
    fixture.detectChanges();
    mv.close();
    fixture.detectChanges();
    mv.open();
    fixture.detectChanges();
    expect(sendMyMobileCode).toHaveBeenCalledTimes(1);
  });
});
