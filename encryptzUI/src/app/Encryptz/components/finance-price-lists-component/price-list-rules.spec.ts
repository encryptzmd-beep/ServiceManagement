import { PriceRateRow } from '../../Models/PriceListModels';
import { categoryTag, changesProblem, descendants, differs, groupProblem, listLabel, listProblem, netRate, parseRate, priceImportRows, vsSales } from './price-list-rules';

const row = (change: Partial<PriceRateRow> = {}): PriceRateRow => ({
  itemId: 4, code: 'SAC-15', name: 'Split AC', kind: 1, groupName: 'Split', unitSymbol: 'NOS', salesRate: 41000, rate: 39500, discountPct: null,
  fromDate: '2027-01-01', slabList: [{ fromQty: 5, rate: 38900, discountPct: null }], total: 1, ...change,
});
const g = (itemGroupId: number, parentId: number | null, name: string, change: object = {}) =>
  ({ itemGroupId, parentId, parentName: null, name, isActive: true, itemCount: 0, totalCount: 0, categoryLevel: 0, version: 1, ...change });

describe('price-list-rules', () => {
  it('reads a typed rate: empty is cleared, commas allowed, two decimals', () => {
    expect(parseRate('')).toBeNull();
    expect(parseRate(' 41,500.456 ')).toBe(41500.46);
    expect(parseRate('abc')).toBeNaN();
    expect(netRate(240, 2)).toBe(235.2);
    expect(netRate(null, 2)).toBeNull();
  });

  it('a change only counts when it differs from the saved rate or slab', () => {
    expect(differs(row(), { itemId: 4, fromQty: 0, rate: 39500, discountPct: null })).toBe(false);
    expect(differs(row(), { itemId: 4, fromQty: 0, rate: 39000, discountPct: null })).toBe(true);
    expect(differs(row(), { itemId: 4, fromQty: 5, rate: 38900, discountPct: null })).toBe(false);
    expect(differs(row(), { itemId: 4, fromQty: 10, rate: 38000, discountPct: null })).toBe(true);
  });

  it('checks the changes before a save', () => {
    expect(changesProblem([], '2027-01-01')).toBe('No rate is changed.');
    expect(changesProblem([{ itemId: 4, fromQty: 0, rate: 1, discountPct: null }], '')).toContain('Choose the date');
    expect(changesProblem([{ itemId: 4, fromQty: 0, rate: NaN, discountPct: null }], '2027-01-01')).toContain('must be a number');
    expect(changesProblem([{ itemId: 4, fromQty: 0, rate: 1, discountPct: 120 }], '2027-01-01')).toContain('0 to 100');
    expect(changesProblem([{ itemId: 4, fromQty: 0, rate: null, discountPct: null }], '2027-01-01')).toBeNull();
  });

  it('reads the import sheet: titles skipped, bad numbers refused later', () => {
    const rows = priceImportRows([['Code', 'Rate', 'Discount %', 'From qty'], ['CR-220', '215', '2%', ''], [], ['CR-220', 'x', '', 10]]);
    expect(rows).toEqual([
      { line: 2, code: 'CR-220', rate: 215, discountPct: 2, fromQty: null },
      { line: 4, code: 'CR-220', rate: -1, discountPct: null, fromQty: 10 },
    ]);
  });

  it('checks a list: unique name, the default is active and for all branches', () => {
    const lists = [{ priceListId: 1, name: 'Retail', locationId: null, ratesIncludeGst: false, isDefault: true, isActive: true }];
    const p = { priceListId: 0, name: ' retail ', locationId: null, ratesIncludeGst: false, isDefault: false, isActive: true };
    expect(listProblem(p, lists)).toBe('"Retail" is already a price list.');
    expect(listProblem({ ...p, name: 'Dealer', isDefault: true, locationId: 3 }, lists)).toBe('The default list is for all branches.');
    expect(listProblem({ ...p, name: 'Dealer' }, lists)).toBeNull();
    expect(listLabel({ ...p, name: 'Dealer', locationName: 'Koratty' })).toBe('Dealer · Koratty');
  });

  it('checks a group: no loop, a unique name, no deactivating with items', () => {
    const groups = [g(1, null, 'Air Conditioners', { totalCount: 2 }), g(2, 1, 'Split', { itemCount: 1, totalCount: 1 }), g(3, 2, 'Inverter')];
    expect([...descendants(groups, 1)].sort()).toEqual([1, 2, 3]);
    expect(groupProblem({ itemGroupId: 1, name: 'Air Conditioners', parentId: 3, isActive: true }, groups)).toBe('A group cannot go under itself or one of its own sub-groups.');
    expect(groupProblem({ itemGroupId: 0, name: 'split', parentId: null, isActive: true }, groups)).toBe('"Split" is already an item group.');
    expect(groupProblem({ itemGroupId: 2, name: 'Split', parentId: 1, isActive: false }, groups)).toBe('Split still has 1 active item. Move them to another group, or deactivate them, first.');
    expect(groupProblem({ itemGroupId: 3, name: 'Inverter', parentId: 2, isActive: false }, groups)).toBeNull();
    expect(categoryTag(1)).toBe('Category');
    expect(categoryTag(2)).toBe('Sub-category');
  });

  it('vsSales: the net against the sales rate in %, none without either', () => {
    expect(vsSales(215, 240)).toBe(-10.4);
    expect(vsSales(260, 240)).toBe(8.3);
    expect(vsSales(null, 240)).toBeNull();
    expect(vsSales(200, 0)).toBeNull();
    expect(vsSales(200, null)).toBeNull();
  });
});
