import { ProductMasterDTO, ProductMasterRequest } from '../Models/ApiModels';
import { LeadDataAccessDto, LeadDataRequestRowDto, LeadExportRowDto, LeadImportResultDto, LeadImportRowDto, ProductSearchKind, QuotationCustomerDto } from '../Models/CrmModels';
import { ProductCategory } from '../components/product-categories-component/product-category-options';
import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ApiResponse, PagedResult } from '../Models/ApiModels';
import {
  ConversionReportFilter, ConvertPreviewDto, ConvertRequestDto, ConvertResultDto, CrmConversionRowDto,
  CrmBoardDto, CrmDashboardDto, CrmFollowUpReportRowDto, CrmLostReasonRowDto, CrmMasterDto, CrmMasterKind, CrmMe,
  CrmMemberDto, CrmMemberListDto, CrmPipelineRowDto, CrmProductDto, CrmSourceRowDto, CrmTeamRowDto,
  FollowUpReportFilter, FollowUpSaveDto, LeadDetailDto, LeadFilterDto, LeadListDto, LeadSaveDto, LeadStatusCountDto,
  LinkOrderDto, QuotationDto, QuotationFilterDto, QuotationListRowDto, QuotationSaveDto, ReassignDto, StatusChangeDto,
} from '../Models/CrmModels';

/** CRM Lead Management. One method per action of CrmController; company, branch and person come from the token. */
@Injectable({ providedIn: 'root' })
export class CrmService {
  private http = inject(HttpClient);
  private base = `${environment.apiUrl}/api/crm`;

  /** Query parameters without the empty values. */
  private params(source: object): HttpParams {
    let p = new HttpParams();
    for (const [key, value] of Object.entries(source)) {
      if (value !== undefined && value !== null && value !== '') p = p.set(key, String(value));
    }
    return p;
  }

  me(): Observable<ApiResponse<CrmMe>> {
    return this.http.get<ApiResponse<CrmMe>>(`${this.base}/me`);
  }

  getLeads(filter: LeadFilterDto = {}): Observable<ApiResponse<PagedResult<LeadListDto>>> {
    return this.http.get<ApiResponse<PagedResult<LeadListDto>>>(`${this.base}/leads`, { params: this.params(filter) });
  }

  getLead(id: number): Observable<ApiResponse<LeadDetailDto>> {
    return this.http.get<ApiResponse<LeadDetailDto>>(`${this.base}/leads/${id}`);
  }

