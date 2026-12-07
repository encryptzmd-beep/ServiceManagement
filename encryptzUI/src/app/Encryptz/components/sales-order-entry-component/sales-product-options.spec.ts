import { describe, expect, it } from 'vitest';
import { productAndSpareOptions, salesProductOptions, spareIdOf, spareProductOptions } from './sales-product-options';

const p = (o: any) => ({ productMasterId: 1, productName: 'Split AC 1.5T', productCode: 'AC-15', brand: 'Voltas', model: '185V', mrp: 42500, ...o });

describe('sales product options', () => {
  it('shows the name, then code · brand · model, and the sales rate with the MRP under it', () => {
    expect(salesProductOptions([p({ salesRate: 39999 })] as any)).toEqual([
      { value: 1, label: 'Split AC 1.5T', sub: 'AC-15 · Voltas · 185V', aside: 'Rate ₹39,999.00', asideSub: 'MRP ₹42,500.00' },
    ]);
  });

  it('charges the MRP when there is no sales rate', () => {
    expect(salesProductOptions([p({ salesRate: null })] as any)[0])
      .toEqual(expect.objectContaining({ aside: 'Rate ₹42,500.00', asideSub: 'MRP ₹42,500.00' }));
  });

  it('leaves out empty parts and shows a zero rate', () => {
    expect(salesProductOptions([p({ productCode: '', brand: null, model: ' ', mrp: null })] as any)[0])
      .toEqual({ value: 1, label: 'Split AC 1.5T', sub: '', aside: 'Rate ₹0.00', asideSub: 'MRP ₹0.00' });
  });
});

describe('spare part options', () => {
  const s = (o: any) => ({ productMasterId: 0, sparePartId: 7, itemType: 'Spare', productName: 'Compressor Relay', productCode: 'CR-10',
    brand: '', model: '', category: 'Spare Parts', mrp: 450, salesRate: 400, warrantyMonths: 0, stockQuantity: 12, ...o });

  it('offers a spare part as minus its id, marked as a spare part with its stock and rate', () => {
    expect(spareProductOptions([s({})] as any)).toEqual([
      { value: -7, label: 'Compressor Relay', sub: 'Spare part · CR-10 · Stock 12', aside: 'Rate ₹400.00', asideSub: 'MRP ₹450.00' },
    ]);
  });

  it('lists spare parts among the products by name, a product before a spare of the same name', () => {
    const list = productAndSpareOptions(
      [p({ productMasterId: 1, productName: 'Ceiling Fan' }), p({ productMasterId: 2, productName: 'Split AC 1.5T' }), p({ productMasterId: 3, productName: 'Water Purifier' })] as any,
      [s({ sparePartId: 7, productName: 'compressor relay' }), s({ sparePartId: 8, productName: 'Remote Control' }), s({ sparePartId: 9, productName: 'Split AC 1.5T' })] as any);
    expect(list.map(o => o.value)).toEqual([1, -7, -8, 2, -9, 3]);
  });

  it('tells a spare part value from a product value', () => {
    expect(spareIdOf(-7)).toBe(7);
    expect(spareIdOf(3)).toBeNull();
    expect(spareIdOf(0)).toBeNull();
  });
});
