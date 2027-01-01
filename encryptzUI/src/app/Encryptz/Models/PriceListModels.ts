/** Finance › Masters › Item Groups and Price Lists (page 24): FinanceItemGroupsController, FinancePriceListsController, ProjectDB 87. */
import { ItemGroup } from './ItemModels';

/** categoryLevel: 0 Finance only, 1 a product category, 2 a product sub-category. */
export interface ItemGroupTreeRow {
  itemGroupId: number; parentId: number | null; parentName: string | null; name: string; isActive: boolean;
  itemCount: number; totalCount: number; categoryLevel: number; version: number | null;
}
export interface ItemGroupTree { groups: ItemGroupTreeRow[]; primaryCount: number; }

export interface PriceList {
  priceListId: number; name: string; locationId: number | null; locationName?: string | null; ratesIncludeGst: boolean;
  isDefault: boolean; isActive: boolean; rateCount?: number; partyCount?: number; version?: number | null;
}
export interface PriceListBranch { locationId: number; locationName: string; }
export interface PriceListPage { lists: PriceList[]; branches: PriceListBranch[]; groups: ItemGroup[]; }

/** groupId: null all, 0 Primary, else the group with its sub-groups. asOn: yyyy-MM-dd. */
export interface PriceRateQuery { asOn?: string; groupId?: number | null; find?: string; withRate?: boolean; skip?: number; take?: number; }
export interface PriceSlab { fromQty: number; rate: number | null; discountPct: number | null; }
export interface PriceRateRow {
  itemId: number; code: string | null; name: string; kind: number; groupName: string | null; unitSymbol: string | null;
  salesRate: number | null; rate: number | null; discountPct: number | null; fromDate: string | null; slabList: PriceSlab[]; total: number;
}
export interface PriceRateGrid { rows: PriceRateRow[]; total: number; }
/** rate null = back to the item's rate from the date; fromQty 0 = any quantity. */
export interface PriceRateSaveRow { itemId: number; fromQty: number; rate: number | null; discountPct: number | null; }
export interface PriceFill { asOn?: string; sourceListId: number | null; percent: number; round: number; groupId?: number | null; find?: string; onlyEmpty: boolean; }
export interface PriceFillRow { itemId: number; name: string; oldRate: number | null; newRate: number; }
export interface PriceImportRow {
  line: number; code: string | null; rate: number | null; discountPct: number | null; fromQty: number | null;
  itemId?: number | null; name?: string | null; oldRate?: number | null; ready?: boolean; problem?: string | null;
}
