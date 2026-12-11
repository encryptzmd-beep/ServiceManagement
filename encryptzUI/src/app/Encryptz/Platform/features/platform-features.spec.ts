import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { FeatureTiersPage, PlatformConsoleApi } from '../platform-api';
import { PlatformStepUpService } from '../platform-step-up';
import { PLATFORM_NAV } from '../shell/platform-shell';
import { PlatformFeaturesComponent } from './platform-features';
import { describeChanges, normalise, pendingChanges, savedMap } from './feature-tiers';

const page = (): FeatureTiersPage => ({
  applications: [
    { moduleId: 1, moduleKey: 'SERVICE', moduleName: 'Operations', isReleased: true, isActive: true, sortOrder: 1, featureCount: 2 },
    { moduleId: 3, moduleKey: 'CRM', moduleName: 'CRM', isReleased: true, isActive: true, sortOrder: 2, featureCount: 0 },
  ],
  features: [
    { moduleId: 1, featureKey: 'CustomerPortal', name: 'Customer portal', valueType: 'Flag', description: '', sortOrder: 10, isActive: true },
    { moduleId: 1, featureKey: 'Technicians', name: 'Technicians', valueType: 'Limit', description: '', sortOrder: 20, isActive: true },
  ],
  values: [
    { moduleId: 1, featureKey: 'CustomerPortal', tierId: 2, value: 1 },
    { moduleId: 1, featureKey: 'Technicians', tierId: 1, value: 2 },
    { moduleId: 1, featureKey: 'Technicians', tierId: 4, value: -1 },
  ],
  tiers: [
    { tierId: 1, tierKey: 'BASIC', tierName: 'Basic', sortOrder: 1 }, { tierId: 2, tierKey: 'STANDARD', tierName: 'Standard', sortOrder: 2 },
    { tierId: 3, tierKey: 'PROFESSIONAL', tierName: 'Professional', sortOrder: 3 }, { tierId: 4, tierKey: 'ENTERPRISE', tierName: 'Enterprise', sortOrder: 4 },
  ],
});

describe('feature tier helpers', () => {
  const flag = { valueType: 'Flag' as const }, limit = { valueType: 'Limit' as const };

  it('keeps no row for off and for 0', () => {
    expect(normalise(flag, 1)).toBe(1);
    expect(normalise(flag, 0)).toBeNull();
    expect(normalise(limit, 0)).toBeNull();
    expect(normalise(limit, -1)).toBe(-1);
    expect(normalise(limit, 7.6)).toBe(7);
    expect(normalise(limit, -5)).toBeNull();
    expect(normalise(limit, NaN)).toBeNull();
  });

  it('lists only the cells that differ from what is stored', () => {
    const saved = savedMap(page().values, 1);
    const drafts = new Map<string, number | null>([['CustomerPortal|2', 1], ['CustomerPortal|3', 1], ['Technicians|1', null]]);
    expect(pendingChanges(drafts, saved)).toEqual([
      { featureKey: 'CustomerPortal', tierId: 3, value: 1 },
      { featureKey: 'Technicians', tierId: 1, value: null },
    ]);
  });

  it('describes the changes in words', () => {
    const f = page().features;
    const names = (id: number) => ['', 'Basic', 'Standard', 'Professional', 'Enterprise'][id];
    expect(describeChanges([{ featureKey: 'CustomerPortal', tierId: 3, value: 1 }, { featureKey: 'Technicians', tierId: 2, value: -1 }], f, names))
      .toBe('Professional: Customer portal on, Standard: Technicians no limit');
  });
});

