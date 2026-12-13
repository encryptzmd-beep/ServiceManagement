import { AccessMenu, NOT_IN_PLAN_NOTE, grantAllMenus, grantableMenus, hasAnyPermission, menuInPlan, noPermissions, setMenusPermission, withPermission } from './company-access';

describe('role permissions', () => {
  it('turns View on with any other permission', () => {
    expect(withPermission(undefined, 'canDelete', true)).toEqual({ canView: true, canCreate: false, canEdit: false, canDelete: true });
  });

  it('clears everything when View is taken away', () => {
    const full = { canView: true, canCreate: true, canEdit: true, canDelete: true };
    expect(withPermission(full, 'canView', false)).toEqual(noPermissions());
  });

  it('keeps View when another permission is taken away', () => {
    const p = { canView: true, canCreate: true, canEdit: false, canDelete: false };
    expect(withPermission(p, 'canCreate', false)).toEqual({ ...noPermissions(), canView: true });
  });

  it('knows an empty row', () => {
    expect(hasAnyPermission(noPermissions())).toBe(false);
    expect(hasAnyPermission(undefined)).toBe(false);
    expect(hasAnyPermission({ ...noPermissions(), canView: true })).toBe(true);
  });
});

describe('menus outside the plan', () => {
  const menus: AccessMenu[] = [
    { menuId: 1, menuName: 'Invoices', groupName: '', inPlan: true },
    { menuId: 2, menuName: 'Reports', groupName: '', inPlan: false },
    { menuId: 3, menuName: 'Old API row', groupName: '' },
  ];

  it('out-of-plan menu is greyed and cannot be ticked', () => {
    expect(menuInPlan(menus[0])).toBe(true);
    expect(menuInPlan(menus[1])).toBe(false);
    expect(menuInPlan(menus[2])).toBe(true);   // a database without MainDB 66 sends no flag
    expect(NOT_IN_PLAN_NOTE).toBe('Not in your plan');
  });

  it('a column tick or full access leaves the stored rights of an out-of-plan menu unchanged', () => {
    const stored = { canView: true, canCreate: false, canEdit: false, canDelete: false };
    const perms = { 2: stored };
    const next = setMenusPermission(perms, menus, 'canEdit', true);
    expect(next[1]).toEqual({ canView: true, canCreate: false, canEdit: true, canDelete: false });
    expect(next[2]).toBe(stored);
    expect(next[3]?.canEdit).toBe(true);
    const full = grantAllMenus(perms, menus, true);
    expect(full[2]).toBe(stored);
    expect(full[1]).toEqual({ canView: true, canCreate: true, canEdit: true, canDelete: true });
  });

  it('a role is not asked for rights in a menu it cannot have', () => {
    expect(grantableMenus(menus).map(m => m.menuId)).toEqual([1, 3]);
  });
});
