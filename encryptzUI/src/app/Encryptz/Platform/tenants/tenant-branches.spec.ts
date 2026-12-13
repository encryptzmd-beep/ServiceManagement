import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { BranchApplications, PlatformConsoleApi, TenantBranch } from '../platform-api';
import { PlatformSessionService } from '../platform-session';
import { PlatformStepUpService } from '../platform-step-up';
import { PlatformTenantComponent } from './platform-tenant';

describe('tenant page: Branches tab', () => {
  const company = {
    companyId: 628, companyName: 'Arjun Electricals', companyCode: 'DEMOOV2', tenantKey: 'k', city: 'Thrissur', phoneNumber: '', isActive: true,
    provisionStatus: 'Ready', provisionError: '', status: 'Active', billingState: 'Managed', entitlementVersion: 3, createdAt: '2026-08-24T00:00:00',
    partnerId: 1, partnerName: 'Direct', partnerCode: 'DIRECT', usedUsers: 1, licensedUsers: 5, purchasedUsers: 0, purchasedBranches: 1,
    licensesValidUntil: '2027-03-31T00:00:00', licenseRowVer: '0x01', enforced: true,
  };
  const branches: TenantBranch[] = [
    { locationId: 10, locationName: 'Head Office', locationCode: 'HO', address: 'Round South', city: 'Thrissur', isActive: true },
    { locationId: 11, locationName: 'Kunnamkulam', locationCode: 'KKM', address: 'Guruvayur Road', city: 'Kunnamkulam', isActive: true },
  ];
  const apps: BranchApplications = {
    applications: [
      { moduleId: 1, moduleKey: 'CRM', moduleName: 'CRM', planName: 'CRM Basic', tierName: 'Basic' },
      { moduleId: 3, moduleKey: 'OPS', moduleName: 'Operations', planName: '', tierName: '' },
    ],
    rules: [{ locationId: 11, moduleId: 3, moduleKey: 'OPS', moduleName: 'Operations' }],
  };
  let savedBranch: TenantBranch[]; let savedApps: { locationId: number; moduleIds: number[]; reason: string }[];

  const sub = (subscriptionId: number, moduleId: number, moduleName: string, planName: string, state: string, locationId: number | null) => ({
    subscriptionId, moduleId, moduleName, planId: subscriptionId, planName, planCode: 'P', isFree: state === 'Free', includedUsers: 1, state,
    billingCycle: '', startDate: '2026-12-01', trialEndsOn: state === 'Trial' ? '2026-12-26' : null, periodEndsOn: null, graceEndsOn: null, rowVer: '0x1', locationId,
  });
  const open = (perms: string[], billingState = 'Managed', subscriptions: unknown[] = []) => {
    savedBranch = []; savedApps = [];
    const api = new Proxy({}, { get: (_t, name) =>
      name === 'tenant' ? () => of({ success: true, message: '', data: { company: { ...company, billingState }, subscriptions, partnerHistory: [], timeline: [], flags: [], invites: [] } })
      : name === 'tenantBranches' ? () => of({ success: true, message: '', data: branches })
      : name === 'branchApplications' ? () => of({ success: true, message: '', data: apps })
      : name === 'saveTenantBranch' ? (_id: number, b: TenantBranch) => { savedBranch.push(b); return of({ success: true, message: 'Saved.', data: b.locationId || 12 }); }
      : name === 'setBranchApplications' ? (_id: number, b: { locationId: number; moduleIds: number[]; reason: string }) => { savedApps.push(b); return of({ success: true, message: 'Saved.', data: true }); }
      : () => of({ success: false, message: 'not in this test', data: null }) });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [PlatformTenantComponent],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: '628' }), queryParamMap: convertToParamMap({ tab: 'branches' }) } } },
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

  it('lists the branches with their applications and the licenses', () => {
    const f = open(['tenants.view', 'tenants.edit']);
    const t = text(f);
    expect(t).toContain('Branches (2)');
    expect(t).toContain('Head Office');
    expect(t).toContain('No plan');                             // on plans: each branch shows its own plans
    expect(t).toContain('2 of 2');                              // 1 included + 1 bought
    expect(t).toContain('New branch');
  });

  it('without plans: each branch shows All or Only these', () => {
    const f = open(['tenants.view', 'tenants.edit'], 'Unassigned');
    expect(text(f)).toContain('All (CRM, Operations)');
  });

  it('on plans: each branch shows its own plans, the Head Office plans at the first branch (MainDB 75)', () => {
    const f = open(['tenants.view', 'tenants.edit'], 'Managed',
      [sub(1, 1, 'CRM', 'CRM Standard', 'Active', null), sub(2, 1, 'CRM', 'CRM Basic', 'Trial', 11)]);
    const rows = [...f.nativeElement.querySelectorAll('.td-branch-table tbody tr')].map((r: Element) => r.textContent ?? '');
    expect(rows[0]).toContain('CRM · CRM Standard');
    expect(rows[1]).toContain('CRM · CRM Basic trial');
    expect(text(f)).toContain('Plans →');
  });

  it('is read only without tenants.edit', () => {
    const f = open(['tenants.view']);
    expect(text(f)).not.toContain('New branch');
    expect(f.nativeElement.querySelectorAll('.td-branch-table button:not(.td-link)').length).toBe(0);
  });

  it('a new branch with only CRM saves the branch, then its applications with the reason', async () => {
    const f = open(['tenants.view', 'tenants.edit'], 'Unassigned');
    const c = f.componentInstance as any;
    c.openBranch(null);
    c.patch({ locationName: 'Chalakudy', city: 'Chalakudy', mode: 'only' });
    c.toggleBranchApp(1, true);
    c.saveBranch();
    expect(c.formError()).toBe('Give the reason for the change of applications.');
    expect(savedBranch.length).toBe(0);

    c.patch({ reason: 'Sales office only' });
    c.saveBranch();
    await f.whenStable();
    expect(savedBranch[0]).toMatchObject({ locationId: 0, locationName: 'Chalakudy', isActive: true });
    expect(savedApps[0]).toEqual({ locationId: 12, moduleIds: [1], reason: 'Sales office only' });
  });

  it('editing only the address does not touch the applications', async () => {
    const f = open(['tenants.view', 'tenants.edit']);
    const c = f.componentInstance as any;
    c.openBranch(branches[1]);
    c.patch({ address: 'Guruvayur Road, Kunnamkulam 680503' });
    c.saveBranch();
    await f.whenStable();
    expect(savedBranch[0]).toMatchObject({ locationId: 11, address: 'Guruvayur Road, Kunnamkulam 680503' });
    expect(savedApps.length).toBe(0);
  });
});
