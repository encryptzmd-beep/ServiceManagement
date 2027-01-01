import { ProfitLeftOut } from './GrossProfitModels';

// ── Finance › Reports › Project Statement (page 50): ProjectDB 118 ──

/** Profit = income − goods sold − material − expenses. */
export interface ProjectFigures { income: number; goods: number; material: number; expenses: number; profit: number; /** Percent of the income; null without income. */ margin: number | null; }
/** One project within one cost centre; finProjectId 0 = not for a project. */
export interface ProjectStatementRow extends ProjectFigures { finProjectId: number; costCentreId: number; }
export interface ProjectStatementProject { finProjectId: number; name: string; costCentreId: number; customerName: string | null; startDate: string | null; endDate: string | null; isOpen: boolean; }
export interface ProjectStatementCentre { costCentreId: number; name: string; isDefault: boolean; }
export interface ProjectStatementBase { from: string; to: string; projects: ProjectStatementProject[]; costCentres: ProjectStatementCentre[]; leftOut: ProfitLeftOut[]; updating: string[]; total: ProjectFigures; }
export interface ProjectStatementList extends ProjectStatementBase { rows: ProjectStatementRow[]; }
export interface ProjectStatementLine {
  finProjectId: number;
  /** 1 income, 2 goods sold, 3 material, 4 expenses. */
  section: number;
  /** L a ledger, I an item, G the goods sold. */
  kind: string; refId: number; name: string | null; qty: number; unitSymbol: string | null; decimals: number | null; amount: number;
  /** 0 = only an opening balance. */
  vouchers: number; voucherNo: string | null; noCost: boolean;
}
export interface ProjectStatementMonth { ym: number; income: number; cost: number; profit: number; }
export interface ProjectStatementBills { finProjectId: number; invoices: number; /** Null: a customer is not kept bill by bill. */ due: number | null; }
export interface ProjectStatement extends ProjectStatementBase { lines: ProjectStatementLine[]; months: ProjectStatementMonth[]; bills: ProjectStatementBills[]; }
export interface ProjectStatementVoucher {
  /** Null = the opening balance. */
  voucherId: number | null; voucherTypeId: number | null; typeName: string | null; voucherNo: string | null; voucherDate: string; partyName: string | null; narration: string | null; qty: number; amount: number; withItems: boolean;
}
export interface ProjectStatementQuery { from?: string; to?: string; whole?: boolean; projects?: string; costCentreId?: number | null; section?: number; kind?: string; refId?: number; }
