import { describe, expect, it } from 'vitest';
import { canReopenSalesOrder } from '../../Models/SalesModels';

describe('reopen a sales order', () => {
  it('reopens only a billed order that has no despatch', () => {
    expect(canReopenSalesOrder('Billed', 0)).toBe(true);
    expect(canReopenSalesOrder('Billed', 1)).toBe(false);
    for (const s of ['Sales Order', 'Sales Confirmed', 'Despatched', 'Cancelled', null])
      expect(canReopenSalesOrder(s, 0)).toBe(false);
  });
});
