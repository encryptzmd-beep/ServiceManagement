import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { PlatformConsoleApi } from '../platform-api';
import { DialogService } from '../../Services/dialog-service';
import { PlatformHsnComponent } from './platform-hsn';

const row = (code: string, allVerified: boolean | null) => ({ hsnSacId: +code, code, kind: 'G', description: 'Desc ' + code, uqc: 'NOS', isActive: true, isOwn: false,
  minRate: allVerified == null ? null : 18, maxRate: allVerified == null ? null : 18, rateCount: 1, hasCess: false, allVerified, sinceDate: '2025-09-22', comingFrom: null,
  total: 2, rateText: allVerified == null ? '—' : '18%', differsFromStandard: false });

describe('PlatformHsnComponent', () => {
  const ok = (data: any) => of({ success: true, message: 'Done.', data });
  let api: any;
  let confirm: any;
  const create = () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [PlatformHsnComponent],
      providers: [provideRouter([]), { provide: PlatformConsoleApi, useValue: api }, { provide: DialogService, useValue: { confirm } }],
    });
    const f = TestBed.createComponent(PlatformHsnComponent);
    f.detectChanges();
    return f;
  };
  const el = (f: any) => f.nativeElement as HTMLElement;

  beforeEach(() => {
    confirm = vi.fn(async () => true);
    api = {
      hsnStats: () => ok({ codes: 22609, goods: 21928, services: 681, verified: 0, notVerified: 22510, noRate: 0, coming: 1 }),
      hsnList: vi.fn(() => ok({ rows: [row('8507', false), row('9603', null)], total: 2 })),
      hsnGet: vi.fn((code: string) => ok({ head: { hsnSacId: 1, code, kind: 'G', description: 'Accumulators', uqc: 'NOS', isActive: true, version: 3 },
        rates: [{ hsnSacRateId: 1, fromDate: '2025-09-22', toDate: null, condType: 0, gstRate: 18, cessType: 0, isVerified: false }], changes: [] })),
      hsnVerify: vi.fn(() => ok(1)),
      hsnAddRate: vi.fn(() => ok(5)),
      hsnSave: vi.fn(() => ok(4)),
    };
  });

  it('shows the figures, the list with its status and the first code opened', () => {
    const f = create();
    expect(el(f).textContent).toContain('22,609');
    expect(el(f).textContent).toContain('Not verified');
    expect(el(f).textContent).toContain('No rate');
    expect(api.hsnGet).toHaveBeenCalledWith('8507');
  });

  it('filters by status and verifies after a confirm', async () => {
    const f = create();
    const c = f.componentInstance;
    c.setStatus('notverified');
    expect(api.hsnList).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'notverified' }));
    await c.verify();
    expect(confirm).toHaveBeenCalled();
    expect(api.hsnVerify).toHaveBeenCalledWith(1);
  });

  it('a rate change is sent as entered; a refused new code says why', () => {
    const f = create();
    const c = f.componentInstance;
    c.saveRate({ hsnSacId: 1, fromDate: '2027-04-01', condType: 0, condValue: null, condText: null, gstRate: 12, cessType: 0, cessPercent: null, cessPerUnit: null, source: 'x', note: null, isVerified: true });
    expect(api.hsnAddRate).toHaveBeenCalled();
    c.newCode();
    c.patchCode({ code: '84151', description: 'x' });
    c.saveCode();
    expect(c.codeError()).toBe('The code is 2, 4, 6 or 8 digits.');
    expect(api.hsnSave).not.toHaveBeenCalled();
  });
});
