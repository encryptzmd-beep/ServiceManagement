import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { AuthService } from '../../Auth/auth-service';
import { SignupApplication, SignupPlan, afterTrialText, cyclesOf, fromText, rupees, validateBusiness } from '../../Auth/signup-plans';
import { CompanySelectorComponent } from '../company-selector-component/company-selector-component';
import { OnlinePaymentService } from '../../Services/online-payment';
import { BusinessSetupComponent } from './business-setup-component';

const free = (planId: number, moduleId: number): SignupPlan => ({
  planId, moduleId, planName: 'Free', isFree: true, showAds: true, includedUsers: 1, graceDays: 0, trialDays: 0, points: ['1 user, 1 branch'], prices: [],
});
const basic = (planId: number, moduleId: number, monthly: number): SignupPlan => ({
  planId, moduleId, planName: 'Basic', isFree: false, showAds: false, includedUsers: 1, graceDays: 7, trialDays: 14, points: ['Everything in Free'],
  prices: [
    { billingCycle: 'Monthly', price: monthly, gstPercent: 18, trialEndsOn: '2026-12-28' },
    { billingCycle: 'Yearly', price: monthly * 10, gstPercent: 18, trialEndsOn: '2026-12-28' },
  ],
});
const app = (moduleId: number, moduleKey: string, moduleName: string, plans: SignupPlan[]): SignupApplication =>
  ({ moduleId, moduleKey, moduleName, description: moduleName + ' work', icon: null, plans });
const catalogue = () => [
  app(3, 'CRM', 'CRM', [free(30, 3), basic(31, 3, 499)]),
  app(11, 'SALES', 'Sales', [free(110, 11), basic(111, 11, 799)]),
  app(12, 'SUPPLYCHAIN', 'Supply Chain', [free(120, 12)]),
];

describe('sign-up plans helpers', () => {
  it('says what an application costs', () => {
    expect(fromText(catalogue()[0])).toBe('Free, or from ₹499 a month');
    expect(fromText(catalogue()[2])).toBe('Free');
    expect(fromText(app(1, 'X', 'X', [basic(1, 1, 999)]))).toBe('From ₹999 a month');
    expect(rupees(4999)).toBe('₹4,999');
  });

  it('offers only the billing cycles that are sold', () => {
    expect(cyclesOf(catalogue()).map(c => c.key)).toEqual(['Monthly', 'Yearly']);
    expect(cyclesOf([catalogue()[2]])).toEqual([]);
  });

  it('says what happens after the trial', () => {
    const [crm, sales] = catalogue();
    expect(afterTrialText([{ app: crm, plan: crm.plans[1] }])).toBe('If you do not continue, CRM moves to its Free plan 7 days after the trial.');
    expect(afterTrialText([{ app: crm, plan: crm.plans[1] }, { app: sales, plan: sales.plans[1] }]))
      .toBe('If you do not continue, CRM and Sales move to their Free plans 7 days after the trial.');
  });

  it('needs the address, city and phone and never says company', () => {
    const form = { companyName: '', companyCode: '', firstBranchName: '', address: '', city: '', phoneNumber: '' };
    expect(validateBusiness(form)).toBe('Enter the business name');
    Object.assign(form, { companyName: 'VARMA REFRIGERATION', companyCode: 'VARMARF' });
    expect(validateBusiness(form)).toBe('Enter the address');
    Object.assign(form, { address: '12/4 Market Road', city: 'Palakkad', phoneNumber: '12' });
    expect(validateBusiness(form)).toBe('Check the phone number');
    form.phoneNumber = '9000012345';
    expect(validateBusiness(form)).toBe('');
  });
});

