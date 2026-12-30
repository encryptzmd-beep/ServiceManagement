import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { environment } from '../../../../environments/environment';
import * as M from '../../Models/ApiModels';
import { Observable } from 'rxjs';
import { AuthService } from '../../Auth/auth-service';


@Injectable({ providedIn: 'root' })
export class ApiService {
  private api = environment.apiUrl + '/api';
  private auth = inject(AuthService);
  constructor(private http: HttpClient) {}

   get<T>(endpoint: string, params?: any): Observable<T> {
    let httpParams = new HttpParams();
    if (params) {
      Object.keys(params).forEach(key => {
        if (params[key] !== null && params[key] !== undefined) {
          httpParams = httpParams.set(key, params[key]);
        }
      });
    }
    return this.http.get<T>(`${this.api}/${endpoint}`, { params: httpParams });
  }

  updateRepairStatus(repairRequestId: number, status: string, notes?: string): Observable<any> {
    return this.http.patch(`${this.api}/RepairPart/request/${repairRequestId}/status`, { status, notes });
  }

 post<T>(endpoint: string, body: any): Observable<T> {
    return this.http.post<T>(`${this.api}/${endpoint}`, body);
  }

  put<T>(endpoint: string, body: any): Observable<T> {
    return this.http.put<T>(`${this.api}/${endpoint}`, body);
  }

  delete<T>(endpoint: string): Observable<T> {
    return this.http.delete<T>(`${this.api}/${endpoint}`);
  }
  // --- Customer ---
  getProfile(): Observable<M.ApiResponse<M.Customer>> {
    return this.http.get<M.ApiResponse<M.Customer>>(`${this.api}/customer/profile`);
  }

  updateProfile(data: M.CustomerCreate): Observable<M.ApiResponse> {
    return this.http.put<M.ApiResponse>(`${this.api}/customer/profile`, data);
  }

  // getProducts(): Observable<M.ApiResponse<M.Product[]>> {
  //   return this.http.get<M.ApiResponse<M.Product[]>>(`${this.api}/customer/products`);
  // }

  // addProduct(data: M.ProductCreate): Observable<M.ApiResponse<number>> {
  //   return this.http.post<M.ApiResponse<number>>(`${this.api}/customer/products`, data);
  // }

  // uploadProductImage(productId: number, file: File, imageType: string): Observable<M.ApiResponse<string>> {
  //   const fd = new FormData();
  //   fd.append('file', file);
  //   fd.append('imageType', imageType);
  //   return this.http.post<M.ApiResponse<string>>(`${this.api}/customer/products/${productId}/images`, fd);
  // }

  // // --- Complaints ---
  // createComplaint(data: M.ComplaintCreate): Observable<M.ApiResponse<M.Complaint>> {
  //   return this.http.post<M.ApiResponse<M.Complaint>>(`${this.api}/complaint`, data);
  // }

  getComplaints(filter: M.ComplaintFilter): Observable<M.ComplaintPage> {
    let params = new HttpParams()
      .set('pageNumber', filter.pageNumber)
      .set('pageSize', filter.pageSize);
    if (filter.statusId) params = params.set('statusId', filter.statusId);
    if (filter.priority) params = params.set('priority', filter.priority);
    if (filter.fromDate) params = params.set('fromDate', filter.fromDate);
    if (filter.toDate) params = params.set('toDate', filter.toDate);
    if (filter.jobType) params = params.set('jobType', filter.jobType);
    return this.http.get<M.ComplaintPage>(`${this.api}/complaint`, { params });
  }

  getComplaint(id: number): Observable<M.ApiResponse<M.Complaint>> {
    return this.http.get<M.ApiResponse<M.Complaint>>(`${this.api}/complaint/${id}`);
  }

  /** Complaint statuses of the current tenant database (ids differ between databases). */
  getComplaintStatuses(): Observable<M.ComplaintStatus[]> {
    return this.http.get<M.ComplaintStatus[]>(`${this.api}/complaint/statuses`);
  }

  updateComplaintStatus(id: number, statusId: number, remarks?: string): Observable<M.ApiResponse> {
    return this.http.put<M.ApiResponse>(`${this.api}/complaint/${id}/status`, { statusId, remarks });
  }

  confirmClosure(id: number): Observable<M.ApiResponse> {
    return this.http.post<M.ApiResponse>(`${this.api}/complaint/${id}/confirm-closure`, {});
  }

  // getMyComplaints(): Observable<M.Complaint[]> {
  //   return this.http.get<M.Complaint[]>(`${this.api}/complaint/my-complaints`);
  // }
 getMyComplaintsCustomerPortal(statusFilter?: number, page: number = 1, size: number = 10): Observable<M.PagedResponse<M.CustomerComplaint>> {
    return this.get<M.PagedResponse<M.CustomerComplaint>>('CustomerPortal/complaints', { statusFilter, page, size });
  }
  // uploadComplaintImage(complaintId: number, file: File): Observable<M.ApiResponse<string>> {
  //   const fd = new FormData();
  //   fd.append('file', file);
  //   return this.http.post<M.ApiResponse<string>>(`${this.api}/complaint/${complaintId}/images`, fd);
  // }

  // --- Technician ---
  // Angular service
getTechnicians(filter?: any): Observable<M.ApiResponse<M.PagedResponse<M.TechnicianListItem>>> {
  let params: any = {
    pageNumber: filter?.pageNumber || 1,
    pageSize: filter?.pageSize || 100
  };
  if (filter?.searchTerm) params.searchTerm = filter.searchTerm;
  if (filter?.statusFilter) params.statusFilter = filter.statusFilter;

  return this.http.get<M.ApiResponse<M.PagedResponse<M.TechnicianListItem>>>(`${this.api}/technician`, { params });
}

  getWorkOrders(technicianId: number): Observable<M.WorkOrder[]> {
    return this.http.get<M.WorkOrder[]>(`${this.api}/technician/${technicianId}/work-orders`);
  }

 updateServiceStatus(data: {
  AssignmentId: number;
  Status: string;
  remarks?: string;
  WorkDone?: string;
  PartsUsed?: string;
  CustomerFeedback?: string;
}): Observable<M.ApiResponse> {
  return this.http.post<M.ApiResponse>(`${this.api}/technician/update-status`, data);
}

  assignTechnician(data: M.AssignTechnician): Observable<M.ApiResponse<number>> {
    return this.http.post<M.ApiResponse<number>>(`${this.api}/technician/assign`, data);
  }

  getAuditLog(complaintId: number): Observable<M.AuditLog[]> {
    return this.http.get<M.AuditLog[]>(`${this.api}/technician/audit-log/${complaintId}`);
  }





  approveSpareRequest(id: number): Observable<M.ApiResponse> {
    return this.http.put<M.ApiResponse>(`${this.api}/technician/spare-requests/${id}/approve`, {});
  }

