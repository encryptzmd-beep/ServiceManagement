import { StockGroup } from './StockReportModels';

/** Finance › Reports › Stock Analysis (page 47, ProjectDB 115). A value is null without the Stock Value right. */
export interface AnalysisItem { itemId: number; name: string; code: string | null; itemGroupId: number | null; unitSymbol: string; decimals: number; /** In stock. */ qty: number; }
export interface MovementRow extends AnalysisItem {
  value: number | null; wentOut: number; lastOut: string | null; /** Only while nothing ever went out. */ firstIn: string | null;
  /** 1 Fast, 2 Normal, 3 Slow, 4 Not moving, 5 Out of stock. */ moves: number; inMonth: number; /** Days the stock lasts. */ lasts: number | null;
}
export interface Movement { from: string; on: string; /** Fewer than asked when the branch had no stock before. */ days: number; asked: number; showValue: boolean; rows: MovementRow[]; groups: StockGroup[]; updating: string[]; }
export interface ReorderRow extends AnalysisItem {
  onOrder: number; onTheWay: number; wentOut: number; inMonth: number; itemLevel: number | null; /** This branch's own; null = the item's. */ branchLevel: number | null; minOrderQty: number | null;
  toOrder: number; supplierId: number | null; supplierName: string | null; lastDate: string | null; lastRate: number | null; amount: number | null;
}
export interface Reorder { on: string; showRate: boolean; rows: ReorderRow[]; groups: StockGroup[]; }
export interface AgeingRow extends AnalysisItem {
  value: number | null; /** 0-30, 31-60, 61-90, 91-180, over 180 days. */ ages: number[]; ageValues: number[] | null; oldest: string | null; opening: boolean;
}
export interface Ageing { on: string; showValue: boolean; rows: AgeingRow[]; groups: StockGroup[]; belowZero: number; belowZeroValue: number | null; updating: string[]; }
