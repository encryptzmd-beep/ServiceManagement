import { customerCompanyHeaders, isPublicComplaintPage } from './auth-interceptor';

describe('customerCompanyHeaders', () => {
  it('the quick complaint page sends only the code of its link', () => {
    expect(customerCompanyHeaders('/customer/public-complaint', '?c=Ab3dEf7hJk9mNp2q', 'T001010'))
      .toEqual({ 'X-Link-Code': 'Ab3dEf7hJk9mNp2q' });
  });

  it('the quick complaint page without a code names no company, not even a remembered one', () => {
    expect(customerCompanyHeaders('/customer/public-complaint', '', 'T001010')).toEqual({});
    expect(customerCompanyHeaders('/customer/public-complaint', '?project=T001009', null)).toEqual({});
  });

  it('the portal sends the company chosen at sign-in, never a ?project= of the URL', () => {
    expect(customerCompanyHeaders('/customer/login', '?project=T001009', 'T001010')).toEqual({ 'X-Project-Key': 'T001010' });
    expect(customerCompanyHeaders('/customer/complaints', '?project=T001009', null)).toEqual({});
  });

  it('knows the quick complaint page', () => {
    expect(isPublicComplaintPage('/customer/public-complaint')).toBe(true);
    expect(isPublicComplaintPage('/customer/public-complaint/')).toBe(true);
    expect(isPublicComplaintPage('/customer/login')).toBe(false);
  });
});

import { HttpErrorResponse } from '@angular/common/http';
import { planRefusalMessage, quietRefusal, shouldShowRefusal } from './auth-interceptor';

describe("a refusal of the company's plan", () => {
  const err = (status: number, error: unknown) => new HttpErrorResponse({ status, error });

  it("shows the server's message of a 423 and of a 409 LIMIT", () => {
    expect(planRefusalMessage(err(423, { code: 'TENANT_SUSPENDED', message: 'Suspended.' }))).toBe('Suspended.');
    expect(planRefusalMessage(err(409, { code: 'LIMIT', message: 'The plan allows 5 users.' }))).toBe('The plan allows 5 users.');
    expect(planRefusalMessage(err(423, null))).toContain('subscription');
  });

  it('stays quiet when a support session is refused the bell, the wallet or personal apps in the background', () => {
    const here = err(403, { code: 'SUPPORT_NOT_HERE', message: 'Not available in a support session.' });
    expect(quietRefusal(here, 'GET', 'http://localhost:5092/api/notifications')).toBe(true);
    expect(quietRefusal(here, 'GET', '/api/notifications?take=20')).toBe(true);
    expect(quietRefusal(here, 'GET', '/api/wallet/balance')).toBe(true);
    expect(quietRefusal(here, 'GET', '/api/auth/personal-apps')).toBe(true);
    expect(quietRefusal(here, 'POST', '/api/wallet/send')).toBe(false);          // something the person did: told
    expect(quietRefusal(here, 'GET', '/api/consult/clients')).toBe(false);       // a page they opened: told
    expect(quietRefusal(here, 'GET', '/api/notificationsx')).toBe(false);
    expect(quietRefusal(err(403, { code: 'OTHER' }), 'GET', '/api/notifications')).toBe(false);
  });

  it('leaves every other error to its page', () => {
    expect(planRefusalMessage(err(409, { message: 'Changed by someone else.' }))).toBeNull();
    expect(planRefusalMessage(err(400, { code: 'LIMIT' }))).toBeNull();
    expect(planRefusalMessage(err(500, null))).toBeNull();
  });

  it('is shown once for a burst of refused calls', () => {
    const t = 1_000_000_000;
    expect(shouldShowRefusal('Over the limit', t)).toBe(true);
    expect(shouldShowRefusal('Over the limit', t + 1000)).toBe(false);
    expect(shouldShowRefusal('Suspended', t + 1000)).toBe(true);
    expect(shouldShowRefusal('Suspended', t + 7000)).toBe(true);
  });
});
