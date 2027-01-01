import { ChangeDetectionStrategy, Component, ElementRef, inject, input, output, signal } from '@angular/core';
import { GstRatePick } from '../../Models/PurchaseModels';
import { FloatListDirective } from './float-list.directive';
import { pct, ratesText } from './gst-rate';

/**
 * The GST rate of a voucher line whose HSN has more than one rate (mock docs/mockups/finance-voucher-line.html): the rate in
 * use, or an amber "Choose". Enter, Space or the arrow down opens the rates, the arrows move, Enter takes one, Esc closes.
 */
@Component({
  selector: 'app-finance-gst-rate',
  standalone: true,
  imports: [FloatListDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button type="button" class="gr" [class.need]="rate() == null" [attr.name]="name()" role="combobox" aria-haspopup="listbox" [attr.aria-expanded]="open()"
            [attr.aria-label]="label() + ' GST rate' + (rate() == null ? ', choose' : ' ' + pct(rate()!))" (click)="toggle()" (keydown)="key($event)" (blur)="open.set(false)">
      <span>{{ rate() != null ? pct(rate()!) : long() ? 'Choose: ' + ratesText(rates()) : 'Choose' }}</span><i aria-hidden="true">▾</i>
    </button>
    @if (open()) {
      <div class="gl" role="listbox" floatList data-min="330">
        @for (r of rates(); track r.rate; let k = $index) {
          <div role="option" [class.on]="k === at()" [attr.aria-selected]="r.rate === rate()" (mousedown)="take(r, $event)">
            <b>{{ pct(r.rate) }}</b> @if (!r.isVerified) { <span class="nv">not verified</span> } @if (r.text) { <small>{{ r.text }}</small> }
          </div>
        }
      </div>
    }`,
  styles: `
    :host { display: block; position: relative; }
    .gr { width: 100%; min-height: 32px; display: flex; align-items: center; justify-content: space-between; gap: 4px; padding: 4px 7px; border: 1px solid var(--fin-line-strong); border-radius: 7px;
      background: var(--fin-surface); color: var(--fin-ink); font: inherit; white-space: nowrap; cursor: pointer; i { font-style: normal; font-size: 11px; color: var(--fin-muted); }
      &:focus-visible { outline: 2px solid var(--fin-focus); outline-offset: 0; } }
    .gr.need { border-color: var(--fin-warn); background: var(--fin-warn-tint); color: var(--fin-warn-ink); font-weight: 600; i { color: inherit; } }
    .gl { overflow: auto; text-align: left; background: var(--fin-surface); border: 1px solid var(--fin-line); border-radius: 8px; box-shadow: 0 6px 18px rgba(15, 45, 74, .14); }
    .gl > div { padding: 8px 11px; border-bottom: 1px solid var(--fin-line-2); cursor: pointer; font-size: 13px; color: var(--fin-ink); &:last-child { border: 0; } &.on, &:hover { background: var(--fin-tint); }
      font-weight: 400; b { color: var(--fin-pri-ink); font-weight: 700; } small { display: block; font-size: 11.5px; color: var(--fin-muted); white-space: normal; } }
    .nv { font-size: 10.5px; font-weight: 700; border-radius: 5px; padding: 1px 6px; background: var(--fin-warn-tint); color: var(--fin-warn-ink); }
    @media (max-width: 600px) { .gr { min-height: 42px; font-size: 15px; padding: 6px 10px; } .gl > div { padding: 12px; } }
  `,
})
export class FinanceGstRateComponent {
  private host: HTMLElement = inject(ElementRef<HTMLElement>).nativeElement;
  readonly rates = input.required<GstRatePick[]>();
  /** The rate in use; null = one has to be chosen. */
  readonly rate = input<number | null | undefined>(null);
  readonly name = input('');
  /** "Line 3", for screen readers. */
  readonly label = input('');
  /** Room for "Choose: 5% or 18%" (the phone form). */
  readonly long = input(false);
  readonly chosen = output<number>();
  readonly open = signal(false);
  readonly at = signal(0);
  readonly pct = pct;
  readonly ratesText = ratesText;

  toggle(): void {
    this.at.set(Math.max(0, this.rates().findIndex(r => +r.rate === this.rate())));
    this.open.set(!this.open());
    this.host.querySelector('button')?.focus();
  }
  take(r: GstRatePick | undefined, e?: Event): void {
    e?.preventDefault();
    this.open.set(false);
    if (r) this.chosen.emit(+r.rate);
  }
  key(e: KeyboardEvent): void {
    if (e.altKey || e.ctrlKey) return;
    if (!this.open()) { if (e.key === 'ArrowDown') { e.preventDefault(); this.toggle(); } return; }
    if (e.key === 'ArrowDown') this.at.set(Math.min(this.rates().length - 1, this.at() + 1));
    else if (e.key === 'ArrowUp') this.at.set(Math.max(0, this.at() - 1));
    else if (e.key === 'Enter' || e.key === ' ') this.take(this.rates()[this.at()]);
    else if (e.key === 'Escape') this.open.set(false);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
}