  saveLead(dto: LeadSaveDto): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/leads`, dto);
  }

  /** A new quotation's new customer, saved as a lead under the quotation right (a Sales user has no CRM Leads right). */
  saveQuotationCustomer(dto: LeadSaveDto): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/quotations/customer`, dto);
  }

  /** Leads per status under the list's filters (the status itself and paging are ignored). */
  getLeadStatusCounts(filter: LeadFilterDto = {}): Observable<ApiResponse<LeadStatusCountDto[]>> {
    const { status, page, pageSize, ...rest } = filter;
    return this.http.get<ApiResponse<LeadStatusCountDto[]>>(`${this.base}/leads/status-counts`, { params: this.params(rest) });
  }

  /** Soft delete: the owner or a manager; a converted lead cannot be deleted. */
  deleteLead(id: number): Observable<ApiResponse<number>> {
    return this.http.delete<ApiResponse<number>>(`${this.base}/leads/${id}`);
  }

  changeStatus(id: number, dto: StatusChangeDto): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/leads/${id}/status`, dto);
  }

  reassign(id: number, dto: ReassignDto): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/leads/${id}/reassign`, dto);
  }

  addFollowUp(id: number, dto: FollowUpSaveDto): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/leads/${id}/follow-ups`, dto);
  }

  previewConvert(id: number, quotationId: number): Observable<ApiResponse<ConvertPreviewDto>> {
    return this.http.get<ApiResponse<ConvertPreviewDto>>(`${this.base}/leads/${id}/convert-preview`,
      { params: this.params({ quotationId }) });
  }

  convert(id: number, dto: ConvertRequestDto): Observable<ApiResponse<ConvertResultDto>> {
    return this.http.post<ApiResponse<ConvertResultDto>>(`${this.base}/leads/${id}/convert`, dto);
  }

  linkOrder(id: number, dto: LinkOrderDto): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/leads/${id}/link-order`, dto);
  }

  /** A manager frees the convert marker of a lead flagged for a check of the sales orders. */
  cancelConvert(id: number): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/leads/${id}/cancel-convert`, {});
  }

  saveQuotation(dto: QuotationSaveDto): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/quotations`, dto);
  }

  getQuotation(id: number): Observable<ApiResponse<QuotationDto>> {
    return this.http.get<ApiResponse<QuotationDto>>(`${this.base}/quotations/${id}`);
  }

  /** Settings > Print, readable by a CRM user for the quotation print. */
  getPrintSettings(): Observable<ApiResponse<Record<string, string>>> {
    return this.http.get<ApiResponse<Record<string, string>>>(`${this.base}/print-settings`);
  }

  /** CRM Settings > Quotation defaults (managers): the validity period and GST mode a new quotation starts with. */
  saveQuotationDefaults(dto: { validity?: string | null; prices?: string | null }): Observable<ApiResponse<number>> {
    return this.http.put<ApiResponse<number>>(`${this.base}/quotation-defaults`, dto);
  }

  reviseQuotation(id: number): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/quotations/${id}/revise`, {});
  }

  /** Puts a revision made after the accepted one on the lead's sales order (not billed or despatched); data = the order id. */
  /** The customer of a draft quotation: its lead and, once converted, the customer master. */
  updateQuotationCustomer(id: number, dto: QuotationCustomerDto): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/quotations/${id}/customer`, dto);
  }

  updateOrderFromQuotation(id: number): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/quotations/${id}/update-order`, {});
  }

  /** Toolbar previous / next (latest revisions the caller may see; 0 = from a new one). */
  quotationNeighbours(id: number): Observable<ApiResponse<{ previousId: number | null; nextId: number | null }>> {
    return this.http.get<ApiResponse<{ previousId: number | null; nextId: number | null }>>(`${this.base}/quotations/${id}/neighbours`);
  }

  setQuotationStatus(id: number, status: string): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/quotations/${id}/status`, { status });
  }

  /** The categories of the product master. */
  productCategories(): Observable<ApiResponse<string[]>> {
    return this.http.get<ApiResponse<string[]>>(`${this.base}/product-categories`);
  }

  /** Products of the product master; kind "all" adds the spare parts, "spares" gives them only. */
  searchProducts(term?: string, category?: string, top?: number, kind?: ProductSearchKind): Observable<ApiResponse<CrmProductDto[]>> {
    return this.http.get<ApiResponse<CrmProductDto[]>>(`${this.base}/products`, { params: this.params({ term, category, top, kind }) });
  }

  leadDataAccess(): Observable<ApiResponse<LeadDataAccessDto>> {
    return this.http.get<ApiResponse<LeadDataAccessDto>>(`${this.base}/leads/data-access`);
  }

  requestLeadData(dto: { requestType: 'Import' | 'Export'; note: string }): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/leads/data-requests`, dto);
  }

  leadDataRequests(): Observable<ApiResponse<LeadDataRequestRowDto[]>> {
    return this.http.get<ApiResponse<LeadDataRequestRowDto[]>>(`${this.base}/leads/data-requests`);
  }

  decideLeadData(id: number, dto: { approve: boolean; note: string }): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/leads/data-requests/${id}/decide`, dto);
  }

  exportLeads(): Observable<ApiResponse<LeadExportRowDto[]>> {
    return this.http.get<ApiResponse<LeadExportRowDto[]>>(`${this.base}/leads/export`);
  }

  importLeads(rows: LeadImportRowDto[]): Observable<ApiResponse<LeadImportResultDto>> {
    return this.http.post<ApiResponse<LeadImportResultDto>>(`${this.base}/leads/import`, rows);
  }

  /** A new product from a lead or a quotation. */
  createProduct(product: ProductMasterRequest): Observable<ApiResponse<ProductMasterDTO>> {
    return this.http.post<ApiResponse<ProductMasterDTO>>(`${this.base}/products`, product);
  }

  productCategoryMaster(): Observable<ApiResponse<ProductCategory[]>> {
    return this.http.get<ApiResponse<ProductCategory[]>>(`${this.base}/product-category-master`);
  }

  addProductCategory(dto: { categoryId: number; parentId: number | null; name: string; isActive: boolean }): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/product-category-master`, dto);
  }

  getMasters(kind: CrmMasterKind | string): Observable<ApiResponse<CrmMasterDto[]>> {
    return this.http.get<ApiResponse<CrmMasterDto[]>>(`${this.base}/masters/${kind}`);
  }

  saveMaster(kind: CrmMasterKind | string, dto: CrmMasterDto): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/masters/${kind}`, dto);
  }

  getMembers(): Observable<ApiResponse<CrmMemberListDto>> {
    return this.http.get<ApiResponse<CrmMemberListDto>>(`${this.base}/members`);
  }

  saveMember(dto: CrmMemberDto): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/members`, dto);
  }

  getDashboard(): Observable<ApiResponse<CrmDashboardDto>> {
    return this.http.get<ApiResponse<CrmDashboardDto>>(`${this.base}/dashboard`);
  }

  followUpReport(filter: FollowUpReportFilter = {}): Observable<ApiResponse<CrmFollowUpReportRowDto[]>> {
    return this.http.get<ApiResponse<CrmFollowUpReportRowDto[]>>(`${this.base}/reports/follow-ups`,
      { params: this.params(filter) });
  }

  conversionReport(filter: ConversionReportFilter = {}): Observable<ApiResponse<CrmConversionRowDto[]>> {
    return this.http.get<ApiResponse<CrmConversionRowDto[]>>(`${this.base}/reports/conversion`,
      { params: this.params(filter) });
  }

  /** The Kanban board: open leads as cards, and the counts per attention rule. */
  getBoard(ownerUserId?: number): Observable<ApiResponse<CrmBoardDto>> {
    return this.http.get<ApiResponse<CrmBoardDto>>(`${this.base}/board`, { params: this.params({ ownerUserId }) });
  }

  getQuotations(filter: QuotationFilterDto = {}): Observable<ApiResponse<PagedResult<QuotationListRowDto>>> {
    return this.http.get<ApiResponse<PagedResult<QuotationListRowDto>>>(`${this.base}/quotations`,
      { params: this.params(filter) });
  }

  /** Quotations per status under the list's filters (the status itself and paging are ignored). */
  getQuotationStatusCounts(filter: QuotationFilterDto = {}): Observable<ApiResponse<LeadStatusCountDto[]>> {
    const { status, page, pageSize, ...rest } = filter;
    return this.http.get<ApiResponse<LeadStatusCountDto[]>>(`${this.base}/quotations/status-counts`, { params: this.params(rest) });
  }

  pipelineReport(ownerUserId?: number): Observable<ApiResponse<CrmPipelineRowDto[]>> {
    return this.http.get<ApiResponse<CrmPipelineRowDto[]>>(`${this.base}/reports/pipeline`,
      { params: this.params({ ownerUserId }) });
  }

  sourcesReport(f: { from?: string; to?: string } = {}): Observable<ApiResponse<CrmSourceRowDto[]>> {
    return this.http.get<ApiResponse<CrmSourceRowDto[]>>(`${this.base}/reports/sources`, { params: this.params(f) });
  }

  teamReport(f: FollowUpReportFilter = {}): Observable<ApiResponse<CrmTeamRowDto[]>> {
    return this.http.get<ApiResponse<CrmTeamRowDto[]>>(`${this.base}/reports/team`, { params: this.params(f) });
  }

  lostReasonsReport(f: FollowUpReportFilter = {}): Observable<ApiResponse<CrmLostReasonRowDto[]>> {
    return this.http.get<ApiResponse<CrmLostReasonRowDto[]>>(`${this.base}/reports/lost-reasons`,
      { params: this.params(f) });
  }
}
