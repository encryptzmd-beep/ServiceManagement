import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { PlatformConsoleApi, TenantProfile } from '../platform-api';
import { PlatformSessionService } from '../platform-session';
import { PlatformStepUpService } from '../platform-step-up';
import { PlatformTenantComponent } from './platform-tenant';

describe('tenant page: full details in tabs', () => {
  const company = {
    companyId: 629, companyName: 'Meera Home Appliances', companyCode: 'DEMOOV3', tenantKey: 'k', city: 'Kozhikode', phoneNumber: '', isActive: true,
    provisionStatus: 'Ready', provisionError: '', status: 'Active', billingState: 'Managed', entitlementVersion: 3, createdAt: '2026-09-28T00:00:00',
    partnerId: 1, partnerName: 'Direct', partnerCode: 'DIRECT', usedUsers: 2, licensedUsers: 5, purchasedUsers: 0, purchasedBranches: 0,
    licensesValidUntil: null, licenseRowVer: '0x01', enforced: true,
  };
  const profile = (databaseDetail: boolean): TenantProfile => ({
    databaseDetail,
    company: {
      companyId: 629, address: '12/340, Mavoor Road', city: 'Kozhikode', phoneNumber: '0495 2720000', firstBranchName: 'Head Office',
      billingName: 'Meera Home Appliances Pvt Ltd', billingGstin: '32ABCDE1234F1Z5', billingStateCode: '32', billingAddress: 'Mavoor Road, Kozhikode',
      createdAt: '2026-09-28T15:51:00', createdByName: 'Meera Nair', createdByEmail: 'meera.nair@example.invalid', lastActivityAt: null,
      serverName: databaseDetail ? '10.0.0.12,1433' : '', databaseName: 'EZ_DEMOOV3', dbUser: databaseDetail ? 'ez_demoov3' : '', hasPassword: true,
      extraOptions: '', isTestDatabase: false, provisionStatus: 'Ready', provisionStartedAt: '2026-09-28T15:51:00', maintenanceReadOnly: false,
      dbServerId: 1, dbServerName: databaseDetail ? 'SQL-KOCHI-01' : '', dbServerIsDefault: true, dbServerIsActive: true, tenantsOnServer: 38,
    },
    members: [
      { userId: 1, fullName: 'Meera Nair', email: 'meera.nair@example.invalid', mobileNumber: '+91 90000 00011', individualId: 'EZ-4F2K', roleInCompany: 'Admin',
        isCreator: true, isActive: true, assignedAt: null, lastActiveAt: null, applications: 'CRM, Sales' },
      { userId: 2, fullName: 'Anil Thomas', email: 'anil.thomas@example.invalid', mobileNumber: '+91 90000 00013', individualId: 'EZ-2C7V', roleInCompany: 'Sales Executive',
        isCreator: false, isActive: true, assignedAt: null, lastActiveAt: null, applications: 'Sales' },
    ],
  });
  const rows = [
    { ticketId: 42, ticketNo: 'ST-0042', subject: 'Invoice print shows wrong GST', status: 'Open', priority: 'High', moduleName: 'CRM', companyId: 629,
      raisedByName: 'Meera Nair', assignedToName: null, createdAt: '2026-12-10T10:00:00', updatedAt: '2026-12-12T09:00:00', platformUnread: true },
    { ticketId: 31, ticketNo: 'ST-0031', subject: 'Cannot add technician', status: 'Resolved', priority: 'Normal', moduleName: 'CRM', companyId: 629,
      raisedByName: 'Meera Nair', assignedToName: 'Anu', createdAt: '2026-11-18T10:00:00', updatedAt: '2026-11-19T09:00:00', platformUnread: false },
  ];
  let asked: { companyId?: number | null; status: string }[];

  const open = (perms: string[], dbDetail = false) => {
    asked = [];
    const api = new Proxy({}, { get: (_t, name) =>
      name === 'tenant' ? () => of({ success: true, message: '', data: { company, subscriptions: [], partnerHistory: [], timeline: [], flags: [], invites: [] } })
      : name === 'tenantProfile' ? () => of({ success: true, message: '', data: profile(dbDetail) })
      : name === 'supportQueue' ? (q: { companyId?: number | null; status: string }) => { asked.push(q); return of({ success: true, message: '', data: { rows, counts: {} } }); }
      : () => of({ success: false, message: 'not in this test', data: null }) });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [PlatformTenantComponent],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: '629' }), queryParamMap: convertToParamMap({}) } } },
        { provide: PlatformConsoleApi, useValue: api },
        { provide: PlatformSessionService, useValue: { me: signal(null), has: (p: string) => perms.includes(p) } },
        { provide: PlatformStepUpService, useValue: { ensure: () => Promise.resolve(true), expired: () => {} } },
      ],
    });
    const f = TestBed.createComponent(PlatformTenantComponent);
    f.detectChanges();
    return f;
  };
  const text = (f: { nativeElement: HTMLElement }) => f.nativeElement.textContent ?? '';
  const tabLabels = (f: { nativeElement: HTMLElement }) => Array.from(f.nativeElement.querySelectorAll('.td-tab')).map(b => (b.firstChild?.textContent ?? '').trim());

  it('opens on Overview with the address, GSTIN, creator and contacts', () => {
    const f = open(['tenants.view', 'support.tickets']);
    expect(tabLabels(f)[0]).toBe('Overview');
    const t = text(f);
    expect(t).toContain('12/340, Mavoor Road');
    expect(t).toContain('32ABCDE1234F1Z5');
    expect(t).toContain('Meera Home Appliances Pvt Ltd');
    expect(t).toContain('meera.nair@example.invalid');
    expect(t).not.toContain('anil.thomas@example.invalid');            // not an administrator: not a main contact
    expect(t).toContain('ST-0042');                                     // open ticket in short
    expect(t).not.toContain('ST-0031');                                 // resolved: only in the tab
  });

  it('asks only this tenant\'s tickets, all statuses, and counts the unread ones on the tab', () => {
    const f = open(['tenants.view', 'support.tickets']);
    expect(asked.length).toBe(1);
    expect(asked[0]).toMatchObject({ status: 'All', companyId: 629 });
    expect(tabLabels(f)).toContain('Support tickets');
    expect((f.nativeElement as HTMLElement).querySelector('.td-tab .td-count')?.textContent?.trim()).toBe('1');
  });

  it('has no Support tickets tab and asks nothing without support.tickets', () => {
    const f = open(['tenants.view']);
    expect(tabLabels(f).some(l => l.startsWith('Support tickets'))).toBe(false);
    expect(asked.length).toBe(0);
  });

  it('Users and contacts lists every member', () => {
    const f = open(['tenants.view']);
    (f.componentInstance as any).tab.set('users');
    f.detectChanges();
    const t = text(f);
    expect(t).toContain('Anil Thomas');
    expect(t).toContain('EZ-2C7V');
    expect(t).toContain('Sales Executive');
  });

  it('shows the server only with tenants.database', () => {
    let f = open(['tenants.view'], false);
    (f.componentInstance as any).tab.set('db');
    f.detectChanges();
    expect(text(f)).not.toContain('SQL-KOCHI-01');
    expect(text(f)).toContain('Shown to those who may manage tenant databases.');

    f = open(['tenants.view', 'tenants.database'], true);
    (f.componentInstance as any).tab.set('db');
    f.detectChanges();
    expect(text(f)).toContain('SQL-KOCHI-01');
    expect(text(f)).toContain('10.0.0.12,1433');
    expect(text(f)).toContain('stored (encrypted)');
  });
});

