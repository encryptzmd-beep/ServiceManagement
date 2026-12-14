import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** The end of something, in the middle of the page: done, failed or still working, with its words and buttons. */
@Component({
  selector: 'app-pay-state',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="ps" role="status">
      <i [attr.data-kind]="kind()" aria-hidden="true">{{ kind() === 'ok' ? '✓' : kind() === 'failed' ? '!' : '' }}</i>
      <h2>{{ title() }}</h2>
      <ng-content />
    </section>
  `,
  styles: [`
    :host { display: block; container-type: inline-size; color: #0f1b3d; }
    .ps { padding: 50px 16px; text-align: center; }
    i { display: inline-grid; place-items: center; box-sizing: border-box; width: 40px; height: 40px; margin-bottom: 14px; border-radius: 50%; color: #fff; font-size: 20px; font-style: normal; font-weight: 700; }
    i[data-kind=ok] { background: #1e7a45; }
    i[data-kind=failed] { background: #d42b2b; }
    i[data-kind=busy] { border: 4px solid #cfd8e3; border-top-color: #1b4a7a; animation: ps-turn 1s linear infinite; }
    @keyframes ps-turn { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { i[data-kind=busy] { animation: none; } }
    h2 { margin: 0 0 8px; font-size: 18px; font-weight: 700; overflow-wrap: anywhere; }
    :host ::ng-deep p { margin: 0 0 12px; color: #4d5a70; line-height: 1.5; }
    :host ::ng-deep .pst-btn { display: inline-block; margin: 6px 5px 0; padding: 10px 18px; background: #fff; border: 1px solid #cfd8e3; border-radius: 6px; color: #0f1b3d; font: inherit; font-weight: 600; text-decoration: none; cursor: pointer; }
    :host ::ng-deep .pst-btn.red { background: #d42b2b; border-color: #d42b2b; color: #fff; }
    :host ::ng-deep .pst-btn:disabled { opacity: .6; cursor: default; }
    :host ::ng-deep .pst-btn:focus-visible { outline: 2px solid #1b4a7a; outline-offset: 2px; }
    @container (max-width: 560px) { .ps { padding: 36px 6px; } :host ::ng-deep .pst-btn { display: block; box-sizing: border-box; width: 100%; min-height: 44px; margin: 8px 0; } }
  `],
})
export class PayStateComponent {
  readonly kind = input.required<'ok' | 'failed' | 'busy'>();
  readonly title = input.required<string>();
}
