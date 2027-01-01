import { FinanceMe } from '../../Models/FinanceModels';
import { SearchKind, SearchResult, SearchVoucher } from '../../Models/SearchModels';
import { mayView, typeText, voucherPage } from '../finance-gateway-component/gateway-rules';
import { money } from '../finance-ledgers-component/finance-masters';
import { balText } from '../finance-reports-component/ledger-report-rules';
import { qty } from '../finance-reports-component/stock-summary-rules';
import { FinanceMenuGroup, FinanceMenuItem } from '../finance-shell-component/finance-menu';
import { dmy } from '../finance-vouchers-component/voucher-rules';

export const MIN_WORDS = 2;
/** The API counts no further than this: "1000+". */
export const MOST = 1000;
const PAGES_SHOWN = 5;

export interface SearchTarget { path: string; query?: Record<string, string | number>; }
export interface SearchRow {
  key: string;
  /** The letter of the tile: L ledger, I item, S serial number, V voucher, P page. */
  tile: string;
  title: string; sub: string; right?: string; rightSub?: string;
  /** Said on the selected row: what Enter opens. */
  enter?: string;
  to: SearchTarget;
  /** Ctrl+Enter: the ledger or item itself, to change it. */
  edit?: SearchTarget;
}
export type GroupId = 'pages' | SearchKind;
export interface SearchGroup { id: GroupId; label: string; count: string; rows: SearchRow[]; more: boolean; }

export const cleanWords = (s: string): string => s.replace(/\s+/g, ' ').trim();
const join = (...parts: (string | null | undefined | false)[]): string => parts.filter(Boolean).join(' · ');
const has = (text: string | null | undefined, words: string): boolean => !!text && text.toLowerCase().includes(words.toLowerCase());

/** The text in pieces, the typed words marked. */
export function marked(text: string, words: string): { t: string; hit: boolean }[] {
  const list = cleanWords(words).split(' ').filter(Boolean).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).sort((a, b) => b.length - a.length);
  if (!list.length || !text) return [{ t: text, hit: false }];
  return text.split(new RegExp(`(${list.join('|')})`, 'ig')).map((t, i) => ({ t, hit: i % 2 === 1 })).filter(p => p.t);
}

/**
 * Built pages whose name (or group) has every typed word, first the ones whose name starts with it.
 * fromStart: only where a word begins; beside ledgers and vouchers "mary" must not bring Stock Summary first.
 */
export function findPages(menu: FinanceMenuGroup[], words: string, visible: (i: FinanceMenuItem) => boolean, fromStart = false): { item: FinanceMenuItem; group: string }[] {
  const list = words.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!list.length) return [];
  const has = (text: string, w: string): boolean => fromStart ? [...text.matchAll(/(?<![a-z0-9])[a-z0-9]/g)].some(m => text.startsWith(w, m.index)) : text.includes(w);
  const hit = menu.flatMap(g => g.items.filter(i => !!i.path && visible(i)).map(item => ({ item, group: g.label })))
    .filter(r => list.every(w => has((r.item.label + ' ' + r.group).toLowerCase(), w)));
  const starts = (r: { item: FinanceMenuItem }) => r.item.label.toLowerCase().startsWith(list[0]) ? 0 : 1;
  return hit.sort((a, b) => starts(a) - starts(b));
}

const STATE = ['Not in stock', 'In stock', 'With the customer', 'At a job worker'];

function voucherRow(v: SearchVoucher, me: FinanceMe | null, words: string): SearchRow | null {
  const page = voucherPage(v, me);
  if (!page) return null;
  const ref = has(v.partyRefNo, words) && `${v.voucherTypeId === 2 || v.voucherTypeId === 12 ? 'bill' : 'ref'} ${v.partyRefNo}`;
  return {
    key: 'V' + v.voucherId, tile: 'V', title: v.voucherNo ?? '', sub: join(typeText(v), v.name, ref, has(v.reference, words) && `ref ${v.reference}`, v.chequeNo && `cheque ${v.chequeNo}`),
    right: +v.amount ? money(v.amount) : '', rightSub: join(dmy(v.voucherDate), v.status === 3 && 'Cancelled'), to: { path: page.path, query: { [page.param]: v.voucherId } },
  };
}

