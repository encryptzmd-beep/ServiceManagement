import { describe, expect, it } from 'vitest';
import { driverPhoneProblem, telLink } from './driver-phone';

describe('driver phone', () => {
  it('takes a 10-digit mobile, with or without +91, a leading 0, spaces or dashes', () => {
    for (const ok of ['9846012345', '+91 98460 12345', '098460-12345', '919846012345', '', '  ', null]) {
      expect(driverPhoneProblem(ok)).toBeNull();
    }
  });

  it('refuses anything that is not a mobile', () => {
    for (const bad of ['12345', '5846012345', '98460123456', 'driver']) {
      expect(driverPhoneProblem(bad)).toBe("Enter the driver's 10-digit mobile number");
    }
  });

  it('makes a tel: link of the digits', () => {
    expect(telLink('98460 12345')).toBe('tel:9846012345');
  });
});
