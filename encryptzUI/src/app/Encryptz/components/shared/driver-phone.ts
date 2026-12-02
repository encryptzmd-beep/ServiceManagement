/**
 * The driver's phone of an own-vehicle despatch: a 10-digit Indian mobile, typed with or without
 * +91 / a leading 0, spaces or dashes (the API checks the same and keeps the 10 digits).
 * Returns why it is refused, or null when it is fine or left empty.
 */
export function driverPhoneProblem(value: string | null | undefined): string | null {
  if (!(value ?? '').trim()) return null;
  const digits = (value ?? '').replace(/\D/g, '');
  const local = digits.length === 12 && digits.startsWith('91') ? digits.slice(2)
    : digits.length === 11 && digits.startsWith('0') ? digits.slice(1) : digits;
  return /^[6-9]\d{9}$/.test(local) ? null : "Enter the driver's 10-digit mobile number";
}

/** A tel: link for the phone (digits only), so it can be called from the screen. */
export function telLink(phone: string | null | undefined): string {
  return 'tel:' + (phone ?? '').replace(/[^\d+]/g, '');
}
