import { customerLinks } from './company-customer-links';

describe('customerLinks', () => {
  it('both links carry the company code, never a tenant key', () => {
    const links = customerLinks('https://erp.encryptz.in', 'Ab3dEf7hJk9mNp2q');
    expect(links.map(l => l.url)).toEqual([
      'https://erp.encryptz.in/customer/public-complaint?c=Ab3dEf7hJk9mNp2q',
      'https://erp.encryptz.in/customer/login?c=Ab3dEf7hJk9mNp2q',
    ]);
    expect(links.every(l => !l.url.includes('project='))).toBe(true);
  });
});
