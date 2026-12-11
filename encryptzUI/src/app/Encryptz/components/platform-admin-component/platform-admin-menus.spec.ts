import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { firstValueFrom, of } from 'rxjs';
import { AuthService } from '../../Auth/auth-service';
import { PLATFORM_ADMIN_CONTEXT } from '../../Services/platform-admin-context';
import { PlatformService } from '../../Services/platform-service';
import { PlatformConsoleApi } from '../../Platform/platform-api';
import { PlatformStepUpService } from '../../Platform/platform-step-up';
import { PlatformAdminComponent } from './platform-admin-component';

describe('PlatformAdminComponent menus: tier and Give', () => {
  const reports = { menuId: 7, menuName: 'Reports', menuPath: '/reports', icon: 'bar_chart', parentMenuId: null, sortOrder: 3, isActive: true, module: 'Services', roleCount: 1, appModuleId: 1, tierId: 2, effectiveTier: 2 };
  const child = { menuId: 8, menuName: 'Margins', menuPath: '/reports/margins', icon: '', parentMenuId: 7, sortOrder: 1, isActive: true, module: 'Services', roleCount: 1, appModuleId: 1, tierId: 1, effectiveTier: 2 };

  const app = (moduleId: number, moduleKey: string, moduleName: string, appType: string, sortOrder: number, family = '', isActive = true) =>
    ({ moduleId, moduleKey, moduleName, appType, sortOrder, family, isActive, description: '', icon: '', routePath: '', isReleased: true, companyCount: 0 });
  const crmApp = app(3, 'CRM', 'CRM', 'Commercial', 0, 'Sales');
  const opsApp = app(1, 'SERVICE', 'Operations', 'Commercial', 1);
  const walletApp = app(10, 'WALLET', 'Wallet', 'Personal', 1);
  const oldApp = app(4, 'ACCOUNTS', 'Accounts', 'Commercial', 2, '', false);
  const menu = (menuId: number, menuName: string, parentMenuId: number | null, appModuleId: number | null) =>
    ({ ...reports, menuId, menuName, menuPath: menuId + '/x', parentMenuId, appModuleId, tierId: 1, effectiveTier: 1 });
  const treeMenus = [
    reports, child,                                              // Operations: parent (own app) + sub-menu
    menu(9, 'Leads', null, 3),                                   // CRM
    menu(10, 'Company', null, null), menu(11, 'Branches', 10, null),   // General parent and its sub-menu
    menu(12, 'Mixed', null, null), menu(13, 'Mixed CRM', 12, 3), menu(14, 'Mixed General', 12, null),   // a parent over two applications
    menu(15, 'Wallet screen', null, 10),
  ];

  let api: any;
  let capi: any;
  let saved: any[];
  let menuData: any[];
  let ensured: number;
  let granted: number[];

  const create = (choice: string | null = 'all') => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [PlatformAdminComponent],
      providers: [
        { provide: PlatformService, useValue: api },
        { provide: PlatformConsoleApi, useValue: capi },
        { provide: PlatformStepUpService, useValue: { ensure: () => { ensured++; return Promise.resolve(true); }, expired: () => {}, call: async (fn: any) => { ensured++; return firstValueFrom(fn()); } } },
        { provide: PLATFORM_ADMIN_CONTEXT, useValue: { console: true, isPlatformAdmin: () => true, selectedCompanyId: () => 2, canOpen: () => true, can: () => true, retryProvision: () => of() } },
        { provide: AuthService, useValue: { currentUser: () => ({ userId: 5, fullName: 'A', role: 'Admin', isPlatformAdmin: true }), selectedCompanyId: () => 2 } },
      ],
    });
    const fixture = TestBed.createComponent(PlatformAdminComponent);
    fixture.detectChanges();
    fixture.componentInstance.setTab('menus');
    if (choice !== null) fixture.componentInstance.menuApp.set(choice);
    fixture.detectChanges();
    return fixture;
  };
  const text = (f: any) => (f.nativeElement.textContent as string).replace(/\s+/g, ' ');
  const settle = async (f: any) => { await f.whenStable(); f.detectChanges(); };
  const openMenu = (f: any, index: number) => { (f.nativeElement.querySelectorAll('.fx-table tbody tr')[index].querySelector('.fx-action-btn') as HTMLButtonElement).click(); f.detectChanges(); };

  beforeEach(() => {
    saved = []; granted = []; ensured = 0; menuData = [reports, child];
    api = {
      isUnlocked: () => of({ success: true, unlocked: true }),
      getCompanies: () => of({ success: true, message: '', data: [] }),
      getProjects: () => of({ success: true, message: '', data: [] }),
      getMenus: () => of({ success: true, message: '', data: menuData }),
      getApplications: () => of({ success: true, message: '', data: [opsApp, crmApp, walletApp, oldApp] }),
      saveMenu: (m: any) => { saved.push({ ...m }); return of({ success: true, message: 'Menu saved', data: 7 }); },
      lock: () => {},
    };
    capi = {
      menuGrantPreview: () => of({ success: true, message: '', data: { companies: 3 } }),
      grantMenu: (id: number) => { granted.push(id); return of({ success: true, message: 'Given.', data: { companies: 3 } }); },
    };
  });

  it('lists the tier of each menu, and the tier a child takes from its parent', () => {
    const f = create();
    const head = (f.nativeElement.querySelector('.fx-table thead')?.textContent ?? '').replace(/\s+/g, ' ');
    expect(head).toContain('Tier');
    const rows = f.nativeElement.querySelectorAll('.fx-table tbody tr');
    expect(rows[0].querySelector('.pa-menu-tier')?.textContent?.trim()).toBe('Standard');
    expect(rows[1].querySelector('.pa-menu-tier')?.textContent).toContain('Basic');
    expect(rows[1].querySelector('.pa-menu-tier')?.textContent).toContain('Standard');   // effective tier, from the parent
  });

  it('tier select saves TierId', () => {
    const f = create();
    openMenu(f, 0);
    const select = f.nativeElement.querySelector('select[name="menuTier"]') as HTMLSelectElement;
    expect(select).not.toBeNull();
    expect(select.options.length).toBe(4);

    f.componentInstance.saveMenu();                       // untouched: the loaded tier goes back
    expect(saved[0].tierId).toBe(2);

    openMenu(f, 0);                                       // the dialog closed after the save
    f.componentInstance.menuForm!.tierId = 3;
    f.componentInstance.saveMenu();
    expect(saved[1].tierId).toBe(3);
  });

  it('a new menu starts at Basic', () => {
    const f = create();
    f.componentInstance.newMenu();
    expect(f.componentInstance.menuForm!.tierId).toBe(1);
  });

  describe('by application', () => {
    const names = (f: any) => (Array.from(f.nativeElement.querySelectorAll('.fx-table tbody tr td:first-child strong')) as HTMLElement[]).map(e => e.textContent?.trim());
    const items = (f: any) => (Array.from(f.nativeElement.querySelectorAll('.pa-app-item')) as HTMLElement[]).map(e => e.children[0].textContent!.replace(/\s+/g, ' ').trim() + ' ' + e.querySelector('.n')!.textContent!.trim());
    const create2 = (choice: string | null) => { menuData = treeMenus; return create(choice); };

    it('lists All menus, the commercial and personal applications that are active, and General, each with its count', () => {
      const f = create2('all');
      expect(items(f)).toEqual([
        'All menus 9', 'CRMSales family 3', 'Operations 2', 'Wallet 1', 'GeneralNo application 4',
      ]);
      expect(f.nativeElement.querySelector('.pa-app-item.on')?.textContent).toContain('All menus');
    });

    it('shows the menus of the chosen application, with the Module column only in All menus', () => {
      const f = create2('SERVICE');
      expect(names(f)).toEqual(['Reports', 'Margins']);
      expect((f.nativeElement.querySelector('.fx-table thead')?.textContent ?? '')).not.toContain('Module');
      expect(f.nativeElement.querySelector('.fx-table-title')?.textContent).toContain('Operations');
      expect(f.nativeElement.querySelector('.fx-table-count')?.textContent?.trim()).toBe('2 menus');
      f.componentInstance.menuApp.set('all'); f.detectChanges();
      expect((f.nativeElement.querySelector('.fx-table thead')?.textContent ?? '')).toContain('Module');
    });

    it('shows a parent under each application of its sub-menus, with only those sub-menus', () => {
      const f = create2('CRM');
      expect(names(f)).toEqual(['Leads', 'Mixed', 'Mixed CRM']);
      f.componentInstance.menuApp.set('general'); f.detectChanges();
      expect(names(f)).toEqual(['Company', 'Branches', 'Mixed', 'Mixed General']);
    });

    it('starts on the first commercial application', () => {
      const f = create2(null);
      expect(f.componentInstance.menuChoice().app?.moduleKey).toBe('CRM');
      expect(f.nativeElement.querySelector('.pa-app-item.on')?.textContent).toContain('CRM');
    });

    it('chooses by click and keeps the choice in the address', () => {
      const f = create2('all');
      const router = TestBed.inject(Router);
      const nav = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
      (Array.from(f.nativeElement.querySelectorAll('.pa-app-item')) as HTMLButtonElement[]).find(b => b.textContent!.includes('Wallet'))!.click();
      f.detectChanges();
      expect(f.componentInstance.menuChoice().app?.moduleKey).toBe('WALLET');
      expect(nav).toHaveBeenCalled();
      expect(String(nav.mock.calls[0][0])).toContain('app=WALLET');
    });

    it('restores the choice from the address', () => {
      TestBed.resetTestingModule();
      const f = (() => {
        menuData = treeMenus;
        TestBed.configureTestingModule({
          imports: [PlatformAdminComponent],
          providers: [
            { provide: PlatformService, useValue: api }, { provide: PlatformConsoleApi, useValue: capi },
            { provide: PlatformStepUpService, useValue: { ensure: () => Promise.resolve(true), expired: () => {} } },
            { provide: PLATFORM_ADMIN_CONTEXT, useValue: { console: true, isPlatformAdmin: () => true, selectedCompanyId: () => 2, canOpen: () => true, can: () => true, retryProvision: () => of() } },
            { provide: AuthService, useValue: { currentUser: () => ({ userId: 5, fullName: 'A', role: 'Admin', isPlatformAdmin: true }), selectedCompanyId: () => 2 } },
          ],
        });
        vi.spyOn(TestBed.inject(Router), 'url', 'get').mockReturnValue('/platform/admin?section=menus&app=general');
        const fx = TestBed.createComponent(PlatformAdminComponent);
        fx.detectChanges();
        return fx;
      })();
      expect(f.componentInstance.menuChoice().kind).toBe('general');
      expect(f.componentInstance.tab()).toBe('menus');
    });

    describe('search and filters', () => {
      const hidden = { ...menu(16, 'Old Leads', null, 3), isActive: false };
      const pro = { ...menu(17, 'Pipeline', null, 3), tierId: 3, effectiveTier: 3 };
      const crm = () => { menuData = [...treeMenus, hidden, pro]; return create('CRM'); };
      const count = (f: any) => f.nativeElement.querySelector('.fx-table-count')?.textContent?.trim();
      const type = (f: any, sel: string, v: string) => { const el = f.nativeElement.querySelector(sel); el.value = v; el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input')); f.detectChanges(); };

      it('searches the applications by name, key or family and hides empty headings', () => {
        const f = crm();
        type(f, '.pa-app-find', 'sales');                                  // CRM has the family Sales
        expect(items(f)).toEqual(['All menus 11', 'CRMSales family 5', 'GeneralNo application 4']);
        expect(f.nativeElement.textContent).not.toContain('Personal');
        type(f, '.pa-app-find', 'WALLET');
        expect(items(f).filter(i => i.startsWith('Wallet'))).toEqual(['Wallet 1']);
      });

      it('shows Active menus first, and the count says so when rows are hidden', () => {
        const f = crm();
        expect(names(f)).toEqual(['Leads', 'Mixed', 'Mixed CRM', 'Pipeline']);
        expect(count(f)).toBe('4 of 5 menus');                               // Old Leads is hidden
        expect(items(f)).toContain('CRMSales family 5');                     // the left counts stay unfiltered
      });

      it('status filter: Hidden and All', () => {
        const f = crm();
        type(f, 'select[aria-label="Status"]', 'hidden');
        expect(names(f)).toEqual(['Old Leads']);
        type(f, 'select[aria-label="Status"]', 'all');
        expect(names(f)).toEqual(['Leads', 'Mixed', 'Mixed CRM', 'Old Leads', 'Pipeline']);
        expect(count(f)).toBe('5 menus');
      });

      it('tier filter uses the effective tier', () => {
        const f = crm();
        type(f, 'select[aria-label="Tier"]', '3');
        expect(names(f)).toEqual(['Pipeline']);
      });

      it('text search keeps the parent of a matching sub-menu, with only that sub-menu', () => {
        const f = crm();
        type(f, '.pa-menu-find', 'crm');
        expect(names(f)).toEqual(['Mixed', 'Mixed CRM']);
        type(f, '.pa-menu-find', 'mixed');                                   // the parent matches: its sub-menus follow (CRM only here)
        expect(names(f)).toEqual(['Mixed', 'Mixed CRM']);
        type(f, '.pa-menu-find', '9/x');                                     // by path
        expect(names(f)).toEqual(['Leads']);
      });

      it('keeps the filters when the application changes, and Clear puts them back', () => {
        const f = crm();
        type(f, 'select[aria-label="Status"]', 'all');
        f.componentInstance.chooseMenuApp('SERVICE'); f.detectChanges();
        expect(f.componentInstance.menuStatus()).toBe('all');
        expect(f.nativeElement.querySelector('.pa-menu-filter .pa-menu-clear')).not.toBeNull();
        (f.nativeElement.querySelector('.pa-menu-filter .pa-menu-clear') as HTMLButtonElement).click(); f.detectChanges();
        expect(f.componentInstance.menuStatus()).toBe('active');
        expect(f.nativeElement.querySelector('.pa-menu-filter .pa-menu-clear')).toBeNull();   // nothing differs from the defaults
      });

      it('says when nothing matches, with Clear', () => {
        const f = crm();
        type(f, '.pa-menu-find', 'zzz');
        expect(f.nativeElement.querySelector('.fx-empty-row')?.textContent).toContain('No menu matches the search or filter.');
        (f.nativeElement.querySelector('.fx-empty-row .pa-menu-clear') as HTMLButtonElement).click(); f.detectChanges();
        expect(names(f).length).toBe(4);
      });
    });

    it('New Menu starts with the chosen application', () => {
      const f = create2('CRM');
      f.componentInstance.newMenu();
      expect(f.componentInstance.menuForm!.appModuleId).toBe(3);
      f.componentInstance.menuApp.set('general');
      f.componentInstance.newMenu();
      expect(f.componentInstance.menuForm!.appModuleId).toBeNull();
    });
  });

  it('give shows the company count before the code', async () => {
    const f = create();
    openMenu(f, 0);
    await f.componentInstance.giveMenuStart();
    await settle(f);

    expect(text(f)).toContain('3 companies on plans of tier Standard or above will get it');
    expect(ensured).toBe(0);
    expect(granted).toEqual([]);

    await f.componentInstance.giveMenuConfirm();
    await settle(f);
    expect(ensured).toBe(1);
    expect(granted).toEqual([7]);
    expect(text(f)).toContain('Given to 3 companies.');
  });
});
