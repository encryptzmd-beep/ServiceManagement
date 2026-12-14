import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { ApiService } from '../../Services/API/api-service';
import { DialogService } from '../../Services/dialog-service';
import { DespatchEntryComponent } from './despatch-entry-component';

const despatch = (over = {}) => ({
  despatchId: 42, despatchNo: 'DSP-0042', despatchDate: '2026-12-14', status: 'Despatched', salesOrderId: 57, orderNo: 'SO-0057', orderDate: '2026-12-14',
  grandTotal: 86500, customerId: 1, customerName: 'Anitha Menon', createdAt: '2026-12-14', cancelEnabled: true,
  installationComplaintId: 148, installationComplaintNo: 'CMP-2026-0148', installationStatus: 'New', assignedTechnicians: 'Sijo Kochi', ...over,
});

// Despatch details: the Cancel button, what it says, and a cancelled despatch read only
describe('despatch details: cancel', () => {
  function make(over = {}, units = 2) {
    const detail = { despatch: despatch(over), units: Array.from({ length: units }, (_, i) => ({ despatchItemId: i, serialNumber: `SN-${i}`, warrantyMonths: 12, warrantyStatus: 'In Warranty' })) };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [DespatchEntryComponent],
      providers: [
        provideRouter([]),
        { provide: ApiService, useValue: { getDespatch: () => of({ success: true, data: detail }), getSalesDocuments: () => of({ success: true, data: [] }), getTechnicians: () => of({ data: [] }) } },
        { provide: DialogService, useValue: {} },
        { provide: ActivatedRoute, useValue: { snapshot: { data: { mode: 'view' }, paramMap: convertToParamMap({ id: '42' }) } } },
      ],
    });
    const f = TestBed.createComponent(DespatchEntryComponent);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    return { c: f.componentInstance, el, has: (t: string) => [...el.querySelectorAll('button')].some(b => b.textContent!.includes(t)) };
  }

  it('switched off: no button, the page is as it was', () => {
    const t = make({ cancelEnabled: false });
    expect(t.has('Cancel despatch')).toBe(false);
    expect(t.has('Add Technician')).toBe(true);
  });

  it('switched on: the button, and what will be taken back', () => {
    const t = make();
    expect(t.has('Cancel despatch')).toBe(true);
    expect(t.c.cancelEffects().map(e => e.text + (e.strong ?? '') + (e.rest ?? ''))).toEqual([
      'Bill SO-0057 goes back to Billed and waits for despatch',
      "2 units leave the customer's products; their warranty ends",
      'The serial numbers can be used again',
      'Installation ticket CMP-2026-0148 is cancelled; Sijo Kochi is taken off it',
    ]);
  });

  it('one unit and no installation job', () => {
    const t = make({ installationComplaintId: null }, 1);
    expect(t.c.cancelEffects()[1].text).toBe("1 unit leaves the customer's products; its warranty ends");
    expect(t.c.cancelEffects().length).toBe(3);
  });

  it('cancelled: who, when, why and the later despatch; nothing to change', () => {
    const t = make({ status: 'Cancelled', cancelledAt: '2026-12-14T16:20:00', cancelledByName: 'Vishnu Prasad', cancelReason: 'Wrong serial numbers entered', laterDespatchId: 43, laterDespatchNo: 'DSP-0043' });
    const banner = t.el.querySelector('.cancel-banner')!.textContent!.replace(/\s+/g, ' ');
    expect(banner).toContain('Cancelled on 14 Dec 2026, 4:20 PM by Vishnu Prasad. Reason: Wrong serial numbers entered');
    expect(banner).toContain('despatched again as DSP-0043');
    for (const b of ['Cancel despatch', 'Add Technician', 'Assign Technician']) expect(t.has(b)).toBe(false);
    expect(t.el.querySelector('input[type=file]')).toBeNull();
  });
});