describe('BusinessSetupComponent', () => {
  let auth: any;
  let sent: any[];
  let payments: any;
  const create = () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [BusinessSetupComponent], providers: [provideRouter([]), { provide: AuthService, useValue: auth }, { provide: OnlinePaymentService, useValue: payments }] });
    const fixture = TestBed.createComponent(BusinessSetupComponent);
    fixture.detectChanges();
    const c = fixture.componentInstance;
    const text = () => { fixture.detectChanges(); return (fixture.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' '); };
    return { fixture, c, text, el: fixture.nativeElement as HTMLElement };
  };
  const details = (c: BusinessSetupComponent) => Object.assign(c.form,
    { companyName: 'VARMA REFRIGERATION', companyCode: 'VARMARF', address: '12/4 Market Road', city: 'Palakkad', phoneNumber: '9000012345' });

  beforeEach(() => {
    sent = [];
    payments = { options: () => of({ success: true, message: '', data: { available: false, isTest: false, sellerStateCode: '' } }) };
    auth = {
      getSignupCatalogue: () => of({ success: true, message: '', data: catalogue() }),
      createCompany: (form: any, products: any) => { sent.push({ form, products }); return of({ success: true, message: 'ok', data: { companyId: 77, provisionStatus: 'Provisioning' } }); },
    };
  });

  it('chooses nothing for the customer and does not go on without an application', () => {
    const { c, el, text } = create();
    expect(el.querySelectorAll('input[type=checkbox]').length).toBe(3);
    expect(el.querySelectorAll('input[type=checkbox]:checked').length).toBe(0);
    c.next();
    expect(c.step()).toBe(1);
    expect(text()).toContain('Choose at least one application');
  });

  it('suggests Supply Chain with Sales', () => {
    const { c, text } = create();
    c.toggle(c.apps()[1]);
    expect(text()).toContain('Sales works best with Supply Chain.');
    c.toggle(c.supplyTip()!);
    expect(text()).not.toContain('works best');
    expect(c.chosen().map(a => a.moduleKey)).toEqual(['SALES', 'SUPPLYCHAIN']);
  });

  it('asks for a plan of each application; the only plan of one is taken', () => {
    const { c, text } = create();
    c.toggle(c.apps()[0]); c.toggle(c.apps()[2]);
    c.next();
    c.next();
    expect(c.step()).toBe(2);
    expect(text()).toContain('Choose a plan for CRM');
    c.choose(c.apps()[0], c.apps()[0].plans[1]);
    expect(text()).toContain('After the trial: ₹499 a month + GST');
    c.setCycle('Yearly');
    expect(text()).toContain('After the trial: ₹4,990 a year + GST');
    c.next();
    expect(c.step()).toBe(3);
  });

  it('a plan that is not sold in the chosen cycle must be chosen again', () => {
    const apps = catalogue();
    apps[1].plans[1].prices = apps[1].plans[1].prices.filter(p => p.billingCycle === 'Monthly');
    auth.getSignupCatalogue = () => of({ success: true, message: '', data: apps });
    const { c, text } = create();
    c.toggle(apps[0]); c.toggle(apps[1]); c.next();
    c.choose(apps[0], apps[0].plans[0]); c.choose(apps[1], apps[1].plans[1]);
    c.setCycle('Yearly');
    expect(text()).toContain('Not sold yearly');
    c.next();
    expect(c.error()).toBe('Choose a plan for Sales');
  });

  it('checks, creates with the price that was shown, and nothing is paid', () => {
    const { c, text } = create();
    let made = 0;
    c.created.subscribe(id => made = id);
    c.toggle(c.apps()[0]); c.toggle(c.apps()[1]); c.next();
    c.choose(c.apps()[0], c.apps()[0].plans[0]); c.choose(c.apps()[1], c.apps()[1].plans[1]); c.next();
    details(c); c.next();
    const page = text();
    expect(page).toContain('To pay now: ₹0.');
    expect(page).toContain('14 days free, until 28 Dec 2026');
    expect(page).toContain('₹799 + GST a month');
    expect(page).not.toContain('How do you want to start?');   // online payments are off
    expect(page).toContain('Sales moves to its Free plan 7 days after the trial. Your data stays.');
    c.create();
    expect(sent[0].products).toEqual([
      { moduleId: 3, planId: 30, billingCycle: null, price: null },
      { moduleId: 11, planId: 111, billingCycle: 'Monthly', price: 799 },
    ]);
    expect(made).toBe(77);
  });

  const payable = () => {
    payments.options = () => of({ success: true, message: '', data: { available: true, isTest: true, sellerStateCode: '32' } });
    const view = create();
    const { c } = view;
    c.toggle(c.apps()[0]); c.next(); c.choose(c.apps()[0], c.apps()[0].plans[1]); c.next(); details(c); c.next();
    return view;
  };

  it('with online payments on: free is chosen, and Pay now shows the bill with GST', () => {
    const { c, text } = payable();
    expect(text()).toContain('How do you want to start?');
    expect(c.payNow()).toBe(false);
    c.setPayNow(true);
    const page = text();
    expect(page).toContain('Your 14 free days stay. The paid month runs after them, until 28 Jan 2027.');
    expect(page).toContain('Create and pay ₹588.82');
    expect(page).toContain('CGST 9%');
    expect(c.buyer()).toEqual({ name: 'VARMA REFRIGERATION', gstin: '', stateCode: '32', address: '12/4 Market Road, Palakkad' });
    c.buyer.set({ ...c.buyer(), stateCode: '29' });
    expect(text()).toContain('IGST 18%');
  });

  it('a failed payment keeps the business: try again pays the same one, or go on free', async () => {
    const { c, text } = payable();
    const calls: any[] = [];
    let made = 0;
    c.created.subscribe(id => made = id);
    payments.calls = (...a: any[]) => { calls.push(a); return {}; };
    payments.pay = async () => ({ state: 'Failed', orderKey: 'k1', message: '', status: null });
    c.setPayNow(true); c.create();
    await Promise.resolve(); await Promise.resolve();
    expect(text()).toContain('Nothing was lost. VARMA REFRIGERATION is created and CRM Basic is free until 28 Dec 2026.');
    expect(made).toBe(0);
    payments.pay = async () => ({ state: 'Paid', orderKey: 'k2', message: '', status: { state: 'Paid', amount: 588.82, companyName: '', invoiceNo: 'ENC/26-27/0001',
      items: [{ moduleName: 'CRM', planName: 'Basic', paidUntil: '2027-01-28' }] } });
    await c.startPayment();
    expect(text()).toContain('Payment received: ₹588.82');
    expect(text()).toContain('CRM Basic is paid until 28 Jan 2027.');
    expect(sent.length).toBe(1);                       // the business is created once
    expect(calls.map(a => a[0])).toEqual([77, 77]);
    c.finish();
    expect(made).toBe(77);
  });

  it('a refusal opens the step where it is put right', () => {
    const { c } = create();
    c.toggle(c.apps()[2]); c.next(); c.next(); details(c); c.next();
    auth.createCompany = () => of({ success: false, message: 'This business code is already in use', data: null });
    c.create();
    expect(c.step()).toBe(3);
    expect(c.error()).toBe('This business code is already in use');
    c.next();
    auth.createCompany = () => of({ success: false, message: 'The price of a plan has changed. Check the plans again.', data: null });
    c.create();
    expect(c.step()).toBe(2);
  });

  it('a lost answer keeps everything and lets the page look for the business', () => {
    auth.createCompany = () => throwError(() => ({ status: 0 }));
    const { c } = create();
    let unsure = 0;
    c.unsure.subscribe(() => unsure++);
    c.toggle(c.apps()[2]); c.next(); c.next(); details(c); c.next(); c.create();
    expect(c.step()).toBe(4);
    expect(c.form.companyName).toBe('VARMA REFRIGERATION');
    expect(unsure).toBe(1);
  });
});

