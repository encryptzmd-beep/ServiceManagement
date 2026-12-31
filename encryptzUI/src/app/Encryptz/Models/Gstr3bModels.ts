import { Gstr1Check, Gstr1Doc, Gstr1Figures } from './Gstr1Models';

/** GSTR-3B (page 52, ProjectDB 120): tax on sales, input tax credit and what is to be paid, of a GSTIN. */
export interface Gstr3bTax { igst: number; cgst: number; sgst: number; cess: number; }
/** 1 import of goods, 2 ISD, 3 taken back for good, 4 taken back for now, 5 taken again, 6 credit from the month before, 7 interest, 8 late fee. */
export interface Gstr3bAmount extends Gstr3bTax { kind: number; }
export interface Gstr3bLine extends Gstr1Figures { id: string; table: string; group: string; name: string; hasValue: boolean; hasTax: boolean; typed: boolean; isTotal: boolean; documents: number; }
export interface Gstr3bDoc extends Gstr1Doc { partyRefNo: string | null; }
export interface Gstr3bDocs { line: Gstr3bLine; rows: Gstr3bDoc[]; count: number; total: Gstr1Figures; }
export interface Gstr3bPay {
  tax: string; onSales: number; reverseCharge: number; byIgst: number; byCgst: number; bySgst: number; byCess: number; interest: number; lateFee: number; cash: number;
  before: number; ofMonth: number; used: number; left: number;
}
export type Gstr3bCheck = Omit<Gstr1Check, 'fix'> & { fix: 'ledger' | 'voucher' | 'gstr1' | 'gstr2b' | 'journal' | null };
export interface Gstr3b {
  gstins: { gstin: string; state: string; branches: string[] }[]; gstin: string; locationId: number; ym: number; quarter: boolean; from: string; to: string;
  lines: Gstr3bLine[]; pay: Gstr3bPay[]; amounts: Gstr3bAmount[]; checks: Gstr3bCheck[]; outsidePurchases: number;
}
