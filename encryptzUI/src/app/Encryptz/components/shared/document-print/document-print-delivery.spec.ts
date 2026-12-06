import { TestBed } from '@angular/core/testing';
import { DocumentPrintComponent, PrintDocument } from './document-print';
import { quotationPrintDocument } from './quotation-document';
import { QuotationDto } from '../../../Models/CrmModels';

const doc = (deliveryAddress: string | null): PrintDocument => ({
  title: 'TAX INVOICE', metaRows: [{ label: 'Invoice No.', value: 'INV-0016' }],
  billTo: { name: 'Lakshmi Nair', lines: ['TC 12/345, MG Road', 'Kochi, Kerala, 682016'], phone: '9000011111' },
  deliveryAddress,
  lines: [{ description: 'Hamster 1.5 Ton', details: [], rate: 30000, qty: 1, amount: 30000 }],
  subTotal: 30000, discountTotal: 0, isInterState: false, cgst: 2700, sgst: 2700, igst: 0, grandTotal: 35400,
});

function render(d: PrintDocument, template: string): string {
  TestBed.configureTestingModule({ imports: [DocumentPrintComponent] });
  const f = TestBed.createComponent(DocumentPrintComponent);
  f.componentRef.setInput('doc', d);
  f.componentRef.setInput('settings', { 'Print.Template': template });
  f.detectChanges();
  return (f.nativeElement as HTMLElement).textContent ?? '';
}

describe('delivery address on the printed document', () => {
  for (const template of ['classic', 'blue']) {
    it(`${template}: prints the delivery address under the billing address`, () => {
      const text = render(doc('Site 4, Infopark Phase 2, Kakkanad 682042'), template);
      expect(text).toContain('TC 12/345, MG Road');
      expect(text).toContain('Delivery Address');
      expect(text).toContain('Site 4, Infopark Phase 2, Kakkanad 682042');
    });

    it(`${template}: prints nothing extra without one`, () => {
      expect(render(doc(null), template)).not.toContain('Delivery Address');
    });
  }

  it('a quotation carries its delivery address to the print', () => {
    const q = {
      quotationNo: 'QT-0007', revisionNo: 1, quoteDate: '2026-12-07', contactName: 'Lakshmi Nair', mobile: '9000011111', email: '',
      address: 'TC 12/345, MG Road', city: 'Kochi', state: 'Kerala', pinCode: '682016', items: [],
      subTotal: 0, discountTotal: 0, taxableTotal: 0, isInterState: false, cgst: 0, sgst: 0, igst: 0, grandTotal: 0,
      deliveryAddress: 'Site 4, Infopark',
    } as unknown as QuotationDto;
    expect(quotationPrintDocument(q).deliveryAddress).toBe('Site 4, Infopark');
  });
});
