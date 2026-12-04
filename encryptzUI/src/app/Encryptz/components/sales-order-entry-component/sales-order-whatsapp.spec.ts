import { salesOrderWhatsAppFileName, salesOrderWhatsAppMessage } from './sales-order-whatsapp';

describe('sales order WhatsApp', () => {
  it('names the PDF by the SO number and the customer in capitals', () => {
    expect(salesOrderWhatsAppFileName('SO-0001', 'Arya Hareendranath')).toBe('SO-0001_ARYA-HAREENDRANATH.pdf');
    expect(salesOrderWhatsAppFileName('SO/0012', '')).toBe('SO-0012.pdf');
    expect(salesOrderWhatsAppFileName('', null)).toBe('Sales-Order.pdf');
  });

  it('writes the message with the date, total, due date and company', () => {
    const text = salesOrderWhatsAppMessage(
      { orderNo: 'SO-0001', orderDate: '2026-12-04', paymentDueDate: '2026-12-19', grandTotal: 48500, customerName: 'Gilesh Mathew' }, 'NNV');
    expect(text).toBe([
      'Dear Gilesh Mathew,',
      'Please find attached our sales order SO-0001 dated 4 Dec 2026 for Rs. 48,500.00, payment due by 19 Dec 2026.',
      'Please let us know if you have any questions.',
      '',
      'Thank you,\nNNV',
    ].join('\n'));
  });

  it('leaves out what the bill does not have', () => {
    const text = salesOrderWhatsAppMessage({ orderNo: 'SO-0002', grandTotal: 1200 });
    expect(text).toContain('Dear Customer,');
    expect(text).toContain('our sales order SO-0002 for Rs. 1,200.00.');
    expect(text.endsWith('Thank you.')).toBe(true);
  });
});