describe('the home page while a business is set up', () => {
  let auth: any;
  let list: any[];
  const co = (provisionStatus: string, more = {}) => ({ companyId: 77, companyName: 'VARMA REFRIGERATION', companyCode: 'VARMARF', roleInCompany: 'Admin', isLinked: false, isCreator: true, provisionStatus, ...more });
  const create = (choosePlans: boolean) => {
    auth.getCompanyCreation = () => of({ success: true, message: '', data: { canCreate: true, created: 0, limit: 1, message: '', choosePlans } });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [CompanySelectorComponent],
      providers: [provideRouter([]), { provide: AuthService, useValue: auth },
        { provide: ActivatedRoute, useValue: { snapshot: { data: { stage: 'company' }, queryParamMap: { get: () => null } } } }],
    }).overrideComponent(CompanySelectorComponent, { set: { template: `
      @if (showCreate() && creation()?.choosePlans) { <i class="steps"></i> }
      @if (showCreate() && !creation()?.choosePlans) { <i class="old"></i> }`, imports: [] } });
    const fixture = TestBed.createComponent(CompanySelectorComponent);
    fixture.detectChanges();
    return fixture;
  };

  beforeEach(() => {
    localStorage.clear();
    list = [];
    auth = {
      userId: () => 5, currentUser: () => ({ userId: 5, fullName: 'Rakesh Varma' }), companies: () => [], selectedCompanyId: () => null,
      selectedModuleKey: () => null, scopeState: () => ({ loggedIn: true, companyId: null, moduleKey: null, locationId: null }),
      getUserCompanies: () => of(list), selectCompany: () => of({ success: true, message: '', data: {} }),
      getModules: () => of({ success: true, message: '', data: [] }), getPersonalApps: () => of({ success: true, message: '', data: [] }),
      retryProvision: () => of({ success: true, message: 'ok', data: true }),
      askSetupHelp: () => of({ success: true, message: 'We have your request. We will contact you.', data: true }),
    };
  });

  it('shows the steps only while the switch is on', () => {
    for (const on of [true, false]) {
      const f = create(on);
      f.componentInstance.openCreate();
      f.detectChanges();
      expect(!!f.nativeElement.querySelector('.steps')).toBe(on);
      expect(!!f.nativeElement.querySelector('.old')).toBe(!on);
      f.destroy();
    }
  });

  it('shows the set-up, then the applications when it is ready', () => {
    const f = create(true);
    const c = f.componentInstance;
    expect(c.settingUp()).toBeNull();
    list = [co('Provisioning')];
    c.onCreated(77);
    expect(c.settingUp()?.companyName).toBe('VARMA REFRIGERATION');
    list = [co('Ready')];
    c.pollOnce();
    expect(c.settingUp()).toBeNull();
    expect(c.activeCompany()?.companyId).toBe(77);
    expect(c.mode()).toBe('business');
    f.destroy();
  });

  it('a failed set-up offers help and try again', () => {
    list = [co('Failed')];
    const f = create(true);
    const c = f.componentInstance;
    expect(c.settingUp()?.provisionStatus).toBe('Failed');
    c.askHelp(c.settingUp()!);
    expect(c.helpAnswer()).toBe('We have your request. We will contact you.');
    list = [co('Provisioning')];
    c.retry(c.settingUp()!);
    expect(c.settingUp()?.provisionStatus).toBe('Provisioning');
    f.destroy();
  });

  it('a person who has another business sees only the set-up they started', () => {
    list = [{ ...co('Ready'), companyId: 2, companyName: 'MENON HOME CARE' }, co('Failed')];
    const f = create(true);
    expect(f.componentInstance.settingUp()).toBeNull();
    f.destroy();
  });

  it('finds the business when the answer of Create was lost', () => {
    const f = create(true);
    list = [co('Provisioning')];
    f.componentInstance.openCreate();
    f.componentInstance.onCreateUnsure();
    expect(f.componentInstance.showCreate()).toBe(false);
    expect(f.componentInstance.settingUp()?.companyId).toBe(77);
    f.destroy();
  });
});
