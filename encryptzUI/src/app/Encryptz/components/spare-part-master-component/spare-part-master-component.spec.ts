import { ComponentFixture, TestBed } from '@angular/core/testing';

import { SparePart, SparePartMasterComponent, sparePricing } from './spare-part-master-component';

describe('SparePartMasterComponent', () => {
  let component: SparePartMasterComponent;
  let fixture: ComponentFixture<SparePartMasterComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SparePartMasterComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(SparePartMasterComponent);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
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
    expect(sparePricing(part({ gstPercent: 7 }))).toBe('GST rate must be 0, 5, 12, 18 or 28 percent');
    expect(sparePricing(part({ mrp: -1 }))).toBe('MRP cannot be negative');
    expect(sparePricing(part({ salesRate: -5 }))).toBe('Sales rate cannot be negative');
  });
});
