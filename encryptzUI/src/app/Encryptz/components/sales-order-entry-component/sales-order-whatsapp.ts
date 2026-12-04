/** Send via WhatsApp on a sales order, as on a quotation: the PDF's file name and the message typed into the chat. */
import { day, part, rupees } from '../crm-quotation-component/quotation-whatsapp';

/** "SO-0001_ABC-ENTERPRISES.pdf": the SO number, then the customer's name in capitals. */
export function salesOrderWhatsAppFileName(orderNo: string, customerName: string | null | undefined): string {
  const name = part(customerName).toUpperCase();
  return `${[part(orderNo) || 'Sales-Order', name].filter(Boolean).join('_')}.pdf`;
}

/** The message the chat opens with; the person attaches the downloaded PDF and presses Send. */
export function salesOrderWhatsAppMessage(o: {
  orderNo: string; orderDate?: string | null; paymentDueDate?: string | null; grandTotal?: number | null; customerName?: string | null;
}, companyName?: string | null): string {
  const dated = day(o.orderDate) ? ` dated ${day(o.orderDate)}` : '';
  const due = day(o.paymentDueDate) ? `, payment due by ${day(o.paymentDueDate)}` : '';
  return [
    `Dear ${(o.customerName ?? '').trim() || 'Customer'},`,
    `Please find attached our sales order ${o.orderNo}${dated} for ${rupees(o.grandTotal)}${due}.`,
    'Please let us know if you have any questions.',
    '',
    `Thank you${companyName?.trim() ? `,\n${companyName.trim()}` : '.'}`,
  ].join('\n');
}
