import { Injectable, inject, signal } from '@angular/core';
import { FinanceService } from '../../Services/finance-service';

/** How many vouchers wait for the person: the number on the Finance menu, asked again after a decision. */
@Injectable({ providedIn: 'root' })
export class FinanceApprovalCount {
  private api = inject(FinanceService);
  private asked = 0;
  readonly count = signal(0);

  refresh(): void {
    const ask = ++this.asked;
    this.api.approvalCount().subscribe({ next: r => { if (ask === this.asked) this.count.set(r.success ? r.data ?? 0 : 0); }, error: () => undefined });
  }
}