  // uploadServiceImage(techId: number, complaintId: number, file: File, imageType: string): Observable<M.ApiResponse<string>> {
  //   const fd = new FormData();
  //   fd.append('file', file);
  //   fd.append('complaintId', complaintId.toString());
  //   fd.append('imageType', imageType);
  //   return this.http.post<M.ApiResponse<string>>(`${this.api}/technician/${techId}/service-images`, fd);
  // }
/** Register Complaint (staff): is there a customer with this mobile? { success, data: { found, customerName, email } } */
staffCustomerLookup(mobile: string): Observable<any> {
  return this.http.get(`${this.api}/staff-complaints/customer`, { params: { mobile } });
}

/** Register Complaint (staff): the customer is found by mobile or created, then the complaint. */
staffRegisterComplaint(dto: {
  mobileNumber: string; fullName?: string; email?: string; subject: string; category?: string;
  brandName?: string; modelNumber?: string; description?: string; locationName?: string;
  imageBase64?: string; imageName?: string; contentType?: string;
}): Observable<any> {
  return this.http.post(`${this.api}/staff-complaints`, dto);
}

/** Attendance check-in required per technician: { success, data: [{ userId, technicianId, attendanceRequired }] } */
getAttendanceRules(): Observable<any> {
  return this.http.get(`${this.api}/technician/attendance-required`);
}

setAttendanceRequired(technicianId: number, required: boolean): Observable<any> {
  return this.http.put(`${this.api}/technician/attendance-required`, { technicianId, required });
}

/** Must the signed-in technician check in? { success, data: { attendanceRequired } } */
getMyAttendanceRule(): Observable<any> {
  return this.http.get(`${this.api}/technician/my-attendance-rule`);
}

/** Settings › Service Workflow for completing this job: { success, data: { minPhotos, photoCategories, photosUploaded } } */
getCompletionRules(assignmentId: number): Observable<any> {
  return this.http.get(`${this.api}/technician/completion-rules`, { params: { assignmentId } });
}

uploadServiceImage(technicianId: number, formData: FormData): Observable<any> {
  return this.http.post(`${this.api}/technician/${technicianId}/upload-image`, formData);
}

  // --- Warranty ---
  getWarrantyReturns(): Observable<M.WarrantyReturn[]> {
    return this.http.get<M.WarrantyReturn[]>(`${this.api}/warranty`);
  }

  createWarrantyReturn(data: { complaintId: number; sparePartId: number; oldPartSerialNumber?: string }): Observable<M.ApiResponse> {
    return this.http.post<M.ApiResponse>(`${this.api}/warranty`, data);
  }

//   // --- Tracking ---
//   checkIn(technicianId: number, data: { latitude: number; longitude: number; address?: string }): Observable<M.ApiResponse<number>> {
//     return this.http.post<M.ApiResponse<number>>(`${this.api}/Tracking/checkin`, data);
//   }

//   checkOut(technicianId: number, data: { latitude: number; longitude: number; address?: string }): Observable<M.ApiResponse> {
//     return this.http.post<M.ApiResponse>(`${this.api}/tracking/${technicianId}/checkout`, data);
//   }
// recordSiteArrival(
//   technicianId: number,
//   data: {
//     complaintId: number;
//     latitude: number;
//     longitude: number;
//     address?: string;
//   }
// ): Observable<M.ApiResponse> {
//   return this.http.post<M.ApiResponse>(
//     `${this.api}/tracking/${technicianId}/site-arrival`,
//     data
//   );
// }
//   getAttendance(technicianId?: number, fromDate?: string, toDate?: string): Observable<M.Attendance[]> {
//   let params = new HttpParams();

//   if (technicianId) params = params.set('technicianId', technicianId);
//   if (fromDate) params = params.set('fromDate', fromDate);
//   if (toDate) params = params.set('toDate', toDate);

//   return this.http.get<M.Attendance[]>(`${this.api}/tracking/attendance`, { params });
// }
  getGeoTrail(technicianId: number, date: string): Observable<M.GeoTrack[]> {
    return this.http.get<M.GeoTrack[]>(`${this.api}/tracking/${technicianId}/geo-trail`, { params: { date } });
  }

  // getTravelReport(from: string, to: string): Observable<M.TravelReport[]> {
  //   return this.http.get<M.TravelReport[]>(`${this.api}/tracking/travel-report`, { params: { from, to } });
  // }

  // --- Schedule ---
  createSchedule(data: M.ScheduleCreate): Observable<M.ApiResponse<M.Schedule>> {
    return this.http.post<M.ApiResponse<M.Schedule>>(`${this.api}/schedule`, data);
  }

  getTechnicianSchedule(technicianId: number, date?: string): Observable<M.Schedule[]> {
    let params = new HttpParams();
    if (date) params = params.set('date', date);
    return this.http.get<M.Schedule[]>(`${this.api}/schedule/technician/${technicianId}`, { params });
  }

  getScheduleConflicts(date?: string): Observable<M.Schedule[]> {
    let params = new HttpParams();
    if (date) params = params.set('date', date);
    return this.http.get<M.Schedule[]>(`${this.api}/schedule/conflicts`, { params });
  }

  getDailySchedule(date: string): Observable<M.Schedule[]> {
    return this.http.get<M.Schedule[]>(`${this.api}/schedule/daily/${date}`);
  }

  // --- Reports ---
  getDashboard(): Observable<M.DashboardSummary> {
    return this.http.get<M.DashboardSummary>(`${this.api}/report/dashboard`);
  }

 getSlaCompliance(fromDate: string, toDate: string) {
  return this.http.get(`${this.api}/report/sla-compliance`, {
    params: {
      startDate: fromDate,
      endDate: toDate
    }
  });
}

  getProductivityReport(from: string, to: string): Observable<M.ProductivityReport[]> {
  return this.http.get<M.ProductivityReport[]>(
    `${this.api}/report/productivity`,
    {
      params: {
        startDate: from,
        endDate: to
      }
    }
  );
}
   getStats(roleId?: number, technicianId?: number): Observable<M.DashboardResponse> {
    return this.get<M.DashboardResponse>('Dashboard/stats', { roleId, technicianId });
  }

  getChartData(days: number = 30): Observable<M.DashboardChartData> {
    return this.get<M.DashboardChartData>('Dashboard/charts', { days });
  }
 getAll(group?: string): Observable<M.SystemSetting[]> {
    return this.get<M.SystemSetting[]>('Settings', { group });
  }

  update(dto: M.SettingUpdateDto): Observable<M.ApiResponse<number>> {
    return this.put<M.ApiResponse<number>>('Settings', dto);
  }

  bulkUpdate(settings: M.SettingUpdateDto[]): Observable<M.ApiResponse<string>> {
    return this.put<M.ApiResponse<string>>('Settings/bulk', { settings });
  }
//  logPosition(dto: M.TrackingLogDto): Observable<{ logId: number }> {
//     return this.post<{ logId: number }>('Tracking/log', dto);
//   }

  getLivePositions(): Observable<M.TechnicianLivePosition[]> {
    return this.get<M.TechnicianLivePosition[]>('Tracking/live');
  }

