import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiResult, PLATFORM_API } from './platform-session';
import type { SupportAccessOverrideRequest, SupportAccessView, SupportTicketDetail } from '../Services/company-support-service';
import type { ConnectionTestResult, PlatformProject } from '../Services/platform-service';
import type { HsnDetail, HsnImportResult, HsnImportRow, HsnList, HsnListQuery, HsnRateAdd, HsnSave, HsnStats } from '../Models/HsnModels';

export interface PlatformUser {
  platformUserId: number;
  fullName: string;
  email: string;
  mobileNumber: string;
  isAdmin: boolean;
  isActive: boolean;
  hasPassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  permissions: string[];
}

export interface PlatformPermission {
  permissionKey: string;
  name: string;
  groupName: string;
  isSensitive: boolean;
  sortOrder: number;
}

export interface PlatformUsersPage {
  users: PlatformUser[];
  permissions: PlatformPermission[];
}

export interface SavePlatformUser {
  platformUserId: number;
  fullName: string;
  email: string;
  mobileNumber: string | null;
  isAdmin: boolean;
  isActive: boolean;
  permissions: string[];
}

export interface PlatformAuditQuery {
  beforeId?: number | null;
  take?: number;
  action?: string | null;
  from?: string | null;
  to?: string | null;
}

export interface PlatformAuditRow {
  auditId: number;
  at: string;
  platformUserId: number | null;
  userName: string;
  action: string;
  entityType: string | null;
  entityId: string | null;
  companyId: number | null;
  companyName: string | null;
  beforeJson: string | null;
  afterJson: string | null;
  ip: string | null;
}

/** An administrator of the old Platform Admin (a company login with the global Admin role). */
export interface LegacyPlatformAdmin {
  userId: number;
  fullName: string;
  email: string;
  mobileNumber: string;
  isActive: boolean;
}

/** The old administrators not yet added here (same e-mail, case ignored), active ones only. */
export function legacyAdminsToAdd(legacy: LegacyPlatformAdmin[], users: PlatformUser[]): LegacyPlatformAdmin[] {
  const taken = new Set(users.map(u => u.email.trim().toLowerCase()));
  return legacy.filter(a => a.isActive && !!a.email?.trim() && !taken.has(a.email.trim().toLowerCase()));
}

/** The platform console's own endpoints (api/sa). Tokens are added by platformInterceptor. */
@Injectable({ providedIn: 'root' })
export class PlatformConsoleApi {
  private http = inject(HttpClient);

