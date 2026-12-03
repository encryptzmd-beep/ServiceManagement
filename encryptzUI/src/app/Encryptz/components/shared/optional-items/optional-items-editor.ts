import { ChangeDetectionStrategy, Component, computed, effect, input, model, signal } from '@angular/core';

/** One additional part as it is typed: the price stays text until it is saved. */
export interface OptionalItemRow { description: string; price: string; qty: string; }

/** The most parts one list holds (CrmRules.MaxOptionalItems). */
export const MAX_OPTIONAL_ITEMS = 30;

const cell = (value: string): string => value.replace(/[|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
const priceOf = (value: string): number => Number(value.replace(/[₹,\s]/g, ''));

/** The rows of a saved list "Description | Price | Quantity", one per line; a line that does not read keeps its text. */
export function optionalItemRows(text: string | null | undefined): OptionalItemRow[] {
  return (text ?? '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(line => {
    const [description = '', price = '', qty = ''] = line.split('|').map(p => p.trim());
    return { description, price, qty };
  });
}

/** The rows as the one text that is saved; rows without a description or a price are dropped. */
export function optionalItemsText(rows: readonly OptionalItemRow[]): string {
  return rows
    .map(r => ({ description: cell(r.description), price: cell(r.price), qty: cell(r.qty) }))
    // a new row comes with "1 Nos": it counts once a description or a price is typed
    .filter(r => r.description || r.price)
    .map(r => `${r.description} | ${r.price}${r.qty ? ` | ${r.qty}` : ''}`)
    .join('\n');
}

/** Why the list cannot be saved, or null (the same sentences as CrmRules.OptionalItemsProblem). */
export function optionalItemsProblem(text: string | null | undefined): string | null {
  const rows = optionalItemRows(text);
  if (rows.length > MAX_OPTIONAL_ITEMS) return `Up to ${MAX_OPTIONAL_ITEMS} additional parts can be listed`;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i], n = i + 1, price = priceOf(r.price);
    if (!r.description) return `Additional part ${n} needs a description`;
    if (r.description.length > 200) return `Additional part ${n}: the description is too long`;
    if (!r.price || !Number.isFinite(price) || price < 0) return `Additional part ${n} needs a price`;
    if (r.qty.length > 30) return `Additional part ${n}: the quantity is too long`;
  }
  return null;
}

/**
 * The IF REQUIRED parts of a quotation, or the default list on Print Settings: a row per part with
 * its description, price and quantity ("1 Nos", "1 Mtr"). The value is the saved text, one part per line.
 */
