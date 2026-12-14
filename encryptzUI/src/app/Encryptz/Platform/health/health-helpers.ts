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
  PaymentTwice: 'Paid twice', PaymentProblem: 'Payment not recorded',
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

// ── Redesign 2026-12-13: figures, search, icons and the bell list ──

/** Open alerts by severity, for the figures at the top. */
export function openFigures(list: PlatformAlert[]): { critical: number; warnings: number } {
  const open = list.filter(a => !a.resolvedAt);
  return { critical: open.filter(a => a.severity === 'Critical').length, warnings: open.filter(a => a.severity !== 'Critical').length };
}

/** The alerts whose title, text, tenant or kind has every word of the search. */
export function searchAlerts(list: PlatformAlert[], search: string): PlatformAlert[] {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  return list.filter(a => {
    const text = [a.title, a.body, a.companyName, alertKind(a.kind)].filter(Boolean).join(' ').toLowerCase();
    return words.every(w => text.includes(w));
  });
}

const KIND_ICON: Record<string, string> = {
  ErrorSpike: 'bolt', ProvisionFailed: 'storage', ScriptRunFailed: 'terminal',
  DeleteFailed: 'delete_forever', BackupFailed: 'backup', ServerDown: 'dns', PaymentTwice: 'payments', PaymentProblem: 'payments',
};

/** The icon of an alert kind (Material Icons). */
export function alertIcon(kind: string): string { return KIND_ICON[kind] ?? 'warning'; }

/** The bell list: the open alerts, critical first, then the latest; at most `take`. */
export function bellAlerts(list: PlatformAlert[], take = 6): PlatformAlert[] {
  return sortAlerts(list.filter(a => !a.resolvedAt)).slice(0, take);
}
