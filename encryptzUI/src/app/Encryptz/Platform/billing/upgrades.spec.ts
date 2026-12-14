import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { TenantDetail, UpgradeRequest } from '../platform-api';
import { askedText, closedText, compare, daysSince, intentParams, matchesUpgrade, payState, priceText, readIntent, trialText, waiting, wantedText, whoText } from './upgrade-helpers';
import { PlatformUpgradesComponent } from './platform-upgrades';
import { PlatformSessionService } from '../platform-session';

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

const detail = (over: Partial<TenantDetail['company']> = {}, subs: Partial<TenantDetail['subscriptions'][number]>[] = []): TenantDetail => ({
  company: { usedUsers: 1, licensedUsers: 1, purchasedUsers: 0, phoneNumber: '9847012345', ...over } as TenantDetail['company'],
  subscriptions: subs as TenantDetail['subscriptions'], partnerHistory: [], timeline: [], flags: [], invites: [],
});

describe('a choice made at sign-up', () => {
  it('shows the price and how long the trial still runs', () => {
    const r = req({ kind: 'Plan', moduleName: 'CRM', wantedPlanName: 'Basic', billingCycle: 'Yearly', price: 4999, source: 'SignUp', trialEndsOn: '2026-12-28T00:00:00', status: 'Open' });
    expect(priceText(r)).toBe('Yearly, ₹4,999 + GST');
    expect(trialText(r, '2026-12-14')).toEqual({ text: 'Trial ends 28 Dec 2026 · 14 days left', late: false });
    expect(trialText(r, '2026-12-27')).toEqual({ text: 'Trial ends 28 Dec 2026 · 1 day left', late: true });
    expect(trialText(r, '2026-12-30')!.late).toBe(true);
    expect(matchesUpgrade(r, 'sign-up')).toBe(true);
    expect(priceText(req({}))).toBe('');
    expect(trialText(req({ status: 'Open' }), '2026-12-14')).toBeNull();
  });
});

describe('upgrade request panel helpers', () => {
  it('compares the users now with the users asked for', () => {
    expect(compare(req({ wantedUsers: 2 }), detail())).toEqual(expect.objectContaining({ now: '1 of 1', asked: '3', button: 'Change users of this tenant' }));
    expect(compare(req({ wantedUsers: 2 }), detail({ licensedUsers: null })).asked).toBe('+2');
    expect(compare(req({ wantedUsers: 2 }), null).now).toBe('…');
  });

  it('compares the Head Office plan with the plan asked for', () => {
    const r = req({ kind: 'Plan', moduleId: 4, moduleName: 'CRM', wantedPlanId: 9, wantedPlanName: 'Pro' });
    const m = compare(r, detail({}, [
      { moduleId: 4, planName: 'Basic', state: 'Active', periodEndsOn: '2027-03-31T00:00:00', locationId: null },
      { moduleId: 4, planName: 'Free', state: 'Free', locationId: 12 },
    ]));
    expect(m).toEqual({ now: 'Basic', nowSub: 'Active · ends 31 Mar 2027', asked: 'Pro', askedSub: 'CRM plan', button: 'Change the CRM plan' });
    expect(compare(r, detail()).now).toBe('No plan');
  });

  it('passes the form to open to the tenant page and reads it back', () => {
    const users = intentParams(req({ upgradeRequestId: 5, wantedUsers: 2 }));
    expect(users).toEqual({ tab: 'subs', request: 5, do: 'users', users: 2 });
    expect(readIntent(k => (users[k] ?? null)?.toString() ?? null)).toEqual({ request: 5, kind: 'Users', users: 2, moduleId: 0, planId: 0 });
    const plan = intentParams(req({ upgradeRequestId: 6, kind: 'Plan', moduleId: 4, wantedPlanId: 9 }));
    expect(readIntent(k => (plan[k] ?? null)?.toString() ?? null)).toEqual({ request: 6, kind: 'Plan', users: 0, moduleId: 4, planId: 9 });
    expect(readIntent(() => null)).toBeNull();
    expect(readIntent(k => ({ request: '5', do: 'users', users: '0' } as Record<string, string>)[k] ?? null)).toBeNull();
  });
});

