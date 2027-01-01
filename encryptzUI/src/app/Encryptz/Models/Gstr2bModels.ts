import { Gstr1Figures } from './Gstr1Models';

/** GSTR-2B Reconciliation (page 55, ProjectDB 130): what the suppliers filed beside the purchases in the books. */
export interface Gstr2bDoc extends Gstr1Figures {
  key: string; ym: number; /** 1 invoice, 2 credit note, 3 debit note, 4 import of goods, 5 credit from a distributor. */ kind: number; number: string; date: string; amount: number; reverseCharge: boolean; creditAvailable: boolean;
  /** false = it is in the GSTR-2B of another month. */ inMonth: boolean;
}
export interface Gstr2bBill extends Gstr1Figures {
  voucherId: number; voucherTypeId: number; transferId: number | null; locationId: number; branchName: string; voucherNo: string; voucherDate: string; /** The supplier's number and date. */ number: string | null; date: string | null;
  amount: number; reverseCharge: boolean; /** Credit taken: 0 none, 1 a part, 2 all. */ credit: number; /** false = entered in another month. */ inMonth: boolean;
}
export interface Gstr2bRow {
  key: string; /** 1 different, 2 perhaps the same, 3 GSTR-2B only, 4 books only, 5 agreed, 6 accepted, 7 not ours, 8 only listed. */ state: number; supplier: string; gstin: string | null; doc: Gstr2bDoc | null; bill: Gstr2bBill | null; text: string;
  partyLedgerId: number | null; decisionId: number | null; /** 1 same bill, 2 not the same bill, 3 accepted, 4 not ours. */ decisionKind: number; reason: string | null; byName: string | null; decidedAt: string | null;
}
export interface Gstr2bTotal extends Gstr1Figures { documents: number; }
export interface Gstr2bFile { fileId: number; ym: number; generatedOn: string | null; fileName: string; documents: number; taxable: number; tax: number; importedAt: string; importedByName: string | null; }
export interface Gstr2b {
  gstins: { gstin: string; state: string; branches: string[] }[]; gstin: string; locationId: number; ym: number; /** null = this month is not imported. */ file: Gstr2bFile | null; /** A later month is imported. */ later: boolean;
  rows: Gstr2bRow[]; inFile: Gstr2bTotal; inBooks: Gstr2bTotal; agreed: Gstr2bTotal; toLookAt: number; onlyListed: number;
}
export interface Gstr2bImport { gstin: string; files: { name: string; content: string }[]; }
export interface Gstr2bPreview {
  fileName: string; gstin: string; state: string; ym: number; generatedOn: string | null; invoices: number; creditNotes: number; debitNotes: number; imports: number; distributed: number; taxable: number; tax: number; importedBefore: string | null; notRead: string[];
}
export interface Gstr2bDecide { gstin: string; ym: number; kind: number; docKey?: string | null; voucherId?: number | null; reason?: string | null; }
export interface Gstr2bChoice { voucherId: number; voucherNo: string; voucherDate: string; number: string | null; partyName: string | null; taxable: number; tax: number; }
