import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { FinanceGroupsComponent } from './finance-groups-component';

const g = (groupId: number, name: string, parentGroupId: number | null, nature: number, ledgerKind = 0, systemNo: number | null = null, sortOrder = 0, ledgerCount = 0) =>
  ({ groupId, name, parentGroupId, nature, ledgerKind, systemNo, isSystem: systemNo != null, sortOrder, isActive: true, affectsGrossProfit: false, ledgerCount });

const GROUPS = [
  g(3, 'Current Assets', null, 1, 0, 3, 80), g(4, 'Current Liabilities', null, 2, 0, 4, 30), g(8, 'Indirect Expenses', null, 4, 0, 8, 150),
  g(26, 'Sundry Creditors', 4, 2, 1, 26, 33, 48), g(40, 'Staff Payables', 26, 2, 1, null, 33, 6), g(41, 'Drivers', 40, 2, 1, null, 33),
];

describe('FinanceGroupsComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  let api: any;

  const create = (rights: boolean | { create: boolean; edit: boolean } = true) => {
    const r = typeof rights === 'boolean' ? { create: rights, edit: rights } : rights;
    api.me = () => ok({ userId: 1, isOwner: false, enabled: false, groups: r });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceGroupsComponent],
      providers: [provideRouter([]), { provide: FinanceService, useValue: api }],
    });
    const fixture = TestBed.createComponent(FinanceGroupsComponent);
    fixture.detectChanges();
    return fixture;
  };
  const el = (f: any) => f.nativeElement as HTMLElement;
  const btn = (f: any, name: string) => el(f).querySelector(`[data-tb="${name}"]`) as HTMLButtonElement | null;

  beforeEach(() => {
    api = { getGroups: vi.fn(() => ok(GROUPS)), saveGroup: vi.fn(() => ok(42)), getAudit: () => ok([]) };
  });

  it('opens folded: the first level only; Expand all shows every group, locked or own', () => {
    const f = create();
    const c = f.componentInstance;
    const names = () => [...el(f).querySelectorAll('.n .nm')].map(n => n.textContent!.trim());
    expect(names()).toEqual(['Current Liabilities', 'Current Assets', 'Indirect Expenses']);
    c.expandAll();
    f.detectChanges();
    expect(names()).toEqual(['Current Liabilities', 'Sundry Creditors', 'Staff Payables', 'Drivers', 'Current Assets', 'Indirect Expenses']);
    expect(el(f).querySelectorAll('.n .lock').length).toBe(4);
    expect(el(f).textContent).toContain('4 + 2 own');
    c.collapseAll();
    f.detectChanges();
    expect(names()).toEqual(['Current Liabilities', 'Current Assets', 'Indirect Expenses']);
  });

  it('splits the list by nature, opens one group at a time and filters by nature', () => {
    const f = create();
    const c = f.componentInstance;
    const names = () => [...el(f).querySelectorAll('.n .nm')].map(n => n.textContent!.trim());
    expect([...el(f).querySelectorAll('.nh')].map(n => n.firstChild!.textContent!.trim())).toEqual(['Liabilities', 'Assets', 'Income', 'Expenses']);
    expect([...el(f).querySelectorAll('.sh')].map(n => n.textContent)).toEqual(['Balance Sheet', 'Profit & Loss']);
    c.toggle(4);
    f.detectChanges();
    expect(names()).toEqual(['Current Liabilities', 'Sundry Creditors', 'Current Assets', 'Indirect Expenses']);
    c.setNature(4);
    f.detectChanges();
    expect(names()).toEqual(['Indirect Expenses']);
    c.setNature(0);
    c.search.set('driv');
    f.detectChanges();
    expect(names()).toEqual(['Drivers']);   // a search finds folded groups too
  });

  it('a standard group cannot be edited or deactivated', () => {
    const f = create();
    f.componentInstance.select(26);
    f.detectChanges();
    expect(btn(f, 'edit')!.disabled).toBe(true);
    expect(f.componentInstance.canCancel()).toBe(false);
    expect(el(f).textContent).toContain('cannot be renamed, moved or deactivated');
  });

  it('a new sub-group goes under the selected group and is saved', () => {
    const f = create();
    const c = f.componentInstance;
    c.select(26);
    c.onNew();
    c.setName('  Transporters ');
    f.detectChanges();
    expect(el(f).textContent).toContain('Party (from the parent)');
    c.onSave();
    expect(api.saveGroup).toHaveBeenCalledWith({ groupId: 0, parentGroupId: 26, name: 'Transporters', isActive: true });
  });

  it('an own group moves only under groups of its nature, never under itself', () => {
    const f = create();
    const c = f.componentInstance;
    c.select(40);
    c.onEdit();
    const ids = c.parents().map(n => n.group.groupId);
    expect(ids).toEqual([4, 26]);
  });

  it('Esc leaves the form without saving', () => {
    const f = create();
    const c = f.componentInstance;
    c.select(40);
    c.onEdit();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(c.mode()).toBe('view');
    expect(api.saveGroup).not.toHaveBeenCalled();
  });

  it('is read only for someone with no rights on Finance › Groups', () => {
    const f = create(false);
    expect(btn(f, 'new')!.disabled).toBe(true);
    expect(el(f).textContent).toContain('Read only');
  });

  it('follows the ticks: add only, no change', () => {
    const f = create({ create: true, edit: false });
    const c = f.componentInstance;
    expect(btn(f, 'new')!.disabled).toBe(false);
    expect(c.canEdit()).toBe(false);
    expect(c.canCancel()).toBe(false);
    expect(el(f).textContent).not.toContain('Read only');
  });
});
