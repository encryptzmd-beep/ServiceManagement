import { CommonModule } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { AuthService } from '../../Auth/auth-service';
import { apiErrorMessage } from '../../Auth/api-error';
import { CompanyEntitlementApi, OwnerInvite } from '../../Auth/company-entitlement';
import { LoginBrandPanelComponent } from '../login-brand-panel/login-brand-panel';

/** The message of an invitation that can no longer be accepted, or null while it waits. */
export function ownerInviteClosed(state: string): string | null {
  switch (state) {
    case 'Waiting': return null;
    case 'Accepted': return 'This invitation has already been accepted. Sign in to open the company.';
    case 'Expired': return 'This invitation has expired. Ask Encryptz or your partner to send it again.';
    case 'Replaced': return 'A newer invitation was sent. Open the link of the latest e-mail.';
    default: return 'This invitation cannot be used.';
  }
}

/**
 * /owner-invite?token=: the owner of a company made on the platform accepts it. Signed out, the
 * page shows the company and the masked e-mail, with Sign in / Create account links that come
 * back here. Signed in with the invited e-mail, Accept makes the person the company's administrator.
 */
@Component({
  selector: 'app-owner-invite',
  standalone: true,
  imports: [CommonModule, RouterModule, LoginBrandPanelComponent],
  templateUrl: './owner-invite-component.html',
  styleUrl: './owner-invite-component.scss',
})
export class OwnerInviteComponent implements OnInit {
  private api = inject(CompanyEntitlementApi);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);
  auth = inject(AuthService);

  readonly token = (inject(ActivatedRoute).snapshot.queryParamMap.get('token') ?? '').trim();
  /** Where Sign in and Create account come back to. */
  readonly back = { next: `/owner-invite?token=${encodeURIComponent(this.token)}` };

  loading = signal(true);
  busy = signal(false);
  error = signal('');
  done = signal('');
  invite = signal<OwnerInvite | null>(null);
  /** Create account starts with the invited e-mail and name; handed over in the browser, never in the address. */
  readonly person = computed(() => ({ inviteEmail: this.invite()?.email ?? '', inviteName: this.invite()?.fullName ?? '' }));
  readonly closed = computed(() => this.invite() ? ownerInviteClosed(this.invite()!.inviteState) : null);

  ngOnInit(): void {
    if (!this.token) { this.loading.set(false); this.error.set('This invitation link is not valid.'); return; }
    this.api.ownerInvite(this.token).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: res => {
        this.loading.set(false);
        if (res.success && res.data) this.invite.set(res.data);
        else this.error.set(res.message || 'This invitation link is not valid.');
      },
      error: err => { this.loading.set(false); this.error.set(apiErrorMessage(err, 'The invitation could not be read.')); },
    });
  }

  accept(): void {
    this.busy.set(true);
    this.error.set('');
    this.api.acceptOwnerInvite(this.token).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: res => {
        this.busy.set(false);
        if (!res.success) { this.error.set(res.message || 'The invitation could not be accepted.'); return; }
        this.done.set(res.message || 'You are now the administrator of the company.');
        setTimeout(() => this.router.navigate(['/select-company']), 1500);
      },
      error: err => { this.busy.set(false); this.error.set(apiErrorMessage(err, 'The invitation could not be accepted.')); },
    });
  }
}
