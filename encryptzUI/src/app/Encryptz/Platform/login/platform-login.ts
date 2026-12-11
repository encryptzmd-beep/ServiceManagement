import { Component, ElementRef, OnInit, effect, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { finalize } from 'rxjs';
import { PlatformSessionService } from '../platform-session';
import { apiMessage } from '../platform-api';
import { safePlatformReturnUrl } from '../platform-guards';
import { PlatformAuthArtComponent } from '../auth-art/platform-auth-art';
import { GoogleSignInService } from '../../Auth/google-sign-in';

type Step = 'password' | 'code' | 'forgot' | 'forgot-sent';

/**
 * Sign-in of the platform console: e-mail and password, then the 6-digit code e-mailed to
 * the user. Separate from the company login (/login). "Set or reset password" e-mails a link;
 * a new platform user uses the same page to set the first password.
 */
@Component({
  selector: 'app-platform-login',
  standalone: true,
  imports: [FormsModule, PlatformAuthArtComponent],
  templateUrl: './platform-login.html',
  styleUrl: './platform-login.scss',
})
export class PlatformLoginComponent implements OnInit {
  private session = inject(PlatformSessionService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private google = inject(GoogleSignInService);

  /** The Google client id; empty = no "Continue with Google" (Platform console › Settings › PlatformGoogleSignIn). */
  googleClientId = signal('');
  /** Google's script could not be loaded (blocked or offline): the button is left out. */
  googleUnavailable = signal(false);
  /** Days a browser may be trusted after the code (Platform console › Settings › PlatformTrustBrowserDays); 0 = no tick box. */
  trustBrowserDays = signal(0);
  /** "Trust this browser" on the code step: ticked by default when offered. */
  trustBrowser = true;
  /** The last code came from Google: "Send a new code" asks Google again instead of the password. */
  private viaGoogle = false;
  private googleButtonHost = viewChild<ElementRef<HTMLElement>>('googleButton');

  constructor() {
    // Google's button is drawn whenever the password step shows its place
    effect(() => {
      const host = this.googleButtonHost()?.nativeElement;
      const clientId = this.googleClientId();
      if (!host || !clientId) return;
      this.google.renderButton(host, clientId, credential => this.signInWithGoogle(credential))
        .then(ok => this.googleUnavailable.set(!ok));
    });
  }

  step = signal<Step>('password');
  busy = signal(false);
  checking = signal(true);
  error = signal('');
  info = signal('');

  email = '';
  password = '';
  code = '';
  maskedEmail = signal('');
  private challenge = '';

  ngOnInit(): void {
    const notice = this.route.snapshot.queryParamMap.get('notice');
    if (notice === 'password-changed') this.info.set('Your password was changed. Sign in with the new one.');
    if (notice === 'password-set') this.info.set('Your password is set. Sign in with it now.');

    this.session.loginOptions().subscribe({
      next: res => {
        this.googleClientId.set(res?.success ? (res.data?.googleClientId ?? '').trim() : '');
        this.trustBrowserDays.set(res?.success ? Math.max(0, Number(res.data?.trustBrowserDays) || 0) : 0);
      },
      error: () => { this.googleClientId.set(''); this.trustBrowserDays.set(0); },
    });

    // already signed in (refresh cookie): go straight on
    this.session.ensure().pipe(finalize(() => this.checking.set(false))).subscribe(ok => {
      if (ok) this.goOn();
    });
  }

  signIn(): void {
    this.error.set('');
    this.info.set('');
    if (!this.email.trim() || !this.password) { this.error.set('Enter your e-mail and password.'); return; }

    this.busy.set(true);
    this.viaGoogle = false;
    this.session.login(this.email.trim(), this.password).pipe(finalize(() => this.busy.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.error.set(res.message || 'Could not sign in.'); return; }
        if (res.data.session) { this.password = ''; this.goOn(); return; }   // trusted browser: no code
        this.toCodeStep(res.data.challenge, res.data.maskedEmail);
      },
      error: err => this.error.set(apiMessage(err, 'Could not sign in.')),
    });
  }

  /** Continue with Google: in place of the password; the e-mailed code follows. */
  signInWithGoogle(credential: string): void {
    if (this.busy()) return;
    this.error.set('');
    this.info.set('');
    this.busy.set(true);
    this.session.googleLogin(credential).pipe(finalize(() => this.busy.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.error.set(res.message || 'Could not sign in with Google.'); return; }
        if (res.data.session) { this.goOn(); return; }   // trusted browser: no code
        this.viaGoogle = true;
        this.toCodeStep(res.data.challenge, res.data.maskedEmail);
      },
      error: err => this.error.set(apiMessage(err, 'Could not sign in with Google.')),
    });
  }

  private toCodeStep(challenge: string, maskedEmail: string): void {
    this.challenge = challenge;
    this.maskedEmail.set(maskedEmail);
    this.code = '';
    this.step.set('code');
  }

  verify(): void {
    this.error.set('');
    const code = this.code.replace(/\s/g, '');
    if (!/^\d{6}$/.test(code)) { this.error.set('Enter the 6-digit code from the e-mail.'); return; }

    this.busy.set(true);
    this.session.verify(this.challenge, code, this.trustBrowserDays() > 0 && this.trustBrowser).pipe(finalize(() => this.busy.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.error.set(res.message || 'The code is not right.'); return; }
        this.password = '';
        this.goOn();
      },
      error: err => this.error.set(apiMessage(err, 'Could not check the code.')),
    });
  }

  /** A new code needs the password step again (the server allows one code a minute); after Google, Google again. */
  resend(): void {
    if (this.viaGoogle) { this.back(); this.info.set('Continue with Google again for a new code.'); return; }
    this.signIn();
  }

  back(): void {
    this.error.set('');
    this.code = '';
    this.step.set('password');
  }

  showForgot(): void {
    this.error.set('');
    this.info.set('');
    this.step.set('forgot');
  }

  sendLink(): void {
    this.error.set('');
    if (!this.email.trim().includes('@')) { this.error.set('Enter your e-mail.'); return; }

    this.busy.set(true);
    this.session.forgot(this.email.trim()).pipe(finalize(() => this.busy.set(false))).subscribe({
      next: res => res.success ? this.step.set('forgot-sent') : this.error.set(res.message || 'Could not send the link.'),
      error: err => this.error.set(apiMessage(err, 'Could not send the link.')),
    });
  }

  private goOn(): void {
    this.router.navigateByUrl(safePlatformReturnUrl(this.route.snapshot.queryParamMap.get('returnUrl')));
  }
}
