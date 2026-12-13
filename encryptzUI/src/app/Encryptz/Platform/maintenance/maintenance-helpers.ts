import { BackupDriveStatus, BackupSchedule, MaintenanceInfo, MaintenanceMode, MaintenanceScope, TenantBackupRow } from '../platform-api';

/** Who is paused, as the three choice cards of Maintenance mode show it. */
export type PauseChoice = 'Nobody' | 'All' | 'Chosen';

export const PAUSE_CHOICES: { value: PauseChoice; title: string; text: string }[] = [
  { value: 'Nobody', title: 'Nobody', text: 'Every tenant works as usual.' },
  { value: 'All', title: 'Every tenant', text: 'All users can read but not save.' },
  { value: 'Chosen', title: 'Chosen tenants', text: 'Only the tenants you pick.' },
];

export function choiceOf(mode: MaintenanceMode, scope: MaintenanceScope): PauseChoice {
  if (mode !== 'ReadOnly') return 'Nobody';
  return scope === 'Selected' ? 'Chosen' : 'All';
}

/** The mode and scope saved for a choice; Nobody keeps the scope so the chosen list is not lost. */
export function modeOf(choice: PauseChoice, keepScope: MaintenanceScope): { mode: MaintenanceMode; scope: MaintenanceScope } {
  if (choice === 'Nobody') return { mode: 'Off', scope: keepScope };
  return { mode: 'ReadOnly', scope: choice === 'Chosen' ? 'Selected' : 'All' };
}

export interface StateLine { tone: 'ok' | 'ro' | 'warn' | 'off'; title: string; text: string; }

/** The strip at the top of Maintenance mode: what the saved settings do right now. */
export function pauseState(i: MaintenanceInfo, at: (v: string | null) => string): StateLine {
  if (i.mode !== 'ReadOnly') return { tone: 'ok', title: 'Live: every tenant can save', text: 'Nothing is paused.' };
  const n = i.companies.length;
  const title = i.scope === 'All' ? 'Read-only: no tenant can save'
    : `Read-only: ${n} ${n === 1 ? 'tenant cannot' : 'tenants cannot'} save`;
  const parts = [i.updatedAt ? 'Since ' + at(i.updatedAt) : '', i.message ? `"${i.message}"` : ''].filter(Boolean);
  return { tone: 'ro', title, text: parts.join(' · ') || 'Users can look at their data but cannot save.' };
}

/** The strip at the top of Backups. */
export function backupState(s: BackupSchedule, at: (v: string | null) => string): StateLine {
  if (!s.isOn) return { tone: 'off', title: 'Daily backups are off', text: 'No tenant database is backed up by the platform. Turn them on in Settings once the backup folder is set.' };
  const last = s.lastRunAt ? 'Last run ' + at(s.lastRunAt) : 'Not run yet';
  const need = s.missing.length + (s.driveFailed?.length ?? 0);
  const drive = s.driveOn ? `Google Drive: ${s.onDrive26h ?? 0} of ${s.databases} copied` : '';
  return {
    tone: need ? 'warn' : 'ok',
    title: `Daily backups are on: ${s.backedUp26h} of ${s.databases} databases have a good backup from the last 26 hours`,
    text: [last, drive, need ? `${need} ${need === 1 ? 'needs' : 'need'} attention` : ''].filter(Boolean).join(' · '),
  };
}

/** What the Google Drive column of a backup says. */
export function driveCell(b: TenantBackupRow, drive: BackupDriveStatus | null, at: (v: string | null) => string): { pill: string; tone: 'ok' | 'bad' | ''; note: string } {
  if (b.driveRemovedAt) return { pill: 'Removed ' + at(b.driveRemovedAt), tone: '', note: '' };
  if (b.driveFileId) return { pill: 'Copied', tone: 'ok', note: (b.driveCopiedAt ? at(b.driveCopiedAt) + ' · ' : '') + 'encrypted' };
  if (b.driveError) return { pill: 'Copy failed', tone: 'bad', note: b.driveError };
  if (b.removedAt) return { pill: 'Not copied', tone: '', note: '' };
  const on = !!drive?.connected && drive.isOn && !!drive.onSince;
  if (on && b.verified && b.finishedAt >= drive!.onSince!) return { pill: 'Waiting', tone: '', note: 'Copied within a few minutes' };
  return { pill: 'Not copied', tone: '', note: on ? 'Taken before the copy was on' : 'Drive was off then' };
}

/** "4.6 GB of 15 GB used", or '' when not read yet. */
export function driveSpace(d: BackupDriveStatus, size: (b: number | null) => string): string {
  if (d.usedBytes === null || d.usedBytes === undefined) return '';
  return d.limitBytes ? `${size(d.usedBytes)} of ${size(d.limitBytes)} used` : `${size(d.usedBytes)} used (no limit)`;
}

/** The width of the space bar, 0 to 100. */
export function drivePercent(d: BackupDriveStatus): number {
  if (!d.limitBytes || d.usedBytes === null || d.usedBytes === undefined) return 0;
  return Math.min(100, Math.round((d.usedBytes / d.limitBytes) * 100));
}

/** Backups taken when a tenant was deleted (the scheduled ones are on each tenant's page). */
export function deletedBackups(rows: TenantBackupRow[]): TenantBackupRow[] {
  return rows.filter(b => b.reason === 'Delete');
}

export function hourText(h: number): string { return `from ${String(h).padStart(2, '0')}:00 India time`; }
