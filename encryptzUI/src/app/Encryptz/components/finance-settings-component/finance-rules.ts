// The rules of Finance Settings, the same as EncryptzBL/Common/Finance/FinanceRules.cs, so the screen
// shows the answer while typing. The API checks everything again on save.

export const GST_NUMBER_MAX = 16;

const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const GSTIN_SHAPE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/;

export const STATES: Record<string, string> = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana',
  '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland',
  '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand',
  '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat', '26': 'Dadra and Nagar Haveli and Daman and Diu',
  '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands', '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh', '97': 'Other Territory',
};

export function gstinCheckChar(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const product = CHARS.indexOf(first14[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return CHARS[(36 - (sum % 36)) % 36];
}

/** Null when right (or empty); otherwise what is wrong. */
export function gstinProblem(gstin: string | null | undefined): string | null {
  const g = (gstin ?? '').trim().toUpperCase();
  if (!g) return null;
  if (g.length !== 15) return 'A GSTIN has 15 characters.';
  if (!GSTIN_SHAPE.test(g)) return 'This is not the shape of a GSTIN (e.g. 32AABCM1234F1Z5).';
  if (!STATES[g.slice(0, 2)]) return 'The first two digits are not a state code.';
  if (gstinCheckChar(g.slice(0, 14)) !== g[14]) return 'GSTIN check digit does not match.';
  return null;
}

/** The parts of a number: Prefix, Branch, Year, Month, Number, Suffix. */
export const PART_CODES = ['P', 'B', 'Y', 'M', 'N', 'S'] as const;
export type PartCode = typeof PART_CODES[number];
export const PART_NAMES: Record<PartCode, string> = { P: 'Prefix', B: 'Branch code', Y: 'Financial year', M: 'Month', N: 'Number', S: 'Suffix' };

export interface NumberFormat {
  prefixText?: string | null;
  suffixText?: string | null;
  separator?: string | null;
  includeBranch: boolean;
  branchCode?: string | null;
  fyFormat: number;
  includeMonth: boolean;
  partOrder?: string | null;
  digits: number;
}

export function validPartOrder(order: string | null | undefined): boolean {
  const parts = (order ?? '').split(',').map(p => p.trim());
  return parts.length === PART_CODES.length && PART_CODES.every(p => parts.filter(x => x === p).length === 1);
}

export function partOrderOf(order: string | null | undefined): PartCode[] {
  return validPartOrder(order) ? (order!.split(',').map(p => p.trim()) as PartCode[]) : [...PART_CODES];
}

/** First day of the financial year of a date (April by default). */
export function fyStart(date: Date, startMonth = 4): Date {
  const year = date.getMonth() + 1 >= startMonth ? date.getFullYear() : date.getFullYear() - 1;
  return new Date(year, startMonth - 1, 1);
}

const yy = (y: number) => String(y % 100).padStart(2, '0');

/** 1 = 27-28, 2 = 2027-28, 3 = 2728. */
export function fyText(start: Date, format: number): string {
  const y = start.getFullYear();
  switch (format) {
    case 1: return `${yy(y)}-${yy(y + 1)}`;
    case 2: return `${y}-${yy(y + 1)}`;
    case 3: return `${yy(y)}${yy(y + 1)}`;
    default: return '';
  }
}

/** Every part's text for a number and date; switched-off parts are empty. */
export function partValues(f: NumberFormat, num: number, date: Date): Record<PartCode, string> {
  const digits = Math.min(6, Math.max(3, f.digits || 4));
  return {
    P: (f.prefixText ?? '').trim(),
    B: f.includeBranch ? (f.branchCode ?? '').trim() : '',
    Y: fyText(fyStart(date), f.fyFormat),
    M: f.includeMonth ? String(date.getMonth() + 1).padStart(2, '0') : '',
    N: String(num).padStart(digits, '0'),
    S: (f.suffixText ?? '').trim(),
  };
}

/** e.g. INV/HO/2728/0001: empty parts are left out together with their separator. */
export function formatNumber(f: NumberFormat, num: number, date: Date): string {
  const values = partValues(f, num, date);
  return partOrderOf(f.partOrder).map(p => values[p]).filter(v => v.length > 0).join(f.separator || '');
}

/** The longest number the series can give (all digits used, month 12). */
export function longestNumberLength(f: NumberFormat): number {
  const digits = Math.min(6, Math.max(3, f.digits || 4));
  return formatNumber(f, Math.pow(10, digits) - 1, new Date(2099, 11, 1)).length;
}

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

/**
 * The look of the numbers on a date (the same rule as the API, VoucherRules.InPeriod): a series that restarts without the year (or month)
 * in its number keeps its look in the period of plainOn; in every other period the missing part is added: SI/0001, then SI/27-28/0001.
 */
export function inPeriod<T extends NumberFormat>(f: T, restartOn: number, plainOn: string | null | undefined, date: Date): T {
  const monthly = restartOn === 2;
  if ((restartOn !== 1 && !monthly) || !plainOn || (f.fyFormat > 0 && (!monthly || f.includeMonth))) return f;
  const [y, m, d] = plainOn.substring(0, 10).split('-').map(Number);
  const plain = new Date(y, m - 1, d);
  const key = (x: Date) => monthly && !f.includeMonth ? ymd(x) : ymd(fyStart(x));
  if (key(plain) === key(date)) return f;
  const made = { ...f, fyFormat: f.fyFormat > 0 ? f.fyFormat : 1, includeMonth: f.includeMonth || monthly };
  return longestNumberLength(made) > GST_NUMBER_MAX ? { ...made, fyFormat: 3 } : made;
}

/**
 * The number a series gives next. The counter goes on; a start number that is changed now moves it forward, never back (the same rule as
 * fin.sp_Series_Save, ProjectDB 135). savedStart = the start number as it is saved; lastNo 0 = no number yet this year (month).
 */
export const nextSeq = (lastNo: number, startNo: number, savedStart: number): number =>
  lastNo > 0 && (startNo === savedStart || startNo <= lastNo) ? lastNo + 1 : Math.max(1, startNo);

/** The first day of the next year (or month) of a series that restarts; null = it never does. */
export function nextRestart(restartOn: number, today: Date): Date | null {
  if (restartOn === 2) return new Date(today.getFullYear(), today.getMonth() + 1, 1);
  return restartOn === 1 ? new Date(fyStart(today).getFullYear() + 1, 3, 1) : null;
}

/** Null when the series can be saved; otherwise why not. */
export function seriesProblem(f: NumberFormat): string | null {
  if (f.digits < 3 || f.digits > 6) return 'Number digits must be 3 to 6.';
  if (!validPartOrder(f.partOrder)) return 'The order of the number parts is not valid.';
  if (f.separator && !['/', '-', '.'].includes(f.separator)) return 'The separator must be / - . or none.';
  if ((f.prefixText ?? '').length > 10 || (f.suffixText ?? '').length > 10) return 'Prefix and suffix are at most 10 characters.';
  if (!/^[A-Za-z0-9/-]*$/.test((f.prefixText ?? '') + (f.suffixText ?? ''))) return 'Prefix and suffix may use letters, digits, / and - only (GST rule).';
  if (f.fyFormat < 0 || f.fyFormat > 3) return 'Unknown financial year format.';
  const longest = longestNumberLength(f);
  if (longest > GST_NUMBER_MAX) return `The number can be ${longest} characters long; GST allows at most ${GST_NUMBER_MAX}. Shorten the prefix, suffix or digits.`;
  return null;
}

/** The LUT of a branch on a day: valid, ends soon (30 days), expired, not yet valid, or none. */
export function lutStatus(arn: string | null | undefined, from: string | null | undefined, to: string | null | undefined, today: string): { text: string; tone: 'ok' | 'warn' | 'off' } {
  if (!arn || !from || !to) return { text: 'No LUT', tone: 'off' };
  const f = from.substring(0, 10), t = to.substring(0, 10);
  if (today < f) return { text: 'Valid from ' + f.split('-').reverse().join('-'), tone: 'warn' };
  if (today > t) return { text: 'Expired', tone: 'warn' };
  const days = Math.round((new Date(t + 'T00:00:00').getTime() - new Date(today + 'T00:00:00').getTime()) / 86400000);
  return { text: `Valid · ${days} day${days === 1 ? '' : 's'} left`, tone: days <= 30 ? 'warn' : 'ok' };
}
