import { parseOptionalItems } from './document-print';

describe('parseOptionalItems', () => {
  it('reads Description | Price | Quantity, one item per line', () => {
    expect(parseOptionalItems('Outdoor Stand 1 Ton | 1,200 | 1 Nos\nExtra Copper Piping | ₹ 1800 | 2 Mtr')).toEqual([
      { description: 'Outdoor Stand 1 Ton', rate: 1200, qty: '1 Nos', amount: 1200 },
      { description: 'Extra Copper Piping', rate: 1800, qty: '2 Mtr', amount: 3600 },
    ]);
  });

  it('counts one when no quantity is given, and skips a line without a price', () => {
    expect(parseOptionalItems('Stand | 500\nJust a note\nBad | abc | 1')).toEqual([
      { description: 'Stand', rate: 500, qty: '1', amount: 500 },
    ]);
  });
});
