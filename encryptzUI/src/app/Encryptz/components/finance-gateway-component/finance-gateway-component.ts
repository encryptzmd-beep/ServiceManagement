import { ChangeDetectionStrategy, Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Observable, map } from 'rxjs';
import { AuthService } from '../../Auth/auth-service';
import { ApiResponse } from '../../Models/ApiModels';
import { FinanceMe } from '../../Models/FinanceModels';
import { GatewayParts, GatewayVoucher } from '../../Models/GatewayModels';
import { FinanceService } from '../../Services/finance-service';
import { sinceText } from '../finance-approvals-component/approval-rules';
import { money } from '../finance-ledgers-component/finance-masters';
import { newPath } from '../finance-reports-component/ledger-report-rules';
import { dmy } from '../finance-vouchers-component/voucher-rules';
import { TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { Loaded, PART_NAME, PartId, alertsOf, entryKeys, mayView, partsOf, signed, typeText, voucherPage } from './gateway-rules';

/**
 * Finance › Gateway, the Finance home (approved mock docs/mockups/finance-gateway.html): money today, what needs attention, the voucher keys
 * and the last vouchers, of the branch chosen at the top. Every figure comes from its report and opens it. Each part is asked by itself and only
 * with the right of its report: a slow or failing one leaves the rest. F4–F9 and Alt+G are keys of the Finance menu (finance-shell).
 */
@Component({
  selector: 'app-finance-gateway',
  standalone: true,
  imports: [RouterLink, TransactionToolbarComponent],
  templateUrl: './finance-gateway-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-gateway-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceGatewayComponent implements OnDestroy {
  private api = inject(FinanceService);
  private router = inject(Router);
  private auth = inject(AuthService);

  readonly money = money;
  readonly signed = signed;
  readonly typeText = typeText;
  readonly newPath = newPath;
  readonly today = new Date();
  readonly todayText = dmy(`${this.today.getFullYear()}-${String(this.today.getMonth() + 1).padStart(2, '0')}-${String(this.today.getDate()).padStart(2, '0')}`);
  readonly back = { back: '/finance/gateway', backName: 'Gateway' };

  readonly me = signal<FinanceMe | null>(null);
  readonly error = signal('');
  readonly data = signal<Loaded>({});
  readonly waiting = signal<ReadonlySet<PartId>>(new Set());
  readonly failed = signal<ReadonlySet<PartId>>(new Set());

  readonly parts = computed(() => { const me = this.me(); return me?.enabled ? partsOf(me) : []; });
  readonly figures = computed(() => {
    const has = new Set(this.parts()), m = this.data().money, d = this.data().dues;
    const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
    const late = (v: number) => +v ? { sub: `${money(v)} overdue`, bad: true } : { sub: 'nothing overdue', bad: false };
    return [
      ...(has.has('money') ? [
        { name: 'Cash in hand', part: 'money' as PartId, value: m ? signed(m.cash) : null, sub: m ? count(m.cashLedgers, 'cash ledger', 'cash ledgers') : '', bad: false, neg: !!m && +m.cash < 0, path: '/finance/reports/cash-bank', query: {} },
        { name: 'Bank', part: 'money' as PartId, value: m ? signed(m.bank) : null, sub: m ? count(m.bankLedgers, 'account', 'accounts') : '', bad: false, neg: false, path: '/finance/reports/cash-bank', query: {} },
      ] : []),
      ...(has.has('dues') ? [
        { name: 'To receive', part: 'dues' as PartId, value: d ? signed(d.receive) : null, ...(d ? late(d.receiveOverdue) : { sub: '', bad: false }), neg: false, path: '/finance/reports/outstanding', query: {} },
        { name: 'To pay', part: 'dues' as PartId, value: d ? signed(d.pay) : null, ...(d ? late(d.payOverdue) : { sub: '', bad: false }), neg: false, path: '/finance/reports/outstanding', query: { s: 'C' } },
      ] : []),
    ];
  });
  readonly alerts = computed(() => alertsOf(this.data(), this.today));
  private readonly asks = computed(() => this.parts().filter(p => p !== 'recent'));
  readonly checking = computed(() => this.asks().some(p => this.waiting().has(p)));
  /** The parts that could not be read, by name: never "nothing needs attention" when it is not known. */
  readonly missed = computed(() => this.asks().filter(p => this.failed().has(p)).map(p => PART_NAME[p]).join(', '));
  readonly keys = computed(() => entryKeys(this.me()));
  readonly recent = computed(() => (this.data().recent ?? []).map(v => ({ ...v, page: voucherPage(v, this.me()), when: sinceText(v.createdAt, this.today) })));
  readonly canDaybook = computed(() => mayView(this.me(), 'daybook'));
  readonly pill = computed(() => [this.auth.selectedLocationName(), this.todayText].filter(Boolean).join(' · '));

  private gone = false;

  constructor() { this.start(); }
  ngOnDestroy(): void { this.gone = true; }

  start(): void {
    this.error.set('');
    this.api.me().subscribe({
      next: r => {
        if (this.gone) return;
        if (!r.success || !r.data) { this.error.set(r.message || 'Could not open Finance.'); return; }
        this.me.set(r.data);
        this.load(this.parts());
      },
      error: e => this.error.set(e?.error?.message || 'Could not open Finance. Check the connection.'),
    });
  }

  private ask(part: PartId): Observable<ApiResponse<unknown>> {
    return part === 'approvals' ? this.api.approvals({ state: 1, type: null, branch: null, madeBy: null, search: null, skip: 0, take: 1 }).pipe(map(r => ({ ...r, data: r.data?.counts }))) : this.api.gateway(part as keyof GatewayParts);
  }

  load(parts: PartId[]): void {
    const mark = (s: ReadonlySet<PartId>, p: PartId, on: boolean) => { const x = new Set(s); if (on) x.add(p); else x.delete(p); return x; };
    for (const p of parts) {
      this.waiting.update(s => mark(s, p, true));
      this.failed.update(s => mark(s, p, false));
      const done = (data: unknown) => {
        if (this.gone) return;
        this.waiting.update(s => mark(s, p, false));
        if (data == null) this.failed.update(s => mark(s, p, true));
        else this.data.update(d => ({ ...d, [p]: data }));
      };
      this.ask(p).subscribe({ next: r => done(r.success ? r.data : null), error: () => done(null) });
    }
  }
  retry(): void { this.load(this.parts().filter(p => this.failed().has(p))); }

  open(v: GatewayVoucher & { page: { path: string; param: string } | null }): void {
    if (v.page) this.router.navigate([v.page.path], { queryParams: { [v.page.param]: v.voucherId, ...this.back } });
  }
  /** Find: Search everything (Ctrl+K), opened by the shell. */
  onFind(): void { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true })); }
}
