import { Injectable, inject, signal } from '@angular/core';
import { AuthService } from '../Auth/auth-service';

/**
 * The mobile of a Google account made with "Skip, verify later" (MainDB 63). Read once after sign-in;
 * the banner and My Profile show a reminder while needsVerify is true, and both open the same window.
 */
@Injectable({ providedIn: 'root' })
export class MobileVerifyService {
  private auth = inject(AuthService);

  /** The number to verify; empty = nothing to do (verified, or an account that never skipped). */
  readonly pendingMobile = signal('');
  /** The verify window is open. */
  readonly dialogOpen = signal(false);
  /** The banner was closed for this visit (it comes back after the next sign-in or reload). */
  readonly bannerHidden = signal(false);
  private loaded = false;

  /** Reads the status once per visit; a failed read shows nothing. */
  load(force = false): void {
    if (this.loaded && !force) return;
    this.loaded = true;
    // a reminder must never break the page it sits on
    try {
      this.auth.getMyMobileStatus().subscribe({
        next: res => this.pendingMobile.set(res?.success && res.data?.needsVerify ? res.data.mobileNumber : ''),
        error: () => this.pendingMobile.set('')
      });
    } catch {
      this.pendingMobile.set('');
    }
  }

  open(): void { if (this.pendingMobile()) this.dialogOpen.set(true); }
  close(): void { this.dialogOpen.set(false); }
  hideBanner(): void { this.bannerHidden.set(true); }

  /** After a successful code: no more reminders. */
  verified(): void {
    this.pendingMobile.set('');
    this.dialogOpen.set(false);
  }
}
