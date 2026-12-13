import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { BackupDriveStatus, BackupSchedule, MaintenanceInfo, TenantBackupRow } from '../platform-api';
import { PLATFORM_NAV } from '../shell/platform-shell';
import { PLATFORM_ROUTES } from '../platform.routes';
import { backupState, choiceOf, deletedBackups, driveCell, drivePercent, driveSpace, hourText, modeOf, pauseState } from './maintenance-helpers';
import { backupSize } from '../tenants/tenant-helpers';
import { MaintenanceModeComponent } from './maintenance-mode';
import { PlatformBackupsComponent } from './backups';

const at = (v: string | null) => (v ?? '').slice(0, 16).replace('T', ' ');
const info = (over: Partial<MaintenanceInfo> = {}): MaintenanceInfo => ({
  mode: 'Off', scope: 'All', message: '', backupFolder: 'D:\\EncryptzBackups', retentionDays: 90, updatedAt: '2026-12-13T22:10:00', companies: [], ...over,
});
const schedule = (over: Partial<BackupSchedule> = {}): BackupSchedule => ({
  isOn: true, hour: 2, copyFolder: '', keepDaily: 7, keepWeekly: 4, keepMonthly: 3, databases: 24, backedUp26h: 23,
  lastRunAt: '2026-12-13T02:00:00',
  missing: [{ companyId: 1227, companyName: 'Zelova Technologies', companyCode: 'ZELOVATE', databaseName: 'EZ_TEN_ZELOVATE', lastGoodAt: null, lastError: 'Disk full' }],
  ...over,
});

describe('Maintenance mode: who is paused', () => {
  it('maps the saved mode to the three choices and back', () => {
    expect(choiceOf('Off', 'Selected')).toBe('Nobody');
    expect(choiceOf('ReadOnly', 'All')).toBe('All');
    expect(choiceOf('ReadOnly', 'Selected')).toBe('Chosen');
    expect(modeOf('Nobody', 'Selected')).toEqual({ mode: 'Off', scope: 'Selected' });
    expect(modeOf('Chosen', 'All')).toEqual({ mode: 'ReadOnly', scope: 'Selected' });
    expect(modeOf('All', 'Selected')).toEqual({ mode: 'ReadOnly', scope: 'All' });
  });

  it('says in the strip what is in force now', () => {
    expect(pauseState(info(), at)).toEqual(expect.objectContaining({ tone: 'ok', title: 'Live: every tenant can save' }));
    const chosen = info({ mode: 'ReadOnly', scope: 'Selected', message: 'Back by 11 PM.',
      companies: [{ companyId: 1, companyName: 'Anil Kumar Electricals', companyCode: 'ANILKE' }, { companyId: 2, companyName: 'Lakshmi Home', companyCode: 'LAKSHMIHA' }] as MaintenanceInfo['companies'] });
    expect(pauseState(chosen, at)).toEqual({ tone: 'ro', title: 'Read-only: 2 tenants cannot save', text: 'Since 2026-12-13 22:10 · "Back by 11 PM."' });
    expect(pauseState(info({ mode: 'ReadOnly' }), at).title).toBe('Read-only: no tenant can save');
  });
});

describe('Backups: the strip and lists', () => {
  it('says how the daily backups stand', () => {
    expect(backupState(schedule(), at)).toEqual({ tone: 'warn',
      title: 'Daily backups are on: 23 of 24 databases have a good backup from the last 26 hours', text: 'Last run 2026-12-13 02:00 · 1 needs attention' });
    expect(backupState(schedule({ missing: [] }), at).tone).toBe('ok');
    expect(backupState(schedule({ isOn: false }), at).title).toBe('Daily backups are off');
    expect(hourText(2)).toBe('from 02:00 India time');
  });

  it('lists only the backups taken when a tenant was deleted', () => {
    const rows = [{ tenantBackupId: 1, reason: 'Delete' }, { tenantBackupId: 2, reason: 'Scheduled' }] as TenantBackupRow[];
    expect(deletedBackups(rows).map(b => b.tenantBackupId)).toEqual([1]);
  });
});

