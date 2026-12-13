import { BackupSchedule, MaintenanceInfo, MaintenanceMode, MaintenanceScope, TenantBackupRow } from '../platform-api';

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
  if (!s.isOn) return { tone: 'off', title: 'Daily backups are off', text: 'No company database is backed up by the platform. Turn them on in Settings once the backup folder is set.' };
  const last = s.lastRunAt ? 'Last run ' + at(s.lastRunAt) : 'Not run yet';
  const need = s.missing.length;
  return {
    tone: need ? 'warn' : 'ok',
    title: `Daily backups are on: ${s.backedUp26h} of ${s.databases} databases have a good backup from the last 26 hours`,
    text: need ? `${last} · ${need} ${need === 1 ? 'needs' : 'need'} attention` : last,
  };
}

/** Backups taken when a tenant was deleted (the scheduled ones are on each tenant's page). */
export function deletedBackups(rows: TenantBackupRow[]): TenantBackupRow[] {
  return rows.filter(b => b.reason === 'Delete');
}

export function hourText(h: number): string { return `from ${String(h).padStart(2, '0')}:00 India time`; }
