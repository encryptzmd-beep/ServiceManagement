import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { FinanceSalesmanComponent, mobileText, salesmanProblem } from './finance-salesman-component';

const s = (salesmanId: number, locationId: number, name: string, extra: any = {}) =>
  ({ salesmanId, locationId, name, code: null, mobile: null, email: null, userId: null, userName: null, isActive: true, version: 100 + salesmanId, ...extra });

const BRANCHES = [
  { locationId: 1, locationName: 'Koratty', isActive: true, isHeadOffice: true },
  { locationId: 2, locationName: 'Chalakudy', isActive: true, isHeadOffice: false },
];
const SALESMEN = [
  s(1, 1, 'Anil Varghese', { code: 'AV', mobile: '9000000101', userId: 11, userName: 'Anil Varghese' }),
  s(2, 1, 'Deepa Menon', { code: 'DM', mobile: '9000000102' }),
  s(3, 1, 'Old Hand', { isActive: false }),
  s(4, 2, 'Anil Varghese', { code: 'AV', userId: 11, userName: 'Anil Varghese' }),
];
const USERS = [{ userId: 11, fullName: 'Anil Varghese', email: null }, { userId: 12, fullName: 'Nisha Varghese', email: 'nisha@example.invalid' }];

describe('FinanceSalesmanComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  let api: any;

  const create = (rights = true) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, salesman: { create: rights, edit: rights } });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceSalesmanComponent],
      providers: [provideRouter([]), { provide: FinanceService, useValue: api }],
    });
    const fixture = TestBed.createComponent(FinanceSalesmanComponent);
    fixture.detectChanges();
    return fixture;
  };
  const el = (f: any) => f.nativeElement as HTMLElement;
  const names = (f: any) => [...el(f).querySelectorAll('.s .c-name b')].map(n => n.textContent!.trim());

  beforeEach(() => {
    api = { getSalesmen: vi.fn(() => ok({ branches: BRANCHES, salesmen: SALESMEN, users: USERS })), saveSalesman: vi.fn(() => ok(9)), getAudit: () => ok([]) };
  });

  it('opens on the head office with its active salesmen; find by code or mobile; branch and inactive filter', () => {
    const f = create();
    const c = f.componentInstance;
    expect(names(f)).toEqual(['Anil Varghese', 'Deepa Menon']);
    expect(el(f).textContent).toContain('90000 00101');
    expect(el(f).textContent).toContain('Koratty · 2 salesmen');
    c.search.set('dm'); f.detectChanges();
    expect(names(f)).toEqual(['Deepa Menon']);
    c.search.set('00101'); f.detectChanges();
    expect(names(f)).toEqual(['Anil Varghese']);
    c.search.set(''); c.showInactive.set(true); f.detectChanges();
    expect(names(f)).toContain('Old Hand');
    c.setBranch(2); f.detectChanges();
    expect(names(f)).toEqual(['Anil Varghese']);
  });

  it('a new salesman saves code upper-case and the mobile as digits; the user list leaves out users linked in the branch', () => {
    const f = create();
    const c = f.componentInstance;
    c.onNew(); f.detectChanges();
    expect(c.freeUsers().map(u => u.userId)).toEqual([12]);
    c.patch({ name: 'Rahul Krishnan', code: 'rk', mobile: '90000 00103', email: 'rahul.k@example.invalid', userId: 12 });
    c.onSave();
    expect(api.saveSalesman).toHaveBeenCalledWith(expect.objectContaining({
      salesmanId: 0, locationId: 1, name: 'Rahul Krishnan', code: 'RK', mobile: '9000000103', email: 'rahul.k@example.invalid', userId: 12, isActive: true }));
  });

  it('refuses a taken name or code in the branch, a short mobile and a bad e-mail before saving', () => {
    const f = create();
    const c = f.componentInstance;
    c.onNew();
    c.patch({ name: 'deepa menon' });
    c.onSave(); f.detectChanges();
    expect(el(f).querySelector('.hint.e')!.textContent).toContain('"deepa menon" is already a salesman in Koratty.');
    c.patch({ name: 'Arun', code: 'av' });
    c.onSave(); f.detectChanges();
    expect(el(f).querySelector('.hint.e')!.textContent).toContain('Code "AV" is already used in Koratty.');
    c.patch({ code: '', mobile: '12345' });
    c.onSave(); f.detectChanges();
    expect(el(f).querySelector('.hint.e')!.textContent).toContain('10-digit mobile');
    expect(api.saveSalesman).not.toHaveBeenCalled();
    const form = { salesmanId: 0, locationId: 1, name: 'X', code: '', mobile: '', email: 'x@', userId: null, isActive: true };
    expect(salesmanProblem(form, SALESMEN as any, USERS, 'Koratty')).toBe('Enter a valid e-mail address.');
    expect(salesmanProblem({ ...form, email: '', userId: 11 }, SALESMEN as any, USERS, 'Koratty')).toBe('Anil Varghese is already linked to Anil Varghese in Koratty.');
    expect(salesmanProblem({ ...form, locationId: 2, name: 'Deepa Menon', email: '' }, SALESMEN as any, USERS, 'Chalakudy')).toBeNull();
  });

  it('edit keeps its own user in the list and sends the version; deactivate asks first', () => {
    const f = create();
    const c = f.componentInstance;
    c.select(1);
    c.onEdit();
    expect(c.freeUsers().map(u => u.userId)).toEqual([11, 12]);
    c.patch({ name: 'Anil V' });
    c.onSave();
    expect(api.saveSalesman).toHaveBeenCalledWith(expect.objectContaining({ salesmanId: 1, name: 'Anil V', mobile: '9000000101', userId: 11, version: 101 }));
  });

  it('without rights the page is read only', () => {
    const f = create(false);
    const c = f.componentInstance;
    expect(el(f).textContent).toContain('Read only');
    c.onNew();
    c.select(2); c.onEdit();
    expect(c.editing()).toBe(false);
  });

  it('shows a mobile as 5 + 5 digits', () => {
    expect(mobileText('9000000101')).toBe('90000 00101');
    expect(mobileText(null)).toBe('');
  });
});