describe('PlatformFeaturesComponent', () => {
  let api: any;
  let tierSaves: any[];
  let featureSaves: any[];
  let steps: number;

  const create = () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [PlatformFeaturesComponent],
      providers: [
        { provide: PlatformConsoleApi, useValue: api },
        { provide: PlatformStepUpService, useValue: { ensure: () => { steps++; return Promise.resolve(true); }, expired: () => {} } },
      ],
    });
    const fixture = TestBed.createComponent(PlatformFeaturesComponent);
    fixture.detectChanges();
    return fixture;
  };
  const text = (f: any) => (f.nativeElement.textContent as string).replace(/\s+/g, ' ');
  const flush = async (f: any) => { await f.whenStable(); f.detectChanges(); };

  beforeEach(() => {
    tierSaves = []; featureSaves = []; steps = 0;
    api = {
      featureTiers: () => of({ success: true, message: '', data: page() }),
      saveFeatureTiers: (b: any) => { tierSaves.push(b); return of({ success: true, message: 'Features saved.', data: 0 }); },
      saveFeature: (b: any) => { featureSaves.push(b); return of({ success: true, message: 'Feature saved.', data: 0 }); },
    };
  });

  it('is in the Catalogue group of the sidebar, under plans.manage', () => {
    const nav = PLATFORM_NAV.find(n => n.path === '/platform/features');
    expect(nav?.group).toBe('Catalogue');
    expect(nav?.permission).toBe('plans.manage');
  });

  it('lists the applications and shows the features of the first one, a column per tier', () => {
    const f = create();
    const t = text(f);
    expect(t).toContain('Operations');
    expect(t).toContain('CRM');
    expect(t).toContain('Customer portal');
    expect(t).toContain('CustomerPortal');
    for (const tier of ['Basic', 'Standard', 'Professional', 'Enterprise']) expect(t).toContain(tier);
    const ticks = f.nativeElement.querySelectorAll('input.pf-tick') as NodeListOf<HTMLInputElement>;
    expect(Array.from(ticks).map(i => i.checked)).toEqual([false, true, false, false]);
    expect(t).toContain('∞');
  });

  it('collects ticks and numbers, and saves them together with one code', async () => {
    const f = create();
    const c = f.componentInstance;
    const portal = c.allFeatures()[0], techs = c.allFeatures()[1];
    c.toggle(portal, 3);          // Professional on
    c.toggle(portal, 2);          // Standard off
    c.setNumber(techs, 2, '10');  // Standard 10
    f.detectChanges();
    expect(text(f)).toContain('3 changes');

    c.saveChanges();
    await flush(f);
    expect(steps).toBe(1);
    expect(tierSaves).toEqual([{ moduleId: 1, values: [
      { featureKey: 'CustomerPortal', tierId: 3, value: 1 },
      { featureKey: 'CustomerPortal', tierId: 2, value: null },
      { featureKey: 'Technicians', tierId: 2, value: 10 },
    ] }]);
    expect(c.changes().length).toBe(0);
  });

  it('undo drops the changes; changing back to the stored value is no change', () => {
    const f = create();
    const c = f.componentInstance;
    const portal = c.allFeatures()[0];
    c.toggle(portal, 2);
    c.toggle(portal, 2);
    expect(c.changes().length).toBe(0);
    c.toggle(portal, 1);
    c.undo();
    expect(c.changes().length).toBe(0);
  });

  it('does not switch the application while changes are not saved', () => {
    const f = create();
    const c = f.componentInstance;
    c.toggle(c.allFeatures()[0], 1);
    c.choose(3);
    f.detectChanges();
    expect(c.moduleId()).toBe(1);
    expect(text(f)).toContain('Save or undo the changes first.');
    c.undo();
    c.choose(3);
    f.detectChanges();
    expect(c.moduleId()).toBe(3);
    expect(text(f)).toContain('No feature yet for CRM');
  });

  it('a new on / off feature is saved, then the ticked tiers', async () => {
    const f = create();
    const c = f.componentInstance;
    c.addFeature();
    c.patch({ name: 'WhatsApp alerts', featureKey: 'WhatsApp' });
    c.toggleFormTier(3);
    c.toggleFormTier(4);
    c.saveFeature();
    await flush(f);
    expect(featureSaves[0]).toEqual(expect.objectContaining({ moduleId: 1, featureKey: 'WhatsApp', name: 'WhatsApp alerts', valueType: 'Flag', sortOrder: 30 }));
    expect(tierSaves).toEqual([{ moduleId: 1, values: [
      { featureKey: 'WhatsApp', tierId: 3, value: 1 }, { featureKey: 'WhatsApp', tierId: 4, value: 1 },
    ] }]);
    expect(c.form()).toBeNull();
  });

  it('refuses a key the application already has, and a bad key', () => {
    const f = create();
    const c = f.componentInstance;
    c.addFeature();
    c.patch({ name: 'Portal', featureKey: 'customerportal' });
    c.saveFeature();
    expect(c.formError()).toContain('already has');
    c.patch({ featureKey: 'a b' });
    c.saveFeature();
    expect(c.formError()).toContain('letters, digits or _');
    expect(featureSaves.length).toBe(0);
  });

  it('the key cannot change on an existing feature', async () => {
    const f = create();
    const c = f.componentInstance;
    c.editFeature(c.allFeatures()[0]);
    f.detectChanges();
    await flush(f);
    const key = f.nativeElement.querySelector('#pf-key') as HTMLInputElement;
    expect(key.disabled).toBe(true);
  });
});
