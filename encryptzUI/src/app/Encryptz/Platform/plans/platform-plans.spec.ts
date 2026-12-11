import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { CataloguePage, PlatformConsoleApi } from '../platform-api';
import { PlatformStepUpService } from '../platform-step-up';
import { PlatformPlansComponent } from './platform-plans';

const page = (): CataloguePage => ({
  products: [{ moduleId: 1, moduleKey: 'CRM', moduleName: 'CRM', icon: '', isReleased: true, isActive: true, sortOrder: 1 }],
  plans: [
    { planId: 10, moduleId: 1, planCode: 'FREE', planName: 'Free', sortOrder: 1, description: '', isFree: true, isDefaultTrial: false, trialDays: 0, graceDays: 7, showAds: false, isPublic: true, isActive: true, rowVer: 'a', tierId: 1, inUse: true },
    { planId: 11, moduleId: 1, planCode: 'STD', planName: 'Standard', sortOrder: 2, description: '', isFree: false, isDefaultTrial: false, trialDays: 0, graceDays: 7, showAds: false, isPublic: true, isActive: true, rowVer: 'b', tierId: 3, inUse: false },
  ],
  prices: [],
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

describe('PlatformPlansComponent tiers and branch license price', () => {
  let api: any;
  let saved: any[];
  let granted: any[];
  let steps: number;

  const create = () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [PlatformPlansComponent],
      providers: [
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

  beforeEach(() => {
    saved = []; granted = []; steps = 0;
    api = {
      catalogue: () => of({ success: true, message: '', data: page() }),
      licensePrices: () => of({ success: true, message: '', data: [] }),
      branchLicensePrices: () => of({ success: true, message: '', data: [
        { branchLicensePriceId: 1, billingCycle: 'Monthly', price: 499, gstPercent: 18, effectiveFrom: '2026-01-01T00:00:00', effectiveTo: null, isCurrent: true },
      ] }),
      savePlan: (p: any) => { saved.push(p); return of({ success: true, message: 'Plan saved.', data: 11 }); },
      featureGrantPreview: () => of({ success: true, message: '', data: { companies: 4 } }),
      grantFeature: (planId: number, key: string) => { granted.push([planId, key]); return of({ success: true, message: 'Given.', data: { companies: 4 } }); },
    };
  });

  it('plan card shows the tier', () => {
    const f = create();
    const cards = f.nativeElement.querySelectorAll('.pp-card');
    expect(cards.length).toBe(2);
    expect(cards[0].querySelector('.pp-tier')?.textContent?.trim()).toBe('Basic');
    expect(cards[1].querySelector('.pp-tier')?.textContent?.trim()).toBe('Professional');
  });

  it('no Users included field', async () => {
    const f = create();
    expect(text(f)).not.toContain('Users included');
    (f.nativeElement.querySelectorAll('.pp-card footer .pp-btn')[0] as HTMLButtonElement).click();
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
  });

  it('hides the obsolete MaxBranches feature but keeps its stored value on save', async () => {
    const f = create();
    expect(text(f)).not.toContain('Branches');                       // cards, Features list
    expect(text(f)).toContain('Contacts');
    const c = f.componentInstance;
    c.editPlan(page().plans[1]); f.detectChanges();
    expect(f.nativeElement.querySelector('#pp-f-MaxBranches')).toBeNull();
    expect(f.nativeElement.querySelector('#pp-f-Contacts')).not.toBeNull();
    c.savePlan(); await flush(f);
    expect(saved[0].features).toContainEqual({ featureKey: 'MaxBranches', value: 3 });
  });

  it('branch license price tab lists prices', () => {
    const f = create();
    const tabs = Array.from(f.nativeElement.querySelectorAll('.pp-tabs button')) as HTMLButtonElement[];
    expect(tabs.map(t => t.textContent?.trim())).toEqual(['Plans', 'User license price', 'Branch license price']);
    tabs[2].click();
    f.detectChanges();
    expect(text(f)).toContain('₹499');
    expect(text(f)).toContain('per branch');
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
    expect(steps).toBe(before);                 // the preview is a read: no code yet
    await c.giveConfirm();
    expect(steps).toBe(before + 1);             // the code is asked at Give
    expect(granted).toEqual([[11, 'Contacts']]);
  });
});
