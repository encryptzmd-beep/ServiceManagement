import { Component, OnInit, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { finalize } from 'rxjs';
import { PlatformSessionService, PlatformTrustedBrowser } from '../platform-session';
import { apiMessage } from '../platform-api';
import { passwordProblem } from '../set-password/platform-set-password';

/** My account: the signed-in platform user's details, trusted browsers (MainDB 65) and the password change. */
@Component({
  selector: 'app-platform-account',
  standalone: true,
  imports: [FormsModule, DatePipe],
  templateUrl: './platform-account.html',
  styleUrl: './platform-account.scss',
})
export class PlatformAccountComponent implements OnInit {
  readonly session = inject(PlatformSessionService);
  private router = inject(Router);

  current = '';
  next = '';
  confirm = '';
  busy = signal(false);
  error = signal('');

  /** Browsers that sign in without the e-mailed code. */
  browsers = signal<PlatformTrustedBrowser[]>([]);
  browsersBusy = signal(false);
  browsersError = signal('');

  ngOnInit(): void { this.loadBrowsers(); }

  loadBrowsers(): void {
    this.session.trustedBrowsers().subscribe({
      next: res => res.success ? this.browsers.set(res.data ?? []) : this.browsersError.set(res.message || 'Could not load the trusted browsers.'),
      error: err => this.browsersError.set(apiMessage(err, 'Could not load the trusted browsers.')),
    });
  }

  /** "Chrome on Windows" from the user agent; the raw text when unknown. */
  browserName(userAgent: string): string {
    const ua = userAgent || '';
    const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox'
      : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
    const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS'
      : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
    if (browser && os) return browser + ' on ' + os;
    return browser || os || 'Unknown browser';
  }

  forget(b: PlatformTrustedBrowser): void { this.runForget(this.session.forgetTrustedBrowser(b.id)); }
  forgetAll(): void { this.runForget(this.session.forgetAllTrustedBrowsers()); }

  private runForget(call: ReturnType<PlatformSessionService['forgetAllTrustedBrowsers']>): void {
    this.browsersError.set('');
    this.browsersBusy.set(true);
    call.pipe(finalize(() => this.browsersBusy.set(false))).subscribe({
      next: res => res.success ? this.loadBrowsers() : this.browsersError.set(res.message || 'Could not forget the browser.'),
      error: err => this.browsersError.set(apiMessage(err, 'Could not forget the browser.')),
    });
  }

  change(): void {
    this.error.set('');
    if (!this.current) { this.error.set('Enter your current password.'); return; }
    const problem = passwordProblem(this.next);
    if (problem) { this.error.set(problem); return; }
    if (this.next !== this.confirm) { this.error.set('The two new passwords are not the same.'); return; }
    if (this.next === this.current) { this.error.set('Choose a password different from the current one.'); return; }

    this.busy.set(true);
    this.session.changePassword(this.current, this.next).pipe(finalize(() => this.busy.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.error.set(res.message || 'Could not change the password.'); return; }
        this.current = this.next = this.confirm = '';
        // every session ended, this one too
        this.router.navigate(['/platform/login'], { queryParams: { notice: 'password-changed' } });
      },
      error: err => this.error.set(apiMessage(err, 'Could not change the password.')),
    });
  }
}
