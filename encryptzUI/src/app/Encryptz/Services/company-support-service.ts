import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ApiResponse } from '../Models/ApiModels';

/** Help of the selected company (api/company/support, MainDB 54): requests to the Encryptz team. */
export interface SupportProduct { moduleId: number; moduleKey: string; moduleName: string; }

export type SupportStatus = 'Open' | 'WaitingOnCustomer' | 'Resolved' | 'Closed';

export interface SupportTicketRow {
  ticketId: number; ticketNo: string; subject: string; status: SupportStatus; moduleName: string | null;
  createdAt: string; updatedAt: string; customerUnread: boolean; raisedByName: string | null; isMine: boolean;
}

export interface SupportMessage {
  messageId: number; authorKind: 'Customer' | 'Platform'; isInternal: boolean; createdAt: string; body: string; authorName: string | null;
}

export interface SupportFileInfo { fileId: number; messageId: number; fileName: string; contentType: string; sizeBytes: number; }

export interface SupportTicketDetail {
  ticketId: number; ticketNo: string; subject: string; status: SupportStatus; priority: string | null;
  moduleId: number | null; moduleName: string | null; companyId: number; companyName: string | null; companyCode: string | null;
  raisedByName: string | null; raisedByEmail: string | null; assignedTo: number | null; assignedToName: string | null;
  createdAt: string; updatedAt: string; resolvedAt: string | null; closedAt: string | null;
  messages: SupportMessage[]; files: SupportFileInfo[];
}

/** The words of a status, for people. */
export function supportStatusText(status: string): string {
  return status === 'WaitingOnCustomer' ? 'Waiting on you' : status;
}

/** The screenshots a person picked, checked like the API checks them (count, size, PNG or JPEG). */
export function supportFilesProblem(files: File[]): string {
  if (files.length > 3) return 'Attach up to 3 screenshots.';
  for (const f of files) {
    if (f.size <= 0) return 'A screenshot is empty.';
    if (f.size > 2 * 1024 * 1024) return 'A screenshot is larger than 2 MB.';
    if (f.type !== 'image/png' && f.type !== 'image/jpeg') return 'Screenshots must be PNG or JPEG pictures.';
  }
  return '';
}

@Injectable({ providedIn: 'root' })
export class CompanySupportApi {
  private http = inject(HttpClient);
  private base = `${environment.apiUrl}/api/company/support`;

  products(): Observable<ApiResponse<SupportProduct[]>> { return this.http.get<ApiResponse<SupportProduct[]>>(`${this.base}/products`); }
  mine(): Observable<ApiResponse<SupportTicketRow[]>> { return this.http.get<ApiResponse<SupportTicketRow[]>>(this.base); }
  get(id: number): Observable<ApiResponse<SupportTicketDetail>> { return this.http.get<ApiResponse<SupportTicketDetail>>(`${this.base}/${id}`); }

  create(moduleId: number | null, subject: string, body: string, files: File[]): Observable<ApiResponse<number>> {
    const form = new FormData();
    if (moduleId) form.append('moduleId', String(moduleId));
    form.append('subject', subject);
    form.append('body', body);
    files.forEach(f => form.append('files', f, f.name));
    return this.http.post<ApiResponse<number>>(this.base, form);
  }

  reply(id: number, body: string, files: File[]): Observable<ApiResponse<number>> {
    const form = new FormData();
    form.append('body', body);
    files.forEach(f => form.append('files', f, f.name));
    return this.http.post<ApiResponse<number>>(`${this.base}/${id}/reply`, form);
  }

  close(id: number): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.base}/${id}/close`, {}); }
  file(fileId: number): Observable<Blob> { return this.http.get(`${this.base}/files/${fileId}`, { responseType: 'blob' }); }
}

// ── Support access (MainDB 55) ──

export interface SupportAccessGrant {
  grantId: number; mode: 'ReadOnly' | 'Full'; hours: number; ticketId: number | null; ticketNo: string | null; note: string | null;
  createdAt: string; endsAt: string; endedAt: string | null; endReason: 'Ended' | 'Replaced' | null;
  grantedByName: string | null; endedByName: string | null; openCount: number; lastOpenedAt: string | null; lastOpenedByName: string | null;
  isActive: boolean;
}

export interface SupportAccessLogRow { logId: number; grantId: number; at: string; method: string; path: string; statusCode: number; platformUserName: string | null; }

/** The access of a company: the current one, and for its administrators (canManage) the history and the log. */
export interface SupportAccessView { current: SupportAccessGrant | null; canManage: boolean; grants: SupportAccessGrant[]; log: SupportAccessLogRow[]; }

/** "read-only" or "full". */
export function supportModeText(mode: string): string { return mode === 'Full' ? 'full' : 'read-only'; }

@Injectable({ providedIn: 'root' })
export class CompanySupportAccessApi {
  private http = inject(HttpClient);
  private base = `${environment.apiUrl}/api/company/support-access`;

  get(): Observable<ApiResponse<SupportAccessView>> { return this.http.get<ApiResponse<SupportAccessView>>(this.base); }
  grant(body: { mode: string; hours: number; ticketId?: number | null; note?: string }): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(this.base, body);
  }
  end(): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.base}/end`, {}); }
  /** The one-time code of a support tab, from the address the console opened. */
  startSession(code: string): Observable<ApiResponse<any>> {
    return this.http.post<ApiResponse<any>>(`${environment.apiUrl}/api/auth/support-session`, { code });
  }
}

// ── Getting started (MainDB 56) ──

export interface OnboardingStep { key: string; title: string; hint: string; link: string; done: boolean; }
export interface OnboardingView { steps: OnboardingStep[]; done: number; total: number; completed: boolean; dismissed: boolean; checkedAt: string | null; }

@Injectable({ providedIn: 'root' })
export class CompanyOnboardingApi {
  private http = inject(HttpClient);
  private base = `${environment.apiUrl}/api/company/onboarding`;

  /** The checklist for an administrator; null data for other members. */
  get(): Observable<ApiResponse<OnboardingView | null>> { return this.http.get<ApiResponse<OnboardingView | null>>(this.base); }
  dismiss(): Observable<ApiResponse<number>> { return this.http.post<ApiResponse<number>>(`${this.base}/dismiss`, {}); }
}
