import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { CompanyBackups, TenantRestoreRow } from '../platform-api';
import { PlatformSessionService } from '../platform-session';
import { backupKind, busy, openRestore, restoreStatus, scheduleProblem } from './backup-helpers';
import { TenantBackupsComponent } from './tenant-backups';

const restore = (over: Partial<TenantRestoreRow>): TenantRestoreRow => ({
  restoreId: 1, tenantBackupId: 3, backupAt: '2026-12-08T02:00:00', newDatabaseName: 'EZ_TEN_KM01_R202612081530', status: 'Queued',
  error: null, requestedAt: '2026-12-08T15:30:00', requestedByName: 'Rahul Nair', finishedAt: null, swappedAt: null,
  oldDatabaseName: null, closedAt: null, ...over,
});

const data = (over: Partial<CompanyBackups> = {}): CompanyBackups => ({
  company: { companyId: 3, companyCode: 'KM01', databaseName: 'EZ_TEN_KM01', backupRequestedAt: null, backingUp: false, hasDatabase: true, backupFolder: 'D:\\Bk' },
  backups: [
    { tenantBackupId: 3, reason: 'Scheduled', tier: 'Monthly', databaseName: 'EZ_TEN_KM01', filePath: 'D:\\Bk\\a.bak', sizeBytes: 5_242_880,
      startedAt: '2026-12-08T02:00:00', finishedAt: '2026-12-08T02:01:00', verified: true, error: null, copyPath: '\\\\nas\\a.bak',
      copyError: null, removedAt: null, canRestore: true },
    { tenantBackupId: 2, reason: 'Scheduled', tier: null, databaseName: 'EZ_TEN_KM01', filePath: 'D:\\Bk\\b.bak', sizeBytes: null,
      startedAt: '2026-12-07T02:00:00', finishedAt: '2026-12-07T02:00:00', verified: false, error: 'Disk full', copyPath: null,
      copyError: null, removedAt: null, canRestore: false },
  ],
  restores: [],
  ...over,
});

describe('backup helpers', () => {
  it('names each backup by its kind', () => {
    expect(backupKind({ reason: 'Scheduled', tier: 'Weekly' })).toBe('Weekly');
    expect(backupKind({ reason: 'Delete', tier: null })).toBe('Before delete');
    expect(backupKind({ reason: 'Manual', tier: null })).toBe('Manual');
    expect(restoreStatus('Restored')).toBe('Restored, not in use yet');
  });

  it('finds the one open restore and knows when to look again', () => {
    expect(openRestore([restore({ status: 'Swapped' }), restore({ restoreId: 2, status: 'Restored' })])?.restoreId).toBe(2);
    expect(openRestore([restore({ status: 'Discarded' })])).toBeNull();
    expect(busy(restore({ status: 'Running' }), false)).toBe(true);
    expect(busy(restore({ status: 'Restored' }), false)).toBe(false);
    expect(busy(null, true)).toBe(true);
  });

  it('checks the schedule', () => {
    expect(scheduleProblem(2, 7, 4, 3)).toBeNull();
    expect(scheduleProblem(24, 7, 4, 3)).toContain('hour');
    expect(scheduleProblem(2, 0, 4, 3)).toContain('daily');
    expect(scheduleProblem(2, 7, 4, 1.5)).toContain('monthly');
  });
});

describe('tenant backups card', () => {
  let http: HttpTestingController;

  function create(permissions: string[]) {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    http = TestBed.inject(HttpTestingController);
    TestBed.inject(PlatformSessionService).me.set({ platformUserId: 1, fullName: 'Rahul Nair', email: 'rahul.nair@example.invalid', mobileNumber: '', isAdmin: false, permissions });
    const fixture = TestBed.createComponent(TenantBackupsComponent);
    fixture.componentRef.setInput('companyId', 3);
    fixture.detectChanges();
    return fixture;
  }

  afterEach(() => http.verify());

  it('lists the backups with their check and copy, and offers a restore to tenants.delete only', () => {
    const fixture = create(['tenants.view', 'tenants.delete', 'tenants.database']);
    http.expectOne(r => r.url.endsWith('/api/sa/backups/companies/3')).flush({ success: true, message: '', data: data() });
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.textContent).toContain('Monthly');
    expect(el.textContent).toContain('copied off the server');
    expect(el.textContent).toContain('Failed: Disk full');
    const restoreButtons = [...el.querySelectorAll('button')].filter(b => b.textContent?.trim() === 'Restore');
    expect(restoreButtons.length).toBe(1);
    expect([...el.querySelectorAll('button')].some(b => b.textContent?.includes('Back up now'))).toBe(true);

    restoreButtons[0].click();
    fixture.detectChanges();
    expect(el.textContent).toContain('into a new database');
  });

  it('shows no restore or backup button without the permissions', () => {
    const fixture = create(['tenants.view']);
    http.expectOne(r => r.url.endsWith('/api/sa/backups/companies/3')).flush({ success: true, message: '', data: data() });
    fixture.detectChanges();
    const labels = [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].map(b => b.textContent?.trim());
    expect(labels).not.toContain('Restore');
    expect(labels).not.toContain('Back up now');
  });

  it('asks for the company code before the company moves onto a restored database', () => {
    const fixture = create(['tenants.view', 'tenants.delete']);
    http.expectOne(r => r.url.endsWith('/api/sa/backups/companies/3'))
      .flush({ success: true, message: '', data: data({ restores: [restore({ status: 'Restored' })] }) });
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.textContent).toContain('Restored, not in use yet');
    expect([...el.querySelectorAll('button')].filter(b => b.textContent?.trim() === 'Restore').length).toBe(0);   // one restore at a time

    fixture.componentInstance.askSwap();
    fixture.componentInstance.confirmCode.set('XX01');
    fixture.componentInstance.swap();
    expect(fixture.componentInstance.formError()).toBe('Type the company code to confirm.');
    http.expectNone(r => r.url.includes('/swap'));
  });
});
