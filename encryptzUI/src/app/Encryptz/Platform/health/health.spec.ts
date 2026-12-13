import { PLATFORM_NAV } from '../shell/platform-shell';
import { PlatformAlert } from '../platform-api';
import { alertIcon, alertKind, alertLink, at, bellAlerts, duration, openFigures, searchAlerts, sortAlerts } from './health-helpers';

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

describe('errors and alerts redesign', () => {
  const a = (p: Partial<PlatformAlert>): PlatformAlert => ({
    alertId: 1, alertKey: 'k', kind: 'ErrorSpike', severity: 'Warning', title: 'Many errors: POST /api/complaints', body: '42 errors in one hour', link: '',
    companyId: 5, companyName: 'Arjun Electricals', raisedAt: '2026-12-13T08:05:00', lastSeenAt: '2026-12-13T08:58:00', occurrences: 42,
    resolvedAt: null, resolveNote: null, resolvedByName: null, isRead: false, ...p,
  });
  const list = [
    a({ alertId: 1 }),
    a({ alertId: 2, severity: 'Critical', kind: 'ServerDown', title: 'Server not answering: SQL-02', companyName: null, lastSeenAt: '2026-12-13T10:42:00' }),
    a({ alertId: 3, resolvedAt: '2026-12-12T10:00:00', severity: 'Critical' }),
  ];

  it('counts the open alerts by severity', () => {
    expect(openFigures(list)).toEqual({ critical: 1, warnings: 1 });
  });

  it('searches title, text, tenant and kind', () => {
    expect(searchAlerts(list, 'arjun').map(x => x.alertId)).toEqual([1, 3]);
    expect(searchAlerts(list, 'not answering').map(x => x.alertId)).toEqual([2]);
    expect(searchAlerts(list, 'many errors complaints').map(x => x.alertId)).toEqual([1, 3]);
    expect(searchAlerts(list, ' ').length).toBe(3);
  });

  it('lists the open alerts in the bell, critical first', () => {
    expect(bellAlerts(list).map(x => x.alertId)).toEqual([2, 1]);
    expect(bellAlerts(list, 1).map(x => x.alertId)).toEqual([2]);
  });

  it('has an icon for each kind', () => {
    expect(alertIcon('ServerDown')).toBe('dns');
    expect(alertIcon('Something')).toBe('warning');
  });
});
