import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { PlatformConsoleApi, UpgradeRequest, UpgradeStatus, apiMessage } from '../platform-api';
import { PlatformSessionService } from '../platform-session';
import { ToastService } from '../../Services/toast-service';
import { isoDate } from '../plans/catalogue-helpers';

/**
 * Upgrade requests (tenants.view): what tenant administrators asked for from their Subscription
 * tab (another plan, or more users). Recording the payment closes a request as Done; it can also
 * be closed by hand with a note (subscriptions.change).
 */
@Component({
  selector: 'app-platform-upgrades',
  standalone: true,
  imports: [FormsModule, RouterLink],
  templateUrl: './platform-upgrades.html',
  styleUrl: './billing.scss',
})
export class PlatformUpgradesComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private toasts = inject(ToastService);
  readonly session = inject(PlatformSessionService);

  rows = signal<UpgradeRequest[]>([]);
  status = signal<UpgradeStatus | ''>('Open');
  loading = signal(true);
  error = signal('');
  closing = signal<{ row: UpgradeRequest; status: 'Done' | 'Declined'; note: string } | null>(null);
  saving = signal(false);
  formError = signal('');

  readonly canClose = computed(() => { this.session.me(); return this.session.has('subscriptions.change'); });
  readonly canPay = computed(() => { this.session.me(); return this.session.has('payments.record'); });

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.upgradeRequests(this.status()).pipe(finalize(() => this.loading.set(false))).subscribe({
      next: res => res.success ? this.rows.set(res.data ?? []) : this.error.set(res.message || 'Could not load the requests.'),
      error: err => this.error.set(apiMessage(err, 'Could not load the requests.')),
    });
  }

  onStatus(value: UpgradeStatus | ''): void { this.status.set(value); this.load(); }

  wanted(r: UpgradeRequest): string {
    return r.kind === 'Users'
      ? `${r.wantedUsers} more ${r.wantedUsers === 1 ? 'user' : 'users'}`
      : `${r.moduleName ?? 'Application'}: ${r.wantedPlanName ?? 'another plan'}`;
  }

  date(v: string | null | undefined): string { return isoDate(v); }

  openClose(row: UpgradeRequest, status: 'Done' | 'Declined'): void { this.formError.set(''); this.closing.set({ row, status, note: '' }); }
  setNote(note: string): void { const c = this.closing(); if (c) this.closing.set({ ...c, note }); }

  saveClose(): void {
    const c = this.closing();
    if (!c || this.saving()) return;
    if (!c.note.trim()) { this.formError.set('Give a note: it is shown to the tenant.'); return; }
    this.saving.set(true);
    this.api.closeUpgradeRequest(c.row.upgradeRequestId, { status: c.status, note: c.note.trim() })
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: res => {
          if (!res.success) { this.formError.set(res.message || 'Could not save.'); return; }
          this.toasts.flash(res.message || 'Saved.');
          this.closing.set(null);
          this.load();
        },
        error: err => this.formError.set(apiMessage(err, 'Could not save.')),
      });
  }

  close(): void { if (!this.saving()) this.closing.set(null); }
}
