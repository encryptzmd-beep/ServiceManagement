import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { FinanceGroupVouchersComponent, groupTree } from './finance-group-vouchers-component';

const row = (rowNo: number, voucherId: number, voucherTypeId: number, voucherNo: string, ledgerName: string, debit: number, credit: number, balance: number) =>
  ({ rowNo, postDate: '2026-12-21T00:00:00', voucherId, voucherTypeId, voucherTypeName: voucherTypeId === 3 ? 'Receipt' : 'Journal', voucherNo, ledgerId: 39, ledgerName, against: 'Sales', debit, credit, balance, narration: null });
const GV = {
  groupId: 27, groupName: 'Sundry Debtors', branchName: 'Koratty', from: '2026-12-01T00:00:00', to: '2026-12-31T00:00:00',
  opening: 58000, debit: 62500, credit: 15000, closing: 105500, rows: 3, hasMore: false,
  items: [row(1, 70, 3, 'RV/0001', 'Mary Thomas Clinic', 0, 15000, 43000), row(2, 71, 5, 'JV/0004', 'Mary Thomas Clinic', 40000, 0, 83000), row(3, 72, 5, 'JV/0005', 'ABC HOSPITAL', 22500, 0, 105500)],
};

describe('FinanceGroupVouchersComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  const all = { view: true, create: true, edit: true, delete: true };
  let api: any;
  const create = async (query = '?g=27', rights: any = { accounts: { view: true }, receipt: all, journal: all }) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, ...rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceGroupVouchersComponent],
      providers: [provideRouter([{ path: '**', component: FinanceGroupVouchersComponent }]), { provide: FinanceService, useValue: api }],
    });
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/finance/reports/accounts/group-vouchers' + query);
    const fixture = TestBed.createComponent(FinanceGroupVouchersComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise(r => setTimeout(r));
    fixture.detectChanges();
    return { fixture, router, c: fixture.componentInstance, text: () => (fixture.nativeElement as HTMLElement).textContent! };
  };
  const key = (k: string, extra: KeyboardEventInit = {}) => { const e = new KeyboardEvent('keydown', { key: k, cancelable: true, bubbles: true, ...extra }); document.dispatchEvent(e); return e; };
  const grp = (groupId: number, name: string, parentGroupId: number | null) => ({ groupId, name, parentGroupId, ledgerKind: 0, nature: 1, isActive: true, sortOrder: 0, affectsGrossProfit: false, isSystem: false, ledgerCount: 0 });

  beforeEach(() => { api = { groupVouchers: vi.fn(() => ok(GV)), getGroups: vi.fn(() => ok([grp(3, 'Current Assets', null), grp(27, 'Sundry Debtors', 3)])) }; });

  it('the picker lists the groups in tree order', () => {
    expect(groupTree([grp(27, 'Sundry Debtors', 3), grp(3, 'Current Assets', null)])).toEqual([{ id: 3, name: 'Current Assets', depth: 0 }, { id: 27, name: 'Sundry Debtors', depth: 1 }]);
  });

  it('this month by default: the opening, every entry with the running balance, the total', async () => {
    const { text } = await create();
    const q = api.groupVouchers.mock.calls[0][0];
    expect(q.groupId).toBe(27);
    expect(q.from).toMatch(/-01$/);
    const t = text();
    expect(t).toContain('Opening balance');
    expect(t).toContain('58,000.00 Dr');
    expect(t).toContain('JV/0005');
    expect(t).toContain('1,05,500.00 Dr');
  });

  it('Enter opens the voucher with the way back; F6 makes a receipt', async () => {
    const { c, router } = await create();
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    c.cursor.set(1);
    key('Enter');
    const [path, extras] = nav.mock.calls.find(x => String(x[0]?.[0]).startsWith('/finance/vouchers'))!;
    expect(path).toEqual(['/finance/vouchers/journal']);
    expect(extras!.queryParams).toMatchObject({ open: 71 });
    expect(String(extras!.queryParams!['backName'])).toContain('Group Vouchers · Sundry Debtors');
    nav.mockClear();
    expect(key('F6').defaultPrevented).toBe(true);
    expect(nav.mock.calls.find(x => String(x[0]?.[0]).startsWith('/finance/vouchers'))![0]).toEqual(['/finance/vouchers/receipt']);
  });

  it('without a group nothing is asked; without View on Accounts the page says so', async () => {
    const a = await create('');
    expect(api.groupVouchers).not.toHaveBeenCalled();
    expect(a.text()).toContain('Choose a group');
    const b = await create('?g=27', { accounts: { view: false } });
    expect(b.text()).toContain('You do not have View on Finance › Accounts');
  });
});
