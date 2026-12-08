import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CompanyNoticeService, PlatformBanner } from '../../Services/company-notice-service';

/**
 * The platform's notices at the top of the company pages: read-only maintenance, and the banners of
 * broadcasts (maintenance warnings and the like). A banner can be closed, except a critical one.
 * Plain strips in the page flow, so nothing is covered; they wrap on a phone.
 */
@Component({
  selector: 'app-platform-notices',
  standalone: true,
  imports: [RouterLink],
  template: `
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

  close(b: PlatformBanner): void { this.notices.dismiss(b); }
}
