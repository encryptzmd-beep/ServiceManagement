import { ApprovalCounts } from '../../Models/ApprovalModels';
import { FinanceMe, VOUCHER_TYPE } from '../../Models/FinanceModels';
import { GatewayParts, GatewayVoucher } from '../../Models/GatewayModels';
import { daysSince } from '../finance-approvals-component/approval-rules';
import { money } from '../finance-ledgers-component/finance-masters';
import { NEW_KEYS, VOUCHER_PATH, VOUCHER_RIGHT, mayMake } from '../finance-reports-component/ledger-report-rules';
import { goodsPage } from '../finance-reports-component/stock-summary-rules';
import { dmy } from '../finance-vouchers-component/voucher-rules';

/** What the parts of the page need; approvals are open to everyone (each person sees their own). */
export type PartId = keyof GatewayParts | 'approvals';
export const PART_RIGHT: Record<PartId, keyof FinanceMe | null> = {
  money: 'cashBank', dues: 'outstanding', openings: 'openings', approvals: null, recurring: 'recurring', reorder: 'stockAnalysis', batches: 'batchExpiry', 'stock-cost': 'stockValue', recent: null,
};
export const PART_NAME: Record<PartId, string> = {
  money: 'Cash and bank', dues: 'To receive and to pay', openings: 'Opening Balances', approvals: 'Approvals', recurring: 'Recurring', reorder: 'Stock Analysis', batches: 'Batch / Expiry', 'stock-cost': 'Stock cost', recent: 'Last entered',
};
export const mayView = (me: FinanceMe | null, right: keyof FinanceMe | null): boolean => !right || !!(me?.[right] as { view?: boolean } | undefined)?.view;
/** The parts a person gets; the stock cost is told only to those who may also open the Stock Summary. */
export function partsOf(me: FinanceMe): PartId[] {
  return (Object.keys(PART_RIGHT) as PartId[]).filter(p => mayView(me, PART_RIGHT[p]) && (p !== 'stock-cost' || mayView(me, 'stockSummary')));
}

export interface Alert { id: string; level: 'bad' | 'warn' | 'info'; badge: string; title: string; sub: string; link: string; path: string; query?: Record<string, string | number>; }
export type Loaded = Partial<GatewayParts> & { approvals?: ApprovalCounts };

const n = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;
const day = (d: number): string => n(d, 'day', 'days');
const badge = (count: number): string => count > 99 ? '99+' : String(count);
/** "-3,250.00": below zero with its sign (money() has none). */
export const signed = (v: number): string => (+v < 0 ? '−' : '') + money(Math.abs(+v || 0));

