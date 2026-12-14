import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

export interface PrintLine {
  description: string;
  /** Smaller lines under the description: product details, MRP, HSN, warranty, serial numbers. */
  details: string[];
  rate: number;
  qty: number;
  /** The blue template's shorter lines (the product's own text and MRP); left out, it prints the details. */
  summary?: string[];
  /** Quantity x rate; discount and GST are shown in the totals. */
  amount: number;
}

export interface PrintDocument {
  title: string;
  /** Heading over the number and dates, e.g. QUOTATION DETAILS. */
  metaTitle?: string;
  metaRows: { label: string; value: string }[];
  /** The blue template's QUOTATION DETAILS rows; left out, it prints metaRows. */
  detailRows?: { label: string; value: string }[];
  billTo: { name: string; lines: string[]; phone?: string | null; email?: string | null; gstin?: string | null };
  /** Where the goods go, printed under the customer when it is not the billing address; blank = not printed. */
  deliveryAddress?: string | null;
  lines: PrintLine[];
  subTotal: number;
  discountTotal: number;
  /** The rates already contain GST: it is shown as included, not added. */
  pricesIncludeGst?: boolean;
  taxableTotal?: number;
  isInterState: boolean;
  cgst: number;
  sgst: number;
  igst: number;
  grandTotal: number;
  /** The document's own text, printed as it is even when blank. Left out, Print Settings is used. */
  terms?: string | null;
  warranty?: string | null;
  notes?: string | null;
  /** Print an IF REQUIRED list under the total: quotations only. */
  showOptionalItems?: boolean;
  /** The document's own IF REQUIRED parts, printed as they are even when blank. Left out (null), Print.OptionalItems is used. */
  optionalItems?: string | null;
}

/** The layouts a company can choose on Print Settings. */
export type PrintTemplate = 'classic' | 'blue';
export const PRINT_TEMPLATE_CHOICES = [
  { value: 'classic', label: 'Classic' },
  { value: 'blue', label: 'Blue, with the If Required list' },
];

/** One row of the IF REQUIRED list: "Outdoor Stand | 1200 | 1 Nos". */
export interface OptionalItem { description: string; rate: number; qty: string; amount: number; }

/** The login's company, used where Settings > Print is blank. */
export interface PrintCompany {
  name?: string | null;
  address?: string | null;
  phone?: string | null;
}

/** The bracket after an MSME number, e.g. " [Micro]". */
const MSME_NOTE = /\s*\[[^\]]*\]\s*$/;