describe('the payment of a request', () => {
  const today = '2026-12-14';
  const trial = { kind: 'Plan' as const, trialEndsOn: '2026-12-28T00:00:00' };
  it('shows the link, else the trial, else how long it waits', () => {
    expect(payState(req({ ...trial, linkState: 'Waiting', linkSentAt: '2026-12-14T09:00:00', linkOpenedAt: '2026-12-14T10:00:00' }), today)).toEqual({ text: 'Link sent 14 Dec, opened', tone: '' });
    expect(payState(req({ ...trial, linkState: 'Expired', linkExpiresAt: '2026-12-13T09:00:00' }), today)).toEqual({ text: 'Link ended 13 Dec, not paid', tone: 'warn' });
    expect(payState(req(trial), today)).toEqual({ text: 'Trial ends 28 Dec, not paid', tone: 'warn' });
    expect(payState(req(trial), '2026-12-29')).toEqual({ text: 'Trial ended 28 Dec, not paid', tone: 'late' });
    expect(payState(req({}), today)).toEqual({ text: 'Waiting 5 days', tone: 'late' });
    expect(payState(req({ status: 'Done' }), today)).toBeNull();
    expect(whoText(req({ requestedByMobile: '9000041871' }))).toBe('Arjun Menon · 9000041871');
  });
});

describe('upgrade requests page', () => {
  let http: HttpTestingController;
  const ready = (links = false) => http.expectOne(r => r.url.endsWith('/online-payments/ready')).flush({ success: true, message: '', data: { seller: true, sellerStateCode: '32', links } });

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('sends a payment link in the cycle that is chosen', () => {
    TestBed.inject(PlatformSessionService).has = () => true;
    const fixture = TestBed.createComponent(PlatformUpgradesComponent);
    fixture.detectChanges();
    ready(true);
    const row = req({ kind: 'Plan', moduleId: 3, moduleName: 'CRM', wantedPlanId: 31, wantedPlanName: 'Basic', trialEndsOn: '2026-12-28' });
    const lists = () => http.match(r => r.url.endsWith('/upgrade-requests')).forEach(x => x.flush({ success: true, message: '', data: [row] }));
    lists();
    fixture.detectChanges();
    const button = (t: string) => [...fixture.nativeElement.querySelectorAll('button')].find((b: any) => b.textContent.trim() === t) as HTMLButtonElement;
    expect(fixture.nativeElement.textContent).toContain('Record payment');
    button('Send payment link').click();
    http.expectOne(r => r.url.endsWith('/tenants/7')).flush({ success: true, message: '', data: detail() });
    const cycle = (billingCycle: string, price: number) => ({ moduleId: 3, moduleName: 'CRM', planId: 31, planName: 'Basic', billingCycle, price, gstPercent: 18 });
    http.expectOne(r => r.url.endsWith('/link-form/7')).flush({ success: true, message: '', data: { companyName: 'Arjun Electricals', email: 'arjun@example.invalid',
      sellerStateCode: '32', buyerStateCode: '32', problem: '', rows: [{ moduleId: 3, planId: 31, moduleName: 'CRM', planName: 'Basic', chosen: 'Monthly', cycles: [cycle('Monthly', 499), cycle('Yearly', 4999)] }] } });
    fixture.componentInstance.setCycle(3, 'Yearly');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.ur-panel').textContent).toContain('₹5,898.82');
    fixture.componentInstance.sendLink();
    const post = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/online-payments/links'));
    expect(post.request.body).toEqual({ companyId: 7, email: 'arjun@example.invalid', items: [{ moduleId: 3, planId: 31, billingCycle: 'Yearly' }] });
    post.flush({ success: true, message: '', data: { linkId: 9, url: 'https://x.invalid/pay/t', expiresAt: '2026-12-21T10:00:00', sent: true, problem: '' } });
    lists();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('It works until 21 Dec 2026');
    expect(fixture.nativeElement.textContent).toContain('https://x.invalid/pay/t');
  });

  it('reads the open requests and the latest of all, counts the tabs; no Record payment without the permission', () => {
    const fixture = TestBed.createComponent(PlatformUpgradesComponent);
    fixture.detectChanges();
    ready();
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

  it('opens a request in a panel with now against asked for, and no Record payment', () => {
    const fixture = TestBed.createComponent(PlatformUpgradesComponent);
    fixture.detectChanges();
    ready();
    const open = req({ wantedUsers: 2 });
    http.expectOne(r => r.params.get('status') === 'Open').flush({ success: true, message: '', data: [open] });
    http.expectOne(r => r.params.get('status') === '').flush({ success: true, message: '', data: [open] });
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('.ur-table tbody tr') as HTMLElement).click();
    http.expectOne(r => r.url.endsWith('/tenants/7')).flush({ success: true, message: '', data: detail() });
    fixture.detectChanges();
    const panel: HTMLElement = fixture.nativeElement.querySelector('.ur-panel');
    expect(panel.textContent).toContain('1 of 1');
    expect(panel.textContent).toContain('Arjun Menon');
    expect(panel.textContent).toContain('9847012345');
    expect(panel.textContent).not.toContain('Record payment');
  });
});
