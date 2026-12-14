import { describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { ApiService } from '../../Services/API/api-service';
import { AuthService } from '../../Auth/auth-service';
import { DespatchFilter, ServiceDespatchFilter, ServiceDespatchItem } from '../../Models/ApiModels';
import { DespatchListComponent } from './despatch-list-component';

const row = (no: string, over = {}) => ({ despatchId: +no.slice(-2), despatchNo: no, despatchDate: '2026-12-14', status: 'Despatched', orderNo: 'SO-0057', customerName: 'Anitha Menon', unitCount: 2, despatchMode: 'Courier', trackingNo: 'AWB1', ...over });
const gone = row('DSP-0042', { status: 'Cancelled', cancelledAt: '2026-12-14T16:20:00', cancelledByName: 'Vishnu Prasad', cancelReason: 'Wrong serial numbers entered' });

// Despatch list: cancelled ones stay, marked, in a list of their own
describe('despatch list: cancelled despatches', () => {
  function make(cancelled: object[], service: Partial<ServiceDespatchItem>[] = []) {
    const getDespatches = vi.fn((f: DespatchFilter) => {
      const items = f.status === 'Cancelled' ? cancelled : [row('DSP-0043'), row('DSP-0041')];
      return of({ items, totalCount: items.length, pageNumber: 1, pageSize: 20 });
    });
    const getServiceDespatches = vi.fn((f: ServiceDespatchFilter) => {
      const items = service.filter(s => (f.stage === 'Cancelled') === (s.status === 'Cancelled') && f.stage !== 'Pending');
      return of({ success: true, data: { items, totalCount: items.length } });
    });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [DespatchListComponent],
      providers: [
        provideRouter([]),
        { provide: ApiService, useValue: { getDespatches, getServiceDespatches, getSalesOrders: () => of({ items: [], totalCount: 0 }) } },
        { provide: AuthService, useValue: { userRole: () => 'CompanyAdmin' } },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({}) } } },
      ],
    });
    const f = TestBed.createComponent(DespatchListComponent);
    f.detectChanges();
    f.componentInstance.setTab('despatched');
    f.detectChanges();
    return { f, c: f.componentInstance, el: f.nativeElement as HTMLElement, getDespatches };
  }

  it('none cancelled: the screen is as it was', () => {
    const t = make([]);
    expect(t.el.querySelector('.seg')).toBeNull();
    expect(t.el.querySelectorAll('tbody tr').length).toBe(2);
  });

  it('shows Despatched 2 | Cancelled 1, and the cancelled one with who, when and why', () => {
    const t = make([gone]);
    const seg = () => [...t.el.querySelectorAll<HTMLButtonElement>('.seg button')];
    expect(seg().map(b => b.textContent!.trim())).toEqual(['Despatched 2', 'Cancelled 1']);
    seg()[1].click();
    t.f.detectChanges();
    const cells = t.el.querySelector('tbody tr.off')!.textContent!;
    for (const text of ['DSP-0042', '14 Dec 2026, 4:20 PM', 'Vishnu Prasad', 'Wrong serial numbers entered']) expect(cells).toContain(text);
    // the numbers at the top still leave it out
    expect(t.c.totalCount()).toBe(2);
    expect(t.c.despatches().length).toBe(2);
    seg()[0].click();
    t.f.detectChanges();
    expect(t.el.querySelector('tbody tr.off')).toBeNull();
  });

  it('a spare part: Cancel only when it is switched on and really despatched', () => {
    const { c } = make([]);
    const part = { sourceType: 'Spare', sourceId: 5, serviceDespatchId: 3, status: 'Dispatched', cancelEnabled: true, partName: 'Capacitor 45 MFD', quantity: 2, complaintNumber: 'CMP-2026-0148', technicianName: 'Sijo Kochi' } as ServiceDespatchItem;
    expect(c.canCancel(part)).toBe(true);
    expect(c.canCancel({ ...part, cancelEnabled: false })).toBe(false);
    expect(c.canCancel({ ...part, serviceDespatchId: null })).toBe(false);
    expect(c.canCancel({ ...part, status: 'Cancelled' })).toBe(false);
    expect(c.cancelAbout(part)).toBe('Capacitor 45 MFD × 2 · CMP-2026-0148 · Sijo Kochi');
    expect(c.cancelEffects(part)[0].strong).toBe('Approved');
    expect(c.cancelEffects({ ...part, sourceType: 'Repair' })[0].strong).toBe('Repaired');
  });

  it('spare parts: the Cancelled tab lists two cancelled despatches of one request', () => {
    const part = { sourceType: 'Spare' as const, sourceId: 5, status: 'Cancelled', partName: 'Capacitor', quantity: 1, cancelReason: 'Wrong technician' };
    const t = make([], [{ ...part, despatchNo: 'SDP-1' }, { ...part, despatchNo: 'SDP-2' }]);
    t.c.setSource('spare');
    t.f.detectChanges();
    const tab = [...t.el.querySelectorAll<HTMLButtonElement>('.tab')].find(b => b.textContent!.includes('Cancelled'))!;
    expect(tab.textContent).toContain('2');
    tab.click();
    t.f.detectChanges();
    expect(t.el.querySelectorAll('tbody tr.off').length).toBe(2);
  });
});
