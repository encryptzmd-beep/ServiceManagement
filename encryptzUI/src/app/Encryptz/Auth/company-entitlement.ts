import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ApiResponse } from '../Models/ApiModels';

/**
 * What the selected company may use (api/company/entitlement): its feature flags for every member,
 * and for its administrators the plans, end dates and users used / licensed. Read-only: the plans
 * are changed on the platform, by Encryptz or the company's partner.
 */
export interface CompanyPlan {
  moduleKey: string;
  moduleName: string;
  planName: string;
  /** Trial, Active, Grace or Free. */
  state: string;
  billingCycle: string;
  endsOn: string | null;
  includedUsers: number;
}

export interface CompanyEntitlement {
  /** Unassigned: not on a plan yet (nothing is limited); Managed: on the plans below. */
  billingState: string;
  enforced: boolean;
  licensedUsers: number | null;
  /** Branches the company is licensed for (MainDB 66); null = no limit. */
  licensedBranches?: number | null;
  /** The plan tier ('Basic' to 'Enterprise'); null when none. */
  tierName?: string | null;
  usedUsers: number;
  showAds: boolean;
  purchasedUsers: number;
  licensesValidUntil: string | null;
  plans: CompanyPlan[];
  flags: string[];
  isAdmin: boolean;
  /** Modules whose plan shows ads (MainDB 50); empty when ads are off. */
  adModules?: string[];
  /** The ads page the ad slot frames; empty = no ads. */
  adsFrameUrl?: string;
  /** Maintenance: reading works, saving is refused. */
  readOnly?: boolean;
  maintenanceMessage?: string;
}

/** The owner's invitation of a company made on the platform, as the link shows it. */
export interface OwnerInvite {
  companyName: string;
  fullName: string;
  emailMasked: string;
  /** The invited address in full, only while the invitation waits (MainDB 84). */
  email?: string | null;
  expiresAt: string;
  /** Waiting, Accepted, Expired or Replaced. */
  inviteState: string;
}

/** The company's own billing (api/company/billing, administrators only): its invoices, its upgrade requests and the plans it may ask for. */
export interface CompanyInvoiceRow { invoiceId: number; invoiceNo: string; invoiceDate: string; total: number; paidOn: string; mode: string; reference: string | null; /** "CRM Basic, monthly" (MainDB 85). */ paidFor?: string | null; }

export interface CompanyUpgradeRequest {
  upgradeRequestId: number; kind: 'Plan' | 'Users'; moduleName: string | null; wantedPlanName: string | null; wantedUsers: number | null;
  note: string | null; requestedAt: string; requestedByName: string | null; status: 'Open' | 'Done' | 'Declined'; closedAt: string | null; closeNote: string | null;
}

export interface CompanyPlanOption { moduleKey: string; moduleName: string; planId: number; planName: string; includedUsers: number; }

export interface CompanyBilling { invoices: CompanyInvoiceRow[]; upgradeRequests: CompanyUpgradeRequest[]; planOptions: CompanyPlanOption[]; }

export interface UpgradeRequestCreate { kind: 'Plan' | 'Users'; moduleKey: string | null; wantedPlanId: number | null; wantedUsers: number | null; note: string; }

/** The check of the upgrade form, as the API makes it. */
export function upgradeProblem(r: UpgradeRequestCreate): string | null {
  if (r.kind === 'Plan' && (!r.moduleKey || !r.wantedPlanId)) return 'Choose the application and the plan.';
  if (r.kind === 'Users' && !(Number.isInteger(r.wantedUsers) && (r.wantedUsers ?? 0) >= 1 && (r.wantedUsers ?? 0) <= 10000)) return 'Give the number of users you need (1 or more).';
  if (r.note.trim().length > 400) return 'The note is up to 400 characters.';
  return null;
}

@Injectable({ providedIn: 'root' })
export class CompanyEntitlementApi {
  private http = inject(HttpClient);
  private base = environment.apiUrl;

