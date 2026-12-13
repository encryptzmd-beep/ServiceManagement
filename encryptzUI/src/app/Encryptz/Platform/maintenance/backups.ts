import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { finalize, of, switchMap } from 'rxjs';
import { BackupDriveFailedRow, BackupDriveStatus, BackupMissingRow, BackupSchedule, MaintenanceInfo, PlatformConsoleApi, TenantBackupRow, apiMessage } from '../platform-api';
import { PlatformSessionService } from '../platform-session';
import { PlatformStepUpService } from '../platform-step-up';
import { ToastService } from '../../Services/toast-service';
import { backupSize, sendWithCode } from '../tenants/tenant-helpers';
import { folderProblem, retentionProblem, when } from '../notices/notice-helpers';
import { scheduleProblem } from '../tenants/backup-helpers';
import { backupState, deletedBackups, driveCell, drivePercent, driveSpace, hourText } from './maintenance-helpers';

/** Where Google sends the user back after Connect Google Drive (an Authorized redirect URI of the Google client). */
export const DRIVE_CALLBACK = '/platform/backups/drive-callback';

/** The recovery key dialog: shown once after connecting, or with Show key. */
export interface KeyDialog { key: string; first: boolean; }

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

  // ── Google Drive (MainDB 82) ──
  drive = signal<BackupDriveStatus | null>(null);
  driveOn = signal(false);
  driveFolder = signal('');
  driveBusy = signal(false);
  driveError = signal('');
  disconnectAsk = signal(false);
  keyDialog = signal<KeyDialog | null>(null);
  keyTicked = signal(false);
  keyCopied = signal(false);
  readonly driveCell = driveCell;
  readonly driveSpace = driveSpace;
  readonly drivePercent = drivePercent;
  readonly driveFailed = computed<BackupDriveFailedRow[]>(() => this.schedule()?.driveFailed ?? []);
  readonly attention = computed(() => this.missing().length + this.driveFailed().length);

  ngOnInit(): void {
    // back from Google (drive-callback): open Settings and show the new recovery key once
    const back = (typeof history !== 'undefined' ? history.state : null) as { driveConnected?: { accountEmail: string; recoveryKey: string | null } } | null;
    if (back?.driveConnected) {
      this.tab.set('settings');
      this.toasts.flash('Google Drive connected: ' + back.driveConnected.accountEmail);
      if (back.driveConnected.recoveryKey) this.openKey(back.driveConnected.recoveryKey, true);
      history.replaceState({ ...history.state, driveConnected: null }, '');
    }
    this.load();
  }

  loadDrive(): void {
    this.api.backupDrive().subscribe({
      next: res => {
        if (!res.success || !res.data) return;
        this.drive.set(res.data);
        this.driveOn.set(res.data.isOn);
        this.driveFolder.set(res.data.folderName);
      },
    });
  }

  /** The e-mailed code, then off to Google's page; Google sends the user back to the drive-callback page. */
  connectDrive(): void {
    if (this.driveBusy()) return;
    this.driveError.set('');
    void sendWithCode(this.stepUp, () => this.api.connectBackupDrive(window.location.origin + DRIVE_CALLBACK), {
      ok: res => { if (res.data) window.location.assign(res.data); },
      fail: m => this.driveError.set(m),
      busy: b => this.driveBusy.set(b),
    });
  }

  disconnectDrive(): void {
    if (this.driveBusy()) return;
    this.driveError.set('');
    void sendWithCode(this.stepUp, () => this.api.disconnectBackupDrive(), {
      ok: res => { this.disconnectAsk.set(false); this.toasts.flash(res.message || 'Google Drive disconnected.'); this.load(); },
      fail: m => this.driveError.set(m),
      busy: b => this.driveBusy.set(b),
    });
  }

  showKey(): void {
    if (this.driveBusy()) return;
    this.driveError.set('');
    void sendWithCode(this.stepUp, () => this.api.backupDriveKey(), {
      ok: res => this.openKey(res.data ?? '', !this.drive()?.keySavedAt),
      fail: m => this.driveError.set(m),
      busy: b => this.driveBusy.set(b),
    });
  }

  private openKey(key: string, first: boolean): void {
    this.keyTicked.set(false);
    this.keyCopied.set(false);
    this.keyDialog.set({ key, first });
  }

  copyKey(): void {
    const k = this.keyDialog()?.key;
    if (!k) return;
    void navigator.clipboard?.writeText(k).then(() => this.keyCopied.set(true), () => this.keyCopied.set(false));
  }

  downloadKey(): void {
    const k = this.keyDialog()?.key;
    if (!k) return;
    const text = `Encryptz backups on Google Drive: recovery key\n\n${k}\n\nKeep this off the server. It opens the encrypted copies (.bak.ezbk) with tools/backup-drive/decrypt-backup.js.\n`;
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'encryptz-backup-recovery-key.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /** Done: when "I have saved it" is ticked the key counts as saved (needed before the copy can be switched on). */
  closeKey(): void {
    const d = this.keyDialog();
    if (!d) return;
    if (!this.keyTicked()) { if (d.first) return; this.keyDialog.set(null); return; }
    this.api.backupDriveKeySaved().subscribe({
      next: () => { this.keyDialog.set(null); this.loadDrive(); },
      error: () => this.keyDialog.set(null),
    });
  }

  copyToDriveNow(r: BackupDriveFailedRow): void {
    if (this.asking() !== null) return;
    this.rowError.set('');
    this.asking.set(r.tenantBackupId);
    this.api.copyBackupToDrive(r.tenantBackupId).pipe(finalize(() => this.asking.set(null))).subscribe({
      next: res => res.success ? this.toasts.flash(res.message || 'Asked for.') : this.rowError.set(res.message || 'Could not ask for the copy.'),
      error: err => this.rowError.set(apiMessage(err, 'Could not ask for the copy.')),
    });
  }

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
    this.loadDrive();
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

  /** One Save for every box: the folder and how long deleted tenants' backups are kept, the daily backups, then Google Drive. */
  save(): void {
    if (this.saving()) return;
    const folder = this.folder().trim();
    const days = Number(this.retention());
    const sched = { isOn: this.scheduleOn(), hour: Number(this.hour()), copyFolder: this.copyFolder().trim(),
                    keepDaily: Number(this.keepDaily()), keepWeekly: Number(this.keepWeekly()), keepMonthly: Number(this.keepMonthly()) };
    const problem = (folder ? folderProblem(folder) : null) ?? retentionProblem(days)
      ?? scheduleProblem(sched.hour, sched.keepDaily, sched.keepWeekly, sched.keepMonthly)
      ?? (sched.copyFolder ? folderProblem(sched.copyFolder)?.replace('backup folder', 'copy folder') ?? null : null)
      ?? (sched.isOn && !folder ? 'Give the backup folder: the daily backups are written there.' : null)
      ?? (this.drive()?.connected && this.driveFolder().trim().length > 100 ? 'Give a Drive folder name of at most 100 characters.' : null)
      ?? (this.driveOn() && this.drive()?.connected && !this.drive()?.keySavedAt ? 'Save the recovery key first (Show key), then switch the copy on.' : null);
    this.formError.set('');
    if (problem) { this.formError.set(problem); return; }
    void sendWithCode(this.stepUp,
      () => this.api.saveBackupSettings({ folder, retentionDays: days }).pipe(
        switchMap(res => res.success ? this.api.saveBackupSchedule(sched) : of(res)),
        // the Drive box, when an account is connected (the same e-mailed code)
        switchMap(res => res.success && this.drive()?.connected
          ? this.api.saveBackupDrive({ isOn: this.driveOn(), folderName: this.driveFolder().trim() }) : of(res))),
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
