import {
  BillingCycle, BillingProfile, DashboardTile, ExtendSubscription, Invoice, PaymentLine, PriceRow, RecordPayment, TenantSubscription,
} from '../platform-api';
import { priceOn } from '../plans/catalogue-helpers';

/** GST state codes (the first two digits of a GSTIN), as the API knows them. */
export const GST_STATES: { code: string; name: string }[] = [
  ['01', 'Jammu and Kashmir'], ['02', 'Himachal Pradesh'], ['03', 'Punjab'], ['04', 'Chandigarh'], ['05', 'Uttarakhand'],
  ['06', 'Haryana'], ['07', 'Delhi'], ['08', 'Rajasthan'], ['09', 'Uttar Pradesh'], ['10', 'Bihar'], ['11', 'Sikkim'],
  ['12', 'Arunachal Pradesh'], ['13', 'Nagaland'], ['14', 'Manipur'], ['15', 'Mizoram'], ['16', 'Tripura'], ['17', 'Meghalaya'],
  ['18', 'Assam'], ['19', 'West Bengal'], ['20', 'Jharkhand'], ['21', 'Odisha'], ['22', 'Chhattisgarh'], ['23', 'Madhya Pradesh'],
  ['24', 'Gujarat'], ['26', 'Dadra and Nagar Haveli and Daman and Diu'], ['27', 'Maharashtra'], ['29', 'Karnataka'], ['30', 'Goa'],
  ['31', 'Lakshadweep'], ['32', 'Kerala'], ['33', 'Tamil Nadu'], ['34', 'Puducherry'], ['35', 'Andaman and Nicobar Islands'],
  ['36', 'Telangana'], ['37', 'Andhra Pradesh'], ['38', 'Ladakh'], ['97', 'Other Territory'],
].map(([code, name]) => ({ code, name }));

export function stateName(code: string | null | undefined): string {
  return GST_STATES.find(s => s.code === code)?.name ?? (code ?? '');
}