describe('Maintenance mode and Backups: menu and pages', () => {
  it('are in the Databases group with settings.manage', () => {
    for (const key of ['/platform/maintenance', '/platform/backups']) {
      const n = PLATFORM_NAV.find(x => x.key === key);
      expect(n?.group).toBe('Databases');
      expect(n?.permission).toBe('settings.manage');
    }
    expect(PLATFORM_NAV.find(x => x.key === '/platform/maintenance')?.label).toBe('Maintenance mode');
    const kids = PLATFORM_ROUTES.flatMap(r => r.children ?? []);
    expect(kids.find(r => r.path === 'backups')?.title).toBe('Backups');
    expect(kids.find(r => r.path === 'maintenance')?.title).toBe('Maintenance mode');
  });

  function setup() {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    return TestBed.inject(HttpTestingController);
  }

  it('shows the tenant list only when Chosen tenants is picked', () => {
    const http = setup();
    const f = TestBed.createComponent(MaintenanceModeComponent);
    f.detectChanges();
    http.expectOne(r => r.url.endsWith('/maintenance')).flush({ success: true, data: info() });
    f.detectChanges();
    const el: HTMLElement = f.nativeElement;
    expect(el.querySelector('.mt-state')?.textContent).toContain('Live: every tenant can save');
    expect(el.querySelectorAll('.mt-opt').length).toBe(3);
    expect(el.querySelector('#mt-find')).toBeNull();
    expect((el.querySelector('.mt-primary') as HTMLButtonElement).disabled).toBe(true);
    f.componentInstance.choice.set('Chosen');
    f.detectChanges();
    expect(el.textContent).toContain('Chosen tenants');
    expect(el.textContent).toContain('No tenant chosen yet.');
    f.componentInstance.save();
    expect(f.componentInstance.formError()).toBe('Add at least one tenant first.');
  });

  it('shows the databases that need attention, then the settings in one form', () => {
    const http = setup();
    const f = TestBed.createComponent(PlatformBackupsComponent);
    f.detectChanges();
    http.expectOne(r => r.url.endsWith('/maintenance')).flush({ success: true, data: info() });
    http.expectOne(r => r.url.endsWith('/backups') && r.method === 'GET').flush({ success: true, data: [] });
    http.expectOne(r => r.url.endsWith('/backups/schedule')).flush({ success: true, data: schedule() });
    f.detectChanges();
    const el: HTMLElement = f.nativeElement;
    expect(el.querySelector('.mt-state')?.textContent).toContain('23 of 24');
    expect(el.querySelector('.mt-table')?.textContent).toContain('Zelova Technologies');
    expect(el.querySelector('.mt-table')?.textContent).toContain('Never backed up');
    f.componentInstance.tab.set('settings');
    f.detectChanges();
    expect(el.querySelector('#mt-folder')).not.toBeNull();
    expect(el.querySelector('#mt-hour')).not.toBeNull();
    f.componentInstance.folder.set('');
    f.componentInstance.save();
    expect(f.componentInstance.formError()).toBe('Give the backup folder: the daily backups are written there.');
  });
});

const drive = (over: Partial<BackupDriveStatus> = {}): BackupDriveStatus => ({
  connected: true, accountEmail: 'encryptz.backups@example.test', connectedAt: '2026-12-13T15:40:00', isOn: true, onSince: '2026-12-13T15:45:00',
  folderName: 'Encryptz Backups', hasFolder: true, keyHint: 'V8YB', keySavedAt: '2026-12-13T15:41:00', keySavedByName: 'Platform Administrator',
  usedBytes: 4.6 * 1024 ** 3, limitBytes: 15 * 1024 ** 3, quotaAt: null, driveFiles: 41, driveBytes: 3.9 * 1024 ** 3, lastError: null, canConnect: true,
  ...over,
});

