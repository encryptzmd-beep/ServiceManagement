import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { FinanceItemGroupsComponent } from './finance-item-groups-component';

const g = (itemGroupId: number, parentId: number | null, name: string, change: object = {}) =>
  ({ itemGroupId, parentId, parentName: parentId ? 'Air Conditioners' : null, name, isActive: true, itemCount: 0, totalCount: 0, categoryLevel: 0, version: 5, ...change });
const TREE = {
  primaryCount: 3,
  groups: [g(1, null, 'Air Conditioners', { categoryLevel: 1, itemCount: 2, totalCount: 26 }), g(2, 1, 'Split', { categoryLevel: 2, itemCount: 18, totalCount: 18 }),
    g(3, 1, 'Cassette', { itemCount: 6, totalCount: 6 }), g(4, null, 'Old stock', { isActive: false })],
};

describe('FinanceItemGroupsComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  let api: any;
  let dialog: any;
  let toasts: any;

  const create = (rights = { create: true, edit: true }) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, itemGroups: rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceItemGroupsComponent],
      providers: [provideRouter([]), { provide: FinanceService, useValue: api }, { provide: DialogService, useValue: dialog }, { provide: ToastService, useValue: toasts }],
    });
    const fixture = TestBed.createComponent(FinanceItemGroupsComponent);
    fixture.detectChanges();
    return fixture;
  };
  const el = (f: any) => f.nativeElement as HTMLElement;
  const names = (f: any) => [...el(f).querySelectorAll('.r:not(.primary) .c-name')].map(n => n.textContent!.replace(/\s+/g, ' ').trim());

  beforeEach(() => {
    dialog = { confirm: vi.fn(async () => true) };
    toasts = { flash: vi.fn() };
    api = { itemGroupTree: vi.fn(() => ok(TREE)), getAudit: () => ok([]), itemGroupUpdate: vi.fn(() => ok(2)) };
  });

  it('shows the tree with counts and the category tags; inactive groups only when asked', () => {
    const f = create();
    expect(names(f).map(n => n.replace(/\s/g, ''))).toEqual(['AirConditionersCategory', 'Cassette', 'SplitSub-category']);
    expect(el(f).querySelector('.r.primary')!.textContent).toContain('3');
    expect(el(f).textContent).toContain('4 groups · 29 items');
    f.componentInstance.showInactive.set(true);
    f.detectChanges();
    expect(names(f)).toContain('Old stock');
  });

  it('renaming a category group says the product category is renamed too, and saves with the version', () => {
    const f = create();
    const c = f.componentInstance;
    c.select(2);
    c.onEdit();
    c.patch({ name: 'Split AC' });
    f.detectChanges();
    expect(el(f).querySelector('.note')!.textContent).toContain('renames the sub-category "Split" to "Split AC"');
    c.onSave();
    expect(api.itemGroupUpdate).toHaveBeenCalledWith({ itemGroupId: 2, name: 'Split AC', parentId: 1, isActive: true, version: 5 });
  });

  it('refuses a loop, a taken name and a deactivate with items before asking the API', async () => {
    const f = create();
    const c = f.componentInstance;
    c.select(1);
    c.onEdit();
    expect(c.parents().map(t => t.group.itemGroupId)).not.toContain(2);   // its own sub-group is not offered
    c.patch({ name: 'cassette' });
    c.onSave();
    expect(c.formError()).toBe('"Cassette" is already an item group.');
    c.onDiscard();
    await c.onCancelDoc();
    expect(toasts.flash).toHaveBeenCalledWith('Air Conditioners still has 26 active items. Move them to another group, or deactivate them, first.', 'error');
    expect(api.itemGroupUpdate).not.toHaveBeenCalled();
  });

  it('Enter opens the items of the group; read only without rights', () => {
    const f = create({ create: false, edit: false } as any);
    const router = TestBed.inject(Router);
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    f.componentInstance.select(3);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(nav).toHaveBeenCalledWith(['/finance/masters/items'], { queryParams: { group: 3 } });
    expect(f.componentInstance.canNew()).toBe(false);
    f.detectChanges();
    expect(el(f).textContent).toContain('Read only');
  });
});