/** What was found, in groups; empty groups are left out. */
export function groupsOf(r: SearchResult | null, pages: { item: FinanceMenuItem; group: string }[], allPages: boolean, me: FinanceMe | null, words: string): SearchGroup[] {
  const out: SearchGroup[] = [];
  const add = (id: GroupId, label: string, rows: (SearchRow | null)[], got: number, total: number, newest = false): void => {
    const list = rows.filter((x): x is SearchRow => !!x), all = total > MOST ? `${MOST}+` : String(total);
    if (list.length) out.push({ id, label, rows: list, more: got < total, count: got < total ? `${newest ? 'newest ' : ''}${got} of ${all}` : all });
  };
  const shown = allPages ? pages : pages.slice(0, PAGES_SHOWN);
  add('pages', 'Pages', shown.map(p => ({ key: 'P' + p.item.path, tile: 'P', title: p.item.label, sub: p.group, right: '', rightSub: p.item.key ?? '', to: { path: p.item.path! } })), shown.length, pages.length);
  if (!r) return out;

  const report = mayView(me, 'ledgerReport'), master = mayView(me, 'ledgers'), stock = mayView(me, 'stockSummary'), items = mayView(me, 'items');
  add('ledgers', 'Ledgers', r.ledgers.map(l => {
    const edit: SearchTarget = { path: '/finance/masters/ledgers', query: { open: l.ledgerId } };
    return {
      key: 'L' + l.ledgerId, tile: 'L', title: l.name ?? '', sub: join(l.groupName, has(l.alias, words) && l.alias, l.mobile, has(l.gstin, words) && `GSTIN ${l.gstin}`, !l.isActive && 'Inactive'),
      right: l.balance === null ? '' : balText(l.balance), enter: report ? 'Enter: ledger report' : 'Enter: the ledger',
      to: report ? { path: '/finance/reports/ledger', query: { ledger: l.ledgerId } } : edit, edit: master ? edit : undefined,
    };
  }), r.ledgers.length, r.ledgers[0]?.total ?? 0);
  add('items', 'Items', r.items.map(i => {
    const edit: SearchTarget = { path: '/finance/masters/items', query: { id: i.itemId } };
    return {
      key: 'I' + i.itemId, tile: 'I', title: i.name ?? '', sub: join(i.groupName, i.code && `code ${i.code}`, has(i.barcode, words) && `barcode ${i.barcode}`, !i.isActive && 'Inactive'),
      right: i.stock === null ? '' : `${qty(i.stock)} ${i.unit ?? ''}`.trim(), enter: stock ? 'Enter: stock ledger' : 'Enter: the item',
      to: stock ? { path: '/finance/reports/stock-summary', query: { item: i.itemId } } : edit, edit: items ? edit : undefined,
    };
  }), r.items.length, r.items[0]?.total ?? 0);
  add('serials', 'Serial numbers', r.serials.map(s => ({
    key: `S${s.itemId}/${s.serialNo}`, tile: 'S', title: s.serialNo, sub: s.itemName ?? '', right: STATE[s.state] ?? STATE[0], rightSub: s.whereName ?? '',
    to: { path: '/finance/reports/serials', query: { item: s.itemId, serial: s.serialNo } },
  })), r.serials.length, r.serials[0]?.total ?? 0);
  const of = (byAmount: boolean) => r.vouchers.filter(v => v.byAmount === byAmount);
  const sum = of(true), text = of(false);
  add('amount', `Vouchers of ${money(r.amount ?? 0)}`, sum.map(v => voucherRow(v, me, words)), sum.length, sum[0]?.total ?? 0, true);
  add('vouchers', r.amount ? 'Number or reference' : 'Vouchers', text.map(v => voucherRow(v, me, words)), text.length, text[0]?.total ?? 0, true);
  return out;
}

/** The next rows of one kind behind the ones shown. */
export function withMore(r: SearchResult, next: SearchResult): SearchResult {
  const more = <T>(a: T[], b: T[], key: (x: T) => unknown): T[] => { const had = new Set(a.map(key)); return [...a, ...b.filter(x => !had.has(key(x)))]; };
  return {
    amount: r.amount, ledgers: more(r.ledgers, next.ledgers, x => x.ledgerId), items: more(r.items, next.items, x => x.itemId),
    serials: more(r.serials, next.serials, x => `${x.itemId}/${x.serialNo}`), vouchers: more(r.vouchers, next.vouchers, x => x.voucherId),
  };
}
export function shownOf(r: SearchResult, kind: SearchKind): number {
  return kind === 'amount' || kind === 'vouchers' ? r.vouchers.filter(v => v.byAmount === (kind === 'amount')).length : r[kind].length;
}

// ── opened lately: kept in this browser, apart for each person and tenant ─────

const KEPT = 8;
interface Kept extends SearchRow { at?: number; }
const keyOf = (tenant: number | null, user: number): string => `ez.finance.found.${tenant ?? 0}.${user}`;
function readAll(tenant: number | null, user: number): Kept[] {
  try { const v = JSON.parse(localStorage.getItem(keyOf(tenant, user)) ?? '[]'); return Array.isArray(v) ? v.filter(x => x?.key && typeof x.to?.path === 'string' && x.to.path.startsWith('/finance/')) : []; } catch { return []; }
}
/** Vouchers and serial numbers only in the branch they were opened in. */
export function readLately(tenant: number | null, user: number, branch: number | null): SearchRow[] {
  return readAll(tenant, user).filter(k => !k.at || k.at === branch).slice(0, KEPT);
}
/** Without balance, stock or amount: these would be old the next day. */
export function keepLately(row: SearchRow, tenant: number | null, user: number, branch: number | null): void {
  const mine = row.tile === 'V' || row.tile === 'S';
  const k: Kept = { key: row.key, tile: row.tile, title: row.title, sub: row.sub, enter: row.enter, to: row.to, edit: row.edit, at: mine ? branch ?? 0 : undefined };
  try { localStorage.setItem(keyOf(tenant, user), JSON.stringify([k, ...readAll(tenant, user).filter(x => x.key !== k.key)].slice(0, KEPT * 3))); } catch { /* private mode */ }
}
