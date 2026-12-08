import { Component, OnDestroy, computed, effect, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Observable } from 'rxjs';
import { CompanyBackupRow, CompanyBackups, PlatformConsoleApi, apiMessage } from '../platform-api';
import { ApiResult } from '../platform-session';
import { PlatformSessionService } from '../platform-session';
import { PlatformStepUpService } from '../platform-step-up';
import { ToastService } from '../../Services/toast-service';
import { backupSize, sendWithCode } from './tenant-helpers';
import { backupKind, busy, openRestore, restoreStatus } from './backup-helpers';

/**
 * A tenant's backups on its page (MainDB 53): the backups (scheduled, manual, before delete) with
 * their check and copy, Back up now (tenants.database), and a restore (tenants.delete and the e-mailed
 * code): always into a new database; the company moves onto it only with "Use the restored database".
 */
@Component({
  selector: 'app-tenant-backups',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './tenant-backups.html',
  styleUrl: './tenant-backups.scss',
})
export class TenantBackupsComponent implements OnDestroy {
  private api = inject(PlatformConsoleApi);
  private stepUp = inject(PlatformStepUpService);
  private toasts = inject(ToastService);
  private session = inject(PlatformSessionService);

  readonly companyId = input.required<number>();

  data = signal<CompanyBackups | null>(null);
  error = signal('');
  formError = signal('');
  saving = signal(false);
  showAll = signal(false);
  restoring = signal<CompanyBackupRow | null>(null);
  swapping = signal(false);
  confirmCode = signal('');
  private timer: ReturnType<typeof setTimeout> | null = null;

  readonly kind = backupKind;
  readonly status = restoreStatus;
  readonly size = backupSize;
  /** The tenant was deleted: its backups are listed, nothing is started. */
  readonly closed = input(false);
  readonly canBackUp = computed(() => { this.session.me(); return this.session.has('tenants.database') && !this.closed(); });
  readonly canRestore = computed(() => { this.session.me(); return this.session.has('tenants.delete') && !this.closed(); });
  readonly open = computed(() => openRestore(this.data()?.restores ?? []));
  readonly shown = computed(() => { const all = this.data()?.backups ?? []; return this.showAll() ? all : all.slice(0, 8); });
  readonly asked = computed(() => !!this.data()?.company.backupRequestedAt || !!this.data()?.company.backingUp);

  constructor() {
    effect(() => this.load(this.companyId()));
  }

  ngOnDestroy(): void { if (this.timer) clearTimeout(this.timer); }

  load(companyId = this.companyId()): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.api.companyBackups(companyId).subscribe({
      next: res => {
        if (!res.success || !res.data) { this.error.set(res.message || 'The backups could not be loaded.'); return; }
        this.error.set('');
        this.data.set(res.data);
        // a backup asked for, or a restore under way: look again by itself
        if (busy(this.open(), this.asked())) this.timer = setTimeout(() => this.load(), 10_000);
      },
      error: err => this.error.set(apiMessage(err, 'The backups could not be loaded.')),
    });
  }

  at(v: string | null): string { return v ? v.slice(0, 16).replace('T', ' ') : ''; }

  backUpNow(): void {
    this.formError.set('');
    this.saving.set(true);
    this.api.backUpNow(this.companyId()).subscribe({
      next: res => { this.saving.set(false); if (res.success) { this.toasts.flash(res.message || 'Backup asked for.'); this.load(); } else this.formError.set(res.message || 'Could not ask for a backup.'); },
      error: err => { this.saving.set(false); this.formError.set(apiMessage(err, 'Could not ask for a backup.')); },
    });
  }

  askRestore(b: CompanyBackupRow): void { this.formError.set(''); this.swapping.set(false); this.restoring.set(b); }

  restore(): void {
    const b = this.restoring();
    if (!b) return;
    this.send(() => this.api.restoreBackup(this.companyId(), b.tenantBackupId), () => this.restoring.set(null));
  }

  askSwap(): void { this.formError.set(''); this.restoring.set(null); this.confirmCode.set(''); this.swapping.set(true); }

  swap(): void {
    const r = this.open();
    const code = this.confirmCode().trim();
    if (!r) return;
    if (!code || code.toUpperCase() !== (this.data()?.company.companyCode ?? '').toUpperCase()) { this.formError.set('Type the company code to confirm.'); return; }
    this.send(() => this.api.swapRestore(r.restoreId, code), () => this.swapping.set(false));
  }

  discard(): void {
    const r = this.open();
    if (!r) return;
    this.saving.set(true);
    this.api.discardRestore(r.restoreId).subscribe({
      next: res => { this.saving.set(false); if (res.success) { this.toasts.flash(res.message || 'Discarded.'); this.swapping.set(false); this.load(); } else this.formError.set(res.message || 'Could not discard.'); },
      error: err => { this.saving.set(false); this.formError.set(apiMessage(err, 'Could not discard.')); },
    });
  }

  cancel(): void { this.restoring.set(null); this.swapping.set(false); this.formError.set(''); }

  private send(call: () => Observable<ApiResult<number>>, done: () => void): void {
    if (this.saving()) return;
    this.formError.set('');
    void sendWithCode(this.stepUp, call, {
      ok: res => { this.toasts.flash(res.message || 'Saved.'); done(); this.load(); },
      fail: message => this.formError.set(message),
      busy: b => this.saving.set(b),
    });
  }
}
