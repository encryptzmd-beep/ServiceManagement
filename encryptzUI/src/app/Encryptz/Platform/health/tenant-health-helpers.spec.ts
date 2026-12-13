import { TenantHealthRow } from '../platform-api';
import { healthFigures, healthPill, inHealthView, lastActivity, shortDate, trendChip, weekText } from './tenant-health-helpers';

const row = (over: Partial<TenantHealthRow>): TenantHealthRow => ({
  companyId: 1, companyName: 'Meera Home Appliances', companyCode: 'MHA', city: 'Kozhikode', status: 'Active', billingState: 'Managed',
  createdAt: '2026-07-15T15:51:14', lastActivityAt: null, partnerName: null, activeUsers7: 0, sessions7: 0, sessionsBefore7: 0,
  newRecords30: 0, dbSizeMb: null, trialEndsOn: null, risk: null, ...over,
});

describe('tenant health list helpers', () => {
  const list = [
    row({ risk: 'NoActivity' }),
    row({ lastActivityAt: '2026-12-12T21:24:56', sessions7: 10, sessionsBefore7: 6, activeUsers7: 2 }),
    row({ lastActivityAt: '2026-12-01T10:00:00', sessions7: 1, sessionsBefore7: 9, risk: 'Falling' }),
    row({}),
  ];

  it('counts the figures and the tabs', () => {
    expect(healthFigures(list)).toEqual({ all: 4, week: 2, noActivity: 1, falling: 1, atRisk: 2, never: 2 });
    expect(list.filter(r => inHealthView(r, 'AtRisk')).length).toBe(2);
    expect(list.filter(r => inHealthView(r, 'All')).length).toBe(4);
  });

  it('says when a tenant last worked, or when it joined', () => {
    expect(lastActivity(list[0], '2026-12-13')).toEqual({ main: 'Never', sub: 'joined 15 Jul 2026', never: true });
    expect(lastActivity(list[1], '2026-12-13')).toEqual({ main: 'Yesterday', sub: '21:24', never: false });
    expect(lastActivity(list[2], '2026-12-13').sub).toBe('1 Dec 2026, 10:00');
    expect(shortDate(null)).toBe('');
  });

  it('words the week, the trend and the health', () => {
    expect(weekText(row({ activeUsers7: 1, sessions7: 1 }))).toBe('1 user · 1 session');
    expect(trendChip(list[1])).toEqual({ text: '+67%', tone: 'up' });
    expect(trendChip(list[2])?.tone).toBe('down');
    expect(trendChip(row({ sessions7: 2 }))?.tone).toBe('new');
    expect(trendChip(list[0])).toBeNull();
    expect(healthPill(list[0])).toEqual({ text: 'No activity for 14 days', tone: 'bad' });
    expect(healthPill(list[2]).tone).toBe('warn');
    expect(healthPill(list[3])).toEqual({ text: 'Not started', tone: 'new' });
    expect(healthPill(list[1]).tone).toBe('ok');
    expect(healthPill(row({ lastActivityAt: '2026-11-01T10:00:00' })).text).toBe('Quiet this week');
  });
});
