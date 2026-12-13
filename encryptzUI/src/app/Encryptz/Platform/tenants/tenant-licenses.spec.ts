import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { PlatformConsoleApi, SetLicenses } from '../platform-api';
import { PlatformSessionService } from '../platform-session';
import { PlatformStepUpService } from '../platform-step-up';
import { licensesProblem } from './tenant-helpers';
import { PlatformTenantComponent } from './platform-tenant';

describe('tenant licenses: users and branches', () => {
  const company = {
    companyId: 8, companyName: 'Malabar Service Centre', companyCode: 'T001008', tenantKey: 'k', city: 'Kochi', phoneNumber: '', isActive: true,
    provisionStatus: 'None', provisionError: '', status: 'Active', billingState: 'Managed', entitlementVersion: 3, createdAt: '2026-12-01T00:00:00',
    partnerId: 1, partnerName: 'Direct', partnerCode: 'DIRECT', usedUsers: 2, licensedUsers: 7, purchasedUsers: 2, purchasedBranches: 1,
    licensesValidUntil: '2027-06-30T00:00:00', licenseRowVer: '0x01', enforced: true,
  };
  let sent: SetLicenses[];

  const open = () => {
    sent = [];
    const api = new Proxy({}, { get: (_t, name) =>
      name === 'tenant' ? () => of({ success: true, message: '', data: { company, subscriptions: [], partnerHistory: [], timeline: [], flags: [], invites: [] } })
      : name === 'setLicenses' ? (_id: number, body: SetLicenses) => { sent.push(body); return of({ success: true, message: 'Licenses saved.', data: 1 }); }
      : () => of({ success: false, message: 'not in this test', data: null }) });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [PlatformTenantComponent],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: '8' }), queryParamMap: convertToParamMap({}) } } },
        { provide: PlatformConsoleApi, useValue: api },
        { provide: PlatformSessionService, useValue: { me: signal(null), has: (p: string) => ['tenants.view', 'subscriptions.change'].includes(p) } },
        { provide: PlatformStepUpService, useValue: { ensure: () => Promise.resolve(true), expired: () => {} } },
      ],
    });
    const f = TestBed.createComponent(PlatformTenantComponent);
    f.detectChanges();
    return f;
  };

  it('branch licenses saved with users', async () => {
    const f = open();
    const c = f.componentInstance as any;
    c.openLicenses();
    f.detectChanges(); await f.whenStable();
    expect(c.panel().purchasedBranches).toBe(1);                    // the current value is the start
    expect((f.nativeElement.querySelector('input[name="purchasedBranches"]') as HTMLInputElement).value).toBe('1');

    c.patch({ purchasedBranches: 3 });
    c.saveLicenses();
    await f.whenStable();
    expect(sent.length).toBe(1);
    expect(sent[0]).toMatchObject({ purchasedUsers: 2, purchasedBranches: 3, validUntil: '2027-06-30' });
  });

  it('checks the branches and the valid-until date as the API does', () => {
    const today = '2026-12-08';
    expect(licensesProblem({ purchasedUsers: 0, purchasedBranches: 2, validUntil: null } as SetLicenses, today)).toBe('Extra users and branches need a valid-until date, today or later.');
    expect(licensesProblem({ purchasedUsers: 1, purchasedBranches: 0, validUntil: null } as SetLicenses, today)).toBe('Extra users and branches need a valid-until date, today or later.');
    expect(licensesProblem({ purchasedUsers: 0, purchasedBranches: 0, validUntil: null } as SetLicenses, today)).toBeNull();
    expect(licensesProblem({ purchasedUsers: 0, purchasedBranches: -1, validUntil: '2027-01-01' } as SetLicenses, today)).toBe('Give the number of extra branches (0 or more).');
    expect(licensesProblem({ purchasedUsers: 1, purchasedBranches: 2, validUntil: '2027-01-01' } as SetLicenses, today)).toBeNull();
  });
});
