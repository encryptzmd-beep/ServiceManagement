import { HsnRateAdd } from '../../../Models/HsnModels';
import { cessText, condText, dmy, importRows, inForce, isoDate, rateProblem, rateText, splitText } from './hsn-rules';

const rate = (c: Partial<HsnRateAdd> = {}): HsnRateAdd => ({ hsnSacId: 1, fromDate: '2027-04-01', condType: 0, condValue: null, condText: null, gstRate: 18,
  cessType: 0, cessPercent: null, cessPerUnit: null, source: '12/2027-CT(Rate)', note: null, isVerified: false, ...c });

describe('hsn-rules', () => {
  it('writes rates, splits, conditions and cess as people read them', () => {
    expect(rateText(18, 18)).toBe('18%');
    expect(rateText(5, 18)).toBe('5% / 18%');
    expect(rateText(null, null)).toBe('—');
    expect(splitText(18)).toBe('9 + 9');
    expect(splitText(0.25)).toBe('0.125 + 0.125');
    expect(condText({ condType: 1, condValue: 2500, condText: null })).toBe('Sale value up to ₹2,500');
    expect(condText({ condType: 0, condValue: null, condText: null })).toBe('Always');
    expect(cessText({ cessType: 3, cessPercent: 12, cessPerUnit: 4170 })).toBe('12% + ₹4,170 / unit');
    expect(dmy('2025-09-22T00:00:00')).toBe('22-09-2025');
    expect(inForce({ fromDate: '2025-09-22', toDate: '2027-03-31' }, '2026-12-22')).toBe(true);
    expect(inForce({ fromDate: '2027-04-01', toDate: null }, '2026-12-22')).toBe(false);
  });

  it('checks a rate change as the API does', () => {
    expect(rateProblem(rate(), true)).toBeNull();
    expect(rateProblem(rate({ gstRate: 35 }), true)).toContain('must be one of');
    expect(rateProblem(rate({ source: ' ' }), true)).toContain('Enter the source');
    expect(rateProblem(rate({ source: null }), false)).toBeNull();
    expect(rateProblem(rate({ condType: 2 }), true)).toBe('Enter the sale value the condition compares with.');
    expect(rateProblem(rate({ fromDate: '2017-06-30' }), true)).toContain('01-07-2017');
    expect(rateProblem(rate({ cessType: 1 }), true)).toBe('Enter the cess % (up to 300).');
  });

  it('reads an import sheet: skips the title row and empty rows, takes dates in both forms', () => {
    const rows = importRows([
      ['Code', 'Type', 'Description'],
      ['8507', 'G', 'Electric accumulators', 'NOS', '01-04-2027', '12%', '', '', '12/2027-CT(Rate)', 'yes'],
      [],
      ['998719', 'Service', '', '', new Date('2027-04-01T00:00:00Z'), 'abc'],
    ]);
    expect(rows.length).toBe(2);
    expect(rows[0]).toEqual(expect.objectContaining({ rowNumber: 2, code: '8507', kind: 'G', fromDate: '2027-04-01', gstRate: 12, verified: true }));
    expect(rows[1]).toEqual(expect.objectContaining({ rowNumber: 4, kind: 'S', description: null, fromDate: '2027-04-01', gstRate: -1 }));   // a bad number is refused by the API
    expect(isoDate('2027-4-1')).toBeNull();
    expect(isoDate('1/4/2027')).toBe('2027-04-01');
  });
});
