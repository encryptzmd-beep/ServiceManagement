import { FinanceMe } from '../../Models/FinanceModels';
import { GstRegisterMonth, GstRegisterRow, GstSide } from '../../Models/GstRegisterModels';
import { monthName } from '../finance-vouchers-component/voucher-register-rules';
import { money } from '../finance-ledgers-component/finance-masters';

/** Sales Register and Purchase Register (page 36, approved mock docs/mockups/finance-gst-registers.html). */
export interface GstSideInfo { title: string; path: string; right: 'salesRegister' | 'purchaseRegister'; party: string; docs: string; doc: string; }
export const GST_SIDES: Record<GstSide, GstSideInfo> = {
  sales: { title: 'Sales Register', path: '/finance/reports/sales-register', right: 'salesRegister', party: 'Customer', docs: 'invoices', doc: 'invoice' },
  purchase: { title: 'Purchase Register', path: '/finance/reports/purchase-register', right: 'purchaseRegister', party: 'Supplier', docs: 'bills', doc: 'bill' },
};

/** The page and the right of a document of the register: an invoice / bill or its return. */
export function docPage(side: GstSide, isReturn: boolean): { path: string; right: keyof FinanceMe; name: string } {
  if (side === 'sales') return isReturn ? { path: '/finance/vouchers/sales-return', right: 'salesReturn', name: 'Sales Return' }
    : { path: '/finance/vouchers/sales-invoice', right: 'salesInvoice', name: 'Sales Invoice' };
  return isReturn ? { path: '/finance/vouchers/purchase-return', right: 'purchaseReturn', name: 'Purchase Return' }
    : { path: '/finance/vouchers/purchase', right: 'purchase', name: 'Purchase' };
}

/** A line of the month table: one month, or a run of empty months as one line ("May – November 2026"). */
export interface GstMonthLine { key: string; name: string; empty: boolean; month: GstRegisterMonth | null; }

const SHORT = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export function gstMonthLines(months: GstRegisterMonth[]): GstMonthLine[] {
  const out: GstMonthLine[] = [];
  let run: GstRegisterMonth[] = [];
  const flush = () => {
    if (!run.length) return;
    const a = run[0], b = run[run.length - 1];
    const sameYear = Math.floor(a.ym / 100) === Math.floor(b.ym / 100);
    const name = run.length === 1 ? monthName(a.ym) : `${SHORT[(a.ym % 100) - 1]}${sameYear ? '' : ' ' + Math.floor(a.ym / 100)} – ${monthName(b.ym)}`;
    out.push({ key: `e${a.ym}`, name, empty: true, month: null });
    run = [];
  };
  for (const m of months) {
    if (!m.invoices && !m.returns && !m.cancelled) { run.push(m); continue; }
    flush();
    out.push({ key: `m${m.ym}`, name: monthName(m.ym), empty: false, month: m });
  }
  flush();
  return out;
}

/** The find box: number, party, GSTIN, the supplier's bill, the invoices a return is against, the amount. */
export function gstMatches(r: GstRegisterRow, find: string): boolean {
  const f = find.trim().toLowerCase();
  if (!f) return true;
  return [r.voucherNo, r.partyName, r.gstin, r.partyRefNo, r.against, String(r.total), Math.abs(+r.total).toFixed(2)]
    .some(v => (v ?? '').toString().toLowerCase().includes(f));
}

/** B2B with a GSTIN, B2C without. */
export function b2(r: Pick<GstRegisterRow, 'gstin'>): 'B2B' | 'B2C' { return (r.gstin ?? '').trim() ? 'B2B' : 'B2C'; }

/** An amount with its minus sign (a return): −3,634.00. */
export function smoney(n: number | null | undefined): string { return (+(n ?? 0) < -0.004 ? '−' : '') + money(n); }
