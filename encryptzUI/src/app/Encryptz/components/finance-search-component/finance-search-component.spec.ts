import { TestBed } from '@angular/core/testing';
import { of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import { AuthService } from '../../Auth/auth-service';
import { SearchResult, SearchVoucher } from '../../Models/SearchModels';
import { FinanceService } from '../../Services/finance-service';
import { FINANCE_MENU } from '../finance-shell-component/finance-menu';
import { FinanceSearchComponent } from './finance-search-component';
import { findPages, groupsOf, keepLately, marked, readLately, withMore } from './search-rules';

const view = { view: true, create: false, edit: false };
const me: any = { userId: 5, isOwner: false, enabled: true, ledgerReport: view, ledgers: view, stockSummary: view, items: view, serialTracking: view, receipt: view, salesInvoice: view, purchase: view, physicalStock: view, salesReturn: view };
const voucher = (id: number, over: Partial<SearchVoucher> = {}): SearchVoucher => ({
  byAmount: false, voucherId: id, voucherTypeId: 3, typeName: 'Receipt', withItems: false, voucherNo: `RV/000${id}`, voucherDate: '2026-12-24', amount: 60000, status: 1, name: 'Mary Thomas Clinic', partyRefNo: null, reference: null, chequeNo: null, total: 1, ...over,
});
const empty: SearchResult = { amount: null, ledgers: [], items: [], serials: [], vouchers: [] };
const mary: SearchResult = {
  ...empty, ledgers: [{ ledgerId: 39, name: 'Mary Thomas Clinic', groupName: 'Sundry Debtors', alias: null, gstin: null, mobile: '98470 00123', isActive: true, balance: 93036, total: 1 }],
  vouchers: [voucher(1, { total: 7 }), voucher(2, { total: 7, status: 3 })],
};

describe('search rules', () => {
  beforeEach(() => localStorage.clear());

  it('marks the typed words, longest first, and takes signs as they are', () => {
    expect(marked('Mary Thomas', 'mary')).toEqual([{ t: 'Mary', hit: true }, { t: ' Thomas', hit: false }]);
    expect(marked('Mary Thomas Clinic', 'clinic mary').filter(p => p.hit).map(p => p.t)).toEqual(['Mary', 'Clinic']);
    expect(marked('A (B) C', '(b)').find(p => p.hit)!.t).toBe('(B)');
    expect(marked('Rent', '')).toEqual([{ t: 'Rent', hit: false }]);
  });

  it('finds pages by name or group, the ones that begin with the word first', () => {
    const found = findPages(FINANCE_MENU, 'led', () => true).map(p => p.item.label);
    expect(found[0]).toMatch(/^Led/);
    expect(findPages(FINANCE_MENU, 'led', () => false)).toEqual([]);
    const from = (w: string) => findPages(FINANCE_MENU, w, () => true, true).map(p => p.item.label);
    expect(from('mary')).toEqual([]); expect(from('summary')).toContain('Stock Summary'); expect(from('gstr-1')).toContain('GSTR-1'); expect(from('3b')).toContain('GSTR-3B');
    expect(findPages(FINANCE_MENU, ' ', () => true)).toEqual([]);
  });

  it('puts what was found in groups, each row with its page', () => {
    const r: SearchResult = {
      ...mary, items: [{ itemId: 9, name: 'Samsung S26', groupName: null, code: 'SM-S26', barcode: null, isActive: false, unit: 'NOS', stock: 5, total: 1 }],
      serials: [{ itemId: 9, itemName: 'Samsung S26', serialNo: 'S26-1', state: 1, whereName: 'Main godown', total: 1 }],
    };
    const g = groupsOf(r, [], false, me, 'mary');
    expect(g.map(x => [x.label, x.count, x.more])).toEqual([['Ledgers', '1', false], ['Items', '1', false], ['Serial numbers', '1', false], ['Vouchers', 'newest 2 of 7', true]]);
    expect(g[0].rows[0]).toMatchObject({ sub: 'Sundry Debtors · 98470 00123', right: '93,036.00 Dr', to: { path: '/finance/reports/ledger', query: { ledger: 39 } }, edit: { path: '/finance/masters/ledgers', query: { open: 39 } } });
    expect(g[1].rows[0]).toMatchObject({ sub: 'code SM-S26 · Inactive', right: '5 NOS', to: { path: '/finance/reports/stock-summary', query: { item: 9 } }, edit: { path: '/finance/masters/items', query: { id: 9 } } });
    expect(g[2].rows[0]).toMatchObject({ right: 'In stock', rightSub: 'Main godown', to: { path: '/finance/reports/serials', query: { item: 9, serial: 'S26-1' } } });
    expect(g[3].rows[1]).toMatchObject({ right: '60,000.00', rightSub: '24-12-2026 · Cancelled', to: { path: '/finance/vouchers/receipt', query: { open: 2 } } });
  });

  it('says why a voucher was found, and opens returns and stock counts on their own pages', () => {
    const v = [voucher(1, { voucherTypeId: 2, typeName: 'Purchase', partyRefNo: 'KES/15000' }), voucher(2, { chequeNo: '150001' }), voucher(3, { voucherTypeId: 7, withItems: true }), voucher(4, { voucherTypeId: 14, amount: 0 }), voucher(5, { byAmount: true, amount: 15000 })];
    const g = groupsOf({ ...empty, amount: 15000, vouchers: v }, [], false, me, '15000');
    expect(g.map(x => x.label)).toEqual(['Vouchers of 15,000.00', 'Number or reference']);
    expect(g[1].rows[0].sub).toBe('Purchase · Mary Thomas Clinic · bill KES/15000');
    expect(g[1].rows[1].sub).toContain('cheque 150001');
    expect(g[1].rows[2].to.path).toBe('/finance/vouchers/sales-return');
    expect(g[1].rows[3]).toMatchObject({ right: '', to: { path: '/finance/inventory/physical-stock', query: { voucher: 4 } } });
  });

  it('without the report the ledger itself opens; a count above 1,000 is not told exactly', () => {
    const g = groupsOf({ ...mary, ledgers: [{ ...mary.ledgers[0], balance: null }], vouchers: [voucher(1, { total: 1400 })] }, [], false, { ...me, ledgerReport: undefined }, 'mary');
    expect(g[0].rows[0]).toMatchObject({ right: '', enter: 'Enter: the ledger', to: { path: '/finance/masters/ledgers' } });
    expect(g[1].count).toBe('newest 1 of 1000+');
  });

  it('Show more adds behind and never twice', () => {
    expect(withMore(mary, { ...empty, vouchers: [voucher(2), voucher(3)] }).vouchers.map(v => v.voucherId)).toEqual([1, 2, 3]);
  });

  it('keeps what was opened per person, tenant and, for vouchers, branch; without amounts', () => {
    const [l, , ] = groupsOf(mary, [], false, me, 'mary'), rows = groupsOf(mary, [], false, me, 'mary')[1].rows;
    keepLately(l.rows[0], 7, 5, 1); keepLately(rows[0], 7, 5, 1); keepLately(l.rows[0], 7, 5, 1);
    expect(readLately(7, 5, 1).map(r => r.key)).toEqual(['L39', 'V1']);
    expect(readLately(7, 5, 2).map(r => r.key)).toEqual(['L39']);
    expect(readLately(7, 6, 1)).toEqual([]); expect(readLately(8, 5, 1)).toEqual([]);
    expect(readLately(7, 5, 1)[0].right).toBeUndefined();
    localStorage.setItem('ez.finance.found.7.5', '{broken'); expect(readLately(7, 5, 1)).toEqual([]);
  });
});

describe('FinanceSearchComponent', () => {
  let search: ReturnType<typeof vi.fn>;
  const create = () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [FinanceSearchComponent], providers: [{ provide: FinanceService, useValue: { search } },
      { provide: AuthService, useValue: { selectedLocationName: () => 'Koratty', selectedCompanyId: () => 7, selectedLocationId: () => 1 } }] });
    const f = TestBed.createComponent(FinanceSearchComponent);
    f.componentRef.setInput('me', me);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement, went: any[] = [], closed = vi.fn();
    f.componentInstance.go.subscribe(t => went.push(t)); f.componentInstance.closed.subscribe(closed);
    const type = (s: string, wait = true) => { f.componentInstance.onType(s); if (wait) vi.advanceTimersByTime(300); f.detectChanges(); };
    const key = (k: string, more: KeyboardEventInit = {}) => { const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...more }); el.querySelector('input')!.dispatchEvent(e); f.detectChanges(); return e; };
    return { f, el, went, closed, type, key, on: () => el.querySelector('.o.on')?.textContent ?? '' };
  };
  beforeEach(() => { localStorage.clear(); vi.useFakeTimers(); search = vi.fn(() => of({ success: true, message: '', data: mary })); });
  afterEach(() => vi.useRealTimers());

  it('asks from two letters and only after the typing stops', () => {
    const { el, type } = create();
    expect(el.textContent).toContain('Type at least 2 letters');
    type('m'); expect(search).not.toHaveBeenCalled();
    type('ma', false); type('mar', false); type('mary', false);
    expect(el.textContent).toContain('Searching…'); expect(search).not.toHaveBeenCalled();
    type('mary '); expect(search).toHaveBeenCalledTimes(1); expect(search).toHaveBeenCalledWith('mary');
    expect(el.querySelector('mark')!.textContent).toBe('Mary'); expect(el.textContent).toContain('Koratty');
  });

  it('↑ ↓ walk through everything, Enter opens, Ctrl+Enter opens the ledger itself', () => {
    const { type, key, on, went } = create(); type('mary');
    expect(on()).toContain('93,036.00 Dr');
    key('Enter'); expect(went[0]).toEqual({ path: '/finance/reports/ledger', query: { ledger: 39 } });
    key('Enter', { ctrlKey: true }); expect(went[1]).toEqual({ path: '/finance/masters/ledgers', query: { open: 39 } });
    key('ArrowDown'); key('Enter'); expect(went[2].query).toEqual({ open: 1 });
    key('ArrowUp'); key('ArrowUp'); expect(on()).toContain('Show more');
  });

  it('Show more brings the next ones of that kind, by key', () => {
    const { el, type, key, on } = create(); type('mary');
    search.mockReturnValue(of({ success: true, message: '', data: { ...empty, vouchers: [3, 4, 5, 6, 7].map(i => voucher(i, { total: 7 })) } }));
    key('ArrowUp'); key('Enter');
    expect(search).toHaveBeenLastCalledWith('mary', 'vouchers', 2);
    expect(el.querySelectorAll('.o').length).toBe(8); expect(on()).toContain('RV/0003'); expect(el.textContent).not.toContain('Show more');
  });

  it('Enter before the answer opens the first thing found (a barcode reader)', () => {
    const answer = new Subject<any>(); search = vi.fn(() => answer);
    const { type, key, went } = create(); type('mary'); key('Enter'); expect(went).toEqual([]);
    answer.next({ success: true, data: mary }); expect(went.length).toBe(1);
  });

  it('an answer to older words is thrown away', () => {
    const first = new Subject<any>(); search = vi.fn(() => first);
    const { f, type } = create(); type('mary'); search.mockReturnValue(of({ success: true, data: empty })); type('zqx');
    first.next({ success: true, data: mary }); f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Nothing found for "zqx" in Koratty.');
  });

  it('no key reaches the page behind; Esc closes', () => {
    const { key, closed } = create(), behind = vi.fn(); document.addEventListener('keydown', behind);
    for (const k of ['F8', 'PageUp', 'Tab']) expect(key(k).defaultPrevented).toBe(true);
    expect(key('p', { ctrlKey: true }).defaultPrevented).toBe(true); expect(key('n', { altKey: true }).defaultPrevented).toBe(true);
    expect(key('a', { ctrlKey: true }).defaultPrevented).toBe(false); expect(key('v', { ctrlKey: true }).defaultPrevented).toBe(false); expect(key('x').defaultPrevented).toBe(false);
    key('Escape'); expect(closed).toHaveBeenCalledTimes(1); expect(behind).not.toHaveBeenCalled();
    document.removeEventListener('keydown', behind);
  });

  it('shows what was opened lately before anything is typed', () => {
    const a = create(); a.type('mary'); a.key('Enter');
    const { el, key, went } = create();
    expect(el.textContent).toContain('Opened lately'); expect(el.textContent).not.toContain('93,036.00');
    key('Enter'); expect(went[0].query).toEqual({ ledger: 39 });
  });

  it('tells when the search fails', () => {
    search = vi.fn(() => throwError(() => new Error('x')));
    const { el, type } = create(); type('mary'); expect(el.querySelector('[role=alert]')!.textContent).toContain('Could not search');
  });
});
