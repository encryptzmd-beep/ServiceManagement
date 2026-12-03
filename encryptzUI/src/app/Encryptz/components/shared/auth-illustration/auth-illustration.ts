import { ChangeDetectionStrategy, Component } from '@angular/core';

/**
 * The picture on the customer sign-in and registration panel, drawn for a navy card:
 * a request sent from a phone, a technician assigned, the job completed.
 * It names no product, so it suits any company on the portal.
 */
@Component({
  selector: 'app-auth-illustration',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg viewBox="0 0 380 200" role="img" aria-label="A service request sent from a phone, assigned to a technician and completed">
      <!-- the phone with a new request on it -->
      <rect x="22" y="12" width="110" height="178" rx="18" class="phone" />
      <rect x="30" y="28" width="94" height="154" rx="10" class="screen" />
      <rect x="61" y="18" width="32" height="4" rx="2" class="notch" />
      <rect x="40" y="40" width="44" height="7" rx="3.5" class="ink" />
      <rect x="40" y="54" width="32" height="13" rx="6.5" class="chip-new" />
      <text x="56" y="63.5" text-anchor="middle" class="chip-new-text">NEW</text>
      <rect x="40" y="76" width="74" height="6" rx="3" class="soft" />
      <rect x="40" y="88" width="56" height="6" rx="3" class="soft" />
      <rect x="40" y="102" width="74" height="40" rx="8" class="photo" />
      <path d="M62 116 l15 -7 l15 7 v14 l-15 7 l-15 -7 Z M62 116 l15 7 l15 -7 M77 123 v14" class="box" />
      <rect x="40" y="152" width="74" height="18" rx="9" class="send" />
      <text x="77" y="164.5" text-anchor="middle" class="send-text">Send</text>

      <!-- the path the request takes -->
      <path d="M140 112 C 168 112 172 74 196 72" class="trail" />
      <path d="M248 80 C 276 86 286 128 300 136" class="trail" />

      <!-- assigned to a technician -->
      <circle cx="222" cy="70" r="28" class="node-teal" />
      <path d="M210 82 L226 66" class="wrench" />
      <circle cx="229" cy="63" r="8" class="wrench-head" />
      <circle cx="232.5" cy="59.5" r="3.6" class="node-teal" />
      <rect x="187" y="108" width="70" height="18" rx="9" class="label" />
      <text x="222" y="120.5" text-anchor="middle" class="label-text">Assigned</text>

      <!-- completed -->
      <circle cx="326" cy="142" r="28" class="node-green" />
      <path d="M313 142.5 l9 9 l17 -18" class="check" />
      <rect x="288" y="178" width="76" height="18" rx="9" class="label" />
      <text x="326" y="190.5" text-anchor="middle" class="label-text">Completed</text>

      <!-- the visit date -->
      <rect x="300" y="14" width="56" height="52" rx="9" class="cal" />
      <path d="M300 23 a9 9 0 0 1 9 -9 h38 a9 9 0 0 1 9 9 v7 h-56 Z" class="cal-top" />
      <rect x="312" y="9" width="4" height="10" rx="2" class="cal-ring" />
      <rect x="340" y="9" width="4" height="10" rx="2" class="cal-ring" />
      <text x="328" y="55" text-anchor="middle" class="cal-day">24</text>

      <circle cx="166" cy="40" r="3.5" class="dot-amber" />
      <circle cx="270" cy="168" r="3" class="dot-coral" />
      <circle cx="176" cy="160" r="2.5" class="dot-white" />
    </svg>
  `,
  styles: [`
    :host { display: block; }
    svg { display: block; width: 100%; height: auto; }
    .phone { fill: #fff; }
    .screen { fill: #eef3f9; }
    .notch { fill: #c3d2e4; }
    .ink { fill: var(--ca-navy, #1B4A7A); }
    .chip-new { fill: #fde68a; }
    .chip-new-text { fill: #92400e; font: 700 7.5px/1 system-ui, sans-serif; letter-spacing: .06em; }
    .soft { fill: #c9d7e8; }
    .photo { fill: #dbe6f3; }
    .box { fill: none; stroke: var(--ca-navy, #1B4A7A); stroke-width: 2; stroke-linejoin: round; }
    .send { fill: var(--ca-red, #D42B2B); }
    .send-text { fill: #fff; font: 700 9px/1 system-ui, sans-serif; }
    .trail { fill: none; stroke: rgba(255, 255, 255, .55); stroke-width: 2.5; stroke-linecap: round; stroke-dasharray: 2 7; }
    .node-teal { fill: #2dd4bf; }
    .node-green { fill: #4ade80; }
    .wrench { stroke: #fff; stroke-width: 6; stroke-linecap: round; }
    .wrench-head { fill: #fff; }
    .check { fill: none; stroke: #fff; stroke-width: 5; stroke-linecap: round; stroke-linejoin: round; }
    .label { fill: rgba(255, 255, 255, .14); }
    .label-text { fill: #fff; font: 600 9.5px/1 system-ui, sans-serif; }
    .cal { fill: #fff; }
    .cal-top { fill: #f87171; }
    .cal-ring { fill: #33506f; }
    .cal-day { fill: var(--ca-navy, #1B4A7A); font: 800 18px/1 system-ui, sans-serif; }
    .dot-amber { fill: #fbbf24; }
    .dot-coral { fill: #f87171; }
    .dot-white { fill: rgba(255, 255, 255, .6); }
  `],
})
export class AuthIllustrationComponent {}
