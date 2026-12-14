import { ChangeDetectionStrategy, Component, model } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { GST_STATES } from '../../../Platform/billing/billing-helpers';
import { PayBuyer } from '../../../Services/online-payment';

/** Who the GST invoice is made out to. Typing a GSTIN chooses its state. */
@Component({
  selector: 'app-bill-to',
  standalone: true,
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="bt" role="group" aria-label="Bill to">
      <label class="w2">Name on the bill *
        <input name="billName" maxlength="200" autocomplete="organization" [ngModel]="buyer().name" (ngModelChange)="patch({ name: $event })" /></label>
      <label>State *
        <select name="billState" [ngModel]="buyer().stateCode" (ngModelChange)="patch({ stateCode: $event })">
          <option value="">Choose the state</option>
          @for (s of states; track s.code) { <option [value]="s.code">{{ s.name }}</option> }
        </select></label>
      <label>GSTIN
        <input name="billGstin" maxlength="15" autocapitalize="characters" autocomplete="off" placeholder="If registered" [ngModel]="buyer().gstin" (ngModelChange)="onGstin($event)" /></label>
      <label class="w2">Billing address *
        <input name="billAddress" maxlength="400" autocomplete="street-address" [ngModel]="buyer().address" (ngModelChange)="patch({ address: $event })" /></label>
    </div>
  `,
  styles: [`
    :host { display: block; container-type: inline-size; }
    .bt { display: grid; grid-template-columns: repeat(4, 1fr); gap: 16px; }
    .w2 { grid-column: span 2; }
    label { min-width: 0; font-size: 13px; font-weight: 600; color: #0f1b3d; }
    input, select { display: block; box-sizing: border-box; width: 100%; margin-top: 5px; padding: 10px 12px; background: #fff; border: 1px solid #cfd8e3;
      border-radius: 6px; color: #0f1b3d; font: inherit; font-size: 14px; font-weight: 400; }
    input:focus, select:focus { border-color: #1b4a7a; outline: 2px solid #c5d6e8; }
    @container (max-width: 900px) { .bt { grid-template-columns: repeat(2, 1fr); } }
    @container (max-width: 520px) { .bt { grid-template-columns: minmax(0, 1fr); } .w2 { grid-column: auto; } input, select { font-size: 16px; } }
  `],
})
export class BillToComponent {
  readonly buyer = model.required<PayBuyer>();
  readonly states = GST_STATES;

  patch(change: Partial<PayBuyer>): void { this.buyer.set({ ...this.buyer(), ...change }); }

  onGstin(value: string): void {
    const gstin = value.toUpperCase();
    const code = gstin.trim().slice(0, 2);
    this.patch(this.states.some(s => s.code === code) ? { gstin, stateCode: code } : { gstin });
  }
}
