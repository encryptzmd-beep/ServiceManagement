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
  }

  loading = signal(false);
  error = signal('');
  success = signal('');
  /** The message of each field that is wrong, shown under it; a field's message goes when it changes. */
  fieldErrors = signal<Record<string, string>>({});
  showPassword = signal(false);
  otpSent = signal(false);
  otpVerified = signal(false);

  fullName = '';
  email = this.route.snapshot.queryParamMap.get('email') ?? '';
  emailOtpCode = '';
  private otpSentFor = '';
  mobileNumber = '';
  password = '';
  confirmPassword = '';
  aadhaarNumber = '';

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

  emailOtpCodeChanged(): void {
    this.clearError('emailOtpCode');
    this.otpVerified.set(false);
    this.success.set('');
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

  /** The same rules as the server (RegistrationRules), all fields at once. */
  private validate(): Record<string, string> {
    const e: Record<string, string> = {};
    const email = this.email.trim();
    const mobile = this.mobileNumber.trim();
    const mobileDigits = mobile.replace(/\D/g, '').length;

    if (!this.fullName.trim()) e['fullName'] = 'Enter your full name';
    if (!email) e['email'] = 'Enter your e-mail address';
    else if (!/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"'.]{2,}$/.test(email)) e['email'] = 'Enter a valid e-mail address';
    if (!mobile) e['mobileNumber'] = 'Enter your mobile number';
    else if (!/^\+?[0-9 ()\-]+$/.test(mobile) || mobileDigits < 10 || mobileDigits > 15) e['mobileNumber'] = 'Enter a valid mobile number (10 digits)';
    if (this.aadhaarNumber.trim() && !/^\d{12}$/.test(this.aadhaarNumber.trim())) e['aadhaarNumber'] = 'The Aadhaar number must be 12 digits';
    if (!this.password) e['password'] = 'Enter a password';
    else if (this.password.length < 6) e['password'] = 'At least 6 characters';
    if (!this.confirmPassword) e['confirmPassword'] = 'Enter the password again';
    else if (this.password !== this.confirmPassword) e['confirmPassword'] = 'The passwords do not match';
    if (!this.otpSent() || email.toLowerCase() !== this.otpSentFor)
      e['emailOtpCode'] = 'Send a verification code to this e-mail address first';
    else if (!/^\d{6}$/.test(this.emailOtpCode.trim()))
      e['emailOtpCode'] = 'Enter the six-digit verification code';
    else if (!this.otpVerified())
      e['emailOtpCode'] = 'Verify the e-mail code before continuing';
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
      emailOtpCode: this.emailOtpCode.trim(),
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
