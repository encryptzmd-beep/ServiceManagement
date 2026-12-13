import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { PLATFORM_NAV } from '../shell/platform-shell';
import { TenantUsageDay, TenantUsageDetail } from '../platform-api';
import { indiaToday } from '../plans/catalogue-helpers';
import { CHART, ago, bars, dayLabel, newRecords, niceMax, riskLabel, trend } from './usage-helpers';
import { TenantUsageComponent } from './tenant-usage';
import { TenantHealthComponent } from './tenant-health';

const day = (over: Partial<TenantUsageDay>): TenantUsageDay => ({
  usageDate: '2026-12-07T00:00:00', activeUsers: 0, sessions: 0, requests: 0, newComplaints: null, newSalesOrders: null, newLeads: null,
  dbSizeMb: null, collected: false, ...over,
});

describe('tenant usage helpers', () => {
  it('says when a tenant last worked in plain words', () => {
    expect(ago('2026-12-08T10:00:00', '2026-12-08')).toBe('today');
    expect(ago('2026-12-07T23:00:00', '2026-12-08')).toBe('yesterday');
    expect(ago('2026-11-20T09:00:00', '2026-12-08')).toBe('18 days ago');
    expect(ago(null, '2026-12-08')).toBe('never');
  });

  it('compares the week with the week before', () => {
    expect(trend({ sessions7: 14, sessionsBefore7: 10 })).toBe('+40%');
    expect(trend({ sessions7: 5, sessionsBefore7: 10 })).toBe('−50%');
    expect(trend({ sessions7: 3, sessionsBefore7: 0 })).toBe('new');
    expect(trend({ sessions7: 0, sessionsBefore7: 0 })).toBe('');
    expect(riskLabel('NoActivity')).toBe('No activity for 14 days');
    expect(riskLabel(null)).toBe('');
  });

  it('counts new records only for a night that read them', () => {
    expect(newRecords(day({ collected: true, newComplaints: 3, newSalesOrders: 1, newLeads: null }))).toBe(4);
    expect(newRecords(day({ collected: true }))).toBeNull();          // the database could not be read
    expect(newRecords(day({ collected: false, newComplaints: 3 }))).toBeNull();
  });

  it('rounds the top of the axis and names the days', () => {
    expect([0, 3, 7, 13, 230].map(niceMax)).toEqual([4, 4, 8, 15, 250]);
    expect(dayLabel('2026-12-08T00:00:00')).toBe('8 Dec');
  });

  it('draws thin columns from the baseline, rounded on top, and none for an empty day', () => {
    const list = bars([0, 2, 4], 4);
    const base = CHART.height - CHART.bottom;
    expect(list[0].path).toBe('');
    expect(list[2].y).toBe(CHART.top);
    expect(list[1].y + list[1].h).toBe(base);
    for (const b of list) {
      expect(b.w).toBeLessThanOrEqual(CHART.barMax);
      expect(b.hitW).toBeGreaterThanOrEqual(b.w);
    }
    expect(list[2].path).toContain('Q');
  });

  it('is in the sidebar for tenants.view', () => {
    expect(PLATFORM_NAV.find(n => n.key === '/platform/tenant-health')?.permission).toBe('tenants.view');
  });
});

describe('tenant usage pages', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('shows a tenant’s 30 days as a chart, a table on request, and who worked', () => {
    const fixture = TestBed.createComponent(TenantUsageComponent);
    fixture.componentRef.setInput('companyId', 3);
    fixture.detectChanges();

    const today = indiaToday();
    const detail: TenantUsageDetail = {
      companyId: 3, companyName: 'KOCHI MOTORS', companyCode: 'KM01', lastActivityAt: today + 'T10:00:00',
      days: [day({ usageDate: '2026-12-06T00:00:00', sessions: 4, activeUsers: 2, collected: true, newComplaints: 2, newSalesOrders: 1, newLeads: 0, dbSizeMb: 24.5 }),
             day({ usageDate: today + 'T00:00:00', sessions: 2, activeUsers: 1 })],
      users: [{ userId: 9, fullName: 'Anitha Menon', sessions: 6, requests: 80, lastAt: today + 'T10:00:00' }],
    };
    http.expectOne(r => r.url.endsWith('/api/sa/tenant-health/3')).flush({ success: true, message: '', data: detail });
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    expect(el.textContent).toContain('today');
    expect(el.textContent).toContain('24.5 MB');
    expect(el.textContent).toContain('Anitha Menon');
    expect(el.querySelectorAll('path.tu-bar').length).toBe(2);
    expect(el.querySelector('path.tu-today')).not.toBeNull();

    (el.querySelector('svg') as SVGElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    fixture.detectChanges();
    expect(el.querySelector('.tu-tip')?.textContent).toContain('2 sessions');

    (el.querySelector('header .tu-link') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelectorAll('tbody tr').length).toBe(2);
    expect(el.querySelector('tbody tr')?.textContent).toContain('(today)');
  });

  it('reads every tenant once, counts the tabs and figures, and shows the tenants at risk first', () => {
    const fixture = TestBed.createComponent(TenantHealthComponent);
    fixture.detectChanges();
    const first = http.expectOne(r => r.url.endsWith('/api/sa/tenant-health'));
    expect(first.request.params.get('filter')).toBe('All');
    first.flush({ success: true, message: '', data: [{
      companyId: 4, companyName: 'THRISSUR TRADERS', companyCode: 'TT01', city: 'Thrissur', status: 'Active', billingState: 'Managed',
      createdAt: '2026-10-01T10:00:00', lastActivityAt: null, partnerName: null, activeUsers7: 0, sessions7: 0, sessionsBefore7: 0,
      newRecords30: 0, dbSizeMb: null, trialEndsOn: null, risk: 'NoActivity' }, {
      companyId: 5, companyName: 'Kollam Cool Care', companyCode: 'KCC', city: 'Kollam', status: 'Active', billingState: 'Managed',
      createdAt: '2026-10-01T10:00:00', lastActivityAt: '2026-12-01T09:30:00', partnerName: null, activeUsers7: 2, sessions7: 9, sessionsBefore7: 6,
      newRecords30: 14, dbSizeMb: 120, trialEndsOn: null, risk: null }] });
    fixture.detectChanges();
    let text = fixture.nativeElement.textContent;
    expect(text).toContain('THRISSUR TRADERS');
    expect(text).not.toContain('Kollam Cool Care');
    expect(text).toContain('No activity for 14 days');
    expect(text).toContain('joined 1 Oct 2026');
    const c = fixture.componentInstance;
    expect([c.count('AtRisk'), c.count('Never'), c.count('All'), c.figures().week]).toEqual([1, 1, 2, 1]);

    c.setView('Week');
    fixture.detectChanges();
    text = fixture.nativeElement.textContent;
    expect(text).toContain('Kollam Cool Care');
    expect(text).toContain('2 users · 9 sessions');
    expect(text).toContain('+50%');
    expect(text).not.toContain('THRISSUR TRADERS');
  });
});
