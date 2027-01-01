import { GOODS, SERVICE, blankItem, cleanItem, groupTree, itemProblem, money, sourceOf, taxabilityName } from './item-rules';

import { hsnTyped, notInHsnList } from './item-rules';
describe('a typed HSN (deep test, issue 7)', () => {
  it('is compared without spaces and dots, and named when it is not in the list', () => {
    expect(hsnTyped(' 8415.10 10 ')).toBe('84151010');
    expect(notInHsnList(' 99999 ')).toBe('HSN "99999" is not in your HSN list. Pick one from the list, or clear it.');
  });
});

describe('item rules', () => {
  const item = (change: object = {}) => ({ ...blankItem(4), name: 'Split AC 1.5 ton', ...change });

  it('a blank item is goods, taxable, keeps stock, in Primary', () => {
    const f = blankItem(4);
    expect(f.kind).toBe(GOODS);
    expect(f.taxability).toBe(1);
    expect(f.maintainStock).toBe(true);
    expect(f.itemGroupId).toBeNull();
    expect(f.baseUnitId).toBe(4);
  });

  it('refuses what the API refuses, in plain words', () => {
    expect(itemProblem(item())).toBeNull();
    expect(itemProblem(item({ name: '  ' }))).toBe('Enter the item name.');
    expect(itemProblem(item({ baseUnitId: 0 }))).toBe('Choose the base unit.');
    expect(itemProblem(item({ hsnCode: '84A5' }))).toBe('HSN/SAC is 2 to 8 digits.');
    expect(itemProblem(item({ hsnCode: '998719' }))).toBe('Goods need an HSN code; 99… is a SAC for services.');
    expect(itemProblem(item({ kind: SERVICE, hsnCode: '8415', maintainStock: false }))).toBe('A service needs a SAC (99…).');
    expect(itemProblem(item({ kind: SERVICE, hsnCode: '9987 19', maintainStock: false }))).toBeNull();
    expect(itemProblem(item({ trackExpiry: true }))).toBe('Track expiry needs Track batch.');
    expect(itemProblem(item({ maintainStock: false, trackSerial: true }))).toBe('Batch and serial numbers need Maintain stock.');
    expect(itemProblem(item({ mrp: -1 }))).toBe('MRP must be between 0 and 9,999,999,999.99.');
    expect(itemProblem(item({ reorderLevel: -2 }))).toBe('Reorder level cannot be less than 0.');
    for (const warrantyMonths of [-1, 601, 1.5]) expect(itemProblem(item({ trackSerial: true, warrantyMonths }))).toBe('Warranty is 0 to 600 months.');
    expect(itemProblem(item({ trackSerial: true, warrantyMonths: 0 }))).toBeNull();
    expect([true, false].map(trackSerial => cleanItem(item({ trackSerial, warrantyMonths: 12 })).warrantyMonths)).toEqual([12, null]);     // only with serial numbers
  });

  it('checks the other units: not the base unit, no repeats, factor above 0, one default each', () => {
    const u = (unitId: number, factor = 10, p = false, s = false) => ({ unitId, unitSymbol: 'U' + unitId, factor, isPurchaseDefault: p, isSalesDefault: s });
    expect(itemProblem(item({ units: [u(4)] }))).toBe('The base unit cannot be added again.');
    expect(itemProblem(item({ units: [u(5), u(5)] }))).toBe('U5 is already in the list.');
    expect(itemProblem(item({ units: [u(5, 0)] }))).toBe('The factor must be more than 0.');
    expect(itemProblem(item({ units: [u(5, 10, true), u(6, 2, true)] }))).toBe('Only one unit can be the purchase default.');
    expect(itemProblem(item({ units: [u(5)], reportUnitId: 7 }))).toBe('The GST report unit must be the base unit or one of the other units.');
    expect(itemProblem(item({ units: [u(5, 12, true, true)], reportUnitId: 5 }))).toBeNull();
  });

  it('cleans what is sent: trimmed, empty is null, a service carries no stock fields', () => {
    const c = cleanItem(item({ kind: SERVICE, name: '  AC service visit ', code: ' ', hsnCode: '9987.19', trackBatch: true, reorderLevel: 5, reportUnitId: 4 }));
    expect(c.name).toBe('AC service visit');
    expect(c.code).toBeNull();
    expect(c.hsnCode).toBe('998719');
    expect(c.maintainStock).toBe(false);
    expect(c.trackBatch).toBe(false);
    expect(c.reorderLevel).toBeNull();
    expect(c.reportUnitId).toBeNull();
  });

  it('shows the groups as a tree, sorted, sub-groups under their parent', () => {
    const g = (itemGroupId: number, name: string, parentId: number | null = null) => ({ itemGroupId, name, parentId, isActive: true });
    const t = groupTree([g(1, 'Spare parts'), g(2, 'Split', 3), g(3, 'Air conditioners'), g(4, 'Window', 3), g(5, 'Lost', 99)]);
    expect(t.map(x => '-'.repeat(x.depth) + x.group.name)).toEqual(['Air conditioners', '-Split', '-Window', 'Lost', 'Spare parts']);
  });

  it('names the source, taxability and money', () => {
    expect(sourceOf({ productMasterId: 3, sparePartId: null })).toBe('Product');
    expect(sourceOf({ productMasterId: null, sparePartId: 8 })).toBe('Spare part');
    expect(sourceOf({ productMasterId: null, sparePartId: null })).toBe('Finance');
    expect(taxabilityName(3)).toBe('Nil rated');
    expect(money(null)).toBe('—');
    expect(money(42500)).toBe('42,500.00');
  });
});
