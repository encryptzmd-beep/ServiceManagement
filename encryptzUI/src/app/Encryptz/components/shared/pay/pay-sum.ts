import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { PayItem } from '../../../Services/online-payment';
import { money, payTotal } from './pay-helpers';

/** What is paid: the plans, the GST and the total. */
@Component({
  selector: 'app-pay-sum',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <table><tbody>
      @for (l of sum().lines; track $index) { <tr><td>{{ l.text }}</td><td class="n">{{ money(l.amount) }}</td></tr> }
      <tr class="g"><td>{{ label() }}</td><td class="n">{{ money(sum().total) }}</td></tr>
    </tbody></table>
  `,
  styles: [`
    :host { display: block; color: #0f1b3d; }
    table { width: 100%; border-collapse: collapse; font-size: 14px; }
    td { padding: 6px 8px; border: 0; text-align: left; }
    td.n { text-align: right; white-space: nowrap; }
    .g td { padding-top: 10px; border-top: 1px solid #cfd8e3; font-size: 16px; font-weight: 700; }
  `],
})
export class PaySumComponent {
  readonly items = input.required<Pick<PayItem, 'moduleName' | 'planName' | 'billingCycle' | 'price' | 'gstPercent'>[]>();
  readonly buyerState = input('');
  readonly sellerState = input('');
  readonly label = input('To pay');
  readonly sum = computed(() => payTotal(this.items(), this.buyerState(), this.sellerState()));
  readonly money = money;
}
