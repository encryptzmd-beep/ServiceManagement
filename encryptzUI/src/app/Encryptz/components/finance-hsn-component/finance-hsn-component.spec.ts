import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { FinanceHsnComponent, ownCodeProblem, stdChangeText } from './finance-hsn-component';

const row = (code: string, min: number | null, extra: any = {}) => ({ hsnSacId: code.length, code, kind: code.startsWith('99') ? 'S' : 'G', description: 'Desc ' + code, uqc: null,
  isActive: true, isOwn: false, minRate: min, maxRate: min, rateCount: min == null ? 0 : 1, hasCess: false, allVerified: min == null ? null : false,
  sinceDate: '2025-09-22', comingFrom: null, total: 3, rateText: min == null ? '—' : `${min}%`, differsFromStandard: false, ...extra });
const detail = (code: string) => ({ head: { hsnSacId: 1, code, kind: 'G', description: 'Desc', uqc: 'NOS', isActive: true, isOwn: false, createdAt: '', modifiedAt: null, version: 5 },
  rates: [{ hsnSacRateId: 1, hsnSacId: 1, fromDate: '2025-09-22', toDate: null, condType: 0, condValue: null, condText: null, gstRate: 18, cessType: 0, cessPercent: null,
    cessPerUnit: null, source: '9/2025-CT(R)', note: null, isVerified: false, verifiedAt: null, verifiedByName: null, stdRateId: null, createdAt: '', createdByName: null }],
  changes: [], standardRates: null });

describe('FinanceHsnComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  let api: any;
  const create = (mode: 'Standard' | 'Own', rights = { view: true, create: true, edit: true }) => {
    api.me = () => ok({ userId: 1, isOwner: true, enabled: true, hsn: rights });
    api.hsnMode = () => ok({ mode, copyChangeId: 0, ownCount: mode === 'Own' ? 3 : 0, ownCodes: 1, pendingChanges: mode === 'Own' ? 1 : 0 });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [FinanceHsnComponent], providers: [provideRouter([]), { provide: FinanceService, useValue: api }] });
    const f = TestBed.createComponent(FinanceHsnComponent);
    f.detectChanges();
    return f;
  };
  const el = (f: any) => f.nativeElement as HTMLElement;

  beforeEach(() => {
    api = {
      hsnList: vi.fn(() => ok({ rows: [row('8415', 18), row('ZELAMC', 18, { isOwn: true }), row('8507', 18, { differsFromStandard: true })], total: 3 })),
      hsnGet: vi.fn((c: string) => ok(detail(c))),
      hsnSave: vi.fn(() => ok(9)),
      hsnStandardChanges: vi.fn(() => ok([{ hsnSacChangeId: 7, action: 'RateAdded', code: '8507', description: 'Accumulators', fromDate: '2027-04-01', gstRate: 12, condType: 0, yourRate: '18%', inYourList: true }])),
      hsnDecide: vi.fn(() => ok(1)),
    };
  });

  it('on the standard list it is read only: no New, CGST + SGST shown, the not-verified warning', () => {
    const f = create('Standard');
    const c = f.componentInstance;
    expect(c.own()).toBe(false);
    expect(c.canNew()).toBe(false);
    expect(el(f).textContent).toContain('Read only · kept by Encryptz');
    expect(el(f).textContent).toContain('9 + 9');
    expect(el(f).textContent).toContain('Not verified yet');
    expect(el(f).textContent).not.toContain('Standard changes');
  });

  it('on its own list: own codes, differs, the banner; a new code is saved upper-case', () => {
    const f = create('Own');
    const c = f.componentInstance;
    expect(el(f).textContent).toContain('own code');
    expect(el(f).textContent).toContain('differs');
    expect(el(f).querySelector('.banner')!.textContent).toContain('1 change');
    c.onNew();
    c.patch({ code: 'zel amc', kind: 'S', description: 'AMC' });
    c.onSave();
    expect(api.hsnSave).toHaveBeenCalledWith(expect.objectContaining({ code: 'ZELAMC', kind: 'S' }));
  });

  it('standard changes: listed with my rate, taken by id', () => {
    const f = create('Own');
    const c = f.componentInstance;
    c.setTab('changes'); f.detectChanges();
    expect(el(f).textContent).toContain('12% from 01-04-2027');
    expect(el(f).textContent).toContain('yours: 18%');
    c.decide('take');
    expect(api.hsnDecide).toHaveBeenCalledWith([7], 'take');
  });

  it('without Edit rights nothing can be changed on the own list', () => {
    const f = create('Own', { view: true, create: false, edit: false });
    const c = f.componentInstance;
    expect(c.canNew()).toBe(false);
    expect(c.canEdit()).toBe(false);
    c.decide('take');
    expect(api.hsnDecide).not.toHaveBeenCalled();
  });

  it('checks an own code and words a standard change', () => {
    expect(ownCodeProblem({ hsnSacId: 0, code: 'ZEL-AMC', kind: 'S', description: 'x', uqc: null, isActive: true, version: null })).toContain('2 to 20');
    expect(ownCodeProblem({ hsnSacId: 0, code: 'ZELAMC', kind: 'S', description: ' ', uqc: null, isActive: true, version: null })).toBe('Enter the description.');
    expect(stdChangeText({ action: 'Created' } as any)).toBe('New code');
    expect(stdChangeText({ action: 'RateAdded', gstRate: 5, fromDate: '2027-04-01', condType: 1, condValue: 2500 } as any)).toBe('5% from 01-04-2027 (Sale value up to ₹2,500)');
  });
});
