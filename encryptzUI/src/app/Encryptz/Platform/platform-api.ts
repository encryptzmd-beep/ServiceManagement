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
