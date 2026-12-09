// src/app/modules/customer-portal/components/register/register.component.ts
import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterModule, Router } from '@angular/router';
import { AuthService } from '../../Auth/auth-service';
import { ROLES } from '../../Models/ApiModels';
import { LoginBrandPanelComponent } from '../login-brand-panel/login-brand-panel';
import { rememberPartnerCode } from '../../Auth/partner-referral';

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
  /** From the invite mail link (?ref=...&email=...); the server ignores a token that is not valid. */
  private referralToken = this.route.snapshot.queryParamMap.get('ref') ?? '';
  /** From a shared invite link (?inv=key); the server ignores a key that is not one. */
  private inviterKey = this.route.snapshot.queryParamMap.get('inv') ?? '';

  constructor() {
    // a sales partner's sign-up link (?partner=CODE): kept until the person creates their company
    rememberPartnerCode(this.route.snapshot.queryParamMap.get('partner'));
    // the mobile number needs an SMS code only when Platform Admin has switched it on
    this.auth.getRegistrationOptions().subscribe({
      next: res => this.mobileOtpRequired.set(!!res?.success && !!res.data?.mobileOtp),
      error: () => this.mobileOtpRequired.set(false)
    });
  }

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

  fullName = '';
  email = this.route.snapshot.queryParamMap.get('email') ?? '';
  emailOtpCode = '';
  private otpSentFor = '';
  mobileNumber = '';
  password = '';
  confirmPassword = '';
  aadhaarNumber = '';

  /** Where the e-mail code went (shown in the note once it is sent). */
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
          this.fieldErrors.set({ ...this.fieldErrors(), mobileNumber: res.message || 'Could not send the SMS code' });
          return;
        }
        this.mobileOtpSentFor = onlyDigits(mobile);
        this.mobileOtpSent.set(true);
        this.mobileOtpVerified.set(false);
        this.mobileOtpCode = '';
        this.success.set(res.message || 'Verification code sent by SMS.');
      },
      error: err => {
        this.loading.set(false);
        this.fieldErrors.set({ ...this.fieldErrors(), mobileNumber: err.error?.message || 'Could not send the SMS code' });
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
          this.error.set(res.message || 'Could not send a verification code');
          return;
        }
        this.otpSentFor = email.toLowerCase();
        this.otpSent.set(true);
        this.otpVerified.set(false);
        this.emailOtpCode = '';
        this.success.set(res.message || 'Verification code sent. Check your e-mail.');
      },
      error: err => {
        this.loading.set(false);
        this.error.set(err.error?.message || 'Could not send a verification code');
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
   * Create Account is enabled once the person is verified: the e-mail code, or (with SMS
   * verification switched on) the SMS code instead. Changing the e-mail or mobile clears it.
   */
  contactVerified(): boolean {
    return this.otpVerified() || (this.mobileOtpRequired() && this.mobileOtpVerified());
  }

  /** The same rules as the server (RegistrationRules), all fields at once. */
  private validate(): Record<string, string> {
    const e: Record<string, string> = {};
    const email = this.email.trim();
    const mobile = this.mobileNumber.trim();

    if (!this.fullName.trim()) e['fullName'] = 'Enter your full name';
    if (!email) e['email'] = 'Enter your e-mail address';
    else if (!/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"'.]{2,}$/.test(email)) e['email'] = 'Enter a valid e-mail address';
    if (!mobile) e['mobileNumber'] = 'Enter your mobile number';
    else if (!validMobile(mobile)) e['mobileNumber'] = 'Enter a valid mobile number (10 digits)';
    if (this.aadhaarNumber.trim() && !/^\d{12}$/.test(this.aadhaarNumber.trim())) e['aadhaarNumber'] = 'The Aadhaar number must be 12 digits';
    if (!this.password) e['password'] = 'Enter a password';
    else if (this.password.length < 6) e['password'] = 'At least 6 characters';
    if (!this.confirmPassword) e['confirmPassword'] = 'Enter the password again';
    else if (this.password !== this.confirmPassword) e['confirmPassword'] = 'The passwords do not match';
    if (this.contactVerified()) return e;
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

  register(): void {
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
      aadhaarNumber: this.aadhaarNumber.trim(),
      // only the codes that were verified: with SMS on, one of the two is enough
      ...(this.otpVerified() || !this.mobileOtpRequired() ? { emailOtpCode: this.emailOtpCode.trim() } : {}),
      ...(this.mobileOtpRequired() && this.mobileOtpVerified() ? { mobileOtpCode: this.mobileOtpCode.trim() } : {}),
      ...(this.referralToken ? { referralToken: this.referralToken } : {}),
      ...(this.inviterKey ? { inviterKey: this.inviterKey } : {})
    }).subscribe({
      next: (res) => {
        this.loading.set(false);
        if (res.success) {
          this.success.set(res.message || 'Registration successful! Redirecting to login...');
          // back to the job the person wanted to apply for, if they came from one (?next= stays)
          setTimeout(() => this.router.navigate(['/login'], { queryParamsHandling: 'preserve' }), 3000);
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
