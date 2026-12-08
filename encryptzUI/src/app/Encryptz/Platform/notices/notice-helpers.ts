import { BroadcastSeverity, BroadcastTarget, SaveBroadcast } from '../platform-api';

/** The checks of the API (BroadcastRules, MaintenanceRules, TenantDeleteRules), so the form answers at once. */

export const SEVERITIES: { key: BroadcastSeverity; label: string }[] = [
  { key: 'Info', label: 'Information' },
  { key: 'Warning', label: 'Warning' },
  { key: 'Critical', label: 'Critical (cannot be closed)' },
];

export const TARGETS: { key: BroadcastTarget; label: string }[] = [
  { key: 'All', label: 'Everybody' },
  { key: 'Companies', label: 'Chosen tenants' },
  { key: 'Product', label: 'Tenants of an application' },
  { key: 'Plan', label: 'Tenants on a plan' },
  { key: 'Partner', label: 'Tenants of a partner' },
];

export const ADS_ORIGIN = 'https://ads.encryptz.in';

/** Now in India time, as a datetime-local value: 2026-12-08T18:30. */
export function indiaNowLocal(now = Date.now()): string {
  return new Date(now + 330 * 60_000).toISOString().slice(0, 16);
}

/** A datetime-local value plus hours (still India time). */
export function addHours(local: string, hours: number): string {
  const t = Date.parse(local + ':00Z');
  return isNaN(t) ? local : new Date(t + hours * 3_600_000).toISOString().slice(0, 16);
}

/** '2026-12-08T18:30:00' → '2026-12-08 18:30'. */
export function when(v: string | null | undefined): string {
  return v ? v.slice(0, 16).replace('T', ' ') : '';
}

/** A link opens a page of this site only: "/x", never "//host" (as BroadcastRules.IsSafeLink). */
export function isSafeLink(link: string | null | undefined): boolean {
  const text = (link ?? '').trim();
  return text.length === 0 || (text.length <= 300 && /^\/(?![/\\])[^\s<>"']*$/.test(text));
}

export function broadcastProblem(b: SaveBroadcast): string | null {
  const title = b.title.trim();
  if (!title || title.length > 200) return 'Give the title (up to 200 characters).';
  if (b.body.length > 1000) return 'The message is up to 1,000 characters.';
  if (!isSafeLink(b.link)) return 'The link is a page of this site, starting with / (for example /settings/subscription).';
  if (!SEVERITIES.some(s => s.key === b.severity)) return 'Choose how important it is.';
  if (!TARGETS.some(t => t.key === b.target)) return 'Choose who gets it.';
  if ((b.target === 'Product' || b.target === 'Plan' || b.target === 'Partner') && !(Number(b.targetId) > 0)) return 'Choose the application, plan or partner.';
  if (b.target === 'Companies' && !(b.companyIds?.length)) return 'Choose at least one company.';
  if (!b.startsAt) return 'Give the start time.';
  if (b.expiresAt && b.expiresAt <= b.startsAt) return 'The end time is after the start time.';
  if (b.showAsBanner && !b.expiresAt) return 'A banner needs an end time.';
  return null;
}

/** As TenantDeleteRules.FolderProblem: a full path of the database server, no quotes or ;. */
export function folderProblem(folder: string): string | null {
  const f = folder.trim();
  if (!f) return 'Give the backup folder (a folder of the database server, for example D:\\EncryptzBackups).';
  if (f.length > 300) return 'The backup folder is up to 300 characters.';
  if (!/^(?:[A-Za-z]:\\|\\\\[A-Za-z0-9._$-]+\\[A-Za-z0-9._$ -]+|\/)[^'";<>|*?\r\n\t]*$/.test(f))
    return 'The backup folder must be a full path (D:\\Backups, \\\\server\\share or /var/opt/mssql/backup) without quotes or ;.';
  if (f.replace(/\\/g, '/').split('/').includes('..')) return 'The backup folder may not contain "..".';
  return null;
}

export function retentionProblem(days: number): string | null {
  return !Number.isInteger(days) || days < 0 || days > 3650 ? 'Keep backups 0 (for ever) to 3650 days.' : null;
}

/** As MaintenanceRules.AdsUrlProblem: empty (no ads) or a page on the ads origin. */
export function adsUrlProblem(url: string): string | null {
  const u = url.trim();
  if (!u) return null;
  if (u.length > 300) return 'The address is up to 300 characters.';
  let ok = u.startsWith(ADS_ORIGIN + '/') && !u.includes('"') && !u.includes("'");
  try { ok = ok && new URL(u).origin === ADS_ORIGIN; } catch { ok = false; }
  return ok ? null : `The ads page must be on ${ADS_ORIGIN}/ (the app may frame only that address).`;
}
