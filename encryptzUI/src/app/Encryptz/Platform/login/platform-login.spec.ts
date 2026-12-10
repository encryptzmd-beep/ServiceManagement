import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { PlatformSessionService } from '../platform-session';
import { GoogleSignInService } from '../../Auth/google-sign-in';
import { PlatformLoginComponent } from './platform-login';

describe('PlatformLoginComponent: Continue with Google', () => {
  let googleClick: ((credential: string) => void) | null = null;

  const create = (googleClientId: string, googleAnswer: any = { success: true, message: '', data: { challenge: 'c'.repeat(43), maskedEmail: 'l***@gmail.com', validMinutes: 10 } }) => {
    googleClick = null;
    const session = {
      ensure: vi.fn(() => of(false)),
      loginOptions: vi.fn(() => of({ success: true, message: '', data: { googleClientId } })),
      googleLogin: vi.fn(() => of(googleAnswer)),
      login: vi.fn(),
      verify: vi.fn(() => of({ success: true, message: '', data: {} })),
    };
    const renderButton = vi.fn((_host: HTMLElement, _id: string, onCredential: (c: string) => void) => {
      googleClick = onCredential;
      return Promise.resolve(true);
    });
    TestBed.configureTestingModule({
      imports: [PlatformLoginComponent],
      providers: [
        { provide: PlatformSessionService, useValue: session },
        { provide: GoogleSignInService, useValue: { renderButton } },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({}) } } },
        { provide: Router, useValue: { navigateByUrl: vi.fn() } },
      ],
    });
    const fixture = TestBed.createComponent(PlatformLoginComponent);
    fixture.detectChanges();
    fixture.detectChanges();
    return { fixture, session, renderButton };
  };
  const el = (f: any) => f.nativeElement as HTMLElement;

  it('shows no Google button while it is off for the console', () => {
    const { fixture, renderButton } = create('');
    expect(el(fixture).querySelector('.pl-google')).toBeNull();
    expect(renderButton).not.toHaveBeenCalled();
    expect(el(fixture).querySelector('#pl-password')).not.toBeNull();
  });

  it('draws Google under the password form when switched on', () => {
    const { fixture, renderButton } = create('332475330022-abcdefghijklmno.apps.googleusercontent.com');
    expect(el(fixture).querySelector('.pl-or')?.textContent).toContain('OR');
    expect(el(fixture).querySelector('.pl-google')).not.toBeNull();
    expect(renderButton).toHaveBeenCalledWith(expect.anything(), '332475330022-abcdefghijklmno.apps.googleusercontent.com', expect.any(Function));
  });

  it('Google leads to the e-mailed code step, not straight in', () => {
    const { fixture, session } = create('332475330022-abcdefghijklmno.apps.googleusercontent.com');
    googleClick!('google-id-token');
    fixture.detectChanges();
    expect(session.googleLogin).toHaveBeenCalledWith('google-id-token');
    expect(fixture.componentInstance.step()).toBe('code');
    expect(el(fixture).textContent).toContain('l***@gmail.com');
    expect(TestBed.inject(Router).navigateByUrl).not.toHaveBeenCalled();
  });

  it('a Google account that is not a platform user is refused on the sign-in step', () => {
    const { fixture } = create('332475330022-abcdefghijklmno.apps.googleusercontent.com',
      { success: false, message: 'This Google account cannot sign in to the platform console.', data: null });
    googleClick!('google-id-token');
    fixture.detectChanges();
    expect(fixture.componentInstance.step()).toBe('password');
    expect(el(fixture).querySelector('.pl-error')?.textContent).toContain('cannot sign in to the platform console');
  });

  it('after Google, Send a new code goes back to ask Google again (no password)', () => {
    const { fixture, session } = create('332475330022-abcdefghijklmno.apps.googleusercontent.com');
    googleClick!('google-id-token');
    fixture.componentInstance.resend();
    fixture.detectChanges();
    expect(session.login).not.toHaveBeenCalled();
    expect(fixture.componentInstance.step()).toBe('password');
    expect(el(fixture).querySelector('.pl-info')?.textContent).toContain('Continue with Google again');
  });
});