const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** A GSTIN of the right shape, a known state and the right check character (the API checks the same). */
export function isGstin(value: string | null | undefined): boolean {
  const g = (value ?? '').trim().toUpperCase();
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g) || !GST_STATES.some(s => s.code === g.slice(0, 2))) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const product = GSTIN_CHARS.indexOf(g[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return g[14] === GSTIN_CHARS[(36 - (sum % 36)) % 36];
}

/** Rounds to the paisa, half away from zero, in whole paise (no floating-point drift). */
function paise(amount: number): number { return Math.round(amount * 100); }

/** num / den rounded half up, for whole numbers 0 or more (exact: no floating-point halves). */
function roundDiv(num: number, den: number): number {
  const q = Math.floor(num / den), r = num - q * den;
  return 2 * r >= den ? q + 1 : q;
}

/** The GST of one line: CGST and SGST each half the rate within the seller's state, IGST outside it. */
export function lineGst(taxable: number, ratePercent: number, interState: boolean): { cgst: number; sgst: number; igst: number; total: number } {
  const base = paise(taxable);
  const rateBp = Math.round(ratePercent * 100);               // basis points: 18 % = 1800
  if (interState) {
    const igst = roundDiv(base * rateBp, 10000);
    return { cgst: 0, sgst: 0, igst: igst / 100, total: (base + igst) / 100 };
  }
  const half = roundDiv(base * rateBp, 20000);
  return { cgst: half / 100, sgst: half / 100, igst: 0, total: (base + 2 * half) / 100 };
}

export interface PaymentTotals { taxable: number; cgst: number; sgst: number; igst: number; total: number; }

export function paymentTotals(lines: Pick<PaymentLine, 'taxable' | 'gstPercent'>[], interState: boolean): PaymentTotals {
  let taxable = 0, cgst = 0, sgst = 0, igst = 0;
  for (const l of lines) {
    const g = lineGst(Number(l.taxable) || 0, Number(l.gstPercent) || 0, interState);
    taxable += paise(Number(l.taxable) || 0); cgst += paise(g.cgst); sgst += paise(g.sgst); igst += paise(g.igst);
  }
  return { taxable: taxable / 100, cgst: cgst / 100, sgst: sgst / 100, igst: igst / 100, total: (taxable + cgst + sgst + igst) / 100 };
}

const CYCLE_MONTHS: Record<BillingCycle, number> = { Monthly: 1, Quarterly: 3, HalfYearly: 6, Yearly: 12 };

/** The last day of some billing periods that start on the day (1 Jan, monthly, 2 periods → 28 Feb), as the API counts. */
export function periodEnd(from: string, cycle: BillingCycle, periods: number): string {
  const d = new Date(from + 'T00:00:00Z');
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + CYCLE_MONTHS[cycle] * Math.max(1, periods));
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export function addDay(day: string, days: number): string {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Where a paid period of a plan starts: the day after the running free days or the paid period of the same plan, else today. */
export function nextPeriodStart(sub: (Pick<TenantSubscription, 'state' | 'planId' | 'periodEndsOn'> & { trialEndsOn?: string | null }) | null, planId: number, today: string): string {
  const free = sub?.state === 'Trial' ? sub.trialEndsOn?.slice(0, 10) : null;
  if (free && free >= today) return addDay(free, 1);
  const end = sub?.periodEndsOn?.slice(0, 10);
  if (sub && sub.state === 'Active' && sub.planId === planId && end && end >= today) return addDay(end, 1);
  return today;
}

/** The amount before GST of some periods at the price of the day (null when there is no price). */
export function lineAmount(prices: PriceRow[], cycle: BillingCycle, day: string, periods: number, quantity = 1): { taxable: number; gstPercent: number } | null {
  const p = priceOn(prices, cycle, day);
  return p ? { taxable: Math.round(p.price * periods * quantity * 100) / 100, gstPercent: p.gstPercent } : null;
}

export const MODE_LABEL: Record<string, string> = {
  BankTransfer: 'Bank transfer', UPI: 'UPI', Cash: 'Cash', Cheque: 'Cheque', Card: 'Card', Other: 'Other',
};

/** The check of the payment form, as the API makes it. */
export function paymentProblem(p: RecordPayment, today: string): string | null {
  if (!p.mode) return 'Choose how it was paid.';
  if (!p.paidOn || p.paidOn > today) return 'The payment date cannot be in the future.';
  if (!p.buyerName.trim()) return 'Give the name to bill.';
  if (!GST_STATES.some(s => s.code === p.buyerStateCode)) return 'Choose the state of the buyer.';
  const gstin = p.buyerGstin.trim().toUpperCase();
  if (gstin && !isGstin(gstin)) return "The buyer's GSTIN is not valid.";
  if (gstin && gstin.slice(0, 2) !== p.buyerStateCode) return 'The GSTIN does not belong to the chosen state.';
  if (p.lines.length === 0) return 'Add at least one line.';
  if (p.lines.filter(l => l.kind === 'Users').length > 1) return 'One line of extra users.';
  const modules = p.lines.filter(l => l.kind === 'Plan').map(l => l.moduleId);
  if (new Set(modules).size !== modules.length) return 'Each application once.';
  for (const l of p.lines) {
    if (l.kind === 'Plan' && (!l.moduleId || !l.planId)) return 'Choose the application and the plan of each line.';
    if (l.kind === 'Users' && !(Number.isInteger(l.users) && (l.users ?? 0) >= 1)) return 'Give the number of extra users.';
    if (!(Number.isInteger(l.periods) && l.periods >= 1 && l.periods <= 36)) return 'Each line is 1 to 36 periods.';
    if (!l.fromDate || !l.toDate || l.toDate < l.fromDate || l.toDate < today) return 'Each line needs dates, ending today or later.';
    if (!l.description.trim()) return 'Each line needs a description.';
    if (!(l.taxable >= 0)) return 'Give the amount of each line (before GST).';
    if (Math.round(l.taxable * 100) / 100 !== l.taxable) return 'Amounts have at most two decimals.';
    if (!(l.gstPercent >= 0 && l.gstPercent <= 28)) return 'GST is 0 to 28 %.';
  }
  return null;
}

export function profileProblem(p: BillingProfile): string | null {
  if (!p.sellerName.trim()) return "Give the seller's name.";
  if (!isGstin(p.sellerGstin)) return 'Give a valid GSTIN of the seller (the last character is a check character).';
  if (p.sellerGstin.trim().toUpperCase().slice(0, 2) !== p.sellerStateCode) return 'The GSTIN does not belong to the chosen state.';
  if (!p.sellerAddress.trim()) return "Give the seller's address.";
  if (!/^[0-9]{4,8}$/.test(p.sacCode.trim())) return 'The SAC code has 4 to 8 digits.';
  if (!/^[A-Z0-9]{1,4}$/.test(p.invoicePrefix.trim().toUpperCase())) return 'The invoice prefix has 1 to 4 letters or digits.';
  return null;
}

export function extendProblem(e: Pick<ExtendSubscription, 'newEndsOn' | 'reason'>, currentEnd: string | null, inGrace: boolean, today: string): string | null {
  if (!e.newEndsOn || e.newEndsOn < today) return 'The new end date cannot be in the past.';
  if (!inGrace && currentEnd && e.newEndsOn <= currentEnd) return 'The new end date must be after the current one.';
  if (!e.reason.trim()) return 'Give the reason.';
  return null;
}

export const TILES: { key: DashboardTile; label: string; help: string; warn?: boolean }[] = [
  { key: 'ActiveTenants', label: 'Active tenants', help: 'Tenants that are working now.' },
  { key: 'TrialsEnding', label: 'Trials ending in 7 days', help: 'Trials that end within a week.', warn: true },
  { key: 'InGrace', label: 'In grace days', help: 'Ended; they move to the Free plan when the grace days end.', warn: true },
  { key: 'DroppedToFree', label: 'Dropped to Free this month', help: 'Moved to the Free plan this month.' },
  { key: 'DueThisMonth', label: 'Due this month', help: 'Paid periods that end this month.' },
  { key: 'Unassigned', label: 'Unassigned', help: 'Not on a plan: nothing is limited.' },
  { key: 'Suspended', label: 'Suspended', help: 'Nobody can work in them.', warn: true },
  { key: 'ProvisionFailed', label: 'Set-up failed', help: 'The company database was not built. Retry in Tenants.', warn: true },
  { key: 'UpgradeRequests', label: 'Upgrade requests', help: 'Tenants asking for a plan or more users.', warn: true },
];

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen',
  'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function belowHundred(n: number): string { return n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ' ' + ONES[n % 10] : ''}`; }
function belowThousand(n: number): string {
  const h = Math.floor(n / 100), r = n % 100;
  return [h ? `${ONES[h]} Hundred` : '', r ? belowHundred(r) : ''].filter(Boolean).join(' ');
}

/** The amount in Indian words, as printed on an invoice: "Rupees One Thousand Six Hundred Fifty One and Ninety Nine Paise Only". */
export function amountInWords(amount: number): string {
  const total = Math.round(Math.abs(amount) * 100);
  let rupeesPart = Math.floor(total / 100);
  const paisePart = total % 100;
  const parts: string[] = [];
  for (const [unit, size] of [['Crore', 10000000], ['Lakh', 100000], ['Thousand', 1000]] as const) {
    const n = Math.floor(rupeesPart / size);
    if (n) { parts.push(`${n >= 100 ? amountInWordsWhole(n) : belowHundred(n)} ${unit}`); rupeesPart %= size; }
  }
  if (rupeesPart) parts.push(belowThousand(rupeesPart));
  const words = parts.join(' ') || 'Zero';
  return `Rupees ${words}${paisePart ? ` and ${belowHundred(paisePart)} Paise` : ''} Only`;
}

function amountInWordsWhole(n: number): string { return amountInWords(n).replace(/^Rupees /, '').replace(/ Only$/, ''); }

/** The heading of the tax columns of an invoice. */
export function taxColumns(invoice: Pick<Invoice, 'isInterState'>): string[] {
  return invoice.isInterState ? ['IGST'] : ['CGST', 'SGST'];
}
