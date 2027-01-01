import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, catchError, from, of, switchMap, tap } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ApiResponse } from '../Models/ApiModels';
import { HsnDetail, HsnImportResult, HsnImportRow, HsnList, HsnListQuery, HsnMode, HsnRateAdd, HsnSave, HsnStdChange } from '../Models/HsnModels';
import { Item, ItemDetail, ItemErpSummary, ItemFromErpResult, ItemGroup, ItemGstOption, ItemLink, ItemList, ItemListQuery, ItemPage } from '../Models/ItemModels';
import { ItemGroupTree, PriceFill, PriceFillRow, PriceImportRow, PriceList, PriceListPage, PriceRateGrid, PriceRateQuery, PriceRateSaveRow } from '../Models/PriceListModels';
import { Grv, GrvListQuery, GrvPage, GrvSaved, OrderLine } from '../Models/GrvModels';
import { DcOpenLine, DcPending, DeliveryNote, DeliveryNoteListQuery, DeliveryNoteNew, DeliveryNotePage, DeliveryNoteSaved } from '../Models/DeliveryNoteModels';
import { Purchase, PurchaseComputed, PurchaseListQuery, PurchaseOpenLine, PurchasePage, PurchaseSaved } from '../Models/PurchaseModels';
import { PurchaseReturn, PurchaseReturnable, PurchaseReturnPage } from '../Models/PurchaseReturnModels';
import { SalesReturn, SalesReturnable, SalesReturnPage } from '../Models/SalesReturnModels';
import { GodownStock, GodownStockQuery, GodownTransfer, GodownTransferListQuery, GodownTransferPage, GodownTransferSaved } from '../Models/GodownTransferModels';
import { BranchReceive, BranchTransfer, BranchTransferListQuery, BranchTransferNew, BranchTransferPage, BranchTransferPreview } from '../Models/BranchTransferModels';
import { StockCount, StockCountListQuery, StockCountPage, StockCountSaved, StockCountSheet, StockCountSheetQuery } from '../Models/StockCountModels';
import { Bom, BomItem, BomPage, BomRow } from '../Models/BomModels';
import { StockJournal, StockJournalItem, StockJournalListQuery, StockJournalPage } from '../Models/StockJournalModels';
import { Gstr1, Gstr1Docs, Gstr1File, Gstr1Query, ShippingBill } from '../Models/Gstr1Models';
import { HsnSummary, HsnSummaryDocs, HsnSummaryQuery } from '../Models/HsnSummaryModels';
import { BankClearedPage, BankEntry, BankImport, BankImported, BankOldEntry, BankPreview, BankRec, BankStatement, BankTemplate, BankTemplates } from '../Models/BankRecModels';
import { GapReasonSave, NumberGaps } from '../Models/NumberGapModels';
import { ApprovalDetail, ApprovalKind, ApprovalPage, ApprovalQuery, ApprovalWaiting } from '../Models/ApprovalModels';
import { SearchKind, SearchResult } from '../Models/SearchModels';
import { GatewayParts } from '../Models/GatewayModels';
import { VoucherTrailFilters, VoucherTrailPage, VoucherTrailQuery, VoucherTrailSummary } from '../Models/VoucherTrailModels';
import { ChequeBounce, ChequePlan, ChequeQuery, ChequeRegister } from '../Models/ChequeModels';
import { Gstr2b, Gstr2bChoice, Gstr2bDecide, Gstr2bImport, Gstr2bPreview } from '../Models/Gstr2bModels';
import { GstFiledReport, GstFiledStatus, GstFiledYear } from '../Models/GstFiledModels';
import { DialogService } from './dialog-service';
import { Gstr3b, Gstr3bAmount, Gstr3bDocs, Gstr3bTax } from '../Models/Gstr3bModels';
import { ProjectStatement, ProjectStatementList, ProjectStatementQuery, ProjectStatementVoucher } from '../Models/ProjectStatementModels';
import { ProjectMaterial, ProjectMaterialListQuery, ProjectMaterialOpen, ProjectMaterialPage, ProjectMaterialProject, ProjectMaterialReport } from '../Models/ProjectMaterialModels';
import { JobWork, JobWorkListQuery, JobWorkPage, JobWorkPending, JobWorkReceive } from '../Models/JobWorkModels';
import { StockLedger, StockLedgerQuery, StockSummary, StockSummaryQuery } from '../Models/StockReportModels';
import { BatchDetail, BatchList } from '../Models/BatchExpiryModels';
import { SerialDetail, SerialList, SerialQuery } from '../Models/SerialTrackingModels';
import { GrossProfit, GrossProfitQuery, ProfitLine } from '../Models/GrossProfitModels';
import { Ageing, Movement, Reorder } from '../Models/StockAnalysisModels';
import { GstRegisterMonths, GstRegisterQuery, GstRegisterRows, GstSide } from '../Models/GstRegisterModels';
import { SalesInvoice, SalesInvoiceComputed, SalesInvoiceListQuery, SalesInvoicePage, SalesInvoiceSaved, SalesItemInfo, SalesParty, SalesProjectPick, SalesmanPick } from '../Models/SalesInvoiceModels';
import { GstPreview, GstResult, ItemStock, Order, OrderAction, OrderListQuery, OrderPage, OrderSaved } from '../Models/OrderModels';
import { SpareStock, StockOpeningGrid, StockOpeningItemSave, StockOpeningQuery, StockOpeningRow } from '../Models/StockOpeningModels';
import {
  BatchResultDto, DuplicatePreviewDto, DuplicateRequestDto, RecurringPageDto, RecurringScheduleDto, VoucherBatchDto,
  DaybookDto, LedgerBillDto, LedgerReportDto, TrialBalanceDto, CashBankDto, CashBankMonthsDto, ProfitLossDto, BalanceSheetDto,
  VoucherRegisterDto, VoucherRegisterMonthsDto, VoucherRegisterQuery, OutstandingDto, GroupVouchersDto,
  ApprovalRuleDto, CostCentreDto, FinanceAuditDto, FinanceBranchDto, FinanceMe, FinanceSettingsDto, FinanceStructureDto,
  FinProjectDto, SeriesPreviewDto, UserSeriesDefaultDto, VoucherSeriesDto, VoucherSeriesListDto,
  AccountGroupDto, CustomerFinanceDto, CustomerFinanceStatusDto, CustomerLedgerResultDto, CustomerLedgerSummaryDto, LedgerDto, LedgerPageDto, LedgerQuery, OpeningBillDto, OpeningEntryDto, OpeningGridDto, OpeningSplitDto,
  UnitDto, UqcDto, GodownDto, GodownPageDto, SalesmanDto, SalesmanPageDto,
  AuditTrailPageDto, AuditTrailQuery, AuditTrailUserDto,
  CustomFieldDto, CustomValueDto,
  VoucherDto, VoucherNewDto, VoucherListQuery, VoucherPageDto, VoucherSavedDto, VoucherAuditDto, LedgerBalanceDto, PartyOpenBillsDto,
  BooksLockDto, BooksLockSave, ClosingStockDto, ClosingStockPageDto, ClosingStockValueDto,
} from '../Models/FinanceModels';

/** Finance (FinanceController). Tenant, branch and person come from the token. */
@Injectable({ providedIn: 'root' })
export class FinanceService {
  private http = inject(HttpClient);
  private base = `${environment.apiUrl}/api/finance`;

  private dialogs = inject(DialogService);
  /** The save that was said yes to, so that its second try (a duplicate number, a credit limit) does not ask again. */
  private yes = '';

  /**
   * Filed Returns (page 53): asks first when the document is, or would be, in a GST return marked as filed. It never refuses:
   * when the question cannot be read, the save goes on. No date = the document as it is.
   */
  private asked<T>(d: { id: number | null | undefined; date?: string | null; inward?: boolean; what?: 'save' | 'cancel' | 'bill'; transfer?: number; to?: number }, call: () => Observable<ApiResponse<T>>): Observable<ApiResponse<T>> {
    if (!d.id && !d.date) return call();
    const what = d.what ?? 'save', key = `${what}|${d.id ?? 0}|${d.date ?? ''}|${d.inward ? 1 : 0}|${d.transfer ?? 0}`;
    const done = () => call().pipe(tap(r => { if (r?.success) this.yes = ''; }));
    if (this.yes === key) return done();
    this.yes = '';
    return this.http.get<ApiResponse<string>>(`${this.base}/gst-filed/ask`, { params: this.filled({ voucherId: d.id || null, date: d.date?.slice(0, 10) ?? null, inward: d.inward || undefined, transferId: d.transfer, toLocationId: d.to, what }) }).pipe(
      catchError(() => of(null)),
      switchMap(r => !r?.success || !r.data ? call() : from(this.dialogs.confirm({ title: 'The GST return is filed', message: r.data, okText: what === 'cancel' ? 'Cancel the document' : 'Save', cancelText: what === 'cancel' ? 'Keep it' : 'Cancel' })).pipe(
        switchMap(ok => { if (!ok) return of({ success: false, message: what === 'cancel' ? 'Not cancelled.' : 'Not saved.' } as ApiResponse<T>); this.yes = key; return done(); }))));
  }

  me(): Observable<ApiResponse<FinanceMe>> {
    return this.http.get<ApiResponse<FinanceMe>>(`${this.base}/me`);
  }

  /** Keeps the Finance theme against the signed-in person (MainDB 121), for every device. */
  saveTheme(theme: string): Observable<ApiResponse<string>> {
    return this.http.put<ApiResponse<string>>(`${this.base}/me/theme`, { theme });
  }

  /** The letterhead every Finance print is framed in: Settings › Print and the branch (the one worked in, or the one given). Read only. */
  getPrintHeader(branch?: number | null): Observable<ApiResponse<Record<string, string>>> {
    return this.http.get<ApiResponse<Record<string, string>>>(`${this.base}/print-header${branch ? '?branch=' + branch : ''}`);
  }

  getSettings(): Observable<ApiResponse<FinanceSettingsDto>> {
    return this.http.get<ApiResponse<FinanceSettingsDto>>(`${this.base}/settings`);
  }

  /** Only the keys sent are changed. */
  saveSettings(values: Record<string, string>): Observable<ApiResponse<number>> {
    return this.http.put<ApiResponse<number>>(`${this.base}/settings`, { values });
  }

  getStructure(includeInactive = false): Observable<ApiResponse<FinanceStructureDto>> {
    return this.http.get<ApiResponse<FinanceStructureDto>>(`${this.base}/structure`, { params: { includeInactive } });
  }

  saveBranch(branch: FinanceBranchDto): Observable<ApiResponse<number>> {
    return this.http.put<ApiResponse<number>>(`${this.base}/branches/${branch.locationId}`, branch);
  }