const textLines =(value: string | null | undefined): string[] =>
  (value ?? '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);

/** The login's company, used where Print Settings is blank. */
export function printCompanyOf(auth: any): PrintCompany {
  const id = auth?.selectedCompanyId?.();
  const c = auth?.companyCard?.() ?? auth?.companies?.()?.find((x: any) => x.companyId === id);
  const user = auth?.currentUser?.();
  return {
    name: c?.companyName || user?.companyName || user?.CompanyName || '',
    address: [c?.address, c?.city].filter((p: string | null | undefined) => !!p?.trim()).join(', '),
    phone: c?.phoneNumber,
  };
}

/** Print.OptionalItems, one item per line: Description | Price | Quantity and unit. A line without a price is left out. */
export function parseOptionalItems(value: string | null | undefined): OptionalItem[] {
  return textLines(value).flatMap(line => {
    const [description = '', price = '', qty = ''] = line.split('|').map(p => p.trim());
    const rate = Number(price.replace(/[₹,\s]/g, ''));
    if (!description || !price || !Number.isFinite(rate)) return [];
    const count = Number(qty.match(/^\d+(\.\d+)?/)?.[0] ?? 1);
    return [{ description, rate, qty: qty || '1', amount: rate * count }];
  });
}

/** The smaller lines under a product, the same on the quotation and the sales order. */
export function printLineDetails(i: {
  productDescription?: string | null; mrp?: number | null; hsnSac?: string | null; gstPercent?: number | null;
  warrantyMonths?: number | null; brandModel?: string | null; serialNumbers?: string | null; warrantyEndDate?: string | null;
}): string[] {
  const tax = [i.hsnSac ? `HSN/SAC ${i.hsnSac}` : '', i.gstPercent != null ? `GST ${i.gstPercent}%` : ''].filter(Boolean).join(' · ');
  return [
    ...(i.brandModel?.trim() ? [i.brandModel.trim()] : []),
    ...textLines(i.productDescription),
    ...(i.mrp ? [`[MRP : ${i.mrp.toLocaleString('en-IN', { maximumFractionDigits: 2 })}/-]`] : []),
    ...(tax ? [tax] : []),
    ...(i.warrantyMonths ? [`Warranty ${i.warrantyMonths} months${i.warrantyEndDate ? ` (till ${i.warrantyEndDate})` : ''}`] : []),
    ...(i.serialNumbers ? [`SN: ${i.serialNumbers}`] : []),
  ];
}

/** Indian numbering: "Twenty Lakh Ninety One Thousand Five Hundred Rupees Only". */
export function amountInWords(amount: number): string {
  const paiseTotal = Math.round(Math.abs(amount) * 100);
  const rupees = Math.floor(paiseTotal / 100), paise = paiseTotal % 100;
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const two = (x: number): string => x < 20 ? ones[x] : tens[Math.floor(x / 10)] + (x % 10 ? ' ' + ones[x % 10] : '');
  const three = (x: number): string => [x >= 100 ? ones[Math.floor(x / 100)] + ' Hundred' : '', two(x % 100)].filter(Boolean).join(' ');
  const words = (x: number): string => {
    if (x === 0) return 'Zero';
    const crore = Math.floor(x / 10000000), lakh = Math.floor(x / 100000) % 100, thousand = Math.floor(x / 1000) % 100, rest = x % 1000;
    return [crore ? words(crore) + ' Crore' : '', lakh ? two(lakh) + ' Lakh' : '', thousand ? two(thousand) + ' Thousand' : '', three(rest)]
      .filter(Boolean).join(' ');
  };
  return `${words(rupees)} Rupees${paise ? ' and ' + two(paise) + ' Paise' : ''} Only`;
}

/** The A4 quotation / sales order. Printing and "Save as PDF" both use this one layout. */
@Component({
  selector: 'app-document-print',
  standalone: true,
  templateUrl: './document-print.html',
  styleUrl: './document-print.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DocumentPrintComponent {
  doc = input.required<PrintDocument>();
  settings = input<Record<string, string>>({});
  company = input<PrintCompany | null>(null);

  readonly words = computed(() => amountInWords(this.doc().grandTotal));
  readonly companyName = computed(() => this.s('Print.CompanyName') || this.company()?.name?.trim() || '');
  readonly addressLines = computed(() => {
    const own = textLines(this.s('Print.CompanyAddress'));
    return own.length ? own : textLines(this.company()?.address);
  });
  readonly phone = computed(() => this.s('Print.CompanyPhone') || this.company()?.phone?.trim() || '');
  readonly warranty = computed(() => textLines(this.doc().warranty ?? this.s('Print.Warranty')));
  readonly terms = computed(() => textLines(this.doc().terms ?? this.s('Print.Terms')));
  readonly closing = computed(() => textLines(this.s('Print.ClosingMessage')));
  /** The company's layout (Print.Template, 38_Print_Template.sql); blank or unknown prints the classic one. */
  readonly template = computed<PrintTemplate>(() => this.s('Print.Template').toLowerCase() === 'blue' ? 'blue' : 'classic');
  /** "UDYAM-KL-02-0075941 [Micro]": the number in bold, the bracket after it plain. */
  readonly msmeNumber = computed(() => this.s('Print.CompanyMSME').replace(MSME_NOTE, ''));
  readonly msmeNote = computed(() => { const m = this.s('Print.CompanyMSME').match(MSME_NOTE); return m ? ' ' + m[0].trim() : ''; });
  readonly optionalItems = computed(() => this.doc().showOptionalItems ? parseOptionalItems(this.doc().optionalItems ?? this.s('Print.OptionalItems')) : []);
  /** Rates that already hold GST, without a discount, need only the final amount. A tax invoice shows its GST. */
  readonly showTaxSummary = computed(() => !this.doc().pricesIncludeGst || !!this.doc().discountTotal);
  /** Warranty, terms or both, under one heading and one numbered list. */
  readonly termsHeading = computed(() => this.warranty().length ? 'Warranty, Terms & Conditions' : 'Terms & Conditions');
  readonly hasBank = computed(() => ['Holder', 'No', 'IFSC', 'Name'].some(k =>
    this.s(k === 'Holder' ? 'Print.BankAccountHolder' : k === 'No' ? 'Print.BankAccountNo' : k === 'IFSC' ? 'Print.BankIFSC' : 'Print.BankName')));
  readonly headerMode = computed(() => this.mode('Header'));
  readonly footerMode = computed(() => this.mode('Footer'));

  s(key: string): string { return (this.settings()[key] ?? '').trim(); }
  lines(key: string): string[] { return textLines(this.s(key)); }
  money(value: number): string {
    return (Number(value) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  /** A unit price: 36,500 or 1,234.50. */
  rate(value: number): string {
    return (Number(value) || 0).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }
  /** "Date:" and "Date" both print as "Date", beside one colon column. */
  label(value: string): string { return value.replace(/\s*:\s*$/, ''); }
  /** The blue layout prints the MRP with the rupee sign: [MRP : ₹ 75,567/-]. */
  detail(value: string): string { return value.replace(/^\[MRP : (?!₹)/, '[MRP : ₹ '); }

  private mode(part: 'Header' | 'Footer'): 'none' | 'text' | 'image' {
    const mode = this.s(`Print.${part}Mode`).toLowerCase();
    if (mode === 'image' && this.s(`Print.${part}Image`)) return 'image';
    if (mode === 'text' && this.s(`Print.${part}Text`)) return 'text';
    return 'none';
  }
}
