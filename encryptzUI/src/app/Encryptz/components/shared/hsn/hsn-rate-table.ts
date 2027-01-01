import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { HsnRate } from '../../../Models/HsnModels';
import { cessText, condText, dmy, inForce, todayIso } from './hsn-rules';

/** The rates of one code and their history, newest first; those in force today in bold, later ones marked. */
@Component({
  selector: 'app-hsn-rate-table',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
  @if (rates().length === 0) { <p class="none">No rate yet: vouchers will ask for the rate.</p> }
  @else {
    <table class="hist">
      <thead><tr><th>From</th><th class="to">To</th><th>When</th><th class="r">GST</th><th>Cess</th>@if (showSource()) { <th>Source</th> }</tr></thead>
      <tbody>
        @for (r of rates(); track r.hsnSacRateId) {
          <tr [class.now]="state(r) === 'now'" [class.old]="state(r) === 'old'" [class.fut]="state(r) === 'fut'">
            <td>{{ d(r.fromDate) }}@if (r.toDate) { <span class="to-sm">to {{ d(r.toDate) }}</span> }</td><td class="to">{{ r.toDate ? d(r.toDate) : '—' }}</td>
            <td>{{ cond(r) }}@if (state(r) === 'fut') { <span class="tag fut">coming</span> }</td>
            <td class="r rate">{{ +r.gstRate.toFixed(3) }}%</td><td>{{ cess(r) }}</td>
            @if (showSource()) { <td class="tiny">{{ r.source || '—' }}@if (!r.isVerified) { <span class="tag nv">Not verified</span> }</td> }
          </tr>
        }
      </tbody>
    </table>
  }`,
  styles: [`
    .hist { width: 100%; border-collapse: collapse; font-size: 12.5px; }
    th { text-align: left; font-size: 10.5px; text-transform: uppercase; letter-spacing: .05em; color: #8a96a8; padding: 6px 8px; border-bottom: 1px solid #eef1f5; }
    td { padding: 7px 8px; border-bottom: 1px solid #f2f4f7; vertical-align: top; }
    td:nth-child(1), td:nth-child(2) { white-space: nowrap; }
    .r { text-align: right; } .rate { font-weight: 700; white-space: nowrap; }
    tr.now td { font-weight: 600; color: #0f1b3d; } tr.old td { color: #8a96a8; } tr.fut td { background: #fdf8ec; }
    .tiny { font-size: 11.5px; color: #5a6578; }
    .tag { display: inline-block; margin-left: 6px; font-size: 10.5px; font-weight: 700; border-radius: 10px; padding: 0 7px; }
    .tag.nv { background: #fef3c7; color: #92400e; } .tag.fut { background: #fde8c8; color: #8a4b0f; }
    .none { color: #8a96a8; font-size: 12.5px; }
    .to-sm { display: none; }
    @media (max-width: 600px) {
      th, td { padding: 6px 4px; } .to { display: none; }
      .to-sm { display: block; font-size: 11px; color: #8a96a8; }
      td.tiny { word-break: break-word; }
    }
  `],
})
export class HsnRateTableComponent {
  readonly rates = input<HsnRate[]>([]);
  readonly showSource = input(true);
  readonly asOn = input(todayIso());
  readonly d = dmy;
  readonly cond = condText;
  readonly cess = cessText;
  private readonly on = computed(() => this.asOn());
  state(r: HsnRate): 'now' | 'old' | 'fut' { return inForce(r, this.on()) ? 'now' : r.fromDate.slice(0, 10) > this.on() ? 'fut' : 'old'; }
}
