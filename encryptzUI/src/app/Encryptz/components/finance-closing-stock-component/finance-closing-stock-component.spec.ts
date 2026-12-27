import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { FinanceClosingStockComponent, closingStockProblem, stockAmount, stockDifference, yearEnd } from './finance-closing-stock-component';

const PAGE = {
  branchName: 'Koratty', booksStart: '2026-04-01T00:00:00', lockedUpTo: null as string | null, openingStock: 202600, openingStockValue: 202600, hasStock: true, updating: 0, showValue: true,
  entries: [
    { closingStockId: 2, asOn: '2026-12-31T00:00:00', amount: 1081953.67, note: 'Counted by the store', stockValue: 1081953.67, userName: 'Nisha Varghese', at: '2026-12-27T10:00:00', version: 12 },
    { closingStockId: 1, asOn: '2026-09-30T00:00:00', amount: 500000, note: null, stockValue: 512000, userName: 'Nisha Varghese', at: '2026-10-02T10:00:00', version: 11 },
  ],
};

describe('closing stock rules', () => {
  const f = (o: any = {}) => ({ closingStockId: 0, asOn: '2026-11-30', amount: '1,000', note: '', version: null, ...o });

  it('reads amounts with commas, the year end and the difference', () => {
    expect(stockAmount('10,81,953.67')).toBe(1081953.67);
    expect(stockAmount('0')).toBe(0);
    for (const bad of ['', '-5', '1.234', 'abc']) expect(stockAmount(bad)).toBeNull();
    expect(yearEnd('2026-12-27')).toBe('2027-03-31');
    expect(yearEnd('2027-03-31')).toBe('2027-03-31');
    expect(stockDifference(500000, 512000)).toBe('−12,000.00');
    expect(stockDifference(512000, 500000)).toBe('+12,000.00');
    expect(stockDifference(5, 5)).toBe('—');
  });

  it('says what is wrong before saving', () => {
    const p = (o: any, page: any = PAGE) => closingStockProblem(f(o), page, '2026-12-27');
    expect(p({})).toBeNull();
    expect(p({ amount: '0' })).toBeNull();
    expect(p({ asOn: '' })).toBe('Enter the date.');
    expect(p({ asOn: '2026-03-31' })).toContain('The books start on 01-04-2026');
    expect(p({ asOn: '2027-04-01' })).toContain('after this financial year');
    expect(p({ asOn: '2026-12-31' })).toContain('already entered');
    expect(p({ asOn: '2026-12-31', closingStockId: 2 })).toBeNull();
    expect(p({ asOn: '2026-10-31' }, { ...PAGE, lockedUpTo: '2026-10-31T00:00:00' })).toContain('locked up to 31-10-2026');
    expect(p({ amount: '' })).toContain('Enter the closing stock value');
    expect(p({ amount: '-1' })).toContain('at most two decimals');
  });
});

