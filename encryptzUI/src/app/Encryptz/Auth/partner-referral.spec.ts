import { cleanPartnerCode, forgetPartnerCode, partnerCode, rememberPartnerCode } from './partner-referral';

describe("the sales partner's sign-up link", () => {
  beforeEach(() => localStorage.clear());

  it('takes 4 to 16 letters and digits, upper-cased', () => {
    expect(cleanPartnerCode(' kochi01 ')).toBe('KOCHI01');
    for (const bad of ['', 'AB1', 'A'.repeat(17), 'KO-CHI', '<script>', null, undefined]) {
      expect(cleanPartnerCode(bad as string)).toBeNull();
    }
  });

  it('is kept for 30 days, then dropped', () => {
    const now = Date.UTC(2026, 11, 8);
    rememberPartnerCode('TVM2026', now);
    expect(partnerCode(now + 29 * 86400000)).toBe('TVM2026');
    expect(partnerCode(now + 31 * 86400000)).toBeNull();
    expect(localStorage.getItem('encryptz_partner_ref')).toBeNull();
  });

  it('keeps the newer link and ignores a code that is not one', () => {
    rememberPartnerCode('OLDCODE');
    rememberPartnerCode('NEWCODE');
    rememberPartnerCode('bad code!');
    expect(partnerCode()).toBe('NEWCODE');
    forgetPartnerCode();
    expect(partnerCode()).toBeNull();
  });

  it('drops a damaged value', () => {
    localStorage.setItem('encryptz_partner_ref', '{not json');
    expect(partnerCode()).toBeNull();
  });
});
