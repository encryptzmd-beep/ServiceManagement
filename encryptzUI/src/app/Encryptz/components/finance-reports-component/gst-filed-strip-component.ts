import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { GstFiledStatus } from '../../Models/GstFiledModels';
import { FinanceService } from '../../Services/finance-service';
import { dmy } from '../finance-vouchers-component/voucher-rules';
import { figuresText, markPeriod, returnName } from './gst-filed-rules';
import { GstMarkFiledComponent } from './gst-mark-filed-component';

/** On GSTR-1 and GSTR-3B (page 53): whether the return is marked as filed, as filed and now, and the button that marks it. */
@Component({
  selector: 'app-gst-filed-strip',
  standalone: true,
  imports: [RouterLink, GstMarkFiledComponent],
  template: `
    @if (status(); as s) {
      @if (s.filed; as f) {
        <div class="note fs" role="status">
          @if (own()) {
            <span class="pill ok">Filed {{ dmy(f.filedOn) }}</span>
            @if (f.changes) { <b>{{ f.changes }} document{{ f.changes === 1 ? '' : 's' }} changed since.</b> As filed: {{ text(f) }}. Now: {{ text(s.now!) }}. <a [routerLink]="'/finance/gst/filed'" [queryParams]="link()">See the changes</a> }
            @else { @if (f.arn) { ARN {{ f.arn }}. } As filed: {{ text(f) }}. Nothing changed since. }
          } @else { <span class="pill ok">Filed</span> {{ name() }} is filed for {{ period(f) }}. }
        </div>
      } @else if (s.over) {
        <div class="note fs"><span class="pill">Not filed</span> {{ name() }} of this period is not marked as filed; it is usually due {{ dmy(s.due) }}. @if (canEdit()) { <button type="button" class="btn sm" (click)="marking.set(true)">Mark filed</button> }</div>
      }
      @if (marking()) { <app-gst-mark-filed [gstin]="gstin()" [ym]="ym()" [quarter]="quarter()" [type]="type()" [branches]="branches()" (done)="marking.set(false); load()" (closed)="marking.set(false)" /> }
    }`,
  styleUrls: ['../finance-shell-component/finance-page.scss', './gst-filed-shared.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GstFiledStripComponent {
  private api = inject(FinanceService);

  readonly gstin = input.required<string>();
  readonly ym = input.required<number>();
  readonly quarter = input(false);
  readonly type = input.required<number>();
  readonly branches = input('');
  readonly canEdit = input(false);
  /** The return as loaded: a new one asks again. */
  readonly of = input<unknown>(null);

  readonly status = signal<GstFiledStatus | null>(null);
  readonly marking = signal(false);
  readonly name = computed(() => returnName(this.type()));
  readonly own = computed(() => { const s = this.status(); return !!s?.filed && s.filed.fromDate.slice(0, 10) === s.from.slice(0, 10) && s.filed.toDate.slice(0, 10) === s.to.slice(0, 10); });
  readonly link = computed(() => { const ym = this.ym(), y = Math.floor(ym / 100); return { g: this.gstin(), fy: ym % 100 >= 4 ? y : y - 1, q: this.quarter() ? 1 : 0, v: 'changes' }; });
  readonly dmy = dmy;
  readonly period = markPeriod;
  readonly text = (f: Parameters<typeof figuresText>[1]) => figuresText(this.type(), f);
  private asked = 0;

  constructor() { effect(() => { this.of(); this.gstin(); this.ym(); this.quarter(); untracked(() => this.load()); }); }

  load(): void {
    const ask = ++this.asked;
    this.api.gstFiledStatus({ gstin: this.gstin(), ym: this.ym(), quarter: this.quarter(), type: this.type() }).subscribe({
      next: r => { if (ask === this.asked) this.status.set(r.success ? r.data ?? null : null); },
      error: () => { if (ask === this.asked) this.status.set(null); },
    });
  }
}
