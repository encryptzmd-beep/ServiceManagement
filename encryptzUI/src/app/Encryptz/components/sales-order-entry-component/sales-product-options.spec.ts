import { describe, expect, it } from 'vitest';
import { salesProductOptions } from './sales-product-options';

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
