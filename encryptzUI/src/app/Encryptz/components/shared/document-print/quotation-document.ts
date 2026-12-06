import { QuotationDto } from '../../../Models/CrmModels';
import { showDate } from '../../crm-shell-component/crm-ui';
import { PrintDocument, printLineDetails } from './document-print';

const shown = (value?: string | null): string => (value ? showDate(value) : '');
const joined = (...parts: (string | null | undefined)[]): string => parts.filter(p => !!p && p.trim()).join(', ');

/** A saved quotation as the print and the PDF show it. */
export function quotationPrintDocument(x: QuotationDto): PrintDocument {
  return {
    title: 'QUOTATION',
    metaTitle: 'Quotation Details',
    metaRows: [
      { label: 'Quote No.', value: `${x.quotationNo} / R${x.revisionNo}` },
      { label: 'Quote Ref.', value: x.referenceNo ?? '' },
      { label: 'Date:', value: shown(x.quoteDate) },
      { label: 'Payment Due Date:', value: shown(x.paymentDueDate) },
      { label: 'Valid up to', value: shown(x.validUntil) },
    ],
    // the blue template: the first issue prints its number alone, a revision adds / R2
    detailRows: [
      { label: 'Quote No.', value: x.revisionNo > 1 ? `${x.quotationNo} / R${x.revisionNo}` : x.quotationNo },
      ...(x.referenceNo?.trim() ? [{ label: 'Quote Ref.', value: x.referenceNo ?? '' }] : []),
      { label: 'Quote Date', value: shown(x.quoteDate) },
      { label: 'Valid Up To', value: shown(x.validUntil) },
      { label: 'Payment Due', value: shown(x.paymentDueDate) },
    ],
    billTo: {
      name: x.contactName,
      lines: [x.address, joined(x.city, x.state, x.pinCode)].filter((l): l is string => !!l?.trim()),
      phone: x.mobile, email: x.email, gstin: x.customerGstin,
    },
    deliveryAddress: x.deliveryAddress ?? null,
    lines: x.items.map(i => ({
      description: i.productName,
      details: printLineDetails(i),
      summary: printLineDetails({ productDescription: i.productDescription, mrp: i.mrp }),
      rate: i.rate, qty: i.qty, amount: i.qty * i.rate,
    })),
    subTotal: x.subTotal, discountTotal: x.discountTotal, taxableTotal: x.taxableTotal,
    pricesIncludeGst: !!x.pricesIncludeGst, isInterState: x.isInterState,
    cgst: x.cgst, sgst: x.sgst, igst: x.igst, grandTotal: x.grandTotal,
    terms: x.terms ?? '', warranty: x.warrantyText ?? '',
    showOptionalItems: true,
    // null only when the company database has no script 39: the Print Settings list is printed then
    optionalItems: x.optionalItems ?? null,
  };
}
