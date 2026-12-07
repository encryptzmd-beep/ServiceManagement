import { describe, expect, it } from 'vitest';
import { orderChangeState } from './quotation-order-change';

const q = (o: any) => ({ quotationId: 2, quotationNo: 'QT-0001', revisionNo: 2, status: 'Draft', isLatest: true, leadStatus: 'Converted',
  salesOrderId: 19, orderNo: 'SO-20261207-0018', orderStatus: 'Sales Confirmed', orderChangeBlock: null, isOrderChange: false, canReviseForOrder: false, ...o });

describe('quotation order change', () => {
  it('offers Revise on the accepted revision of a converted lead', () => {
    const s = orderChangeState(q({ status: 'Accepted', canReviseForOrder: true }) as any);
    expect(s).toEqual({ canRevise: true, isChange: false, orderNo: 'SO-20261207-0018', salesOrderId: 19, block: '' });
  });

  it('marks a draft or sent revision after the accepted one as a change of the order', () => {
    expect(orderChangeState(q({ isOrderChange: true }) as any).isChange).toBe(true);
    expect(orderChangeState(q({ isOrderChange: true, status: 'Sent' }) as any).isChange).toBe(true);
    // replaced or cancelled: no longer
    expect(orderChangeState(q({ isOrderChange: true, isLatest: false }) as any).isChange).toBe(false);
    expect(orderChangeState(q({ isOrderChange: true, status: 'Cancelled' }) as any).isChange).toBe(false);
  });

  it('says why a billed or despatched order cannot be changed', () => {
    const s = orderChangeState(q({ status: 'Accepted', canReviseForOrder: true, orderChangeBlock: 'Sales order SO-1 is billed. Reopen it for changes first' }) as any);
    expect(s.block).toBe('Sales order SO-1 is billed. Reopen it for changes first');
  });

  it('offers nothing for a quotation of an open lead, or before script 48', () => {
    const s = orderChangeState({ quotationId: 1, status: 'Sent', isLatest: true, leadStatus: 'Quotation' } as any);
    expect(s).toEqual({ canRevise: false, isChange: false, orderNo: '', salesOrderId: null, block: '' });
    expect(orderChangeState(null).canRevise).toBe(false);
  });
});
