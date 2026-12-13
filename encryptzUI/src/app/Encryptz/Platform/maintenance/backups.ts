import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { finalize, of, switchMap } from 'rxjs';
import { BackupMissingRow, BackupSchedule, MaintenanceInfo, PlatformConsoleApi, TenantBackupRow, apiMessage } from '../platform-api';
import { PlatformSessionService } from '../platform-session';
import { PlatformStepUpService } from '../platform-step-up';
import { ToastService } from '../../Services/toast-service';
import { backupSize, sendWithCode } from '../tenants/tenant-helpers';
import { folderProblem, retentionProblem, when } from '../notices/notice-helpers';
import { scheduleProblem } from '../tenants/backup-helpers';
import { backupState, deletedBackups, hourText } from './maintenance-helpers';

export type BackupTab = 'attention' | 'deleted' | 'settings';

/**
 * Backups (Databases, settings.manage), split from "Maintenance and backups" on 2026-12-13.
 * A strip and tiles say how the daily backups stand; tabs: the databases that need attention (with
 * Back up now, tenants.database), the backups of deleted tenants, and the settings (one Save, the
 * e-mailed code). A restore is started from the tenant's page.
 */
@Component({
  selector: 'app-platform-backups',
  standalone: true,
  imports: [FormsModule, RouterLink],
  templateUrl: './backups.html',
  styleUrl: './maintenance.scss',
})
export class PlatformBackupsComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private stepUp = inject(PlatformStepUpService);
  private toasts = inject(ToastService);
  private session = inject(PlatformSessionService);

  tab = signal<BackupTab>('attention');
  info = signal<MaintenanceInfo | null>(null);
  schedule = signal<BackupSchedule | null>(null);
  backups = signal<TenantBackupRow[]>([]);
  loading = signal(true);
  error = signal('');
  saving = signal(false);
  formError = signal('');
  asking = signal<number | null>(null);
  rowError = signal('');

  scheduleOn = signal(false);
  hour = signal(2);
  keepDaily = signal(7);
  keepWeekly = signal(4);
  keepMonthly = signal(3);
  folder = signal('');
  copyFolder = signal('');
  retention = signal(0);

  readonly when = when;
  readonly size = backupSize;
  readonly hourText = hourText;
  readonly deleted = computed(() => deletedBackups(this.backups()));
  readonly keptDeleted = computed(() => this.deleted().filter(b => !b.removedAt).length);
  readonly missing = computed<BackupMissingRow[]>(() => this.schedule()?.missing ?? []);
  readonly state = computed(() => { const s = this.schedule(); return s ? backupState(s, when) : null; });
  readonly canBackUp = computed(() => { this.session.me(); return this.session.has('tenants.database'); });

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.maintenance().subscribe({
      next: res => {
        if (!res.success || !res.data) return;
        this.info.set(res.data);
        this.folder.set(res.data.backupFolder);
        this.retention.set(res.data.retentionDays);
      },
    });
    this.api.tenantBackups().subscribe({ next: res => { if (res.success) this.backups.set(res.data ?? []); } });
    this.api.backupSchedule().pipe(finalize(() => this.loading.set(false))).subscribe({
      next: res => {
        const s = res.data;
        if (!res.success || !s) { this.error.set(res.message || 'Could not load the backups.'); return; }
        this.schedule.set(s);
        this.scheduleOn.set(s.isOn);
        this.hour.set(s.hour);
        this.copyFolder.set(s.copyFolder);
        this.keepDaily.set(s.keepDaily);
        this.keepWeekly.set(s.keepWeekly);
        this.keepMonthly.set(s.keepMonthly);
      },
      error: err => this.error.set(apiMessage(err, 'Could not load the backups.')),
    });
  }

  /** One Save for both boxes: the folder and how long deleted tenants' backups are kept, then the daily backups. */
  save(): void {
    if (this.saving()) return;
    const folder = this.folder().trim();
    const days = Number(this.retention());
    const sched = { isOn: this.scheduleOn(), hour: Number(this.hour()), copyFolder: this.copyFolder().trim(),
                    keepDaily: Number(this.keepDaily()), keepWeekly: Number(this.keepWeekly()), keepMonthly: Number(this.keepMonthly()) };
    const problem = (folder ? folderProblem(folder) : null) ?? retentionProblem(days)
      ?? scheduleProblem(sched.hour, sched.keepDaily, sched.keepWeekly, sched.keepMonthly)
      ?? (sched.copyFolder ? folderProblem(sched.copyFolder)?.replace('backup folder', 'copy folder') ?? null : null)
      ?? (sched.isOn && !folder ? 'Give the backup folder: the daily backups are written there.' : null);
    this.formError.set('');
    if (problem) { this.formError.set(problem); return; }
    void sendWithCode(this.stepUp,
      () => this.api.saveBackupSettings({ folder, retentionDays: days }).pipe(
        switchMap(res => res.success ? this.api.saveBackupSchedule(sched) : of(res))),
      {
        ok: () => { this.toasts.flash('Backup settings saved.'); this.load(); },
        fail: message => this.formError.set(message),
        busy: b => this.saving.set(b),
      });
  }

  backUpNow(m: BackupMissingRow): void {
    if (this.asking() !== null) return;
    this.rowError.set('');
    this.asking.set(m.companyId);
    this.api.backUpNow(m.companyId).pipe(finalize(() => this.asking.set(null))).subscribe({
      next: res => res.success ? this.toasts.flash(res.message || 'Backup asked for.') : this.rowError.set(res.message || 'Could not ask for a backup.'),
      error: err => this.rowError.set(apiMessage(err, 'Could not ask for a backup.')),
    });
  }
}
