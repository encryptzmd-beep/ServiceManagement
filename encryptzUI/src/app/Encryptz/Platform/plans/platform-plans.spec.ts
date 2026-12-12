import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { CataloguePage, PlatformConsoleApi } from '../platform-api';
import { PlatformStepUpService } from '../platform-step-up';
import { PlatformPlansComponent } from './platform-plans';
import { indiaToday } from './catalogue-helpers';

const page = (): CataloguePage => ({
  products: [
    { moduleId: 1, moduleKey: 'CRM', moduleName: 'CRM', icon: '', isReleased: true, isActive: true, sortOrder: 1 },
    { moduleId: 2, moduleKey: 'SERVICE', moduleName: 'Service', icon: '', isReleased: true, isActive: true, sortOrder: 2 },
  ],
  plans: [
    { planId: 10, moduleId: 1, planCode: 'FREE', planName: 'Free', sortOrder: 1, description: '', isFree: true, isDefaultTrial: false, trialDays: 0, graceDays: 7, showAds: true, isPublic: true, isActive: true, rowVer: 'a', tierId: 1, inUse: true },
    { planId: 11, moduleId: 1, planCode: 'STD', planName: 'Standard', sortOrder: 2, description: '', isFree: false, isDefaultTrial: true, trialDays: 14, graceDays: 7, showAds: false, isPublic: true, isActive: true, rowVer: 'b', tierId: 3, inUse: false },
    { planId: 20, moduleId: 2, planCode: 'PRO', planName: 'Pro', sortOrder: 1, description: '', isFree: false, isDefaultTrial: false, trialDays: 0, graceDays: 7, showAds: false, isPublic: true, isActive: true, rowVer: 'c', tierId: 4, inUse: false },
  ],
  prices: [
    { planPriceId: 1, planId: 20, billingCycle: 'Monthly', price: 999, gstPercent: 18, effectiveFrom: '2026-01-01T00:00:00', effectiveTo: '2099-12-30T00:00:00', isCurrent: true },
    { planPriceId: 2, planId: 20, billingCycle: 'Monthly', price: 1199, gstPercent: 18, effectiveFrom: '2099-12-31T00:00:00', effectiveTo: null, isCurrent: false },
  ],
  features: [
    { moduleId: 1, featureKey: 'Contacts', name: 'Contacts', valueType: 'Limit', description: '', sortOrder: 1, isActive: true },
    { moduleId: 1, featureKey: 'MaxBranches', name: 'Branches', valueType: 'Limit', description: '', sortOrder: 2, isActive: true },
  ],
  planFeatures: [{ planId: 11, featureKey: 'Contacts', value: 500 }, { planId: 11, featureKey: 'MaxBranches', value: 3 }],
  tiers: [
    { tierId: 1, tierKey: 'BASIC', tierName: 'Basic', sortOrder: 1 }, { tierId: 2, tierKey: 'STANDARD', tierName: 'Standard', sortOrder: 2 },
    { tierId: 3, tierKey: 'PROFESSIONAL', tierName: 'Professional', sortOrder: 3 }, { tierId: 4, tierKey: 'ENTERPRISE', tierName: 'Enterprise', sortOrder: 4 },
  ],
  branchPrices: [],
});

