import { notifyIcon, timeAgo } from './notify-helpers';

describe('support notification helpers', () => {
  it('gives each kind its icon and colour', () => {
    expect(notifyIcon('NewTicket')).toEqual({ icon: 'add', tone: 'n' });
    expect(notifyIcon('CustomerReply')).toEqual({ icon: 'reply', tone: 'r' });
    expect(notifyIcon('HandedOver')).toEqual({ icon: 'arrow_forward', tone: 'n' });
    expect(notifyIcon('Resolved')).toEqual({ icon: 'check', tone: 'g' });
    expect(notifyIcon('NewTicket', 'Call back requested: SUP-000022')).toEqual({ icon: 'call', tone: 'r' });
  });

  it('says how long ago in plain words', () => {
    const now = new Date(2026, 11, 13, 15, 0, 0);
    expect(timeAgo(new Date(2026, 11, 13, 14, 59, 40), now)).toBe('Just now');
    expect(timeAgo(new Date(2026, 11, 13, 14, 35), now)).toBe('25 min ago');
    expect(timeAgo(new Date(2026, 11, 13, 13, 0), now)).toBe('2 h ago');
    expect(timeAgo(new Date(2026, 11, 12, 20, 0), now)).toBe('Yesterday');
    expect(timeAgo(new Date(2026, 11, 2, 9, 0), now)).toContain('Dec');
  });

  it('reads the time the server sends and leaves a bad one empty', () => {
    const now = new Date(2026, 11, 13, 15, 0, 0);
    expect(timeAgo('2026-12-13T14:50:00', now)).toBe('10 min ago');
    expect(timeAgo('not a date', now)).toBe('');
  });
});
