import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ApiResponse } from '../Models/ApiModels';

/** Help of the selected company (api/company/support, MainDB 54): requests to the Encryptz team. */
export interface SupportProduct { moduleId: number; moduleKey: string; moduleName: string; }

export type SupportStatus = 'Open' | 'WaitingOnCustomer' | 'Resolved' | 'Closed';
/** Request (written) or Callback (call me back), MainDB 78. */
export type SupportKind = 'Request' | 'Callback';
export type CallbackWhen = 'Asap' | 'Morning' | 'Afternoon' | 'Evening';

/** The call back times, in the order they are offered. */
export const CALLBACK_TIMES: { value: CallbackWhen; label: string }[] = [
  { value: 'Asap', label: 'As soon as possible' },
  { value: 'Morning', label: 'Morning' },
  { value: 'Afternoon', label: 'Afternoon' },
  { value: 'Evening', label: 'Evening' },
];

/** When the client wants the call, in words ("as soon as possible", "in the morning"). */
export function callbackWhenText(when: string | null | undefined): string {
  return when === 'Morning' ? 'in the morning' : when === 'Afternoon' ? 'in the afternoon' : when === 'Evening' ? 'in the evening' : 'as soon as possible';
}

/** A short label for a list: "ASAP", "Morning"... */
export function callbackWhenShort(when: string | null | undefined): string {
  return when === 'Morning' || when === 'Afternoon' || when === 'Evening' ? when : 'ASAP';
}

/** The working hours a call back is made in. */
export const CALLBACK_HOURS = '9:30 AM to 6 PM';

/**
 * The number to call, tidied, or null when it is not a phone number: 7 to 15 digits; only digits,
 * spaces, dashes, brackets and a leading +. The API checks the same.
 */
export function tidyPhone(text: string | null | undefined): string | null {
  const t = (text ?? '').trim();
  if (!t || t.length > 20) return null;
  if (![...t].every((ch, i) => /[0-9 ()-]/.test(ch) || (ch === '+' && i === 0))) return null;
  const digits = t.replace(/\D/g, '').length;
  if (digits < 7 || digits > 15) return null;
  return t.replace(/[()-]/g, ' ').split(' ').filter(Boolean).join(' ');
}

export interface SupportTicketRow {
  ticketId: number; ticketNo: string; subject: string; status: SupportStatus; moduleName: string | null;
  createdAt: string; updatedAt: string; customerUnread: boolean; raisedByName: string | null; isMine: boolean;
  kind?: SupportKind; callbackPhone?: string | null; callbackWhen?: CallbackWhen | null; calledAt?: string | null;
  /** The last message the client can see (first 160 characters), for the Help list. */
  lastBody?: string | null; lastAuthorKind?: 'Customer' | 'Platform' | null; lastAuthorName?: string | null; lastIsMine?: boolean;
}

export interface SupportMessage {
  messageId: number; authorKind: 'Customer' | 'Platform'; isInternal: boolean; createdAt: string; body: string; authorName: string | null;
  /** The platform user who wrote down the client's words (console only, MainDB 78). */
  writtenByName?: string | null;
}

export interface SupportFileInfo { fileId: number; messageId: number; fileName: string; contentType: string; sizeBytes: number; }

export interface SupportTicketDetail {
  ticketId: number; ticketNo: string; subject: string; status: SupportStatus; priority: string | null;
  moduleId: number | null; moduleName: string | null; companyId: number; companyName: string | null; companyCode: string | null;
  raisedByName: string | null; raisedByEmail: string | null; assignedTo: number | null; assignedToName: string | null;
  createdAt: string; updatedAt: string; resolvedAt: string | null; closedAt: string | null;
  kind?: SupportKind; channel?: 'Phone' | 'Email' | 'WhatsApp' | 'Other' | null; createdByName?: string | null;
  callbackPhone?: string | null; callbackWhen?: CallbackWhen | null; calledAt?: string | null; calledByName?: string | null;
  raisedByMobile?: string | null;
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

  /** The number the call back form starts with: the person's mobile. */
  callbackPhone(): Observable<ApiResponse<string | null>> { return this.http.get<ApiResponse<string | null>>(`${this.base}/callback/phone`); }

  /** Ask the team to call back (MainDB 78). */
  callback(body: { moduleId: number; subject: string; phone: string; when: CallbackWhen; note: string }): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/callback`, body);
  }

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
  /** Given by the tenant, or Override: opened by Encryptz support without a request (MainDB 86). */
  kind?: 'Given' | 'Override'; reason?: string | null; overrideByName?: string | null;
}

/** Platform console: open a tenant without its consent (MainDB 86). */
export interface SupportAccessOverrideRequest { mode: 'ReadOnly' | 'Full'; hours: number; ticketId: number | null; reason: string; }

export interface SupportAccessLogRow { logId: number; grantId: number; at: string; method: string; path: string; statusCode: number; platformUserName: string | null; }

/** The access of a company: the current one, and for its administrators (canManage) the history and the log. */
export interface SupportAccessView { current: SupportAccessGrant | null; canManage: boolean; grants: SupportAccessGrant[]; log: SupportAccessLogRow[]; overrideOn?: boolean; }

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
