import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { FinanceAuditTrailComponent } from './finance-audit-trail-component';
import { FinanceAuditVouchersComponent } from './finance-audit-vouchers-component';

/** Finance › Audit › Audit Trail: the vouchers, or with ?list=masters the masters. */
@Component({
  selector: 'app-finance-audit-page',
  standalone: true,
  imports: [FinanceAuditTrailComponent, FinanceAuditVouchersComponent],
  template: `@if (masters()) { <app-finance-audit-trail /> } @else { <app-finance-audit-vouchers /> }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceAuditPageComponent {
  private readonly params = toSignal(inject(ActivatedRoute).queryParamMap);
  readonly masters = computed(() => this.params()?.get('list') === 'masters');
}
