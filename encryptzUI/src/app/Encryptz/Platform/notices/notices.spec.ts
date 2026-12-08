import { PLATFORM_NAV } from '../shell/platform-shell';
import { SaveBroadcast } from '../platform-api';
import { backupSize, deleteProblem, deleteStepLabel } from '../tenants/tenant-helpers';
import { addHours, adsUrlProblem, broadcastProblem, folderProblem, indiaNowLocal, isSafeLink, retentionProblem, when } from './notice-helpers';

const broadcast = (over: Partial<SaveBroadcast> = {}): SaveBroadcast => ({
  broadcastId: 0, title: 'Maintenance tonight', body: 'Saving is paused from 10 to 11 PM.', link: '', severity: 'Warning', target: 'All',
  targetId: null, adminsOnly: false, showAsBanner: true, startsAt: '2026-12-08T18:00', expiresAt: '2026-12-08T23:00', companyIds: null, rowVer: null,
  ...over,
});

describe('broadcasts', () => {
  it('needs a title, an audience and a safe link, as the API', () => {
    expect(broadcastProblem(broadcast())).toBeNull();
    expect(broadcastProblem(broadcast({ title: ' ' }))).toContain('title');
    expect(broadcastProblem(broadcast({ link: 'https://evil.example.invalid' }))).toContain('link');
    expect(broadcastProblem(broadcast({ link: '//evil.example.invalid' }))).toContain('link');
    expect(broadcastProblem(broadcast({ link: '/settings/subscription' }))).toBeNull();
    expect(broadcastProblem(broadcast({ target: 'Plan' }))).toContain('Choose');
    expect(broadcastProblem(broadcast({ target: 'Plan', targetId: 3 }))).toBeNull();
    expect(broadcastProblem(broadcast({ target: 'Companies' }))).toContain('company');
    expect(broadcastProblem(broadcast({ target: 'Companies', companyIds: [4] }))).toBeNull();
    expect(broadcastProblem(broadcast({ expiresAt: '2026-12-08T18:00' }))).toContain('after');
    expect(broadcastProblem(broadcast({ expiresAt: null }))).toBe('A banner needs an end time.');
    expect(broadcastProblem(broadcast({ expiresAt: null, showAsBanner: false }))).toBeNull();
  });

  it('opens only pages of this site', () => {
    expect(isSafeLink('')).toBe(true);
    expect(isSafeLink('/crm/leads')).toBe(true);
    expect(isSafeLink('/\\evil.example.invalid')).toBe(false);
    expect(isSafeLink('javascript:alert(1)')).toBe(false);
  });

  it('works in India time', () => {
    expect(indiaNowLocal(Date.parse('2026-12-08T10:00:00Z'))).toBe('2026-12-08T15:30');
    expect(addHours('2026-12-08T23:30', 2)).toBe('2026-12-09T01:30');
    expect(when('2026-12-08T18:00:00')).toBe('2026-12-08 18:00');
    expect(when(null)).toBe('');
  });
});

describe('maintenance, backups and ads', () => {
  it('takes a full backup folder without quotes', () => {
    expect(folderProblem('D:\\EncryptzBackups')).toBeNull();
    expect(folderProblem('\\\\backup-01\\sql\\tenants')).toBeNull();
    expect(folderProblem('/var/opt/mssql/backup')).toBeNull();
    expect(folderProblem('Backups')).not.toBeNull();
    expect(folderProblem("D:\\Back'ups")).not.toBeNull();
    expect(folderProblem('D:\\x;DROP DATABASE y')).not.toBeNull();
    expect(folderProblem('D:\\Backups\\..\\Windows')).not.toBeNull();
    expect(retentionProblem(0)).toBeNull();
    expect(retentionProblem(-1)).not.toBeNull();
    expect(retentionProblem(3651)).not.toBeNull();
  });

  it('frames only the ads address', () => {
    expect(adsUrlProblem('')).toBeNull();
    expect(adsUrlProblem('https://ads.encryptz.in/slot.html')).toBeNull();
    expect(adsUrlProblem('https://ads.encryptz.in.evil.example.invalid/slot.html')).not.toBeNull();
    expect(adsUrlProblem('http://ads.encryptz.in/slot.html')).not.toBeNull();
    expect(adsUrlProblem('https://example.invalid/slot.html')).not.toBeNull();
  });

  it('has the pages in the sidebar with the permission the API asks for', () => {
    const perm = (key: string) => PLATFORM_NAV.find(n => n.key === key)?.permission;
    expect(perm('/platform/broadcasts')).toBe('broadcasts.send');
    expect(perm('/platform/maintenance')).toBe('settings.manage');
    expect(perm('/platform/ads')).toBe('ads.manage');
  });
});

describe('tenant delete', () => {
  it('needs the company code typed and a reason', () => {
    expect(deleteProblem({ confirmCode: '', reason: 'Closed' }, 'MCS')).toContain('Type');
    expect(deleteProblem({ confirmCode: 'ABC', reason: 'Closed' }, 'MCS')).toContain('does not match');
    expect(deleteProblem({ confirmCode: ' mcs ', reason: ' ' }, 'MCS')).toBe('Give the reason.');
    expect(deleteProblem({ confirmCode: 'mcs', reason: 'Closed the business' }, 'MCS')).toBeNull();
  });

  it('names the steps and the sizes in plain words', () => {
    expect(deleteStepLabel('Verify')).toBe('Checking the backup');
    expect(deleteStepLabel(null)).toBe('');
    expect(backupSize(null)).toBe('');
    expect(backupSize(512)).toBe('512 bytes');
    expect(backupSize(1536)).toBe('1.5 KB');
    expect(backupSize(5 * 1024 * 1024)).toBe('5 MB');
  });
});
