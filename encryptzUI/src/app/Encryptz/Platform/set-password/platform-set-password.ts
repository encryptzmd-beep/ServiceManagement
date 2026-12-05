import { Component, OnInit, PLATFORM_ID, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { PlatformSessionService } from '../platform-session';
import { apiMessage } from '../platform-api';
import { PlatformAuthArtComponent } from '../auth-art/platform-auth-art';

/** The same rules as the API (PlatformAuthRules.CheckPassword); null when acceptable. */
export function passwordProblem(password: string): string | null {
  if (password.length < 10) return 'Use at least 10 characters.';
  if (password.length > 128) return 'Use at most 128 characters.';
  if (!/\p{L}/u.test(password) || !/\d/.test(password)) return 'Use letters and at least one digit.';
  return null;
}

/**
 * The page of an invite or reset link (/platform/set-password?token=…). The token is taken
 * out of the address bar at once, so it is not kept in the history or sent on as a referrer.
 */
@Component({
  selector: 'app-platform-set-password',
  standalone: true,
  imports: [FormsModule, RouterLink, PlatformAuthArtComponent],
  templateUrl: './platform-set-password.html',
  styleUrl: '../login/platform-login.scss',
})
export class PlatformSetPasswordComponent implements OnInit {
  private session = inject(PlatformSessionService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private browser = isPlatformBrowser(inject(PLATFORM_ID));

  private token = '';
  hasToken = signal(false);
  busy = signal(false);
  error = signal('');

  password = '';
  confirm = '';

  ngOnInit(): void {
    this.token = this.route.snapshot.queryParamMap.get('token') ?? '';
    this.hasToken.set(/^[A-Za-z0-9_-]{20,200}$/.test(this.token));
    if (this.browser && this.token)
      history.replaceState(history.state, '', '/platform/set-password');
  }

  save(): void {
    this.error.set('');
    const problem = passwordProblem(this.password);
    if (problem) { this.error.set(problem); return; }
    if (this.password !== this.confirm) { this.error.set('The two passwords are not the same.'); return; }

    this.busy.set(true);
    this.session.setPassword(this.token, this.password).pipe(finalize(() => this.busy.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.error.set(res.message || 'Could not set the password.'); return; }
        this.password = this.confirm = '';
        this.router.navigate(['/platform/login'], { queryParams: { notice: 'password-set' } });
      },
      error: err => this.error.set(apiMessage(err, 'Could not set the password.')),
    });
  }
}
