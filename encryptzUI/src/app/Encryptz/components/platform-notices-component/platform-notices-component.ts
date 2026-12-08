import { Component, computed, inject } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../Auth/auth-service';
import { supportModeText } from '../../Services/company-support-service';
import { CompanyNoticeService, PlatformBanner } from '../../Services/company-notice-service';

/**
 * The platform's notices at the top of the company pages: read-only maintenance, and the banners of
 * broadcasts (maintenance warnings and the like). A banner can be closed, except a critical one.
 * Plain strips in the page flow, so nothing is covered; they wrap on a phone.
 */
@Component({
  selector: 'app-platform-notices',
  standalone: true,
  imports: [RouterLink, DatePipe],
  template: `
    @if (session(); as s) {
      <div class="pn pn-support" role="status">
        <span class="material-icons" aria-hidden="true">support_agent</span>
        <p><strong>Support session:</strong> you work as {{ s.actingAs }} with {{ mode(s.mode) }} access until {{ s.endsAt | date: 'd MMM, h:mm a' }}. Every step is recorded for the company.</p>
        <button type="button" class="pn-end" (click)="endSession()">End session</button>
      </div>
    } @else if (notices.supportAccess(); as a) {
      <div class="pn pn-support" role="status">
        <span class="material-icons" aria-hidden="true">support_agent</span>
        <p><strong>Encryptz support can open this company</strong> with {{ mode(a.mode) }} access until {{ a.endsAt | date: 'd MMM, h:mm a' }} (given by {{ a.grantedByName }}).<a routerLink="/company/support" [queryParams]="{ access: 1 }">Manage</a></p>
      </div>
    }
    @if (notices.readOnly()) {
      <div class="pn pn-maint" role="status">
        <span class="material-icons" aria-hidden="true">engineering</span>
        <p><strong>Encryptz is under maintenance: saving is paused for now.</strong> You can still look at your data.@if (notices.maintenanceMessage()) { {{ ' ' + notices.maintenanceMessage() }} }</p>
      </div>
    }
    @for (b of notices.banners(); track b.broadcastId) {
      <div class="pn" [attr.data-sev]="b.severity" role="status">
        <span class="material-icons" aria-hidden="true">{{ b.severity === 'Info' ? 'campaign' : 'warning' }}</span>
        <p><strong>{{ b.title }}</strong>@if (b.body) { {{ ' ' + b.body }} }@if (b.link) { <a [routerLink]="b.link">Details</a> }</p>
        @if (b.severity !== 'Critical') {
          <button type="button" (click)="close(b)" [attr.aria-label]="'Close: ' + b.title"><span class="material-icons" aria-hidden="true">close</span></button>
        }
      </div>
    }
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: 8px; margin-bottom: 12px; }
    :host:empty { display: none; }
    .pn { display: flex; align-items: flex-start; gap: 10px; padding: 10px 12px; border: 1px solid #cddcec; border-radius: 8px;
          background: #e8eef5; color: #1b4a7a; font-size: 13.5px; line-height: 1.45; }
    .pn[data-sev='Warning'], .pn-maint { background: #fef3e2; border-color: #f9dbaf; color: #93370d; }
    .pn[data-sev='Critical'] { background: #fdecec; border-color: #f5c2c2; color: #b42318; }
    .pn > .material-icons { font-size: 20px; flex: none; }
    .pn-support { background: #0f2d4a; border-color: #0f2d4a; color: #fff; }
    .pn button.pn-end { width: auto; height: auto; margin: -2px 0; padding: 4px 10px; border: 1px solid rgba(255, 255, 255, 0.5); border-radius: 6px;
                        font: inherit; font-size: 13px; font-weight: 600; white-space: nowrap; }
    .pn button.pn-end:hover { background: rgba(255, 255, 255, 0.12); }
    p { flex: 1; min-width: 0; margin: 0; overflow-wrap: anywhere; }
    a { margin-left: 6px; color: inherit; font-weight: 600; }
    button { flex: none; display: grid; place-items: center; width: 28px; height: 28px; margin: -4px -4px -4px 0; border: 0; border-radius: 6px;
             background: none; color: inherit; cursor: pointer; }
    button:hover { background: rgba(0, 0, 0, 0.06); }
    button .material-icons { font-size: 18px; }
    @media print { :host { display: none; } }
  `],
})
export class PlatformNoticesComponent {
  readonly notices = inject(CompanyNoticeService);
  private auth = inject(AuthService);

  /** This tab is a support session (the platform user's own strip). */
  readonly session = computed(() => this.auth.currentUser?.()?.support ?? null);   // test fakes of AuthService may have no currentUser
  readonly mode = supportModeText;

  endSession(): void { this.auth.logout(); }

  close(b: PlatformBanner): void { this.notices.dismiss(b); }
}