describe('PlatformPlansComponent', () => {
  let api: any;
  let saved: any[];
  let prices: any[];
  let licenses: any[];
  let granted: any[];
  let steps: number;
  let priceAnswer: any;

  const create = () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [PlatformPlansComponent],
      providers: [
        provideRouter([]),
        { provide: PlatformConsoleApi, useValue: api },
        { provide: PlatformStepUpService, useValue: { ensure: () => { steps++; return Promise.resolve(true); }, expired: () => {} } },
      ],
    });
    const fixture = TestBed.createComponent(PlatformPlansComponent);
    fixture.detectChanges();
    return fixture;
  };
  const text = (f: any) => (f.nativeElement.textContent as string).replace(/\s+/g, ' ');
  const flush = async (f: any) => { await f.whenStable(); f.detectChanges(); };
  const row = (f: any, label: string): string[] => {
    const tr = (Array.from(f.nativeElement.querySelectorAll('.pp-cmp tbody tr')) as HTMLElement[])
      .find(r => r.querySelector('th')?.textContent?.trim() === label);
    return tr ? (Array.from(tr.querySelectorAll('td')) as HTMLElement[]).map(td => td.textContent!.replace(/\s+/g, ' ').trim()) : [];
  };

  beforeEach(() => {
    saved = []; prices = []; licenses = []; granted = []; steps = 0;
    priceAnswer = { success: true, message: 'Price saved.', data: 1 };
    api = {
      catalogue: () => of({ success: true, message: '', data: page() }),
      licensePrices: () => of({ success: true, message: '', data: [] }),
      branchLicensePrices: () => of({ success: true, message: '', data: [
        { branchLicensePriceId: 1, billingCycle: 'Monthly', price: 499, gstPercent: 18, effectiveFrom: '2026-01-01T00:00:00', effectiveTo: null, isCurrent: true },
      ] }),
      savePlan: (p: any) => { saved.push(p); return of({ success: true, message: 'Plan saved.', data: p.planId || 77 }); },
      setPlanPrice: (p: any) => { prices.push(p); return of(priceAnswer); },
      setLicensePrice: (p: any) => { licenses.push(['user', p]); return of({ success: true, message: 'Saved.', data: 1 }); },
      setBranchLicensePrice: (p: any) => { licenses.push(['branch', p]); return of({ success: true, message: 'Saved.', data: 1 }); },
      featureGrantPreview: () => of({ success: true, message: '', data: { companies: 4 } }),
      grantFeature: (planId: number, key: string) => { granted.push([planId, key]); return of({ success: true, message: 'Given.', data: { companies: 4 } }); },
    };
  });

  it('lists the applications on the left with a red dot where a paid plan has no price', () => {
    const f = create();
    const apps = Array.from(f.nativeElement.querySelectorAll('.pp-app')) as HTMLElement[];
    expect(apps.map(a => a.textContent!.trim())).toEqual(['CRMA plan has no price', 'Service']);
    expect(apps[0].querySelector('.pp-dot')).not.toBeNull();
    expect(apps[1].querySelector('.pp-dot')).toBeNull();
  });

  it('filters the application list by the search', () => {
    const f = create();
    f.componentInstance.appSearch.set('serv'); f.detectChanges();
    expect(f.nativeElement.querySelectorAll('.pp-app').length).toBe(1);
  });

  it('shows the plans side by side: tier, trial, ads, prices and features', () => {
    const f = create();
    expect(Array.from(f.nativeElement.querySelectorAll('.pp-cmp thead .pp-plan')).map((h: any) => h.textContent.replace('Edit', '').trim()))
      .toEqual(['Free', 'Standard']);
    expect(row(f, 'Tier')).toEqual(['Basic', 'Professional']);
    expect(row(f, 'Trial')).toEqual(['—', '14 days']);
    expect(row(f, 'Ads')).toEqual(['Yes', 'No']);
    expect(row(f, 'Monthly')).toEqual(['Free', 'Not set']);
    expect(row(f, 'Yearly')).toEqual(['Free', 'Not set']);
    expect(row(f, 'Contacts')).toEqual(['0', '500']);
    expect(f.nativeElement.querySelector('.pp-missing')).not.toBeNull();
  });

  it('shows only the cycles that are sold, with GST and the next price', () => {
    const f = create();
    f.componentInstance.choose(2); f.detectChanges();
    expect(row(f, 'Monthly')).toEqual(['₹999 +18% GST · ₹1,199 from 31 Dec 2099']);
    expect(row(f, 'Yearly')).toEqual([]);
  });

  it('a price that ends with nothing after it shows its last day', () => {
    api.catalogue = () => of({ success: true, message: '', data: { ...page(), prices: [
      { planPriceId: 3, planId: 20, billingCycle: 'Yearly', price: 4999, gstPercent: 18, effectiveFrom: '2026-01-01T00:00:00', effectiveTo: '2099-12-31T00:00:00', isCurrent: true }] } });
    const f = create();
    f.componentInstance.choose(2); f.detectChanges();
    expect(row(f, 'Yearly')).toEqual(['₹4,999 +18% GST · until 31 Dec 2099']);
  });

  it('no Users included field; Edit opens the plan with its tier', () => {
    const f = create();
    expect(text(f)).not.toContain('Users included');
    (f.nativeElement.querySelector('.pp-cmp thead .pp-btn') as HTMLButtonElement).click();
    f.detectChanges();
    expect(text(f)).not.toContain('Users included');
    expect(f.nativeElement.querySelector('#pp-users')).toBeNull();
    expect(f.nativeElement.querySelector('#pp-tier')).not.toBeNull();
  });

  it('saves the chosen tier with the plan', async () => {
    const f = create();
    const c = f.componentInstance;
    c.addPlan();
    expect(c.planForm()!.tierId).toBe(4);
    c.patchPlan({ planCode: 'GOLD', planName: 'Gold', tierId: 2 });
    c.savePlan();
    await flush(f);
    expect(saved[0].tierId).toBe(2);
    expect(prices).toEqual([]);                  // no price entered: none sent
  });

  it('hides the obsolete MaxBranches feature but keeps its stored value on save', async () => {
    const f = create();
    expect(text(f)).not.toContain('Branches');
    expect(text(f)).toContain('Contacts');
    const c = f.componentInstance;
    c.editPlan(page().plans[1]); f.detectChanges();
    expect(f.nativeElement.querySelector('#pp-f-MaxBranches')).toBeNull();
    expect(f.nativeElement.querySelector('#pp-f-Contacts')).not.toBeNull();
    c.savePlan(); await flush(f);
    expect(saved[0].features).toContainEqual({ featureKey: 'MaxBranches', value: 3 });
  });

  it('Edit plan saves the details and the new prices with one code', async () => {
    const f = create();
    const c = f.componentInstance;
    c.editPlan(page().plans[1]); f.detectChanges();
    expect(f.nativeElement.querySelectorAll('.pp-pt tbody tr').length).toBe(4);
    const later = '2099-01-01';
    c.patchDraftRow('Monthly', { offered: true, price: 499 });
    c.patchDraftRow('Yearly', { offered: true, price: '4999', from: later });
    c.savePlan(); await flush(f);
    expect(steps).toBe(1);
    expect(saved.length).toBe(1);
    expect(prices).toEqual([
      { planId: 11, billingCycle: 'Monthly', price: 499, gstPercent: 18, effectiveFrom: indiaToday() },
      { planId: 11, billingCycle: 'Yearly', price: 4999, gstPercent: 18, effectiveFrom: later },
    ]);
    expect(c.planForm()).toBeNull();
  });

  it('a new plan gets its prices under the id the save returns', async () => {
    const f = create();
    const c = f.componentInstance;
    c.addPlan();
    c.patchPlan({ planCode: 'GOLD', planName: 'Gold' });
    c.patchDraftRow('Monthly', { offered: true, price: 299 });
    c.savePlan(); await flush(f);
    expect(prices.map(p => p.planId)).toEqual([77]);
  });

  it('a wrong price is refused before anything is sent', async () => {
    const f = create();
    const c = f.componentInstance;
    c.editPlan(page().plans[1]);
    c.patchDraftRow('Monthly', { offered: true, price: 499, from: '2000-01-01' });
    c.savePlan(); await flush(f);
    expect(c.formError()).toBe('Monthly: A price starts today or later.');
    expect(saved).toEqual([]);
    expect(steps).toBe(0);
  });

  it('a refused price keeps the panel open on the saved plan', async () => {
    priceAnswer = { success: false, message: 'A price already starts on that day.', data: 0 };
    const f = create();
    const c = f.componentInstance;
    c.addPlan();
    c.patchPlan({ planCode: 'GOLD', planName: 'Gold' });
    c.patchDraftRow('Monthly', { offered: true, price: 299 });
    api.catalogue = () => of({ success: true, message: '', data: { ...page(), plans: [...page().plans,
      { ...page().plans[1], planId: 77, planCode: 'GOLD', planName: 'Gold', rowVer: 'z' }] } });
    c.savePlan(); await flush(f);
    expect(c.formError()).toBe('A price already starts on that day.');
    expect(c.planForm()?.planId).toBe(77);
    expect(c.planForm()?.rowVer).toBe('z');
  });

  it('the tick boxes start on the durations that are sold', async () => {
    const f = create();
    const c = f.componentInstance;
    c.choose(2);
    c.editPlan(page().plans[2]); f.detectChanges();
    expect(c.priceDraft()!.rows.map(r => [r.cycle, r.offered])).toEqual([['Monthly', true], ['Quarterly', false], ['HalfYearly', false], ['Yearly', false]]);
    const boxes = Array.from(f.nativeElement.querySelectorAll('.pp-pt .pp-offer input')) as HTMLInputElement[];
    expect(boxes.length).toBe(4);
    await flush(f);
    expect(f.nativeElement.querySelector('[aria-label="New Quarterly price"]').disabled).toBe(true);
  });

  it('a ticked duration that is not sold needs a price', async () => {
    const f = create();
    const c = f.componentInstance;
    c.editPlan(page().plans[1]);
    c.setOffered('Quarterly', true);
    c.savePlan(); await flush(f);
    expect(c.formError()).toBe('Quarterly: Enter the price, or untick it.');
    expect(saved).toEqual([]);
    c.patchDraftRow('Quarterly', { price: 1299 });
    c.savePlan(); await flush(f);
    expect(prices).toEqual([{ planId: 11, billingCycle: 'Quarterly', price: 1299, gstPercent: 18, effectiveFrom: indiaToday() }]);
  });

  it('unticking a sold duration says when it stops, then stops it on the second Save', async () => {
    const f = create();
    const c = f.componentInstance;
    c.choose(2);
    c.editPlan(page().plans[2]);
    c.setOffered('Monthly', false); f.detectChanges();
    expect(text(f)).toContain('Stops from');
    c.savePlan(); await flush(f);
    expect(c.stopNotice()).toContain('Monthly will stop from');
    expect(saved).toEqual([]);
    expect(steps).toBe(0);
    c.savePlan(); await flush(f);
    expect(prices).toEqual([{ planId: 20, billingCycle: 'Monthly', price: null, gstPercent: 18, effectiveFrom: indiaToday() }]);
    expect(steps).toBe(1);
  });

  it('after a refused price, the prices already saved are cleared from the panel', async () => {
    const f = create();
    const c = f.componentInstance;
    c.editPlan(page().plans[1]);
    c.patchDraftRow('Monthly', { offered: true, price: 299 });
    c.patchDraftRow('Yearly', { offered: true, price: 2999 });
    let n = 0;
    api.setPlanPrice = (p: any) => { prices.push(p); n++; return of(n === 1 ? { success: true, message: 'Price saved.', data: 1 } : { success: false, message: 'No.', data: 0 }); };
    api.catalogue = () => of({ success: true, message: '', data: { ...page(), prices: [
      { planPriceId: 9, planId: 11, billingCycle: 'Monthly', price: 299, gstPercent: 18, effectiveFrom: indiaToday() + 'T00:00:00', effectiveTo: null, isCurrent: true }] } });
    c.savePlan(); await flush(f);
    expect(c.formError()).toBe('No.');
    const rows = c.priceDraft()!.rows;
    expect(rows.find(r => r.cycle === 'Monthly')).toEqual(expect.objectContaining({ price: null, sold: true, offered: true }));
    expect(rows.find(r => r.cycle === 'Yearly')!.price).toBe(2999);
  });

  it('features are read-only here, with a link to the Features page', () => {
    const f = create();
    expect(text(f)).not.toContain('Add feature');
    const link = f.nativeElement.querySelector('.pp-foot a') as HTMLAnchorElement;
    expect(link.textContent!.trim()).toBe('Manage features →');
    expect(link.getAttribute('href')).toBe('/platform/features?app=CRM');
    expect(f.nativeElement.querySelector('.pp-cmp tbody th button')).toBeNull();
    f.componentInstance.choose(2); f.detectChanges();
    expect(f.nativeElement.querySelector('.pp-foot a')).toBeNull();     // no features: no link
  });

  it('a Free plan has no price table', () => {
    const f = create();
    f.componentInstance.editPlan(page().plans[0]); f.detectChanges();
    expect(f.nativeElement.querySelector('.pp-pt')).toBeNull();
  });

  it('user and branch prices are one tab with one table', () => {
    const f = create();
    const tabs = Array.from(f.nativeElement.querySelectorAll('.pp-tabs button')) as HTMLButtonElement[];
    expect(tabs.map(t => t.textContent?.trim())).toEqual(['Plans', 'User and branch prices']);
    tabs[1].click(); f.detectChanges();
    expect(row(f, 'Per user')).toEqual(['Not set', 'Edit']);          // only the cycles sold for either are columns
    expect(row(f, 'Per extra branch')).toEqual(['₹499 +18% GST', 'Edit']);
  });

  it('the branch price panel sets the new price with the code', async () => {
    const f = create();
    const c = f.componentInstance;
    c.openLicense('branch');
    c.saveLicense(); await flush(f);
    expect(c.formError()).toBe('Enter a new price, tick a cycle to sell it, or untick one to stop it.');
    c.patchDraftRow('Yearly', { offered: true, price: 4999 });
    c.saveLicense(); await flush(f);
    expect(licenses).toEqual([['branch', { planId: 0, billingCycle: 'Yearly', price: 4999, gstPercent: 18, effectiveFrom: indiaToday() }]]);
    expect(c.licenseForm()).toBeNull();
  });

  it('offers Give after a feature value is raised, and shows the count before the code', async () => {
    const f = create();
    const c = f.componentInstance;
    c.editPlan(page().plans[1]);
    c.setFeature('Contacts', 900);
    c.savePlan();
    await flush(f);
    expect(c.giveOffer()?.items.map(i => i.key)).toEqual(['Contacts']);
    const before = steps;
    c.giveStart('Contacts');
    await flush(f);
    expect(text(f)).toContain('4 companies');
    expect(steps).toBe(before);
    await c.giveConfirm();
    expect(steps).toBe(before + 1);
    expect(granted).toEqual([[11, 'Contacts']]);
  });
});