describe('FinanceClosingStockComponent', () => {
  const ok = (data: any, message = '') => of({ success: true, message, data });
  const ALL = { view: true, create: true, edit: true, delete: true };
  let api: any, asked: any;

  const create = async (query = '', rights: any = ALL) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, closingStock: rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceClosingStockComponent],
      providers: [provideRouter([{ path: '**', component: FinanceClosingStockComponent }]), { provide: FinanceService, useValue: api }, { provide: DialogService, useValue: { confirm: asked } }],
    });
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/finance/inventory/closing-stock' + query);
    const fixture = TestBed.createComponent(FinanceClosingStockComponent);
    fixture.detectChanges();
    return { fixture, router, c: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
  };

  beforeEach(() => {
    asked = vi.fn(async () => true);
    api = { closingStock: vi.fn(() => ok(PAGE)), closingStockValue: vi.fn(() => ok({ stockValue: 1081953.67, notBilled: 135, updating: 0 })),
            saveClosingStock: vi.fn(() => ok(3)), deleteClosingStock: vi.fn(() => ok(2)), getAudit: vi.fn(() => ok([])) };
  });

  it('lists the entries newest first with the Stock Summary beside them, and the opening', async () => {
    const { el } = await create();
    const rows = [...el.querySelectorAll('.s')].map(r => r.textContent!.replace(/\s+/g, ' ').trim());
    expect(rows.length).toBe(3);
    expect(rows[0]).toContain('31-12-2026');
    expect(rows[0]).toContain('—');
    expect(rows[1]).toContain('−12,000.00');
    expect(rows[2]).toMatch(/01-04-2026 Opening ?2,02,600.00/);
    expect(el.querySelector('.s.sel')!.textContent).toContain('31-12-2026');
  });

  it('without the stock value right the two columns are away and the value is not asked for', async () => {
    api.closingStock = () => ok({ ...PAGE, showValue: false, openingStockValue: null, entries: PAGE.entries.map(e => ({ ...e, stockValue: null })) });
    const { c, el, fixture } = await create();
    expect(el.querySelector('.head')!.textContent).not.toContain('Stock Summary');
    c.onNew(); fixture.detectChanges();
    expect(api.closingStockValue).not.toHaveBeenCalled();
    expect(el.querySelector('.vn')).toBeNull();
  });

  it('Use this value fills the box; Save sends the number', async () => {
    const { c, el, fixture } = await create();
    c.onNew();
    c.patch({ asOn: '2026-11-30' }); fixture.detectChanges();
    expect(api.closingStockValue).toHaveBeenLastCalledWith('2026-11-30');
    expect(el.querySelector('.vn')!.textContent).toContain('135.00 of goods received');
    (el.querySelector('.vn .lnk') as HTMLButtonElement).click();
    expect(c.form()!.amount).toBe('10,81,953.67');
    c.onSave();
    expect(api.saveClosingStock).toHaveBeenCalledWith({ closingStockId: 0, asOn: '2026-11-30', amount: 1081953.67, note: '', version: null });
    expect(c.editing()).toBe(false);
  });

  it('a refusal from the server stays on the form', async () => {
    api.saveClosingStock = () => of({ success: false, message: 'This closing stock was changed by someone else. Open it again.', data: 0 });
    const { c } = await create();
    c.onEdit();
    expect(c.form()!.amount).toBe('10,81,953.67');
    c.onSave();
    expect(c.formError()).toContain('changed by someone else');
    expect(c.editing()).toBe(true);
  });

  it('deletes after asking, with the version', async () => {
    const { c } = await create();
    await c.onDelete();
    expect(asked.mock.calls[0][0]).toContain('31-12-2026');
    expect(api.deleteClosingStock).toHaveBeenCalledWith(2, 12);
    asked.mockResolvedValue(false);
    await c.onDelete();
    expect(api.deleteClosingStock).toHaveBeenCalledTimes(1);
  });

  it('a locked entry cannot be changed or deleted; rights hide the buttons', async () => {
    api.closingStock = () => ok({ ...PAGE, lockedUpTo: '2026-12-31T00:00:00' });
    let { c, el } = await create();
    expect([c.canEdit(), c.canDelete(), c.canNew()]).toEqual([false, false, true]);
    expect(el.textContent).toContain('Locked up to 31-12-2026');
    ({ c, el } = await create('', { view: true }));
    expect([c.canEdit(), c.canDelete(), c.canNew()]).toEqual([false, false, false]);
    expect(el.textContent).toContain('Read only');
  });

  it('opened from a report: selects the date, or starts a new one; Back returns there', async () => {
    const back = encodeURIComponent('/finance/reports/profit-loss?at=stock-closing');
    let { c, router } = await create(`?on=2026-09-30&back=${back}&backName=Profit`);
    expect(c.selectedId()).toBe(1);
    const nav = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
    await c.goBack();
    expect(nav).toHaveBeenCalledWith('/finance/reports/profit-loss?at=stock-closing');
    ({ c } = await create('?on=2026-11-30&new=1'));
    expect(c.form()!.asOn).toBe('2026-11-30');
    ({ c } = await create('?on=2026-12-31&new=1'));                                  // already entered: opens it
    expect([c.editing(), c.selectedId()]).toEqual([false, 2]);
  });
});
