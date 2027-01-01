import { DialogService } from '../../Services/dialog-service';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, of } from 'rxjs';
import { AuthService } from '../../Auth/auth-service';
import { PLATFORM_ADMIN_CONTEXT } from '../../Services/platform-admin-context';
import { PlatformService } from '../../Services/platform-service';
import { CataloguePage, PlatformConsoleApi } from '../../Platform/platform-api';
import { PlatformStepUpService } from '../../Platform/platform-step-up';
import { PLATFORM_SECTIONS } from '../../Services/platform-nav-service';
import { PlatformAdminComponent } from './platform-admin-component';

describe('PlatformAdminComponent applications', () => {
  const service = { moduleId: 1, moduleKey: 'SERVICE', moduleName: 'Service Management', description: 'd', icon: 'build', family: 'Business', appType: 'Commercial', routePath: '', sortOrder: 1, isReleased: true, isActive: true, companyCount: 2 };
  const payroll = { moduleId: 5, moduleKey: 'PAYROLL', moduleName: 'Payroll', description: 'd', icon: 'payments', family: 'HR', appType: 'Commercial', routePath: '', sortOrder: 5, isReleased: false, isActive: true, companyCount: 0 };
  const jobs = { moduleId: 8, moduleKey: 'JOBPORTAL', moduleName: 'Job Portal', description: 'd', icon: 'badge', family: '', appType: 'Personal', routePath: '', sortOrder: 1, isReleased: false, isActive: true, companyCount: 0 };

  let api: any;
  let saved: any[];
  let saveAnswer: any;
  let capi: any;
  let catalogue: CataloguePage;
  let removed: number[];
  let removeAnswer: any;

  const create = (isPlatformAdmin: boolean) => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [PlatformAdminComponent],
      providers: [
        { provide: PlatformService, useValue: api },
        { provide: PlatformConsoleApi, useValue: capi },
        { provide: PlatformStepUpService, useValue: { ensure: () => Promise.resolve(true), expired: () => {}, call: async (fn: any) => firstValueFrom(fn()) } },
        { provide: PLATFORM_ADMIN_CONTEXT, useValue: { console: true, isPlatformAdmin: () => isPlatformAdmin, selectedCompanyId: () => 2, canOpen: () => true, can: () => true, retryProvision: () => of() } },
        { provide: AuthService, useValue: {
          currentUser: () => ({ userId: 5, fullName: 'A', role: 'Admin', isPlatformAdmin }),
          selectedCompanyId: () => 2,
        } },
      ],
    });
    const fixture = TestBed.createComponent(PlatformAdminComponent);
    fixture.detectChanges();
    return fixture;
  };

  const open = (fixture: any) => {
    fixture.componentInstance.setTab('applications');
    fixture.detectChanges();
  };

  const text = (fixture: any) => (fixture.nativeElement.textContent as string).replace(/\s+/g, ' ');

  beforeEach(() => {
    saved = []; removed = [];
    removeAnswer = { success: true, message: 'The plan was switched off.', data: 'deactivated' };
    const plan = (planId: number, moduleId: number, code: string, name: string, tierId: number, isFree: boolean, isActive: boolean) => ({
      planId, moduleId, planCode: code, planName: name, sortOrder: planId, description: '', isFree, isDefaultTrial: false, trialDays: 0, graceDays: 7,
      showAds: false, isPublic: true, isActive, rowVer: 'v' + planId, tierId, inUse: true });
    catalogue = {
      products: [], prices: [{ planId: 11, billingCycle: 'Monthly', price: 999, gstPercent: 18, effectiveFrom: '2026-01-01T00:00:00', effectiveTo: null, isCurrent: true }],
      plans: [plan(10, 1, 'FREE', 'Free', 1, true, true), plan(11, 1, 'STD', 'Standard', 2, false, true), plan(12, 1, 'PRO1', 'Old Pro', 3, false, false)],
      features: [], planFeatures: [],
      tiers: [{ tierId: 1, tierKey: 'BASIC', tierName: 'Basic', sortOrder: 1 }, { tierId: 2, tierKey: 'STANDARD', tierName: 'Standard', sortOrder: 2 },
        { tierId: 3, tierKey: 'PROFESSIONAL', tierName: 'Professional', sortOrder: 3 }, { tierId: 4, tierKey: 'ENTERPRISE', tierName: 'Enterprise', sortOrder: 4 }],
    };
    capi = {
      catalogue: () => of({ success: true, message: '', data: catalogue }),
      removePlan: (id: number) => { removed.push(id); return of(removeAnswer); },
    };
    saveAnswer = { success: true, message: 'Application saved', data: 5 };
    api = {
      isUnlocked: () => of({ success: true, unlocked: true }),
      getCompanies: () => of({ success: true, message: '', data: [] }),
      getProjects: () => of({ success: true, message: '', data: [] }),
      getApplications: () => of({ success: true, message: '', data: [service, payroll, jobs] }),
      saveApplication: (app: any) => { saved.push({ ...app }); return of(saveAnswer); },
      lock: () => {},
    };
  });

  it('lists Applications in the sidebar sections right after Companies', () => {
    const tabs = PLATFORM_SECTIONS.map(s => s.tab);
    expect(tabs.indexOf('applications')).toBe(tabs.indexOf('companies') + 1);
  });

  it('shows the Applications tab to a platform administrator only', () => {
    const labels = (f: any) => (Array.from(f.nativeElement.querySelectorAll('.pa-tabs button')) as HTMLElement[]).map(b => b.textContent?.trim());

    expect(labels(create(true))).toContain('Applications');
    expect(labels(create(false))).not.toContain('Applications');
  });

  it('does not open the section for a company administrator', () => {
    const fixture = create(false);
    open(fixture);
    expect(fixture.componentInstance.tab()).toBe('companies');
  });

  it('lists every application with its family and type', () => {
    const fixture = create(true);
    open(fixture);
    fixture.componentInstance.applicationStatus.set('all'); fixture.detectChanges();   // every row, not only released

    const rows = fixture.nativeElement.querySelectorAll('.pa-app-row');
    expect(rows.length).toBe(3);
    expect(rows[0].textContent).toContain('Service Management');
    expect(rows[0].textContent).toContain('Business');
    expect(rows[0].textContent).toContain('Commercial');
    expect(rows[2].textContent).toContain('Personal');
  });

  it('highlights an application that is not released with the Coming soon badge', () => {
    const fixture = create(true);
    open(fixture);
    fixture.componentInstance.applicationStatus.set('all'); fixture.detectChanges();   // every row, not only released

    const rows = fixture.nativeElement.querySelectorAll('.pa-app-row');
    expect(rows[0].querySelector('.soon-badge')).toBeNull();
    expect(rows[0].querySelector('.released-badge')?.textContent?.trim()).toBe('Released');
    expect(rows[1].querySelector('.soon-badge')?.textContent?.trim()).toBe('Coming soon');
    expect(rows[2].querySelector('.soon-badge')?.textContent?.trim()).toBe('Coming soon');
  });

  it('suggests the families already in use, each once and sorted', () => {
    const fixture = create(true);
    open(fixture);
    expect(fixture.componentInstance.families()).toEqual(['Business', 'HR']);
  });

  it('starts a new application as commercial, coming soon and active', () => {
    const fixture = create(true);
    open(fixture);
    fixture.componentInstance.newApplication();

    expect(fixture.componentInstance.applicationForm).toEqual({
      moduleId: 0, moduleKey: '', moduleName: '', description: '', icon: '', family: '',
      appType: 'Commercial', routePath: '', sortOrder: 0, isReleased: false, isActive: true, companyCount: 0,
    });
  });

  it('does not send an application without key or name', () => {
    const fixture = create(true);
    open(fixture);
    const c = fixture.componentInstance;
    c.newApplication();
    c.applicationForm!.moduleName = 'Hotel';
    c.saveApplication();

    expect(saved.length).toBe(0);
    expect(c.formError()).toBe('Key and name are required');
  });

  it('does not send a released personal application without a route', () => {
    const fixture = create(true);
    open(fixture);
    const c = fixture.componentInstance;
    c.editApplication(jobs as any);
    c.applicationForm!.isReleased = true;
    c.saveApplication();

    expect(saved.length).toBe(0);
    expect(c.formError()).toBe('A personal application needs a route before it is released');
  });

  it('saves, closes the dialog and reads the list again', () => {
    let reads = 0;
    api.getApplications = () => { reads++; return of({ success: true, message: '', data: [service, payroll, jobs] }); };
    const fixture = create(true);
    open(fixture);
    const c = fixture.componentInstance;

    c.editApplication(payroll as any);
    c.applicationForm!.family = 'People';
    c.saveApplication();

    expect(saved[0].moduleKey).toBe('PAYROLL');
    expect(saved[0].family).toBe('People');
    expect(c.applicationForm).toBeNull();
    expect(reads).toBe(2);
  });

  it('keeps the dialog open and shows the message when the save is refused', () => {
    saveAnswer = { success: false, message: 'The key is already used', data: 0 };
    const fixture = create(true);
    open(fixture);
    const c = fixture.componentInstance;

    c.newApplication();
    c.applicationForm!.moduleKey = 'PAYROLL';
    c.applicationForm!.moduleName = 'Payroll 2';
    c.saveApplication();

    expect(c.applicationForm).not.toBeNull();
    expect(c.formError()).toBe('The key is already used');
  });

  it('makes the key read-only when an application is edited', () => {
    const fixture = create(true);
    open(fixture);
    fixture.componentInstance.applicationStatus.set('all'); fixture.detectChanges();   // every row, not only released
    // through the button: the dialog field is not a signal, the click is what tells Angular
    (fixture.nativeElement.querySelectorAll('.pa-app-row')[1].querySelector('.fx-action-btn') as HTMLButtonElement).click();
    fixture.detectChanges();

    const key = fixture.nativeElement.querySelector('input[name="applicationKey"]') as HTMLInputElement;
    expect(key.readOnly).toBe(true);
    expect(text(fixture)).toContain('Edit Application');
  });

  it('reads the applications again when the screen is unlocked on the Applications section', () => {
    let reads = 0;
    api.getApplications = () => { reads++; return of({ success: true, message: '', data: [service, payroll, jobs] }); };
    api.verifyOtp = () => of({ success: true, message: '', data: { unlockToken: 't', validMinutes: 30 } });
    api.setUnlockToken = () => {};
    const fixture = create(true);
    open(fixture);
    const c = fixture.componentInstance;

    c.lockNow();
    expect(c.applications()).toEqual([]);

    c.otpCode = '1234';
    c.verifyOtp();

    expect(reads).toBe(2);
    expect(c.applications().length).toBe(3);
  });

  it('asks before an application that companies use is set to Coming soon or inactive', async () => {
    const fixture = create(true);
    open(fixture);
    const confirmSpy = vi.spyOn(TestBed.inject(DialogService), 'confirm').mockResolvedValue(false);
    const c = fixture.componentInstance;

    c.editApplication(service as any);
    c.applicationForm!.isReleased = false;
    await c.saveApplication();
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(saved.length).toBe(0);

    c.applicationForm!.isReleased = true;
    c.applicationForm!.isActive = false;
    await c.saveApplication();
    expect(confirmSpy).toHaveBeenCalledTimes(2);
    expect(saved.length).toBe(0);

    confirmSpy.mockResolvedValue(true);
    await c.saveApplication();
    expect(saved.length).toBe(1);

    confirmSpy.mockRestore();
  });

  it('does not ask when no company uses the application or nothing is switched off', async () => {
    const fixture = create(true);
    open(fixture);
    const confirmSpy = vi.spyOn(TestBed.inject(DialogService), 'confirm').mockResolvedValue(false);
    const c = fixture.componentInstance;

    c.editApplication(payroll as any);      // no company, already coming soon
    c.applicationForm!.isActive = false;
    await c.saveApplication();

    c.editApplication(service as any);      // 2 companies, only the family changes
    c.applicationForm!.family = 'Field service';
    await c.saveApplication();

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(saved.length).toBe(2);

    confirmSpy.mockRestore();
  });

  describe('plans of the application', () => {
    const settle = async (f: any) => { await f.whenStable(); f.detectChanges(); };
    const rows = (f: any) => Array.from(f.nativeElement.querySelectorAll('.pa-plan-row')) as HTMLElement[];
    // through the buttons: the dialog fields are not signals, the click is what tells Angular
    const edit = async (f: any, name: string) => {
      f.componentInstance.applicationStatus.set('all'); f.detectChanges();
      const row = (Array.from(f.nativeElement.querySelectorAll('.pa-app-row')) as HTMLElement[]).find(r => r.textContent!.includes(name))!;
      (row.querySelector('.fx-action-btn') as HTMLButtonElement).click(); f.detectChanges(); await settle(f);
    };
    const cancel = (f: any) => { (f.nativeElement.querySelector('.modal-footer .btn-secondary') as HTMLButtonElement).click(); f.detectChanges(); };

    it('shows plans with tier and no users column', async () => {
      const f = create(true); open(f);
      await edit(f, 'Service Management');

      const head = (f.nativeElement.querySelector('.pa-plans thead')?.textContent ?? '').replace(/\s+/g, ' ');
      expect(head).toContain('Tier');
      expect(head).toContain('Monthly price');
      expect(head.toLowerCase()).not.toContain('users');
      expect(rows(f).length).toBe(3);
      expect(rows(f)[1].textContent).toContain('Standard');
      expect(rows(f)[1].textContent).toContain('₹999');
      expect(rows(f)[1].querySelector('.pa-plan-tier')?.textContent?.trim()).toBe('Standard');
      expect(rows(f)[2].textContent).toContain('Inactive');
      expect(text(f)).not.toContain('Users included');
    });

    it('refuses release of a commercial app without an active plan', async () => {
      const f = create(true); open(f);
      const c = f.componentInstance;
      await edit(f, 'Payroll');                       // no plan of Payroll in the catalogue
      c.applicationForm!.isReleased = true;
      c.saveApplication();
      expect(saved.length).toBe(0);
      expect(c.formError()).toBe('A commercial application needs at least one active plan before it is released.');
      cancel(f);

      // a new application has no plan yet either
      (f.nativeElement.querySelector('.fx-btn-new') as HTMLButtonElement).click(); f.detectChanges();
      c.applicationForm!.moduleKey = 'HOTEL'; c.applicationForm!.moduleName = 'Hotel'; c.applicationForm!.isReleased = true;
      c.saveApplication();
      expect(saved.length).toBe(0);
      expect(c.formError()).toBe('A commercial application needs at least one active plan before it is released.');
      cancel(f);

      // a personal application needs no plan
      await edit(f, 'Job Portal');
      c.applicationForm!.routePath = '/apps/jobs';
      c.applicationForm!.isReleased = true;
      c.saveApplication();
      expect(saved.length).toBe(1);
    });

    it('lets an application that is already released be edited without a plan', async () => {
      api.getApplications = () => of({ success: true, message: '', data: [service, { ...payroll, isReleased: true }, jobs] });
      const f = create(true); open(f);
      const c = f.componentInstance;
      await edit(f, 'Payroll');
      c.applicationForm!.description = 'Salary run';
      c.saveApplication();
      expect(saved.length).toBe(1);
    });

    it('remove asks and calls removePlan', async () => {
      const f = create(true); open(f);
      const confirmSpy = vi.spyOn(TestBed.inject(DialogService), 'confirm').mockResolvedValue(false);
      await edit(f, 'Service Management');
      const remove = () => (rows(f)[1].querySelector('.pa-plan-remove') as HTMLButtonElement).click();

      remove(); await settle(f);
      expect(confirmSpy).toHaveBeenCalledTimes(1);
      expect(removed).toEqual([]);

      confirmSpy.mockResolvedValue(true);
      catalogue = { ...catalogue, plans: catalogue.plans.map(p => p.planId === 11 ? { ...p, isActive: false } : p) };
      remove(); await settle(f);
      expect(removed).toEqual([11]);
      expect(text(f)).toContain('The plan was switched off.');
      expect(rows(f)[1].textContent).toContain('Inactive');

      removeAnswer = { success: false, message: 'This is the last active plan of a released application. Add another plan or stop the release first.', data: null };
      remove(); await settle(f);
      expect(text(f)).toContain('This is the last active plan of a released application. Add another plan or stop the release first.');
      confirmSpy.mockRestore();
    });

    it('opens the plan form with a tier and no users field, and saves with the tier', async () => {
      const savedPlans: any[] = [];
      capi.savePlan = (p: any) => { savedPlans.push(p); return of({ success: true, message: 'Plan saved.', data: 13 }); };
      const f = create(true); open(f);
      await edit(f, 'Service Management');
      (f.nativeElement.querySelector('.pa-plan-add') as HTMLButtonElement).click(); f.detectChanges();
      expect(f.nativeElement.querySelector('#pa-plan-users')).toBeNull();
      expect(f.nativeElement.querySelector('#pa-plan-tier')).not.toBeNull();
      expect(text(f)).toContain('Add plan');
      expect(f.nativeElement.querySelector('.modal-footer')).toBeNull();      // the form has its own Back and Save plan

      const plans = f.debugElement.query((await import('@angular/platform-browser')).By.css('app-application-plans')).componentInstance;
      plans.patchPlan({ planCode: 'GOLD', planName: 'Gold', tierId: 3 });
      await plans.savePlan(); await settle(f);
      expect(savedPlans[0]).toMatchObject({ planCode: 'GOLD', tierId: 3, moduleId: 1 });
      expect(text(f)).toContain('Plan saved.');
    });
  });

  describe('search and status filter', () => {
    const inactive = { ...service, moduleId: 9, moduleKey: 'OLDAPP', moduleName: 'Old App', family: 'Legacy', isActive: false };
    const rows = (f: any) => (Array.from(f.nativeElement.querySelectorAll('.pa-app-row strong')) as HTMLElement[]).map(e => e.textContent?.trim());
    const count = (f: any) => f.nativeElement.querySelector('.fx-table-count')?.textContent?.trim();

    beforeEach(() => {
      api.getApplications = () => of({ success: true, message: '', data: [service, payroll, jobs, inactive] });
    });

    it('shows released applications at first, with no Clear button', () => {
      const f = create(true); open(f);
      expect(f.componentInstance.applicationStatus()).toBe('released');
      expect(rows(f)).toEqual(['Service Management', 'Old App']);
      expect(count(f)).toBe('2 of 4');
      expect(f.nativeElement.querySelector('.pa-app-clear')).toBeNull();
    });

    it('Status: All shows every application', () => {
      const f = create(true); open(f);
      f.componentInstance.applicationStatus.set('all'); f.detectChanges();
      expect(rows(f)).toEqual(['Service Management', 'Payroll', 'Job Portal', 'Old App']);
      expect(count(f)).toBe('4');
    });

    it('searches the name, key and family, ignoring case', () => {
      const f = create(true); open(f);
      const c = f.componentInstance;
      c.applicationStatus.set('all');
      c.applicationSearch.set('payr'); f.detectChanges();
      expect(rows(f)).toEqual(['Payroll']);
      expect(count(f)).toBe('1 of 4');
      c.applicationSearch.set('jobportal'); f.detectChanges();
      expect(rows(f)).toEqual(['Job Portal']);
      c.applicationSearch.set('LEGACY'); f.detectChanges();
      expect(rows(f)).toEqual(['Old App']);
    });

    it('filters Active, Inactive and Coming soon', () => {
      const f = create(true); open(f);
      const c = f.componentInstance;
      c.applicationStatus.set('active'); f.detectChanges();
      expect(rows(f)).toEqual(['Service Management', 'Payroll', 'Job Portal']);
      c.applicationStatus.set('inactive'); f.detectChanges();
      expect(rows(f)).toEqual(['Old App']);
      c.applicationStatus.set('soon'); f.detectChanges();
      expect(rows(f)).toEqual(['Payroll', 'Job Portal']);
    });

    it('says when nothing matches, and Clear goes back to released only', () => {
      const f = create(true); open(f);
      const c = f.componentInstance;
      c.applicationStatus.set('soon');
      c.applicationSearch.set('zzz'); f.detectChanges();
      expect(text(f)).toContain('No application matches the search or filter.');
      (f.nativeElement.querySelector('.pa-app-clear') as HTMLButtonElement).click(); f.detectChanges();
      expect(rows(f)).toEqual(['Service Management', 'Old App']);
      expect(c.applicationStatus()).toBe('released');
      expect(c.applicationSearch()).toBe('');
      expect(f.nativeElement.querySelector('.pa-app-clear')).toBeNull();
    });
  });
});
