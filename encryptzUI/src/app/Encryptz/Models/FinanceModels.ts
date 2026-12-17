// Finance (application ACCOUNTS). Page 1: Finance Settings. Mirrors EncryptzBL/DTO's/FinanceDtos.cs.

export interface FinanceMe { userId: number; isOwner: boolean; enabled: boolean; }

export interface FinancialYearDto { finYearId: number; name: string; startDate: string; endDate: string; isBooksStartYear: boolean; }

export interface FinanceSettingsDto {
  /** Key → value, e.g. "Stock.Negative" → "Warn". */
  values: Record<string, string>;
  years: FinancialYearDto[];
  lastChangedBy?: string | null;
  lastChangedAt?: string | null;
}

export interface FinanceBranchDto {
  locationId: number;
  locationName: string;
  /** Short code used in voucher numbers (HO, CLT). */
  locationCode?: string | null;
  isActive: boolean;
  isHeadOffice: boolean;
  gstin?: string | null;
  /** 1 Regular, 2 Composition, 3 Unregistered. */
  gstRegType?: number | null;
  legalName?: string | null;
  tradeName?: string | null;
  stateCode?: string | null;
  invoiceAddress?: string | null;
  invoicePin?: string | null;
}

export interface CostCentreDto { costCentreId: number; locationId: number; code?: string | null; name: string; isDefault: boolean; isActive: boolean; }

export interface FinProjectDto {
  finProjectId: number;
  costCentreId: number;
  locationId: number;
  code?: string | null;
  name: string;
  customerLedgerId?: number | null;
  startDate?: string | null;
  endDate?: string | null;
  /** 1 Active, 2 Closed. */
  status: number;
  isDefault: boolean;
  isActive: boolean;
}

export interface FinanceStructureDto { branches: FinanceBranchDto[]; costCentres: CostCentreDto[]; projects: FinProjectDto[]; }

export interface VoucherSeriesDto {
  seriesId: number;
  voucherTypeId: number;
  voucherTypeName: string;
  locationId: number;
  locationName: string;
  locationCode?: string | null;
  name: string;
  prefixText?: string | null;
  suffixText?: string | null;
  separator?: string | null;
  includeBranch: boolean;
  /** 0 none, 1 27-28, 2 2027-28, 3 2728. */
  fyFormat: number;
  includeMonth: boolean;
  partOrder: string;
  digits: number;
  startNo: number;
  /** 0 never, 1 yearly, 2 monthly. */
  restartOn: number;
  /** 1 automatic, 2 automatic + manual override, 3 manual. */
  method: number;
  renumberOn: boolean;
  preventDuplicate: boolean;
  allowedRoleIds?: string | null;
  isDefault: boolean;
  isActive: boolean;
  lastNo: number;
  nextNumber: string;
}

export interface UserSeriesDefaultDto { userId: number; voucherTypeId: number; locationId: number; seriesId?: number | null; fullName?: string | null; }
export interface VoucherTypeDto { voucherTypeId: number; name: string; shortCode?: string; }
export interface FinanceUserDto { userId: number; fullName: string; }
export interface FinanceRoleDto { roleId: number; roleName: string; }

export interface VoucherSeriesListDto {
  series: VoucherSeriesDto[];
  userDefaults: UserSeriesDefaultDto[];
  types: VoucherTypeDto[];
  users: FinanceUserDto[];
  roles: FinanceRoleDto[];
}

export interface SeriesPreviewDto { nextNumber: string; length: number; longestLength: number; maxLength: number; problem?: string | null; }

export interface ApprovalRuleDto {
  approvalRuleId: number;
  voucherTypeId: number;
  voucherTypeName?: string;
  /** 0 = all branches. */
  locationId: number;
  minAmount: number;
  approverRoleId: number;
  isActive: boolean;
}

export interface FinanceAuditDto {
  auditId: number;
  entityName: string;
  entityId: number;
  action: string;
  /** JSON [{ field, old, new }]. */
  changes: string;
  userName?: string | null;
  at: string;
}
