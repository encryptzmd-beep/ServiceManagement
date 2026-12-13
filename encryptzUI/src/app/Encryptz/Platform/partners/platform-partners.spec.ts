import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { PlatformConsoleApi, SalesPartner } from '../platform-api';
import { PlatformSessionService } from '../platform-session';
import { ToastService } from '../../Services/toast-service';
import { PlatformTenantsComponent } from '../tenants/platform-tenants';
import { PlatformPartnersComponent, partnerMatches } from './platform-partners';

const partner = (over: Partial<SalesPartner> = {}): SalesPartner => ({
  partnerId: 2, partnerCode: 'KTS-01', partnerName: 'Kerala Tech Solutions', contactPerson: 'Anil Varghese',
  mobile: '9847012345', email: 'anil@keralatech.example.invalid', gstin: '', address: '', city: 'Kochi', state: 'Kerala',
  referralCode: 'abc123', isSystem: false, isActive: true, companyCount: 21, rowVer: 'AA==', ...over,
});

const direct = partner({ partnerId: 1, partnerCode: 'DIRECT', partnerName: 'Direct', contactPerson: '', mobile: '', email: '',
                         city: '', isSystem: true, companyCount: 112 });

describe('partnerMatches', () => {
  it('filters by status and searches name, code, mobile, e-mail, city and contact', () => {
    const off = partner({ isActive: false });
    expect(partnerMatches(off, '', 'active')).toBe(false);
    expect(partnerMatches(off, '', 'inactive')).toBe(true);
    expect(partnerMatches(partner(), '', 'inactive')).toBe(false);
    expect(partnerMatches(off, '', 'all')).toBe(true);
    for (const q of ['kerala', 'kts', '98470', 'anil@', 'KOCHI', 'varghese']) expect(partnerMatches(partner(), q, 'active')).toBe(true);
    expect(partnerMatches(partner(), 'malabar', 'active')).toBe(false);
  });
});