describe('Backups: Google Drive', () => {
  it('counts failed Drive copies as needing attention and says how many are on Drive', () => {
    const s = schedule({ missing: [], driveOn: true, onDrive26h: 23,
      driveFailed: [{ tenantBackupId: 9, companyId: 1227, companyName: 'Zelova Technologies', companyCode: 'ZELOVATE', finishedAt: '2026-12-13T02:04:00',
        driveError: 'The Google Drive account is full.', driveTries: 1, lastOnDriveAt: null }] });
    expect(backupState(s, at)).toEqual(expect.objectContaining({ tone: 'warn', text: 'Last run 2026-12-13 02:00 · Google Drive: 23 of 24 copied · 1 needs attention' }));
  });

  it('says for each backup of a deleted tenant whether it is on Drive', () => {
    const b = (over: Partial<TenantBackupRow>) => ({ tenantBackupId: 1, reason: 'Delete', verified: true, finishedAt: '2026-12-13T16:00:00', removedAt: null, ...over }) as TenantBackupRow;
    expect(driveCell(b({ driveFileId: 'f1', driveCopiedAt: '2026-12-13T16:05:00' }), drive(), at)).toEqual({ pill: 'Copied', tone: 'ok', note: '2026-12-13 16:05 · encrypted' });
    expect(driveCell(b({ driveError: 'The Google Drive account is full.' }), drive(), at).pill).toBe('Copy failed');
    expect(driveCell(b({}), drive(), at).pill).toBe('Waiting');
    expect(driveCell(b({ finishedAt: '2026-11-28T10:12:00' }), drive(), at)).toEqual({ pill: 'Not copied', tone: '', note: 'Taken before the copy was on' });
    expect(driveCell(b({}), drive({ isOn: false, onSince: null }), at).note).toBe('Drive was off then');
    expect(driveCell(b({ driveFileId: 'f1', driveRemovedAt: '2026-12-20T02:00:00' }), drive(), at).pill).toBe('Removed 2026-12-20 02:00');
  });

  it('shows the space used on the account', () => {
    expect(driveSpace(drive(), backupSize)).toBe('4.6 GB of 15 GB used');
    expect(drivePercent(drive())).toBe(31);
    expect(driveSpace(drive({ usedBytes: null }), backupSize)).toBe('');
  });

  function setup() {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    return TestBed.inject(HttpTestingController);
  }

  function open(d: BackupDriveStatus) {
    const http = setup();
    const f = TestBed.createComponent(PlatformBackupsComponent);
    f.detectChanges();
    http.expectOne(r => r.url.endsWith('/maintenance')).flush({ success: true, data: info() });
    http.expectOne(r => r.url.endsWith('/backups') && r.method === 'GET').flush({ success: true, data: [] });
    http.expectOne(r => r.url.endsWith('/backups/drive')).flush({ success: true, data: d });
    http.expectOne(r => r.url.endsWith('/backups/schedule')).flush({ success: true, data: schedule() });
    f.componentInstance.tab.set('settings');
    f.detectChanges();
    return { f, el: f.nativeElement as HTMLElement };
  }

  it('offers Connect Google Drive, off until the client secret is set', () => {
    const { el } = open(drive({ connected: false, accountEmail: null, isOn: false, canConnect: false }));
    const button = [...el.querySelectorAll('button')].find(b => b.textContent?.includes('Connect Google Drive')) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(el.textContent).toContain('Set the Google client ID and client secret first');
  });

  it('shows the connected account, the folder, the space and the key', () => {
    const { el } = open(drive());
    expect(el.textContent).toContain('Connected: encryptz.backups@example.test');
    expect((el.querySelector('#mt-dfolder') as HTMLInputElement)).not.toBeNull();
    expect(el.textContent).toContain('4.6 GB of 15 GB used');
    expect(el.textContent).toContain('Recovery key ending …V8YB, saved');
  });

  it('does not switch the copy on before the recovery key is saved', () => {
    const { f } = open(drive({ isOn: false, keySavedAt: null }));
    f.componentInstance.driveOn.set(true);
    f.componentInstance.save();
    expect(f.componentInstance.formError()).toBe('Save the recovery key first (Show key), then switch the copy on.');
  });

  it('shows a new recovery key until "I have saved it" is ticked', () => {
    const { f, el } = open(drive());
    (f.componentInstance as unknown as { openKey(k: string, first: boolean): void }).openKey('EZBK-AAAA', true);
    f.detectChanges();
    expect(el.querySelector('.mt-keybox')?.textContent).toContain('EZBK-AAAA');
    const done = [...el.querySelectorAll('.mt-dialog button')].find(b => b.textContent?.includes('Done')) as HTMLButtonElement;
    expect(done.disabled).toBe(true);
    f.componentInstance.closeKey();
    expect(f.componentInstance.keyDialog()).not.toBeNull();
  });

  it('has the page Google sends the user back to', () => {
    const kids = PLATFORM_ROUTES.flatMap(r => r.children ?? []);
    expect(kids.find(r => r.path === 'backups/drive-callback')?.title).toBe('Google Drive');
  });
});
