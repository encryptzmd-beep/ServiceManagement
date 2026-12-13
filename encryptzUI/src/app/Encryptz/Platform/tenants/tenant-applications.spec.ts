import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { PlatformService } from '../../Services/platform-service';
import { PlatformConsoleApi } from '../platform-api';
import { PlatformStepUpService } from '../platform-step-up';
import { TenantApplicationsComponent } from './tenant-applications';

/** The Applications popup of the Tenants list: tiers and plans for a tenant on plans, the plain tick otherwise. */
describe('TenantApplicationsComponent', () => {
  const mod = (id: number, key: string, name: string, extra: any = {}) =>
    ({ moduleId: id, moduleKey: key, moduleName: name, description: name + ' work', icon: '', sortOrder: id, isEnabled: false, userCount: 0, isReleased: true, ...extra });
  const plan = (planId: number, moduleId: number, tierId: number, extra: any = {}) =>
    ({ planId, moduleId, tierId, planCode: 'P' + planId, planName: `Plan ${planId}`, sortOrder: 1, description: '', isFree: false, isDefaultTrial: false,
       trialDays: 14, graceDays: 7, showAds: false, isPublic: true, isActive: true, rowVer: 'r', ...extra });
  const crmSub = { subscriptionId: 50, moduleId: 1, moduleName: 'CRM', planId: 11, planName: 'Plan 11', planCode: 'P11', isFree: false, includedUsers: 5,
    state: 'Active', billingCycle: 'Yearly', startDate: '2026-04-01', trialEndsOn: null, periodEndsOn: '2027-03-31T00:00:00', graceEndsOn: null, rowVer: 'rv50' };

  let billing: string;
  let modules: any[];
  let calls: any[][];
  let branchList: any[];
  let extraSubs: any[];
  const branch = (locationId: number, locationName: string) => ({ locationId, locationName, locationCode: '', address: '', city: '', isActive: true });

  function open(perms = { canChange: true, canExtend: true, canSwitch: true }) {
    calls = [];
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [TenantApplicationsComponent],
      providers: [
        { provide: PlatformService, useValue: {
          getCompanyModules: () => of({ success: true, message: '', data: modules.map(m => ({ ...m, billingState: billing })) }),
          setCompanyModule: (id: number, key: string, on: boolean) => { calls.push(['switch', id, key, on]); return of({ success: true, message: 'ok', data: true }); },
        } },
        { provide: PlatformConsoleApi, useValue: {
          tenant: () => of({ success: true, message: '', data: {
            company: { billingState: billing }, subscriptions: billing === 'Managed' ? [crmSub, ...extraSubs] : [], partnerHistory: [], timeline: [], flags: [], invites: [] } }),
          tenantOptions: () => of({ success: true, message: '', data: { products: [], partners: [], servers: [], prices: [], licensePrices: [],
            plans: [plan(11, 1, 1), plan(12, 1, 2), plan(21, 2, 2, { isDefaultTrial: true })] } }),
          tenantBranches: () => of({ success: true, message: '', data: branchList }),
          putOnPlans: (id: number, body: any) => { calls.push(['put', id, body]); return of({ success: true, message: 'ok', data: 1 }); },
          setSubscription: (id: number, body: any) => { calls.push(['set', id, body]); return of({ success: true, message: 'ok', data: 1 }); },
          cancelSubscription: (id: number, body: any) => { calls.push(['cancel', id, body]); return of({ success: true, message: 'ok', data: 1 }); },
          extendSubscription: (id: number, body: any) => { calls.push(['extend', id, body]); return of({ success: true, message: 'ok', data: 1 }); },
        } },
        { provide: PlatformStepUpService, useValue: { ensure: () => Promise.resolve(true), expired: () => {} } },
      ],
    });
    const f = TestBed.createComponent(TenantApplicationsComponent);
    f.componentRef.setInput('tenant', { companyId: 7, companyName: 'Arjun Electricals', companyCode: 'DEMOOV2', billingState: billing });
    f.componentRef.setInput('canChange', perms.canChange);
    f.componentRef.setInput('canExtend', perms.canExtend);
    f.componentRef.setInput('canSwitch', perms.canSwitch);
    f.detectChanges();
    return f;
  }

  const text = (f: any) => f.nativeElement.textContent as string;
  const button = (f: any, label: string) =>
    (Array.from(f.nativeElement.querySelectorAll('button')) as HTMLButtonElement[]).find(b => b.textContent?.trim() === label || b.getAttribute('aria-label') === label);

  beforeEach(() => {
    billing = 'Managed';
    branchList = [branch(10, 'Head Office')];
    extraSubs = [];
    modules = [mod(1, 'CRM', 'CRM', { isEnabled: true, userCount: 3 }), mod(2, 'SALES', 'Sales'), mod(3, 'PAYROLL', 'Payroll', { isReleased: false })];
  });

  it('on plans: shows the tier of each application, what can be added and coming soon on one line', () => {
    const f = open();
    expect(text(f)).toContain('In use (1)');
    const pressed = f.nativeElement.querySelector('.ta-seg button[aria-pressed="true"]') as HTMLButtonElement;
    expect(pressed.textContent?.trim()).toBe('Basic');
    expect(text(f)).toContain('Paid · yearly · to 31 Mar 2027');
    expect(button(f, 'Add Sales')).toBeTruthy();
    expect(text(f)).toContain('Coming soon: Payroll');
    expect(f.nativeElement.querySelectorAll('input[type=checkbox]').length).toBe(0);
  });

  it('saves nothing until reviewed; a tier change keeps the paid period', async () => {
    const f = open();
    const standard = Array.from(f.nativeElement.querySelectorAll('.ta-seg button') as NodeListOf<HTMLButtonElement>).find(b => b.textContent?.trim() === 'Standard')!;
    standard.click();
    f.detectChanges();
    expect(calls).toEqual([]);
    expect(text(f)).toContain('1 change');
    expect(text(f)).toContain('Basic → Standard');

    button(f, 'Review changes')!.click();
    f.detectChanges();
    expect(text(f)).toContain('CRM: Plan 11 → Plan 12');
    await f.componentInstance.save();
    expect(calls).toEqual([['set', 7, { moduleId: 1, planId: 12, mode: 'Paid', billingCycle: 'Yearly', endsOn: '2027-03-31', reason: '', rowVer: 'rv50', locationId: null }]]);
  });

  it('with two branches: chips per branch, each with its own plans; changes say the branch (MainDB 75)', async () => {
    branchList = [branch(10, 'Head Office'), branch(11, 'Kunnamkulam')];
    extraSubs = [{ ...crmSub, subscriptionId: 51, planId: 11, state: 'Trial', billingCycle: '', trialEndsOn: '2026-12-26', periodEndsOn: null, rowVer: 'rv51', locationId: 11 }];
    const f = open();
    const chips = Array.from(f.nativeElement.querySelectorAll('.ta-branch') as NodeListOf<HTMLButtonElement>).map(b => b.textContent?.replace(/\s+/g, ' ').trim());
    expect(chips).toEqual(['Head Office 1', 'Kunnamkulam 1']);
    expect(text(f)).toContain('In use at Head Office (1)');
    expect(text(f)).toContain('each branch pays for its applications');

    (f.nativeElement.querySelectorAll('.ta-branch')[1] as HTMLButtonElement).click();
    f.detectChanges();
    expect(text(f)).toContain('In use at Kunnamkulam (1)');
    expect(text(f)).toContain('Trial · to 26 Dec 2026');
    button(f, 'Add Sales')!.click();
    f.detectChanges();
    // the head office keeps no waiting change of Kunnamkulam
    (f.nativeElement.querySelectorAll('.ta-branch')[0] as HTMLButtonElement).click();
    f.detectChanges();
    expect(f.componentInstance.addOf(2)).toBeUndefined();

    button(f, 'Review changes')!.click();
    f.detectChanges();
    expect(text(f)).toContain('Kunnamkulam · Sales: Plan 21, trial until');
    await f.componentInstance.save();
    expect(calls[0][2]).toMatchObject({ moduleId: 2, planId: 21, mode: 'Trial', locationId: 11 });
  });

  it('adds an application on its default trial plan', async () => {
    const f = open();
    button(f, 'Add Sales')!.click();
    f.detectChanges();
    expect(text(f)).toContain('New');
    f.componentInstance.review();
    await f.componentInstance.save();
    expect(calls[0][0]).toBe('set');
    expect(calls[0][2]).toMatchObject({ moduleId: 2, planId: 21, mode: 'Trial', rowVer: null });
  });

  it('taking away asks a reason, then cancels the plan', async () => {
    const f = open();
    const c = f.componentInstance;
    c.takeAway(c.openSubs()[0]);
    c.review();
    f.detectChanges();
    expect(text(f)).toContain('3 users lose it');
    await c.save();
    expect(calls).toEqual([]);
    expect(c.error()).toContain('Give the reason');
    c.reason.set('Customer stopped CRM');
    await c.save();
    expect(calls).toEqual([['cancel', 7, { subscriptionId: 50, reason: 'Customer stopped CRM', rowVer: 'rv50' }]]);
  });

  it('without subscriptions.change: tiers are shown but closed, nothing can be added', () => {
    const f = open({ canChange: false, canExtend: false, canSwitch: false });
    const buttons = Array.from(f.nativeElement.querySelectorAll('.ta-seg button') as NodeListOf<HTMLButtonElement>);
    expect(buttons.every(b => b.disabled)).toBe(true);
    expect(button(f, 'Add Sales')).toBeUndefined();
  });

  it('no plans yet: keeps the plain tick, collected and saved together', async () => {
    billing = 'Unassigned';
    const f = open();
    expect(text(f)).toContain('no plans yet');
    const boxes = f.nativeElement.querySelectorAll('input[type=checkbox]') as NodeListOf<HTMLInputElement>;
    expect(boxes.length).toBe(2);                 // Payroll is coming soon and off: one line, no tick
    expect(text(f)).toContain('Coming soon: Payroll');
    boxes[1].click();
    f.detectChanges();
    expect(calls).toEqual([]);
    expect(text(f)).toContain('Switch on');
    f.componentInstance.review();
    await f.componentInstance.save();
    expect(calls).toEqual([['switch', 7, 'SALES', true]]);
  });

  it('no plans and no tenants.edit: the tick is read only', () => {
    billing = 'Unassigned';
    const f = open({ canChange: true, canExtend: true, canSwitch: false });
    const boxes = Array.from(f.nativeElement.querySelectorAll('input[type=checkbox]') as NodeListOf<HTMLInputElement>);
    expect(boxes.every(b => b.disabled)).toBe(true);
  });

  it('a refused change stops the save, says which, and keeps the rest waiting', async () => {
    const f = open();
    const c = f.componentInstance;
    (TestBed.inject(PlatformConsoleApi) as any).setSubscription = () => of({ success: false, message: 'The plan is not active', data: 0 });
    c.add(modules[1] as any);
    c.review();
    await c.save();
    expect(c.error()).toBe('Sales: The plan is not active');
    expect(c.changeCount()).toBe(1);
  });

  describe('Put on plans (a tenant without plans)', () => {
    beforeEach(() => {
      billing = 'Unassigned';
      modules = [mod(1, 'CRM', 'CRM', { isEnabled: true, userCount: 3 }), mod(2, 'SALES', 'Sales', { isEnabled: true, userCount: 1 }),
                 mod(4, 'OPS', 'Operations'), mod(3, 'PAYROLL', 'Payroll', { isReleased: false })];
    });

    it('offers Put on plans only with subscriptions.change', () => {
      expect(button(open(), 'Put on plans…')).toBeTruthy();
      expect(button(open({ canChange: false, canExtend: false, canSwitch: true }), 'Put on plans…')).toBeFalsy();
    });

    it('gives every application it uses a plan, saves them in one call with the reason', async () => {
      const f = open();
      button(f, 'Put on plans…')!.click();
      f.detectChanges();
      expect(text(f)).toContain('every application it uses needs a plan');
      expect(text(f)).toContain('In use (2)');
      expect(text(f)).toContain('2 plans');
      expect(text(f)).toContain('No plan in the catalogue yet');   // Operations: nothing to add it with

      f.componentInstance.switchOffInstead(modules[1]);
      f.detectChanges();
      expect(text(f)).toContain('1 plan');
      expect(text(f)).toContain('Give it a plan');

      button(f, 'Review')!.click();
      f.detectChanges();
      expect(text(f)).toContain('moves onto plans');
      expect(text(f)).toContain('Sales: switched off, no plan. 1 user loses it.');

      await f.componentInstance.save();
      expect(calls).toEqual([]);
      expect(f.componentInstance.error()).toContain('Give the reason');

      f.componentInstance.reason.set('Moving old tenants onto plans');
      await f.componentInstance.save();
      expect(calls.length).toBe(1);
      expect(calls[0][0]).toBe('put');
      expect(calls[0][1]).toBe(7);
      expect(calls[0][2].switchOff).toEqual([2]);
      expect(calls[0][2].plans).toEqual([expect.objectContaining({ moduleId: 1, planId: 11, mode: 'Trial', rowVer: null })]);
      expect(calls[0][2].reason).toBe('Moving old tenants onto plans');
      expect(f.componentInstance.putting()).toBe(false);
    });

    it('Back to ticks drops the plans; a refusal keeps them and says why', async () => {
      const f = open();
      const c = f.componentInstance;
      c.startPut();
      c.backToTicks();
      expect(c.putting()).toBe(false);
      expect(c.changeCount()).toBe(0);

      c.startPut();
      (TestBed.inject(PlatformConsoleApi) as any).putOnPlans = () => of({ success: false, message: 'CRM: This plan is inactive.', data: 0 });
      c.reason.set('x');
      c.review();
      await c.save();
      expect(c.error()).toBe('CRM: This plan is inactive.');
      expect(c.putting()).toBe(true);
      expect(c.changeCount()).toBe(2);
    });
  });
});
