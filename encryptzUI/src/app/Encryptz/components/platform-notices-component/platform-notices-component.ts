import { Component, computed, inject, input } from '@angular/core';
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
    @if (checklist() && notices.onboarding(); as o) {
      <details class="pn pn-start" [open]="startOpen" (toggle)="startOpen = $any($event.target).open">
        <summary>
          <span class="material-icons" aria-hidden="true">flag</span>
          <span class="pn-grow"><strong>Getting started:</strong> {{ o.done }} of {{ o.total }} done</span>
          <span class="pn-bar" aria-hidden="true">@for (s of o.steps; track s.key) { <i [class.on]="s.done"></i> }</span>
        </summary>
        <ol class="pn-steps">
          @for (s of o.steps; track s.key) {
            <li [class.done]="s.done">
              <span class="material-icons" aria-hidden="true">{{ s.done ? 'check_circle' : 'radio_button_unchecked' }}</span>
              <span class="pn-grow">@if (s.done) { {{ s.title }} } @else { <a [routerLink]="path(s.link)" [queryParams]="query(s.link)">{{ s.title }}</a> }<small>{{ s.hint }}</small></span>
            </li>
          }
        </ol>
        <div class="pn-foot"><span>Ticked by itself as your company's data comes in.</span><button type="button" class="pn-hide" (click)="notices.hideOnboarding()">Hide</button></div>
      </details>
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
    .pn-start { display: block; background: #fff; border-color: #dce3ec; color: #1f2937; }
    .pn-start summary { display: flex; align-items: center; gap: 10px; cursor: pointer; list-style: none; color: #1b4a7a; }
    .pn-start summary::-webkit-details-marker { display: none; }
    .pn-grow { flex: 1; min-width: 0; }
    .pn-bar { display: flex; gap: 3px; } .pn-bar i { width: 18px; height: 6px; border-radius: 3px; background: #dce3ec; } .pn-bar i.on { background: #1b4a7a; }
    .pn-steps { list-style: none; margin: 10px 0 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
    .pn-steps li { display: flex; align-items: flex-start; gap: 8px; }
    .pn-steps li .material-icons { font-size: 18px; color: #9aa8b8; } .pn-steps li.done .material-icons { color: #1e6b3a; }
    .pn-steps li.done .pn-grow { color: #5a6a7e; text-decoration: line-through; }
    .pn-steps a { margin: 0; color: #1b4a7a; }
    .pn-steps small { display: block; color: #5a6a7e; font-size: 12px; text-decoration: none; }
    .pn-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 10px; font-size: 12px; color: #5a6a7e; }
    .pn button.pn-hide { width: auto; height: auto; margin: 0; padding: 4px 10px; border: 1px solid #dce3ec; border-radius: 6px; font: inherit; font-size: 12.5px; color: #1b4a7a; }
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
  /** The Getting started checklist; off in Finance, whose toolbar takes the top of the page. */
  readonly checklist = input(true);
  readonly notices = inject(CompanyNoticeService);
  private auth = inject(AuthService);

  /** This tab is a support session (the platform user's own strip). */
  readonly session = computed(() => this.auth.currentUser?.()?.support ?? null);   // test fakes of AuthService may have no currentUser
  readonly mode = supportModeText;

  endSession(): void { this.auth.logout(); }

  startOpen = false;
  /** A step's link without its query, and its query (the API gives plain app paths). */
  path(link: string): string { return link.split('?')[0]; }
  query(link: string): Record<string, string> {
    const q = link.split('?')[1];
    return q ? Object.fromEntries(new URLSearchParams(q)) : {};
  }

  close(b: PlatformBanner): void { this.notices.dismiss(b); }
}
