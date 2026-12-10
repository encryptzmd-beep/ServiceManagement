import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { AuthService } from '../../Auth/auth-service';
import { LoginAdService } from '../../Services/login-ad-service';
import { LoginComponent } from './login-component';
import { GoogleSignInService } from '../../Auth/google-sign-in';

describe('LoginComponent', () => {
  let signedIn: [string, string][];
  let googleClick: ((credential: string) => void) | null;
  let renderedFor: string[];
  let googleResult: any;

  const create = async (ads: any[] = [], googleClientId = '') => {
    googleClick = null;
    renderedFor = [];
    signedIn = [];
    try { localStorage.removeItem('encryptz_remember_email'); } catch {}
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [LoginComponent],
      providers: [
        provideRouter([]),
        { provide: LoginAdService, useValue: { list: () => of({ success: true, message: '', data: ads }), imageUrl: () => '' } },
        {
          provide: GoogleSignInService,
          useValue: {
            renderButton: (_host: HTMLElement, clientId: string, onCredential: (c: string) => void) => {
              renderedFor.push(clientId);
              googleClick = onCredential;
              return Promise.resolve(true);
            },
          },
        },
        {
          provide: AuthService,
          useValue: {
            clearSession: () => {},
            getRegistrationOptions: () => of({ success: true, message: '', data: { mobileOtp: false, googleClientId } }),
            googleSignIn: (credential: string) => of(googleResult(credential)),
            loginWithCompanies: (email: string, password: string) => {
              signedIn.push([email, password]);
              return of({ success: false, message: 'Wrong password' });
            },
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(LoginComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture;
  };
  const el = (f: any): HTMLElement => f.nativeElement;

  it('renders the design: heading, brand panel and tabs', async () => {
    const f = await create();
    expect(el(f).querySelector('h1')!.textContent).toContain('Welcome Back');
    expect(el(f).textContent).toContain('Login to your ENCRYPTZ account and continue your journey.');
    expect(el(f).querySelector('.hero')).not.toBeNull();
    expect(el(f).textContent).toContain('All in One Platform.');
    expect(el(f).querySelector('app-login-ad-slider')!.classList).toContain('is-hidden');
  });

  it('shows the ad slider instead of the brand panel when there are login ads', async () => {
    const f = await create([{ loginAdId: 1, tag: '', title: 'Ad', body: '', buttonText: '', linkUrl: '', imageVersion: 1 }]);
    f.detectChanges();
    expect(el(f).querySelector('.hero')).toBeNull();
    expect(el(f).querySelector('app-login-ad-slider')!.classList).not.toContain('is-hidden');
  });

  it('still signs in with email and password', async () => {
    const f = await create();
    const email = el(f).querySelector('#login-email') as HTMLInputElement;
    const password = el(f).querySelector('#login-password') as HTMLInputElement;
    email.value = 'a@b.com'; email.dispatchEvent(new Event('input'));
    password.value = 'secret'; password.dispatchEvent(new Event('input'));
    (el(f).querySelector('button[type="submit"]') as HTMLButtonElement).click();
    f.detectChanges();

    expect(signedIn).toEqual([['a@b.com', 'secret']]);
    expect(el(f).textContent).toContain('Wrong password');
  });

  it('still opens the forgot password dialog', async () => {
    const f = await create();
    (el(f).querySelector('.forgot-link') as HTMLButtonElement).click();
    f.detectChanges();
    expect(el(f).textContent).toContain('Reset Password');
  });

  it('links Create an account to /register', async () => {
    const f = await create();
    const link = Array.from(el(f).querySelectorAll('a')).find(a => a.textContent!.includes('Create an account'));
    expect(link?.getAttribute('href')).toBe('/register');
  });

  // ── Continue with Google ──

  it('shows no Google button while Google sign-in is off', async () => {
    const f = await create();
    expect(el(f).querySelector('.google-button')).toBeNull();
    expect(renderedFor).toEqual([]);
  });

  it('draws the Google button with the client id from the settings', async () => {
    const f = await create([], '332475330022-abcdefghijklmno.apps.googleusercontent.com');
    f.detectChanges();
    await f.whenStable();
    expect(el(f).querySelector('.google-button')).not.toBeNull();
    expect(renderedFor).toEqual(['332475330022-abcdefghijklmno.apps.googleusercontent.com']);
  });

  it('a Google account with an account signs in and goes on to the company list', async () => {
    const f = await create([], '332475330022-abcdefghijklmno.apps.googleusercontent.com');
    f.detectChanges();
    await f.whenStable();
    const router = TestBed.inject(Router);
    const go = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    googleResult = () => ({ success: true, message: 'Login successful', data: { login: { userId: 7, isPlatformAdmin: false } } });
    googleClick!('google-id-token');
    expect(go).toHaveBeenCalledWith(['/select-company']);
  });

  it('a Google account without an account goes to Create Account with its details', async () => {
    const f = await create([], '332475330022-abcdefghijklmno.apps.googleusercontent.com');
    f.detectChanges();
    await f.whenStable();
    const router = TestBed.inject(Router);
    const go = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const signUp = { fullName: 'Anjali Menon', email: 'anjali@example.invalid' };
    googleResult = () => ({ success: true, message: 'Create your account', data: { signUp } });
    googleClick!('google-id-token');
    expect(go).toHaveBeenCalledWith(['/register'], expect.objectContaining({
      state: { googleCredential: 'google-id-token', googleSignUp: signUp }
    }));
  });

  it('a refused Google sign-in shows the reason', async () => {
    const f = await create([], '332475330022-abcdefghijklmno.apps.googleusercontent.com');
    f.detectChanges();
    await f.whenStable();
    googleResult = () => ({ success: false, message: 'Google sign-in failed. Try again, or use your e-mail and password.' });
    googleClick!('bad');
    expect(f.componentInstance.error()).toContain('Google sign-in failed');
  });
});
