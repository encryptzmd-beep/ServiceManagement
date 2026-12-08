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