@Component({
  selector: 'app-optional-items-editor',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="oi">
      @if (rows().length) {
        <div class="oi-head" aria-hidden="true"><span>Description</span><span>Price</span><span>Quantity</span><span class="oi-amt">Amount</span><span></span></div>
      }
      @for (r of rows(); track $index; let i = $index) {
        <div class="oi-row">
          <input type="text" class="oi-desc" maxlength="200" placeholder="e.g. Outdoor Stand 1 Ton" [attr.aria-label]="'Part ' + (i + 1) + ' description'"
            [value]="r.description" [disabled]="disabled()" (input)="change(i, 'description', $any($event.target).value)" />
          <input type="text" inputmode="decimal" class="oi-price" maxlength="15" placeholder="Price" [attr.aria-label]="'Part ' + (i + 1) + ' price'"
            [value]="r.price" [disabled]="disabled()" (input)="change(i, 'price', $any($event.target).value)" />
          <input type="text" class="oi-qty" maxlength="30" placeholder="1 Nos" [attr.aria-label]="'Part ' + (i + 1) + ' quantity'"
            [value]="r.qty" [disabled]="disabled()" (input)="change(i, 'qty', $any($event.target).value)" />
          <span class="oi-amt">{{ amount(r) }}</span>
          @if (!disabled()) {
            <button type="button" class="oi-remove" (click)="remove(i)" [attr.aria-label]="'Remove part ' + (i + 1)">
              <span class="material-icons" aria-hidden="true">close</span>
            </button>
          } @else { <span></span> }
        </div>
      } @empty {
        <p class="oi-empty">{{ disabled() ? 'No additional parts.' : 'No additional parts yet.' }}</p>
      }
      @if (!disabled() && rows().length < max) {
        <button type="button" class="oi-add" (click)="add()"><span class="material-icons" aria-hidden="true">add</span>Add part</button>
      }
      @if (problem(); as p) { <span class="oi-error" role="alert">{{ p }}</span> }
    </div>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .oi { display: flex; flex-direction: column; gap: 6px; }
    .oi-head, .oi-row { display: grid; grid-template-columns: minmax(0, 1fr) 96px 96px 92px 30px; gap: 6px; align-items: center; }
    .oi-head { font-size: 11.5px; font-weight: 600; color: #64748b; }
    .oi-row input { width: 100%; min-width: 0; box-sizing: border-box; }
    .oi-price { text-align: right; }
    .oi-amt { text-align: right; font-variant-numeric: tabular-nums; font-size: 13px; }
    .oi-remove { display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px; padding: 0; border: 1px solid #e2e8f0;
      border-radius: 8px; background: #fff; color: #64748b; cursor: pointer;
      .material-icons { font-size: 17px; } &:hover { color: #b91c1c; border-color: #fca5a5; } }
    .oi-add { align-self: flex-start; display: inline-flex; align-items: center; gap: 4px; padding: 6px 10px; border: 1px dashed #94a3b8; border-radius: 8px;
      background: #fff; color: #1e3a8a; font: inherit; font-size: 13px; font-weight: 600; cursor: pointer;
      .material-icons { font-size: 17px; } &:hover { background: #f1f5f9; } }
    .oi-empty { margin: 0; font-size: 13px; color: #64748b; }
    .oi-error { font-size: 12px; color: #b91c1c; }
    /* a phone: the description on its own line, the price, quantity and amount under it */
    @media (max-width: 560px) {
      .oi-head { display: none; }
      .oi-row { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) 30px; padding-bottom: 8px; border-bottom: 1px solid #f1f5f9; }
      .oi-desc { grid-column: 1 / 3; }
      .oi-row > :nth-child(5) { grid-column: 3; grid-row: 1; }
      .oi-amt { grid-column: 1 / 3; }
    }
  `],
})
export class OptionalItemsEditorComponent {
  /** The saved text: Description | Price | Quantity, one part per line. */
  value = model<string>('');
  disabled = input(false);

  readonly max = MAX_OPTIONAL_ITEMS;
  readonly rows = signal<OptionalItemRow[]>([]);
  readonly problem = computed(() => optionalItemsProblem(this.value()));
  /** What this editor last wrote, so its own change does not reset the rows being typed. */
  private written: string | null = null;

  constructor() {
    effect(() => {
      const text = this.value() ?? '';
      if (text !== this.written) this.rows.set(optionalItemRows(text));
    });
  }

  amount(r: OptionalItemRow): string {
    const price = priceOf(r.price);
    if (!r.price.trim() || !Number.isFinite(price)) return '';
    const count = Number(r.qty.trim().match(/^\d+(\.\d+)?/)?.[0] ?? 1);
    return '₹ ' + (price * count).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  change(i: number, field: keyof OptionalItemRow, text: string): void {
    this.rows.update(rows => rows.map((r, n) => n === i ? { ...r, [field]: text } : r));
    this.write();
  }
  add(): void {
    if (this.rows().length >= this.max) return;
    this.rows.update(rows => [...rows, { description: '', price: '', qty: '1 Nos' }]);
  }
  remove(i: number): void {
    this.rows.update(rows => rows.filter((_, n) => n !== i));
    this.write();
  }

  private write(): void {
    this.written = optionalItemsText(this.rows());
    this.value.set(this.written);
  }
}