describe('PlatformPartnersComponent', () => {
  let rows: SalesPartner[];
  let calls: any[];
  let canTenants: boolean;
  let flashes: string[];

  const create = () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [PlatformPartnersComponent],
      providers: [
        provideRouter([]),
        { provide: PlatformConsoleApi, useValue: { partners: (s: string, inc: boolean) => { calls.push([s, inc]); return of({ success: true, data: rows }); } } },
        { provide: PlatformSessionService, useValue: { me: () => ({}), has: (p: string) => p === 'tenants.view' && canTenants } },
        { provide: ToastService, useValue: { flash: (m: string) => flashes.push(m) } },
      ],
    });
    const f = TestBed.createComponent(PlatformPartnersComponent);
    f.detectChanges();
    return f;
  };

  beforeEach(() => {
    rows = [direct, partner(), partner({ partnerId: 3, partnerCode: 'MAL-02', partnerName: 'Malabar Systems', contactPerson: 'Fathima Rahman',
                                          email: '', city: 'Kozhikode', isActive: false, companyCount: 4 })];
    calls = []; canTenants = true; flashes = [];
  });

  it('loads every partner once and shows the totals', () => {
    const f = create();
    const el: HTMLElement = f.nativeElement;
    expect(calls).toEqual([['', true]]);
    const tiles = [...el.querySelectorAll('.sp-tile')].map(t => t.querySelector('b')!.textContent + ' ' + t.querySelector('span')!.textContent);
    expect(tiles).toEqual(['1 Active partners', '25 Companies through partners', '112 Self sign-up (Direct)']);
  });

  it('shows a table of the active partners with Direct as Self sign-up', () => {
    const el: HTMLElement = create().nativeElement;
    const trs = [...el.querySelectorAll('tbody tr')];
    expect(trs.length).toBe(2);
    expect(trs[0].textContent).toContain('Self sign-up');
    expect(trs[0].textContent).toContain("without a partner's link");
    expect(trs[1].textContent).toContain('Anil Varghese');
    expect(trs[1].textContent).toContain('9847012345 · anil@keralatech.example.invalid');
    expect(el.querySelector('input[aria-label="Sign-up link"]')).toBeNull();
    expect(el.querySelector('.sp-count')!.textContent).toContain('2 partners');
  });

  it('filters by status and search without calling the API again', async () => {
    const f = create();
    const c = f.componentInstance;
    c.status.set('inactive'); f.detectChanges();
    expect([...f.nativeElement.querySelectorAll('tbody tr')].map((t: any) => t.querySelector('strong').textContent)).toEqual(['Malabar Systems']);
    c.status.set('all'); c.search.set('kochi'); f.detectChanges();
    expect(f.nativeElement.querySelectorAll('tbody tr').length).toBe(1);
    c.search.set('nobody'); f.detectChanges();
    expect(f.nativeElement.textContent).toContain('No partner matches.');
    expect(calls.length).toBe(1);
  });

  it('links the company count to Subscriptions of that partner', () => {
    const el: HTMLElement = create().nativeElement;
    const a = el.querySelector('a[aria-label="Companies of Kerala Tech Solutions"]') as HTMLAnchorElement;
    expect(a.getAttribute('href')).toBe('/platform/tenants?partnerId=2&partner=Kerala%20Tech%20Solutions');
    expect(a.textContent!.trim()).toBe('21');
  });

  it('shows the count as plain text without tenants.view', () => {
    canTenants = false;
    const el: HTMLElement = create().nativeElement;
    expect(el.querySelector('.sp-count-link')).toBeNull();
    expect(el.textContent).toContain('21');
  });

  it('says what a partner is for when only Direct exists', () => {
    rows = [direct];
    const el: HTMLElement = create().nativeElement;
    expect(el.querySelector('.sp-empty')!.textContent).toContain('No partner yet.');
    rows = [direct, partner()];
    expect(create().nativeElement.querySelector('.sp-empty')).toBeNull();
  });

  it('copies the link and names the partner', async () => {
    const written: string[] = [];
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t: string) => { written.push(t); } }, configurable: true });
    const c = create().componentInstance;
    await c.copyLink(partner());
    expect(written[0]).toContain('abc123');
    expect(flashes).toEqual(['Sign-up link of Kerala Tech Solutions copied.']);
  });

  it('puts the GSTIN in capitals as it is typed', async () => {
    const f = create();
    f.componentInstance.edit(partner());
    f.detectChanges();
    await f.whenStable();
    const input = f.nativeElement.querySelector('#sp-gstin') as HTMLInputElement;
    input.value = '32abcde1234f1z5';
    input.dispatchEvent(new Event('input'));
    expect(f.componentInstance.form()!.gstin).toBe('32ABCDE1234F1Z5');
  });
});

describe('Subscriptions filtered by partner', () => {
  let queries: any[];

  const create = (params: Record<string, string>) => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [PlatformTenantsComponent],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(params) } } },
        { provide: PlatformConsoleApi, useValue: { tenants: (q: any) => { queries.push(q); return of({ success: true, data: [] }); },
          tenantCounts: () => of({ success: true, data: { allTenants: 0, managed: 0, unassigned: 0 } }) } },
        { provide: PlatformSessionService, useValue: { me: () => ({}), has: () => true } },
      ],
    });
    const f = TestBed.createComponent(PlatformTenantsComponent);
    f.detectChanges();
    return f;
  };

  beforeEach(() => { queries = []; });

  it('reads ?partnerId and shows the partner bar', () => {
    const f = create({ partnerId: '2', partner: 'Kerala Tech Solutions' });
    expect(queries[0].partnerId).toBe(2);
    expect(f.nativeElement.querySelector('.tn-filter').textContent).toContain('Partner: Kerala Tech Solutions');
  });

  it('clears the partner filter', () => {
    const f = create({ partnerId: '2', partner: 'Kerala Tech Solutions' });
    const router = TestBed.inject(Router);
    let navigated = false;
    (router as any).navigate = () => { navigated = true; return Promise.resolve(true); };
    (f.nativeElement.querySelector('.tn-clear') as HTMLButtonElement).click();
    f.detectChanges();
    expect(navigated).toBe(true);
    expect(queries[1].partnerId).toBeNull();
    expect(f.nativeElement.querySelector('.tn-filter')).toBeNull();
  });

  it('ignores a wrong partnerId', () => {
    const f = create({ partnerId: 'abc' });
    expect(queries[0].partnerId).toBeNull();
    expect(f.nativeElement.querySelector('.tn-filter')).toBeNull();
  });
});
