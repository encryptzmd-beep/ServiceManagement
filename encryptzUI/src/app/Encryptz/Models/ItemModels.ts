import { ItemStockUse } from './StockOpeningModels';
/** Finance › Masters › Items (page 23): FinanceItemsController, ProjectDB 86. */

/** Kind 1 goods, 2 services; source P products, S spare parts, F Finance only; groupId 0 = Primary. */
export interface ItemListQuery { kind?: number | null; source?: string | null; groupId?: number | null; find?: string; showInactive?: boolean; skip?: number; take?: number; }

export interface ItemListRow {
  itemId: number; kind: number; name: string; code: string | null; barcode: string | null; itemGroupId: number | null; groupName: string | null;
  baseUnitId: number; unitSymbol: string; hsnCode: string | null; taxability: number; salesRate: number | null; mrp: number | null;
  productMasterId: number | null; sparePartId: number | null; isActive: boolean; total: number;
  /** Opening stock of all branches (null = none). */
  stockQty?: number | null;
  /** GST today from the tenant's HSN list ("18%", "5% / 18%", "Exempt", "" = none). */
  gstText: string;
  /** The HSN has more than one rate today; gstRateChoice = the rate chosen on the item. */
  gstMulti?: boolean;
  gstRateChoice?: number | null;
}
export interface ItemCounts { allCount: number; goods: number; services: number; fromProducts: number; fromSpareParts: number; financeOnly: number; }
export interface ItemList { counts: ItemCounts; rows: ItemListRow[]; total: number; }

export interface ItemUnit { itemUnitId?: number; unitId: number; unitSymbol?: string | null; factor: number; isPurchaseDefault: boolean; isSalesDefault: boolean; }

export interface Item {
  itemId: number; kind: number; name: string; code: string | null; barcode: string | null; itemGroupId: number | null; groupName?: string | null;
  description: string | null; baseUnitId: number; unitSymbol?: string | null; reportUnitId: number | null; hsnCode: string | null;
  /** 1 Taxable, 2 Exempt, 3 Nil rated, 4 Non-GST. */ taxability: number;
  /** 1 Inputs, 2 Capital goods, 3 Ineligible. */ itcType: number;
  maintainStock: boolean; costing: number | null; trackBatch: boolean; trackExpiry: boolean; trackSerial: boolean; negativeStock: number | null;
  /** Months of warranty from the day of the sale; empty = the linked product's, 0 = none. */ warrantyMonths?: number | null; linkWarrantyMonths?: number | null;
  reorderLevel: number | null; minOrderQty: number | null; purchaseRate: number | null; salesRate: number | null; mrp: number | null; ratesIncludeGst: boolean;
  /** The GST rate chosen when the HSN has more than one rate today (null = none chosen). */
  gstRateChoice?: number | null;
  productMasterId: number | null; sparePartId: number | null; linkName?: string | null; linkCode?: string | null;
  isActive: boolean; version?: number | null; units: ItemUnit[];
}
export interface ItemDetail { item: Item; gstText: string; hsnDescription: string | null; gstComing: string | null; stock?: ItemStockUse[]; gstOptions?: ItemGstOption[]; }
/** One rate of an HSN today, when the code has more than one (the item chooses). */
export interface ItemGstOption { rate: number; text: string; isVerified: boolean; }

export interface ItemGroup { itemGroupId: number; parentId: number | null; parentName?: string | null; name: string; isActive: boolean; itemCount?: number; version?: number | null; }
export interface ItemUnitOption { unitId: number; symbol: string; name: string; uqcCode: string | null; decimals: number; isActive: boolean; }
export interface ItemPage { groups: ItemGroup[]; units: ItemUnitOption[]; costing: string; negative: string; trackingAllowed: boolean; hsnMode: string; }

export interface ItemErpSummary { products: number; spareParts: number; linked: number; waiting: number; fromErpDone: boolean; }
export interface ItemFromErpResult { made: number; summary: ItemErpSummary; }
export interface ItemLink { itemId: number; name: string; code: string | null; groupName: string | null; unitSymbol: string; hsnCode: string | null; taxability: number; isActive: boolean; gstText: string; }
