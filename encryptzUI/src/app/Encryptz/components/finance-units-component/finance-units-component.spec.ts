import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { FinanceUnitsComponent, factorText, unitProblem } from './finance-units-component';

const u = (unitId: number, symbol: string, name: string, uqcCode: string, uqcFactor = 1, decimals = 0, isSystem = true, isActive = true) =>
  ({ unitId, symbol, name, uqcCode, uqcName: uqcCode === 'KGS' ? 'Kilograms' : uqcCode, uqcFactor, decimals, isSystem, isActive, version: 100 + unitId });

const UNITS = [
  u(1, 'BAG', 'Bag', 'BAG'), u(2, 'BAG50', 'Bag of 50 kg', 'KGS', 50, 0, false), u(3, 'KG', 'Kilogram', 'KGS', 1, 3),
  u(4, 'NOS', 'Numbers', 'NOS'), u(5, 'PAIR', 'Pair', 'PRS', 1, 0, true, false),
];
const UQCS = [{ code: 'BAG', name: 'Bags', kind: 2 }, { code: 'KGS', name: 'Kilograms', kind: 1 }, { code: 'NOS', name: 'Numbers', kind: 2 }, { code: 'PRS', name: 'Pairs', kind: 2 }];

describe('FinanceUnitsComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  let api: any;

  const create = (rights: boolean | { create: boolean; edit: boolean } = true) => {
    const r = typeof rights === 'boolean' ? { create: rights, edit: rights } : rights;
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, units: r });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceUnitsComponent],
      providers: [provideRouter([]), { provide: FinanceService, useValue: api }],
    });
    const fixture = TestBed.createComponent(FinanceUnitsComponent);
    fixture.detectChanges();
    return fixture;
  };
  const el = (f: any) => f.nativeElement as HTMLElement;
  const symbols = (f: any) => [...el(f).querySelectorAll('.u .sym')].map(n => n.textContent!.trim());

  beforeEach(() => {
    api = { getUnits: vi.fn(() => ok(UNITS)), getUqcs: () => ok(UQCS), saveUnit: vi.fn(() => ok(9)), getAudit: () => ok([]) };
  });

  it('lists the active units with their UQC and conversion; Standard, Own and Show inactive filter', () => {
    const f = create();
    const c = f.componentInstance;
    expect(symbols(f)).toEqual(['BAG', 'BAG50', 'KG', 'NOS']);
    expect(el(f).textContent).toContain('3 standard + 1 own');
    expect(el(f).querySelector('.u:nth-child(2) .c-conv')!.textContent).toContain('50 KGS');
    expect(el(f).querySelectorAll('.u .lock').length).toBe(3);
    c.setFilter('own'); f.detectChanges();
    expect(symbols(f)).toEqual(['BAG50']);
    c.setFilter('all'); c.showInactive.set(true); f.detectChanges();
    expect(symbols(f)).toEqual(['BAG', 'BAG50', 'KG', 'NOS', 'PAIR']);
    c.search.set('kilo'); f.detectChanges();
    expect(symbols(f)).toEqual(['BAG50', 'KG']);   // by the UQC name too
  });

  it('a new unit: says how GST returns report it, and saves symbol upper-case with its conversion', () => {
    const f = create();
    const c = f.componentInstance;
    c.onNew(); f.detectChanges();
    c.patch({ symbol: 'qtl', name: 'Quintal', uqcCode: 'KGS', decimals: 2 });
    c.setFactor('100');
    f.detectChanges();
    expect(el(f).querySelector('.note.ex')!.textContent).toContain('10 QTL are reported as 1,000 KGS');
    c.onSave();
    expect(api.saveUnit).toHaveBeenCalledWith(expect.objectContaining({ unitId: 0, symbol: 'QTL', name: 'Quintal', uqcCode: 'KGS', uqcFactor: 100, decimals: 2, isActive: true }));
  });

  it('refuses a taken symbol, a conversion of 0 and too many decimals before saving', () => {
    const f = create();
    const c = f.componentInstance;
    c.onNew();
    c.patch({ symbol: 'bag50', name: 'Again', uqcCode: 'KGS' });
    c.onSave(); f.detectChanges();
    expect(el(f).querySelector('.hint.e')!.textContent).toContain('"BAG50" is already a unit.');
    c.patch({ symbol: 'BAG25' }); c.setFactor('0');
    c.onSave(); f.detectChanges();
    expect(el(f).querySelector('.hint.e')!.textContent).toContain('more than 0');
    expect(api.saveUnit).not.toHaveBeenCalled();
    expect(unitProblem({ unitId: 0, symbol: 'X', name: 'X', uqcCode: 'KGS', uqcFactor: 0.0000001, decimals: 0, isActive: true }, [])).toContain('6 decimals');
    expect(unitProblem({ unitId: 0, symbol: 'SQ FT', name: 'X', uqcCode: 'SQF', uqcFactor: 1, decimals: 0, isActive: true }, [])).toContain('no spaces');
  });

  it('a standard unit opens with symbol, UQC and conversion locked; name and decimals stay open', async () => {
    const f = create();
    const c = f.componentInstance;
    c.select(3);
    c.onEdit();
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
    const field = (n: string) => el(f).querySelector(`[name="${n}"]`) as HTMLInputElement;
    expect(field('symbol').disabled).toBe(true);
    expect(field('uqc').disabled).toBe(true);
    expect(field('factor').disabled).toBe(true);
    expect(field('unitName').disabled).toBe(false);
    expect(field('decimals').disabled).toBe(false);
    c.patch({ name: 'Kilogramme', decimals: 2 });
    c.onSave();
    expect(api.saveUnit).toHaveBeenCalledWith(expect.objectContaining({ unitId: 3, symbol: 'KG', uqcFactor: 1, name: 'Kilogramme', decimals: 2, version: 103 }));
  });

  it('without rights the page is read only: no New, no Edit', () => {
    const f = create(false);
    const c = f.componentInstance;
    expect(el(f).textContent).toContain('Read only');
    c.onNew();
    c.select(2); c.onEdit();
    expect(c.editing()).toBe(false);
  });

  it('shows conversions without trailing zeros', () => {
    expect(factorText(50)).toBe('50');
    expect(factorText(0.001)).toBe('0.001');
    expect(factorText(1000)).toBe('1,000');
  });
});
