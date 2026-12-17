import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ApiResponse } from '../Models/ApiModels';
import {
  ApprovalRuleDto, CostCentreDto, FinanceAuditDto, FinanceBranchDto, FinanceMe, FinanceSettingsDto, FinanceStructureDto,
  FinProjectDto, SeriesPreviewDto, UserSeriesDefaultDto, VoucherSeriesDto, VoucherSeriesListDto,
} from '../Models/FinanceModels';

/** Finance (FinanceController). Tenant, branch and person come from the token. */
@Injectable({ providedIn: 'root' })
export class FinanceService {
  private http = inject(HttpClient);
  private base = `${environment.apiUrl}/api/finance`;

  me(): Observable<ApiResponse<FinanceMe>> {
    return this.http.get<ApiResponse<FinanceMe>>(`${this.base}/me`);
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
}
