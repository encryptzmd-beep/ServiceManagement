import { QuotationDto } from '../../Models/CrmModels';

/**
 * A quotation whose lead was converted can still change its sales order until that order is billed or despatched
 * (48_Change_Before_Despatch.sql decides; this only says what the screen offers):
 * - the accepted revision offers Revise (a new draft revision; the order is unchanged until it is put on it);
 * - that draft or sent revision offers Update sales order, which puts its lines on the same order.
 */
export interface OrderChangeState {
  /** The accepted revision may be revised to change the order. */
  canRevise: boolean;
  /** This revision changes the order: it can be edited, sent or cancelled, and put on the order. */
  isChange: boolean;
  /** The order this is about, for the link and the button. */
  orderNo: string;
  salesOrderId: number | null;
  /** Why the order cannot take the change now (billed, despatched…), or ''. */
  block: string;
}

export function orderChangeState(q: QuotationDto | null | undefined): OrderChangeState {
  const orderNo = (q?.orderNo ?? '').trim();
  const salesOrderId = q?.salesOrderId ?? null;
  const block = (q?.orderChangeBlock ?? '').trim();
  return {
    canRevise: !!q && !!q.canReviseForOrder && q.status === 'Accepted',
    isChange: !!q && !!q.isOrderChange && !!q.isLatest && (q.status === 'Draft' || q.status === 'Sent'),
    orderNo,
    salesOrderId,
    block,
  };
}
