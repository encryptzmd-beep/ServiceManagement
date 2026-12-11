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

describe('PlatformLoginComponent: Trust this browser', () => {
  const challenge = { success: true, message: '', data: { challenge: 'c'.repeat(43), maskedEmail: 'l***@gmail.com', validMinutes: 5 } };
  const trusted = { success: true, message: 'Signed in on a trusted browser.', data: { challenge: '', maskedEmail: 'l***@gmail.com', validMinutes: 0,
    session: { accessToken: 'a', expiresInSeconds: 900, me: {} } } };

  const create = (trustBrowserDays: number, loginAnswer: any = challenge) => {
    const session = {
      ensure: vi.fn(() => of(false)),
      loginOptions: vi.fn(() => of({ success: true, message: '', data: { googleClientId: '', trustBrowserDays } })),
      googleLogin: vi.fn(),
      login: vi.fn(() => of(loginAnswer)),
      verify: vi.fn(() => of({ success: true, message: '', data: {} })),
    };
    const navigateByUrl = vi.fn();
    TestBed.configureTestingModule({
      imports: [PlatformLoginComponent],
      providers: [
        { provide: PlatformSessionService, useValue: session },
        { provide: GoogleSignInService, useValue: { renderButton: vi.fn(() => Promise.resolve(true)) } },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({}) } } },
        { provide: Router, useValue: { navigateByUrl } },
      ],
    });
    const fixture = TestBed.createComponent(PlatformLoginComponent);
    fixture.detectChanges();
    const c = fixture.componentInstance;
    c.email = 'leo@example.com';
    c.password = 'Kerala2026Blue';
    return { fixture, session, navigateByUrl, c };
  };
  const el = (f: any) => f.nativeElement as HTMLElement;

  it('shows no tick box while trusting is off, and never asks the server to trust', () => {
    const { fixture, session, c } = create(0);
    c.signIn(); fixture.detectChanges();
    expect(c.step()).toBe('code');
    expect(el(fixture).querySelector('.pl-trust')).toBeNull();
    c.code = '123456'; c.verify();
    expect(session.verify).toHaveBeenCalledWith('c'.repeat(43), '123456', false);
  });

  it('offers "Trust this browser for 30 days", ticked, and sends it with the code', async () => {
    const { fixture, session, c } = create(30);
    c.signIn(); fixture.detectChanges();
    await fixture.whenStable(); fixture.detectChanges();   // ngModel writes the tick after a turn
    const box = el(fixture).querySelector('.pl-trust') as HTMLElement;
    expect(box.textContent).toContain('Trust this browser for 30 days');
    expect((box.querySelector('input') as HTMLInputElement).checked).toBe(true);
    c.code = '123456'; c.verify();
    expect(session.verify).toHaveBeenCalledWith('c'.repeat(43), '123456', true);
  });

  it('an untick is sent as no trust', () => {
    const { fixture, session, c } = create(30);
    c.signIn(); fixture.detectChanges();
    c.trustBrowser = false;
    c.code = '123456'; c.verify();
    expect(session.verify).toHaveBeenCalledWith('c'.repeat(43), '123456', false);
  });

  it('a trusted browser goes straight in after the password, with no code step', () => {
    const { fixture, navigateByUrl, c } = create(30, trusted);
    c.signIn(); fixture.detectChanges();
    expect(c.step()).toBe('password');
    expect(navigateByUrl).toHaveBeenCalled();
    expect(c.password).toBe('');
  });
});