  getHistory(technicianId: number, date?: string): Observable<M.TrackingLogEntry[]> {
    return this.get<M.TrackingLogEntry[]>(`Tracking/history/${technicianId}`, { date });
  }
  getAllWarrantyReturn(filter: M.WarrantyReturnFilter): Observable<M.PagedResponse<M.WarrantyReturnListItem>> {
    return this.get<M.PagedResponse<M.WarrantyReturnListItem>>('WarrantyReturn', filter as any);
  }

  getById(id: number): Observable<M.WarrantyReturnListItem> {
    return this.get<M.WarrantyReturnListItem>(`WarrantyReturn/${id}`);
  }

  create(dto: M.WarrantyReturnCreateDto): Observable<M.ApiResponse<any>> {
    return this.post<M.ApiResponse<any>>('WarrantyReturn', dto);
  }

  updateStatus(dto: M.WarrantyReturnStatusDto): Observable<M.ApiResponse<number>> {
    return this.put<M.ApiResponse<number>>('WarrantyReturn/status', dto);
  }
 getDaily(date?: string, technicianId?: number): Observable<M.ScheduleListItem[]> {
    return this.get<M.ScheduleListItem[]>('Schedule/daily', { date, technicianId });
  }

  createScheduleCreate(dto: M.ScheduleCreateDto): Observable<M.ApiResponse<number>> {
    return this.post<M.ApiResponse<number>>('Schedule', dto);
  }

  updateScheduleUpdate(dto: M.ScheduleUpdateDto): Observable<M.ApiResponse<number>> {
    return this.put<M.ApiResponse<number>>('Schedule', dto);
  }

  detectConflicts(date?: string): Observable<M.ScheduleConflictItem[]> {
    return this.get<M.ScheduleConflictItem[]>('Schedule/conflicts', { date });
  }

  resolveConflict(dto: M.ConflictResolveDto): Observable<M.ApiResponse<number>> {
    return this.post<M.ApiResponse<number>>('Schedule/conflicts/resolve', dto);
  }

  getComplaintSummary(filter: M.ReportFilter): Observable<M.ComplaintSummaryReport[]> {
    return this.get<M.ComplaintSummaryReport[]>('Report/complaint-summary', filter as any);
  }

  getTechnicianPerformance(filter: M.ReportFilter): Observable<M.TechPerformanceReport[]> {
    return this.get<M.TechPerformanceReport[]>('Report/technician-performance', filter as any);
  }
trackComplaint(complaintNo: string): Observable<M.ComplaintTrackingDetail> {
    return this.get<M.ComplaintTrackingDetail>(`CustomerPortal/track/${complaintNo}`);
  }

  createRequest(dto: M.ServiceRequestCreateDto): Observable<M.ApiResponse<any>> {
    return this.post<M.ApiResponse<any>>('CustomerPortal/request', dto);
  }

   getAllTechnicianFilter(filter: M.TechnicianFilter): Observable<M.PagedResponse<M.TechnicianListItem>> {
    return this.get<M.PagedResponse<M.TechnicianListItem>>('Technician', filter as any);
  }

  getByIdTechnicianFilter(id: number): Observable<M.TechnicianDetail> {
    return this.get<M.TechnicianDetail>(`Technician/${id}`);
  }

  createTechnicianFilter(dto: M.TechnicianCreateDto): Observable<M.ApiResponse<number>> {
    return this.post<M.ApiResponse<number>>('Technician', dto);
  }

  updateTechnicianFilter(dto: M.TechnicianUpdateDto): Observable<M.ApiResponse<number>> {
    return this.put<M.ApiResponse<number>>('Technician', dto);
  }

  deleteTechnicianFilter(id: number): Observable<M.ApiResponse<number>> {
    return this.delete<M.ApiResponse<number>>(`Technician/${id}`);
  }
  getAllWarranty(filter: M.WarrantyReturnFilter): Observable<M.PagedResponse<M.WarrantyReturnListItem>> {
    return this.get<M.PagedResponse<M.WarrantyReturnListItem>>('WarrantyReturn', filter as any);
  }

  getByIdWarranty(id: number): Observable<M.WarrantyReturnListItem> {
    return this.get<M.WarrantyReturnListItem>(`WarrantyReturn/${id}`);
  }

  createWarranty(dto: M.WarrantyReturnCreateDto): Observable<M.ApiResponse<any>> {
    return this.post<M.ApiResponse<any>>('WarrantyReturn', dto);
  }

  updateStatusWarranty(dto: M.WarrantyReturnStatusDto): Observable<M.ApiResponse<number>> {
    return this.put<M.ApiResponse<number>>('WarrantyReturn/status', dto);
  }
  createTechnician(dto: M.TechnicianCreateDto): Observable<M.ApiResponse<number>> {
    return this.post<M.ApiResponse<number>>('Technician', dto);
  }
  getAllTechnician(filter: M.TechnicianFilter): Observable<M.PagedResponse<M.TechnicianListItem>> {
    return this.get<M.PagedResponse<M.TechnicianListItem>>('Technician', filter as any);
  }

  getByIdTechnician(id: number): Observable<M.TechnicianDetail> {
    return this.get<M.TechnicianDetail>(`Technician/${id}`);
  }

  updateTechnician(dto: M.TechnicianUpdateDto): Observable<M.ApiResponse<number>> {
    return this.put<M.ApiResponse<number>>('Technician', dto);
  }

