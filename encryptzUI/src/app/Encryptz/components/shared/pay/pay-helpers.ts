import { cycleOf, dayText } from '../../../Auth/signup-plans';
import { GST_STATES, isGstin, lineGst } from '../../../Platform/billing/billing-helpers';
import { PayBuyer, PayItem } from '../../../Services/online-payment';

// The words and sums of paying online, shared by sign-up, the Subscription tab, the payment link and the console.

export const emptyBuyer = (): PayBuyer => ({ name: '', gstin: '', stateCode: '', address: '' });

/** '' when the bill can be made out. The server checks the same. */
export function buyerProblem(b: PayBuyer): string {
  if (!b.name.trim()) return 'Give the name on the bill';
  if (!GST_STATES.some(s => s.code === b.stateCode)) return 'Choose the state';
  const gstin = b.gstin.trim().toUpperCase();
  if (gstin && !isGstin(gstin)) return 'The GSTIN is not valid';
  if (gstin && gstin.slice(0, 2) !== b.stateCode) return 'The GSTIN does not belong to the chosen state';
  return b.address.trim() ? '' : 'Give the billing address';
}

export interface PayTotal { lines: { text: string; amount: number }[]; total: number; }
type Priced = Pick<PayItem, 'moduleName' | 'planName' | 'billingCycle' | 'price' | 'gstPercent'>;

export const itemText = (i: Pick<PayItem, 'moduleName' | 'planName' | 'billingCycle'>) =>
  `${i.moduleName} ${i.planName}, ${cycleOf(i.billingCycle).label.toLowerCase()}`;

/** The lines with their GST, each rounded on its own as on the invoice. */
export function payTotal(items: Priced[], buyerState: string, sellerState: string): PayTotal {
  const inter = !!buyerState && !!sellerState && buyerState !== sellerState;
  const rates = [...new Set(items.map(i => i.gstPercent))];
  const rate = (part: number) => rates.length === 1 ? ` ${rates[0] / part}%` : '';
  let cgst = 0, sgst = 0, igst = 0, base = 0;
  for (const i of items) {
    const g = lineGst(i.price, i.gstPercent, inter);
    base += Math.round(i.price * 100); cgst += Math.round(g.cgst * 100); sgst += Math.round(g.sgst * 100); igst += Math.round(g.igst * 100);
  }
  const tax = inter ? [{ text: `IGST${rate(1)}`, amount: igst / 100 }] : [{ text: `CGST${rate(2)}`, amount: cgst / 100 }, { text: `SGST${rate(2)}`, amount: sgst / 100 }];
  return { lines: [...items.map(i => ({ text: itemText(i), amount: i.price })), ...tax], total: (base + cgst + sgst + igst) / 100 };
}

/** ₹588.82: always two decimals, as on the bill. */
export const money = (n: number) => '₹' + (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const andList = (names: string[]) => names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];

/** "CRM Basic is paid until 28 Jan 2027." for each end date. */
export function paidText(items: Pick<PayItem, 'moduleName' | 'planName' | 'paidUntil'>[]): string {
  const groups = new Map<string, string[]>();
  for (const i of items) groups.set(i.paidUntil ?? '', [...(groups.get(i.paidUntil ?? '') ?? []), `${i.moduleName} ${i.planName}`]);
  return [...groups].filter(([day]) => day).map(([day, names]) => `${andList(names)} ${names.length === 1 ? 'is' : 'are'} paid until ${dayText(day)}.`).join(' ');
}

/** "Free until 28 Dec 2026, then paid until 28 Jan 2027" or "15 Dec 2026 to 14 Jan 2027". */
export function periodText(i: Pick<PayItem, 'freeUntil' | 'paidFrom' | 'paidUntil'>): string {
  return i.freeUntil ? `Free until ${dayText(i.freeUntil)}, then paid until ${dayText(i.paidUntil)}` : `${dayText(i.paidFrom)} to ${dayText(i.paidUntil)}`;
}
