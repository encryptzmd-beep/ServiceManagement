import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { UpgradeRequest } from '../platform-api';
import { askedText, closedText, daysSince, matchesUpgrade, waiting, wantedText } from './upgrade-helpers';
import { PlatformUpgradesComponent } from './platform-upgrades';

const req = (over: Partial<UpgradeRequest>): UpgradeRequest => ({
  upgradeRequestId: 1, companyId: 7, companyName: 'Arjun Electricals', companyCode: 'AE01', partnerName: 'Direct',
  kind: 'Users', moduleId: null, moduleName: null, wantedPlanId: null, wantedPlanName: null, wantedUsers: 2, note: null,
  requestedAt: '2026-12-09T10:00:00', requestedByName: 'Arjun Menon', requestedByEmail: 'arjun@example.invalid',
  status: 'Open', closedAt: null, closeNote: null, ...over,
});

describe('upgrade request helpers', () => {
  it('words what was asked for', () => {
    expect(wantedText(req({ wantedUsers: 1 }))).toBe('1 more user');
    expect(wantedText(req({ kind: 'Plan', moduleName: 'CRM', wantedPlanName: 'Pro' }))).toBe('CRM: Pro');
  });

  it('says how long an open request waits and when a closed one was closed', () => {
    expect(daysSince('2026-12-09T10:00:00', '2026-12-13')).toBe(4);
    expect(askedText(req({}), '2026-12-13')).toBe('9 Dec 2026 · 4 days ago');
    expect(askedText(req({ requestedAt: '2026-12-13T08:00:00' }), '2026-12-13')).toBe('13 Dec 2026 · today');
    expect(waiting(req({}), '2026-12-13')).toEqual({ text: 'waiting 4 days', late: true });
    expect(waiting(req({}), '2026-12-11')).toEqual({ text: 'waiting 2 days', late: false });
    expect(waiting(req({}), '2026-12-09')?.text).toBe('new today');
    const done = req({ status: 'Done', closedAt: '2026-12-05T11:00:00', closeNote: 'Paid by UPI, users added.' });
    expect(waiting(done, '2026-12-13')).toBeNull();
    expect(askedText(done, '2026-12-13')).toBe('9 Dec 2026');
    expect(closedText(done)).toBe('5 Dec: Paid by UPI, users added.');
  });

  it('searches the tenant, who asked and what was asked for', () => {
    expect(matchesUpgrade(req({}), 'ae01')).toBe(true);
    expect(matchesUpgrade(req({}), 'menon')).toBe(true);
    expect(matchesUpgrade(req({}), 'more users')).toBe(true);
    expect(matchesUpgrade(req({}), 'kollam')).toBe(false);
  });
});

describe('upgrade requests page', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('reads the open requests and the latest of all, counts the tabs, and has no Record payment', () => {
    const fixture = TestBed.createComponent(PlatformUpgradesComponent);
    fixture.detectChanges();
    const open = req({ note: 'Two new technicians join next week.' });
    const done = req({ upgradeRequestId: 2, companyName: 'Meera Home Appliances', status: 'Done', closedAt: '2026-12-05T11:00:00', closeNote: 'Users added.' });
    http.expectOne(r => r.url.endsWith('/upgrade-requests') && r.params.get('status') === 'Open').flush({ success: true, message: '', data: [open] });
    http.expectOne(r => r.url.endsWith('/upgrade-requests') && r.params.get('status') === '').flush({ success: true, message: '', data: [open, done] });
    fixture.detectChanges();

    const c = fixture.componentInstance;
    expect(c.counts()).toEqual({ Open: 1, Done: 1, Declined: 0, All: 2 });
    let text: string = fixture.nativeElement.textContent;
    expect(text).toContain('Arjun Electricals');
    expect(text).toContain('Two new technicians join next week.');
    expect(text).not.toContain('Meera Home Appliances');
    expect(text).not.toContain('Record payment');

    c.setTab('Done');
    fixture.detectChanges();
    text = fixture.nativeElement.textContent;
    expect(text).toContain('Meera Home Appliances');
    expect(text).toContain('5 Dec: Users added.');

    c.setTab('Declined');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('No declined request');
  });
});
