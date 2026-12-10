import { Component, DestroyRef, Input, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../../Auth/auth-service';
import { MobileVerifyService } from '../../Services/mobile-verify-service';

/**
 * "Your mobile … is not verified yet. Verify now" and the window that sends and checks the SMS code.
 * Shown only for a Google account made with "Skip, verify later"; nothing is blocked meanwhile.
 * A plain strip in the page flow, so nothing is covered; it wraps on a phone.
 */
@Component({
  selector: 'app-mobile-verify',
  standalone: true,
  imports: [FormsModule],
  template: `
    @if (mv.pendingMobile() && !mv.bannerHidden() && showBanner) {
      <div class="mvb" role="status">
        <span class="material-icons" aria-hidden="true">phone_iphone</span>
        <p>Your mobile {{ mv.pendingMobile() }} is not verified yet. <button type="button" class="mvb-link" (click)="openDialog()">Verify now</button></p>
        <button type="button" class="mvb-close" (click)="mv.hideBanner()" aria-label="Hide this reminder"><span class="material-icons" aria-hidden="true">close</span></button>
      </div>
    }

    @if (mv.dialogOpen()) {
      <div class="mvd-backdrop" (click)="closeDialog()">
        <div class="mvd" role="dialog" aria-modal="true" aria-labelledby="mvd-title" (click)="$event.stopPropagation()">
          <div class="mvd-icon" aria-hidden="true"><span class="material-icons">phone_iphone</span></div>
          <h2 id="mvd-title">Verify your mobile</h2>
          <p class="mvd-sub">
            @if (sent()) { We sent a 6-digit code by SMS to <strong>{{ mv.pendingMobile() }}</strong> }
            @else { A 6-digit code goes by SMS to <strong>{{ mv.pendingMobile() }}</strong> }
          </p>
          <form (ngSubmit)="verify()" novalidate>
            <input class="mvd-code" name="code" [(ngModel)]="code" inputmode="numeric" maxlength="6"
                   autocomplete="one-time-code" placeholder="6-digit code" aria-label="Six-digit SMS code"
                   [disabled]="busy() || !sent()" />
            @if (error()) { <div class="mvd-error" role="alert">{{ error() }}</div> }
            <button type="submit" class="mvd-btn" [disabled]="busy() || !sent() || code.trim().length !== 6">Verify</button>
          </form>
          <p class="mvd-resend">Didn't receive the code?
            <button type="button" class="mvb-link" (click)="send()" [disabled]="busy() || resendIn() > 0">
              Resend code @if (resendIn() > 0) { ({{ resendIn() }}s) }
            </button>
          </p>
          <button type="button" class="mvd-later" (click)="closeDialog()">Not now</button>
        </div>
      </div>
    }
  `,
  styles: [`
    :host { display: block; }
    .mvb { display: flex; align-items: center; gap: 10px; margin: 0 0 12px; padding: 9px 12px; border: 1px solid #F3D48A;
           background: #FFF6E0; color: #7A5300; border-radius: 8px; font-size: 13px; }
    .mvb p { flex: 1; margin: 0; min-width: 0; }
    .mvb .material-icons { font-size: 20px; }
    .mvb-link { border: 0; background: none; padding: 0; font: inherit; font-weight: 600; color: #1D4ED8; text-decoration: underline; cursor: pointer; }
    .mvb-link:disabled { color: #8A94A6; text-decoration: none; cursor: default; }
    .mvb-close { border: 0; background: none; color: #7A5300; cursor: pointer; display: flex; padding: 2px; }
    .mvb-close .material-icons { font-size: 18px; }
    .mvd-backdrop { position: fixed; inset: 0; z-index: 1200; background: rgba(15, 27, 61, 0.45); display: flex;
                    align-items: center; justify-content: center; padding: 16px; }
    .mvd { width: 100%; max-width: 380px; background: #fff; border-radius: 14px; padding: 22px; text-align: center;
           box-shadow: 0 14px 40px rgba(15, 40, 90, 0.18); color: #0F1B3D; }
    .mvd-icon { margin: 0 auto; width: 52px; height: 52px; border-radius: 14px; background: #EAF1F8; color: #1b4a7a;
                display: flex; align-items: center; justify-content: center; }
    .mvd h2 { margin: 12px 0 4px; font-size: 19px; }
    .mvd-sub { margin: 0 0 14px; font-size: 13px; color: #5A6578; }
    .mvd-code { width: 100%; height: 46px; border: 1.5px solid #DCE3EC; border-radius: 10px; background: #F7F9FC;
                text-align: center; font-size: 22px; font-weight: 700; letter-spacing: 0.35em; color: #0F1B3D; }
    .mvd-code:focus { outline: none; border-color: #1b4a7a; background: #fff; box-shadow: 0 0 0 3px rgba(27, 74, 122, 0.14); }
    .mvd-error { margin-top: 8px; padding: 8px 10px; border: 1px solid #F5C2C0; background: #FDECEC; color: #B42318;
                 border-radius: 8px; font-size: 12.5px; text-align: left; }
    .mvd-btn { width: 100%; height: 42px; margin-top: 12px; border: 0; border-radius: 8px; background: #d42b2b; color: #fff;
               font: inherit; font-weight: 600; font-size: 14.5px; cursor: pointer; }
    .mvd-btn:disabled { opacity: 0.6; cursor: not-allowed; }
    .mvd-resend { margin: 10px 0 0; font-size: 12.5px; color: #5A6578; }
    .mvd-later { width: 100%; height: 40px; margin-top: 10px; border: 1px solid #DCE3EC; border-radius: 8px; background: #fff;
                 color: #0F1B3D; font: inherit; font-weight: 600; font-size: 13.5px; cursor: pointer; }
  `]
})
export class MobileVerifyComponent {
  readonly mv = inject(MobileVerifyService);
  private auth = inject(AuthService);
  /** false = only the window, no strip. */
  @Input() showBanner = true;

  code = '';
  sent = signal(false);
  busy = signal(false);
  error = signal('');
  resendIn = signal(0);
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor() {
    // read again whenever a signed-in shell opens (another person may have signed in)
    this.mv.load(true);
    inject(DestroyRef).onDestroy(() => this.stopTimer());
    // the window opened (from the strip or from My Profile): the first code goes at once
    effect(() => {
      if (!this.mv.dialogOpen()) return;
      untracked(() => {
        this.error.set('');
        this.code = '';
        if (!this.sent()) this.send();
      });
    });
  }

  openDialog(): void {
    this.mv.open();
  }

  closeDialog(): void {
    if (this.busy()) return;
    this.mv.close();
  }

  send(): void {
    if (this.busy() || this.resendIn() > 0) return;
    this.busy.set(true);
    this.error.set('');
    this.auth.sendMyMobileCode().subscribe({
      next: res => {
        this.busy.set(false);
        if (!res.success) { this.error.set(res.message || 'Could not send the SMS code'); return; }
        this.sent.set(true);
        this.startTimer(30);
      },
      error: err => {
        this.busy.set(false);
        this.error.set(err.error?.message || 'Could not send the SMS code. Please try again.');
      }
    });
  }

  verify(): void {
    const code = this.code.trim();
    if (this.busy() || !/^\d{6}$/.test(code)) { this.error.set('Enter the six-digit code'); return; }
    this.busy.set(true);
    this.error.set('');
    this.auth.verifyMyMobile(code).subscribe({
      next: res => {
        this.busy.set(false);
        if (!res.success) { this.error.set(res.message || 'The code is invalid or expired'); return; }
        this.stopTimer();
        this.sent.set(false);
        this.mv.verified();
      },
      error: err => {
        this.busy.set(false);
        this.error.set(err.error?.message || 'Could not check the code. Please try again.');
      }
    });
  }

  private startTimer(seconds: number): void {
    this.stopTimer();
    this.resendIn.set(seconds);
    this.timer = setInterval(() => {
      const left = Math.max(0, this.resendIn() - 1);
      this.resendIn.set(left);
      if (left === 0) this.stopTimer();
    }, 1000);
  }

  private stopTimer(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.resendIn.set(0);
  }
}
