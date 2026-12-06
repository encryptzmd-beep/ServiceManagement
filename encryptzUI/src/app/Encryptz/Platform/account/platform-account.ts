import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { finalize } from 'rxjs';
import { PlatformSessionService } from '../platform-session';
import { apiMessage } from '../platform-api';
import { passwordProblem } from '../set-password/platform-set-password';

/** My account: the signed-in platform user's details and the password change. */
@Component({
  selector: 'app-platform-account',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './platform-account.html',
  styleUrl: './platform-account.scss',
})
export class PlatformAccountComponent {
  readonly session = inject(PlatformSessionService);
  private router = inject(Router);

  current = '';
  next = '';
  confirm = '';
  busy = signal(false);
  error = signal('');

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
