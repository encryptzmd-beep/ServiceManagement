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