  // ── HSN / SAC standard list (MainDB 109, hsn.manage) ──
  hsnStats(asOn?: string): Observable<ApiResult<HsnStats>> {
    return this.http.get<ApiResult<HsnStats>>(`${PLATFORM_API}/hsn/stats`, { params: asOn ? { asOn } : {} });
  }
  hsnList(q: HsnListQuery): Observable<ApiResult<HsnList>> {
    let params = new HttpParams();
    Object.entries(q).forEach(([k, v]) => { if (v !== '' && v != null) params = params.set(k, String(v)); });
    return this.http.get<ApiResult<HsnList>>(`${PLATFORM_API}/hsn`, { params });
  }
  hsnGet(code: string): Observable<ApiResult<HsnDetail>> {
    return this.http.get<ApiResult<HsnDetail>>(`${PLATFORM_API}/hsn/${encodeURIComponent(code)}`);
  }
  hsnSave(dto: HsnSave): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/hsn`, dto);
  }
  hsnAddRate(dto: HsnRateAdd): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/hsn/rates`, dto);
  }
  hsnVerify(hsnSacId: number): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/hsn/verify`, { hsnSacId });
  }
  hsnImport(rows: HsnImportRow[], apply: boolean): Observable<ApiResult<HsnImportResult>> {
    return this.http.post<ApiResult<HsnImportResult>>(`${PLATFORM_API}/hsn/import`, { rows, apply });
  }

  users(): Observable<ApiResult<PlatformUsersPage>> {
    return this.http.get<ApiResult<PlatformUsersPage>>(`${PLATFORM_API}/users`);
  }

  /** Needs the step-up code (the interceptor sends the token while it is valid). */
  saveUser(user: SavePlatformUser): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/users/save`, user);
  }

  /** The old Platform Admin's administrators, to add them here during the move. */
  legacyAdmins(): Observable<ApiResult<LegacyPlatformAdmin[]>> {
    return this.http.get<ApiResult<LegacyPlatformAdmin[]>>(`${PLATFORM_API}/users/legacy-admins`);
  }

  resendInvite(platformUserId: number): Observable<ApiResult<null>> {
    return this.http.post<ApiResult<null>>(`${PLATFORM_API}/users/${platformUserId}/invite`, {});
  }

  audit(query: PlatformAuditQuery): Observable<ApiResult<PlatformAuditRow[]>> {
    let params = new HttpParams().set('take', String(query.take ?? 50));
    if (query.beforeId) params = params.set('beforeId', String(query.beforeId));
    if (query.action) params = params.set('action', query.action);
    if (query.from) params = params.set('from', query.from);
    if (query.to) params = params.set('to', query.to);
    return this.http.get<ApiResult<PlatformAuditRow[]>>(`${PLATFORM_API}/audit`, { params });
  }

  // ── Plans and prices, sales partners (Phase 2) ────────────────────

  catalogue(): Observable<ApiResult<CataloguePage>> {
    return this.http.get<ApiResult<CataloguePage>>(`${PLATFORM_API}/catalogue`);
  }

  /** Needs the step-up code, like every plan and price change. */
  savePlan(plan: SavePlan): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/catalogue/plans/save`, plan);
  }

  setPlanPrice(price: SetPrice): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/catalogue/plans/price`, price);
  }

  saveFeature(feature: SaveFeature): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/catalogue/features/save`, feature);
  }

  /** A feature with the applications it is in (none = a platform feature). Needs the step-up code. */
  saveSharedFeature(body: SaveSharedFeature): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/catalogue/features/save-shared`, body);
  }

  /** The Features screen: applications, their features and the value of each feature in each tier. */
  featureTiers(): Observable<ApiResult<FeatureTiersPage>> {
    return this.http.get<ApiResult<FeatureTiersPage>>(`${PLATFORM_API}/catalogue/feature-tiers`);
  }

  /** Needs the step-up code. A null value turns the feature off in that tier. */
  saveFeatureTiers(body: SaveFeatureTiers): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/catalogue/feature-tiers/save`, body);
  }

  licensePrices(): Observable<ApiResult<PriceRow[]>> {
    return this.http.get<ApiResult<PriceRow[]>>(`${PLATFORM_API}/catalogue/license-prices`);
  }

  setLicensePrice(price: SetPrice): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/catalogue/license-prices/set`, price);
  }

  /** Delete a plan nobody has used ("deleted") or switch it off ("deactivated"). Asks for the step-up code. */
  removePlan(planId: number): Observable<ApiResult<'deleted' | 'deactivated'>> {
    return this.http.post<ApiResult<'deleted' | 'deactivated'>>(`${PLATFORM_API}/catalogue/plans/${planId}/remove`, {});
  }

  /** How many companies a menu would be given to (plans of its tier or above). */
  menuGrantPreview(menuId: number): Observable<ApiResult<GrantCount>> {
    return this.http.get<ApiResult<GrantCount>>(`${PLATFORM_API}/catalogue/menus/${menuId}/grant-preview`);
  }

  grantMenu(menuId: number): Observable<ApiResult<GrantCount>> {
    return this.http.post<ApiResult<GrantCount>>(`${PLATFORM_API}/catalogue/menus/${menuId}/grant`, {});
  }

  featureGrantPreview(planId: number, featureKey: string): Observable<ApiResult<GrantCount>> {
    return this.http.get<ApiResult<GrantCount>>(`${PLATFORM_API}/catalogue/features/${planId}/${encodeURIComponent(featureKey)}/grant-preview`);
  }

  grantFeature(planId: number, featureKey: string): Observable<ApiResult<GrantCount>> {
    return this.http.post<ApiResult<GrantCount>>(`${PLATFORM_API}/catalogue/features/${planId}/${encodeURIComponent(featureKey)}/grant`, {});
  }

  branchLicensePrices(): Observable<ApiResult<BranchPriceRow[]>> {
    return this.http.get<ApiResult<BranchPriceRow[]>>(`${PLATFORM_API}/catalogue/branch-license-prices`);
  }

  setBranchLicensePrice(price: SetPrice): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/catalogue/branch-license-prices/set`, price);
  }

  partners(search: string, includeInactive: boolean): Observable<ApiResult<SalesPartner[]>> {
    let params = new HttpParams().set('includeInactive', String(includeInactive));
    if (search.trim()) params = params.set('search', search.trim());
    return this.http.get<ApiResult<SalesPartner[]>>(`${PLATFORM_API}/partners`, { params });
  }

  savePartner(partner: SaveSalesPartner): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/partners/save`, partner);
  }

  // ── Tenants: plans, licenses, partner, Create Tenant; feature flags (Phase 3) ──

  /** How many tenants each billing tab holds, for the same search and partner (MainDB 79). */
  tenantCounts(query: { search?: string; partnerId?: number | null }): Observable<ApiResult<TenantCounts>> {
    let params = new HttpParams();
    if (query.search) params = params.set('search', query.search);
    if (query.partnerId) params = params.set('partnerId', String(query.partnerId));
    return this.http.get<ApiResult<TenantCounts>>(`${PLATFORM_API}/tenants/counts`, { params });
  }

  tenants(query: TenantQuery): Observable<ApiResult<TenantRow[]>> {
    let params = new HttpParams().set('take', String(query.take ?? 50));
    if (query.search) params = params.set('search', query.search);
    if (query.billingState) params = params.set('billingState', query.billingState);
    if (query.partnerId) params = params.set('partnerId', String(query.partnerId));
    if (query.afterId) params = params.set('afterId', String(query.afterId));
    return this.http.get<ApiResult<TenantRow[]>>(`${PLATFORM_API}/tenants`, { params });
  }

  tenantOptions(): Observable<ApiResult<TenantOptions>> {
    return this.http.get<ApiResult<TenantOptions>>(`${PLATFORM_API}/tenants/options`);
  }

  tenant(companyId: number): Observable<ApiResult<TenantDetail>> {
    return this.http.get<ApiResult<TenantDetail>>(`${PLATFORM_API}/tenants/${companyId}`);
  }

  /** Every plan of a tenant without plans in one save; all or nothing (MainDB 74). */
  putOnPlans(companyId: number, body: PutOnPlans): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/tenants/${companyId}/put-on-plans`, body);
  }

  setSubscription(companyId: number, body: SetSubscription): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/tenants/${companyId}/subscriptions/set`, body);
  }

  cancelSubscription(companyId: number, body: { subscriptionId: number; reason: string; rowVer: string }): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/tenants/${companyId}/subscriptions/cancel`, body);
  }

  setLicenses(companyId: number, body: SetLicenses): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/tenants/${companyId}/licenses/set`, body);
  }

  setBillingState(companyId: number, body: { billingState: BillingState; reason: string }): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/tenants/${companyId}/billing-state`, body);
  }

  setTenantPartner(companyId: number, body: { partnerId: number; reason: string }): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/tenants/${companyId}/partner`, body);
  }

  createTenant(body: CreateTenant): Observable<ApiResult<CreateTenantResult>> {
    return this.http.post<ApiResult<CreateTenantResult>>(`${PLATFORM_API}/tenants/create`, body);
  }

  renewOwnerInvite(companyId: number): Observable<ApiResult<string>> {
    return this.http.post<ApiResult<string>>(`${PLATFORM_API}/tenants/${companyId}/owner-invite`, {});
  }

  flags(): Observable<ApiResult<FeatureFlagsPage>> {
    return this.http.get<ApiResult<FeatureFlagsPage>>(`${PLATFORM_API}/flags`);
  }

  saveFlag(body: SaveFeatureFlag): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/flags/save`, body);
  }

  setCompanyFlag(body: { companyId: number; flagKey: string; isOn: boolean | null }): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/flags/company`, body);
  }

  // ── Operations and billing (Phase 4) ──

  /** The overview dashboard of /platform (MainDB 69); a block without its permission is null. */
  // ── Reports (MainDB 83) ──
  reportChoices(): Observable<ApiResult<ReportChoices>> {
    return this.http.get<ApiResult<ReportChoices>>(`${PLATFORM_API}/reports/choices`);
  }

  reportTickets(q: ReportFilter): Observable<ApiResult<ReportTicketRow[]>> {
    return this.http.get<ApiResult<ReportTicketRow[]>>(`${PLATFORM_API}/reports/tickets`, { params: reportParams(q) });
  }

  reportOnboarding(q: ReportFilter): Observable<ApiResult<ReportOnboardingRow[]>> {
    return this.http.get<ApiResult<ReportOnboardingRow[]>>(`${PLATFORM_API}/reports/onboarding`, { params: reportParams(q) });
  }

  reportSms(q: ReportFilter): Observable<ApiResult<ReportSmsPage>> {
    return this.http.get<ApiResult<ReportSmsPage>>(`${PLATFORM_API}/reports/sms`, { params: reportParams(q) });
  }

  overview(filter: { partnerId: number | null; moduleId: number | null }): Observable<ApiResult<PlatformOverview>> {
    return this.http.get<ApiResult<PlatformOverview>>(`${PLATFORM_API}/overview`, { params: filterParams({ ...filter, planId: null }) });
  }

  dashboard(filter: DashboardFilter): Observable<ApiResult<DashboardTiles>> {
    return this.http.get<ApiResult<DashboardTiles>>(`${PLATFORM_API}/operations/dashboard`, { params: filterParams(filter) });
  }

  dashboardList(tile: DashboardTile, filter: DashboardFilter): Observable<ApiResult<DashboardRow[]>> {
    return this.http.get<ApiResult<DashboardRow[]>>(`${PLATFORM_API}/operations/dashboard/list`, { params: filterParams(filter).set('tile', tile) });
  }

  upgradeRequests(status: UpgradeStatus | ''): Observable<ApiResult<UpgradeRequest[]>> {
    return this.http.get<ApiResult<UpgradeRequest[]>>(`${PLATFORM_API}/operations/upgrade-requests`, { params: { status } });
  }

  closeUpgradeRequest(id: number, body: { status: 'Done' | 'Declined'; note: string }): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/operations/upgrade-requests/${id}/close`, body);
  }

  /** Address, contacts, members and where the database is (MainDB 71); server and login only with tenants.database. */
  tenantProfile(companyId: number): Observable<ApiResult<TenantProfile>> {
    return this.http.get<ApiResult<TenantProfile>>(`${PLATFORM_API}/tenants/${companyId}/profile`);
  }

  /** The branches of a tenant, read from its company database (tenants.view). */
  tenantBranches(companyId: number): Observable<ApiResult<TenantBranch[]>> {
    return this.http.get<ApiResult<TenantBranch[]>>(`${PLATFORM_API}/admin/projects/${companyId}/locations`);
  }

  /** Adds (locationId 0) or edits a branch (tenants.edit). */
  saveTenantBranch(companyId: number, body: TenantBranch): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/admin/projects/${companyId}/locations/save`, body);
  }

  /** The company's applications and which branches use which (MainDB 72). */
  branchApplications(companyId: number): Observable<ApiResult<BranchApplications>> {
    return this.http.get<ApiResult<BranchApplications>>(`${PLATFORM_API}/admin/companies/${companyId}/branch-applications`);
  }

  /** The applications one branch uses; moduleIds [] = all (tenants.edit and the e-mailed code). */
  setBranchApplications(companyId: number, body: { locationId: number; moduleIds: number[]; reason: string }): Observable<ApiResult<boolean>> {
    return this.http.post<ApiResult<boolean>>(`${PLATFORM_API}/admin/companies/${companyId}/branch-applications`, body);
  }

  tenantOperations(companyId: number): Observable<ApiResult<TenantOperations>> {
    return this.http.get<ApiResult<TenantOperations>>(`${PLATFORM_API}/tenants/${companyId}/operations`);
  }

  extendSubscription(companyId: number, body: ExtendSubscription): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/tenants/${companyId}/subscriptions/extend`, body);
  }

  setTenantStatus(companyId: number, body: { suspend: boolean; reason: string }): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/tenants/${companyId}/status`, body);
  }

  invoices(query: InvoiceQuery): Observable<ApiResult<InvoiceRow[]>> {
    let params = new HttpParams().set('take', String(query.take ?? 50));
    for (const key of ['companyId', 'partnerId', 'from', 'to', 'search', 'afterId'] as const) {
      const value = query[key];
      if (value !== null && value !== undefined && value !== '') params = params.set(key, String(value));
    }
    return this.http.get<ApiResult<InvoiceRow[]>>(`${PLATFORM_API}/billing/invoices`, { params });
  }

  invoice(invoiceId: number): Observable<ApiResult<Invoice>> {
    return this.http.get<ApiResult<Invoice>>(`${PLATFORM_API}/billing/invoices/${invoiceId}`);
  }

  recordPayment(body: RecordPayment): Observable<ApiResult<RecordPaymentResult>> {
    return this.http.post<ApiResult<RecordPaymentResult>>(`${PLATFORM_API}/billing/payments`, body);
  }

  // ── Online payments (MainDB 85) ──

  paymentReady(): Observable<ApiResult<PaymentReady>> {
    return this.http.get<ApiResult<PaymentReady>>(`${PLATFORM_API}/online-payments/ready`);
  }

  onlinePayments(tab: OnlinePaymentTab, search: string, skip: number, take: number): Observable<ApiResult<OnlinePaymentPage>> {
    return this.http.get<ApiResult<OnlinePaymentPage>>(`${PLATFORM_API}/online-payments`, { params: { tab, search, skip, take } });
  }

  checkRazorpay(): Observable<ApiResult<string>> {
    return this.http.post<ApiResult<string>>(`${PLATFORM_API}/online-payments/check`, {});
  }

  paymentLinkForm(companyId: number): Observable<ApiResult<PaymentLinkForm>> {
    return this.http.get<ApiResult<PaymentLinkForm>>(`${PLATFORM_API}/online-payments/link-form/${companyId}`);
  }

  sendPaymentLink(body: SendPaymentLink): Observable<ApiResult<PaymentLinkResult>> {
    return this.http.post<ApiResult<PaymentLinkResult>>(`${PLATFORM_API}/online-payments/links`, body);
  }

  sendPaymentLinkAgain(linkId: number): Observable<ApiResult<PaymentLinkResult>> {
    return this.http.post<ApiResult<PaymentLinkResult>>(`${PLATFORM_API}/online-payments/links/${linkId}/send`, {});
  }

  paymentLinkUrl(linkId: number): Observable<ApiResult<string>> {
    return this.http.get<ApiResult<string>>(`${PLATFORM_API}/online-payments/links/${linkId}/url`);
  }

  cancelPaymentLink(linkId: number): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/online-payments/links/${linkId}/cancel`, {});
  }

  billingProfile(): Observable<ApiResult<BillingProfile>> {
    return this.http.get<ApiResult<BillingProfile>>(`${PLATFORM_API}/billing/profile`);
  }

  saveBillingProfile(body: BillingProfile): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/billing/profile`, body);
  }

  // ── Company database scripts (Phase 5) ──

  dbScripts(): Observable<ApiResult<DbScriptRow[]>> {
    return this.http.get<ApiResult<DbScriptRow[]>>(`${PLATFORM_API}/scripts`);
  }

  dbScriptFiles(): Observable<ApiResult<ShippedDbScript[]>> {
    return this.http.get<ApiResult<ShippedDbScript[]>>(`${PLATFORM_API}/scripts/files`);
  }

  dbScriptNextNumber(): Observable<ApiResult<number>> {
    return this.http.get<ApiResult<number>>(`${PLATFORM_API}/scripts/next-number`);
  }

  importDbScripts(): Observable<ApiResult<ImportDbScriptsResult>> {
    return this.http.post<ApiResult<ImportDbScriptsResult>>(`${PLATFORM_API}/scripts/import`, {});
  }

  dbScript(scriptId: number): Observable<ApiResult<DbScriptDetail>> {
    return this.http.get<ApiResult<DbScriptDetail>>(`${PLATFORM_API}/scripts/${scriptId}`);
  }

  saveDbScript(body: SaveDbScript): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/scripts`, body);
  }

  deleteDbScript(scriptId: number, rowVer: string): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/scripts/${scriptId}/delete`, { rowVer });
  }

  testDbScript(scriptId: number, companyId: number): Observable<ApiResult<DbScriptRunStarted>> {
    return this.http.post<ApiResult<DbScriptRunStarted>>(`${PLATFORM_API}/scripts/${scriptId}/test`, { mode: 'Test', companyIds: [companyId], stopOnFailure: true });
  }

  publishDbScript(scriptId: number, rowVer: string): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/scripts/${scriptId}/publish`, { rowVer });
  }

  retireDbScript(scriptId: number, reason: string): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/scripts/${scriptId}/retire`, { reason });
  }

  dbScriptTargets(scriptId: number, query: DbScriptTargetQuery): Observable<ApiResult<DbScriptTarget[]>> {
    let params = new HttpParams();
    for (const key of ['partnerId', 'moduleId', 'planId', 'search', 'onlyPending', 'onlyTest'] as const) {
      const value = query[key];
      if (value !== null && value !== undefined && value !== '' && value !== false) params = params.set(key, String(value));
    }
    return this.http.get<ApiResult<DbScriptTarget[]>>(`${PLATFORM_API}/scripts/${scriptId}/targets`, { params });
  }

  startDbScriptRun(scriptId: number, body: CreateDbScriptRun): Observable<ApiResult<DbScriptRunStarted>> {
    return this.http.post<ApiResult<DbScriptRunStarted>>(`${PLATFORM_API}/scripts/${scriptId}/runs`, body);
  }

  dbScriptRun(runId: number): Observable<ApiResult<DbScriptRunDetail>> {
    return this.http.get<ApiResult<DbScriptRunDetail>>(`${PLATFORM_API}/scripts/runs/${runId}`);
  }

  stopDbScriptRun(runId: number): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/scripts/runs/${runId}/stop`, {});
  }

  // ── DB maintenance (MainDB 81) ──

  dbMaintenanceCompanies(search = ''): Observable<ApiResult<DbMaintenanceCompany[]>> {
    const params = search.trim() ? new HttpParams().set('search', search.trim()) : undefined;
    return this.http.get<ApiResult<DbMaintenanceCompany[]>>(`${PLATFORM_API}/db-maintenance/companies`, { params });
  }

  dbUpdates(): Observable<ApiResult<DbUpdateRow[]>> {
    return this.http.get<ApiResult<DbUpdateRow[]>>(`${PLATFORM_API}/db-maintenance/updates`);
  }

  dbUpdate(updateId: number): Observable<ApiResult<DbUpdateDetail>> {
    return this.http.get<ApiResult<DbUpdateDetail>>(`${PLATFORM_API}/db-maintenance/updates/${updateId}`);
  }

  startDbUpdate(body: StartDbUpdate): Observable<ApiResult<DbUpdateStarted>> {
    return this.http.post<ApiResult<DbUpdateStarted>>(`${PLATFORM_API}/db-maintenance/updates`, body);
  }

  stopDbUpdate(updateId: number): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/db-maintenance/updates/${updateId}/stop`, {});
  }

  dbMaintenanceLog(query: DbMaintenanceLogQuery): Observable<ApiResult<DbMaintenanceLogRow[]>> {
    let params = new HttpParams().set('page', String(query.page || 1));
    if (query.companyId) params = params.set('companyId', String(query.companyId));
    if (query.status) params = params.set('status', query.status);
    if (query.search?.trim()) params = params.set('search', query.search.trim());
    return this.http.get<ApiResult<DbMaintenanceLogRow[]>>(`${PLATFORM_API}/db-maintenance/log`, { params });
  }

  dbFileSizes(companyId: number): Observable<ApiResult<DbToolResult>> {
    return this.http.get<ApiResult<DbToolResult>>(`${PLATFORM_API}/db-maintenance/companies/${companyId}/files`);
  }

  runDbTool(companyId: number, tool: DbTool): Observable<ApiResult<DbToolResult>> {
    return this.http.post<ApiResult<DbToolResult>>(`${PLATFORM_API}/db-maintenance/companies/${companyId}/tools/${tool}`, {});
  }

  setTestDatabase(companyId: number, isTest: boolean): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/scripts/test-databases/${companyId}`, { isTest });
  }

  // ── Delete, broadcasts, maintenance and ads (Phase 6) ──

  tenantDelete(companyId: number): Observable<ApiResult<TenantDeleteInfo>> {
    return this.http.get<ApiResult<TenantDeleteInfo>>(`${PLATFORM_API}/tenants/${companyId}/delete`);
  }

  requestTenantDelete(companyId: number, body: { confirmCode: string; reason: string }): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/tenants/${companyId}/delete`, body);
  }

  /** A tenant whose database is not on its server: Deleted at once, nothing dropped (MainDB 58). */
  removeTenant(companyId: number, body: { confirmCode: string; reason: string }): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/tenants/${companyId}/remove`, body);
  }

  cancelTenantDelete(companyId: number, reason: string): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/tenants/${companyId}/delete/cancel`, { reason });
  }

  broadcasts(): Observable<ApiResult<BroadcastRow[]>> {
    return this.http.get<ApiResult<BroadcastRow[]>>(`${PLATFORM_API}/broadcasts`);
  }

  broadcast(broadcastId: number): Observable<ApiResult<BroadcastDetail>> {
    return this.http.get<ApiResult<BroadcastDetail>>(`${PLATFORM_API}/broadcasts/${broadcastId}`);
  }

  saveBroadcast(body: SaveBroadcast): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/broadcasts`, body);
  }

  publishBroadcast(broadcastId: number, rowVer: string): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/broadcasts/${broadcastId}/publish`, { rowVer });
  }

  withdrawBroadcast(broadcastId: number): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/broadcasts/${broadcastId}/withdraw`, {});
  }

  deleteBroadcast(broadcastId: number): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/broadcasts/${broadcastId}/delete`, {});
  }

  maintenance(): Observable<ApiResult<MaintenanceInfo>> {
    return this.http.get<ApiResult<MaintenanceInfo>>(`${PLATFORM_API}/maintenance`);
  }

  saveMaintenance(body: { mode: MaintenanceMode; scope: MaintenanceScope; message: string }): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/maintenance`, body);
  }

  setMaintenanceCompany(companyId: number, on: boolean): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/maintenance/companies/${companyId}`, { on });
  }

  tenantBackups(): Observable<ApiResult<TenantBackupRow[]>> {
    return this.http.get<ApiResult<TenantBackupRow[]>>(`${PLATFORM_API}/maintenance/backups`);
  }

  saveBackupSettings(body: { folder: string; retentionDays: number }): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/maintenance/backups`, body);
  }

  ads(): Observable<ApiResult<AdsInfo>> {
    return this.http.get<ApiResult<AdsInfo>>(`${PLATFORM_API}/ads`);
  }

  saveAds(frameUrl: string): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/ads`, { frameUrl });
  }

  // ── Errors and alerts (Phase 7) ──

  errorSummary(days: 1 | 7): Observable<ApiResult<ApiErrorSummary>> {
    return this.http.get<ApiResult<ApiErrorSummary>>(`${PLATFORM_API}/health/errors/summary`, { params: { days } });
  }

  errors(query: ApiErrorQuery): Observable<ApiResult<ApiErrorRow[]>> {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== null && value !== undefined && value !== '') params = params.set(key, String(value));
    }
    return this.http.get<ApiResult<ApiErrorRow[]>>(`${PLATFORM_API}/health/errors`, { params });
  }

  alerts(all: boolean): Observable<ApiResult<PlatformAlert[]>> {
    return this.http.get<ApiResult<PlatformAlert[]>>(`${PLATFORM_API}/health/alerts`, { params: { all } });
  }

  unreadAlerts(): Observable<ApiResult<AlertCount>> {
    return this.http.get<ApiResult<AlertCount>>(`${PLATFORM_API}/health/alerts/unread`);
  }

  markAlertsRead(alertId: number | null): Observable<ApiResult<AlertCount>> {
    return this.http.post<ApiResult<AlertCount>>(`${PLATFORM_API}/health/alerts/read`, { alertId });
  }

  resolveAlert(alertId: number, note: string): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/health/alerts/${alertId}/resolve`, { note });
  }

  // ── Tenant health and usage (Phase 7, MainDB 52) ──

  tenantHealth(filter: 'All' | 'AtRisk', search: string, partnerId: number | null = null): Observable<ApiResult<TenantHealthRow[]>> {
    let params = new HttpParams().set('filter', filter);
    if (search.trim()) params = params.set('search', search.trim());
    if (partnerId) params = params.set('partnerId', String(partnerId));
    return this.http.get<ApiResult<TenantHealthRow[]>>(`${PLATFORM_API}/tenant-health`, { params });
  }

  tenantUsage(companyId: number): Observable<ApiResult<TenantUsageDetail>> {
    return this.http.get<ApiResult<TenantUsageDetail>>(`${PLATFORM_API}/tenant-health/${companyId}`);
  }


  // ── Backups copied to Google Drive (MainDB 82) ──

  backupDrive(): Observable<ApiResult<BackupDriveStatus>> {
    return this.http.get<ApiResult<BackupDriveStatus>>(`${PLATFORM_API}/backups/drive`);
  }

  /** The Google sign-in address to go to (the e-mailed code is asked first). */
  connectBackupDrive(redirectUri: string): Observable<ApiResult<string>> {
    return this.http.post<ApiResult<string>>(`${PLATFORM_API}/backups/drive/connect`, { redirectUri });
  }

  finishBackupDrive(body: { code: string; state: string; redirectUri: string }): Observable<ApiResult<BackupDriveConnected>> {
    return this.http.post<ApiResult<BackupDriveConnected>>(`${PLATFORM_API}/backups/drive/callback`, body);
  }

  disconnectBackupDrive(): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/backups/drive/disconnect`, {});
  }

  saveBackupDrive(body: { isOn: boolean; folderName: string }): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/backups/drive`, body);
  }

  backupDriveKey(): Observable<ApiResult<string>> {
    return this.http.post<ApiResult<string>>(`${PLATFORM_API}/backups/drive/key`, {});
  }

  backupDriveKeySaved(): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/backups/drive/key-saved`, {});
  }

  copyBackupToDrive(tenantBackupId: number): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/backups/drive/copy/${tenantBackupId}`, {});
  }
  // ── Scheduled backups and restore (Phase 7, MainDB 53) ──

  backupSchedule(): Observable<ApiResult<BackupSchedule>> {
    return this.http.get<ApiResult<BackupSchedule>>(`${PLATFORM_API}/backups/schedule`);
  }

  saveBackupSchedule(body: SaveBackupSchedule): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/backups/schedule`, body);
  }

  companyBackups(companyId: number): Observable<ApiResult<CompanyBackups>> {
    return this.http.get<ApiResult<CompanyBackups>>(`${PLATFORM_API}/backups/companies/${companyId}`);
  }

  backUpNow(companyId: number): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/backups/companies/${companyId}/now`, {});
  }

  restoreBackup(companyId: number, tenantBackupId: number): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/backups/companies/${companyId}/restore`, { tenantBackupId });
  }

  swapRestore(restoreId: number, confirmCode: string): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/backups/restores/${restoreId}/swap`, { confirmCode });
  }

  discardRestore(restoreId: number): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/backups/restores/${restoreId}/discard`, {});
  }

  // ── Support tickets (Phase 7, MainDB 54; support.tickets) ──

  supportQueue(q: { status: string; assigned: string; search: string; companyId?: number | null }): Observable<ApiResult<SupportQueue>> {
    const params: Record<string, string> = { status: q.status, assigned: q.assigned, search: q.search };
    if (q.companyId) params['companyId'] = String(q.companyId);
    return this.http.get<ApiResult<SupportQueue>>(`${PLATFORM_API}/support`, { params });
  }

  supportUnread(): Observable<ApiResult<{ unread: number }>> {
    return this.http.get<ApiResult<{ unread: number }>>(`${PLATFORM_API}/support/unread`);
  }

  supportAssignees(): Observable<ApiResult<SupportAssignee[]>> {
    return this.http.get<ApiResult<SupportAssignee[]>>(`${PLATFORM_API}/support/assignees`);
  }

  supportTicket(ticketId: number): Observable<ApiResult<SupportTicketDetail>> {
    return this.http.get<ApiResult<SupportTicketDetail>>(`${PLATFORM_API}/support/${ticketId}`);
  }

  supportReply(ticketId: number, body: string, isInternal: boolean, status: string, files: File[]): Observable<ApiResult<number>> {
    const form = new FormData();
    form.append('body', body);
    form.append('isInternal', String(isInternal));
    form.append('status', status);
    files.forEach(x => form.append('files', x, x.name));
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/support/${ticketId}/reply`, form);
  }

  supportUpdate(ticketId: number, body: { status: string; priority: string; assignedTo: number | null }): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/support/${ticketId}`, body);
  }

  /** The ticket's timeline, newest first (MainDB 76). */
  supportHistory(ticketId: number): Observable<ApiResult<SupportHistoryItem[]>> {
    return this.http.get<ApiResult<SupportHistoryItem[]>>(`${PLATFORM_API}/support/${ticketId}/history`);
  }

  /** Hand the ticket to a person (null = back to the queue) with an optional note for them. */
  supportAssign(ticketId: number, body: { assignedTo: number | null; note: string | null }): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/support/${ticketId}/assign`, body);
  }

  /** This platform user's latest support notifications and how many are unread (MainDB 77). */
  notifications(): Observable<ApiResult<PlatformNotificationList>> {
    return this.http.get<ApiResult<PlatformNotificationList>>(`${PLATFORM_API}/notifications`);
  }

  /** One notification read, or all of them without an id; answers the unread count left. */
  notificationsRead(id?: number): Observable<ApiResult<number>> {
    const params: Record<string, string> = id ? { id: String(id) } : {};
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/notifications/read`, null, { params });
  }

  // ── Tickets written down for a client, call backs (MainDB 78) ──

  supportClients(search: string): Observable<ApiResult<SupportClient[]>> {
    return this.http.get<ApiResult<SupportClient[]>>(`${PLATFORM_API}/support/clients`, { params: { search } });
  }

  supportClientPeople(companyId: number): Observable<ApiResult<SupportClientPerson[]>> {
    return this.http.get<ApiResult<SupportClientPerson[]>>(`${PLATFORM_API}/support/clients/${companyId}/people`);
  }

  supportClientProducts(companyId: number): Observable<ApiResult<SupportClientProduct[]>> {
    return this.http.get<ApiResult<SupportClientProduct[]>>(`${PLATFORM_API}/support/clients/${companyId}/products`);
  }

  supportCreateForClient(t: SupportCreateForClient, files: File[]): Observable<ApiResult<number>> {
    const form = new FormData();
    form.append('companyId', String(t.companyId));
    form.append('userId', String(t.userId));
    form.append('moduleId', String(t.moduleId));
    form.append('subject', t.subject);
    form.append('body', t.body);
    form.append('channel', t.channel);
    form.append('priority', t.priority);
    if (t.assignedTo) form.append('assignedTo', String(t.assignedTo));
    files.forEach(x => form.append('files', x, x.name));
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/support`, form);
  }

  /** The call back is made: what was agreed goes to the client as a reply. */
  supportLogCall(ticketId: number, body: { body: string; status: 'Resolved' | 'WaitingOnCustomer' }): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/support/${ticketId}/call`, body);
  }

  // ── Onboarding (Phase 7, MainDB 56) ──

  onboardingTrials(partnerId: number | null): Observable<ApiResult<OnboardingTrialRow[]>> {
    const params: Record<string, string> = partnerId ? { partnerId: String(partnerId) } : {};
    return this.http.get<ApiResult<OnboardingTrialRow[]>>(`${PLATFORM_API}/onboarding/trials`, { params });
  }

  // ── The tenant's database (tenant page) ──

  tenantDatabases(companyId: number): Observable<ApiResult<PlatformProject[]>> {
    return this.http.get<ApiResult<PlatformProject[]>>(`${PLATFORM_API}/admin/projects`, { params: { companyId: String(companyId) } });
  }

  testTenantDatabase(form: PlatformProject): Observable<ApiResult<ConnectionTestResult>> {
    return this.http.post<ApiResult<ConnectionTestResult>>(`${PLATFORM_API}/admin/projects/test-connection`, form);
  }

  /** tenants.database and the e-mailed code. */
  saveTenantDatabase(form: PlatformProject): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/admin/projects/save`, form);
  }

  // ── Support access (Phase 7, MainDB 55) ──

  supportAccess(companyId: number): Observable<ApiResult<SupportAccessView>> {
    return this.http.get<ApiResult<SupportAccessView>>(`${PLATFORM_API}/support-access/${companyId}`);
  }

  /** A one-time code for a support tab (tenants.support and the e-mailed code). */
  openSupportAccess(companyId: number): Observable<ApiResult<string>> {
    return this.http.post<ApiResult<string>>(`${PLATFORM_API}/support-access/${companyId}/open`, {});
  }

  /** Opens a tenant without its consent (MainDB 86: tenants.support.override, the e-mailed code): a one-time code for the tab. */
  overrideSupportAccess(companyId: number, req: SupportAccessOverrideRequest): Observable<ApiResult<string>> {
    return this.http.post<ApiResult<string>>(`${PLATFORM_API}/support-access/${companyId}/override`, req);
  }

  supportFile(fileId: number): Observable<Blob> {
    return this.http.get(`${PLATFORM_API}/support/files/${fileId}`, { responseType: 'blob' });
  }
}

function filterParams(filter: DashboardFilter): HttpParams {
  let params = new HttpParams();
  for (const key of ['partnerId', 'moduleId', 'planId'] as const) {
    if (filter[key]) params = params.set(key, String(filter[key]));
  }
  return params;
}

// ── Operations and billing (MainDB 48) ───────────────────────────────

export type DashboardTile = 'ActiveTenants' | 'TrialsEnding' | 'InGrace' | 'DroppedToFree' | 'DueThisMonth' | 'Unassigned'
  | 'Suspended' | 'ProvisionFailed' | 'UpgradeRequests'
  | 'Expiring30' | 'NewThisMonth' | 'TrialsRunning';

// ── Overview dashboard (MainDB 69) ──
export interface PlatformOverview {
  today: string;
  tenants: OverviewTenants | null;
  money: OverviewMoney | null;
  support: OverviewSupport | null;
}
export interface OverviewTenants {
  activeTenants: number; newThisMonth: number; trialsRunning: number; trialsEnding: number; inGrace: number; expiring30: number;
  upgradeRequests: number; provisionFailed: number; suspended: number; atRisk: number; activeUsers7: number; activeUsersBefore7: number;
  newByMonth: { month: string; tenants: number }[];
  byState: { state: 'Paid' | 'Trial' | 'Grace' | 'Free' | 'Suspended'; tenants: number }[];
  byModule: { moduleName: string; subscriptions: number }[];
  endingSoon: { companyId: number; companyName: string; moduleName: string; planName: string; state: string; endsOn: string | null; graceEndsOn: string | null }[];
}
export interface OverviewMoney { receivedThisMonth: number; receivedLastMonth: number; byMonth: { month: string; amount: number }[]; }
export interface OverviewSupport {
  new: number; urgentNew: number; unassigned: number; open: number; opened7: number; openedBefore7: number;
  byWeek: { weekStart: string; opened: number; resolved: number }[];
  latest: { ticketId: number; ticketNo: string; subject: string; status: string; priority: 'Normal' | 'High' | 'Urgent';
    companyId: number; companyName: string; assignedToName: string | null; createdAt: string; platformUnread: boolean }[];
}

export interface DashboardFilter { partnerId: number | null; moduleId: number | null; planId: number | null; }

export interface DashboardTiles {
  activeTenants: number; trialsEnding: number; inGrace: number; droppedToFree: number; dueThisMonth: number;
  unassigned: number; suspended: number; provisionFailed: number; upgradeRequests: number; receivedThisMonth: number; today: string;
}

export interface DashboardRow {
  companyId: number; companyName: string; companyCode: string; partnerName: string; moduleName: string | null; planName: string | null;
  state: string; endsOn: string | null; detail: string | null;
}

export type UpgradeStatus = 'Open' | 'Done' | 'Declined';

export interface UpgradeRequest {
  upgradeRequestId: number; companyId: number; companyName: string; companyCode: string; partnerName: string;
  kind: 'Plan' | 'Users'; moduleId: number | null; moduleName: string | null; wantedPlanId: number | null; wantedPlanName: string | null;
  wantedUsers: number | null; note: string | null; requestedAt: string; requestedByName: string | null; requestedByEmail: string | null;
  status: UpgradeStatus; closedAt: string | null; closeNote: string | null;
  /** What was chosen at sign-up: the billing cycle and its price before GST (MainDB 84). */
  billingCycle?: string | null; price?: number | null; gstPercent?: number | null;
  /** Tenant = asked in the app, SignUp = chosen while creating the business. */
  source?: 'Tenant' | 'SignUp' | 'Platform'; requestedByMobile?: string | null;
  /** The payment link of the request (MainDB 85). */
  linkId?: number | null; linkState?: 'Waiting' | 'Paid' | 'Expired' | null; linkSentAt?: string | null; linkOpenedAt?: string | null; linkExpiresAt?: string | null;
  /** End of the running trial of the application, while the request is open. */
  trialEndsOn?: string | null;
}

export interface TenantOperations {
  billing: {
    companyId: number; status: string; isActive: boolean; suspendReason: string | null; suspendedAt: string | null;
    billingName: string; billingGstin: string | null; billingStateCode: string | null; billingAddress: string | null;
  };
  statusHistory: { createdAt: string; oldStatus: string; newStatus: string; reason: string; byName: string | null }[];
  upgradeRequests: UpgradeRequest[];
}

export interface ExtendSubscription { subscriptionId: number; newEndsOn: string; reason: string; rowVer: string; }

export type PaymentMode = 'Cash' | 'BankTransfer' | 'UPI' | 'Cheque' | 'Card' | 'Other';
export const PAYMENT_MODES: { key: PaymentMode; label: string }[] = [
  { key: 'BankTransfer', label: 'Bank transfer' }, { key: 'UPI', label: 'UPI' }, { key: 'Cash', label: 'Cash' },
  { key: 'Cheque', label: 'Cheque' }, { key: 'Card', label: 'Card' }, { key: 'Other', label: 'Other' },
];

export interface PaymentLine {
  kind: 'Plan' | 'Users'; moduleId: number | null; planId: number | null; users: number | null;
  billingCycle: BillingCycle; periods: number; fromDate: string; toDate: string; description: string;
  taxable: number; gstPercent: number;
}

export interface RecordPayment {
  requestKey: string; companyId: number; mode: PaymentMode; reference: string; paidOn: string; notes: string;
  buyerName: string; buyerGstin: string; buyerStateCode: string; buyerAddress: string; upgradeRequestId: number | null;
  lines: PaymentLine[];
}

export interface RecordPaymentResult { paymentId: number; invoiceId: number; invoiceNo: string; repeated: boolean; }

export interface InvoiceQuery {
  companyId?: number | null; partnerId?: number | null; from?: string | null; to?: string | null; search?: string | null;
  afterId?: number | null; take?: number;
}

export interface InvoiceRow {
  invoiceId: number; invoiceNo: string; invoiceDate: string; companyId: number; companyName: string; companyCode: string;
  partnerName: string; buyerName: string; taxable: number; gst: number; total: number; paymentId: number; mode: PaymentMode;
  reference: string | null; paidOn: string; recordedByName: string | null;
}

export interface InvoiceLine {
  lineNum: number; description: string; sacCode: string; quantity: number; taxable: number; gstPercent: number;
  cgst: number; sgst: number; igst: number; total: number;
}

export interface Invoice {
  invoiceId: number; invoiceNo: string; invoiceDate: string; companyId: number; companyCode: string;
  sellerName: string; sellerGstin: string; sellerStateCode: string; sellerAddress: string; sellerEmail: string | null; sellerPhone: string | null;
  buyerName: string; buyerGstin: string | null; buyerStateCode: string; buyerAddress: string | null; isInterState: boolean;
  taxable: number; cgst: number; sgst: number; igst: number; total: number; mode: PaymentMode; reference: string | null; paidOn: string;
  lines: InvoiceLine[];
}

export interface BillingProfile {
  sellerName: string; sellerGstin: string; sellerStateCode: string; sellerAddress: string; sellerEmail: string | null;
  sellerPhone: string | null; sacCode: string; invoicePrefix: string; updatedAt?: string | null; rowVer: string;
}

// ── Plans and prices (MainDB 46) ─────────────────────────────────────

export type BillingCycle = 'Monthly' | 'Quarterly' | 'HalfYearly' | 'Yearly';
export const BILLING_CYCLES: { key: BillingCycle; label: string }[] = [
  { key: 'Monthly', label: 'Monthly' },
  { key: 'Quarterly', label: 'Quarterly' },
  { key: 'HalfYearly', label: 'Half-yearly' },
  { key: 'Yearly', label: 'Yearly' },
];

export interface CatalogueProduct {
  moduleId: number; moduleKey: string; moduleName: string; icon: string;
  isReleased: boolean; isActive: boolean; sortOrder: number;
}

export interface CataloguePlan {
  planId: number; moduleId: number; planCode: string; planName: string; sortOrder: number; description: string;
  isFree: boolean; isDefaultTrial: boolean; trialDays: number; graceDays: number; includedUsers?: number;
  showAds: boolean; isPublic: boolean; isActive: boolean; rowVer: string;
  /** 1 Basic to 4 Enterprise: the screens and features the plan opens. */
  tierId: number;
  /** A company has had the plan: Remove switches it off instead of deleting it. */
  inUse?: boolean;
}

/** The four tiers a plan and a menu can have. */
export interface CatalogueTier { tierId: number; tierKey: string; tierName: string; sortOrder: number; }

export const DEFAULT_TIERS: CatalogueTier[] = [
  { tierId: 1, tierKey: 'BASIC', tierName: 'Basic', sortOrder: 1 },
  { tierId: 2, tierKey: 'STANDARD', tierName: 'Standard', sortOrder: 2 },
  { tierId: 3, tierKey: 'PROFESSIONAL', tierName: 'Professional', sortOrder: 3 },
  { tierId: 4, tierKey: 'ENTERPRISE', tierName: 'Enterprise', sortOrder: 4 },
];

/** The answer of a give-to-existing-subscribers preview or run. */
export interface GrantCount { companies: number; }

/** The price of an extra branch (one row per cycle and start date). */
export interface BranchPriceRow {
  branchLicensePriceId?: number; billingCycle: BillingCycle; price: number; gstPercent: number;
  effectiveFrom: string; effectiveTo: string | null; isCurrent: boolean;
}

/** A plan price or a user license price, with its dates (history included). */
export interface PriceRow {
  planPriceId?: number; userLicensePriceId?: number; planId?: number;
  billingCycle: BillingCycle; price: number; gstPercent: number;
  effectiveFrom: string; effectiveTo: string | null; isCurrent: boolean;
}

export interface CatalogueFeature {
  moduleId: number; featureKey: string; name: string; valueType: 'Flag' | 'Limit';
  description: string; sortOrder: number; isActive: boolean;
}

export interface CataloguePage {
  products: CatalogueProduct[];
  plans: CataloguePlan[];
  prices: PriceRow[];
  features: CatalogueFeature[];
  planFeatures: { planId: number; featureKey: string; value: number }[];
  tiers?: CatalogueTier[];
  branchPrices?: BranchPriceRow[];
}

export interface SavePlan {
  planId: number; moduleId: number; planCode: string; planName: string; sortOrder: number; description: string;
  isFree: boolean; isDefaultTrial: boolean; trialDays: number; graceDays: number; includedUsers?: number;
  showAds: boolean; isPublic: boolean; isActive: boolean; rowVer: string | null; tierId: number;
  features: { featureKey: string; value: number }[];
}

/** price null ends the cycle's price from effectiveFrom. planId 0 for the user license price. */
export interface SetPrice {
  planId: number; billingCycle: BillingCycle; price: number | null; gstPercent: number; effectiveFrom: string;
}

export interface SaveFeature {
  moduleId: number; featureKey: string; name: string; valueType: 'Flag' | 'Limit';
  description: string; sortOrder: number; isActive: boolean;
}

// ── Features ticked against the tiers (MainDB 67) ────────────────────

export interface FeatureTierApp {
  moduleId: number; moduleKey: string; moduleName: string; isReleased: boolean; isActive: boolean; sortOrder: number; featureCount: number;
}

/** Flag: 1 = on; Limit: a number, -1 = no limit. No row (or null) = off / 0. */
export interface FeatureTierValue { moduleId?: number; featureKey: string; tierId: number; value: number | null; }

export interface FeatureTiersPage {
  applications: FeatureTierApp[];
  features: CatalogueFeature[];
  values: FeatureTierValue[];
  tiers: CatalogueTier[];
}

/** moduleId 0 = the platform features. */
export interface SaveFeatureTiers { moduleId: number; values: FeatureTierValue[]; }

/** A feature in one, several or no application (moduleIds empty = a platform feature). tiers: null keeps the values it has. */
export interface SaveSharedFeature {
  featureKey: string; name: string; valueType: 'Flag' | 'Limit'; description: string; sortOrder: number; isActive: boolean;
  moduleIds: number[]; tiers: { tierId: number; value: number | null }[] | null;
}

// ── Sales partners ───────────────────────────────────────────────────

export interface SalesPartner {
  partnerId: number; partnerCode: string; partnerName: string; contactPerson: string; mobile: string; email: string;
  gstin: string; address: string; city: string; state: string; referralCode: string;
  isSystem: boolean; isActive: boolean; companyCount: number; rowVer: string;
}

export interface SaveSalesPartner {
  partnerId: number; partnerCode: string; partnerName: string; contactPerson: string; mobile: string; email: string;
  gstin: string; address: string; city: string; state: string; isActive: boolean; rowVer: string | null;
}

// ── Tenants and subscriptions (MainDB 47) ────────────────────────────

export type BillingState = 'Unassigned' | 'Managed';
export type SubscriptionState = 'Trial' | 'Active' | 'Grace' | 'Free' | 'Cancelled';
export type SubscriptionMode = 'Trial' | 'Paid' | 'Free';

export interface TenantQuery {
  search?: string; billingState?: BillingState | ''; partnerId?: number | null; afterId?: number | null; take?: number;
}

export interface TenantRow {
  companyId: number; companyName: string; companyCode: string; city: string; isActive: boolean; provisionStatus: string;
  status: string; billingState: BillingState; createdAt: string; partnerId: number; partnerName: string;
  usedUsers: number; licensedUsers: number | null; plans: string; nextEndsOn: string | null;
}

export interface TenantCounts { allTenants: number; managed: number; unassigned: number; }

export interface TenantSummary {
  companyId: number; companyName: string; companyCode: string; tenantKey: string; city: string; phoneNumber: string;
  isActive: boolean; provisionStatus: string; provisionError: string; status: string; billingState: BillingState;
  entitlementVersion: number; createdAt: string; partnerId: number; partnerName: string; partnerCode: string;
  usedUsers: number; licensedUsers: number | null; purchasedUsers: number; purchasedBranches?: number; licensesValidUntil: string | null;
  licenseRowVer: string; enforced: boolean;
  /** MainDB 75: the first branch (null until the branches were read once), the active branches, the users given free for them. */
  headOfficeLocationId?: number | null; activeBranches?: number | null; freeBranchUsers?: number;
}

export interface TenantSubscription {
  subscriptionId: number; moduleId: number; moduleName: string; planId: number; planName: string; planCode: string;
  isFree: boolean; includedUsers: number; state: SubscriptionState; billingCycle: string; startDate: string;
  trialEndsOn: string | null; periodEndsOn: string | null; graceEndsOn: string | null; rowVer: string;
  /** The branch of the plan; null = the Head Office (MainDB 75). */
  locationId?: number | null;
}

export interface TenantTimelineRow {
  at: string; kind: 'Subscription' | 'License'; moduleName: string; eventType: string; oldPlanName: string; newPlanName: string;
  oldState: string; newState: string; oldEndsOn: string | null; newEndsOn: string | null; oldUsers: number | null;
  newUsers: number | null; reason: string; byName: string;
}

/** A branch of a tenant (in its company database). */
export interface TenantBranch {
  locationId: number; locationName: string; locationCode: string; address: string; city: string; isActive: boolean;
}

/** Applications per branch (MainDB 72): a branch with no rules uses every application. */
export interface BranchApplications {
  applications: { moduleId: number; moduleKey: string; moduleName: string; planName: string; tierName: string }[];
  rules: { locationId: number; moduleId: number; moduleKey: string; moduleName: string }[];
}

/** The tenant page's full details (MainDB 71). */
export interface TenantProfile {
  company: TenantProfileCompany;
  members: TenantProfileMember[];
  /** Server, login and options were sent (tenants.database). */
  databaseDetail: boolean;
}

export interface TenantProfileCompany {
  companyId: number; address: string; city: string; phoneNumber: string; firstBranchName: string;
  billingName: string; billingGstin: string; billingStateCode: string; billingAddress: string;
  createdAt: string; createdByName: string; createdByEmail: string; lastActivityAt: string | null;
  serverName: string; databaseName: string; dbUser: string; hasPassword: boolean; extraOptions: string;
  isTestDatabase: boolean; provisionStatus: string; provisionStartedAt: string | null; maintenanceReadOnly: boolean;
  dbServerId: number; dbServerName: string; dbServerIsDefault: boolean; dbServerIsActive: boolean; tenantsOnServer: number;
}

export interface TenantProfileMember {
  userId: number; fullName: string; email: string; mobileNumber: string; individualId: string; roleInCompany: string;
  isCreator: boolean; isActive: boolean; assignedAt: string | null; lastActiveAt: string | null;
  /** Comma separated. */
  applications: string;
}

export interface TenantDetail {
  company: TenantSummary;
  subscriptions: TenantSubscription[];
  partnerHistory: { changedAt: string; oldPartnerName: string; newPartnerName: string; reason: string; changedByName: string }[];
  timeline: TenantTimelineRow[];
  flags: { flagKey: string; name: string; isOn: boolean; defaultOn: boolean; setAt: string }[];
  invites: { inviteId: number; email: string; fullName: string; createdAt: string; expiresAt: string; usedAt: string | null; inviteState: string }[];
}

export interface TenantOptions {
  products: CatalogueProduct[];
  plans: CataloguePlan[];
  partners: SalesPartner[];
  servers: { dbServerId: number; serverName: string; isDefault: boolean; isActive: boolean }[];
  /** Plan prices with their dates, and the price of an extra user (the payment form fills its amounts from them). */
  prices: PriceRow[];
  licensePrices: PriceRow[];
}

export interface SetSubscription {
  moduleId: number; planId: number; mode: SubscriptionMode; billingCycle: BillingCycle | null;
  endsOn: string | null; reason: string; rowVer: string | null;
  /** The branch the plan is for; null = the Head Office (MainDB 75). */
  locationId?: number | null;
}

/** Put a tenant without plans on plans in one save (MainDB 74). */
export interface PutOnPlans { plans: SetSubscription[]; switchOff: number[]; reason: string; }

export interface SetLicenses { purchasedUsers: number; purchasedBranches: number | null; validUntil: string | null; reason: string; rowVer: string | null; }

export interface CreateTenantProduct {
  moduleId: number; planId: number; mode: SubscriptionMode; billingCycle: BillingCycle | null; endsOn: string | null;
}

export interface CreateTenant {
  requestKey: string; companyName: string; companyCode: string; address: string; city: string; phoneNumber: string;
  firstBranchName: string; partnerId: number; ownerEmail: string; ownerMobile: string; ownerName: string;
  products: CreateTenantProduct[]; purchasedUsers: number; licenseValidUntil: string | null; dbServerId: number | null;
  /** How the paid plans are paid (MainDB 85). */
  payment?: CreateTenantPayment | null;
}

export interface CreateTenantPayment {
  way: 'None' | 'Received' | 'Link'; requestKey: string; mode: PaymentMode; paidOn: string | null; reference: string;
  buyer: { name: string; gstin: string; stateCode: string; address: string }; email: string;
}

export interface CreateTenantResult {
  companyId: number; repeated: boolean; ownerIsAdmin: boolean; inviteSent: boolean; inviteProblem: string;
  inviteLink?: string; invoiceId?: number | null; invoiceNo?: string; paymentLink?: string; paymentLinkSent?: boolean; paymentProblem?: string;
}

// ── Online payments and payment links (MainDB 85) ────────────────────

export interface PaymentReady { seller: boolean; sellerStateCode: string; links: boolean; }

export interface PaymentLinkItem {
  moduleId: number; moduleName: string; planId: number; planName: string; billingCycle: BillingCycle; price: number; gstPercent: number;
  freeUntil: string | null; paidFrom: string | null; paidUntil: string | null;
}
export interface PaymentLinkForm {
  companyName: string; email: string; sellerStateCode: string; buyerStateCode: string; problem: string;
  rows: { moduleId: number; planId: number; moduleName: string; planName: string; chosen: BillingCycle; cycles: PaymentLinkItem[] }[];
}
export interface SendPaymentLink { companyId: number; email: string; items: { moduleId: number; planId: number; billingCycle: BillingCycle }[]; }
export interface PaymentLinkResult { linkId: number; url: string; expiresAt: string; sent: boolean; problem: string; }

export type OnlinePaymentTab = 'All' | 'NeedsYou' | 'Paid' | 'NotFinished';
export interface OnlinePaymentRow {
  at: string; companyId: number; companyName: string; companyCode: string; source: 'SignUp' | 'Tenant' | 'Link'; gatewayPaymentId: string | null;
  method: string | null; amount: number; isTest: boolean; state: 'Open' | 'Received' | 'Paid' | 'Twice' | 'Refunded' | 'Test';
  problem: string | null; invoiceId: number | null; invoiceNo: string | null;
}
export interface OnlinePaymentPage {
  rows: OnlinePaymentRow[]; counts: { all: number; needsYou: number; paid: number; notFinished: number }; mode: 'Off' | 'Test' | 'Live';
}

export interface FeatureFlag {
  flagKey: string; name: string; description: string; defaultOn: boolean; isActive: boolean; createdAt: string;
  companiesOn: number; companiesOff: number; rowVer: string;
}

export interface FeatureFlagsPage {
  flags: FeatureFlag[];
  companies: { flagKey: string; companyId: number; companyName: string; isOn: boolean; setAt: string }[];
}

export interface SaveFeatureFlag {
  flagKey: string; name: string; description: string; defaultOn: boolean; isActive: boolean; isNew: boolean; rowVer: string | null;
}

/** The message of a failed call: the API's own text when it sent one. */
// ── Company database scripts (MainDB 49) ─────────────────────────────

export type DbScriptStatus = 'Draft' | 'Published' | 'Retired';
export type DbScriptRunStatus = 'Queued' | 'Running' | 'Done' | 'Stopped';
export type DbScriptTargetStatus = 'Queued' | 'Running' | 'Succeeded' | 'Failed' | 'Skipped';

export interface DbScriptRow {
  scriptId: number; scriptKey: string; title: string; status: DbScriptStatus; source: 'File' | 'Console'; runOrder: number;
  checksum: string; createdAt: string; updatedAt: string | null; publishedAt: string | null; retiredAt: string | null;
  appliedCount: number; pendingCount: number; tested: boolean; lastRunAt: string | null; lastRunStatus: DbScriptRunStatus | null;
  /** A run of it is queued or running. */
  running?: boolean;
}

export interface DbScriptRunRow {
  runId: number; mode: 'Test' | 'Selected' | 'AllPending'; status: DbScriptRunStatus; checksum: string; stopOnFailure: boolean;
  requestedAt: string; requestedByName: string | null; startedAt: string | null; finishedAt: string | null;
  succeeded: number; failed: number; skipped: number; total: number;
}

export interface DbScriptDetail {
  scriptId: number; scriptKey: string; title: string; description: string | null; body: string; checksum: string;
  status: DbScriptStatus; source: 'File' | 'Console'; runOrder: number;
  createdAt: string; createdByName: string | null; updatedAt: string | null; updatedByName: string | null;
  publishedAt: string | null; publishedByName: string | null; retiredAt: string | null; retiredByName: string | null;
  retireReason: string | null; hasRun: boolean; tested: boolean; rowVer: string; fileChanged: boolean; runs: DbScriptRunRow[];
}

export interface SaveDbScript {
  scriptId: number; scriptKey: string; title: string; description: string | null; body: string; runOrder: number; rowVer: string | null;
}

export interface ShippedDbScript {
  scriptKey: string; number: number; title: string; checksum: string; state: 'New' | 'Imported' | 'Changed'; baseline: boolean; problem: string | null;
}

export interface ImportDbScriptsResult { imported: number; messages: string[]; }

export interface DbScriptTargetQuery {
  partnerId?: number | null; moduleId?: number | null; planId?: number | null; search?: string; onlyPending?: boolean; onlyTest?: boolean;
}

export interface DbScriptTarget {
  companyId: number; companyName: string; companyCode: string; partnerName: string | null; isTestDatabase: boolean; status: string | null;
  applied: boolean; appliedAt: string | null; via: string | null; otherVersion: boolean;
  lastStatus: DbScriptTargetStatus | null; lastMessage: string | null; lastAt: string | null;
}

export interface CreateDbScriptRun { mode: 'Selected' | 'AllPending'; companyIds: number[] | null; stopOnFailure: boolean; }
export interface DbScriptRunStarted { runId: number; targets: number; }

export interface DbScriptRunTargetRow {
  runTargetId: number; companyId: number; companyName: string; companyCode: string; isTestDatabase: boolean;
  status: DbScriptTargetStatus; startedAt: string | null; finishedAt: string | null; durationMs: number | null; message: string | null;
}

export interface DbScriptRunDetail {
  runId: number; scriptId: number; scriptKey: string; title: string; scriptStatus: DbScriptStatus; checksum: string; currentVersion: boolean;
  mode: 'Test' | 'Selected' | 'AllPending'; status: DbScriptRunStatus; stopOnFailure: boolean; stopRequested: boolean;
  requestedAt: string; requestedByName: string | null; startedAt: string | null; finishedAt: string | null;
  total: number; succeeded: number; failed: number; skipped: number; waiting: number; targets: DbScriptRunTargetRow[];
}

export function apiMessage(err: unknown, fallback: string): string {
  const e = err as { error?: { message?: string }; status?: number };
  if (e?.error?.message) return e.error.message;
  if (e?.status === 0) return 'The server cannot be reached. Check the connection and try again.';
  if (e?.status === 429) return 'Too many attempts. Wait a minute and try again.';
  return fallback;
}

/** A 403 that asks for the step-up code. */
export function needsStepUp(err: unknown): boolean {
  const e = err as { status?: number; error?: { code?: string } };
  return e?.status === 403 && e?.error?.code === 'STEP_UP';
}

// ── Phase 6: tenant delete, backups, broadcasts, maintenance and ads ──

export interface TenantBackupRow {
  tenantBackupId: number; companyId: number; companyName: string | null; companyCode: string | null; serverName: string; databaseName: string;
  filePath: string; sizeBytes: number | null; reason: string; startedAt: string; finishedAt: string; verified: boolean;
  removedAt: string | null; removeNote: string | null;
  /** The copy on Google Drive (MainDB 82). */
  driveFileId?: string | null; driveCopiedAt?: string | null; driveError?: string | null; driveRemovedAt?: string | null;
}

export type TenantDeleteStep = 'Queued' | 'Backup' | 'Verify' | 'Drop' | 'Done';

export interface TenantDeleteInfo {
  companyId: number; companyName: string; companyCode: string; status: string; provisionStatus: string | null; databaseName: string | null;
  dbServerId: number | null; serverName: string | null; serverActive: boolean; backupFolder: string | null; activeUsers: number; invoices: number;
  deleteRequestedAt: string | null; deleteRequestedByName: string | null; deleteReason: string | null; deleteStep: TenantDeleteStep | null;
  deleteError: string | null; deletedAt: string | null; deleteStarted: boolean;
  /** Why the console cannot delete it; null = it can. */
  blocked: string | null;
  /** Whether its database is on its server, as the server answered (null = could not ask). Missing before MainDB 58. */
  databaseOnServer?: boolean | null;
  /** Its database is surely not on its server: Remove (no backup, nothing dropped) instead of Delete. */
  canRemove?: boolean;
  backups: TenantBackupRow[];
}

export type BroadcastSeverity = 'Info' | 'Warning' | 'Critical';
export type BroadcastTarget = 'All' | 'Companies' | 'Product' | 'Plan' | 'Partner';
export type BroadcastState = 'Draft' | 'Scheduled' | 'Live' | 'Expired' | 'Withdrawn';

export interface BroadcastRow {
  broadcastId: number; title: string; severity: BroadcastSeverity; target: BroadcastTarget; targetId: number | null; adminsOnly: boolean;
  showAsBanner: boolean; startsAt: string; expiresAt: string | null; status: 'Draft' | 'Published' | 'Withdrawn'; state: BroadcastState;
  createdAt: string; createdByName: string | null; publishedAt: string | null; readCount: number;
}

export interface BroadcastCompany { companyId: number; companyName: string; companyCode: string; }

export interface BroadcastDetail {
  broadcastId: number; title: string; body: string; link: string; severity: BroadcastSeverity; target: BroadcastTarget; targetId: number | null;
  adminsOnly: boolean; showAsBanner: boolean; startsAt: string; expiresAt: string | null; status: 'Draft' | 'Published' | 'Withdrawn';
  createdAt: string; createdByName: string | null; publishedAt: string | null; publishedByName: string | null;
  withdrawnAt: string | null; withdrawnByName: string | null; audience: number; readCount: number; rowVer: string;
  companies: BroadcastCompany[];
}

export interface SaveBroadcast {
  broadcastId: number; title: string; body: string; link: string; severity: BroadcastSeverity; target: BroadcastTarget; targetId: number | null;
  adminsOnly: boolean; showAsBanner: boolean; startsAt: string; expiresAt: string | null; companyIds: number[] | null; rowVer: string | null;
}

export type MaintenanceMode = 'Off' | 'ReadOnly';
export type MaintenanceScope = 'All' | 'Selected';

export interface MaintenanceInfo {
  mode: MaintenanceMode; scope: MaintenanceScope; message: string; backupFolder: string; retentionDays: number; updatedAt: string | null;
  companies: BroadcastCompany[];
}

export interface AdPlanRow { planId: number; planName: string; moduleName: string; tenants: number; }
export interface AdsInfo { frameUrl: string; allowedOrigin: string; plans: AdPlanRow[]; }

// ── Phase 7: errors, slow requests and alerts ──

export interface ApiErrorSummary {
  days: number;
  totals: { errors: number; slow: number; tenants: number; lastAt: string | null };
  tenants: { companyId: number | null; companyName: string; companyCode: string | null; errors: number; slow: number; lastAt: string }[];
  endpoints: { method: string; endpoint: string; errors: number; slow: number; avgMs: number; maxMs: number; lastAt: string }[];
  buckets: { bucket: string; errors: number; slow: number }[];
}

export interface ApiErrorRow {
  errorId: number; at: string; kind: 'Error' | 'Slow'; statusCode: number; method: string; path: string; endpoint: string;
  companyId: number | null; companyName: string | null; companyCode: string | null; userId: number | null; platformUserId: number | null;
  correlationId: string; durationMs: number; errorType: string | null; message: string | null;
}

export interface ApiErrorQuery {
  days: 1 | 7 | 30; kind?: 'Error' | 'Slow' | ''; companyId?: number | null; endpoint?: string; search?: string; beforeId?: number | null; take?: number;
}

export interface PlatformAlert {
  alertId: number; alertKey: string; kind: string; severity: 'Warning' | 'Critical'; title: string; body: string; link: string;
  companyId: number | null; companyName: string | null; raisedAt: string; lastSeenAt: string; occurrences: number;
  resolvedAt: string | null; resolveNote: string | null; resolvedByName: string | null; isRead: boolean;
}

export interface AlertCount { unread: number; critical: number | null; }

// ── Tenant health and usage (MainDB 52) ──────────────────────────────

export type TenantRisk = 'NoActivity' | 'Falling';

export interface TenantHealthRow {
  companyId: number; companyName: string; companyCode: string | null; city: string | null; status: string | null;
  billingState: string | null; createdAt: string | null; lastActivityAt: string | null; partnerName: string | null;
  activeUsers7: number; sessions7: number; sessionsBefore7: number; newRecords30: number; dbSizeMb: number | null;
  trialEndsOn: string | null; risk: TenantRisk | null;
}

export interface TenantUsageDay {
  usageDate: string; activeUsers: number; sessions: number; requests: number;
  newComplaints: number | null; newSalesOrders: number | null; newLeads: number | null; dbSizeMb: number | null;
  /** False for today and a night not collected yet: the counts are not known. */
  collected: boolean;
}

export interface TenantUsageUser { userId: number; fullName: string | null; sessions: number; requests: number; lastAt: string; }

export interface TenantUsageDetail {
  companyId: number; companyName: string; companyCode: string | null; lastActivityAt: string | null;
  days: TenantUsageDay[]; users: TenantUsageUser[];
}

// ── Scheduled backups and restore (MainDB 53) ────────────────────────

export interface BackupMissingRow {
  companyId: number; companyName: string; companyCode: string | null; databaseName: string | null; lastGoodAt: string | null; lastError: string | null;
}

export interface SaveBackupSchedule { isOn: boolean; hour: number; copyFolder: string; keepDaily: number; keepWeekly: number; keepMonthly: number; }

export interface BackupSchedule extends SaveBackupSchedule {
  databases: number; backedUp26h: number; lastRunAt: string | null; missing: BackupMissingRow[];
  /** Google Drive (MainDB 82). */
  driveOn?: boolean; onDrive26h?: number; driveFailed?: BackupDriveFailedRow[];
}

export interface BackupDriveFailedRow {
  tenantBackupId: number; companyId: number; companyName: string; companyCode: string | null; finishedAt: string | null;
  driveError: string | null; driveTries: number; lastOnDriveAt: string | null;
}

export interface BackupDriveStatus {
  connected: boolean; accountEmail: string | null; connectedAt: string | null; isOn: boolean; onSince: string | null;
  folderName: string; hasFolder: boolean; keyHint: string | null; keySavedAt: string | null; keySavedByName: string | null;
  usedBytes: number | null; limitBytes: number | null; quotaAt: string | null; driveFiles: number; driveBytes: number;
  lastError: string | null; canConnect: boolean;
}

export interface BackupDriveConnected { accountEmail: string; recoveryKey: string | null; }

export interface CompanyBackupRow {
  tenantBackupId: number; reason: string; tier: 'Daily' | 'Weekly' | 'Monthly' | null; databaseName: string; filePath: string;
  sizeBytes: number | null; startedAt: string; finishedAt: string; verified: boolean; error: string | null;
  copyPath: string | null; copyError: string | null; removedAt: string | null; canRestore: boolean;
  /** The copy on Google Drive (MainDB 82). */
  driveFileId?: string | null; driveError?: string | null; driveRemovedAt?: string | null;
}

export type RestoreStatus = 'Queued' | 'Running' | 'Restored' | 'Failed' | 'Swapped' | 'Discarding' | 'Discarded';

export interface TenantRestoreRow {
  restoreId: number; tenantBackupId: number; backupAt: string; newDatabaseName: string; status: RestoreStatus; error: string | null;
  requestedAt: string; requestedByName: string | null; finishedAt: string | null; swappedAt: string | null; oldDatabaseName: string | null;
  closedAt: string | null;
}

export interface CompanyBackups {
  company: { companyId: number; companyCode: string | null; databaseName: string | null; backupRequestedAt: string | null;
             backingUp: boolean; hasDatabase: boolean; backupFolder: string };
  backups: CompanyBackupRow[];
  restores: TenantRestoreRow[];
}

// ── Phase 7: support tickets ──
export type { SupportTicketDetail, SupportMessage, SupportFileInfo } from '../Services/company-support-service';

export interface SupportQueueRow {
  ticketId: number; ticketNo: string; subject: string; status: 'Open' | 'WaitingOnCustomer' | 'Resolved' | 'Closed';
  priority: 'Normal' | 'High' | 'Urgent'; moduleName: string | null; companyId: number; companyName: string | null; companyCode: string | null;
  raisedByName: string | null; assignedTo: number | null; assignedToName: string | null; createdAt: string; updatedAt: string;
  platformUnread: boolean; lastCustomerAt: string | null;
  kind?: 'Request' | 'Callback'; channel?: string | null; callbackWhen?: string | null; calledAt?: string | null;
}

/** A client to write a ticket down for (MainDB 78). */
export interface SupportClient { companyId: number; companyName: string; companyCode: string | null; city: string | null; people: number; }
export interface SupportClientPerson { userId: number; fullName: string; email: string | null; mobileNumber: string | null; isAdmin: boolean; }
export interface SupportClientProduct { moduleId: number; moduleKey: string; moduleName: string; }
export interface SupportCreateForClient {
  companyId: number; userId: number; moduleId: number; subject: string; body: string;
  channel: 'Phone' | 'Email' | 'WhatsApp' | 'Other'; priority: 'Normal' | 'High' | 'Urgent'; assignedTo: number | null;
}

export interface SupportQueue {
  rows: SupportQueueRow[];
  counts: { open: number; waitingOnCustomer: number; resolved: number; unassigned: number; mine: number };
}

export interface SupportAssignee { platformUserId: number; fullName: string; email?: string | null; role?: string; openTickets?: number; }

/** A support event for one platform user, shown under the headset (MainDB 77). */
export interface PlatformNotification {
  notificationId: number;
  kind: 'NewTicket' | 'CustomerReply' | 'HandedOver' | 'Resolved';
  ticketId: number | null;
  title: string;
  body: string;
  link: string;
  createdAt: string;
  isRead: boolean;
}

export interface PlatformNotificationList { items: PlatformNotification[]; unread: number; }

/** One line of a ticket's history (MainDB 76; Called and the raising's channel in MainDB 78). */
export interface SupportHistoryItem {
  kind: 'Raised' | 'Reply' | 'Note' | 'CustomerReply' | 'Status' | 'Priority' | 'Assigned' | 'Reopened' | 'CustomerClosed' | 'AutoClosed' | 'Called';
  at: string; actorName: string | null; fromValue: string | null; toValue: string | null;
  fromName: string | null; toName: string | null; note: string | null; files: number;
}

// ── Phase 7: onboarding checklist ──
export interface OnboardingTrialRow {
  companyId: number; companyName: string; companyCode: string | null; createdAt: string | null; partnerName: string | null;
  trialEndsOn: string | null; stepsDone: number; logoAndDetails: boolean; hasBranch: boolean; hasUser: boolean;
  hasCatalogue: boolean; hasFirstWork: boolean; checkedAt: string | null; readError: string | null; lastActivityAt: string | null;
}

/** The five steps of a trial's checklist in order, for the dashboard. */
export function onboardingSteps(r: OnboardingTrialRow): { label: string; done: boolean }[] {
  return [
    { label: 'Logo and details', done: r.logoAndDetails },
    { label: 'First branch', done: r.hasBranch },
    { label: 'A colleague invited', done: r.hasUser },
    { label: 'A product or technician', done: r.hasCatalogue },
    { label: 'First job or sales order', done: r.hasFirstWork },
  ];
}

// ── DB maintenance (MainDB 81) ──
export interface DbMaintenanceCompany {
  companyId: number; companyName: string; companyCode: string; partnerName: string | null; isTestDatabase: boolean;
  databaseName: string | null; lastNumber: number | null; lastScriptKey: string | null; behind: number; lastRunAt: string | null; errors: number;
}
export type DbUpdateMode = 'UpTo' | 'Published' | 'WithDrafts';
export interface StartDbUpdate { mode: DbUpdateMode; upToNumber: number | null; companyIds: number[]; }
export interface DbUpdateStarted { updateId: number; scripts: number; runs: number; published: string[]; }
export interface DbUpdateRow {
  updateId: number; mode: DbUpdateMode; upToNumber: number | null; companies: number; requestedAt: string; requestedByName: string | null;
  numbers: string | null; active: number; succeeded: number; failed: number; waiting: number;
}
export interface DbUpdateScript { runId: number; scriptId: number; scriptKey: string; runOrder: number; title: string; status: DbScriptRunStatus; }
export interface DbUpdateCell {
  runId: number; companyId: number; companyName: string; companyCode: string; isTestDatabase: boolean;
  status: DbScriptTargetStatus; message: string | null; durationMs: number | null; finishedAt: string | null;
}
export interface DbUpdateDetail {
  updateId: number; mode: DbUpdateMode; upToNumber: number | null; companies: number; requestedAt: string; requestedByName: string | null;
  active: number; scripts: DbUpdateScript[]; cells: DbUpdateCell[];
}
export interface DbMaintenanceLogQuery { companyId: number | null; status: '' | 'Succeeded' | 'Failed' | 'Skipped'; search: string; page: number; }
export interface DbMaintenanceLogRow {
  runTargetId: number; runId: number; updateId: number | null; mode: string; companyId: number; companyName: string; companyCode: string;
  scriptId: number; scriptKey: string; runOrder: number; status: DbScriptTargetStatus; message: string | null; durationMs: number | null;
  at: string | null; byName: string | null; total: number;
}
export type DbTool = 'reorganize_indexes' | 'rebuild_indexes' | 'shrink_data' | 'shrink_log';
export interface DbFileSize { logicalName: string; typeDesc: string; physicalName: string; sizeMb: number; usedMb: number; }
export interface DbToolResult { tool: string; companyName: string; companyCode: string; databaseName: string; durationMs: number; files: DbFileSize[]; }

// ── Reports page (MainDB 83) ──

export interface ReportFilter { from: string; to: string; partnerId: number | null; moduleId: number | null; }

function reportParams(q: ReportFilter): HttpParams {
  let p = new HttpParams().set('from', q.from).set('to', q.to);
  if (q.partnerId) p = p.set('partnerId', String(q.partnerId));
  if (q.moduleId) p = p.set('moduleId', String(q.moduleId));
  return p;
}

export interface ReportChoices {
  tickets: boolean; onboarding: boolean; sms: boolean;
  partners: { id: number; name: string }[];
  applications: { id: number; name: string }[];
  /** Seller details (Payments › Seller details), printed at the top of a report. */
  company: { name: string; address: string | null; gstin: string | null; email: string | null; phone: string | null };
}

export interface ReportTicketRow {
  ticketId: number; ticketNo: string; subject: string; status: string; priority: string;
  createdAt: string; resolvedAt: string | null; closedAt: string | null;
  companyId: number; companyName: string; companyCode: string | null;
  partnerId: number | null; partnerName: string | null;
  moduleId: number | null; moduleName: string | null;
  assignedTo: number | null; agentName: string | null;
}

export interface ReportOnboardingRow {
  companyId: number; companyName: string; companyCode: string | null; city: string | null; createdAt: string;
  partnerId: number | null; partnerName: string | null;
  /** Deleted, Suspended, Grace, Paid, Trial or Free (today) */
  state: string; applications: string; users: number;
}

export interface ReportSmsPage { loggedSince: string | null; rows: ReportSmsRow[]; }

export interface ReportSmsRow {
  smsLogId: number; sentAt: string; smsType: string; companyId: number | null; companyName: string | null;
  companyCode: string | null; mobileMasked: string; sent: boolean; error: string | null;
}
