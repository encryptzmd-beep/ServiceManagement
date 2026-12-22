import { batchFrom, batchVouchers, endsText, everyText, narrationOn, statusText } from './recurring-rules';

describe('recurring rules', () => {
  it('says how often and until when', () => {
    expect(everyText({ frequency: 3, dayOfMonth: 1 })).toBe('Month, day 1');
    expect(everyText({ frequency: 4, dayOfMonth: 31 })).toBe('Quarter, day 31 (last)');
    expect(everyText({ frequency: 2, dayOfMonth: 5 })).toBe('Week');
    expect(endsText({ endDate: '2027-03-31', maxRuns: null } as any)).toBe('31-03-2027');
    expect(endsText({ endDate: null, maxRuns: 12 } as any)).toBe('after 12');
    expect(endsText({ endDate: null, maxRuns: null } as any)).toBe('—');
  });

  it('reads the state of a schedule', () => {
    expect(statusText({ isActive: true, nextDate: '2027-01-01' })).toBe('Active');
    expect(statusText({ isActive: false, nextDate: '2027-01-01' })).toBe('Paused');
    expect(statusText({ isActive: true, nextDate: null } as any)).toBe('Finished');
  });

  it('names where a batch came from and its vouchers', () => {
    expect(batchFrom({ source: 1, sourceVoucherNo: 'JV/0012', scheduleName: null } as any)).toBe('Duplicate JV/0012');
    expect(batchFrom({ source: 2, sourceVoucherNo: null, scheduleName: 'Office rent' } as any)).toBe('Office rent');
    const v = (n: number) => ({ voucherNo: `JV/00${n}` });
    expect(batchVouchers({ vouchers: [v(13), v(14)] } as any)).toBe('JV/0013, JV/0014');
    expect(batchVouchers({ vouchers: [v(13), v(14), v(15), v(16), v(17)] } as any)).toBe('JV/0013, JV/0014, JV/0015 + 2 more');
  });

  it('fills {month} in the narration for the date', () => {
    expect(narrationOn('Rent for {month}', '2027-01-01')).toBe('Rent for January 2027');
    expect(narrationOn('Rent', '2027-01-01')).toBe('Rent');
    expect(narrationOn(null, '2027-01-01')).toBe('');
  });
});
