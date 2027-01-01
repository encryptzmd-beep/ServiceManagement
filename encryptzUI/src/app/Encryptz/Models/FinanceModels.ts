// Finance (application ACCOUNTS). Page 1: Finance Settings. Mirrors EncryptzBL/DTO's/FinanceDtos.cs.

/** Add (create) and change or deactivate (edit) on one Finance page: the same rights the save is checked against. */
export interface FinanceRights { view?: boolean; create: boolean; edit: boolean; /** The fourth tick: cancel a voucher. */ delete?: boolean; }
export interface FinanceMe { userId: number; isOwner: boolean; enabled: boolean; groups?: FinanceRights; ledgers?: FinanceRights; openings?: FinanceRights; units?: FinanceRights; godowns?: FinanceRights; salesman?: FinanceRights; auditTrail?: FinanceRights; /** GSTR-1 (MainDB 138). */ gstr1?: FinanceRights; /** GSTR-3B (MainDB 139): edit saves the other amounts. */ gstr3b?: FinanceRights; /** Filed Returns (MainDB 140): edit marks a return filed or a change reported. */ gstFiled?: FinanceRights; /** HSN Summary (MainDB 141). */ hsnSummary?: FinanceRights; /** GSTR-2B Reconciliation (MainDB 142): create imports, edit matches and accepts. */ gstr2b?: FinanceRights; /** Bank Reconciliation (MainDB 143): create imports a statement, edit clears, matches and changes templates. */ bankRec?: FinanceRights; /** Cheque Register (MainDB 144): create enters a bounce, delete undoes one. */ cheques?: FinanceRights; /** Voucher Number Gaps (MainDB 145): create writes a reason. */ numberGaps?: FinanceRights; stockAnalysis?: FinanceRights; /** Gross Profit (MainDB 135): shows what the goods cost. */ grossProfit?: FinanceRights; journal?: FinanceRights; contra?: FinanceRights; receipt?: FinanceRights; payment?: FinanceRights; ledgerReport?: FinanceRights; daybook?: FinanceRights; trialBalance?: FinanceRights; cashBank?: FinanceRights; profitLoss?: FinanceRights; balanceSheet?: FinanceRights; voucherRegister?: FinanceRights; outstanding?: FinanceRights; accounts?: FinanceRights; creditNote?: FinanceRights; debitNote?: FinanceRights; recurring?: FinanceRights; hsn?: FinanceRights; items?: FinanceRights; itemGroups?: FinanceRights; priceLists?: FinanceRights; booksLock?: FinanceRights; purchaseOrder?: FinanceRights; goodsReceived?: FinanceRights; purchase?: FinanceRights; purchaseReturn?: FinanceRights; salesInvoice?: FinanceRights; deliveryNote?: FinanceRights; salesReturn?: FinanceRights; salesRegister?: FinanceRights; purchaseRegister?: FinanceRights; stockSummary?: FinanceRights; /** What stock costs, on the Stock Summary. */ stockValue?: FinanceRights; closingStock?: FinanceRights; /** Physical Stock (MainDB 126): edit also adjusts the stock. */ physicalStock?: FinanceRights; /** Godown Transfer (MainDB 127). */ godownTransfer?: FinanceRights; stockJournal?: FinanceRights; bom?: FinanceRights; /** Branch Transfer (MainDB 130): create also receives and takes back. */ branchTransfer?: FinanceRights; /** Job Work (MainDB 131): create also receives. */ jobWork?: FinanceRights; /** Project Material (MainDB 136): create also takes back. */ projectMaterial?: FinanceRights; /** Project Statement (MainDB 137): shows what a project cost. */ projectStatement?: FinanceRights; /** Batch / Expiry (MainDB 132). */ batchExpiry?: FinanceRights; /** Serial Tracking (MainDB 133). */ serialTracking?: FinanceRights; /** Books lock: no voucher dated on or before this day (yyyy-MM-dd…) is added, changed or cancelled. */ lockedUpTo?: string | null; /** How Finance looks for this person (MainDB 121): navy, teal, light or dark. */ theme?: string; }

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
  /** The LUT / bond for exports and SEZ without IGST: the one valid today, else the latest (yyyy-MM-dd…). */
  lutArn?: string | null;
  lutFrom?: string | null;
  lutTo?: string | null;
}

export interface CostCentreDto { costCentreId: number; locationId: number; code?: string | null; name: string; isDefault: boolean; isActive: boolean; }

