import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, afterNextRender, inject, input, output, viewChild } from '@angular/core';
import { LedgerRowDto } from '../../Models/FinanceModels';
import { FinanceLedgersComponent, LedgerPopupRequest } from './finance-ledgers-component';

/** Alt+C in a ledger picker opens the ledger popup (true); the key is Alt+C with no other modifier. */
export function isCreateKey(e: KeyboardEvent): boolean {
  return e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key.toLowerCase() === 'c';
}

/**
 * Alt+C from any ledger picker (approved mock docs/mockups/finance-ledger-quick-create.html): the full Ledger form of
 * Masters › Ledgers in a popup over the page. The page behind is not left or reloaded, so nothing typed there is lost.
 * Save and use emits the new ledger (the picker puts it in its box); Close / Esc emits closed.
 * Every key pressed in the popup stops here: Ctrl+A, Esc, Alt+G … never reach the page behind.
 */
@Component({
  selector: 'app-ledger-popup',
  standalone: true,
  imports: [FinanceLedgersComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown)': 'onKey($event)' },
  template: `
    <div class="lpop-bg"></div>
    <div class="lpop" role="dialog" aria-modal="true" aria-labelledby="lp-title">
      <app-finance-ledgers [popup]="request()" (created)="created.emit($event)" (closed)="closed.emit()" />
    </div>
  `,
  styles: [`
    :host { position: fixed; inset: 0; z-index: 1500; display: block; }
    .lpop-bg { position: absolute; inset: 0; background: rgba(15, 27, 61, .4); }
    .lpop { position: absolute; left: 50%; top: 24px; bottom: 24px; transform: translateX(-50%); width: min(1180px, calc(100vw - 48px));
      background: var(--fin-fill); border-radius: 12px; overflow: hidden; box-shadow: 0 12px 36px rgba(15, 45, 74, .3); display: flex; flex-direction: column; }
    .lpop > app-finance-ledgers { flex: 1; min-height: 0; display: block; }
    @media (max-width: 600px) { .lpop { inset: 0; transform: none; width: auto; border-radius: 0; } }
  `],
})
export class LedgerPopupComponent implements OnDestroy {
  private el = inject(ElementRef<HTMLElement>);
  readonly request = input.required<LedgerPopupRequest>();
  readonly created = output<LedgerRowDto>();
  readonly closed = output<void>();
  private form = viewChild(FinanceLedgersComponent);

  /** On top of everything (the app header too): the popup is moved to the end of <body>; it is taken away when closed. */
  constructor() { afterNextRender(() => document.body.appendChild(this.el.nativeElement)); }
  ngOnDestroy(): void { this.el.nativeElement.remove(); }

  onKey(e: KeyboardEvent): void {
    // the ledger form's own boxes (group search) handle Esc / Enter first and stop them
    if (!e.defaultPrevented) this.form()?.popupKey(e);
    e.stopPropagation();
  }
}
