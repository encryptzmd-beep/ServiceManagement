/** GSTR-1 (page 51, ProjectDB 119): the return of outward supplies of a GSTIN. */
export interface Gstr1Query { gstin?: string | null; ym?: number | null; quarter?: boolean; section?: string; search?: string; skip?: number; all?: boolean; }
export interface Gstr1Figures { taxable: number; igst: number; cgst: number; sgst: number; cess: number; }
export interface Gstr1Section extends Gstr1Figures { id: string; table: string; name: string; hint: string; documents: number; }
export interface Gstr1Doc extends Gstr1Figures {
  voucherId: number; voucherTypeId: number; /** 1 invoice, 2 credit note, 3 invoice to another branch, 4 credit note of goods taken back. */ kind: number; transferId: number | null; locationId: number; branchName: string;
  voucherNo: string; voucherDate: string; partyName: string | null; gstin: string | null; placeOfSupply: string | null; rate: number; note: string | null; amount: number;
}
export interface Gstr1Docs { section: Gstr1Section; rows: Gstr1Doc[]; count: number; total: Gstr1Figures; }
export interface Gstr1Hsn extends Gstr1Figures { registered: boolean; hsnCode: string; description: string; uqc: string; qty: number; rate: number; }
export interface Gstr1Issued { docNum: number; name: string; locationId: number; branchName: string; seriesName: string | null; fromNo: string; toNo: string; total: number; cancelled: number; issued: number; }
export interface Gstr1Check {
  mustCorrect: boolean; voucherId: number | null; voucherTypeId: number; transferId: number | null; voucherNo: string | null; voucherDate: string | null; partyName: string | null; partyLedgerId: number | null;
  itemId: number | null; locationId: number; branchName: string | null; text: string; fix: 'ledger' | 'voucher' | 'item' | 'shipping' | null;
}
export interface ShippingBill { voucherId: number; voucherNo?: string | null; portCode: string | null; billNo: string | null; billDate: string | null; }
export interface Gstr1 {
  gstins: { gstin: string; state: string; branches: string[] }[]; gstin: string; locationId: number; ym: number; quarter: boolean; from: string; to: string;
  sections: Gstr1Section[]; total: Gstr1Section; salesTaxable: number; branchTaxable: number; branchDocuments: number;
  checks: Gstr1Check[]; hsn: Gstr1Hsn[]; issued: Gstr1Issued[]; shippingBills: ShippingBill[];
}
export interface Gstr1File { fileName: string; json: string; }
