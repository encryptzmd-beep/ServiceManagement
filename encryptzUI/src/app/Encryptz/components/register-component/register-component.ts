// Encryptz/components/register-component/register-component.ts
import { Component, DestroyRef, ElementRef, effect, inject, signal, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterModule, Router } from '@angular/router';
import { AuthService } from '../../Auth/auth-service';
import { LoginBrandPanelComponent } from '../login-brand-panel/login-brand-panel';
import { rememberPartnerCode } from '../../Auth/partner-referral';
import { GoogleSignInService } from '../../Auth/google-sign-in';
import { safeNextUrl } from '../../Auth/return-url';

/**
 * Create Account, as a three-step wizard:
 *  1. Details  (name, e-mail, mobile, password), one field per line
 *  2. Verify   (six-digit code by e-mail, or by SMS when Platform Admin has switched it on)
 *  3. Done     (account created; what was verified; on to sign in)
 *
 * "Continue with Google" (when Platform console › Settings › GoogleClientId is set): a Google
 * account that has an account here is signed in; a new one fills in name and e-mail from Google
 * (the e-mail is verified by Google, no password), adds the mobile, verifies it by SMS and is
 * signed in at once.
 */
@Component({
  selector: 'app-register',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, LoginBrandPanelComponent],
  templateUrl: './register-component.html',
  styleUrls: ['./register-component.scss'],
})
export class RegisterComponent {
  private auth = inject(AuthService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private destroyRef = inject(DestroyRef);
  private google = inject(GoogleSignInService);
  /** A Job Portal page to come back to after signing in (?next=). */
  private readonly next = safeNextUrl(this.route.snapshot.queryParamMap.get('next'));
  /** From the invite mail link (?ref=...&email=...); the server ignores a token that is not valid. */
  private referralToken = this.route.snapshot.queryParamMap.get('ref') ?? '';
  /** From a shared invite link (?inv=key); the server ignores a key that is not one. */
  private inviterKey = this.route.snapshot.queryParamMap.get('inv') ?? '';

  constructor() {
    this.destroyRef.onDestroy(() => this.stopResendTimer());
    // a sales partner's sign-up link (?partner=CODE): kept until the person creates their company
    rememberPartnerCode(this.route.snapshot.queryParamMap.get('partner'));
    // the mobile number needs an SMS code only when Platform Admin has switched it on
    this.auth.getRegistrationOptions().subscribe({
      next: res => {
        this.mobileOtpRequired.set(!!res?.success && !!res.data?.mobileOtp);
        this.googleClientId.set(res?.success ? (res.data?.googleClientId ?? '').trim() : '');
        this.googleVerifyLater.set(!!res?.success && !!res.data?.googleVerifyLater);
      },
      error: () => this.mobileOtpRequired.set(false)
    });

    // came from Sign in with a Google account that has no account yet
    const fromLogin = (typeof history !== 'undefined' ? history.state : null) as
      { googleCredential?: string; googleSignUp?: { fullName: string; email: string } } | null;
    if (fromLogin?.googleCredential && fromLogin.googleSignUp)
      this.startGoogleSignUp(fromLogin.googleCredential, fromLogin.googleSignUp);

    // Google's button is drawn whenever step 1 shows its place (also after Back)
    effect(() => {
      const host = this.googleButtonHost()?.nativeElement;
      const clientId = this.googleClientId();
      if (!host || !clientId) return;
      this.google.renderButton(host, clientId, credential => this.onGoogleCredential(credential))
        .then(ok => this.googleUnavailable.set(!ok));
    });
  }

  // ── Continue with Google ──
  /** The Google client id; empty = no Google button. */
  googleClientId = signal('');
  /** Google's script could not be loaded (blocked or offline). */
  googleUnavailable = signal(false);
  /** A new Google account may skip the SMS code (Platform console › Settings › GoogleSignUpVerifyLater). */
  googleVerifyLater = signal(false);
  /** The Google account was made with "Skip, verify later": the mobile is not verified yet. */
  skippedMobile = signal(false);
  /** Creating the account of a Google account: e-mail from Google, no password. */
  googleMode = signal(false);
  /** Signed in already (a Google account): step 3 goes on instead of to sign-in. */
  signedIn = signal(false);
  private googleCredential = '';
  private googleButtonHost = viewChild<ElementRef<HTMLElement>>('googleButton');

  /** The wizard: 1 details, 2 verify the e-mail or mobile, 3 account created. */
  step = signal<1 | 2 | 3>(1);
  /** Which way the step animates in: forward slides in from the right, back from the left. */
  goingBack = signal(false);
  /** The code checked on step 2: the e-mail code, or the SMS code (only when SMS is switched on). */
  channel = signal<'email' | 'sms'>('email');
  /** Seconds until the code of the current channel may be sent again. */
  resendIn = signal(0);
  private resendTimer: ReturnType<typeof setInterval> | null = null;
  readonly codeSlots = [0, 1, 2, 3, 4, 5];

  loading = signal(false);
  error = signal('');
  success = signal('');
  /** The message of each field that is wrong, shown under it; a field's message goes when it changes. */
  fieldErrors = signal<Record<string, string>>({});
  showPassword = signal(false);
  otpSent = signal(false);
  otpVerified = signal(false);
  /** Mobile verification by SMS (only when Platform Admin › Settings › RegistrationMobileOtp is true). */
  mobileOtpRequired = signal(false);
  mobileOtpSent = signal(false);
  mobileOtpVerified = signal(false);
  mobileOtpCode = '';
  private mobileOtpSentFor = '';

  /** The invited person, handed over by the owner invitation page (never in the address). */
  private readonly invited = (typeof history === 'undefined' ? null : history.state) as { inviteEmail?: string; inviteName?: string } | null;
  fullName = this.invited?.inviteName ?? '';
  email = this.route.snapshot.queryParamMap.get('email') ?? this.invited?.inviteEmail ?? '';
  emailOtpCode = '';
  private otpSentFor = '';
  mobileNumber = '';
  password = '';
  confirmPassword = '';

  /** Where the e-mail code went. */
  emailSentTo(): string {
    return this.otpSentFor;
  }

  /** Where the SMS code went: the digits of the number it was sent to. */
  mobileSentTo(): string {
    return this.mobileOtpSentFor;
  }

  clearError(field: string): void {
    if (this.fieldErrors()[field]) {
      const { [field]: _, ...rest } = this.fieldErrors();
      this.fieldErrors.set(rest);
    }
    this.error.set('');
  }

  emailChanged(): void {
    this.clearError('email');
    if (this.email.trim().toLowerCase() !== this.otpSentFor) {
      this.otpSent.set(false);
      this.otpVerified.set(false);
      this.otpSentFor = '';
      this.emailOtpCode = '';
    }
  }

  /** Digits only; a full six-digit code (typed, pasted or filled in from the keyboard suggestion) is checked at once. */
  emailOtpCodeChanged(value: string): void {
    this.emailOtpCode = onlyDigits(value).slice(0, 6);
    this.clearError('emailOtpCode');
    this.otpVerified.set(false);
    this.success.set('');
    if (this.emailOtpCode.length === 6 && !this.loading()) this.verifyOtp();
  }

  mobileChanged(): void {
    this.clearError('mobileNumber');
    if (onlyDigits(this.mobileNumber) !== this.mobileOtpSentFor) {
      this.mobileOtpSent.set(false);
      this.mobileOtpVerified.set(false);
      this.mobileOtpSentFor = '';
      this.mobileOtpCode = '';
    }
  }

  mobileOtpCodeChanged(value: string): void {
    this.mobileOtpCode = onlyDigits(value).slice(0, 6);
    this.clearError('mobileOtpCode');
    this.mobileOtpVerified.set(false);
    this.success.set('');
    if (this.mobileOtpCode.length === 6 && !this.loading()) this.verifyMobileOtp();
  }

  requestMobileOtp(): void {
    const mobile = this.mobileNumber.trim();
    if (!validMobile(mobile)) {
      this.fieldErrors.set({ ...this.fieldErrors(), mobileNumber: 'Enter a valid mobile number (10 digits)' });
      return;
    }
    this.loading.set(true);
    this.error.set('');
    this.success.set('');
    this.auth.sendRegistrationMobileOtp(mobile).subscribe({
      next: res => {
        this.loading.set(false);
        if (!res.success) {
          this.sendFailed('mobileNumber', res.message || 'Could not send the SMS code');
          return;
        }
        this.mobileOtpSentFor = onlyDigits(mobile);
        this.mobileOtpSent.set(true);
        this.mobileOtpVerified.set(false);
        this.mobileOtpCode = '';
        this.success.set(res.message || 'Verification code sent by SMS.');
        this.startResendTimer(60); // the server refuses a second SMS within one minute
      },
      error: err => {
        this.loading.set(false);
        this.sendFailed('mobileNumber', err.error?.message || 'Could not send the SMS code');
      }
    });
  }

  verifyMobileOtp(): void {
    const mobile = this.mobileNumber.trim();
    const code = this.mobileOtpCode.trim();
    if (!this.mobileOtpSent() || onlyDigits(mobile) !== this.mobileOtpSentFor) {
      this.fieldErrors.set({ ...this.fieldErrors(), mobileOtpCode: 'Send a code to this mobile number first' });
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      this.fieldErrors.set({ ...this.fieldErrors(), mobileOtpCode: 'Enter the six-digit SMS code' });
      return;
    }
    this.loading.set(true);
    this.error.set('');
    this.success.set('');
    this.auth.verifyRegistrationMobileOtp(mobile, code).subscribe({
      next: res => {
        this.loading.set(false);
        if (!res.success) {
          this.mobileOtpVerified.set(false);
          this.fieldErrors.set({ ...this.fieldErrors(), mobileOtpCode: res.message || 'The SMS code is invalid or expired' });
          return;
        }
        this.mobileOtpVerified.set(true);
        this.clearError('mobileOtpCode');
        this.success.set(res.message || 'Mobile number verified.');
        if (this.step() === 2) this.register();
      },
      error: err => {
        this.loading.set(false);
        this.mobileOtpVerified.set(false);
        this.fieldErrors.set({ ...this.fieldErrors(), mobileOtpCode: err.error?.message || 'Could not verify the SMS code' });
      }
    });
  }

  requestOtp(): void {
    const email = this.email.trim();
    if (!/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"'.]{2,}$/.test(email)) {
      this.fieldErrors.set({ ...this.fieldErrors(), email: 'Enter a valid e-mail address' });
      return;
    }

    this.loading.set(true);
    this.error.set('');
    this.success.set('');
    this.auth.sendRegistrationEmailOtp(email).subscribe({
      next: res => {
        this.loading.set(false);
        if (!res.success) {
          this.sendFailed('email', res.message || 'Could not send a verification code');
          return;
        }
        this.otpSentFor = email.toLowerCase();
        this.otpSent.set(true);
        this.otpVerified.set(false);
        this.emailOtpCode = '';
        this.success.set(res.message || 'Verification code sent. Check your e-mail.');
        this.startResendTimer(30);
      },
      error: err => {
        this.loading.set(false);
        this.sendFailed('email', err.error?.message || 'Could not send a verification code');
      }
    });
  }

  verifyOtp(): void {
    const email = this.email.trim();
    const code = this.emailOtpCode.trim();
    if (!this.otpSent() || email.toLowerCase() !== this.otpSentFor) {
      this.fieldErrors.set({ ...this.fieldErrors(), emailOtpCode: 'Send a verification code to this e-mail address first' });
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      this.fieldErrors.set({ ...this.fieldErrors(), emailOtpCode: 'Enter the six-digit verification code' });
      return;
    }

    this.loading.set(true);
    this.error.set('');
    this.success.set('');
    this.auth.verifyRegistrationEmailOtp(email, code).subscribe({
      next: res => {
        this.loading.set(false);
        if (!res.success) {
          this.otpVerified.set(false);
          this.fieldErrors.set({ ...this.fieldErrors(), emailOtpCode: res.message || 'The verification code is invalid or expired' });
          return;
        }
        this.otpVerified.set(true);
        this.clearError('emailOtpCode');
        this.success.set(res.message || 'E-mail verified. Continue creating your account.');
        if (this.step() === 2) this.register();
      },
      error: err => {
        this.loading.set(false);
        this.otpVerified.set(false);
        this.fieldErrors.set({
          ...this.fieldErrors(),
          emailOtpCode: err.error?.message || 'Could not verify the e-mail code'
        });
      }
    });
  }

  /**
   * A code that could not be sent: on step 1 under the field; on step 2 at the top of the step
   * (for example "already registered"), so the person goes back and changes it.
   */
  private sendFailed(field: 'email' | 'mobileNumber', message: string): void {
    if (this.step() === 2) this.error.set(message);
    else this.fieldErrors.set({ ...this.fieldErrors(), [field]: message });
  }

  /**
   * The account may be created once the person is verified: the e-mail code, or (with SMS
   * verification switched on) the SMS code instead. Changing the e-mail or mobile clears it.
   */
  contactVerified(): boolean {
    // a Google account: the e-mail is Google's; the mobile still needs its SMS code when SMS is on
    if (this.googleMode()) return !this.mobileOtpRequired() || this.mobileOtpVerified();
    return this.otpVerified() || (this.mobileOtpRequired() && this.mobileOtpVerified());
  }

  /** The e-mail counts as verified: by its code, or by Google. */
  emailVerified(): boolean {
    return this.otpVerified() || this.googleMode();
  }

  /** Step 1: the same rules as the server (RegistrationRules), all fields at once. */
  private validateDetails(): Record<string, string> {
    const e: Record<string, string> = {};
    const email = this.email.trim();
    const mobile = this.mobileNumber.trim();

    if (!this.fullName.trim()) e['fullName'] = 'Enter your full name';
    else if (this.fullName.trim().length > 100) e['fullName'] = 'The name is longer than 100 characters';
    if (!mobile) e['mobileNumber'] = 'Enter your mobile number';
    else if (!validMobile(mobile)) e['mobileNumber'] = 'Enter a valid mobile number (10 digits)';
    // a Google account: the e-mail comes from Google and there is no password
    if (this.googleMode()) return e;
    if (!email) e['email'] = 'Enter your e-mail address';
    else if (!/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"'.]{2,}$/.test(email)) e['email'] = 'Enter a valid e-mail address';
    if (!this.password) e['password'] = 'Enter a password';
    else if (this.password.length < 6) e['password'] = 'At least 6 characters';
    if (!this.confirmPassword) e['confirmPassword'] = 'Enter the password again';
    else if (this.password !== this.confirmPassword) e['confirmPassword'] = 'The passwords do not match';
    return e;
  }

  /** The details and the verification, all at once (what creating the account needs). */
  private validate(): Record<string, string> {
    const e = this.validateDetails();
    if (this.contactVerified()) return e;
    const email = this.email.trim();
    const mobile = this.mobileNumber.trim();
    // with SMS on, either code is enough: point at the one the person started, else at both
    const emailStarted = this.otpSent() && email.toLowerCase() === this.otpSentFor;
    const mobileStarted = this.mobileOtpRequired() && this.mobileOtpSent() && onlyDigits(mobile) === this.mobileOtpSentFor;
    if (this.mobileOtpRequired() && !emailStarted && !mobileStarted) {
      e['emailOtpCode'] = 'Verify your e-mail or mobile number before continuing';
      return e;
    }
    if (!this.mobileOtpRequired() || emailStarted) {
      if (!emailStarted)
        e['emailOtpCode'] = 'Send a verification code to this e-mail address first';
      else if (!/^\d{6}$/.test(this.emailOtpCode.trim()))
        e['emailOtpCode'] = 'Enter the six-digit verification code';
      else
        e['emailOtpCode'] = 'Verify the e-mail code before continuing';
    }
    if (mobileStarted && !e['mobileNumber'])
      e['mobileOtpCode'] = 'Verify the SMS code before continuing';
    return e;
  }

  // ── the wizard ──

  /** Step 1 → 2: the details are checked first; the code goes out on the way in. */
  continueToVerify(): void {
    if (this.loading()) return;
    const problems = this.validateDetails();
    this.fieldErrors.set(problems);
    this.error.set('');
    this.success.set('');
    if (Object.keys(problems).length) return;
    // no duplicate accounts: the e-mail and mobile are checked before any code is sent
    this.loading.set(true);
    this.auth.checkRegistration(this.email.trim(), this.mobileNumber.trim()).subscribe({
      next: res => {
        this.loading.set(false);
        if (!res.success || !res.data) { this.error.set(res.message || 'Could not check the details. Try again.'); return; }
        const taken: Record<string, string> = {};
        if (res.data.emailTaken) taken['email'] = RegisterComponent.EMAIL_TAKEN;
        if (res.data.mobileTaken) taken['mobileNumber'] = RegisterComponent.MOBILE_TAKEN;
        if (Object.keys(taken).length) { this.fieldErrors.set(taken); return; }
        this.goToVerify();
      },
      // the server checks again when the account is made, so a failed check does not block
      error: () => { this.loading.set(false); this.goToVerify(); }
    });
  }

  static readonly EMAIL_TAKEN = 'This e-mail is already registered. Sign in, or use another e-mail.';
  static readonly MOBILE_TAKEN = 'This mobile number is already registered. Sign in, or use another number.';

  /** Step 1 → 2 once the details are checked: SMS first when it is switched on. */
  private goToVerify(): void {
    if (this.googleMode()) {
      // nothing to verify with SMS off: the account is made at once
      if (!this.mobileOtpRequired()) { this.register(); return; }
      this.channel.set('sms');
    }
    // the mobile is verified first (SMS on); the e-mail stays as a fallback. With SMS off: the e-mail.
    else if (!this.mobileOtpRequired()) this.channel.set('email');
    else if (!this.otpSent()) this.channel.set('sms');
    this.goingBack.set(false);
    this.step.set(2);
    if (!this.contactVerified()) this.sendCodeIfNeeded();
  }

  /** Step 2 → 1: what was typed and verified stays (changing the e-mail or mobile asks for a new code). */
  backToDetails(): void {
    if (this.loading()) return;
    this.error.set('');
    this.success.set('');
    this.goingBack.set(true);
    this.step.set(1);
  }

  /** E-mail code or SMS code (offered only when SMS verification is switched on). */
  switchChannel(): void {
    if (this.loading() || !this.mobileOtpRequired() || this.googleMode()) return;
    this.channel.set(this.channel() === 'email' ? 'sms' : 'email');
    this.error.set('');
    this.success.set('');
    this.fieldErrors.set({});
    this.stopResendTimer();
    this.sendCodeIfNeeded();
  }

  /** A code is sent once per address; coming back to step 2 does not send another. */
  private sendCodeIfNeeded(): void {
    if (this.channel() === 'sms') {
      if (!this.mobileOtpSent() || onlyDigits(this.mobileNumber) !== this.mobileOtpSentFor) this.requestMobileOtp();
    } else if (!this.otpSent() || this.email.trim().toLowerCase() !== this.otpSentFor) {
      this.requestOtp();
    }
  }

  resendCode(): void {
    if (this.loading() || this.resendIn() > 0) return;
    if (this.channel() === 'sms') this.requestMobileOtp(); else this.requestOtp();
  }

  /** The code of the channel being verified, shown in the six boxes. */
  currentCode(): string {
    return this.channel() === 'sms' ? this.mobileOtpCode : this.emailOtpCode;
  }

  currentCodeVerified(): boolean {
    return this.channel() === 'sms' ? this.mobileOtpVerified() : this.otpVerified();
  }

  currentCodeError(): string {
    const errors = this.fieldErrors();
    return (this.channel() === 'sms' ? errors['mobileOtpCode'] : errors['emailOtpCode']) ?? '';
  }

  codeChanged(value: string): void {
    if (this.channel() === 'sms') this.mobileOtpCodeChanged(value); else this.emailOtpCodeChanged(value);
  }

  /** Where the code of the current channel went (or is going). */
  codeSentTo(): string {
    return this.channel() === 'sms'
      ? (this.mobileOtpSentFor || onlyDigits(this.mobileNumber))
      : (this.otpSentFor || this.email.trim());
  }

  /** Verify & Continue: checks the code, then creates the account. */
  verifyAndContinue(): void {
    if (this.loading()) return;
    if (this.contactVerified()) { this.register(); return; }
    if (this.channel() === 'sms') this.verifyMobileOtp(); else this.verifyOtp();
  }

  /** Step 3 → sign in; back to the job the person wanted to apply for, if they came from one (?next= stays). */
  goToLogin(): void {
    if (this.signedIn()) { this.goOn(); return; }
    this.router.navigate(['/login'], { queryParamsHandling: 'preserve' });
  }

  /** Signed in: back to the job the person wanted to apply for, else the company list (as after Sign in). */
  private goOn(): void {
    if (this.next) this.router.navigateByUrl(this.next);
    else this.router.navigate(['/select-company']);
  }

  // ── Continue with Google ──

  /** The Google button gave a credential: sign in a known account, else start its sign-up. */
  onGoogleCredential(credential: string): void {
    if (this.loading()) return;
    this.loading.set(true);
    this.error.set('');
    this.success.set('');
    this.auth.googleSignIn(credential).subscribe({
      next: res => {
        this.loading.set(false);
        if (!res.success || !res.data) { this.error.set(res.message || 'Google sign-in failed'); return; }
        if (res.data.login) {
          if (res.data.login.isPlatformAdmin) this.router.navigate(['/settings/platform']);
          else this.goOn();
          return;
        }
        if (res.data.signUp) this.startGoogleSignUp(credential, res.data.signUp);
      },
      error: err => {
        this.loading.set(false);
        this.error.set(err.error?.message || 'Google sign-in failed. Please try again.');
      }
    });
  }

  /** A Google account with no account here: name and e-mail from Google, then the mobile. */
  private startGoogleSignUp(credential: string, who: { fullName: string; email: string }): void {
    this.googleCredential = credential;
    this.googleMode.set(true);
    if (who.fullName) this.fullName = who.fullName;
    this.email = who.email;
    this.password = '';
    this.confirmPassword = '';
    this.fieldErrors.set({});
    this.goingBack.set(true);
    this.step.set(1);
  }

  /** Back to the ordinary form (another e-mail, with a password). */
  cancelGoogle(): void {
    if (this.loading()) return;
    this.googleMode.set(false);
    this.googleCredential = '';
    this.email = '';
    this.fieldErrors.set({});
    this.error.set('');
  }

  /** Google sign-up, SMS step: make the account now and verify the mobile later (when allowed). */
  skipMobileVerification(): void {
    if (this.loading() || !this.googleMode() || !this.googleVerifyLater() || this.contactVerified()) return;
    this.registerWithGoogle(true);
  }

  private registerWithGoogle(verifyLater = false): void {
    const problems = this.validateDetails();
    if (!this.contactVerified() && !verifyLater) problems['mobileOtpCode'] = 'Verify your mobile number before continuing';
    this.fieldErrors.set(problems);
    if (Object.keys(problems).length) return;

    this.loading.set(true);
    this.error.set('');
    this.success.set('');
    this.auth.googleRegister({
      credential: this.googleCredential,
      fullName: this.fullName.trim(),
      mobileNumber: this.mobileNumber.trim(),
      ...(this.mobileOtpRequired() && this.mobileOtpVerified() ? { mobileOtpCode: this.mobileOtpCode.trim() } : {}),
      ...(verifyLater ? { verifyLater: true } : {}),
      ...(this.referralToken ? { referralToken: this.referralToken } : {}),
      ...(this.inviterKey ? { inviterKey: this.inviterKey } : {})
    }).subscribe({
      next: res => {
        this.loading.set(false);
        if (!res.success) { this.error.set(res.message || 'Registration failed'); return; }
        this.signedIn.set(true);
        this.skippedMobile.set(verifyLater);
        this.stopResendTimer();
        this.goingBack.set(false);
        this.step.set(3);
      },
      error: err => {
        this.loading.set(false);
        this.error.set(err.error?.message || 'Registration failed. Please try again.');
      }
    });
  }

  private startResendTimer(seconds: number): void {
    this.stopResendTimer();
    this.resendIn.set(seconds);
    this.resendTimer = setInterval(() => {
      const left = Math.max(0, this.resendIn() - 1);
      this.resendIn.set(left);
      if (left === 0) this.stopResendTimer();
    }, 1000);
  }

  private stopResendTimer(): void {
    if (this.resendTimer) clearInterval(this.resendTimer);
    this.resendTimer = null;
    this.resendIn.set(0);
  }

  register(): void {
    if (this.googleMode()) { this.registerWithGoogle(); return; }
    const problems = this.validate();
    this.fieldErrors.set(problems);
    if (Object.keys(problems).length) {
      this.error.set('');
      return;
    }

    this.loading.set(true);
    this.error.set('');
    this.success.set('');

    this.auth.selfRegister({
      fullName: this.fullName.trim(),
      email: this.email.trim(),
      mobileNumber: this.mobileNumber.trim(),
      password: this.password,
      aadhaarNumber: '', // not asked here any more; optional on the server
      // only the codes that were verified: with SMS on, one of the two is enough
      ...(this.otpVerified() || !this.mobileOtpRequired() ? { emailOtpCode: this.emailOtpCode.trim() } : {}),
      ...(this.mobileOtpRequired() && this.mobileOtpVerified() ? { mobileOtpCode: this.mobileOtpCode.trim() } : {}),
      ...(this.referralToken ? { referralToken: this.referralToken } : {}),
      ...(this.inviterKey ? { inviterKey: this.inviterKey } : {})
    }).subscribe({
      next: (res) => {
        this.loading.set(false);
        if (res.success) {
          this.success.set(res.message || 'Registration successful.');
          this.stopResendTimer();
          this.goingBack.set(false);
          this.step.set(3);
        } else {
          this.error.set(res.message || 'Registration failed');
        }
      },
      error: (err) => {
        this.loading.set(false);
        this.error.set(err.error?.message || 'Registration failed. Please try again.');
      }
    });
  }
}

/** The digits of a typed or pasted code or number. */
function onlyDigits(value: string | null | undefined): string {
  return (value ?? '').replace(/\D/g, '');
}

/** The same rule as the server (RegistrationRules.IsMobile): 10 to 15 digits. */
function validMobile(mobile: string): boolean {
  const digits = onlyDigits(mobile).length;
  return /^\+?[0-9 ()\-]+$/.test(mobile) && digits >= 10 && digits <= 15;
}
