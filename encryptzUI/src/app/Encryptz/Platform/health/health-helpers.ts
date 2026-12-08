import { PlatformAlert } from '../platform-api';

/** '2026-12-08T18:00:00' → '2026-12-08 18:00'. */
export function at(v: string | null | undefined): string {
  return v ? v.slice(0, 16).replace('T', ' ') : '';
}

/** 3500 → '3.5 s'; 120 → '120 ms'. */
export function duration(ms: number): string {
  return ms >= 1000 ? (ms / 1000).toFixed(1).replace(/\.0$/, '') + ' s' : ms + ' ms';
}

const KIND_LABEL: Record<string, string> = {
  ErrorSpike: 'Many errors', ProvisionFailed: 'Database build failed', ScriptRunFailed: 'Script run failed',
  DeleteFailed: 'Delete failed', BackupFailed: 'Backup failed', ServerDown: 'Server not answering',
};

export function alertKind(kind: string): string { return KIND_LABEL[kind] ?? kind; }

/** Open first (critical before warning), then the latest. */
export function sortAlerts(list: PlatformAlert[]): PlatformAlert[] {
  const rank = (a: PlatformAlert) => (a.resolvedAt ? 2 : a.severity === 'Critical' ? 0 : 1);
  return [...list].sort((a, b) => rank(a) - rank(b) || b.lastSeenAt.localeCompare(a.lastSeenAt));
}

/** A link of an alert opens a page of the console only. */
export function alertLink(link: string): string | null {
  return /^\/platform(\/|\?|$)/.test(link) && !link.includes('//') ? link : null;
}