  deleteTechnician(id: number): Observable<M.ApiResponse<number>> {
    return this.delete<M.ApiResponse<number>>(`Technician/${id}`);
  }
  completeAssignment(data: { assignmentId: number; remarks?: string }): Observable<M.ApiResponse<number>> {
  return this.http.post<M.ApiResponse<number>>(`${this.api}/technician/complete-assignment`, data);
}
// includeClosed: also completed / closed complaints (a warranty return is raised after the job)
getComplaintsLookup(search?: string, includeClosed = false): Observable<M.ComplaintLookup[]> {
  let params = new HttpParams();

  if (search) {
    params = params.set('search', search);
  }
  if (includeClosed) {
    params = params.set('includeClosed', true);
  }

  return this.http.get<M.ComplaintLookup[]>(
    `${this.api}/technician/complaints-lookup`,
    { params }
  );
}

getActiveAssignments(): Observable<M.ActiveAssignment[]> {
  return this.http.get<M.ActiveAssignment[]>(`${this.api}/technician/active-assignments`);
}

// ADD to api-service.ts

// Product Master (autocomplete)
getProductMaster(search?: string, category?: string): Observable<M.ProductMaster[]> {
  const params: any = {};
  if (search) params.search = search;
  if (category) params.category = category;
  return this.http.get<M.ProductMaster[]>(`${this.api}/customer/product-master`, { params });
}

getComplaintCategories(): Observable<M.ApiResponse<string[]>> {
  return this.http.get<M.ApiResponse<string[]>>(`${this.api}/customer/complaint-categories`);
}

// Customer Profile
getOrCreateProfile(): Observable<M.ApiResponse<any>> {
  return this.http.get<M.ApiResponse<any>>(`${this.api}/customer/my-profile`);
}

checkCustomerByMobile(mobile: string): Observable<M.ApiResponse<any>> {
  return this.http.get<M.ApiResponse<any>>(`${this.api}/customer/check-by-mobile/${mobile}`);
}

submitPublicQuickComplaint(data: {
  mobileNumber: string;
  fullName?: string;
  email?: string;
  subject: string;
  category?: string;
  brandName?: string;
  modelNumber?: string;
  description?: string;
  latitude?: number | null;
  longitude?: number | null;
  locationName?: string;
  imageBase64?: string;
  imageName?: string;
  contentType?: string;
  /** New customer only: the code sent by SMS (by e-mail when SMS codes are off). */
  code?: string;
}): Observable<any> {
  return this.http.post<any>(`${this.api}/Customer/public-quick-complaint`, data);
}

// Products
getProducts(): Observable<M.ApiResponse<M.Product[]>> {
  return this.http.get<M.ApiResponse<M.Product[]>>(`${this.api}/customer/products`);
}

addProduct(dto: M.ProductCreate): Observable<M.ApiResponse<number>> {
  return this.http.post<M.ApiResponse<number>>(`${this.api}/customer/products`, dto);
}

updateProduct(id: number, dto: M.ProductCreate): Observable<M.ApiResponse<number>> {
  return this.http.put<M.ApiResponse<number>>(`${this.api}/customer/products/${id}`, dto);
}

deleteProduct(id: number): Observable<M.ApiResponse<number>> {
  return this.http.delete<M.ApiResponse<number>>(`${this.api}/customer/products/${id}`);
}

uploadProductImage(productId: number, file: File, imageType: string): Observable<any> {
  const fd = new FormData();
  fd.append('file', file);
  fd.append('imageType', imageType);
  return this.http.post(`${this.api}/customer/products/${productId}/images`, fd);
}

// Complaints
createComplaint(dto: M.ComplaintCreate): Observable<M.ApiResponse<any>> {
  return this.http.post<M.ApiResponse<any>>(`${this.api}/customer/complaints`, dto);
}

getMyComplaints(statusFilter?: number, page = 1, size = 10): Observable<any> {
  const params: any = { page, size };
  if (statusFilter) params.statusFilter = statusFilter;
  return this.http.get(`${this.api}/customer/my-complaints`, { params });
}

getComplaintDetail(id: number): Observable<M.ApiResponse<M.ComplaintDetail>> {
  return this.http.get<M.ApiResponse<M.ComplaintDetail>>(`${this.api}/customer/complaints/${id}`);
}

// Customer actions on the own complaint (ownership is checked by the API)
updateMyComplaint(id: number, data: { subject?: string; description?: string; priority?: string }): Observable<M.ApiResponse> {
  return this.http.put<M.ApiResponse>(`${this.api}/customer/complaints/${id}`, data);
}

deleteMyComplaint(id: number): Observable<M.ApiResponse> {
  return this.http.delete<M.ApiResponse>(`${this.api}/customer/complaints/${id}`);
}

confirmMyComplaintClosure(id: number): Observable<M.ApiResponse> {
  return this.http.post<M.ApiResponse>(`${this.api}/customer/complaints/${id}/confirm-closure`, {});
}

replyToComplaint(id: number, message: string): Observable<M.ApiResponse<number>> {
  return this.http.post<M.ApiResponse<number>>(`${this.api}/customer/complaints/${id}/reply`, { message });
}

uploadComplaintImage(complaintId: number, file: File): Observable<any> {
  const fd = new FormData();
  fd.append('file', file);
  fd.append('imageType', 'complaint');
  return this.http.post(`${this.api}/customer/complaints/${complaintId}/images`, fd);
}


// ─── 2. Add to api-service.ts ────────────────────────────────────────────────

unAssignTechnician(payload: UnAssignRequest): Observable<{ success: boolean; message: string }> {
  return this.http.post<{ success: boolean; message: string }>(
    `${this.api}/technician/unassign`,
    payload
  );
}
// Also add to api-service.ts:
getWorkOrderDetails(assignmentId: number): Observable<any> {
  return this.http.get<any>(`${this.api}/technician/work-order-details/${assignmentId}`);
}



getSpareParts(): Observable<any> {
  return this.http.get(`${this.api}/spare-parts`);
}

searchSpareParts(term: string): Observable<any> {
  const params = term?.trim()
    ? { params: { search: term } }
    : {};
  return this.http.get(`${this.api}/spare-parts`, params);
}

getSparePartRequests(technicianId?: number, complaintId?: number): Observable<any> {
  let params: any = {};
  if (technicianId) params.technicianId = technicianId;
  if (complaintId)  params.complaintId  = complaintId;
  return this.http.get(`${this.api}/spare-parts/requests`, { params });
}

createSpareRequest(payload: M.SparePartRequestCreate[]): Observable<M.ApiResponse<{ requestIds: number[] }>> {
  return this.http.post<M.ApiResponse<{ requestIds: number[] }>>(`${this.api}/spare-parts/requestspare`, payload);
}
requestSparePart(techId: number, payload: any): Observable<any> {
  return this.http.post(`${this.api}/spare-parts/request`,
    { ...payload, technicianId: techId });
}
getSpareDashboardSummary(): Observable<any> {
  return this.http.get(`${this.api}/spare-parts/dashboard-summary`);
}

getSpareAdminRequests(filter: any): Observable<any> {
  let params: any = { page: filter.page, pageSize: filter.pageSize };
  if (filter.status)       params.status       = filter.status;
  if (filter.urgencyLevel) params.urgencyLevel = filter.urgencyLevel;
  if (filter.complaintId)  params.complaintId  = filter.complaintId;
  return this.http.get(`${this.api}/spare-parts/admin`, { params });
}

getSpareByComplaint(complaintId: number): Observable<any> {
  return this.http.get(`${this.api}/spare-parts/by-complaint/${complaintId}`);
}

// extra: rejectReason (required to reject), unitPrice (cost fixed at approval),
// approveWithoutStock (approve a catalog part that is short of stock)
updateSpareStatus(requestId: number, status: string,
                  extra: { rejectReason?: string; unitPrice?: number | null; approveWithoutStock?: boolean } = {}): Observable<any> {
  return this.http.patch(`${this.api}/spare-parts/request/${requestId}/status`, { status, ...extra });
}

bulkUpdateSpareStatus(payload: { requestIds: number[]; status: string; rejectReason?: string }): Observable<any> {
  return this.http.post(`${this.api}/spare-parts/bulk-status`, payload);
}


// ─── TRACKING — FIXED METHODS ────────────────────────────────────────────
  // Replace the existing tracking methods in your api-service.ts with these.

  // FIX 1: checkIn was ignoring technicianId — URL was hardcoded to /Tracking/checkin
  //        Now includes technicianId in route (requires controller fix below)
  // checkIn(technicianId: number, data: { latitude: number; longitude: number; address?: string | null }): Observable<M.ApiResponse<number>> {
  //   return this.http.post<M.ApiResponse<number>>(
  //     `${this.api}/tracking/${technicianId}/checkin`, data
  //   );
  // }

