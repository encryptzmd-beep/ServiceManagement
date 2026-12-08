import { CompanyBackupRow, RestoreStatus, TenantRestoreRow } from '../platform-api';

// Scheduled backups and restore (MainDB 53): words and checks kept apart from the pages for tests.

/** Daily, Weekly, Monthly; Manual for Back up now; Before delete. */
export function backupKind(b: Pick<CompanyBackupRow, 'reason' | 'tier'>): string {
  if (b.reason === 'Scheduled') return b.tier ?? 'Scheduled';
  return b.reason === 'Delete' ? 'Before delete' : b.reason;
}

const STATUS: Record<RestoreStatus, string> = {
  Queued: 'Waiting to start', Running: 'Restoring', Restored: 'Restored, not in use yet', Failed: 'Failed',
  Swapped: 'In use', Discarding: 'Being removed', Discarded: 'Discarded',
};

export function restoreStatus(s: RestoreStatus): string { return STATUS[s] ?? s; }

/** The restore still open (one at most): waiting, running, restored and not used, failed, or being removed. */
export function openRestore(list: TenantRestoreRow[]): TenantRestoreRow | null {
  return list.find(r => r.status === 'Queued' || r.status === 'Running' || r.status === 'Restored' || r.status === 'Failed' || r.status === 'Discarding') ?? null;
}

/** True while the page should look again by itself. */
export function busy(r: TenantRestoreRow | null, backupAsked: boolean): boolean {
  return backupAsked || (!!r && (r.status === 'Queued' || r.status === 'Running' || r.status === 'Discarding'));
}

export function scheduleProblem(hour: number, daily: number, weekly: number, monthly: number): string | null {
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return 'Give the hour from 0 to 23 (India time).';
  if (!Number.isInteger(daily) || daily < 1 || daily > 60) return 'Keep 1 to 60 daily backups.';
  if (!Number.isInteger(weekly) || weekly < 0 || weekly > 52) return 'Keep 0 to 52 weekly backups.';
  if (!Number.isInteger(monthly) || monthly < 0 || monthly > 36) return 'Keep 0 to 36 monthly backups.';
  return null;
}
