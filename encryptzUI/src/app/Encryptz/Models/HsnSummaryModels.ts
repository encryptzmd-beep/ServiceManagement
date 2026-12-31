import { Gstr1Figures } from './Gstr1Models';

/** HSN Summary (page 54, ProjectDB 129): what was sold and bought by HSN / SAC code and GST rate. */
export interface HsnSummaryQuery {
  gstin?: string | null; /** 0 = every branch of the GSTIN. */ locationId?: number; from?: string | null; to?: string | null; purchases?: boolean; /** 0 as on the item, 6 or 4. */ digits?: number; split?: boolean;
  code?: string; rate?: number; uqc?: string; reverseCharge?: boolean; registered?: boolean | null; search?: string; skip?: number; all?: boolean;
}
export interface HsnSummaryRow extends Gstr1Figures {
  /** null = B2B and B2C together. */ registered: boolean | null; /** Empty = the item has no code. */ hsnCode: string; description: string; /** NA = a service. */ uqc: string; qty: number; rate: number; reverseCharge: boolean; documents: number;
}
export interface HsnSummary {
  gstins: { gstin: string; state: string; branches: string[] }[]; gstin: string; branches: { locationId: number; name: string }[]; /** false = one branch at a time. */ mayAll: boolean;
  /** 0 = all. */ shownLocationId: number; locationId: number; /** Branches the person may not open: not in the figures. */ leftOut: string[]; from: string; to: string;
  rows: HsnSummaryRow[]; total: HsnSummaryRow; itemsWithoutCode: number; withoutTax: { hsnCode: string; rate: number; documents: number; taxable: number }[];
}
export interface HsnSummaryDoc extends Gstr1Figures {
  voucherId: number; voucherTypeId: number; transferId: number | null; locationId: number; branchName: string; voucherNo: string; voucherDate: string; /** The supplier's bill number. */ refNo: string | null;
  partyName: string | null; gstin: string | null; itemId: number; itemName: string; qty: number;
}
export interface HsnSummaryDocs { rows: HsnSummaryDoc[]; count: number; total: HsnSummaryRow; }