  // checkOut — already correct, no change needed
  checkOut(technicianId: number, data: { latitude: number; longitude: number; address?: string | null }): Observable<M.ApiResponse> {
    return this.http.post<M.ApiResponse>(
      `${this.api}/tracking/${technicianId}/checkout`, data
    );
  }

  // recordSiteArrival — already correct, no change needed
  recordSiteArrival(
    technicianId: number,
    data: { complaintId: number; latitude: number; longitude: number; address?: string | null }
  ): Observable<M.ApiResponse> {
    return this.http.post<M.ApiResponse>(
      `${this.api}/tracking/${technicianId}/site-arrival`, data
    );
  }

  // FIX 2: getAttendance return type was Observable<M.Attendance[]>
  //        but backend returns ApiResponse<List<AttendanceDto>>
  //        → changed to Observable<M.ApiResponse<M.Attendance[]>>
  // getAttendance(technicianId?: number, fromDate?: string, toDate?: string): Observable<M.ApiResponse<M.Attendance[]>> {
  //   let params = new HttpParams();
  //   if (technicianId) params = params.set('technicianId', technicianId);
  //   if (fromDate) params = params.set('fromDate', fromDate);
  //   if (toDate) params = params.set('toDate', toDate);

  //   return this.http.get<M.ApiResponse<M.Attendance[]>>(
  //     `${this.api}/tracking/attendance`, { params }
  //   );
  // }


  // ═══════════════════════════════════════════════════════════════════════
  // REPLACE these 3 tracking methods in your existing api-service.ts
  // ═══════════════════════════════════════════════════════════════════════

  // ─── FIX 1: checkIn — URL ignored technicianId ─────────────────────────
  // OLD: POST /Tracking/checkin (hardcoded, technicianId param unused)
  // NEW: POST /tracking/{technicianId}/checkin
  // (requires controller: [HttpPost("{technicianId}/checkin")])
  checkIn(
    technicianId: number,
    data: { latitude: number; longitude: number; address?: string | null }
  ): Observable<M.ApiResponse<number>> {
    return this.http.post<M.ApiResponse<number>>(
      `${this.api}/tracking/${technicianId}/checkin`, data
    );
  }
getScheduleBoardReport(date: string) {
  const companyId = this.auth.selectedCompanyId();

  return this.http.get<any>(
    `${environment.apiUrl}/api/Schedule/schedule-board`,
    {
      params: {
        companyId: companyId?.toString() ?? '',
        scheduleDate: date
      }
    }
  );
}
  // ─── FIX 2: getAttendance — wrong return type ─────────────────────────
  // OLD: Observable<M.Attendance[]>  (no ApiResponse wrapper)
  // NEW: Observable<M.ApiResponse<M.Attendance[]>>
  // Backend returns { success, message, data: [...] }
  getAttendance(
    technicianId?: number,
    fromDate?: string,
    toDate?: string
  ): Observable<M.ApiResponse<M.Attendance[]>> {
    let params = new HttpParams();
    if (technicianId) params = params.set('technicianId', technicianId);
    if (fromDate)     params = params.set('fromDate', fromDate);
    if (toDate)       params = params.set('toDate', toDate);

    return this.http.get<M.ApiResponse<M.Attendance[]>>(
      `${this.api}/tracking/attendance`, { params }
    );
  }

  // ─── FIX 3: getTravelReport — wrong param names + missing technicianId ─
  // OLD: params { from, to }    → controller expects { fromDate, toDate }
  //      no technicianId param  → controller accepts technicianId
  //      return type Attendance[] → should be ApiResponse<TravelReport[]>
  getTravelReport(
    fromDate?: string,
    toDate?: string,
    technicianId?: number
  ): Observable<M.ApiResponse<M.TravelReport[]>> {
    let params = new HttpParams();
    if (fromDate)     params = params.set('fromDate', fromDate);
    if (toDate)       params = params.set('toDate', toDate);
    if (technicianId) params = params.set('technicianId', technicianId.toString());

    return this.http.get<M.ApiResponse<M.TravelReport[]>>(
      `${this.api}/tracking/travel-report`, { params }
    );
  }
  logPosition(dto: {
  technicianId: number;
  latitude: number;
  longitude: number;
  accuracy?: number;
  speed?: number;
  batteryLevel?: number;
  sessionId?: string;
}): Observable<any> {
  return this.post<any>('Tracking/log', dto);
}
submitQuickComplaint(data: {
  subject: string;
  category?: string;
  brandName?: string;
  modelNumber?: string;
  description?: string;
  latitude?: number | null;
  longitude?: number | null;
  locationName?: string;
  imageBase64?: string;
  imageName?: string;
  contentType?: string;
}): Observable<any> {
  return this.http.post<any>(`${this.api}/Customer/quick-complaint`, data);
}

// Services/API/api-service.ts - Add these methods
 manageComplaintDetails(params: any): Observable<any> {
    return this.http.post(`${this.api}/Dashboard/manage`, params);
  }

  // Get complete complaint details
  getCompleteComplaintDetails(complaintId: number): Observable<any> {
    // GET method is better for retrieving data
    return this.http.get(`${this.api}/Dashboard/${complaintId}`);
  }

  // Alternative GET using manage endpoint (not recommended but works)
  getCompleteComplaintDetailsViaManage(complaintId: number): Observable<any> {
    return this.manageComplaintDetails({
      operationType: 'GET',
      complaintId: complaintId,
      userId: this.auth.currentUser()?.userId ?? 0
    });
  }

  // Update Complaint Details
  updateComplaintDetails(complaintId: number, data: any): Observable<any> {
    return this.manageComplaintDetails({
      operationType: 'UPDATE_COMPLAINT',
      complaintId: complaintId,
      userId: this.auth.currentUser()?.userId ?? 0,
      ...data
    });
  }

  // Delete Complaint
  deleteComplaint(complaintId: number): Observable<any> {
    return this.manageComplaintDetails({
      operationType: 'DELETE_COMPLAINT',
      complaintId: complaintId,
      userId: this.auth.currentUser()?.userId ?? 0
    });
  }

  // Update Customer Details - Only send the fields that are actually being updated
  updateCustomerDetails(customerId: number, data: any): Observable<any> {
    return this.manageComplaintDetails({
      operationType: 'UPDATE_CUSTOMER',
      customerId: customerId,
      userId: this.auth.currentUser()?.userId ?? 0,
      customerName: data.customerName,
      customerEmail: data.customerEmail,
      customerMobile: data.customerMobile,
      alternatePhone: data.alternatePhone,
      customerAddress: data.customerAddress,
      city: data.city,
      state: data.state,
      pinCode: data.pinCode,
      landmark: data.landmark,
      customerLatitude: data.customerLatitude,
      customerLongitude: data.customerLongitude
    });
  }

