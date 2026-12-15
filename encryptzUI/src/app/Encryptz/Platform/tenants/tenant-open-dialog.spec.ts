import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { PlatformSessionService } from '../platform-session';
import type { SupportAccessGrant, SupportAccessView } from '../../Services/company-support-service';
import { TenantOpenDialogComponent, overrideProblem } from './tenant-open-dialog';

const grant = (over: Partial<SupportAccessGrant> = {}): SupportAccessGrant => ({
  grantId: 5, mode: 'Full', hours: 2, ticketId: null, ticketNo: 'SR-0142', note: null, createdAt: '2026-12-15T13:00:00',
  endsAt: '2026-12-15T16:30:00', endedAt: null, endReason: null, grantedByName: 'Jacob Thomas', endedByName: null, openCount: 0,
  lastOpenedAt: null, lastOpenedByName: null, isActive: true, kind: 'Given', reason: null, overrideByName: null, ...over,
});
const view = (over: Partial<SupportAccessView> = {}): SupportAccessView =>
  ({ current: null, canManage: true, grants: [], log: [], overrideOn: true, ...over });

describe('open tenant: override rules', () => {
  it('needs a mode, 1, 2 or 4 hours and a reason', () => {
    expect(overrideProblem('ReadOnly', 1, 'Customer called: print is blank')).toBeNull();
    expect(overrideProblem('Full', 4, 'Customer called: print is blank')).toBeNull();
    expect(overrideProblem('Full', 3, 'Customer called: print is blank')).toContain('hours');
    expect(overrideProblem('Admin', 1, 'Customer called: print is blank')).toContain('read-only');
    expect(overrideProblem('ReadOnly', 1, '  short ')).toContain('why');
  });
});

describe('open tenant dialog', () => {
  let http: HttpTestingController;

  function create(permissions: string[], data: SupportAccessView) {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    http = TestBed.inject(HttpTestingController);
    TestBed.inject(PlatformSessionService).me.set({ platformUserId: 1, fullName: 'Arun Kumar', email: 'arun.kumar@example.invalid', mobileNumber: '', isAdmin: false, permissions });
    const fixture = TestBed.createComponent(TenantOpenDialogComponent);
    fixture.componentRef.setInput('companyId', 3);
    fixture.componentRef.setInput('companyName', 'Meera Home Appliances');
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/api/sa/support-access/3')).flush({ success: true, message: '', data });
    fixture.detectChanges();
    return fixture;
  }

  const buttons = (el: HTMLElement) => [...el.querySelectorAll('button')].map(b => b.textContent?.trim());

  afterEach(() => http.verify());

  it('opens a tenant that gave access as before', () => {
    const el: HTMLElement = create(['tenants.view', 'tenants.support'], view({ current: grant() })).nativeElement;
    expect(el.textContent).toContain('Full access until');
    expect(el.textContent).toContain('given by Jacob Thomas for SR-0142');
    expect(buttons(el)).toContain('Open the tenant');
    expect(buttons(el)).not.toContain('Open without consent');
  });

  it('offers opening without consent only with the permission and the setting', () => {
    let el: HTMLElement = create(['tenants.view', 'tenants.support'], view()).nativeElement;
    expect(el.textContent).toContain('has not given support access');
    expect(buttons(el)).not.toContain('Open without consent');

    el = create(['tenants.view', 'tenants.support', 'tenants.support.override'], view({ overrideOn: false })).nativeElement;
    expect(el.textContent).toContain('switched off');
    expect(buttons(el)).not.toContain('Open without consent');

    el = create(['tenants.view', 'tenants.support', 'tenants.support.override'], view()).nativeElement;
    expect(el.textContent).toContain("Open without the tenant's consent");
    expect(el.textContent).toContain('Reason');
    expect(buttons(el)).toContain('Open without consent');
  });

  it('refuses without a reason and sends the ticket with the reason', () => {
    const fixture = create(['tenants.view', 'tenants.support', 'tenants.support.override'], view());
    const c = fixture.componentInstance;
    c.openWithoutConsent();
    expect(c.error()).toContain('why');
    c.ticketNo = ' SR-0151 ';
    c.reason = 'Customer called: invoice print is blank.';
    expect(c.withTicket()).toBe('SR-0151: Customer called: invoice print is blank.');
  });

  it('shows who opened it without consent', () => {
    const el: HTMLElement = create(['tenants.view', 'tenants.support'],
      view({ current: grant({ kind: 'Override', overrideByName: 'Arun Kumar', grantedByName: 'Meera Nair' }) })).nativeElement;
    expect(el.textContent).toContain('opened without consent by Arun Kumar');
    expect(el.textContent).toContain('The tab works as Meera Nair');
  });
});
