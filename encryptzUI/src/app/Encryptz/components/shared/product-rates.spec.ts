import { describe, expect, it } from 'vitest';
import { isSparePart, itemKey } from './product-rates';

describe('product search rows', () => {
  it('tells a spare part from a product', () => {
    expect(isSparePart({ itemType: 'Spare', sparePartId: 4 })).toBe(true);
    expect(isSparePart({ itemType: null, sparePartId: null })).toBe(false);
    expect(isSparePart({ itemType: 'Spare', sparePartId: 0 })).toBe(false);
  });

  it('gives a product and a spare part with the same number different keys', () => {
    expect(itemKey({ productMasterId: 4 })).toBe('p4');
    expect(itemKey({ productMasterId: 0, itemType: 'Spare', sparePartId: 4 })).toBe('s4');
  });
});
