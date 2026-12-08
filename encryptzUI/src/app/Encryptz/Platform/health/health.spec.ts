import { PLATFORM_NAV } from '../shell/platform-shell';
import { PlatformAlert } from '../platform-api';
import { alertKind, alertLink, at, duration, sortAlerts } from './health-helpers';

const alert = (over: Partial<PlatformAlert>): PlatformAlert => ({
  alertId: 1, alertKey: 'k', kind: 'ServerDown', severity: 'Warning', title: 't', body: '', link: '', companyId: null, companyName: null,
  raisedAt: '2026-12-08T10:00:00', lastSeenAt: '2026-12-08T10:00:00', occurrences: 1, resolvedAt: null, resolveNote: null, resolvedByName: null,
  isRead: false, ...over,
});

describe('errors and alerts', () => {
  it('lists open critical alerts first, then the latest', () => {
    const list = sortAlerts([
      alert({ alertId: 1, lastSeenAt: '2026-12-08T12:00:00', resolvedAt: '2026-12-08T12:30:00' }),
      alert({ alertId: 2, lastSeenAt: '2026-12-08T11:00:00' }),
      alert({ alertId: 3, severity: 'Critical', lastSeenAt: '2026-12-08T09:00:00' }),
      alert({ alertId: 4, lastSeenAt: '2026-12-08T11:30:00' }),
    ]);
    expect(list.map(a => a.alertId)).toEqual([3, 4, 2, 1]);
  });

  it('opens only pages of the console from an alert', () => {
    expect(alertLink('/platform/tenants/7')).toBe('/platform/tenants/7');
    expect(alertLink('/platform/admin?servers')).toBe('/platform/admin?servers');
    expect(alertLink('https://evil.example.invalid')).toBeNull();
    expect(alertLink('/platform//evil')).toBeNull();
    expect(alertLink('/crm/leads')).toBeNull();
  });

  it('says times, durations and kinds in plain words', () => {
    expect(at('2026-12-08T18:05:00')).toBe('2026-12-08 18:05');
    expect(duration(3500)).toBe('3.5 s');
    expect(duration(4000)).toBe('4 s');
    expect(duration(120)).toBe('120 ms');
    expect(alertKind('ProvisionFailed')).toBe('Database build failed');
  });

  it('is in the sidebar for health.view', () => {
    expect(PLATFORM_NAV.find(n => n.key === '/platform/health')?.permission).toBe('health.view');
  });
});
