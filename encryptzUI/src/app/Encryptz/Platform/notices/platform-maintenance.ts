import { Component, OnInit, WritableSignal, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Observable, finalize } from 'rxjs';
import { BackupSchedule, MaintenanceInfo, MaintenanceMode, MaintenanceScope, PlatformConsoleApi, TenantBackupRow, TenantRow, apiMessage } from '../platform-api';
import { ApiResult } from '../platform-session';
import { PlatformStepUpService } from '../platform-step-up';
import { ToastService } from '../../Services/toast-service';
import { backupSize, sendWithCode } from '../tenants/tenant-helpers';
import { folderProblem, retentionProblem, when } from './notice-helpers';
import { scheduleProblem } from '../tenants/backup-helpers';

/**
 * Maintenance and backups (settings.manage). Read-only maintenance: users of every tenant, or of the
 * chosen tenants, can look at their data but not save; the platform console always works. The backup
 * folder and how long backups of deleted tenants are kept. Every change asks for the e-mailed code.
 */
@Component({
  selector: 'app-platform-maintenance',
  standalone: true,
  imports: [FormsModule, RouterLink],
  templateUrl: './platform-maintenance.html',
  styleUrl: './notices.scss',
})
export class PlatformMaintenanceComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private stepUp = inject(PlatformStepUpService);
  private toasts = inject(ToastService);

  info = signal<MaintenanceInfo | null>(null);
  backups = signal<TenantBackupRow[]>([]);
  loading = signal(true);
  error = signal('');
  saving = signal(false);

  mode = signal<MaintenanceMode>('Off');
  scope = signal<MaintenanceScope>('All');
  message = signal('');
  modeError = signal('');

  search = signal('');
  found = signal<TenantRow[]>([]);

  folder = signal('');
  retention = signal(0);
  backupError = signal('');

  schedule = signal<BackupSchedule | null>(null);
  scheduleOn = signal(false);
  hour = signal(2);
  copyFolder = signal('');
  keepDaily = signal(7);
  keepWeekly = signal(4);
  keepMonthly = signal(3);
  scheduleError = signal('');

  readonly when = when;
  readonly size = backupSize;
  /** The list of this card: backups taken when a tenant was deleted (scheduled ones are on each tenant's page). */
  deleted(): TenantBackupRow[] { return this.backups().filter(b => b.reason === 'Delete'); }

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.maintenance().pipe(finalize(() => this.loading.set(false))).subscribe({
      next: res => {
        if (!res.success || !res.data) { this.error.set(res.message || 'Could not load the settings.'); return; }
        const d = res.data;
        this.info.set(d);
        this.mode.set(d.mode);
        this.scope.set(d.scope);
        this.message.set(d.message);
        this.folder.set(d.backupFolder);
        this.retention.set(d.retentionDays);
      },
      error: err => this.error.set(apiMessage(err, 'Could not load the settings.')),
    });
    this.api.tenantBackups().subscribe({ next: res => { if (res.success) this.backups.set(res.data ?? []); } });
    this.api.backupSchedule().subscribe({
      next: res => {
        const s = res.data;
        if (!res.success || !s) return;
        this.schedule.set(s);
        this.scheduleOn.set(s.isOn);
        this.hour.set(s.hour);
        this.copyFolder.set(s.copyFolder);
        this.keepDaily.set(s.keepDaily);
        this.keepWeekly.set(s.keepWeekly);
        this.keepMonthly.set(s.keepMonthly);
      },
    });
  }

  saveSchedule(): void {
    const body = { isOn: this.scheduleOn(), hour: Number(this.hour()), copyFolder: this.copyFolder().trim(),
                   keepDaily: Number(this.keepDaily()), keepWeekly: Number(this.keepWeekly()), keepMonthly: Number(this.keepMonthly()) };
    const problem = scheduleProblem(body.hour, body.keepDaily, body.keepWeekly, body.keepMonthly)
      ?? (body.copyFolder ? folderProblem(body.copyFolder)?.replace('backup folder', 'copy folder') ?? null : null)
      ?? (body.isOn && !this.info()?.backupFolder.trim() ? 'Save the backup folder below first: the backups are written there.' : null);
    if (problem) { this.scheduleError.set(problem); return; }
    this.send(() => this.api.saveBackupSchedule(body), this.scheduleError);
  }

  /** What the saved settings do right now, in one line. */
  state(): string {
    const i = this.info();
    if (!i || i.mode === 'Off') return 'Off: every tenant works as usual.';
    return i.scope === 'All' ? 'Read-only for every tenant.' : `Read-only for ${i.companies.length} chosen ${i.companies.length === 1 ? 'tenant' : 'tenants'}.`;
  }

  saveMode(): void {
    if (this.message().length > 400) { this.modeError.set('The message is up to 400 characters.'); return; }
    this.send(() => this.api.saveMaintenance({ mode: this.mode(), scope: this.scope(), message: this.message().trim() }), this.modeError);
  }

  find(): void {
    if (this.search().trim().length < 2) return;
    this.api.tenants({ search: this.search().trim(), take: 20 }).subscribe({ next: res => this.found.set(res.data ?? []) });
  }

  setCompany(companyId: number, on: boolean): void {
    this.send(() => this.api.setMaintenanceCompany(companyId, on), this.modeError);
  }

  isChosen(companyId: number): boolean { return !!this.info()?.companies.some(c => c.companyId === companyId); }

  saveBackups(): void {
    const folder = this.folder().trim();
    const days = Number(this.retention());
    const problem = (folder ? folderProblem(folder) : null) ?? retentionProblem(days);
    if (problem) { this.backupError.set(problem); return; }
    this.send(() => this.api.saveBackupSettings({ folder, retentionDays: days }), this.backupError);
  }

  private send(call: () => Observable<ApiResult<number>>, errorTo: WritableSignal<string>): void {
    if (this.saving()) return;
    errorTo.set('');
    void sendWithCode(this.stepUp, call, {
      ok: res => { this.toasts.flash(res.message || 'Saved.'); this.found.set([]); this.load(); },
      fail: message => errorTo.set(message),
      busy: b => this.saving.set(b),
    });
  }
}
