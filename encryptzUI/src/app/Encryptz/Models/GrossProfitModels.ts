import { StockGroup } from './StockReportModels';

// ── Finance › Reports › Gross Profit (page 48): ProjectDB 116 ──

/** Sales without GST, less what the goods cost. */
export interface ProfitFigures {
  sales: number; cost: number; profit: number;
  /** Percent of the sales; null when nothing was sold. */
  margin: number | null;
  /** Only services or notes without goods: there is no cost. */
  noCost: boolean;
}
export interface ProfitTotals extends ProfitFigures { vouchers: number; belowCount: number; belowLoss: number; }
export interface ProfitInvoiceRow extends ProfitFigures {
  voucherId: number; voucherTypeId: number; voucherNo: string | null; voucherDate: string; partyLedgerId: number | null;
  /** 1 invoice, 2 sales return, 3 credit or debit note without goods. */
  kind: number;
  partyName: string | null; projectName: string | null; salesmanName: string | null;
  /** Goods on it have no cost yet: listed, but in no total. */
  costUnknown: boolean;
  items: string | null;
}
export interface ProfitItemRow extends ProfitFigures {
  /** Null = credit and debit notes without goods. */
  itemId: number | null; name: string | null; code: string | null; itemGroupId: number | null; unitSymbol: string | null; decimals: number | null; qty: number;
}
export interface ProfitProjectRow extends ProfitFigures { finProjectId: number | null; name: string | null; costCentre: string | null; vouchers: number;
  /** Goods issued to the project less what came back, at cost (page 49). It is not in the cost. */
  material: number; afterMaterial: number; afterMargin: number | null;
}
export interface ProfitLine extends ProfitFigures { lineNum: number; itemId: number | null; name: string | null; unitSymbol: string | null; qty: number; costUnknown: boolean; }
export interface ProfitLeftOut { voucherNo: string | null; sales: number; items: string | null; vouchers: number; }
export interface GrossProfit {
  from: string; to: string; totals: ProfitTotals;
  invoices: ProfitInvoiceRow[] | null; items: ProfitItemRow[] | null; projects: ProfitProjectRow[] | null;
  leftOut: ProfitLeftOut[]; groups: StockGroup[]; updating: string[];
}
export interface GrossProfitQuery { from: string; to: string; view: string; itemId?: number | null; projectId?: number | null; }
