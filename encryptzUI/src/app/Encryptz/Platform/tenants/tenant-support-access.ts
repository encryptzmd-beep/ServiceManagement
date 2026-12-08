import { Component, effect, inject, input, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { PlatformConsoleApi, apiMessage } from '../platform-api';
import { PlatformSessionService } from '../platform-session';
import { PlatformStepUpService } from '../platform-step-up';
import type { SupportAccessView } from '../../Services/company-support-service';
import { supportModeText } from '../../Services/company-support-service';
import { sendWithCode } from './tenant-helpers';

/**
 * Support access of a tenant (MainDB 55), on the tenant's page and beside a support ticket: whether
 * the company has given access now, Open (tenants.support and the e-mailed code: a new tab works in
 * the company as the administrator who gave it), the history and every request made with it.
 */
@Component({
  selector: 'app-tenant-support-access',
  standalone: true,
  imports: [DatePipe],
  templateUrl: './tenant-support-access.html',
  styleUrl: './tenant-backups.scss',
})
export class TenantSupportAccessComponent {
  private api = inject(PlatformConsoleApi);
  private stepUp = inject(PlatformStepUpService);
  readonly session = inject(PlatformSessionService);

  readonly companyId = input.required<number>();
  /** Beside a ticket: only the current access and Open. */
  readonly compact = input(false);

  view = signal<SupportAccessView | null>(null);
  error = signal('');
  busy = signal(false);
  readonly mode = supportModeText;

  constructor() {
    effect(() => { if (this.companyId() > 0) this.load(); });
  }

  load(): void {
    this.api.supportAccess(this.companyId()).subscribe({
      next: res => { if (res.success) this.view.set(res.data ?? null); else this.error.set(res.message || 'Could not be read.'); },
      error: err => this.error.set(apiMessage(err, 'Could not be read.')),
    });
  }

  open(): void {
    // the tab is opened before the call, so the browser does not block it as a pop-up
    const tab = window.open('about:blank', '_blank');
    this.error.set('');
    void sendWithCode(this.stepUp, () => this.api.openSupportAccess(this.companyId()), {
      ok: res => {
        const url = '/support-session#' + encodeURIComponent(res.data ?? '');
        if (tab) { tab.opener = null; tab.location.href = url; } else window.open(url, '_blank', 'noopener');
        this.load();
      },
      fail: message => { tab?.close(); this.error.set(message); },
      busy: b => this.busy.set(b),
    }).then(() => {
      // the code was not given (the dialog was closed): nothing is on its way, the blank tab goes
      if (!this.busy()) tab?.close();
    });
  }
}
