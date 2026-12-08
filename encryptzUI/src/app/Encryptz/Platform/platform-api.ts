import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiResult, PLATFORM_API } from './platform-session';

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

  licensePrices(): Observable<ApiResult<PriceRow[]>> {
    return this.http.get<ApiResult<PriceRow[]>>(`${PLATFORM_API}/catalogue/license-prices`);
  }

  setLicensePrice(price: SetPrice): Observable<ApiResult<number>> {
    return this.http.post<ApiResult<number>>(`${PLATFORM_API}/catalogue/license-prices/set`, price);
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
  isFree: boolean; isDefaultTrial: boolean; trialDays: number; graceDays: number; includedUsers: number;
  showAds: boolean; isPublic: boolean; isActive: boolean; rowVer: string;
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
}

export interface SavePlan {
  planId: number; moduleId: number; planCode: string; planName: string; sortOrder: number; description: string;
  isFree: boolean; isDefaultTrial: boolean; trialDays: number; graceDays: number; includedUsers: number;
  showAds: boolean; isPublic: boolean; isActive: boolean; rowVer: string | null;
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

export interface TenantSummary {
  companyId: number; companyName: string; companyCode: string; tenantKey: string; city: string; phoneNumber: string;
  isActive: boolean; provisionStatus: string; provisionError: string; status: string; billingState: BillingState;
  entitlementVersion: number; createdAt: string; partnerId: number; partnerName: string; partnerCode: string;
  usedUsers: number; licensedUsers: number | null; purchasedUsers: number; licensesValidUntil: string | null;
  licenseRowVer: string; enforced: boolean;
}

export interface TenantSubscription {
  subscriptionId: number; moduleId: number; moduleName: string; planId: number; planName: string; planCode: string;
  isFree: boolean; includedUsers: number; state: SubscriptionState; billingCycle: string; startDate: string;
  trialEndsOn: string | null; periodEndsOn: string | null; graceEndsOn: string | null; rowVer: string;
}

export interface TenantTimelineRow {
  at: string; kind: 'Subscription' | 'License'; moduleName: string; eventType: string; oldPlanName: string; newPlanName: string;
  oldState: string; newState: string; oldEndsOn: string | null; newEndsOn: string | null; oldUsers: number | null;
  newUsers: number | null; reason: string; byName: string;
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
}

export interface SetSubscription {
  moduleId: number; planId: number; mode: SubscriptionMode; billingCycle: BillingCycle | null;
  endsOn: string | null; reason: string; rowVer: string | null;
}

export interface SetLicenses { purchasedUsers: number; validUntil: string | null; reason: string; rowVer: string | null; }

export interface CreateTenantProduct {
  moduleId: number; planId: number; mode: SubscriptionMode; billingCycle: BillingCycle | null; endsOn: string | null;
}

export interface CreateTenant {
  requestKey: string; companyName: string; companyCode: string; address: string; city: string; phoneNumber: string;
  firstBranchName: string; partnerId: number; ownerEmail: string; ownerMobile: string; ownerName: string;
  products: CreateTenantProduct[]; purchasedUsers: number; licenseValidUntil: string | null; dbServerId: number | null;
}

export interface CreateTenantResult {
  companyId: number; repeated: boolean; ownerIsAdmin: boolean; inviteSent: boolean; inviteProblem: string;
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
