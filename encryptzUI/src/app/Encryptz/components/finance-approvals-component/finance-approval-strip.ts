import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { APPROVAL_STATE, ApprovalRow } from '../../Models/ApprovalModels';
import { whenText } from './approval-rules';

/** On the page of a voucher: it waits for approval (or was sent back, with the reason) and is not in the books. */
@Component({
  selector: 'app-finance-approval-strip',
  standalone: true,
  imports: [RouterLink],
  template: `
    @let r = row();
    <div class="strip" role="note">
      @if (r.state === S.sentBack) { <span><b>Sent back by {{ r.decidedByName }}, {{ when(r.decidedAt) }}:</b> {{ r.reason }}</span> }
      @else { <span><b>Waiting for approval by {{ r.roleName || 'the approver' }}.</b> {{ r.isChange ? 'The books keep ' + r.voucherNo + ' as it was until the change is approved.' : 'Not in the books yet: the number is given when it is approved.' }}</span> }
      <a class="btn sm" routerLink="/finance/audit/approvals" [queryParams]="{ s: r.state === S.sentBack ? 2 : null, at: 'R' + r.id }">Open in Approvals</a>
    </div>`,
  styles: `
    .strip { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; background: var(--fin-warn-tint); border: 1px solid var(--fin-warn-line); border-radius: 8px; padding: 9px 12px; margin-bottom: 12px; color: var(--fin-warn-ink); font-size: 12.5px; overflow-wrap: anywhere; }
    .btn { margin-left: auto; text-decoration: none; }
    @media (max-width: 600px) { .btn { margin-left: 0; } }`,
  styleUrl: '../finance-shell-component/finance-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceApprovalStripComponent {
  readonly row = input.required<ApprovalRow>();
  readonly S = APPROVAL_STATE;
  readonly when = whenText;
}