export interface FinProjectDto {
  finProjectId: number;
  costCentreId: number;
  locationId: number;
  code?: string | null;
  name: string;
  customerLedgerId?: number | null;
  /** The customer ledger's name (read only). */
  customerName?: string | null;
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
  /** A day of the period whose numbers carry no year (null = a new series: today). */
  plainOn?: string | null;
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

// ── Finance › Masters: groups and ledgers (page 2) ──

/** The form a ledger gets from its group. */
export const LEDGER_KIND = { other: 0, party: 1, bank: 2, cash: 3, tax: 4, sales: 5, purchase: 6, stock: 7 } as const;

export interface AccountGroupDto {
  groupId: number;
  /** 1-28: one of Tally's groups (locked); null: the tenant's own sub-group. */
  systemNo?: number | null;
  parentGroupId?: number | null;
  name: string;
  /** 1 Asset, 2 Liability, 3 Income, 4 Expense. */
  nature: number;
  ledgerKind: number;
  affectsGrossProfit: boolean;
  isSystem: boolean;
  sortOrder: number;
  isActive: boolean;
  ledgerCount: number;
}

export interface LedgerQuery {
  search?: string;
  groupId?: number | null;
  /** party, bank, tax, income, expense */
  filter?: string | null;
  inactive?: boolean;
  afterName?: string | null;
  take?: number;
}

export interface LedgerRowDto {
  ledgerId: number;
  name: string;
  alias?: string | null;
  groupId: number;
  groupName: string;
  ledgerKind: number;
  nature: number;
  partyRole?: number | null;
  gstin?: string | null;
  mobile?: string | null;
  taxType?: number | null;
  taxSide?: number | null;
  taxRate?: number | null;
  isSystem: boolean;
  isActive: boolean;
  /** Dr is plus, Cr is minus. */
  balance: number;
  /** Voucher lines carry 0 nothing, 1 a cost centre, 2 a project. */
  trackBy?: number;
}

export interface LedgerPageDto { rows: LedgerRowDto[]; hasMore: boolean; }

/** isComputed: the sum of the party's bills or the ledger's split rows (Opening Balances), not typed on the form. */
export interface LedgerOpeningDto { locationId: number; locationName: string; amount: number; drCr: 'D' | 'C' | string; isComputed?: boolean; }

export interface PartyAddressDto {
  addressId: number;
  label: string;
  address: string;
  pin?: string | null;
  stateCode?: string | null;
  gstin?: string | null;
  isDefault: boolean;
}

export interface LedgerDto {
  ledgerId: number;
  version?: number | null;
  groupId: number;
  groupName?: string | null;
  ledgerKind: number;
  nature: number;
  name: string;
  alias?: string | null;
  partyRole?: number | null;
  gstin?: string | null;
  gstRegType?: number | null;
  stateCode?: string | null;
  pan?: string | null;
  contactPerson?: string | null;
  mobile?: string | null;
  email?: string | null;
  address?: string | null;
  pin?: string | null;
  isBillWise: boolean;
  creditDays?: number | null;
  creditLimit?: number | null;
  creditLimitMode?: number | null;
  /** Parties: the price list (page 24); null = the default list, else the item's rate. */
  priceListId?: number | null;
  priceListName?: string | null;
  /** Parties: how sales to them are taxed: null / 1 Normal, 2 Export under LUT, 3 Export with IGST, 4 SEZ under LUT, 5 SEZ with IGST, 6 Deemed export, 7 Merchant export. */
  gstSupplyType?: number | null;
  /** The party deducts GST TDS (Government, local body, PSU). */
  gstTds?: boolean;
  /** An overseas party (registration 7, state 96). */
  country?: string | null;
  bankName?: string | null;
  accountNo?: string | null;
  ifsc?: string | null;
  bankBranch?: string | null;
  taxType?: number | null;
  taxSide?: number | null;
  taxRate?: number | null;
  /** Openings (and later voucher lines) by 0 branch only, 1 cost centre, 2 project. */
  trackBy?: number;
  /** Set by Finance, never by the form: the contact fields then come from the customer. */
  customerId?: number | null;
  customerName?: string | null;
  customerMobile?: string | null;
  isSystem: boolean;
  systemKey?: string | null;
  notes?: string | null;
  isActive: boolean;
  createdAt?: string | null;
  modifiedAt?: string | null;
  openings: LedgerOpeningDto[];
  addresses: PartyAddressDto[];
  /** Its custom field values (Finance Settings › Custom fields). Left out on a save: the values stay as they are. */
  customValues?: CustomValueDto[] | null;
  /** Opening and balance (openings + vouchers) per branch; Dr is plus. Read only. */
  balances?: LedgerBranchBalanceDto[] | null;
  /** The ledger's last vouchers. Read only. */
  lastVouchers?: LedgerVoucherRowDto[] | null;
}

export interface LedgerBranchBalanceDto { locationId: number; locationName?: string | null; opening: number; balance: number; }
export interface LedgerVoucherRowDto { voucherId: number; voucherTypeId: number; voucherTypeName?: string | null; voucherNo?: string | null; voucherDate: string; locationName?: string | null; debit: number; credit: number; }

// ── Customer ledgers (F1.7, FinanceLedgersController) ──

export interface CustomerLedgerClashDto {
  customerId: number; customerName: string; mobileNumber?: string | null; city?: string | null;
  takenByLedgerId: number; takenByName: string; takenByKind: 'customer' | 'supplier' | 'ledger'; takenByCity?: string | null;
}

export interface CustomerLedgerSummaryDto {
  customers: number; withLedger: number; ready: number; needName: number; onFirstUse: number;
  clashes: CustomerLedgerClashDto[];
}

export interface CustomerLedgerResultDto { ledgerId: number; nameTaken: boolean; takenBy?: string | null; }

export interface CustomerLedgerInfoDto {
  ledgerId: number; name: string; groupName: string; partyRole?: number | null; isBillWise: boolean;
  creditDays?: number | null; creditLimit?: number | null; creditLimitMode?: number | null; isActive: boolean;
  /** Dr is plus, Cr is minus: all branches. */
  balance: number;
}

export interface CustomerBranchBalanceDto { locationId: number; locationName: string; opening: number; balance: number; }

export interface CustomerFinanceStatusDto { visible: boolean; canCreate: boolean; }

export interface CustomerFinanceDto { ledger: CustomerLedgerInfoDto | null; branches: CustomerBranchBalanceDto[]; }

// ── Masters › Opening Balances (page 3, FinanceOpeningsController) ──

export interface OpeningRowDto {
  ledgerId: number; name: string; groupId: number; groupName: string; nature: number; ledgerKind: number;
  isBillWise: boolean; trackBy: number; creditDays?: number | null; systemKey?: string | null; isActive: boolean;
  amount: number; drCr: string; billCount: number; splitCount: number;
}
export interface OpeningGridDto { booksStart?: string | null; rows: OpeningRowDto[]; }
export interface OpeningEntryDto { ledgerId: number; amount: number; drCr: string; }
export interface OpeningSplitDto {
  openingSplitId: number; costCentreId: number; costCentreName?: string | null; finProjectId?: number | null; projectName?: string | null;
  amount: number; drCr: string;
}
export interface OpeningBillDto {
  openingBillId: number; refType: number; billNo: string; billDate?: string | null; dueDate?: string | null;
  costCentreId?: number | null; costCentreName?: string | null; finProjectId?: number | null; projectName?: string | null;
  amount: number; drCr: string; notes?: string | null;
}

// ── Finance › Masters › Units (page 4): ProjectDB 67 ──

/** A unit of measure: 1 unit = uqcFactor × the GST UQC. */
export interface UnitDto {
  unitId: number; symbol: string; name: string; uqcCode: string; uqcName?: string | null; uqcFactor: number;
  /** Decimal places of a quantity in this unit: 0 to 4. */
  decimals: number;
  /** One of the 18 seeded units: symbol, UQC and conversion locked. */
  isSystem: boolean; isActive: boolean; version?: number | null;
}

/** A GST Unique Quantity Code; kind 1 Measure, 2 Quantity. */
export interface UqcDto { code: string; name: string; kind: number; }

// ── Finance › Masters › Godowns (page 5): ProjectDB 68 ──

/** A godown of a branch. kind: 1 Main, 2 Store, 3 Shop, 4 Production, 5 Job worker, 9 In transit. */
export interface GodownDto {
  godownId: number; locationId: number; locationName?: string | null; name: string; kind: number;
  /** The job worker's party ledger (kind 5 only). */
  ledgerId?: number | null; ledgerName?: string | null;
  /** Empty = the branch address. */
  address?: string | null;
  isDefault: boolean; isSystem: boolean; isActive: boolean; version?: number | null;
}

export interface GodownBranchDto { locationId: number; locationName: string; gstin?: string | null; stateCode?: string | null; isActive: boolean; isHeadOffice: boolean; }

/** The Godowns page: every branch and its godowns; new godowns only when multipleGodowns is on. */
export interface GodownPageDto { multipleGodowns: boolean; branches: GodownBranchDto[]; godowns: GodownDto[]; }

// ── Finance › Masters › Salesman (page 6): ProjectDB 69 ──

/** A salesman of a branch, optionally linked to an ERP staff user. */
export interface SalesmanDto {
  salesmanId: number; locationId: number; locationName?: string | null; name: string;
  /** Short name on reports; unique per branch when given. */
  code?: string | null; mobile?: string | null; email?: string | null;
  /** The linked staff user; one salesman per user per branch. */
  userId?: number | null; userName?: string | null;
  isActive: boolean; version?: number | null;
}

export interface SalesmanUserDto { userId: number; fullName: string; email?: string | null; }

/** The Salesman page: every branch, its salesmen and the staff users for the link. */
export interface SalesmanPageDto { branches: GodownBranchDto[]; salesmen: SalesmanDto[]; users: SalesmanUserDto[]; }

// ── Finance › Audit › Audit Trail (page 7) ──

/** One change of a Finance master. action: C created, U changed, D deactivated. */
export interface AuditTrailRowDto {
  auditId: number; entityName: string; entityId: number; action: string;
  /** JSON [{ field, old, new }]. */
  changes: string;
  userId?: number | null; userName?: string | null; at: string; ip?: string | null;
  /** The record's name now, or "#id" when it cannot be found. */
  recordName: string;
}

export interface AuditTrailPageDto { rows: AuditTrailRowDto[]; hasMore: boolean; }

/** The filters. Dates as yyyy-MM-dd; to is the last day included. */
export interface AuditTrailQuery {
  from: string; to: string; entity?: string | null; userId?: number | null; action?: string | null; search?: string | null;
  beforeId?: number | null; take?: number;
}

export interface AuditTrailUserDto { userId: number; userName: string; }

// ── Finance Settings › Custom fields (page 8) ──

/** kind: 1 Text, 2 Number, 3 Date, 4 List, 5 Yes/No. options: the list, one per line. groupId null = every ledger. */
export interface CustomFieldDto {
  customFieldId: number; entity?: string; label: string; kind: number; options?: string | null;
  groupId?: number | null; groupName?: string | null; isRequired: boolean; sortOrder: number; isActive: boolean;
  /** Ledgers with a value: the type is locked and used options stay. */
  usedBy?: number; version?: number | null;
}

/** A value: number with a dot, date yyyy-MM-dd, Yes/No 1/0. */
export interface CustomValueDto { customFieldId: number; recordId?: number; value?: string | null; }

// ── Vouchers (page 9, FinanceVouchersController): the shell, first used by Journal ──

export const VOUCHER_TYPE = { receipt: 3, payment: 4, journal: 5, contra: 6, creditNote: 7, debitNote: 8 } as const;
/** The reason of a Credit / Debit Note (page 21, fin.Voucher.NoteReason). */
export const NOTE_REASONS: { id: number; name: string }[] = [
  { id: 1, name: 'Goods returned' }, { id: 2, name: 'Rate difference' }, { id: 3, name: 'Discount' }, { id: 4, name: 'Damaged / short' }, { id: 5, name: 'Other' },
];
/** Allocation of a bill-wise line (ProjectDB 74). */
export const ALLOC = { against: 1, newRef: 2, advance: 3, onAccount: 4 } as const;
/** A bank line's instrument (ProjectDB 73). */
export const INSTRUMENTS: { id: number; name: string }[] = [
  { id: 1, name: 'Cheque' }, { id: 2, name: 'NEFT' }, { id: 3, name: 'RTGS' }, { id: 4, name: 'IMPS' }, { id: 5, name: 'UPI' }, { id: 9, name: 'Other' },
];
/** Status: 1 saved, 3 cancelled. */
export const VOUCHER_STATUS = { saved: 1, cancelled: 3 } as const;

export interface VoucherLineDto {
  lineNum: number;
  ledgerId: number;
  ledgerName?: string | null;
  groupName?: string | null;
  /** The ledger's TrackBy: 1 the line needs a cost centre, 2 a project. */
  trackBy: number;
  drCr: 'D' | 'C' | string;
  amount: number;
  costCentreId?: number | null;
  costCentreName?: string | null;
  finProjectId?: number | null;
  projectName?: string | null;
  lineNarration?: string | null;
  /** The ledger's kind (2 bank, 3 cash): an instrument goes on a bank line. */
  ledgerKind?: number | null;
  /** A bank line's instrument: 1 Cheque, 2 NEFT, 3 RTGS, 4 IMPS, 5 UPI, 9 Other. */
  instrumentType?: number | null;
  /** The cheque number or UTR (up to 30). */
  instrumentNo?: string | null;
  instrumentDate?: string | null;
  /** The bank a cheque is drawn on (Receipt). */
  drawnOn?: string | null;
  /** Read only: the ledger is bill-wise. */
  isBillWise?: boolean | null;
  /** How a bill-wise party line settles bills; empty = on account. */
  allocations?: BillAllocationDto[];
}

/** 1 Against ref (an opening bill or a New ref / Advance of a voucher), 2 New ref, 3 Advance, 4 On account. */
export interface BillAllocationDto {
  allocationId?: number;
  lineNum?: number;
  allocType: number;
  refNo?: string | null;
  refDate?: string | null;
  dueDate?: string | null;
  openingBillId?: number | null;
  againstAllocationId?: number | null;
  amount: number;
  billDate?: string | null;
  billDueDate?: string | null;
}

/** A party's open references at the branch (Receipt: bills the party owes). */
export interface PartyOpenBillsDto { ledgerId: number; name?: string | null; isBillWise: boolean; creditDays?: number | null; overdue: number; bills: OpenBillDto[]; }
/** Source O an opening bill, V a New ref / Advance of a voucher. RefKind 1 bill, 2 new ref, 3 advance. */
export interface OpenBillDto {
  source: string; openingBillId?: number | null; allocationId?: number | null; refNo?: string | null; refDate: string; dueDate?: string | null;
  refKind: number; voucherNo?: string | null; original: number; pending: number;
}

export interface VoucherDto {
  voucherId: number;
  /** The copy that was opened: a save on an older copy is refused. */
  version?: number | null;
  voucherTypeId: number;
  voucherTypeName?: string | null;
  seriesId: number;
  seriesName?: string | null;
  locationId: number;
  locationName?: string | null;
  voucherNo?: string | null;
  /** A typed number (series numbered by hand, or Automatic + override). New vouchers only. */
  manualNo?: string | null;
  voucherDate?: string | null;
  reference?: string | null;
  narration?: string | null;
  amount: number;
  status: number;
  cancelReason?: string | null;
  cancelledAt?: string | null;
  cancelledByName?: string | null;
  createdAt?: string | null;
  createdByName?: string | null;
  modifiedAt?: string | null;
  modifiedByName?: string | null;
  previousId?: number | null;
  nextId?: number | null;
  /** Credit / Debit Note: 1 Goods returned, 2 Rate difference, 3 Discount, 4 Damaged / short, 5 Other. */
  noteReason?: number | null;
  /** The duplicate or recurring run that made it (read only). */
  batchId?: number | null;
  batchNo?: string | null;
  /** Save: the waiting request (Approvals) this corrects, and its copy that was opened. */
  approvalId?: number | null;
  approvalVersion?: number | null;
  lines: VoucherLineDto[];
}

/** 1 automatic, 2 automatic + override, 3 manual. */
export interface VoucherSeriesPickDto { seriesId: number; name: string; method: number; nextNo?: string | null; }

export interface VoucherNewDto {
  voucherTypeId: number;
  locationId: number;
  series: VoucherSeriesPickDto[];
  seriesId?: number | null;
  voucherDate: string;
  booksStart?: string | null;
  narrations: string[];
}

export interface VoucherListQuery { type: number; from?: string | null; to?: string | null; search?: string | null; cancelled?: boolean; skip?: number; take?: number; }

export interface VoucherRowDto {
  voucherId: number; voucherDate: string; voucherNo?: string | null; reference?: string | null; narration?: string | null;
  amount: number; status: number; firstDebit?: string | null; firstCredit?: string | null; lineCount: number;
  instrumentType?: number | null; instrumentNo?: string | null;
}
export interface VoucherPageDto { rows: VoucherRowDto[]; hasMore: boolean; }
/** approvalId: it waits for approval and is not in the books. */
export interface VoucherSavedDto { voucherId: number; voucherNo?: string | null; approvalId?: number | null; }
/** One version: C created, U changed, X cancelled. Snapshot is the voucher as it then was (JSON). */
export interface VoucherAuditDto { auditId: number; version: number; action: string; snapshot?: string | null; changedByName?: string | null; changedAt: string; ip?: string | null; }
/** A ledger's balance at the caller's branch; Dr is plus. */
export interface LedgerBalanceDto { ledgerId: number; name?: string | null; groupName?: string | null; trackBy: number; isActive: boolean; balance: number; }

// ── Finance › Reports › Ledger (page 13) ──

export interface LedgerReportHeadDto {
  ledgerId: number; name: string; groupName: string | null; nature: number; isBillWise: boolean; creditDays: number | null;
  gstin: string | null; address: string | null; pin: string | null; mobile: string | null; isActive: boolean; customerId: number | null;
  /** 0 other, 1 party, 2 bank, 3 cash, 4 tax ... */
  ledgerKind: number;
}
export interface LedgerReportLineDto {
  voucherId: number; lineNum: number; ledgerId: number; ledgerName: string | null; ledgerKind: number; drCr: 'D' | 'C'; amount: number;
  lineNarration: string | null; instrumentType: number | null; instrumentNo: string | null; instrumentDate: string | null;
}
export interface LedgerReportAllocDto { voucherId: number; lineNum: number; ledgerId: number; allocType: number; amount: number; refNo: string | null; }
/** One voucher of the period: the ledger's debit and credit in it, and the balance after it (+ Dr, − Cr). */
export interface LedgerReportRowDto {
  /** A Credit / Debit Note with items (goods returned): it opens on the Sales / Purchase Return page. */
  withItems?: boolean;
  rowNo: number; voucherId: number; voucherTypeId: number; voucherTypeName: string | null; voucherNo: string | null; voucherDate: string;
  reference: string | null; narration: string | null; debit: number; credit: number; balance: number;
  lines: LedgerReportLineDto[]; allocations: LedgerReportAllocDto[];
}
export interface LedgerReportDto {
  ledger: LedgerReportHeadDto; from: string; to: string; opening: number; debit: number; credit: number; closing: number; entries: number; branchName: string | null;
  overdue: number | null; hasMore: boolean; rows: LedgerReportRowDto[];
}

// ── Finance › Reports › Daybook (page 14) ──
export interface DaybookRowDto {
  /** A Credit / Debit Note with items (goods returned): it opens on the Sales / Purchase Return page. */
  withItems?: boolean;
  rowNo: number; voucherId: number; voucherTypeId: number; voucherTypeName: string | null; voucherNo: string | null; voucherDate: string;
  reference: string | null; narration: string | null; amount: number; status: number; cancelReason: string | null;
  enteredBy: string | null; enteredAt: string | null; mainLedgerId: number | null; mainLedger: string | null; side: 'D' | 'C' | null; more: number;
  lines: LedgerReportLineDto[]; allocations: LedgerReportAllocDto[];
}
export interface DaybookDto {
  from: string; to: string; branchName: string | null; vouchers: number; cancelled: number; debit: number; credit: number; rows: number; hasMore: boolean;
  types: { voucherTypeId: number; voucherTypeName: string | null; vouchers: number }[];
  days: { voucherDate: string; vouchers: number; amount: number }[];
  items: DaybookRowDto[];
}
// ── Finance › Reports › Trial Balance (page 15) ──
export interface TrialBalanceRowDto {
  /** G a group, L a ledger. Opening and closing: Dr +, Cr -. */
  kind: 'G' | 'L'; id: number; parentGroupId: number | null; level: number; name: string | null; nature: number; isActive: boolean;
  opening: number; debit: number; credit: number; closing: number;
}
export interface TrialBalanceDto {
  from: string; to: string; booksStart: string; fyStart: string; branchName: string | null; rows: TrialBalanceRowDto[];
  openingDifference: number; openingsDebit: number; openingsCredit: number; periodDebit: number; periodCredit: number;
  closingDebit: number; closingCredit: number; ledgers: number;
}
export interface LedgerBillDto {
  /** Source A, refKind 4: On account, what of the balance is on no bill. */
  source: 'O' | 'V' | 'A'; refKind: number; refNo: string | null; refDate: string; dueDate: string | null; drCr: 'D' | 'C';
  voucherId: number | null; voucherTypeId: number | null; voucherNo: string | null;
  original: number; settled: number; pending: number; overdueDays: number | null; settledBy: string | null;
}

/** Finance › Reports › Cash / Bank book (page 16): the cash / bank groups and ledgers (the Trial Balance tree) and the totals. */
export interface CashBelowZeroDto { ledgerId: number; date: string; balance: number; }
export interface CashBankDto {
  from: string; to: string; booksStart: string; branchName: string | null; rows: TrialBalanceRowDto[]; belowZero: CashBelowZeroDto[];
  opening: number; debit: number; credit: number; closing: number; ledgers: number;
}
/** One cash / bank ledger month by month; every month of the period, cut to it. */
export interface CashBankMonthDto { from: string; to: string; debit: number; credit: number; closing: number; }
export interface CashBankMonthsDto {
  from: string; to: string; branchName: string | null; ledgerId: number; name: string | null; groupName: string | null; kind: number;
  opening: number; debit: number; credit: number; closing: number; months: CashBankMonthDto[];
}

/** Finance › Reports › Profit & Loss (page 17): four Trial Balance trees (closing = debit − credit of the period) and the figures. */
export interface ProfitLossStockDto { ledgerId: number; name: string | null; opening: number; closing: number; }
export interface ProfitLossDto {
  from: string; to: string; booksStart: string; branchName: string | null;
  tradingDr: TrialBalanceRowDto[]; tradingCr: TrialBalanceRowDto[]; plDr: TrialBalanceRowDto[]; plCr: TrialBalanceRowDto[];
  stock: ProfitLossStockDto[]; openingStock: number; closingStock: number;
  /** The date of the entered closing stock used (page 38); null: the Stock-in-Hand ledgers' balance. */
  openingStockOn?: string | null; closingStockOn?: string | null;
  /** The branch keeps stock but nothing is entered inside the period. */
  closingStockMissing?: boolean;
  sales: number; directCost: number; grossProfit: number; indirectExpenses: number; indirectIncomes: number; nettProfit: number;
  tradingTotal: number; plTotal: number; margin: number | null;
}

/** Finance › Reports › Balance Sheet (page 18). Each side is a Trial Balance tree: closing as at To (Dr +, Cr −). */
export interface BalanceSheetDto {
  from: string; to: string; booksStart: string; branchName: string | null;
  liabilities: TrialBalanceRowDto[]; assets: TrialBalanceRowDto[];
  plOpening: number; plCurrent: number; plTransferred: number; plTotal: number;
  /** Assets − (liabilities + Profit & Loss A/c): + on the liabilities side, − on the assets side. */
  difference: number; openingDifference: number;
  /** The date of the entered closing stock used (page 38); null: the Stock-in-Hand ledgers' balance. */
  closingStockOn?: string | null;
  total: number; totalAssets: number; totalLiabilities: number;
  ownFunds: number; otherLiabilities: number; currentAssets: number; currentLiabilities: number; workingCapital: number; currentRatio: number | null;
}
// ── Finance › Inventory › Closing Stock (page 38, ProjectDB 103) ──
export interface ClosingStockDto { closingStockId: number; asOn: string; amount: number; note?: string | null; stockValue?: number | null; userName?: string | null; at?: string | null; version?: number | null; }
export interface ClosingStockPageDto {
  branchName: string | null; booksStart: string | null; lockedUpTo: string | null; openingStock: number; openingStockValue: number | null;
  hasStock: boolean; updating: number; showValue: boolean; entries: ClosingStockDto[];
}
export interface ClosingStockValueDto { stockValue: number; notBilled: number; updating: number; }
/** The id of the entered stock in the Balance Sheet's assets: not a ledger, it opens the Closing Stock page. */
export const CLOSING_STOCK_LINE = -1;

// ── Finance › Vouchers › Voucher Register (page 19) ──
export interface VoucherRegisterMonthRow { ym: number; voucherTypeId: number; vouchers: number; cancelled: number; amount: number; }
export interface VoucherRegisterMonthDto { ym: number; from: string; to: string; vouchers: number; cancelled: number; amount: number; byType: VoucherRegisterMonthRow[]; }
export interface VoucherRegisterMonthsDto {
  from: string; to: string; branchName: string | null; outOfOrder: number; vouchers: number; cancelled: number; amount: number;
  types: { voucherTypeId: number; voucherTypeName: string | null }[];
  months: VoucherRegisterMonthDto[];
}
/** A Daybook row plus its series; prevNo / prevDate: the voucher before it in the series, when that one is dated later. */
export interface VoucherRegisterRowDto extends DaybookRowDto {
  seriesId: number; seriesName: string | null; prevNo: string | null; prevDate: string | null; outOfOrder: boolean;
  otherSide: string | null; instrumentNo: string | null;
}
export interface VoucherRegisterDto {
  from: string; to: string; branchName: string | null; rows: number; vouchers: number; cancelled: number; amount: number; hasMore: boolean;
  types: { voucherTypeId: number; voucherTypeName: string | null }[];
  series: { seriesId: number; name: string | null; voucherTypeId: number; voucherTypeName: string | null }[];
  people: { userId: number; fullName: string | null }[];
  items: VoucherRegisterRowDto[];
}
/** The register's filters (Ctrl+F2); status 1 saved, 3 cancelled, 0 both. */
export interface VoucherRegisterQuery {
  from: string; to: string; types?: number[]; ledgerId?: number | null; amountFrom?: number | null; amountTo?: number | null; status?: number;
  costCentreId?: number | null; finProjectId?: number | null; seriesId?: number | null; enteredBy?: number | null; search?: string | null; skip?: number; take?: number;
}

// ── Finance › Reports › Outstanding and Accounts (page 20) ──

/** The ageing columns; by bill date there is no "not due" (0–30 is days30). Advances and on account are minus. */
export interface OutstandingAgeing {
  notDue: number; days30: number; days60: number; days90: number; over90: number; onAccount: number;
  pending: number; overdue: number; bills: number;
}
/** A line of a party: bill, advance (minus), entry (a party that is not bill-wise), onaccount. bucket 0 not due … 4 over 90, -1 not aged. */
export interface OutstandingBillDto {
  /** A Credit / Debit Note with items (goods returned): it opens on the Sales / Purchase Return page. */
  withItems?: boolean;
  kind: 'bill' | 'advance' | 'entry' | 'onaccount'; refNo: string | null; refDate: string | null; dueDate: string | null;
  voucherId: number | null; voucherTypeId: number | null; voucherNo: string | null; opening: boolean;
  original: number; settled: number; pending: number; settledBy: string | null; overdueDays: number | null; bucket: number;
}
export interface OutstandingPartyDto extends OutstandingAgeing {
  ledgerId: number; name: string | null; groupName: string | null; isBillWise: boolean; creditDays: number | null; mobile: string | null;
  balance: number; lines: OutstandingBillDto[];
}
export interface OutstandingSideDto extends OutstandingAgeing { side: 'D' | 'C'; parties: OutstandingPartyDto[]; advances: number; }
export interface OutstandingDto { asOn: string; basis: 'due' | 'bill'; branchName: string | null; receivables: OutstandingSideDto; payables: OutstandingSideDto; }

export interface GroupVoucherRowDto {
  /** A Credit / Debit Note with items (goods returned): it opens on the Sales / Purchase Return page. */
  withItems?: boolean;
  rowNo: number; postDate: string; voucherId: number; voucherTypeId: number; voucherTypeName: string | null; voucherNo: string | null;
  ledgerId: number; ledgerName: string | null; against: string | null; debit: number; credit: number; balance: number; narration: string | null;
}
export interface GroupVouchersDto {
  groupId: number; groupName: string | null; branchName: string | null; from: string; to: string;
  opening: number; debit: number; credit: number; closing: number; rows: number; hasMore: boolean; items: GroupVoucherRowDto[];
}

// ── Duplicate and Recurring (page 21, FinanceRecurringController) ──

/** mode "month": every month from From to To on Day (31 = the last day); "dates": the dates picked. */
export interface DuplicateRequestDto { voucherId: number; mode: 'month' | 'dates'; from?: string | null; to?: string | null; day?: number | null; dates?: string[]; addMonth?: boolean; }
export interface DuplicateRowDto { date: string; number?: string | null; narration?: string | null; ok: boolean; problem?: string | null; }
export interface DuplicatePreviewDto {
  voucherId: number; voucherTypeId: number; voucherNo?: string | null; voucherTypeName?: string | null; amount: number; linesText?: string | null;
  /** The bill-wise parties of the voucher: each copy goes to them On account. */
  billWise: string[]; rows: DuplicateRowDto[]; count: number; total: number;
}
export interface BatchResultDto { batchId: number; batchNo?: string | null; count: number; total: number; voucherNos: string[]; skipped: number; /** Copies that wait for approval (not in count). */ waiting?: number; }
/** frequency 1 Day, 2 Week, 3 Month, 4 Quarter, 5 Year. autoPost false = Ask me first (the default). */
export interface RecurringScheduleDto {
  scheduleId: number; version?: number | null; locationId?: number; name: string; voucherId: number; voucherNo?: string | null; voucherTypeId?: number;
  voucherTypeName?: string | null; voucherAmount?: number; voucherStatus?: number; seriesId: number; seriesName?: string | null; frequency: number;
  dayOfMonth?: number | null; startDate?: string | null; endDate?: string | null; maxRuns?: number | null; runsDone?: number; nextDate?: string | null;
  autoPost: boolean; narrationTemplate?: string | null; askAmount: boolean; isActive: boolean; lastRunAt?: string | null; lastVoucherId?: number | null;
  lastVoucherNo?: string | null; dueDates?: string[]; upcoming?: string[];
}
export interface RecurringPageDto { schedules: RecurringScheduleDto[]; dueCount: number; today: string; }
export interface BatchVoucherDto { batchId: number; voucherId: number; voucherTypeId: number; voucherNo?: string | null; voucherDate: string; amount: number; status: number; }
/** source 1 Duplicate, 2 a schedule posted by a user, 3 the night run; status 1 saved, 2 undone. */
export interface VoucherBatchDto {
  batchId: number; batchNo?: string | null; source: number; sourceVoucherId?: number | null; sourceVoucherNo?: string | null; scheduleId?: number | null;
  scheduleName?: string | null; madeAt: string; madeByName?: string | null; status: number; undoReason?: string | null; undoneAt?: string | null;
  undoneByName?: string | null; voucherCount: number; total: number; vouchers: BatchVoucherDto[];
  /** Copies that wait for approval: in no total, withdrawn when the batch is undone. */
  waiting?: number;
}

/** Finance › Settings › Books Lock (page 26). Dates come as yyyy-MM-ddT00:00:00. */
export interface BooksLockDto { lockedUpTo?: string | null; lockedBy?: number | null; lockedByName?: string | null; lockedAt?: string | null; booksStart?: string | null; }
/** An earlier date, or null, reopens the books: a reason is needed. */
export interface BooksLockSave { lockedUpTo: string | null; reason?: string | null; }
