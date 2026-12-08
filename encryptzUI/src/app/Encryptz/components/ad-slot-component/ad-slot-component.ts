import { Component, DestroyRef, computed, inject, input, signal } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { AuthService } from '../../Auth/auth-service';
import { CompanyNoticeService, isAdsUrl } from '../../Services/company-notice-service';

/** The two fixed places an ad may show: beside the dashboard, and under a long list. */
export type AdPlace = 'dashboard' | 'list';

/** The address the frame loads: the ads page, with the place and the module (no user or company data). */
export function adFrameSrc(base: string, place: AdPlace, moduleKey: string): string | null {
  if (!isAdsUrl(base)) return null;
  const url = new URL(base.trim());
  url.searchParams.set('place', place);
  url.searchParams.set('module', moduleKey.toUpperCase());
  return url.toString();
}

/**
 * An ad for a company on a free plan with ads (SaaS plan, Phase 6). Only in the fixed places it is
 * put in (the dashboard, the foot of long lists), never in forms, dialogs, technician, portal or
 * quick-complaint pages. Its space is kept so the page never jumps; it is hidden below 768px and in
 * print. The ads page loads in a sandboxed frame from the separate ads address, after the page is
 * idle; if it fails the space just stays empty.
 */
@Component({
  selector: 'app-ad-slot',
  standalone: true,
  template: `
    @if (shown()) {
      <aside class="ad" [class.ad-list]="place() === 'list'" aria-label="Advertisement">
        <span class="ad-label">Advertisement</span>
        @if (src(); as s) {
          <iframe [src]="s" title="Advertisement" loading="lazy" referrerpolicy="no-referrer"
                  sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"></iframe>
        }
      </aside>
    }
  `,
  styles: [`
    :host { display: block; }
    .ad { display: flex; flex-direction: column; gap: 4px; height: 280px; margin-top: 16px; padding: 8px; border: 1px solid #e2e8f0; border-radius: 8px; background: #fff; }
    .ad-list { height: 120px; }
    .ad-label { font-size: 11px; color: #8a9ab0; }
    iframe { flex: 1; width: 100%; border: 0; }
    @media (max-width: 767.98px) { :host { display: none; } }
    @media print { :host { display: none; } }
  `],
})
export class AdSlotComponent {
  private notices = inject(CompanyNoticeService);
  private auth = inject(AuthService);
  private sanitizer = inject(DomSanitizer);

  readonly place = input<AdPlace>('list');
  /** The module the page belongs to; the session's module when not given. */
  readonly moduleKey = input<string | null>(null);

  private readonly module = computed(() => this.moduleKey() || this.auth.selectedModuleKey() || '');
  private readonly idle = signal(false);

  readonly shown = computed(() => this.auth.userRole()?.toLowerCase() !== 'technician' && this.notices.showsAds(this.module()));

  /** Set only after the page is idle, and only for the ads address (checked again here). */
  readonly src = computed<SafeResourceUrl | null>(() => {
    if (!this.idle() || !this.shown()) return null;
    const url = adFrameSrc(this.notices.entitlement()?.adsFrameUrl ?? '', this.place(), this.module());
    return url ? this.sanitizer.bypassSecurityTrustResourceUrl(url) : null;
  });

  constructor() {
    const w = globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    let cancel: () => void;
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(() => this.idle.set(true), { timeout: 4000 });
      cancel = () => w.cancelIdleCallback?.(id);
    } else {
      const id = setTimeout(() => this.idle.set(true), 1500);
      cancel = () => clearTimeout(id);
    }
    inject(DestroyRef).onDestroy(cancel);
  }
}
