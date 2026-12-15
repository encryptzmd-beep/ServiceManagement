import { Component, effect, inject, input, output, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Observable } from 'rxjs';
import { PlatformConsoleApi, apiMessage } from '../platform-api';
import { ApiResult, PlatformSessionService } from '../platform-session';
import { PlatformStepUpService } from '../platform-step-up';
import type { SupportAccessView } from '../../Services/company-support-service';
import { sendWithCode } from './tenant-helpers';

/** Hours a tenant may be opened without its consent (MainDB 86). */
export const OVERRIDE_HOURS = [1, 2, 4] as const;
export const MIN_REASON = 10;

/** Why the override form cannot be sent, or null. */
export function overrideProblem(mode: string, hours: number, reason: string): string | null {
  const why = (reason ?? '').trim();
  if (mode !== 'ReadOnly' && mode !== 'Full') return 'Choose read-only or full access.';
  if (!(OVERRIDE_HOURS as readonly number[]).includes(hours)) return 'Open it for 1, 2 or 4 hours.';
  if (why.length < MIN_REASON) return `Write why the tenant is opened (at least ${MIN_REASON} characters).`;
  if (why.length > 500) return 'The reason is up to 500 characters.';
  return null;
}

/**
 * "Open tenant" (support): from the tenant page header and the Tenants list. Opens the tenant in a new
 * tab with the access it has given (tenants.support), or, when it has given none, without its consent
 * (tenants.support.override and the setting SupportAccessOverride, MainDB 86): read-only or full for 1 to
 * 4 hours with a reason; the tenant is not told and does not see it. Both ask the e-mailed code.
 */
@Component({
  selector: 'app-tenant-open-dialog',
  standalone: true,
  imports: [DatePipe, FormsModule],
  templateUrl: './tenant-open-dialog.html',
  styleUrl: './tenant-open-dialog.scss',
})
export class TenantOpenDialogComponent {
  private api = inject(PlatformConsoleApi);
  private stepUp = inject(PlatformStepUpService);
  readonly session = inject(PlatformSessionService);

  readonly companyId = input.required<number>();
  readonly companyName = input('');
  readonly closed = output<boolean>();

  view = signal<SupportAccessView | null>(null);
  error = signal('');
  busy = signal(false);
  readonly hourChoices = OVERRIDE_HOURS;

  mode: 'ReadOnly' | 'Full' = 'ReadOnly';
  hours = 1;
  ticketNo = '';
  reason = '';

  constructor() {
    effect(() => { if (this.companyId() > 0) this.load(); });
  }

  load(): void {
    this.api.supportAccess(this.companyId()).subscribe({
      next: res => { if (res.success) this.view.set(res.data ?? null); else this.error.set(res.message || 'Could not be read.'); },
      error: err => this.error.set(apiMessage(err, 'Could not be read.')),
    });
  }

  /** May open the tenant without its consent: the permission and the setting. */
  canOverride(): boolean {
    return this.session.has('tenants.support.override') && this.view()?.overrideOn === true;
  }

  open(): void {
    this.go(() => this.api.openSupportAccess(this.companyId()));
  }

  openWithoutConsent(): void {
    const problem = overrideProblem(this.mode, this.hours, this.reason);
    if (problem) { this.error.set(problem); return; }
    this.go(() => this.api.overrideSupportAccess(this.companyId(),
      { mode: this.mode, hours: this.hours, ticketId: null, reason: this.withTicket() }));
  }

  /** The ticket number, when typed, goes in front of the reason (the tenant sees both). */
  withTicket(): string {
    const no = this.ticketNo.trim();
    const why = this.reason.trim();
    return no ? `${no}: ${why}` : why;
  }

  close(): void { this.closed.emit(false); }

  private go(call: () => Observable<ApiResult<string>>): void {
    // the tab is opened before the call, so the browser does not block it as a pop-up
    const tab = window.open('about:blank', '_blank');
    this.error.set('');
    void sendWithCode(this.stepUp, call, {
      ok: res => {
        const url = '/support-session#' + encodeURIComponent(res.data ?? '');
        if (tab) { tab.opener = null; tab.location.href = url; } else window.open(url, '_blank', 'noopener');
        this.closed.emit(true);
      },
      fail: message => { tab?.close(); this.error.set(message); this.load(); },
      busy: b => this.busy.set(b),
    }).then(() => {
      // the code was not given (the dialog was closed): nothing is on its way, the blank tab goes
      if (!this.busy()) tab?.close();
    });
  }
}
