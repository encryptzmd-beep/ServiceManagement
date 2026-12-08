import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { of } from 'rxjs';
import { AuthService } from '../../Auth/auth-service';
import { PLATFORM_ADMIN_CONTEXT } from '../../Services/platform-admin-context';
import { PlatformService } from '../../Services/platform-service';
import { PlatformAdminComponent, companyStatusLabel } from './platform-admin-component';

/** The tenant list in the console: the way into the tenant page, its status, Delete, and modules that follow the plans. */
describe('PlatformAdminComponent tenant list', () => {
  const kerala = { companyId: 7, companyName: 'Kerala Cool Air', companyCode: 'T001007', address: '', city: 'Kochi', phoneNumber: '', isActive: true, status: 'Active' };
  const malabar = { companyId: 8, companyName: 'Malabar Service Centre', companyCode: 'T001008', address: '', city: 'Kozhikode', phoneNumber: '', isActive: false, status: 'Deleting' };
  const anjali = { companyId: 9, companyName: 'Anjali Electricals', companyCode: 'T001009', address: '', city: 'Thrissur', phoneNumber: '', isActive: false, status: 'Deleted' };
  const crm = { moduleId: 1, moduleKey: 'CRM', moduleName: 'CRM', description: 'd', icon: '', sortOrder: 1, isEnabled: true, userCount: 2 };
  const sales = { moduleId: 2, moduleKey: 'SALES', moduleName: 'Sales', description: 'd', icon: '', sortOrder: 2, isEnabled: false, userCount: 0 };

  let modules: any[];
  let switched: string[];
  let navigated: any[][];

  function create(perms: string[], console = true) {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [PlatformAdminComponent],
      providers: [
        { provide: PlatformService, useValue: {
          isUnlocked: () => of({ success: true, unlocked: true }),
          getCompanies: () => of({ success: true, message: '', data: [kerala, malabar, anjali] }),
          getProjects: () => of({ success: true, message: '', data: [7, 8, 9].map(id => ({ projectId: id, companyId: id, projectName: 'P', projectKey: 'K' + id, isActive: true })) }),
          getCompanyModules: () => of({ success: true, message: '', data: modules }),
          setCompanyModule: (_c: number, key: string) => { switched.push(key); return of({ success: true, message: 'ok', data: true }); },
          lock: () => {},
        } },
        { provide: AuthService, useValue: { currentUser: () => ({ userId: 5, isPlatformAdmin: true }), selectedCompanyId: () => null } },
        { provide: PLATFORM_ADMIN_CONTEXT, useValue: {
          console, isPlatformAdmin: () => true, selectedCompanyId: () => null, canOpen: () => true,
          can: (p: string) => perms.includes(p), retryProvision: () => of({ success: true, message: '', data: true }),
        } },
      ],
    });
    const router = TestBed.inject(Router);
    (router as any).navigate = (...a: any[]) => { navigated.push(a); return Promise.resolve(true); };
    const f = TestBed.createComponent(PlatformAdminComponent);
    f.detectChanges();
    return f;
  }

  const rows = (f: any) => Array.from(f.nativeElement.querySelectorAll('tbody tr')) as HTMLElement[];
  const buttons = (el: HTMLElement) => (Array.from(el.querySelectorAll('button')) as HTMLButtonElement[]).map(b => b.textContent?.trim());

  beforeEach(() => { modules = [crm, sales]; switched = []; navigated = []; });

  it('names what a tenant is going through in the status', () => {
    expect(companyStatusLabel({ isActive: true, status: 'Active' })).toBe('Active');
    expect(companyStatusLabel({ isActive: false })).toBe('Inactive');
    expect(companyStatusLabel({ isActive: false, status: 'Suspended' })).toBe('Suspended');
    expect(companyStatusLabel({ isActive: false, status: 'Deleting' })).toBe('Being deleted');
    expect(companyStatusLabel({ isActive: false, status: 'Deleted' })).toBe('Deleted');
    expect(companyStatusLabel({ isActive: false, status: 'DeleteFailed' })).toBe('Delete failed');
  });

  it('opens the tenant page from the name and Open, and Delete opens its delete box', () => {
    const f = create(['tenants.view', 'tenants.delete']);
    const [first] = rows(f);
    expect(buttons(first)).toEqual(expect.arrayContaining(['Open', 'Modules', 'Edit', 'Delete']));
    (first.querySelector('.pa-tenant-link') as HTMLElement).click();
    (Array.from(first.querySelectorAll('button')) as HTMLButtonElement[]).find(b => b.textContent?.trim() === 'Delete')!.click();
    expect(navigated[0]).toEqual([['/platform/tenants', 7], { queryParams: { from: 'tenants' } }]);
    expect(navigated[1]).toEqual([['/platform/tenants', 7], { queryParams: { from: 'tenants', action: 'delete' } }]);
  });

  it('offers no Delete without tenants.delete, and nothing of the tenant page outside the console', () => {
    expect(buttons(rows(create(['tenants.view']))[0])).not.toContain('Delete');
    const old = rows(create(['tenants.view', 'tenants.delete'], false))[0];
    expect(buttons(old)).not.toContain('Open');
    expect(buttons(old)).not.toContain('Delete');
    expect(old.querySelector('.pa-tenant-link')).toBeNull();
  });

  it('a tenant being deleted shows it and cannot be edited or switched', () => {
    const second = rows(create(['tenants.view', 'tenants.delete']))[1];
    expect(second.textContent).toContain('Being deleted');
    expect(buttons(second)).not.toContain('Edit');
    expect(buttons(second)).not.toContain('Modules');
    expect(buttons(second)).toContain('Deleting…');
  });

  it('keeps a deleted tenant out of the list, the numbers and the company box until Show deleted', () => {
    const f = create(['tenants.view']);
    const c = f.componentInstance;
    expect(rows(f).map(r => r.querySelector('td')!.textContent!.trim())).toEqual(['Kerala Cool Air', 'Malabar Service Centre']);
    expect(c.liveCompanies().length).toBe(2);
    expect(c.liveProjects().map(p => p.companyId)).toEqual([7, 8]);
    expect(c.projectPicks().some(p => p.companyId === 9)).toBe(false);
    const toggle = (Array.from(f.nativeElement.querySelectorAll('button')) as HTMLButtonElement[]).find(b => b.textContent?.includes('Show deleted'))!;
    expect(toggle.textContent).toContain('(1)');
    toggle.click();
    f.detectChanges();
    const gone = rows(f)[2];
    expect(gone.textContent).toContain('Anjali Electricals');
    expect(gone.textContent).toContain('Not in use');
    expect(buttons(gone)).toEqual(['Open']);
  });

  it('a tenant on plans: the plans decide its applications, the switch is closed', () => {
    modules = [{ ...crm, billingState: 'Managed', planName: 'Standard', planState: 'Active' }, { ...sales, billingState: 'Managed' }];
    const f = create(['tenants.view']);
    f.componentInstance.openModules(kerala as any);
    f.detectChanges();
    const text = f.nativeElement.textContent as string;
    expect(text).toContain('Plan: Standard · Active');
    expect(text).toContain('No plan');
    expect(text).toContain('This tenant is on plans');
    const boxes = f.nativeElement.querySelectorAll('.pa-module-row input[type=checkbox]') as NodeListOf<HTMLInputElement>;
    expect(Array.from(boxes).every(b => b.disabled)).toBe(true);
    f.componentInstance.toggleCompanyModule(f.componentInstance.companyModules()[1]);
    expect(switched).toEqual([]);
  });

  it('a tenant not on plans keeps the switch, and says it is not billed', () => {
    const f = create(['tenants.view']);
    f.componentInstance.openModules(kerala as any);
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('no plans yet');
    const boxes = f.nativeElement.querySelectorAll('.pa-module-row input[type=checkbox]') as NodeListOf<HTMLInputElement>;
    expect(boxes[1].disabled).toBe(false);
    boxes[1].click();
    expect(switched).toEqual(['SALES']);
  });
});