  // Update Product Details
  updateProductDetails(productId: number, data: any): Observable<any> {
    return this.manageComplaintDetails({
      operationType: 'UPDATE_PRODUCT',
      productId: productId,
      userId: this.auth.currentUser()?.userId ?? 0,
      productName: data.productName,
      serialNumber: data.serialNumber,
      productModelNumber: data.productModelNumber,
      productBrand: data.productBrand,
      productCategory: data.productCategory,
      purchaseDate: data.purchaseDate,
      warrantyExpiryDate: data.warrantyExpiryDate
    });
  }

  // Update Location Details
  updateLocationDetails(complaintId: number, data: any): Observable<any> {
    return this.manageComplaintDetails({
      operationType: 'UPDATE_LOCATION',
      complaintId: complaintId,
      userId: this.auth.currentUser()?.userId ?? 0,
      latitude: data.latitude,
      longitude: data.longitude,
      locationAddress: data.locationAddress,
      locationName: data.locationName
    });
  }

  // Assign Technician
  assignTechnicianview(data: any): Observable<any> {
    return this.manageComplaintDetails({
      operationType: 'ASSIGN_TECHNICIAN',
      userId: this.auth.currentUser()?.userId ?? 0,
      complaintId: data.complaintId,
      technicianId: data.technicianId,
      assignmentRole: data.assignmentRole,
      assignmentNotes: data.assignmentNotes,
      scheduledDate: data.scheduledDate,
      startTime: data.startTime,
      endTime: data.endTime,
      estimatedDuration: data.estimatedDuration,
      priority: data.priority
    });
  }

  // Update Assignment
  updateAssignment(assignmentId: number, data: any): Observable<any> {
    return this.manageComplaintDetails({
      operationType: 'UPDATE_ASSIGNMENT',
      assignmentId: assignmentId,
      userId: this.auth.currentUser()?.userId ?? 0,
      assignmentRole: data.assignmentRole,
      assignmentNotes: data.assignmentNotes,
      scheduledDate: data.scheduledDate,
      startTime: data.startTime,
      endTime: data.endTime,
      estimatedDuration: data.estimatedDuration,
      priority: data.priority,
      workDone: data.workDone,
      partsUsed: data.partsUsed,
      completionRemarks: data.completionRemarks,
      assignmentStatus: data.status
    });
  }

  // Unassign Technician
  unassignTechnician(assignmentId: number): Observable<any> {
    return this.manageComplaintDetails({
      operationType: 'UNASSIGN_TECHNICIAN',
      assignmentId: assignmentId,
      userId: this.auth.currentUser()?.userId ?? 0
    });
  }

  // Add Spare Part Request
  addSparePartRequest(data: any): Observable<any> {
    return this.manageComplaintDetails({
      operationType: 'ADD_SPARE',
      userId: this.auth.currentUser()?.userId ?? 0,
      complaintId: data.complaintId,
      sparePartId: data.sparePartId,
      technicianId: data.technicianId,
      spareQuantity: data.spareQuantity || 1,
      spareUrgency: data.spareUrgency || 'Normal',
      spareRemarks: data.spareRemarks
    });
  }

  // Update Spare Part Request
  updateSparePartRequest(requestId: number, data: any): Observable<any> {
    return this.manageComplaintDetails({
      operationType: 'UPDATE_SPARE',
      spareRequestId: requestId,
      userId: this.auth.currentUser()?.userId ?? 0,
      spareQuantity: data.spareQuantity,
      spareUrgency: data.spareUrgency,
      spareRemarks: data.spareRemarks,
      spareStatus: data.spareStatus
    });
  }

  // Delete Spare Part Request
  deleteSparePartRequest(requestId: number): Observable<any> {
    return this.manageComplaintDetails({
      operationType: 'DELETE_SPARE',
      spareRequestId: requestId,
      userId: this.auth.currentUser()?.userId ?? 0
    });
  }

  // Add Comment
  addComment(complaintId: number, commentText: string, isInternal: boolean = false): Observable<any> {
    return this.manageComplaintDetails({
      operationType: 'ADD_COMMENT',
      complaintId: complaintId,
      commentText: commentText,
      isInternal: isInternal,
      userId: this.auth.currentUser()?.userId ?? 0
    });
  }

  // Update Comment
  updateComment(commentId: number, commentText: string): Observable<any> {
    return this.manageComplaintDetails({
      operationType: 'UPDATE_COMMENT',
      commentId: commentId,
      commentText: commentText,
      userId: this.auth.currentUser()?.userId ?? 0
    });
  }

  // Delete Comment
  deleteComment(commentId: number): Observable<any> {
    return this.manageComplaintDetails({
      operationType: 'DELETE_COMMENT',
      commentId: commentId,
      userId: this.auth.currentUser()?.userId ?? 0
    });
  }

  // Get Spare Parts Dropdown
  getSparePartsDropdown(): Observable<any> {
    return this.manageComplaintDetails({
      operationType: 'GET_SPARE_PARTS_DROPDOWN'
    });
  }