  entitlement(): Observable<ApiResponse<CompanyEntitlement>> {
    return this.http.get<ApiResponse<CompanyEntitlement>>(`${this.base}/api/company/entitlement`);
  }

  billing(): Observable<ApiResponse<CompanyBilling>> {
    return this.http.get<ApiResponse<CompanyBilling>>(`${this.base}/api/company/billing`);
  }

  /** One invoice of the selected company (the platform's Invoice shape). */
  invoice<T>(invoiceId: number): Observable<ApiResponse<T>> {
    return this.http.get<ApiResponse<T>>(`${this.base}/api/company/billing/invoices/${invoiceId}`);
  }

  requestUpgrade(body: UpgradeRequestCreate): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/api/company/billing/upgrade-requests`, body);
  }

  ownerInvite(token: string): Observable<ApiResponse<OwnerInvite>> {
    return this.http.get<ApiResponse<OwnerInvite>>(`${this.base}/api/auth/owner-invite`, { params: { token } });
  }

  acceptOwnerInvite(token: string): Observable<ApiResponse<number>> {
    return this.http.post<ApiResponse<number>>(`${this.base}/api/auth/owner-invite/accept`, { token });
  }
}

/** Whole days from today (yyyy-mm-dd) to the day; negative when past. */
export function daysUntil(day: string | null, today: string): number | null {
  if (!day) return null;
  return Math.round((Date.parse(day.slice(0, 10) + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000);
}

/** One line on a plan: what it is now and until when, in plain words. */
export function planStatus(plan: Pick<CompanyPlan, 'state' | 'endsOn'>, today: string): string {
  const left = daysUntil(plan.endsOn, today);
  const until = plan.endsOn ? plan.endsOn.slice(0, 10) : '';
  const days = left === null ? '' : left === 0 ? ' (ends today)' : left === 1 ? ' (1 day left)' : left > 0 ? ` (${left} days left)` : '';
  switch (plan.state) {
    case 'Trial': return `Trial until ${until}${days}`;
    case 'Active': return `Paid until ${until}${days}`;
    case 'Grace': return `Ended. Grace days until ${until}${days}; it then moves to the free plan`;
    case 'Free': return 'Free plan';
    default: return plan.state;
  }
}

/** A plan that needs the administrator's attention: a trial or period ending within a week, or grace days. */
export function planNeedsAction(plan: Pick<CompanyPlan, 'state' | 'endsOn'>, today: string): boolean {
  if (plan.state === 'Grace') return true;
  const left = daysUntil(plan.endsOn, today);
  return (plan.state === 'Trial' || plan.state === 'Active') && left !== null && left <= 7;
}

/** "3 of 5 users", "3 users (no limit)" for a company not on a plan. */
export function usersText(e: Pick<CompanyEntitlement, 'usedUsers' | 'licensedUsers'>): string {
  return e.licensedUsers === null || e.licensedUsers === undefined
    ? `${e.usedUsers} user${e.usedUsers === 1 ? '' : 's'} (no limit)`
    : `${e.usedUsers} of ${e.licensedUsers} users`;
}

export function overUserLimit(e: Pick<CompanyEntitlement, 'enforced' | 'usedUsers' | 'licensedUsers'>): boolean {
  return e.enforced && e.licensedUsers !== null && e.licensedUsers !== undefined && e.usedUsers > e.licensedUsers;
}

/** Today as yyyy-mm-dd in the browser's own calendar. */
export function todayIso(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/** The plan tier of the company ("Standard"); empty when it has none. */
export function tierText(e: Pick<CompanyEntitlement, 'tierName'>): string {
  return e.tierName ?? '';
}

/** "Users 3 of 5", "Branches 2 of no limit"; "Branches 4 licensed" when the used number is not known. */
export function usedOfText(used: number | null | undefined, licensed: number | null | undefined, label: string): string {
  if (used === null || used === undefined) return licensed === null || licensed === undefined ? `${label} no limit` : `${label} ${licensed} licensed`;
  return `${label} ${used} of ${licensed ?? 'no limit'}`;
}
