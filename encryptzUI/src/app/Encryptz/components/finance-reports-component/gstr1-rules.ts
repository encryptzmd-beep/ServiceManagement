import { Gstr1Check, Gstr1Figures } from '../../Models/Gstr1Models';
import { monthName } from '../finance-vouchers-component/voucher-register-rules';
import { goodsPage } from './stock-summary-rules';

/** GSTR-1 (page 51, approved mock docs/mockups/finance-gstr1.html). */
export type Gstr1Tab = 'return' | 'checks' | 'hsn' | 'issued';
export const GSTR1_TABS: { id: Gstr1Tab; name: string }[] = [{ id: 'return', name: 'Return' }, { id: 'checks', name: 'Checks' }, { id: 'hsn', name: 'HSN' }, { id: 'issued', name: 'Documents' }];

export const gstOf = (f: Gstr1Figures): number => Math.round((+f.igst + +f.cgst + +f.sgst + +f.cess) * 100) / 100;

/** The month before or after (yyyymm); a quarter goes three months. */
export function stepMonth(ym: number, by: number, quarter: boolean): number {
  const n = Math.floor(ym / 100) * 12 + (ym % 100) - 1 + by * (quarter ? 3 : 1);
  return Math.floor(n / 12) * 100 + (n % 12) + 1;
}
/** December 2026, or October – December 2026. */
export function periodName(ym: number, quarter: boolean): string {
  if (!ym) return '';
  if (!quarter) return monthName(ym);
  const first = Math.floor(ym / 100) * 100 + Math.floor((ym % 100 - 1) / 3) * 3 + 1;
  return `${monthName(first).split(' ')[0]} – ${monthName(first + 2)}`;
}
/** 2026-12, as a month box writes it. */
export const monthValue = (ym: number): string => ym ? `${Math.floor(ym / 100)}-${String(ym % 100).padStart(2, '0')}` : '';
export const monthOf = (v: string): number => { const m = /^(\d{4})-(\d{2})$/.exec(v); return m ? +m[1] * 100 + +m[2] : 0; };

/** 1 to correct, 2 to look at. */
export function checkText(checks: Pick<Gstr1Check, 'mustCorrect'>[]): string {
  const must = checks.filter(c => c.mustCorrect).length, look = checks.length - must;
  return [must ? `${must} to correct` : '', look ? `${look} to look at` : ''].filter(Boolean).join(', ') || 'All right';
}
export const FIX_TEXT: Record<string, string> = { ledger: 'Open the ledger', voucher: 'Open the document', item: 'Open the item', shipping: 'Shipping bill' };

/** The page a document opens on: goods taken back from a branch open their transfer. */
export function docTarget(d: { voucherId: number | null; voucherTypeId: number; transferId: number | null }): { path: string; right: string; name: string; param: string; id: number } | null {
  if (!d.voucherId) return null;
  if (d.transferId) return { path: '/finance/inventory/branch-transfer', right: 'branchTransfer', name: 'Branch Transfer', param: 'open', id: d.transferId };
  const p = goodsPage({ voucherTypeId: d.voucherTypeId, withItems: true });
  return p ? { path: p.path, right: p.right as string, name: p.name, param: p.param ?? 'open', id: d.voucherId } : null;
}

/** Why a shipping bill is not right; '' when it is. All empty takes it away. */
export function shippingProblem(b: { portCode: string; billNo: string; billDate: string }): string {
  const p = b.portCode.trim(), n = b.billNo.trim();
  if (!p && !n && !b.billDate) return '';
  if (!/^[A-Za-z0-9]{6}$/.test(p)) return 'The port code has 6 letters and digits (e.g. INCOK1).';
  if (!/^\d{3,7}$/.test(n)) return 'The shipping bill number has 3 to 7 digits.';
  return b.billDate ? '' : 'Enter the date of the shipping bill.';
}
