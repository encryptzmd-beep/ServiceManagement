/**
 * The partner code of a sign-up link (`/register?partner=CODE`). It is kept in the browser for
 * 30 days, so the company the person creates later (after the e-mail code, the sign-in, maybe
 * another day) is still credited to the partner. The server checks the code again: an unknown or
 * inactive code is ignored.
 */
const KEY = 'encryptz_partner_ref';
const DAYS = 30;

/** Up to 16 letters and digits, upper-cased; anything else is not a code. */
export function cleanPartnerCode(value: string | null | undefined): string | null {
  const code = (value ?? '').trim().toUpperCase();
  return /^[A-Z0-9]{4,16}$/.test(code) ? code : null;
}

function store(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}

/** Keeps the code of the link (a newer link replaces an older code). */
export function rememberPartnerCode(value: string | null | undefined, now = Date.now()): void {
  const code = cleanPartnerCode(value);
  if (!code) return;
  store()?.setItem(KEY, JSON.stringify({ code, until: now + DAYS * 86400000 }));
}

/** The kept code, or null when there is none or it is older than 30 days. */
export function partnerCode(now = Date.now()): string | null {
  const s = store();
  const raw = s?.getItem(KEY);
  if (!raw) return null;
  try {
    const { code, until } = JSON.parse(raw) as { code?: string; until?: number };
    if (typeof until === 'number' && until > now) return cleanPartnerCode(code);
  } catch { /* a damaged value is dropped below */ }
  s?.removeItem(KEY);
  return null;
}

/** Once the company is created the code has done its work. */
export function forgetPartnerCode(): void {
  store()?.removeItem(KEY);
}
