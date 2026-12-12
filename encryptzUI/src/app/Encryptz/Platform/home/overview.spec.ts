import { PlatformOverview } from '../platform-api';
import {
  attentionCards, axis, barPath, bars, change, cumulative, dayLabel, daysFrom, kpis, money, monthLabel, niceMax, pillPrefix, sparkPoints,
} from './overview-helpers';

function sample(): PlatformOverview {
  return {
    today: '2026-12-12T00:00:00',
    tenants: {
      activeTenants: 128, newThisMonth: 9, trialsRunning: 16, trialsEnding: 4, inGrace: 2, expiring30: 7, upgradeRequests: 3,
      provisionFailed: 0, suspended: 5, atRisk: 6, activeUsers7: 1946, activeUsersBefore7: 1850,
      newByMonth: [{ month: '2026-11-01T00:00:00', tenants: 12 }, { month: '2026-12-01T00:00:00', tenants: 9 }],
      byState: [{ state: 'Paid', tenants: 112 }], byModule: [], endingSoon: [],
    },
    money: { receivedThisMonth: 342000, receivedLastMonth: 305000, byMonth: [{ month: '2026-12-01T00:00:00', amount: 342000 }] },
    support: { new: 5, urgentNew: 2, unassigned: 3, open: 18, opened7: 24, openedBefore7: 20, byWeek: [], latest: [] },
  };
}

describe('Platform overview helpers', () => {
  it('lists the attention cards in order, opening the right list', () => {
    const cards = attentionCards(sample());
    expect(cards.map(c => c.key)).toEqual(['new', 'unassigned', 'grace', 'exp30', 'trials', 'upgrades', 'risk', 'failed']);
    expect(cards[0]).toEqual(expect.objectContaining({ count: 5, tone: 'crit', urgent: 2 }));
    expect(cards[0].list).toEqual(expect.objectContaining({ kind: 'tickets', filter: 'new' }));
    expect(cards[3].list).toEqual(expect.objectContaining({ kind: 'tile', tile: 'Expiring30' }));
    expect(cards[6].list.kind).toBe('risk');
  });

  it('greys a card at zero and keeps it', () => {
    const failed = attentionCards(sample()).find(c => c.key === 'failed')!;
    expect(failed.count).toBe(0);
    expect(failed.tone).toBe('ok');
    expect(failed.hint).toBe('All databases ready');
  });

  it('leaves out the cards and figures of a block without its permission', () => {
    const o = { ...sample(), money: null, support: null };
    expect(attentionCards(o).some(c => c.list.kind === 'tickets')).toBe(false);
    expect(kpis(o).map(k => k.key)).toEqual(['active', 'trials', 'users']);
    expect(attentionCards({ ...sample(), tenants: null, money: null }).map(c => c.key)).toEqual(['new', 'unassigned']);
  });

  it('builds the key figures with their change and their list', () => {
    const k = kpis(sample());
    expect(k.map(x => x.key)).toEqual(['active', 'money', 'trials', 'tickets', 'users']);
    expect(k[1]).toEqual(expect.objectContaining({ value: '₹3.42 L', delta: '▲ 12%', good: true }));
    expect(k[1].list.kind).toBe('payments');
    // more tickets opened than last week is not good news
    expect(k[3]).toEqual(expect.objectContaining({ value: '18', delta: '▲ 4', good: false }));
    expect(k[3].list).toEqual(expect.objectContaining({ kind: 'tickets', filter: 'open' }));
    expect(k[4].list.kind).toBe('users');
  });

  it('works out changes', () => {
    expect(change(10, 10, true)).toEqual({ text: 'no change', up: null });
    expect(change(5, 0, true)).toEqual({ text: '▲ new', up: true });
    expect(change(90, 100, true)).toEqual({ text: '▼ 10%', up: false });
    expect(change(3, 7, false)).toEqual({ text: '▼ 4', up: false });
  });

  it('writes money the Indian way', () => {
    expect(money(950)).toBe('₹950');
    expect(money(12500)).toBe('₹12.5 K');
    expect(money(342000)).toBe('₹3.42 L');
    expect(money(12000000)).toBe('₹1.20 Cr');
  });

  it('counts tenants back month by month', () => {
    expect(cumulative(128, [7, 12, 9])).toEqual([107, 119, 128]);
  });

  it('draws bars on a tidy scale with rounded tops', () => {
    expect(niceMax(0)).toBe(1);
    expect(niceMax(342000)).toBe(500000);
    expect(niceMax(18)).toBe(20);
    const c = bars([{ label: 'a', value: 10, text: '10' }, { label: 'b', value: 5, text: '5' }], 110, 100, 10);
    expect(c.max).toBe(10);
    expect(c.bars[0]).toEqual(expect.objectContaining({ x: 0, w: 50, h: 100, y: 0 }));
    expect(c.bars[1]).toEqual(expect.objectContaining({ x: 60, h: 50, y: 50, last: true }));
    expect(barPath(c.bars[1])).toBe('M60 100V54a4 4 0 0 1 4-4h42a4 4 0 0 1 4 4V100z');
    expect(barPath({ ...c.bars[1], h: 0 })).toBe('');
  });

  it('puts an axis on round steps', () => {
    expect(axis(42500)).toEqual({ max: 60000, step: 20000 });
    expect(axis(4, 3, true)).toEqual({ max: 6, step: 2 });
    expect(axis(1, 3, true)).toEqual({ max: 3, step: 1 });
  });

  it('draws a spark line only with two points or more', () => {
    expect(sparkPoints([1])).toBe('');
    expect(sparkPoints([0, 10], 100, 20)).toBe('0,17 100,3');
  });

  it('names the date of a list row', () => {
    expect(pillPrefix('InGrace', 'Grace')).toBe('Grace till');
    expect(pillPrefix('TrialsRunning', 'Trial')).toBe('Trial ends');
    expect(pillPrefix('UpgradeRequests', 'Plan')).toBe('Asked');
    expect(pillPrefix('ProvisionFailed', 'Failed')).toBe('');
  });

  it('reads dates', () => {
    expect(monthLabel('2026-12-01T00:00:00')).toBe('Dec');
    expect(dayLabel('2026-11-06T00:00:00')).toBe('6 Nov');
    expect(daysFrom('2026-12-12', '2026-12-18T00:00:00')).toBe(6);
    expect(daysFrom('2026-12-12', '2026-12-03')).toBe(-9);
    expect(daysFrom('2026-12-12', null)).toBeNull();
  });
});
