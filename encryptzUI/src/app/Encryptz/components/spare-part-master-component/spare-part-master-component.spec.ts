import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';

import { SparePart, SparePartMasterComponent, sparePricing } from './spare-part-master-component';

describe('SparePartMasterComponent', () => {
  let component: SparePartMasterComponent;
  let fixture: ComponentFixture<SparePartMasterComponent>;
  let finance: { itemLink: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    finance = { itemLink: vi.fn(() => of({ success: true, message: '', data: null })) };
    await TestBed.configureTestingModule({
      imports: [SparePartMasterComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), { provide: FinanceService, useValue: finance }],
    }).compileComponents();

    fixture = TestBed.createComponent(SparePartMasterComponent);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  const relay = { sparePartId: 8, partName: 'Compressor relay', partNumber: 'CR-220', stockQuantity: 4, unitPrice: 180, isActive: true, hsnSac: '8536', gstPercent: 18, mrp: 260, salesRate: 240 } as SparePart;

  it('editing a spare part with a Finance item shows the Finance tab with the item; none when Finance is off', () => {
    finance.itemLink.mockReturnValueOnce(of({ success: true, message: '', data: { itemId: 12, name: 'Compressor relay', code: 'CR-220', groupName: 'Spare parts', unitSymbol: 'NOS', hsnCode: '8536', taxability: 1, isActive: true, gstText: '18%' } }));
    component.openEditModal(relay);
    fixture.detectChanges();
    expect(finance.itemLink).toHaveBeenCalledWith({ sparePartId: 8 });
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.sp-tabs')!.textContent).toContain('Finance');
    component.modalTab.set('finance');
    fixture.detectChanges();
    expect(el.querySelector('.fin-kv')!.textContent).toContain('8536 · 18%');
    expect(el.querySelector('.fin-link')!.textContent).toContain('Open in Finance');

    finance.itemLink.mockReturnValueOnce(throwError(() => ({ status: 403 })));
    component.openEditModal(relay);
    fixture.detectChanges();
    expect(el.querySelector('.sp-tabs')).toBeNull();
    expect(component.modalTab()).toBe('details');
  });
});

describe('sparePricing', () => {
  const part = (over: Partial<SparePart>): SparePart => ({
    sparePartId: 0, partName: 'Drive Belt', partNumber: '', stockQuantity: 0, unitPrice: 0, isActive: true, ...over
  });

  it('sends empty fields as null', () => {
    expect(sparePricing(part({ hsnSac: '  ', gstPercent: null, mrp: '' as unknown as number, salesRate: null })))
      .toEqual({ hsnSac: null, gstPercent: null, mrp: null, salesRate: null });
  });

  it('keeps filled-in values', () => {
    expect(sparePricing(part({ hsnSac: ' 8504 ', gstPercent: 18, mrp: 1200, salesRate: 1100 })))
      .toEqual({ hsnSac: '8504', gstPercent: 18, mrp: 1200, salesRate: 1100 });
  });

  it('refuses a wrong HSN code, GST rate or a negative price', () => {
    expect(sparePricing(part({ hsnSac: '85A4' }))).toBe('HSN/SAC code must be 2 to 8 digits');
    expect(sparePricing(part({ gstPercent: 7 }))).toBe('GST rate must be one of 0, 0.1, 0.25, 1.5, 3, 5, 6, 12, 18, 28 or 40 percent');
    expect(sparePricing(part({ mrp: -1 }))).toBe('MRP cannot be negative');
    expect(sparePricing(part({ salesRate: -5 }))).toBe('Sales rate cannot be negative');
  });
});