  saveCostCentre(cc: CostCentreDto): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/cost-centres`, cc);
  }

  saveProject(project: FinProjectDto): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/projects`, project);
  }

  getSeries(): Observable<ApiResponse<VoucherSeriesListDto>> {
    return this.http.get<ApiResponse<VoucherSeriesListDto>>(`${this.base}/series`);
  }

  previewSeries(series: VoucherSeriesDto): Observable<ApiResponse<SeriesPreviewDto>> {
    return this.http.post<ApiResponse<SeriesPreviewDto>>(`${this.base}/series/preview`, series);
  }

  saveSeries(series: VoucherSeriesDto): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/series`, series);
  }

  /** seriesId null removes the person's default. */
  saveUserSeriesDefault(row: UserSeriesDefaultDto): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/series/user-default`, row);
  }

  getApprovalRules(): Observable<ApiResponse<ApprovalRuleDto[]>> {
    return this.http.get<ApiResponse<ApprovalRuleDto[]>>(`${this.base}/approval-rules`);
  }

  saveApprovalRule(rule: ApprovalRuleDto): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/approval-rules`, rule);
  }

  getAudit(entity: string, id?: number): Observable<ApiResponse<FinanceAuditDto[]>> {
    return this.http.get<ApiResponse<FinanceAuditDto[]>>(`${this.base}/audit/${entity}`, { params: id != null ? { id } : {} });
  }

  // ── Masters: groups and ledgers (FinanceLedgersController) ──

  getGroups(): Observable<ApiResponse<AccountGroupDto[]>> {
    return this.http.get<ApiResponse<AccountGroupDto[]>>(`${this.base}/groups`);
  }

  saveGroup(group: Partial<AccountGroupDto>): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/groups`, group);
  }

  // ── Masters: units (FinanceUnitsController) ──

  getUnits(): Observable<ApiResponse<UnitDto[]>> {
    return this.http.get<ApiResponse<UnitDto[]>>(`${this.base}/units`);
  }

  getUqcs(): Observable<ApiResponse<UqcDto[]>> {
    return this.http.get<ApiResponse<UqcDto[]>>(`${this.base}/uqc`);
  }

  saveUnit(unit: Partial<UnitDto>): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/units`, unit);
  }

  // ── Masters: godowns (FinanceGodownsController) ──

  getGodowns(): Observable<ApiResponse<GodownPageDto>> {
    return this.http.get<ApiResponse<GodownPageDto>>(`${this.base}/godowns`);
  }

  saveGodown(godown: Partial<GodownDto>): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/godowns`, godown);
  }

  // ── Masters: salesmen (FinanceSalesmenController) ──

  getSalesmen(): Observable<ApiResponse<SalesmanPageDto>> {
    return this.http.get<ApiResponse<SalesmanPageDto>>(`${this.base}/salesmen`);
  }

  saveSalesman(salesman: Partial<SalesmanDto>): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/salesmen`, salesman);
  }

  listLedgers(q: LedgerQuery): Observable<ApiResponse<LedgerPageDto>> {
    const params: Record<string, string | number | boolean> = {};
    for (const [k, v] of Object.entries(q)) if (v !== null && v !== undefined && v !== '') params[k] = v as string | number | boolean;
    return this.http.get<ApiResponse<LedgerPageDto>>(`${this.base}/ledgers`, { params });
  }

  getLedger(id: number): Observable<ApiResponse<LedgerDto>> {
    return this.http.get<ApiResponse<LedgerDto>>(`${this.base}/ledgers/${id}`);
  }

  saveLedger(ledger: LedgerDto): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/ledgers`, ledger);
  }

  // ── Customer ledgers (F1.7): one ledger per customer ──

  getCustomerLedgerSummary(): Observable<ApiResponse<CustomerLedgerSummaryDto>> {
    return this.http.get<ApiResponse<CustomerLedgerSummaryDto>>(`${this.base}/customer-ledgers`);
  }

  /** Owner only: a ledger for every billing customer that has none. */
  syncCustomerLedgers(): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/customer-ledgers/sync`, {});
  }

  // the Customers page runs with a Sales token: CustomerFinanceController (api/party-finance)
  private customersBase = `${environment.apiUrl}/api/party-finance`;

  /** Show the Finance tab (Finance on, user may see Finance ledgers) and may the user create a ledger. Never refused. */
  getCustomerFinanceStatus(): Observable<ApiResponse<CustomerFinanceStatusDto>> {
    return this.http.get<ApiResponse<CustomerFinanceStatusDto>>(`${this.customersBase}/finance-status`);
  }

  getCustomerFinance(customerId: number): Observable<ApiResponse<CustomerFinanceDto>> {
    return this.http.get<ApiResponse<CustomerFinanceDto>>(`${this.customersBase}/${customerId}/finance`);
  }

  /** From the Customers page. name empty: the customer name; a taken name answers success false with data.nameTaken. */
  createLedgerForCustomer(customerId: number, name?: string | null): Observable<ApiResponse<CustomerLedgerResultDto>> {
    return this.http.post<ApiResponse<CustomerLedgerResultDto>>(`${this.customersBase}/${customerId}/finance/ledger`, { name: name ?? null });
  }

  /** From Finance Settings. name empty: the customer name; a taken name answers success false with data.nameTaken. */
  createCustomerLedger(customerId: number, name?: string | null): Observable<ApiResponse<CustomerLedgerResultDto>> {
    return this.http.post<ApiResponse<CustomerLedgerResultDto>>(`${this.base}/customers/${customerId}/ledger`, { name: name ?? null });
  }

  // ── Masters: opening balances (FinanceOpeningsController) ──

  /** locationId null: all branches added up (read only). */
  getOpenings(locationId: number | null): Observable<ApiResponse<OpeningGridDto>> {
    return this.http.get<ApiResponse<OpeningGridDto>>(`${this.base}/openings`, { params: locationId ? { locationId } : {} });
  }

  saveOpenings(locationId: number, rows: OpeningEntryDto[]): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/openings`, { locationId, rows });
  }

  getOpeningSplits(ledgerId: number, locationId: number): Observable<ApiResponse<OpeningSplitDto[]>> {
    return this.http.get<ApiResponse<OpeningSplitDto[]>>(`${this.base}/openings/${ledgerId}/splits`, { params: { locationId } });
  }

  saveOpeningSplits(ledgerId: number, locationId: number, rows: OpeningSplitDto[]): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/openings/splits`, { ledgerId, locationId, rows });
  }

  getOpeningBills(ledgerId: number, locationId: number): Observable<ApiResponse<OpeningBillDto[]>> {
    return this.http.get<ApiResponse<OpeningBillDto[]>>(`${this.base}/openings/${ledgerId}/bills`, { params: { locationId } });
  }

  saveOpeningBills(ledgerId: number, locationId: number, rows: OpeningBillDto[]): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/openings/bills`, { ledgerId, locationId, rows });
  }

  // ── Opening Balances › Stock (page 25): saves need Edit on Finance Opening Balances ──

  stockOpenings(q: StockOpeningQuery): Observable<ApiResponse<StockOpeningGrid>> {
    const params: Record<string, string | number> = {};
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') params[k] = v as string | number;
    return this.http.get<ApiResponse<StockOpeningGrid>>(`${this.base}/openings/stock`, { params });
  }

  stockOpeningRows(itemId: number, locationId: number): Observable<ApiResponse<StockOpeningRow[]>> {
    return this.http.get<ApiResponse<StockOpeningRow[]>>(`${this.base}/openings/stock/${itemId}`, { params: { locationId } });
  }

  saveStockOpenings(locationId: number, items: StockOpeningItemSave[]): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/openings/stock`, { locationId, items });
  }

  spareStock(locationId: number): Observable<ApiResponse<SpareStock[]>> {
    return this.http.get<ApiResponse<SpareStock[]>>(`${this.base}/openings/stock/from-spare-parts`, { params: { locationId } });
  }

  // ── Audit › Audit Trail (page 7): needs View on Finance Audit Trail ──

  getAuditTrail(q: AuditTrailQuery): Observable<ApiResponse<AuditTrailPageDto>> {
    const params: Record<string, string | number> = { from: q.from, to: q.to };
    if (q.entity) params['entity'] = q.entity;
    if (q.userId) params['userId'] = q.userId;
    if (q.action) params['action'] = q.action;
    if (q.search?.trim()) params['search'] = q.search.trim();
    if (q.beforeId) params['beforeId'] = q.beforeId;
    if (q.take) params['take'] = q.take;
    return this.http.get<ApiResponse<AuditTrailPageDto>>(`${this.base}/audit-trail`, { params });
  }

  getAuditTrailUsers(): Observable<ApiResponse<AuditTrailUserDto[]>> {
    return this.http.get<ApiResponse<AuditTrailUserDto[]>>(`${this.base}/audit-trail/users`);
  }

  // ── Settings › Custom fields (page 8): the owner changes them; the values are saved with the ledger ──

  getCustomFields(): Observable<ApiResponse<CustomFieldDto[]>> {
    return this.http.get<ApiResponse<CustomFieldDto[]>>(`${this.base}/custom-fields`);
  }

  saveCustomField(field: Partial<CustomFieldDto>): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/custom-fields`, field);
  }

  moveCustomField(customFieldId: number, direction: -1 | 1): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/custom-fields/move`, { customFieldId, direction });
  }

  /** Every ledger's custom values (the ledger list's Excel). */
  getCustomValues(): Observable<ApiResponse<CustomValueDto[]>> {
    return this.http.get<ApiResponse<CustomValueDto[]>>(`${this.base}/custom-values`);
  }

  // ── Vouchers (FinanceVouchersController): Journal at vouchers, Contra at vouchers/contra (each with its own right) ──

  private vouchersUrl(type: number): string {
    return type === 6 ? `${this.base}/vouchers/contra` : type === 3 ? `${this.base}/vouchers/receipt` : type === 4 ? `${this.base}/vouchers/payment`
      : type === 7 ? `${this.base}/vouchers/credit-note` : type === 8 ? `${this.base}/vouchers/debit-note` : `${this.base}/vouchers`;
  }

  /** A party's open references at the caller's branch that a voucher of the type settles: a receipt the bills the party owes,
   *  a payment what the tenant owes the party; exclude = the voucher being changed. */
  openBills(type: number, ledgerId: number, exclude?: number | null): Observable<ApiResponse<PartyOpenBillsDto>> {
    const params: Record<string, number> = {};
    if (exclude) params['exclude'] = exclude;
    return this.http.get<ApiResponse<PartyOpenBillsDto>>(`${this.vouchersUrl(type)}/open-bills/${ledgerId}`, { params });
  }

  /** What a new voucher of the type starts with at the caller's branch (series, next numbers, date, last narrations). */
  newVoucher(type: number, date?: string | null): Observable<ApiResponse<VoucherNewDto>> {
    const params: Record<string, string | number> = { type };
    if (date) params['date'] = date;
    return this.http.get<ApiResponse<VoucherNewDto>>(`${this.vouchersUrl(type)}/new`, { params });
  }

  listVouchers(q: VoucherListQuery): Observable<ApiResponse<VoucherPageDto>> {
    const params: Record<string, string | number | boolean> = {};
    for (const [k, v] of Object.entries(q)) if (v !== null && v !== undefined && v !== '') params[k] = v as string | number | boolean;
    return this.http.get<ApiResponse<VoucherPageDto>>(this.vouchersUrl(q.type), { params });
  }

  getVoucher(id: number, type = 5): Observable<ApiResponse<VoucherDto>> {
    return this.http.get<ApiResponse<VoucherDto>>(`${this.vouchersUrl(type)}/${id}`);
  }

  saveVoucher(v: VoucherDto): Observable<ApiResponse<VoucherSavedDto>> {
    return this.http.post<ApiResponse<VoucherSavedDto>>(this.vouchersUrl(v.voucherTypeId), v);
  }

  cancelVoucher(id: number, body: { version?: number | null; reason: string }, type = 5): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.vouchersUrl(type)}/${id}/cancel`, body);
  }

  voucherHistory(id: number, type = 5): Observable<ApiResponse<VoucherAuditDto[]>> {
    return this.http.get<ApiResponse<VoucherAuditDto[]>>(`${this.vouchersUrl(type)}/${id}/history`);
  }

  /** The ledger's balance at the caller's branch, leaving out the voucher being changed. */
  ledgerBalance(id: number, exclude?: number | null): Observable<ApiResponse<LedgerBalanceDto>> {
    const params: Record<string, number> = {};
    if (exclude) params['exclude'] = exclude;
    return this.http.get<ApiResponse<LedgerBalanceDto>>(`${this.base}/ledgers/${id}/balance`, { params });
  }

  // ── Reports (page 13): the ledger report, at the caller's branch ──

  ledgerReport(q: { ledgerId: number; from: string; to: string; skip?: number; take?: number }): Observable<ApiResponse<LedgerReportDto>> {
    const params: Record<string, string | number> = { ledgerId: q.ledgerId, from: q.from, to: q.to, skip: q.skip ?? 0, take: q.take ?? 500 };
    return this.http.get<ApiResponse<LedgerReportDto>>(`${this.base}/reports/ledger`, { params });
  }

  ledgerBills(ledgerId: number, settled: boolean): Observable<ApiResponse<LedgerBillDto[]>> {
    return this.http.get<ApiResponse<LedgerBillDto[]>>(`${this.base}/reports/ledger/${ledgerId}/bills`, { params: { settled } });
  }

  /** Finance › Reports › Daybook (page 14): the branch's vouchers in a period; types = voucher type ids (empty = all). */
  daybook(q: { from: string; to: string; types?: number[]; cancelled?: boolean; skip?: number; take?: number }): Observable<ApiResponse<DaybookDto>> {
    const params: Record<string, string | number | boolean> = { from: q.from, to: q.to, types: (q.types ?? []).join(','), cancelled: !!q.cancelled, skip: q.skip ?? 0, take: q.take ?? 500 };
    return this.http.get<ApiResponse<DaybookDto>>(`${this.base}/reports/daybook`, { params });
  }

  /** Finance › Reports › Trial Balance (page 15): every group and ledger of the branch; zero = also ledgers with nothing. */
  trialBalance(q: { from: string; to: string; zero?: boolean }): Observable<ApiResponse<TrialBalanceDto>> {
    return this.http.get<ApiResponse<TrialBalanceDto>>(`${this.base}/reports/trial-balance`, { params: { from: q.from, to: q.to, zero: !!q.zero } });
  }

  /** Finance › Reports › Cash / Bank book (page 16): every cash and bank ledger of the branch. */
  cashBank(q: { from: string; to: string; zero?: boolean }): Observable<ApiResponse<CashBankDto>> {
    return this.http.get<ApiResponse<CashBankDto>>(`${this.base}/reports/cash-bank`, { params: { from: q.from, to: q.to, zero: !!q.zero } });
  }

  /** One cash / bank ledger month by month (Tally Monthly Summary). */
  cashBankMonths(ledgerId: number, q: { from: string; to: string }): Observable<ApiResponse<CashBankMonthsDto>> {
    return this.http.get<ApiResponse<CashBankMonthsDto>>(`${this.base}/reports/cash-bank/${ledgerId}/months`, { params: { from: q.from, to: q.to } });
  }

  /** Finance › Reports › Profit & Loss (page 17): the Trading and Profit & Loss sides of the branch for a period. */
  profitLoss(q: { from: string; to: string }): Observable<ApiResponse<ProfitLossDto>> {
    return this.http.get<ApiResponse<ProfitLossDto>>(`${this.base}/reports/profit-loss`, { params: { from: q.from, to: q.to } });
  }

  balanceSheet(q: { from: string; to: string }): Observable<ApiResponse<BalanceSheetDto>> {
    return this.http.get<ApiResponse<BalanceSheetDto>>(`${this.base}/reports/balance-sheet`, { params: { from: q.from, to: q.to } });
  }

  /** Finance › Reports › Outstanding (page 20): both sides of the branch as on a date; basis = due / bill; groupId = one group (empty: every party group). */
  outstanding(q: { asOn: string; basis: 'due' | 'bill'; groupId?: number | null }): Observable<ApiResponse<OutstandingDto>> {
    const params: Record<string, string | number> = { asOn: q.asOn, basis: q.basis };
    if (q.groupId) params['groupId'] = q.groupId;
    return this.http.get<ApiResponse<OutstandingDto>>(`${this.base}/reports/outstanding`, { params });
  }

  /** Finance › Reports › Accounts › Group Summary: the trial balance, on the Accounts right. */
  groupSummary(q: { from: string; to: string; zero?: boolean }): Observable<ApiResponse<TrialBalanceDto>> {
    return this.http.get<ApiResponse<TrialBalanceDto>>(`${this.base}/reports/group-summary`, { params: { from: q.from, to: q.to, zero: !!q.zero } });
  }

  /** Finance › Reports › Accounts › Group Vouchers: every entry of the ledgers of a group (and its sub-groups). */
  groupVouchers(q: { groupId: number; from: string; to: string; skip?: number; take?: number }): Observable<ApiResponse<GroupVouchersDto>> {
    return this.http.get<ApiResponse<GroupVouchersDto>>(`${this.base}/reports/group-vouchers`, { params: { groupId: q.groupId, from: q.from, to: q.to, skip: q.skip ?? 0, take: q.take ?? 500 } });
  }

  /** Finance › Vouchers › Voucher Register (page 19): the months of the period with counts per type. */
  voucherRegisterMonths(q: { from: string; to: string; types?: number[] }): Observable<ApiResponse<VoucherRegisterMonthsDto>> {
    return this.http.get<ApiResponse<VoucherRegisterMonthsDto>>(`${this.base}/vouchers/register/months`, { params: { from: q.from, to: q.to, types: (q.types ?? []).join(",") } });
  }

  /** The vouchers of the period in series and number order, with the filters set. */
  voucherRegister(q: VoucherRegisterQuery): Observable<ApiResponse<VoucherRegisterDto>> {
    const params: Record<string, string | number> = { from: q.from, to: q.to, types: (q.types ?? []).join(","), status: q.status ?? 1, skip: q.skip ?? 0, take: q.take ?? 500 };
    for (const k of ["ledgerId", "amountFrom", "amountTo", "costCentreId", "finProjectId", "seriesId", "enteredBy", "search"] as const) {
      const v = q[k];
      if (v !== null && v !== undefined && v !== "") params[k] = v;
    }
    return this.http.get<ApiResponse<VoucherRegisterDto>>(`${this.base}/vouchers/register`, { params });
  }

  /** The vouchers to print at once (at most 200), in the order given. */
  vouchersForPrint(ids: number[]): Observable<ApiResponse<VoucherDto[]>> {
    return this.http.get<ApiResponse<VoucherDto[]>>(`${this.base}/vouchers/print`, { params: { ids: ids.join(",") } });
  }

  // ── Duplicate and Recurring (page 21, FinanceRecurringController) ──

  duplicatePreview(r: DuplicateRequestDto): Observable<ApiResponse<DuplicatePreviewDto>> {
    return this.http.post<ApiResponse<DuplicatePreviewDto>>(`${this.base}/recurring/duplicate/preview`, r);
  }
  duplicate(r: DuplicateRequestDto): Observable<ApiResponse<BatchResultDto>> {
    return this.http.post<ApiResponse<BatchResultDto>>(`${this.base}/recurring/duplicate`, r);
  }
  recurringList(): Observable<ApiResponse<RecurringPageDto>> {
    return this.http.get<ApiResponse<RecurringPageDto>>(`${this.base}/recurring`);
  }
  recurringGet(id: number): Observable<ApiResponse<RecurringScheduleDto>> {
    return this.http.get<ApiResponse<RecurringScheduleDto>>(`${this.base}/recurring/${id}`);
  }
  recurringNew(voucherId: number): Observable<ApiResponse<RecurringScheduleDto>> {
    return this.http.get<ApiResponse<RecurringScheduleDto>>(`${this.base}/recurring/new`, { params: { voucherId } });
  }
  recurringSave(s: RecurringScheduleDto): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/recurring`, s);
  }
  recurringActive(id: number, isActive: boolean): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/recurring/${id}/active`, { isActive });
  }
  recurringPost(id: number, amount?: number | null): Observable<ApiResponse<BatchResultDto>> {
    return this.http.post<ApiResponse<BatchResultDto>>(`${this.base}/recurring/${id}/post`, { amount: amount ?? null });
  }
  batches(): Observable<ApiResponse<VoucherBatchDto[]>> {
    return this.http.get<ApiResponse<VoucherBatchDto[]>>(`${this.base}/recurring/batches`);
  }
  undoBatch(id: number, reason: string): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/recurring/batches/${id}/undo`, { reason });
  }

  // ── HSN / SAC (page 22): the standard list or the tenant's own list ──
  hsnMode(): Observable<ApiResponse<HsnMode>> { return this.http.get<ApiResponse<HsnMode>>(`${this.base}/hsn/mode`); }
  /** Owner only. Own: the first time copies the standard list. */
  setHsnMode(mode: 'Standard' | 'Own'): Observable<ApiResponse<HsnMode>> { return this.http.post<ApiResponse<HsnMode>>(`${this.base}/hsn/mode`, { mode }); }
  hsnList(q: HsnListQuery): Observable<ApiResponse<HsnList>> {
    const params: Record<string, string> = {};
    Object.entries(q).forEach(([k, v]) => { if (v !== '' && v != null) params[k] = String(v); });
    return this.http.get<ApiResponse<HsnList>>(`${this.base}/hsn`, { params });
  }
  hsnGet(code: string): Observable<ApiResponse<HsnDetail>> { return this.http.get<ApiResponse<HsnDetail>>(`${this.base}/hsn/${encodeURIComponent(code)}`); }
  hsnSave(dto: HsnSave): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.base}/hsn`, dto); }
  hsnAddRate(dto: HsnRateAdd): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.base}/hsn/rates`, dto); }
  hsnImport(rows: HsnImportRow[], apply: boolean): Observable<ApiResponse<HsnImportResult>> { return this.http.post<ApiResponse<HsnImportResult>>(`${this.base}/hsn/import`, { rows, apply }); }
  hsnStandardChanges(): Observable<ApiResponse<HsnStdChange[]>> { return this.http.get<ApiResponse<HsnStdChange[]>>(`${this.base}/hsn/standard-changes`); }
  hsnDecide(changeIds: number[], decision: 'take' | 'ignore'): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/hsn/standard-changes`, { changeIds, decision });
  }

  // ── Items (page 23) ──
  itemPage(): Observable<ApiResponse<ItemPage>> { return this.http.get<ApiResponse<ItemPage>>(`${this.base}/items/page`); }
  itemList(q: ItemListQuery): Observable<ApiResponse<ItemList>> {
    const params: Record<string, string | number | boolean> = {};
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') params[k] = v as string | number | boolean;
    return this.http.get<ApiResponse<ItemList>>(`${this.base}/items`, { params });
  }
  itemGet(id: number): Observable<ApiResponse<ItemDetail>> { return this.http.get<ApiResponse<ItemDetail>>(`${this.base}/items/${id}`); }
  /** What is in the godown now, in words ('' = nothing). */
  godownInUse(id: number): Observable<ApiResponse<string>> { return this.http.get<ApiResponse<string>>(`${this.base}/godowns/${id}/in-use`); }
  /** The stock left, in words ('' = none), asked before the item is deactivated. */
  itemInUse(id: number): Observable<ApiResponse<string>> { return this.http.get<ApiResponse<string>>(`${this.base}/items/${id}/in-use`); }
  /** The balance left, in words ('' = none), asked before the ledger is deactivated. */
  ledgerInUse(id: number): Observable<ApiResponse<string>> { return this.http.get<ApiResponse<string>>(`${this.base}/ledgers/${id}/in-use`); }
  itemSave(item: Item): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.base}/items`, item); }
  itemGroupSave(group: Partial<ItemGroup>): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.base}/items/groups`, group); }
  itemErpSummary(): Observable<ApiResponse<ItemErpSummary>> { return this.http.get<ApiResponse<ItemErpSummary>>(`${this.base}/items/erp-summary`); }
  itemFromErp(): Observable<ApiResponse<ItemFromErpResult>> { return this.http.post<ApiResponse<ItemFromErpResult>>(`${this.base}/items/from-erp`, {}); }
  itemGstOptions(code: string): Observable<ApiResponse<ItemGstOption[]>> { return this.http.get<ApiResponse<ItemGstOption[]>>(`${this.base}/items/gst-options`, { params: { code } }); }
  itemLink(link: { productMasterId?: number; sparePartId?: number }): Observable<ApiResponse<ItemLink | null>> {
    const params: Record<string, number> = {};
    if (link.productMasterId) params['productMasterId'] = link.productMasterId;
    if (link.sparePartId) params['sparePartId'] = link.sparePartId;
    return this.http.get<ApiResponse<ItemLink | null>>(`${this.base}/items/link`, { params });
  }

  // ── Item groups and price lists (page 24) ──
  itemGroupTree(): Observable<ApiResponse<ItemGroupTree>> { return this.http.get<ApiResponse<ItemGroupTree>>(`${this.base}/item-groups`); }
  itemGroupUpdate(group: Partial<ItemGroup>): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.base}/item-groups`, group); }
  priceListPage(): Observable<ApiResponse<PriceListPage>> { return this.http.get<ApiResponse<PriceListPage>>(`${this.base}/price-lists`); }
  priceListSave(list: PriceList): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.base}/price-lists`, list); }
  priceRates(id: number, q: PriceRateQuery): Observable<ApiResponse<PriceRateGrid>> {
    const params: Record<string, string | number> = {};
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') params[k] = v as string | number;
    return this.http.get<ApiResponse<PriceRateGrid>>(`${this.base}/price-lists/${id}/rates`, { params });
  }
  priceRatesSave(id: number, fromDate: string, rows: PriceRateSaveRow[]): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/price-lists/${id}/rates`, { fromDate, rows });
  }
  priceFill(id: number, dto: PriceFill): Observable<ApiResponse<PriceFillRow[]>> { return this.http.post<ApiResponse<PriceFillRow[]>>(`${this.base}/price-lists/${id}/fill`, dto); }
  priceImport(id: number, asOn: string, rows: PriceImportRow[]): Observable<ApiResponse<PriceImportRow[]>> {
    return this.http.post<ApiResponse<PriceImportRow[]>>(`${this.base}/price-lists/${id}/import`, { asOn, rows });
  }

  // ── Books Lock (page 26) ──
  getBooksLock(): Observable<ApiResponse<BooksLockDto>> { return this.http.get<ApiResponse<BooksLockDto>>(`${this.base}/books-lock`); }
  saveBooksLock(dto: BooksLockSave): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.base}/books-lock`, dto); }
  booksLockCount(upTo: string): Observable<ApiResponse<number>> { return this.http.get<ApiResponse<number>>(`${this.base}/books-lock/count`, { params: { upTo } }); }

  // ── Purchase Order (ProjectDB 94) ──
  private orders = () => `${this.base}/orders/purchase`;
  newOrder(date?: string | null): Observable<ApiResponse<VoucherNewDto>> {
    return this.http.get<ApiResponse<VoucherNewDto>>(`${this.orders()}/new`, { params: date ? { date } : {} });
  }
  listOrders(q: OrderListQuery): Observable<ApiResponse<OrderPage>> {
    const params: Record<string, string> = { chip: String(q.chip), skip: String(q.skip ?? 0), take: String(q.take ?? 100) };
    if (q.from) params['from'] = q.from;
    if (q.to) params['to'] = q.to;
    if (q.search) params['search'] = q.search;
    return this.http.get<ApiResponse<OrderPage>>(this.orders(), { params });
  }
  getOrder(id: number): Observable<ApiResponse<Order>> { return this.http.get<ApiResponse<Order>>(`${this.orders()}/${id}`); }
  saveOrder(o: Order): Observable<ApiResponse<OrderSaved>> { return this.http.post<ApiResponse<OrderSaved>>(this.orders(), o); }
  approveOrder(id: number, body: OrderAction): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.orders()}/${id}/approve`, body); }
  sendBackOrder(id: number, body: OrderAction): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.orders()}/${id}/send-back`, body); }
  shortCloseOrder(id: number, body: OrderAction): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.orders()}/${id}/short-close`, body); }
  cancelOrder(id: number, body: OrderAction): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.orders()}/${id}/cancel`, body); }
  orderHistory(id: number): Observable<ApiResponse<VoucherAuditDto[]>> { return this.http.get<ApiResponse<VoucherAuditDto[]>>(`${this.orders()}/${id}/history`); }
  /** The GST engine's estimate, nothing saved. */
  gstPreview(dto: GstPreview): Observable<ApiResponse<GstResult>> { return this.http.post<ApiResponse<GstResult>>(`${this.base}/gst/preview`, dto); }
  itemStock(id: number): Observable<ApiResponse<ItemStock>> { return this.http.get<ApiResponse<ItemStock>>(`${this.base}/items/${id}/stock`); }

  // ── Goods Received (ProjectDB 95) ──
  private grvs = () => `${this.base}/orders/receipt-note`;
  newGrv(date?: string | null): Observable<ApiResponse<VoucherNewDto>> {
    return this.http.get<ApiResponse<VoucherNewDto>>(`${this.grvs()}/new`, { params: date ? { date } : {} });
  }
  listGrvs(q: GrvListQuery): Observable<ApiResponse<GrvPage>> {
    const params: Record<string, string> = { chip: String(q.chip), skip: String(q.skip ?? 0), take: String(q.take ?? 100) };
    if (q.showCancelled) params['showCancelled'] = 'true';
    if (q.from) params['from'] = q.from;
    if (q.to) params['to'] = q.to;
    if (q.search) params['search'] = q.search;
    return this.http.get<ApiResponse<GrvPage>>(this.grvs(), { params });
  }
  getGrv(id: number): Observable<ApiResponse<Grv>> { return this.http.get<ApiResponse<Grv>>(`${this.grvs()}/${id}`); }
  saveGrv(g: Grv): Observable<ApiResponse<GrvSaved>> { return this.http.post<ApiResponse<GrvSaved>>(this.grvs(), g); }
  cancelGrv(id: number, body: OrderAction): Observable<ApiResponse<GrvSaved>> { return this.http.post<ApiResponse<GrvSaved>>(`${this.grvs()}/${id}/cancel`, body); }
  grvHistory(id: number): Observable<ApiResponse<VoucherAuditDto[]>> { return this.http.get<ApiResponse<VoucherAuditDto[]>>(`${this.grvs()}/${id}/history`); }
  /** The open lines of the approved orders of a supplier, to pick on a GRV. */
  grvOrderLines(party: number): Observable<ApiResponse<OrderLine[]>> { return this.http.get<ApiResponse<OrderLine[]>>(`${this.grvs()}/order-lines`, { params: { party: String(party) } }); }

  // ── Purchase invoice (ProjectDB 96) ──
  private purchases = () => `${this.base}/purchase`;
  newPurchase(date?: string | null): Observable<ApiResponse<VoucherNewDto>> {
    return this.http.get<ApiResponse<VoucherNewDto>>(`${this.purchases()}/new`, { params: date ? { date } : {} });
  }
  listPurchases(q: PurchaseListQuery): Observable<ApiResponse<PurchasePage>> {
    const params: Record<string, string> = { skip: String(q.skip ?? 0), take: String(q.take ?? 100) };
    if (q.showCancelled) params['showCancelled'] = 'true';
    if (q.from) params['from'] = q.from;
    if (q.to) params['to'] = q.to;
    if (q.search) params['search'] = q.search;
    return this.http.get<ApiResponse<PurchasePage>>(this.purchases(), { params });
  }
  /** The open projects of the branch besides General: none = no Project box. */
  purchaseProjects(): Observable<ApiResponse<SalesProjectPick[]>> { return this.http.get<ApiResponse<SalesProjectPick[]>>(`${this.purchases()}/projects`); }
  getPurchase(id: number): Observable<ApiResponse<Purchase>> { return this.http.get<ApiResponse<Purchase>>(`${this.purchases()}/${id}`); }
  /** The GST, charges, totals and postings of a bill being typed; nothing saved. */
  computePurchase(p: Purchase): Observable<ApiResponse<PurchaseComputed>> { return this.http.post<ApiResponse<PurchaseComputed>>(`${this.purchases()}/compute`, p); }
  savePurchase(p: Purchase): Observable<ApiResponse<PurchaseSaved>> { return this.asked({ id: p.voucherId, date: p.voucherDate, inward: true }, () => this.http.post<ApiResponse<PurchaseSaved>>(this.purchases(), p)); }
  cancelPurchase(id: number, body: OrderAction): Observable<ApiResponse<PurchaseSaved>> { return this.asked({ id, what: 'cancel', inward: true }, () => this.http.post<ApiResponse<PurchaseSaved>>(`${this.purchases()}/${id}/cancel`, body)); }
  purchaseHistory(id: number): Observable<ApiResponse<VoucherAuditDto[]>> { return this.http.get<ApiResponse<VoucherAuditDto[]>>(`${this.purchases()}/${id}/history`); }
  /** The GRV lines not billed and the order lines not received of a supplier, to pick on a bill. */
  purchaseOpenLines(party: number, id = 0): Observable<ApiResponse<PurchaseOpenLine[]>> {
    return this.http.get<ApiResponse<PurchaseOpenLine[]>>(`${this.purchases()}/open-lines`, { params: { party: String(party), id: String(id) } });
  }
  // ── Sales invoice (ProjectDB 98) ──
  private salesInvoices = () => `${this.base}/sales-invoice`;
  newSalesInvoice(date?: string | null): Observable<ApiResponse<VoucherNewDto>> {
    return this.http.get<ApiResponse<VoucherNewDto>>(`${this.salesInvoices()}/new`, { params: date ? { date } : {} });
  }
  listSalesInvoices(q: SalesInvoiceListQuery): Observable<ApiResponse<SalesInvoicePage>> {
    const params: Record<string, string> = { skip: String(q.skip ?? 0), take: String(q.take ?? 100) };
    if (q.showCancelled) params['showCancelled'] = 'true';
    if (q.seriesId) params['seriesId'] = String(q.seriesId);
    if (q.from) params['from'] = q.from;
    if (q.to) params['to'] = q.to;
    if (q.search) params['search'] = q.search;
    return this.http.get<ApiResponse<SalesInvoicePage>>(this.salesInvoices(), { params });
  }
  getSalesInvoice(id: number): Observable<ApiResponse<SalesInvoice>> { return this.http.get<ApiResponse<SalesInvoice>>(`${this.salesInvoices()}/${id}`); }
  computeSalesInvoice(p: SalesInvoice): Observable<ApiResponse<SalesInvoiceComputed>> { return this.http.post<ApiResponse<SalesInvoiceComputed>>(`${this.salesInvoices()}/compute`, p); }
  saveSalesInvoice(p: SalesInvoice): Observable<ApiResponse<SalesInvoiceSaved>> { return this.asked({ id: p.voucherId, date: p.voucherDate }, () => this.http.post<ApiResponse<SalesInvoiceSaved>>(this.salesInvoices(), p)); }
  cancelSalesInvoice(id: number, body: OrderAction): Observable<ApiResponse<SalesInvoiceSaved>> { return this.asked({ id, what: 'cancel' }, () => this.http.post<ApiResponse<SalesInvoiceSaved>>(`${this.salesInvoices()}/${id}/cancel`, body)); }
  salesInvoiceHistory(id: number): Observable<ApiResponse<VoucherAuditDto[]>> { return this.http.get<ApiResponse<VoucherAuditDto[]>>(`${this.salesInvoices()}/${id}/history`); }
  /** The customer: credit limit, balance at all branches (without invoice id), ship-to addresses. */
  salesParty(party: number, id = 0): Observable<ApiResponse<SalesParty>> {
    return this.http.get<ApiResponse<SalesParty>>(`${this.salesInvoices()}/party/${party}`, { params: { id: String(id) } });
  }
  /** An item on an invoice line: the rate it takes, batches and serial numbers in stock at the branch, the customer's last rate. */
  salesItemInfo(itemId: number, party: number | null, id = 0, date?: string | null, qty?: number | null): Observable<ApiResponse<SalesItemInfo>> {
    const params: Record<string, string> = { id: String(id) };
    if (party) params['party'] = String(party);
    if (date) params['date'] = date;
    if (qty) params['qty'] = String(qty);
    return this.http.get<ApiResponse<SalesItemInfo>>(`${this.salesInvoices()}/item/${itemId}`, { params });
  }
  /** The open projects of the branch besides General; empty = the invoice has no Project box. */
  salesInvoiceProjects(): Observable<ApiResponse<SalesProjectPick[]>> { return this.http.get<ApiResponse<SalesProjectPick[]>>(`${this.salesInvoices()}/projects`); }
  salesInvoiceSalesmen(): Observable<ApiResponse<SalesmanPick[]>> { return this.http.get<ApiResponse<SalesmanPick[]>>(`${this.salesInvoices()}/salesmen`); }
  /** The DC lines of a customer an invoice can pick (what is left besides invoice id). */
  salesDcLines(party: number, id = 0): Observable<ApiResponse<DcOpenLine[]>> {
    return this.http.get<ApiResponse<DcOpenLine[]>>(`${this.salesInvoices()}/dc-lines`, { params: { party: String(party), id: String(id) } });
  }

  // ── Delivery Note (ProjectDB 99) ──
  private deliveryNotes = () => `${this.base}/delivery-note`;
  newDeliveryNote(date?: string | null): Observable<ApiResponse<DeliveryNoteNew>> {
    return this.http.get<ApiResponse<DeliveryNoteNew>>(`${this.deliveryNotes()}/new`, { params: date ? { date } : {} });
  }
  listDeliveryNotes(q: DeliveryNoteListQuery): Observable<ApiResponse<DeliveryNotePage>> {
    const params: Record<string, string> = { chip: String(q.chip), skip: String(q.skip ?? 0), take: String(q.take ?? 100) };
    if (q.showCancelled) params['showCancelled'] = 'true';
    if (q.from) params['from'] = q.from;
    if (q.to) params['to'] = q.to;
    if (q.search) params['search'] = q.search;
    return this.http.get<ApiResponse<DeliveryNotePage>>(this.deliveryNotes(), { params });
  }
  getDeliveryNote(id: number): Observable<ApiResponse<DeliveryNote>> { return this.http.get<ApiResponse<DeliveryNote>>(`${this.deliveryNotes()}/${id}`); }
  saveDeliveryNote(d: DeliveryNote): Observable<ApiResponse<DeliveryNoteSaved>> { return this.http.post<ApiResponse<DeliveryNoteSaved>>(this.deliveryNotes(), d); }
  cancelDeliveryNote(id: number, body: OrderAction): Observable<ApiResponse<DeliveryNoteSaved>> { return this.http.post<ApiResponse<DeliveryNoteSaved>>(`${this.deliveryNotes()}/${id}/cancel`, body); }
  deliveryNoteHistory(id: number): Observable<ApiResponse<VoucherAuditDto[]>> { return this.http.get<ApiResponse<VoucherAuditDto[]>>(`${this.deliveryNotes()}/${id}/history`); }
  /** The customer's DCs not fully invoiced (besides DC id). */
  dcPending(party: number, id = 0): Observable<ApiResponse<DcPending>> {
    return this.http.get<ApiResponse<DcPending>>(`${this.deliveryNotes()}/pending/${party}`, { params: { id: String(id) } });
  }

  // ── Purchase return: Debit Note with items (ProjectDB 97) ──
  private purchaseReturns = () => `${this.base}/purchase-return`;
  newPurchaseReturn(date?: string | null): Observable<ApiResponse<VoucherNewDto>> {
    return this.http.get<ApiResponse<VoucherNewDto>>(`${this.purchaseReturns()}/new`, { params: date ? { date } : {} });
  }
  listPurchaseReturns(q: PurchaseListQuery): Observable<ApiResponse<PurchaseReturnPage>> {
    const params: Record<string, string> = { skip: String(q.skip ?? 0), take: String(q.take ?? 100) };
    if (q.showCancelled) params['showCancelled'] = 'true';
    if (q.from) params['from'] = q.from;
    if (q.to) params['to'] = q.to;
    if (q.search) params['search'] = q.search;
    return this.http.get<ApiResponse<PurchaseReturnPage>>(this.purchaseReturns(), { params });
  }
  getPurchaseReturn(id: number): Observable<ApiResponse<PurchaseReturn>> { return this.http.get<ApiResponse<PurchaseReturn>>(`${this.purchaseReturns()}/${id}`); }
  /** The GST (at the bill's rates), totals and postings of a return being typed; nothing saved. */
  computePurchaseReturn(p: PurchaseReturn): Observable<ApiResponse<PurchaseComputed>> { return this.http.post<ApiResponse<PurchaseComputed>>(`${this.purchaseReturns()}/compute`, p); }
  savePurchaseReturn(p: PurchaseReturn): Observable<ApiResponse<PurchaseSaved>> { return this.asked({ id: p.voucherId, date: p.voucherDate, inward: true }, () => this.http.post<ApiResponse<PurchaseSaved>>(this.purchaseReturns(), p)); }
  cancelPurchaseReturn(id: number, body: OrderAction): Observable<ApiResponse<PurchaseSaved>> { return this.asked({ id, what: 'cancel', inward: true }, () => this.http.post<ApiResponse<PurchaseSaved>>(`${this.purchaseReturns()}/${id}/cancel`, body)); }
  purchaseReturnHistory(id: number): Observable<ApiResponse<VoucherAuditDto[]>> { return this.http.get<ApiResponse<VoucherAuditDto[]>>(`${this.purchaseReturns()}/${id}/history`); }
  /** The supplier's open bills at the branch (Alt+B), without this return. */
  purchaseReturnOpenBills(party: number, id = 0): Observable<ApiResponse<PartyOpenBillsDto>> {
    return this.http.get<ApiResponse<PartyOpenBillsDto>>(`${this.purchaseReturns()}/open-bills/${party}`, { params: { id: String(id) } });
  }
  /** The bill lines of a supplier that can still go back, and the serials in stock on them (bill = one bill only). */
  purchaseReturnable(party: number, id = 0, bill?: number | null): Observable<ApiResponse<PurchaseReturnable>> {
    const params: Record<string, string> = { party: String(party), id: String(id) };
    if (bill) params['bill'] = String(bill);
    return this.http.get<ApiResponse<PurchaseReturnable>>(`${this.purchaseReturns()}/returnable`, { params });
  }

  // ── Sales return: Credit Note with items (ProjectDB 100) ──
  private salesReturns = () => `${this.base}/sales-return`;
  newSalesReturn(date?: string | null): Observable<ApiResponse<VoucherNewDto>> {
    return this.http.get<ApiResponse<VoucherNewDto>>(`${this.salesReturns()}/new`, { params: date ? { date } : {} });
  }
  listSalesReturns(q: PurchaseListQuery): Observable<ApiResponse<SalesReturnPage>> {
    const params: Record<string, string> = { skip: String(q.skip ?? 0), take: String(q.take ?? 100) };
    if (q.showCancelled) params['showCancelled'] = 'true';
    if (q.from) params['from'] = q.from;
    if (q.to) params['to'] = q.to;
    if (q.search) params['search'] = q.search;
    return this.http.get<ApiResponse<SalesReturnPage>>(this.salesReturns(), { params });
  }
  getSalesReturn(id: number): Observable<ApiResponse<SalesReturn>> { return this.http.get<ApiResponse<SalesReturn>>(`${this.salesReturns()}/${id}`); }
  /** The GST (at the invoice's rates), totals, postings and the customer's balance of a return being typed; nothing saved. */
  computeSalesReturn(p: SalesReturn): Observable<ApiResponse<SalesInvoiceComputed>> { return this.http.post<ApiResponse<SalesInvoiceComputed>>(`${this.salesReturns()}/compute`, p); }
  saveSalesReturn(p: SalesReturn): Observable<ApiResponse<PurchaseSaved>> { return this.asked({ id: p.voucherId, date: p.voucherDate }, () => this.http.post<ApiResponse<PurchaseSaved>>(this.salesReturns(), p)); }
  cancelSalesReturn(id: number, body: OrderAction): Observable<ApiResponse<PurchaseSaved>> { return this.asked({ id, what: 'cancel' }, () => this.http.post<ApiResponse<PurchaseSaved>>(`${this.salesReturns()}/${id}/cancel`, body)); }
  salesReturnHistory(id: number): Observable<ApiResponse<VoucherAuditDto[]>> { return this.http.get<ApiResponse<VoucherAuditDto[]>>(`${this.salesReturns()}/${id}/history`); }
  /** The customer's open bills at the branch (Alt+B), without this return. */
  salesReturnOpenBills(party: number, id = 0): Observable<ApiResponse<PartyOpenBillsDto>> {
    return this.http.get<ApiResponse<PartyOpenBillsDto>>(`${this.salesReturns()}/open-bills/${party}`, { params: { id: String(id) } });
  }
  /** The invoice lines of a customer that can still come back, and the serials sold on them (invoice = one invoice only). */
  salesReturnable(party: number, id = 0, invoice?: number | null): Observable<ApiResponse<SalesReturnable>> {
    const params: Record<string, string> = { party: String(party), id: String(id) };
    if (invoice) params['invoice'] = String(invoice);
    return this.http.get<ApiResponse<SalesReturnable>>(`${this.salesReturns()}/returnable`, { params });
  }

  // ── Sales Register / Purchase Register (page 36, ProjectDB 101): read only ──
  private gstParams(q: GstRegisterQuery): Record<string, string | number | boolean> {
    const p: Record<string, string | number | boolean> = { from: q.from, to: q.to, returns: q.returns ?? true, cancelled: q.cancelled ?? false, skip: q.skip ?? 0, take: q.take ?? 200 };
    if (q.seriesId) p['seriesId'] = q.seriesId;
    if (q.search) p['search'] = q.search;
    return p;
  }
  gstRegisterMonths(side: GstSide, q: GstRegisterQuery): Observable<ApiResponse<GstRegisterMonths>> {
    return this.http.get<ApiResponse<GstRegisterMonths>>(`${this.base}/gst-register/${side}/months`, { params: this.gstParams(q) });
  }
  gstRegisterRows(side: GstSide, q: GstRegisterQuery): Observable<ApiResponse<GstRegisterRows>> {
    return this.http.get<ApiResponse<GstRegisterRows>>(`${this.base}/gst-register/${side}/rows`, { params: this.gstParams(q) });
  }

  // ── Closing Stock (page 38, ProjectDB 103) ──
  closingStock(): Observable<ApiResponse<ClosingStockPageDto>> {
    return this.http.get<ApiResponse<ClosingStockPageDto>>(`${this.base}/closing-stock`);
  }
  closingStockValue(asOn: string): Observable<ApiResponse<ClosingStockValueDto>> {
    return this.http.get<ApiResponse<ClosingStockValueDto>>(`${this.base}/closing-stock/value`, { params: { asOn } });
  }
  saveClosingStock(dto: ClosingStockDto): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/closing-stock`, dto);
  }
  deleteClosingStock(id: number, version: number): Observable<ApiResponse<number>> {
    return this.http.delete<ApiResponse<number>>(`${this.base}/closing-stock/${id}`, { params: { version } });
  }

  // ── Physical Stock (page 39, ProjectDB 104) ──
  private counts = () => `${this.base}/stock-counts`;
  newStockCount(date?: string | null): Observable<ApiResponse<VoucherNewDto>> {
    return this.http.get<ApiResponse<VoucherNewDto>>(`${this.counts()}/new`, { params: date ? { date } : {} });
  }
  listStockCounts(q: StockCountListQuery): Observable<ApiResponse<StockCountPage>> {
    const params: Record<string, string> = { chip: String(q.chip), skip: String(q.skip ?? 0), take: String(q.take ?? 100) };
    if (q.showCancelled) params['showCancelled'] = 'true';
    if (q.from) params['from'] = q.from;
    if (q.to) params['to'] = q.to;
    if (q.search) params['search'] = q.search;
    return this.http.get<ApiResponse<StockCountPage>>(this.counts(), { params });
  }
  stockCountSheet(q: StockCountSheetQuery): Observable<ApiResponse<StockCountSheet>> {
    const params: Record<string, string | number | boolean> = { asOn: q.asOn, godownId: q.godownId, allItems: q.allItems };
    if (q.itemGroupId) params['itemGroupId'] = q.itemGroupId;
    if (q.id) params['id'] = q.id;
    return this.http.get<ApiResponse<StockCountSheet>>(`${this.counts()}/sheet`, { params });
  }
  getStockCount(id: number): Observable<ApiResponse<StockCount>> { return this.http.get<ApiResponse<StockCount>>(`${this.counts()}/${id}`); }
  /** The count of a voucher (from the Stock Item Ledger). */
  stockCountOfVoucher(voucherId: number): Observable<ApiResponse<StockCount>> { return this.http.get<ApiResponse<StockCount>>(`${this.counts()}/voucher/${voucherId}`); }
  saveStockCount(c: StockCount): Observable<ApiResponse<StockCountSaved>> { return this.http.post<ApiResponse<StockCountSaved>>(this.counts(), c); }
  adjustStockCount(c: StockCount): Observable<ApiResponse<StockCountSaved>> { return this.http.post<ApiResponse<StockCountSaved>>(`${this.counts()}/adjust`, c); }
  cancelStockCount(id: number, body: OrderAction): Observable<ApiResponse<StockCountSaved>> { return this.http.post<ApiResponse<StockCountSaved>>(`${this.counts()}/${id}/cancel`, body); }
  stockCountHistory(id: number): Observable<ApiResponse<VoucherAuditDto[]>> { return this.http.get<ApiResponse<VoucherAuditDto[]>>(`${this.counts()}/${id}/history`); }

  // ── Godown Transfer (page 40, ProjectDB 105) ──
  private transfers = () => `${this.base}/godown-transfers`;
  newGodownTransfer(date?: string | null): Observable<ApiResponse<VoucherNewDto>> {
    return this.http.get<ApiResponse<VoucherNewDto>>(`${this.transfers()}/new`, { params: date ? { date } : {} });
  }
  listGodownTransfers(q: GodownTransferListQuery): Observable<ApiResponse<GodownTransferPage>> {
    const params: Record<string, string> = { skip: String(q.skip ?? 0), take: String(q.take ?? 100) };
    if (q.godownId) params['godownId'] = String(q.godownId);
    if (q.showCancelled) params['showCancelled'] = 'true';
    if (q.from) params['from'] = q.from;
    if (q.to) params['to'] = q.to;
    if (q.search) params['search'] = q.search;
    return this.http.get<ApiResponse<GodownTransferPage>>(this.transfers(), { params });
  }
  /** What can be moved out of a godown on a date; voucherId: the transfer being changed, left out. */
  godownStock(q: GodownStockQuery): Observable<ApiResponse<GodownStock>> {
    const params: Record<string, string | number> = { asOn: q.asOn, fromGodownId: q.fromGodownId };
    if (q.toGodownId) params['toGodownId'] = q.toGodownId;
    if (q.voucherId) params['voucherId'] = q.voucherId;
    return this.http.get<ApiResponse<GodownStock>>(`${this.transfers()}/stock`, { params });
  }
  getGodownTransfer(id: number): Observable<ApiResponse<GodownTransfer>> { return this.http.get<ApiResponse<GodownTransfer>>(`${this.transfers()}/${id}`); }
  saveGodownTransfer(t: GodownTransfer): Observable<ApiResponse<GodownTransferSaved>> { return this.http.post<ApiResponse<GodownTransferSaved>>(this.transfers(), t); }
  cancelGodownTransfer(id: number, body: OrderAction): Observable<ApiResponse<GodownTransferSaved>> { return this.http.post<ApiResponse<GodownTransferSaved>>(`${this.transfers()}/${id}/cancel`, body); }
  godownTransferHistory(id: number): Observable<ApiResponse<VoucherAuditDto[]>> { return this.http.get<ApiResponse<VoucherAuditDto[]>>(`${this.transfers()}/${id}/history`); }

  // ── Job Work (page 44, ProjectDB 112) ──
  private jobWork = () => `${this.base}/job-work`;
  /** The number series of a challan (JWO), or of a receipt (JWI). */
  newJobWork(receipt = false): Observable<ApiResponse<VoucherNewDto>> { return this.http.get<ApiResponse<VoucherNewDto>>(`${this.jobWork()}/${receipt ? 'new-receipt' : 'new'}`); }
  listJobWork(q: JobWorkListQuery): Observable<ApiResponse<JobWorkPage>> {
    const params: Record<string, string> = { side: String(q.side), skip: String(q.skip ?? 0), take: String(q.take ?? 100) };
    if (q.workerId) params['workerId'] = String(q.workerId);
    if (q.state) params['state'] = String(q.state);
    if (q.showCancelled) params['showCancelled'] = 'true';
    if (q.from) params['from'] = q.from;
    if (q.to) params['to'] = q.to;
    if (q.search) params['search'] = q.search;
    return this.http.get<ApiResponse<JobWorkPage>>(this.jobWork(), { params });
  }
  /** The material with the job workers at the end of a day. */
  jobWorkPending(asOn: string, workerId?: number | null): Observable<ApiResponse<JobWorkPending>> {
    return this.http.get<ApiResponse<JobWorkPending>>(`${this.jobWork()}/pending`, { params: { asOn, ...(workerId ? { workerId } : {}) } });
  }
  /** What a godown has on a date; toGodownId: the job worker's godown (Already there); voucherId: the challan being changed, left out. */
  jobWorkStock(q: GodownStockQuery): Observable<ApiResponse<GodownStock>> {
    const params: Record<string, string | number> = { asOn: q.asOn, fromGodownId: q.fromGodownId };
    if (q.toGodownId) params['toGodownId'] = q.toGodownId;
    if (q.voucherId) params['voucherId'] = q.voucherId;
    return this.http.get<ApiResponse<GodownStock>>(`${this.jobWork()}/stock`, { params });
  }
  jobWorkItems(): Observable<ApiResponse<StockJournalItem[]>> { return this.http.get<ApiResponse<StockJournalItem[]>>(`${this.jobWork()}/items`); }
  jobWorkBoms(): Observable<ApiResponse<BomRow[]>> { return this.http.get<ApiResponse<BomRow[]>>(`${this.jobWork()}/boms`); }
  jobWorkBom(itemId: number, asOn: string): Observable<ApiResponse<Bom>> { return this.http.get<ApiResponse<Bom>>(`${this.jobWork()}/boms/${itemId}`, { params: { asOn } }); }
  /** id: the challan, or one of its receipts. */
  getJobWork(id: number): Observable<ApiResponse<JobWork>> { return this.http.get<ApiResponse<JobWork>>(`${this.jobWork()}/${id}`); }
  /** With the values: the delivery challan must show them. */
  printJobWork(id: number): Observable<ApiResponse<JobWork>> { return this.http.get<ApiResponse<JobWork>>(`${this.jobWork()}/${id}/print`); }
  jobWorkHistory(id: number): Observable<ApiResponse<VoucherAuditDto[]>> { return this.http.get<ApiResponse<VoucherAuditDto[]>>(`${this.jobWork()}/${id}/history`); }
  sendJobWork(j: JobWork): Observable<ApiResponse<GodownTransferSaved>> { return this.http.post<ApiResponse<GodownTransferSaved>>(this.jobWork(), j); }
  receiveJobWork(id: number, body: JobWorkReceive): Observable<ApiResponse<GodownTransferSaved>> { return this.http.post<ApiResponse<GodownTransferSaved>>(`${this.jobWork()}/${id}/receive`, body); }
  cancelJobWork(id: number, body: OrderAction): Observable<ApiResponse<GodownTransferSaved>> { return this.http.post<ApiResponse<GodownTransferSaved>>(`${this.jobWork()}/${id}/cancel`, body); }

  // ── Project Material (page 49, ProjectDB 117) ──
  private projectMaterial = () => `${this.base}/project-material`;
  /** The number series of an issue (PMI), or of a return (PMR). */
  newProjectMaterial(back = false): Observable<ApiResponse<VoucherNewDto>> { return this.http.get<ApiResponse<VoucherNewDto>>(`${this.projectMaterial()}/${back ? 'new-return' : 'new'}`); }
  listProjectMaterial(q: ProjectMaterialListQuery): Observable<ApiResponse<ProjectMaterialPage>> {
    const params: Record<string, string> = { kind: String(q.kind), skip: String(q.skip ?? 0), take: String(q.take ?? 100) };
    if (q.projectId) params['projectId'] = String(q.projectId);
    if (q.itemId) params['itemId'] = String(q.itemId);
    if (q.showCancelled) params['showCancelled'] = 'true';
    if (q.from) params['from'] = q.from;
    if (q.to) params['to'] = q.to;
    if (q.search) params['search'] = q.search;
    return this.http.get<ApiResponse<ProjectMaterialPage>>(this.projectMaterial(), { params });
  }
  /** What a godown has on a date; voucherId: the issue being changed, left out. */
  projectMaterialStock(q: GodownStockQuery): Observable<ApiResponse<GodownStock>> {
    return this.http.get<ApiResponse<GodownStock>>(`${this.projectMaterial()}/stock`, { params: { asOn: q.asOn, fromGodownId: q.fromGodownId, ...(q.voucherId ? { voucherId: q.voucherId } : {}) } });
  }
  projectMaterialProjects(): Observable<ApiResponse<ProjectMaterialProject[]>> { return this.http.get<ApiResponse<ProjectMaterialProject[]>>(`${this.projectMaterial()}/projects`); }
  /** What can still come back from a project. */
  projectMaterialOpen(projectId: number): Observable<ApiResponse<ProjectMaterialOpen[]>> { return this.http.get<ApiResponse<ProjectMaterialOpen[]>>(`${this.projectMaterial()}/open`, { params: { projectId } }); }
  projectMaterialReport(from: string, to: string, projectId?: number | null): Observable<ApiResponse<ProjectMaterialReport>> {
    return this.http.get<ApiResponse<ProjectMaterialReport>>(`${this.projectMaterial()}/report`, { params: { from, to, ...(projectId ? { projectId } : {}) } });
  }
  getProjectMaterial(id: number): Observable<ApiResponse<ProjectMaterial>> { return this.http.get<ApiResponse<ProjectMaterial>>(`${this.projectMaterial()}/${id}`); }
  projectMaterialHistory(id: number): Observable<ApiResponse<VoucherAuditDto[]>> { return this.http.get<ApiResponse<VoucherAuditDto[]>>(`${this.projectMaterial()}/${id}/history`); }
  saveProjectMaterial(m: ProjectMaterial): Observable<ApiResponse<GodownTransferSaved>> { return this.http.post<ApiResponse<GodownTransferSaved>>(this.projectMaterial(), m); }
  returnProjectMaterial(m: ProjectMaterial): Observable<ApiResponse<GodownTransferSaved>> { return this.http.post<ApiResponse<GodownTransferSaved>>(`${this.projectMaterial()}/return`, m); }
  cancelProjectMaterial(id: number, body: OrderAction): Observable<ApiResponse<GodownTransferSaved>> { return this.http.post<ApiResponse<GodownTransferSaved>>(`${this.projectMaterial()}/${id}/cancel`, body); }

  // ── Branch Transfer (page 43, ProjectDB 108) ──
  private branchTransfers = () => `${this.base}/branch-transfers`;
  newBranchTransfer(date?: string | null): Observable<ApiResponse<BranchTransferNew>> {
    return this.http.get<ApiResponse<BranchTransferNew>>(`${this.branchTransfers()}/new`, { params: date ? { date } : {} });
  }
  /** Number series of a receipt (BTI) in this branch. */
  newBranchReceipt(): Observable<ApiResponse<VoucherNewDto>> { return this.http.get<ApiResponse<VoucherNewDto>>(`${this.branchTransfers()}/new-receipt`); }
  listBranchTransfers(q: BranchTransferListQuery): Observable<ApiResponse<BranchTransferPage>> {
    const params: Record<string, string> = { side: String(q.side), skip: String(q.skip ?? 0), take: String(q.take ?? 100) };
    if (q.otherId) params['otherId'] = String(q.otherId);
    if (q.state) params['state'] = String(q.state);
    if (q.showCancelled) params['showCancelled'] = 'true';
    if (q.from) params['from'] = q.from;
    if (q.to) params['to'] = q.to;
    if (q.search) params['search'] = q.search;
    return this.http.get<ApiResponse<BranchTransferPage>>(this.branchTransfers(), { params });
  }
  /** What can be sent from a godown on a date; voucherId: the transfer being changed, left out. */
  branchStock(q: GodownStockQuery): Observable<ApiResponse<GodownStock>> {
    const params: Record<string, string | number> = { asOn: q.asOn, fromGodownId: q.fromGodownId };
    if (q.voucherId) params['voucherId'] = q.voucherId;
    return this.http.get<ApiResponse<GodownStock>>(`${this.branchTransfers()}/stock`, { params });
  }
  /** The value and the GST of what is typed; nothing is saved. */
  previewBranchTransfer(t: BranchTransfer): Observable<ApiResponse<BranchTransferPreview>> { return this.http.post<ApiResponse<BranchTransferPreview>>(`${this.branchTransfers()}/preview`, t); }
  /** id: the transfer, or one of its receipts. */
  getBranchTransfer(id: number): Observable<ApiResponse<BranchTransfer>> { return this.http.get<ApiResponse<BranchTransfer>>(`${this.branchTransfers()}/${id}`); }
  /** With the values: a challan and an invoice must show them. */
  printBranchTransfer(id: number): Observable<ApiResponse<BranchTransfer>> { return this.http.get<ApiResponse<BranchTransfer>>(`${this.branchTransfers()}/${id}/print`); }
  saveBranchTransfer(t: BranchTransfer): Observable<ApiResponse<GodownTransferSaved>> { return this.asked({ id: t.voucherId, date: t.voucherDate, to: t.toLocationId }, () => this.http.post<ApiResponse<GodownTransferSaved>>(this.branchTransfers(), t)); }
  receiveBranchTransfer(id: number, body: BranchReceive): Observable<ApiResponse<GodownTransferSaved>> { return this.asked({ id: 0, date: body.voucherDate, inward: true, transfer: id }, () => this.http.post<ApiResponse<GodownTransferSaved>>(`${this.branchTransfers()}/${id}/receive`, body)); }
  takeBackBranchTransfer(id: number, body: BranchReceive): Observable<ApiResponse<GodownTransferSaved>> { return this.asked({ id: 0, date: body.voucherDate, transfer: id }, () => this.http.post<ApiResponse<GodownTransferSaved>>(`${this.branchTransfers()}/${id}/take-back`, body)); }
  cancelBranchTransfer(id: number, body: OrderAction): Observable<ApiResponse<GodownTransferSaved>> { return this.asked({ id, what: 'cancel' }, () => this.http.post<ApiResponse<GodownTransferSaved>>(`${this.branchTransfers()}/${id}/cancel`, body)); }
  branchTransferHistory(id: number): Observable<ApiResponse<VoucherAuditDto[]>> { return this.http.get<ApiResponse<VoucherAuditDto[]>>(`${this.branchTransfers()}/${id}/history`); }

  // ── Stock Journal (page 41, ProjectDB 106) ──
  private journals = () => `${this.base}/stock-journals`;
  newStockJournal(date?: string | null): Observable<ApiResponse<VoucherNewDto>> {
    return this.http.get<ApiResponse<VoucherNewDto>>(`${this.journals()}/new`, { params: date ? { date } : {} });
  }
  listStockJournals(q: StockJournalListQuery): Observable<ApiResponse<StockJournalPage>> {
    const params: Record<string, string> = { skip: String(q.skip ?? 0), take: String(q.take ?? 100) };
    if (q.kind) params['kind'] = String(q.kind);
    if (q.showCancelled) params['showCancelled'] = 'true';
    if (q.from) params['from'] = q.from;
    if (q.to) params['to'] = q.to;
    if (q.search) params['search'] = q.search;
    return this.http.get<ApiResponse<StockJournalPage>>(this.journals(), { params });
  }
  /** What can be used from a godown on a date; voucherId: the journal being changed, left out. */
  stockJournalStock(q: GodownStockQuery): Observable<ApiResponse<GodownStock>> {
    const params: Record<string, string | number> = { asOn: q.asOn, fromGodownId: q.fromGodownId };
    if (q.voucherId) params['voucherId'] = q.voucherId;
    return this.http.get<ApiResponse<GodownStock>>(`${this.journals()}/stock`, { params });
  }
  /** What can be made. */
  stockJournalItems(): Observable<ApiResponse<StockJournalItem[]>> { return this.http.get<ApiResponse<StockJournalItem[]>>(`${this.journals()}/items`); }
  /** Fill from BOM: the items that have one, and one BOM with the costs of a day. */
  stockJournalBoms(): Observable<ApiResponse<BomRow[]>> { return this.http.get<ApiResponse<BomRow[]>>(`${this.journals()}/boms`); }
  stockJournalBom(itemId: number, asOn: string): Observable<ApiResponse<Bom>> { return this.http.get<ApiResponse<Bom>>(`${this.journals()}/boms/${itemId}`, { params: { asOn } }); }
  getStockJournal(id: number): Observable<ApiResponse<StockJournal>> { return this.http.get<ApiResponse<StockJournal>>(`${this.journals()}/${id}`); }
  saveStockJournal(j: StockJournal): Observable<ApiResponse<GodownTransferSaved>> { return this.http.post<ApiResponse<GodownTransferSaved>>(this.journals(), j); }
  cancelStockJournal(id: number, body: OrderAction): Observable<ApiResponse<GodownTransferSaved>> { return this.http.post<ApiResponse<GodownTransferSaved>>(`${this.journals()}/${id}/cancel`, body); }

  // ── BOM (page 42) ──
  listBoms(q: { showInactive: boolean; search: string | null; skip: number; take: number }): Observable<ApiResponse<BomPage>> {
    const params: Record<string, string | number | boolean> = { showInactive: q.showInactive, skip: q.skip, take: q.take };
    if (q.search) params['search'] = q.search;
    return this.http.get<ApiResponse<BomPage>>(`${this.base}/boms`, { params });
  }
  bomItems(): Observable<ApiResponse<BomItem[]>> { return this.http.get<ApiResponse<BomItem[]>>(`${this.base}/boms/items`); }
  bomCost(itemId: number): Observable<ApiResponse<{ itemId: number; unitCost: number | null }>> { return this.http.get<ApiResponse<{ itemId: number; unitCost: number | null }>>(`${this.base}/boms/cost/${itemId}`); }
  getBom(id: number): Observable<ApiResponse<Bom>> { return this.http.get<ApiResponse<Bom>>(`${this.base}/boms/${id}`); }
  bomHistory(id: number): Observable<ApiResponse<FinanceAuditDto[]>> { return this.http.get<ApiResponse<FinanceAuditDto[]>>(`${this.base}/boms/${id}/history`); }
  saveBom(b: Bom): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.base}/boms`, b); }
  setBomActive(id: number, isActive: boolean, version?: number | null): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.base}/boms/${id}/active`, { isActive, version }); }
  stockJournalHistory(id: number): Observable<ApiResponse<VoucherAuditDto[]>> { return this.http.get<ApiResponse<VoucherAuditDto[]>>(`${this.journals()}/${id}/history`); }

  // ── Stock Summary and Stock Item Ledger (page 37, ProjectDB 102): read only ──
  stockSummary(q: StockSummaryQuery): Observable<ApiResponse<StockSummary>> {
    const params: Record<string, string | number | boolean> = { from: q.from, to: q.to, all: q.all ?? false };
    if (q.godownId) params['godownId'] = q.godownId;
    return this.http.get<ApiResponse<StockSummary>>(`${this.base}/stock-report/summary`, { params });
  }
  stockLedger(itemId: number, q: StockLedgerQuery): Observable<ApiResponse<StockLedger>> {
    const params: Record<string, string | number | boolean> = { from: q.from, to: q.to, skip: q.skip ?? 0, take: q.take ?? 500 };
    if (q.godownId) params['godownId'] = q.godownId;
    return this.http.get<ApiResponse<StockLedger>>(`${this.base}/stock-report/items/${itemId}`, { params });
  }
  /** Batch / Expiry (page 45): the batches in stock on a day. */
  stockBatches(on: string, usedUp: boolean): Observable<ApiResponse<BatchList>> {
    return this.http.get<ApiResponse<BatchList>>(`${this.base}/stock-report/batches`, { params: { on, usedUp } });
  }
  stockBatch(itemId: number, batch: string, on: string): Observable<ApiResponse<BatchDetail>> {
    return this.http.get<ApiResponse<BatchDetail>>(`${this.base}/stock-report/batches/${itemId}`, { params: { batch, on } });
  }
  /** Serial Tracking (page 46): where the pieces of the branch are now, a part of the list at a time. */
  serials(q: SerialQuery): Observable<ApiResponse<SerialList>> {
    const params: Record<string, string | number> = { card: q.card, skip: q.skip, take: q.take, ...(q.itemId ? { itemId: q.itemId } : {}), ...(q.godownId ? { godownId: q.godownId } : {}), ...(q.find ? { find: q.find } : {}) };
    return this.http.get<ApiResponse<SerialList>>(`${this.base}/stock-report/serials`, { params });
  }
  serial(itemId: number, serial: string): Observable<ApiResponse<SerialDetail>> {
    return this.http.get<ApiResponse<SerialDetail>>(`${this.base}/stock-report/serials/${itemId}`, { params: { serial } });
  }
  /** Gross Profit (page 48): sales less the cost of the goods, by invoice, item or project. */
  grossProfit(q: GrossProfitQuery): Observable<ApiResponse<GrossProfit>> {
    const params: Record<string, string | number> = { from: q.from, to: q.to, view: q.view };
    if (q.itemId != null) params['itemId'] = q.itemId;
    if (q.projectId != null) params['projectId'] = q.projectId;
    return this.http.get<ApiResponse<GrossProfit>>(`${this.base}/stock-report/gross-profit`, { params });
  }
  grossProfitLines(voucherId: number): Observable<ApiResponse<ProfitLine[]>> { return this.http.get<ApiResponse<ProfitLine[]>>(`${this.base}/stock-report/gross-profit/${voucherId}`); }
  /** Project Statement (page 50): what each project and cost centre earned and what it cost. */
  projectStatement(q: ProjectStatementQuery): Observable<ApiResponse<ProjectStatementList>> { return this.http.get<ApiResponse<ProjectStatementList>>(`${this.base}/project-statement`, { params: this.statementParams(q) }); }
  projectStatementLines(q: ProjectStatementQuery): Observable<ApiResponse<ProjectStatement>> { return this.http.get<ApiResponse<ProjectStatement>>(`${this.base}/project-statement/lines`, { params: this.statementParams(q) }); }
  projectStatementVouchers(q: ProjectStatementQuery): Observable<ApiResponse<ProjectStatementVoucher[]>> { return this.http.get<ApiResponse<ProjectStatementVoucher[]>>(`${this.base}/project-statement/vouchers`, { params: this.statementParams(q) }); }
  private statementParams(q: ProjectStatementQuery): Record<string, string | number | boolean> {
    return Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== null && v !== '')) as Record<string, string | number | boolean>;
  }
  /** GSTR-1 (page 51): the return of a GSTIN, the documents of a table, the file for the portal. */
  gstr1(q: Gstr1Query): Observable<ApiResponse<Gstr1>> { return this.http.get<ApiResponse<Gstr1>>(`${this.base}/gstr1`, { params: this.filled(q) }); }
  gstr1Documents(q: Gstr1Query): Observable<ApiResponse<Gstr1Docs>> { return this.http.get<ApiResponse<Gstr1Docs>>(`${this.base}/gstr1/documents`, { params: this.filled(q) }); }
  gstr1File(q: Gstr1Query): Observable<ApiResponse<Gstr1File>> { return this.http.get<ApiResponse<Gstr1File>>(`${this.base}/gstr1/file`, { params: this.filled(q) }); }
  saveShippingBill(b: ShippingBill): Observable<ApiResponse<number>> { return this.asked({ id: b.voucherId, what: 'bill' }, () => this.http.put<ApiResponse<number>>(`${this.base}/gstr1/shipping-bill`, b)); }
  /** Bank Reconciliation (page 56): an account on a day, clear dates and matches, the imported statement and the templates of the banks. */
  bankRec(ledgerId: number, to: string): Observable<ApiResponse<BankRec>> { return this.http.get<ApiResponse<BankRec>>(`${this.bank}`, { params: this.filled({ ledgerId, to }) }); }
  bankRecCleared(ledgerId: number, to: string, find: string | null, skip: number): Observable<ApiResponse<BankClearedPage>> { return this.http.get<ApiResponse<BankClearedPage>>(`${this.bank}/cleared`, { params: this.filled({ ledgerId, to, find, skip }) }); }
  bankRecChoices(ledgerId: number, lineId: number): Observable<ApiResponse<BankEntry[]>> { return this.http.get<ApiResponse<BankEntry[]>>(`${this.bank}/choices`, { params: this.filled({ ledgerId, lineId }) }); }
  bankRecClear(ledgerId: number, key: string, date: string): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.bank}/clear`, { ledgerId, key, date }); }
  /** count null = only how many there are. */
  bankRecClearOlder(ledgerId: number, upTo: string, count: number | null): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.bank}/clear-older`, { ledgerId, upTo, count }); }
  bankRecSame(ledgerId: number, lineId: number, keys: string[]): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.bank}/same`, { ledgerId, lineId, keys }); }
  bankRecMatch(ledgerId: number): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.bank}/match`, { ledgerId }); }
  bankRecUndo(ledgerId: number, id: number): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.bank}/undo`, { ledgerId, id }); }
  bankRecOldSave(dto: BankOldEntry): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.bank}/old`, dto); }
  bankRecOldRemove(ledgerId: number, id: number): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.bank}/old/remove`, { ledgerId, id }); }
  bankStatements(ledgerId: number): Observable<ApiResponse<BankStatement[]>> { return this.http.get<ApiResponse<BankStatement[]>>(`${this.bank}/statements`, { params: this.filled({ ledgerId }) }); }
  bankImportPreview(dto: BankImport): Observable<ApiResponse<BankPreview>> { return this.http.post<ApiResponse<BankPreview>>(`${this.bank}/preview`, dto); }
  bankImport(dto: BankImport): Observable<ApiResponse<BankImported>> { return this.http.post<ApiResponse<BankImported>>(`${this.bank}/import`, dto); }
  bankImportTakeBack(ledgerId: number, id: number): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.bank}/take-back`, { ledgerId, id }); }
  bankTemplates(): Observable<ApiResponse<BankTemplates>> { return this.http.get<ApiResponse<BankTemplates>>(`${this.bank}/templates`); }
  bankTemplateSave(t: BankTemplate): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.bank}/templates`, t); }
  bankTemplateRemove(id: number): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.bank}/templates/remove`, { ledgerId: 0, id }); }
  private get bank(): string { return `${this.base}/bank-reconciliation`; }

  /** Audit Trail, the vouchers (page 7): the changes; the counts of the same filters; what can be chosen; every version of one voucher. */
  voucherTrail(q: VoucherTrailQuery): Observable<ApiResponse<VoucherTrailPage>> { return this.http.get<ApiResponse<VoucherTrailPage>>(`${this.base}/audit-trail/vouchers`, { params: this.filled({ ...q }) }); }
  voucherTrailSummary(q: VoucherTrailQuery): Observable<ApiResponse<VoucherTrailSummary>> { return this.http.get<ApiResponse<VoucherTrailSummary>>(`${this.base}/audit-trail/vouchers/summary`, { params: this.filled({ ...q }) }); }
  voucherTrailFilters(): Observable<ApiResponse<VoucherTrailFilters>> { return this.http.get<ApiResponse<VoucherTrailFilters>>(`${this.base}/audit-trail/vouchers/filters`); }
  voucherVersions(id: number): Observable<ApiResponse<VoucherTrailPage>> { return this.http.get<ApiResponse<VoucherTrailPage>>(`${this.base}/audit-trail/vouchers/${id}`); }

  /** Approvals (page 59): what waits, one of them, the number on the menu, and what waits for a party already; approve, send back, withdraw. */
  approvals(q: ApprovalQuery): Observable<ApiResponse<ApprovalPage>> { return this.http.get<ApiResponse<ApprovalPage>>(`${this.base}/approvals`, { params: this.filled({ ...q }) }); }
  /** One part of the Gateway, the Finance home (page 60). */
  gateway<K extends keyof GatewayParts>(part: K): Observable<ApiResponse<GatewayParts[K]>> { return this.http.get<ApiResponse<GatewayParts[K]>>(`${this.base}/gateway/${part}`); }
  /** Search everything (Ctrl+K, page 61): a few of each kind; with only, the next ones of that kind. */
  search(q: string, only?: SearchKind, skip = 0): Observable<ApiResponse<SearchResult>> { return this.http.get<ApiResponse<SearchResult>>(`${this.base}/search`, { params: this.filled({ q, only, skip: skip || undefined }) }); }
  approvalCount(): Observable<ApiResponse<number>> { return this.http.get<ApiResponse<number>>(`${this.base}/approvals/count`); }
  approval(kind: ApprovalKind, id: number): Observable<ApiResponse<ApprovalDetail>> { return this.http.get<ApiResponse<ApprovalDetail>>(`${this.base}/approvals/${kind.toLowerCase()}/${id}`); }
  approvalsWaiting(type: number, party: number, except = 0): Observable<ApiResponse<ApprovalWaiting[]>> { return this.http.get<ApiResponse<ApprovalWaiting[]>>(`${this.base}/approvals/waiting`, { params: this.filled({ type, party, except }) }); }
  approvalApprove(kind: ApprovalKind, id: number, version: number): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.base}/approvals/${kind.toLowerCase()}/${id}/approve`, { version }); }
  approvalSendBack(kind: ApprovalKind, id: number, version: number, reason: string): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.base}/approvals/${kind.toLowerCase()}/${id}/send-back`, { version, reason }); }
  approvalWithdraw(id: number, version: number): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.base}/approvals/r/${id}/withdraw`, { version }); }

  /** Voucher Number Gaps (page 58): the series of a year; why numbers are missing. */
  numberGaps(year: number | null): Observable<ApiResponse<NumberGaps>> { return this.http.get<ApiResponse<NumberGaps>>(`${this.base}/number-gaps`, { params: this.filled({ year }) }); }
  numberGapReason(dto: GapReasonSave): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.base}/number-gaps/reason`, dto); }

  /** Cheque Register (page 57): the cheques; what marking one as bounced enters; entering it; undoing it. */
  cheques(q: ChequeQuery): Observable<ApiResponse<ChequeRegister>> { return this.http.get<ApiResponse<ChequeRegister>>(`${this.base}/cheques`, { params: this.filled({ ...q }) }); }
  chequePlan(voucherId: number, lineNum: number): Observable<ApiResponse<ChequePlan>> { return this.http.get<ApiResponse<ChequePlan>>(`${this.base}/cheques/bounce`, { params: this.filled({ voucherId, lineNum }) }); }
  chequeBounce(dto: ChequeBounce): Observable<ApiResponse<{ voucherId: number; voucherNo: string }>> { return this.http.post<ApiResponse<{ voucherId: number; voucherNo: string }>>(`${this.base}/cheques/bounce`, dto); }
  chequeUndo(voucherId: number, reason: string): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.base}/cheques/undo`, { voucherId, reason }); }

  /** GSTR-2B Reconciliation (page 55): the month (0 = the last one imported), the downloaded file, and what was decided. */
  gstr2b(gstin: string | null, ym: number): Observable<ApiResponse<Gstr2b>> { return this.http.get<ApiResponse<Gstr2b>>(`${this.base}/gstr2b`, { params: this.filled({ gstin, ym }) }); }
  gstr2bChoices(gstin: string, ym: number, docKey: string): Observable<ApiResponse<Gstr2bChoice[]>> { return this.http.get<ApiResponse<Gstr2bChoice[]>>(`${this.base}/gstr2b/choices`, { params: this.filled({ gstin, ym, docKey }) }); }
  gstr2bPreview(dto: Gstr2bImport): Observable<ApiResponse<Gstr2bPreview>> { return this.http.post<ApiResponse<Gstr2bPreview>>(`${this.base}/gstr2b/preview`, dto); }
  gstr2bImport(dto: Gstr2bImport): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.base}/gstr2b/import`, dto); }
  gstr2bDecide(dto: Gstr2bDecide): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.base}/gstr2b/decide`, dto); }
  gstr2bUndo(gstin: string, decisionId: number): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.base}/gstr2b/undo`, { gstin, decisionId }); }
  /** HSN Summary (page 54): sales or purchases by code and rate, and the documents of a row. */
  hsnSummary(q: HsnSummaryQuery): Observable<ApiResponse<HsnSummary>> { return this.http.get<ApiResponse<HsnSummary>>(`${this.base}/hsn-summary`, { params: this.filled(q) }); }
  hsnSummaryDocuments(q: HsnSummaryQuery): Observable<ApiResponse<HsnSummaryDocs>> { return this.http.get<ApiResponse<HsnSummaryDocs>>(`${this.base}/hsn-summary/documents`, { params: this.filled(q) }); }
  /** GSTR-3B (page 52): the summary of a GSTIN, the documents of a line, the credit the period before left, the typed amounts. */
  gstr3b(q: Gstr1Query): Observable<ApiResponse<Gstr3b>> { return this.http.get<ApiResponse<Gstr3b>>(`${this.base}/gstr3b`, { params: this.filled(q) }); }
  gstr3bDocuments(q: Gstr1Query): Observable<ApiResponse<Gstr3bDocs>> { return this.http.get<ApiResponse<Gstr3bDocs>>(`${this.base}/gstr3b/documents`, { params: this.filled(q) }); }
  gstr3bLeft(q: Gstr1Query): Observable<ApiResponse<Gstr3bTax>> { return this.http.get<ApiResponse<Gstr3bTax>>(`${this.base}/gstr3b/left`, { params: this.filled(q) }); }
  saveGstr3bAmounts(b: { gstin: string; ym: number; quarter: boolean; amounts: Gstr3bAmount[] }): Observable<ApiResponse<number>> { return this.http.put<ApiResponse<number>>(`${this.base}/gstr3b/amounts`, b); }
  /** Filed Returns (page 53): the returns of a year with what changed since, one return, and the marks. */
  gstFiled(q: { gstin?: string | null; fy?: number | null; quarter?: boolean | null }): Observable<ApiResponse<GstFiledYear>> { return this.http.get<ApiResponse<GstFiledYear>>(`${this.base}/gst-filed`, { params: this.filled(q) }); }
  gstFiledStatus(q: { gstin: string; ym: number; quarter: boolean; type: number; figures?: boolean }): Observable<ApiResponse<GstFiledStatus>> { return this.http.get<ApiResponse<GstFiledStatus>>(`${this.base}/gst-filed/status`, { params: this.filled(q) }); }
  markGstFiled(b: { gstin: string; returnType: number; ym: number; quarter: boolean; filedOn: string; arn: string; note: string }): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.base}/gst-filed/mark`, b); }
  undoGstFiled(b: { gstin: string; filedId: number; reason: string }): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.base}/gst-filed/undo`, b); }
  reportGstChange(b: GstFiledReport): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.base}/gst-filed/report`, b); }
  undoGstChange(b: { gstin: string; key: string }): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.base}/gst-filed/report-undo`, b); }
  private filled(q: object): Record<string, string | number | boolean> {
    return Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== null && v !== '')) as Record<string, string | number | boolean>;
  }
  /** Stock Analysis (page 47): what moved in the last days up to a day, what to order today, how old the stock is. */
  stockMovement(on: string, days: number): Observable<ApiResponse<Movement>> {
    return this.http.get<ApiResponse<Movement>>(`${this.base}/stock-report/movement`, { params: { on, days } });
  }
  stockReorder(): Observable<ApiResponse<Reorder>> { return this.http.get<ApiResponse<Reorder>>(`${this.base}/stock-report/reorder`); }
  stockAgeing(on: string): Observable<ApiResponse<Ageing>> { return this.http.get<ApiResponse<Ageing>>(`${this.base}/stock-report/ageing`, { params: { on } }); }
  /** The reorder level of an item at this branch; null = the level on the item again. */
  setReorderLevel(itemId: number, level: number | null): Observable<ApiResponse<boolean>> {
    return this.http.put<ApiResponse<boolean>>(`${this.base}/stock-report/reorder/${itemId}/level`, { level });
  }
}