/** What needs attention, the most serious first. */
export function alertsOf(d: Loaded, today: Date): Alert[] {
  const out: Alert[] = [];
  const add = (a: Alert) => out.push(a);
  for (const c of d.money?.belowZero ?? []) add({
    id: `cash${c.ledgerId}`, level: +c.balance < 0 ? 'bad' : 'warn', badge: '!', title: `${c.name ?? 'Cash'} ${+c.balance < 0 ? 'is' : 'went'} below zero`,
    sub: +c.balance < 0 ? `${signed(c.balance)} now, first on ${dmy(c.first)}` : `Lowest ${signed(c.lowest)}, first on ${dmy(c.first)}`, link: 'Cash / Bank book', path: '/finance/reports/cash-bank', query: { l: c.ledgerId },
  });
  const diff = +(d.openings?.difference ?? 0);
  if (diff) add({ id: 'openings', level: 'bad', badge: '!', title: 'Opening balances do not agree', sub: `${diff > 0 ? 'Debit' : 'Credit'} is more by ${money(Math.abs(diff))}`, link: 'Opening Balances', path: '/finance/masters/openings' });
  const a = d.approvals;
  if (a?.forMe) {
    const old = a.oldest ? daysSince(a.oldest, today) : 0;
    add({ id: 'approvals', level: 'warn', badge: badge(a.forMe), title: a.forMe === 1 ? '1 voucher waits for your approval' : `${a.forMe} vouchers wait for your approval`, sub: money(a.forMeAmount) + (old ? `, oldest ${day(old)}` : '') + '; all your branches', link: 'Approvals', path: '/finance/audit/approvals' });
  } else if (a?.sentBack) add({ id: 'sentback', level: 'warn', badge: badge(a.sentBack), title: n(a.sentBack, 'voucher was sent back', 'vouchers were sent back'), sub: 'To be corrected by the person who entered it', link: 'Approvals', path: '/finance/audit/approvals', query: { s: 2 } });
  const late = d.dues?.customersLate;
  if (late?.count) add({ id: 'customers', level: 'warn', badge: badge(late.count), title: n(late.count, 'customer bill is overdue', 'customer bills are overdue'), sub: `${money(late.amount)}, oldest ${day(late.days)}`, link: 'Outstanding', path: '/finance/reports/outstanding', query: { v: 'b', od: 1 } });
  const soon = d.dues?.suppliersSoon, owed = d.dues?.suppliersLate;
  if (soon?.count) add({
    id: 'suppliers', level: 'warn', badge: badge(soon.count), title: n(soon.count, 'supplier bill to pay in 7 days', 'supplier bills to pay in 7 days'),
    sub: `${money(soon.amount)}, ${soon.days ? `first on ${dmy(soon.first)}` : 'first today'}${owed?.count ? `; ${owed.count} more overdue, ${money(owed.amount)}` : ''}`, link: 'Outstanding', path: '/finance/reports/outstanding', query: { s: 'C', v: 'b' },
  });
  else if (owed?.count) add({ id: 'suppliers', level: 'warn', badge: badge(owed.count), title: n(owed.count, 'supplier bill is overdue', 'supplier bills are overdue'), sub: `${money(owed.amount)}, oldest ${day(owed.days)}`, link: 'Outstanding', path: '/finance/reports/outstanding', query: { s: 'C', v: 'b', od: 1 } });
  const r = d.recurring;
  if (r?.count) add({ id: 'recurring', level: 'info', badge: badge(r.count), title: n(r.count, 'recurring voucher is due', 'recurring vouchers are due'), sub: `${r.name ?? ''}, ${money(r.amount)}${r.count > 1 ? ` and ${r.count - 1} more` : ''}`, link: 'Recurring', path: '/finance/vouchers/recurring', query: { tab: 'due' } });
  const b = d.reorder;
  if (b?.count) add({ id: 'reorder', level: 'info', badge: badge(b.count), title: n(b.count, 'item to buy', 'items to buy'), sub: `Below the reorder level: ${b.name ?? ''}${b.count > 1 ? ` and ${b.count - 1} more` : ''}`, link: 'Stock Analysis', path: '/finance/reports/stock-analysis', query: { v: 'reorder' } });
  const x = d.batches;
  if (x?.soon || x?.expired) add({
    id: 'batches', level: x.expired ? 'warn' : 'info', badge: badge(x.soon || x.expired), title: x.soon ? n(x.soon, `batch expires in ${x.days} days`, `batches expire in ${x.days} days`) : n(x.expired, 'batch in stock has expired', 'batches in stock have expired'),
    sub: !x.soon ? 'Not to be sold' : x.expired ? `${x.expired} more in stock expired already` : 'Sell them first', link: 'Batch / Expiry', path: '/finance/reports/batches', query: { soon: x.days, c: x.soon ? 'soon' : 'expired' },
  });
  if (d['stock-cost']?.items) add({ id: 'cost', level: 'info', badge: '…', title: 'Stock cost is being worked out', sub: `${n(d['stock-cost'].items, 'item', 'items')}; stock value and profit may still change`, link: 'Stock Summary', path: '/finance/reports/stock-summary' });
  const rank = { bad: 0, warn: 1, info: 2 };
  return out.sort((p, q) => rank[p.level] - rank[q.level]);
}

/** The voucher keys a person may use, in the order of daily work. */
const ORDER = [1, VOUCHER_TYPE.receipt, VOUCHER_TYPE.payment, 2, VOUCHER_TYPE.journal, VOUCHER_TYPE.contra];
export function entryKeys(me: FinanceMe | null) { return ORDER.filter(t => mayMake(me, t)).map(t => NEW_KEYS.find(k => k.type === t)!); }

/** Where a voucher of the list opens; null when the person has no View on that page. */
export function voucherPage(v: Pick<GatewayVoucher, 'voucherTypeId' | 'withItems'>, me: FinanceMe | null): { path: string; param: string } | null {
  const goods = goodsPage(v);
  if (goods) return mayView(me, goods.right) ? { path: goods.path, param: goods.param ?? 'open' } : null;
  const path = VOUCHER_PATH[v.voucherTypeId];
  return path && mayView(me, VOUCHER_RIGHT[v.voucherTypeId]) ? { path, param: 'open' } : null;
}
/** A note with items is a return. */
export function typeText(v: Pick<GatewayVoucher, 'voucherTypeId' | 'withItems' | 'typeName'>): string { return goodsPage(v)?.name ?? v.typeName ?? 'Voucher'; }
