import { HttpClient } from '@angular/common/http';
import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { environment } from '../../../environments/environment';
import { AuthService } from '../Auth/auth-service';
import { CompanyEntitlement, CompanyEntitlementApi } from '../Auth/company-entitlement';
import { ApiResponse } from '../Models/ApiModels';
import { safeLink } from './notification-service';
import { CompanyOnboardingApi, CompanySupportAccessApi, OnboardingView, SupportAccessGrant } from './company-support-service';
import { tabSession } from '../Auth/tab-session';

/** A banner of the platform at the top of the company pages (MainDB 50: a broadcast shown as a banner). */
export interface PlatformBanner {
  broadcastId: number;
  title: string;
  body: string;
  link: string;
  /** Info, Warning or Critical; a critical one cannot be closed. */
  severity: string;
  startsAt: string;
  expiresAt: string | null;
}

/** The only origin an ad slot may frame (index.html frame-src). */
export const ADS_ORIGIN = 'https://ads.encryptz.in';

/** An ads page address the slot may load: on the ads origin, nothing else. */
export function isAdsUrl(url: string | null | undefined): boolean {
  const u = (url ?? '').trim();
  if (!u.startsWith(ADS_ORIGIN + '/')) return false;
  try { return new URL(u).origin === ADS_ORIGIN; } catch { return false; }
}

/** Whether the ad slot shows for a module: the module's plan has ads and an ads page is set. */
export function adsFor(e: Pick<CompanyEntitlement, 'adModules' | 'adsFrameUrl'> | null, moduleKey: string | null | undefined): boolean {
  if (!e || !moduleKey || !isAdsUrl(e.adsFrameUrl)) return false;
  const key = moduleKey.toUpperCase();
  return (e.adModules ?? []).some(m => m.toUpperCase() === key);
}

/**
 * What the platform tells the users of the open company: its banners, read-only maintenance and
 * whether ads show (from the entitlement). Read once per company and every five minutes after, and
 * again when a save is refused for maintenance.
 */
@Injectable({ providedIn: 'root' })
export class CompanyNoticeService {
  private http = inject(HttpClient);
  private auth = inject(AuthService);
  private entitlements = inject(CompanyEntitlementApi);
  private api = `${environment.apiUrl}/api/notifications/banners`;

  readonly entitlement = signal<CompanyEntitlement | null>(null);
  readonly banners = signal<PlatformBanner[]>([]);
  /** Encryptz support's access to the company now (MainDB 55), shown to every member; null when none. */
  readonly supportAccess = signal<SupportAccessGrant | null>(null);
  private supportApi = inject(CompanySupportAccessApi);
  private onboardingApi = inject(CompanyOnboardingApi);
  /** The getting-started checklist (MainDB 56) for an administrator, while it is not done or hidden. */
  readonly onboarding = signal<OnboardingView | null>(null);
  readonly readOnly = computed(() => !!this.entitlement()?.readOnly);
  readonly maintenanceMessage = computed(() => this.entitlement()?.maintenanceMessage ?? '');

  private companyId: number | null = null;
  private readAt = 0;

  constructor() {
    effect(() => {
      const id = this.auth.selectedCompanyId();
      if (id !== this.companyId) { this.companyId = id; this.entitlement.set(null); this.banners.set([]); this.supportAccess.set(null); this.onboarding.set(null); this.readAt = 0; }
      if (id) this.load();
    });
  }

  /** Reads again when the last read is older than five minutes (or always with force). */
  load(force = false): void {
    if (!this.companyId) return;
    if (!force && Date.now() - this.readAt < 5 * 60_000) return;
    this.readAt = Date.now();
    this.entitlements.entitlement().subscribe({
      next: res => this.entitlement.set(res.success ? res.data ?? null : null),
      error: () => { /* nothing shown; the pages work as usual */ },
    });
    this.readSupportAccess();
    this.readOnboarding();
    this.http.get<ApiResponse<PlatformBanner[]>>(this.api).subscribe({
      next: res => this.banners.set(res.success ? (res.data ?? []).map(b => ({ ...b, link: safeLink(b.link) })) : []),
      error: () => this.banners.set([]),
    });
  }

  readOnboarding(): void {
    if (!this.companyId || tabSession.isSupport()) { this.onboarding.set(null); return; }
    this.onboardingApi.get().subscribe({
      next: res => {
        const v = res.success ? res.data ?? null : null;
        this.onboarding.set(v && !v.completed && !v.dismissed ? v : null);
      },
      error: () => this.onboarding.set(null),
    });
  }

  hideOnboarding(): void {
    this.onboarding.set(null);
    this.onboardingApi.dismiss().subscribe({ error: () => {} });
  }

  /** The support strip of the company's members (a support tab shows its own strip instead). */
  readSupportAccess(): void {
    if (!this.companyId || tabSession.isSupport()) { this.supportAccess.set(null); return; }
    this.supportApi.get().subscribe({
      next: res => this.supportAccess.set(res.success ? res.data?.current ?? null : null),
      error: () => this.supportAccess.set(null),
    });
  }

  dismiss(b: PlatformBanner): void {
    if (b.severity === 'Critical') return;
    this.banners.update(list => list.filter(x => x.broadcastId !== b.broadcastId));
    this.http.post<ApiResponse<number>>(`${this.api}/${b.broadcastId}/dismiss`, {}).subscribe({ error: () => {} });
  }

  showsAds(moduleKey: string | null | undefined): boolean { return adsFor(this.entitlement(), moduleKey); }
}
