import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { finalize } from 'rxjs';
import { PlatformSessionService } from '../platform-session';
import { apiMessage } from '../platform-api';
import { safePlatformReturnUrl } from '../platform-guards';
import { PlatformAuthArtComponent } from '../auth-art/platform-auth-art';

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
    this.session.login(this.email.trim(), this.password).pipe(finalize(() => this.busy.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.error.set(res.message || 'Could not sign in.'); return; }
        this.challenge = res.data.challenge;
        this.maskedEmail.set(res.data.maskedEmail);
        this.code = '';
        this.step.set('code');
      },
      error: err => this.error.set(apiMessage(err, 'Could not sign in.')),
    });
  }

  verify(): void {
    this.error.set('');
    const code = this.code.replace(/\s/g, '');
    if (!/^\d{6}$/.test(code)) { this.error.set('Enter the 6-digit code from the e-mail.'); return; }

    this.busy.set(true);
    this.session.verify(this.challenge, code).pipe(finalize(() => this.busy.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.error.set(res.message || 'The code is not right.'); return; }
        this.password = '';
        this.goOn();
      },
      error: err => this.error.set(apiMessage(err, 'Could not check the code.')),
    });
  }

  /** A new code needs the password step again (the server allows one code a minute). */
  resend(): void {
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