  // Get Technicians Dropdown
  getTechniciansDropdown(): Observable<any> {
    return this.manageComplaintDetails({
      operationType: 'GET_TECHNICIANS_DROPDOWN'
    });
  }
  createProductAndLink(complaintId: number, body: {
  productName?: string;
  serialNumber?: string;
  productModelNumber?: string;
  productBrand?: string;
  productCategory?: string;
  purchaseDate?: string | null;
  warrantyExpiryDate?: string | null;
}): Observable<any> {
  return this.http.post<any>(
    `${this.api}/api/Dashboard/complaints/${complaintId}/products`,
    body
  );
}



// Add to api-service.ts

// Spare Parts Master
getSparePartsmaster(params: any): Observable<any> {
  return this.http.get(`${this.api}/spare-parts/spare`, { params });
}

getSparePartById(id: number): Observable<any> {
  return this.http.get(`${this.api}/spare-parts/spare/${id}`);
}

createSparePart(data: any): Observable<any> {
  return this.http.post(`${this.api}/spare-parts`, data);
}

updateSparePart(id: number, data: any): Observable<any> {
  return this.http.put(`${this.api}/spare-parts/${id}`, data);
}

deleteSparePart(id: number): Observable<any> {
  return this.http.delete(`${this.api}/spare-parts/${id}`);
}

bulkDeleteSpareParts(ids: string): Observable<any> {
  return this.http.post(`${this.api}/spare-parts/spare/bulk-delete`, { ids });
}

getSparePartsDropdownmaster(): Observable<any> {
  return this.http.get(`${this.api}/spare-parts/spare/dropdown`);
}

createRepairPartRequest(dto: any): Observable<M.ApiResponse<any>> {
  return this.http.post<M.ApiResponse<any>>(`${this.api}/RepairPart/create`, dto);
}

uploadRepairImage(repairRequestId: number, file: File, imageType: string): Observable<any> {
  const fd = new FormData();
  fd.append('file', file);
  fd.append('repairRequestId', repairRequestId.toString());
  fd.append('imageType', imageType);
  return this.http.post(`${this.api}/RepairPart/upload-image`, fd);
}

getRepairImagesByRequest(repairRequestId: number): Observable<M.ApiResponse<any[]>> {
  return this.http.get<M.ApiResponse<any[]>>(`${this.api}/RepairPart/request/${repairRequestId}/images`);
}

getRepairImageBase64(imageId: number): Observable<M.ApiResponse<string>> {
  return this.http.get<M.ApiResponse<string>>(`${this.api}/RepairPart/image/${imageId}`);
}







// --- Payments & UPI Management ---
getDefaultServiceCharge(): Observable<any> {
  return this.http.get(`${this.api}/Payments/ServiceCharge`);
}

updateDefaultServiceCharge(amount: number): Observable<any> {
  return this.http.put(`${this.api}/Payments/ServiceCharge`, amount);
}

getUPIConfigurations(): Observable<any> {
  return this.http.get(`${this.api}/Payments/UPI`);
}

addUPIConfiguration(data: { upiId: string; displayName: string }): Observable<any> {
  return this.http.post(`${this.api}/Payments/UPI`, data);
}

setDefaultUPI(id: number): Observable<any> {
  return this.http.put(`${this.api}/Payments/UPI/${id}/Default`, {});
}

toggleUPIStatus(id: number): Observable<any> {
  return this.http.put(`${this.api}/Payments/UPI/${id}/Toggle`, {});
}

deleteUPIConfiguration(id: number): Observable<any> {
  return this.http.delete(`${this.api}/Payments/UPI/${id}`);
}

getComplaintAllImages(complaintId: number): Observable<any> {
  return this.http.get(`${this.api}/Dashboard/${complaintId}/images`);
}

getComplaintImageCount(complaintId: number): Observable<any> {
  return this.http.get(`${this.api}/Dashboard/${complaintId}/images/count`);
}

getComplaintPayments(complaintId: number): Observable<any> {
  return this.http.get(`${this.api}/Payments/Complaint/${complaintId}`);
}

recordComplaintPayment(data: any): Observable<any> {
  return this.http.post(`${this.api}/Payments/Complaint`, data);
}
// --- Admin Payment Report -------------------------------------------------
getAllPayments(): Observable<M.ApiResponse<any[]>> {
  return this.get<M.ApiResponse<any[]>>('Payments/Allpay');
}

updatePayment(payload: any): Observable<M.ApiResponse> {
  return this.put<M.ApiResponse>('Payments/Updatepay', payload);
}

verifyPayment(paymentId: number, isVerified: boolean): Observable<M.ApiResponse> {
  return this.put<M.ApiResponse>('Payments/Verify', { paymentId, isVerified });
}

getRepairParts(filter?: { status?: string; complaintId?: number; technicianId?: number; pageNumber?: number; pageSize?: number }): Observable<any> {
  return this.get<any>('RepairPart', filter as any);
}

getRepairPartsByComplaint(complaintId: number): Observable<any> {
  return this.get<any>(`RepairPart/by-complaint/${complaintId}`);
}

/** Closes a ticket whose work is completed (the server refuses any other status). */
closeTicket(complaintId: number, reason?: string): Observable<M.ApiResponse> {
  return this.http.post<M.ApiResponse>(`${this.api}/complaint/${complaintId}/close`, { reason: reason?.trim() || null });
}

/** What cancelling the ticket would do: the refusal, or the work already on it (changes nothing). */
cancelTicketCheck(complaintId: number): Observable<M.CancelTicketResult> {
  return this.http.get<M.CancelTicketResult>(`${this.api}/complaint/${complaintId}/cancel-check`);
}

/** Cancels a ticket with a reason; a ticket with work on it needs confirmWorkStarted. */
cancelTicket(complaintId: number, reason: string, confirmWorkStarted: boolean): Observable<M.CancelTicketResult> {
  return this.http.post<M.CancelTicketResult>(`${this.api}/complaint/${complaintId}/cancel`, { reason: reason.trim(), confirmWorkStarted });
}

setComplaintHold(complaintId: number, reason?: string): Observable<any> {
  return this.http.post(`${this.api}/complaint/${complaintId}/hold`, { reason: reason || null });
}

getHoldList(): Observable<any> {
  return this.http.get(`${this.api}/Complaints/hold-list`);
}

// ============================================================
// SALES: Sales Order (bill) -> Despatch -> Installation -> Warranty
// ============================================================
searchSalesCustomers(search?: string, top = 50): Observable<M.ApiResponse<M.SalesCustomer[]>> {
  return this.get<M.ApiResponse<M.SalesCustomer[]>>('Sales/customers', { search, top });
}

saveSalesCustomer(dto: M.SalesCustomerSave): Observable<M.ApiResponse<M.SalesCustomerSaveResult>> {
  return this.post<M.ApiResponse<M.SalesCustomerSaveResult>>('Sales/customers', dto);
}

/** The Customers screen: searched and paged. */
listCustomers(search: string | undefined, pageNumber: number, pageSize: number): Observable<M.ApiResponse<M.PagedResult<M.CustomerListItem>>> {
  return this.get<M.ApiResponse<M.PagedResult<M.CustomerListItem>>>('Sales/customers/list', { search, pageNumber, pageSize });
}

/** A customer's history: quotations, sales orders and complaints with their technicians. */
customerHistory(customerId: number): Observable<M.ApiResponse<M.CustomerHistory>> {
  return this.get<M.ApiResponse<M.CustomerHistory>>(`Sales/customers/${customerId}/history`);
}

/** The customers that are the same party (same mobile or same GSTIN): the warning before a new customer is made. */
customerMatches(mobile: string | null | undefined, gstin: string | null | undefined, excludeId?: number | null,
                via: 'sales' | 'crm' = 'sales'): Observable<M.ApiResponse<M.CustomerMatch[]>> {
  // a CRM session may not call the Sales (Service Management) API: CRM has its own endpoint
  return via === 'crm'
    ? this.get<M.ApiResponse<M.CustomerMatch[]>>('crm/customer-matches', { mobile: mobile || undefined, gstin: gstin || undefined })
    : this.get<M.ApiResponse<M.CustomerMatch[]>>('Sales/customers/matches', { mobile: mobile || undefined, gstin: gstin || undefined, excludeId: excludeId || undefined });
}

/** Bulk upload: apply=false checks the rows, apply=true saves them (a match is overwritten with the file's values). */
importCustomers(rows: M.CustomerImportRow[], apply: boolean): Observable<M.ApiResponse<M.CustomerImportResult>> {
  return this.post<M.ApiResponse<M.CustomerImportResult>>('Sales/customers/import', { apply, rows });
}

getNextSalesOrderNumber(): Observable<M.ApiResponse<string>> {
  return this.get<M.ApiResponse<string>>('Sales/orders/next-number');
}

getSalesOrders(filter: M.SalesOrderFilter): Observable<M.PagedResult<M.SalesOrderListItem>> {
  return this.get<M.PagedResult<M.SalesOrderListItem>>('Sales/orders', filter);
}

/** Sales orders with no invoice PDF attached yet, oldest first. */
getPendingInvoices(filter: M.SalesOrderFilter): Observable<M.PagedResult<M.PendingInvoice>> {
  return this.get<M.PagedResult<M.PendingInvoice>>('Sales/orders/pending-invoices', filter);
}

getSalesOrder(id: number): Observable<M.ApiResponse<M.SalesOrderDetail>> {
  return this.get<M.ApiResponse<M.SalesOrderDetail>>(`Sales/orders/${id}`);
}

saveSalesOrder(dto: M.SalesOrderSave): Observable<M.ApiResponse<M.SalesOrderSaveResult>> {
  return this.post<M.ApiResponse<M.SalesOrderSaveResult>>('Sales/orders', dto);
}

/** Toolbar previous / next of a bill (0 = from a new one): { previousId, nextId } */
getSalesOrderNeighbours(id: number): Observable<M.ApiResponse<{ previousId: number | null; nextId: number | null }>> {
  return this.get<M.ApiResponse<{ previousId: number | null; nextId: number | null }>>(`Sales/orders/${id}/neighbours`);
}

/** Sales Order → Sales Confirmed → Billed (Billed needs an Invoice PDF attached and sends the order to Despatch). */
setSalesOrderStatus(id: number, status: 'Sales Confirmed' | 'Billed'): Observable<M.ApiResponse> {
  return this.post<M.ApiResponse>(`Sales/orders/${id}/status`, { status });
}

/** Billed, not despatched → Sales Confirmed, to be changed; its invoice is kept as "Invoice (replaced)". */
reopenSalesOrder(id: number): Observable<M.ApiResponse> {
  return this.post<M.ApiResponse>(`Sales/orders/${id}/reopen`, {});
}

cancelSalesOrder(id: number): Observable<M.ApiResponse> {
  return this.post<M.ApiResponse>(`Sales/orders/${id}/cancel`, {});
}

getDespatches(filter: M.DespatchFilter): Observable<M.PagedResult<M.DespatchListItem>> {
  return this.get<M.PagedResult<M.DespatchListItem>>('Sales/despatches', filter);
}

getDespatch(id: number): Observable<M.ApiResponse<M.DespatchDetail>> {
  return this.get<M.ApiResponse<M.DespatchDetail>>(`Sales/despatches/${id}`);
}

createDespatch(dto: M.DespatchCreate): Observable<M.ApiResponse<M.DespatchCreateResult>> {
  return this.post<M.ApiResponse<M.DespatchCreateResult>>('Sales/despatches', dto);
}

addServiceDespatchDetails(dto: M.ServiceDespatchCreate): Observable<M.ApiResponse> {
  return this.post<M.ApiResponse>('Sales/service-despatches/details', dto);
}

/** Can it be cancelled, and why not. Changes nothing. */
checkCancelDespatch(despatchId: number): Observable<M.ApiResponse<M.DespatchCancelResult>> {
  return this.get<M.ApiResponse<M.DespatchCancelResult>>(`Sales/despatches/${despatchId}/cancel`);
}

cancelDespatch(despatchId: number, reason: string): Observable<M.ApiResponse<M.DespatchCancelResult>> {
  return this.post<M.ApiResponse<M.DespatchCancelResult>>(`Sales/despatches/${despatchId}/cancel`, { reason });
}

checkCancelServiceDespatch(serviceDespatchId: number): Observable<M.ApiResponse<M.DespatchCancelResult>> {
  return this.get<M.ApiResponse<M.DespatchCancelResult>>(`Sales/service-despatches/${serviceDespatchId}/cancel`);
}

cancelServiceDespatch(serviceDespatchId: number, reason: string): Observable<M.ApiResponse<M.DespatchCancelResult>> {
  return this.post<M.ApiResponse<M.DespatchCancelResult>>(`Sales/service-despatches/${serviceDespatchId}/cancel`, { reason });
}

addDespatchDetails(despatchId: number, dto: M.DespatchDetailsSave): Observable<M.ApiResponse> {
  return this.post<M.ApiResponse>(`Sales/despatches/${despatchId}/details`, dto);
}

getTransporters(includeInactive = false): Observable<M.ApiResponse<M.TransporterDto[]>> {
  return this.get<M.ApiResponse<M.TransporterDto[]>>('Sales/transporters', { includeInactive });
}

saveTransporter(dto: M.TransporterSave): Observable<M.ApiResponse<number>> {
  return this.post<M.ApiResponse<number>>('Sales/transporters', dto);
}

getServiceDespatches(filter: M.ServiceDespatchFilter): Observable<M.ApiResponse<M.PagedResult<M.ServiceDespatchItem>>> {
  return this.get<M.ApiResponse<M.PagedResult<M.ServiceDespatchItem>>>('Sales/service-despatches', filter as any);
}

createServiceDespatch(dto: M.ServiceDespatchCreate): Observable<M.ApiResponse<{ serviceDespatchId: number; despatchNo: string }>> {
  return this.post<M.ApiResponse<{ serviceDespatchId: number; despatchNo: string }>>('Sales/service-despatches', dto);
}

getSalesDocuments(salesOrderId: number): Observable<M.ApiResponse<M.SalesDocument[]>> {
  return this.get<M.ApiResponse<M.SalesDocument[]>>(`Sales/orders/${salesOrderId}/documents`);
}

addSalesDocument(salesOrderId: number, file: File, documentType: string, despatchId?: number | null): Observable<M.ApiResponse<number>> {
  const form = new FormData();
  form.append('file', file, file.name);
  form.append('documentType', documentType);
  if (despatchId) form.append('despatchId', String(despatchId));
  return this.post<M.ApiResponse<number>>(`Sales/orders/${salesOrderId}/documents`, form);
}

downloadSalesDocument(documentId: number): Observable<Blob> {
  return this.http.get(`${this.api}/Sales/documents/${documentId}/file`, { responseType: 'blob' });
}

deleteSalesDocument(documentId: number): Observable<M.ApiResponse> {
  return this.delete<M.ApiResponse>(`Sales/documents/${documentId}`);
}

warrantyLookup(filter: M.WarrantyLookupFilter): Observable<M.PagedResult<M.WarrantyLookupItem>> {
  return this.get<M.PagedResult<M.WarrantyLookupItem>>('Sales/warranty', filter);
}

/** Settings of the Sales + Print groups (bill defaults, invoice print header/footer) as key -> value. */
getSalesSettings(): Observable<M.ApiResponse<Record<string, string>>> {
  return this.get<M.ApiResponse<Record<string, string>>>('Sales/settings');
}

/** Product master rows for the bill lines (same endpoint as the Products screen). */
getProductMasterList(searchTerm?: string, pageSize = 200): Observable<M.ApiResponse<M.ProductMasterDTO[]>> {
  return this.get<M.ApiResponse<M.ProductMasterDTO[]>>('ProductMaster/list', { searchTerm, page: 1, pageSize });
}

}



export interface UnAssignRequest {
  assignmentId: number;
  reason?: string;
}
