import { ChangeDetectionStrategy, Component, ElementRef, HostListener, OnDestroy, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Observable, firstValueFrom } from 'rxjs';
import { ApiResponse } from '../../Models/ApiModels';
import { APPROVAL_STATE, ApprovalCounts, ApprovalDetail, ApprovalPage, ApprovalQuery, ApprovalRow } from '../../Models/ApprovalModels';
import { FinanceMe } from '../../Models/FinanceModels';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { exportExcel } from '../crm-reports-component/crm-export';
import { isoDate } from '../finance-audit-trail-component/finance-audit-trail-component';
import { money } from '../finance-ledgers-component/finance-masters';
import { FinancePrintDoc, FinancePrintService } from '../finance-shell-component/finance-print';
import { dmy } from '../finance-vouchers-component/voucher-rules';
import { TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { APPROVAL_TYPES, daysSince, sinceText, stateText, voucherText, whenText } from './approval-rules';
import { FinanceApprovalCount } from './finance-approval-count';

const keyOf = (r: Pick<ApprovalRow, 'kind' | 'id'>) => r.kind + r.id;

/**
 * Finance › Audit › Approvals (approved mock docs/mockups/finance-approvals.html): every voucher that waits for approval, of the branches the
 * person may open. The approver role of a voucher (or the tenant admin) approves it or sends it back with a reason; the person who entered it
 * sees their own ones, corrects or withdraws them. A payment, purchase or journal is not in the books until it is approved.
 * Keys: ↑ ↓ / PgUp PgDn move, Enter opens the voucher, Alt+O approve, Alt+B send back, Ctrl+F find, Alt+P print, Alt+E Excel.
 */
@Component({
  selector: 'app-finance-approvals',
  standalone: true,
  imports: [FormsModule, TransactionToolbarComponent],
  templateUrl: './finance-approvals-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', '../finance-audit-trail-component/finance-audit-trail-component.scss', './finance-approvals-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceApprovalsComponent implements OnDestroy {
  static readonly TAKE = 100;
  static readonly PAGE = 500;
  static readonly MOST = 5000;

  private api = inject(FinanceService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);
  private toasts = inject(ToastService);
  private ask = inject(DialogService);
  private menuCount = inject(FinanceApprovalCount);

  readonly S = APPROVAL_STATE;
  readonly types = APPROVAL_TYPES;
  readonly dmy = dmy;
  readonly money = money;
  readonly keyOf = keyOf;
  readonly voucherText = voucherText;
  readonly stateText = stateText;
  readonly when = whenText;
  readonly today = new Date();
  since(at: string | null | undefined): string { return sinceText(at, this.today); }

  readonly me = signal<FinanceMe | null>(null);
  readonly loading = signal(true);
  readonly more = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');

  /** 1 waiting, 2 sent back, 3 approved, 0 all. */
  readonly state = signal(1);
  readonly type = signal(0);
  readonly branch = signal(0);
  readonly madeBy = signal(0);
  readonly search = signal('');

  readonly page = signal<ApprovalPage | null>(null);
  readonly rows = signal<ApprovalRow[]>([]);
  readonly hasMore = signal(false);
  readonly selectedKey = signal<string | null>(null);
  readonly detail = signal<ApprovalDetail | null>(null);
  readonly detailError = signal('');
  /** Phone and tablet: the voucher opens in place of the list. */
  readonly phoneOpen = signal(false);
  /** The reason box of Send back is open. */
  readonly asking = signal(false);
  readonly reason = signal('');
  readonly reasonMissing = signal(false);

  readonly counts = computed<ApprovalCounts | null>(() => this.page()?.counts ?? null);
  readonly selected = computed(() => this.rows().find(r => keyOf(r) === this.selectedKey()) ?? null);
  /** Decided only on the voucher that is open on the right, as it is there. */
  readonly canDecide = computed(() => { const r = this.detail()?.row; return !!r && keyOf(r) === this.selectedKey() && r.canDecide && r.state === APPROVAL_STATE.waiting && !this.busy(); });
  /** The person who entered it: correct or withdraw it while it is not approved. A purchase order is changed on its own page. */
  readonly canCorrect = computed(() => { const r = this.detail()?.row; return !!r && r.isMine && (r.state === APPROVAL_STATE.waiting || r.state === APPROVAL_STATE.sentBack) && !this.busy(); });
  readonly chips = computed(() => {
    const c = this.counts();
    return [{ id: 1, name: 'Waiting', n: c?.waiting }, { id: 2, name: 'Sent back', n: c?.sentBack }, { id: 3, name: 'Approved', n: null }, { id: 0, name: 'All', n: null }];
  });
  readonly boxes = computed(() => {
    const c = this.counts(), days = c?.oldest ? daysSince(c.oldest, this.today) : null;
    return [
      { name: 'Waiting for me', figure: c?.forMe ?? '…', text: c ? money(c.forMeAmount) : '' }, { name: 'Sent back', figure: c?.sentBack ?? '…', text: 'not corrected yet' },
      { name: 'Oldest waiting', figure: !c ? '…' : days ?? '—', text: days == null ? '' : days === 1 ? 'day' : 'days' },
    ];
  });
  readonly sinceTitle = computed(() => this.state() === 1 ? 'Waiting since' : this.state() === 2 ? 'Sent back' : this.state() === 3 ? 'Approved' : 'State');
  readonly pill = computed(() => { const n = this.counts()?.forMe ?? 0; return n ? `${n} waiting for you` : 'Nothing waiting for you'; });
  readonly filtered = computed(() => !!(this.type() || this.branch() || this.madeBy() || this.search().trim()));
  readonly position = computed(() => {
    const list = this.rows(), at = list.findIndex(r => keyOf(r) === this.selectedKey());
    return { prev: at > 0 ? list[at - 1] : null, next: at >= 0 && at < list.length - 1 ? list[at + 1] : null };
  });

  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private asked = 0;

  constructor() {
    const q = this.route.snapshot.queryParamMap, s = q.get('s');
    if (s && /^[0-3]$/.test(s)) this.state.set(+s);
    this.type.set(Number(q.get('v')) || 0); this.branch.set(Number(q.get('l')) || 0); this.madeBy.set(Number(q.get('u')) || 0);
    this.search.set(q.get('q') ?? '');
    this.api.me().subscribe({ next: r => this.me.set(r.data ?? null), error: () => undefined });
    // back from a voucher: as many rows as there were, on the same one
    this.load(Math.min(FinanceApprovalsComponent.PAGE, Math.max(FinanceApprovalsComponent.TAKE, Number(q.get('n')) || 0)), q.get('at'));
  }
  ngOnDestroy(): void { if (this.searchTimer) clearTimeout(this.searchTimer); this.asked++; }

  private query(skip = 0, take = FinanceApprovalsComponent.TAKE): ApprovalQuery {
    return { state: this.state(), type: this.type() || null, branch: this.branch() || null, madeBy: this.madeBy() || null, search: this.search().trim() || null, skip, take };
  }
  /** The filters as the address keeps them, so that Back from a voucher comes to the same list. */
  private params(): Record<string, string | number | null> {
    return { s: this.state() === 1 ? null : this.state(), v: this.type() || null, l: this.branch() || null, u: this.madeBy() || null, q: this.search().trim() || null, at: null, n: null };
  }

  load(take = FinanceApprovalsComponent.TAKE, at: string | null = null): void {
    const ask = ++this.asked;
    this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: this.params() });
    this.loading.set(true);
    this.error.set('');
    this.api.approvals(this.query(0, take)).subscribe({
      next: r => {
        if (ask !== this.asked) return;      // an older answer
        this.loading.set(false);
        if (!r.success || !r.data) { this.rows.set([]); this.hasMore.set(false); this.select(null, false); this.error.set(r.message || 'Could not load the approvals.'); return; }
        this.page.set(r.data);
        this.rows.set(r.data.rows);
        this.hasMore.set(r.data.hasMore);
        this.select(r.data.rows.find(x => keyOf(x) === at) ?? r.data.rows[0] ?? null, false);
        if (at) this.scrollSel();
      },
      error: e => {
        if (ask !== this.asked) return;
        this.loading.set(false);
        this.error.set(e?.error?.message || 'Could not load the approvals. Please try again.');
      },
    });
  }

  loadMore(): void {
    const ask = this.asked;
    if (this.more()) return;
    this.more.set(true);
    this.api.approvals(this.query(this.rows().length)).subscribe({
      next: r => {
        this.more.set(false);
        if (ask !== this.asked) return;
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load more.', 'error'); return; }
        const have = new Set(this.rows().map(keyOf));
        this.rows.set([...this.rows(), ...r.data.rows.filter(x => !have.has(keyOf(x)))]);
        this.hasMore.set(r.data.hasMore);
      },
      error: () => { this.more.set(false); this.toasts.flash('Could not load more. Please try again.', 'error'); },
    });
  }

  // ── filters ──

  setState(v: number): void { this.state.set(v); this.load(); }
  setType(v: number): void { this.type.set(+v); this.load(); }
  setBranch(v: number): void { this.branch.set(+v); this.load(); }
  setMadeBy(v: number): void { this.madeBy.set(+v); this.load(); }
  setSearch(v: string): void {
    this.search.set(v);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.load(), 350);
  }

  // ── one voucher ──

  select(r: ApprovalRow | null, open = true): void {
    const key = r ? keyOf(r) : null;
    this.closeReason();
    this.selectedKey.set(key);
    this.detail.set(null);
    this.detailError.set('');
    if (!r) { this.phoneOpen.set(false); return; }
    if (open) this.phoneOpen.set(true);
    this.api.approval(r.kind, r.id).subscribe({
      next: x => { if (this.selectedKey() !== key) return; if (x.success && x.data) this.detail.set(x.data); else this.detailError.set(x.message || 'Could not open it.'); },
      error: () => { if (this.selectedKey() === key) this.detailError.set('Could not open it. Please try again.'); },
    });
  }
  back(): void { this.phoneOpen.set(false); this.closeReason(); this.scrollSel(); }
  onPrevious(): void { this.step(this.position().prev); }
  onNext(): void { this.step(this.position().next); }
  private step(r: ApprovalRow | null): void { if (r) { this.select(r, false); this.scrollSel(); } }
  onFind(): void { this.phoneOpen.set(false); setTimeout(() => (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus()); }

  // ── approve, send back, withdraw, correct ──

  approve(): void {
    const r = this.detail()?.row;
    if (!r || !this.canDecide()) return;
    this.act(this.api.approvalApprove(r.kind, r.id, r.version), `${r.typeName} approved.`);
  }
  askReason(): void {
    if (!this.canDecide()) return;
    this.reason.set('');
    this.reasonMissing.set(false);
    this.asking.set(true);
    setTimeout(() => (this.host.nativeElement.querySelector('[name="reason"]') as HTMLElement | null)?.focus());
  }
  private sideHidden(): boolean { const side = this.host.nativeElement.querySelector('.side') as HTMLElement | null; return !!side && getComputedStyle(side).display === 'none'; }
  closeReason(): void { this.asking.set(false); this.reasonMissing.set(false); }
  sendBack(): void {
    const r = this.detail()?.row, why = this.reason().trim();
    if (!r || !this.canDecide()) return;
    if (!why) { this.reasonMissing.set(true); return; }
    this.act(this.api.approvalSendBack(r.kind, r.id, r.version, why), 'Sent back.');
  }
  async withdraw(): Promise<void> {
    const r = this.detail()?.row;
    if (!r || r.kind !== 'R' || !this.canCorrect()) return;
    if (!(await this.ask.confirm(r.isChange ? `Withdraw the change of ${r.voucherNo}? The books keep it as it is.` : `Withdraw this ${(r.typeName ?? 'voucher').toLowerCase()} of ${money(r.amount)}? It will not be entered in the books.`))) return;
    this.act(this.api.approvalWithdraw(r.id, r.version), 'Withdrawn.');
  }
  /** The list again after a decision, on the next voucher that waits; a refusal is shown and the voucher is read again. */
  private act(call: Observable<ApiResponse<number>>, done: string): void {
    const key = this.selectedKey(), next = this.position().next ?? this.position().prev, many = Math.max(FinanceApprovalsComponent.TAKE, this.rows().length);
    this.busy.set(true);
    call.subscribe({
      next: r => {
        this.busy.set(false);
        this.toasts.flash(r.message || (r.success ? done : 'Not done.'), r.success ? undefined : 'error');
        if (r.success) this.phoneOpen.set(false);
        this.menuCount.refresh();
        this.load(Math.min(FinanceApprovalsComponent.PAGE, many), r.success && this.state() !== 0 ? (next ? keyOf(next) : null) : key);
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not done. Please try again.', 'error'); },
    });
  }

  /** The voucher on its own page: what waits, or the voucher in the books. edit: the person who entered it corrects it. */
  openVoucher(r: ApprovalRow | null, edit = false): void {
    const page = r && APPROVAL_TYPES.find(t => t.id === r.voucherTypeId);
    if (!r || !page) return;
    const name = r.voucherNo || `The ${page.name.toLowerCase()}`, waits = r.kind === 'R' && (r.state === APPROVAL_STATE.waiting || r.state === APPROVAL_STATE.sentBack);
    if (!this.me()?.[page.right]?.view) { this.toasts.flash(`You do not have View on Finance › ${page.name}.`, 'error'); return; }
    // a voucher opens in its own branch only
    if (this.page() && r.locationId !== this.page()!.locationId) { this.toasts.flash(`${name} is of ${r.branchName}: change to that branch at the top, then open it.`, 'error'); return; }
    if (!waits && !r.voucherId) { this.toasts.flash('It was withdrawn and is not in the books.', 'error'); return; }
    const back = this.router.serializeUrl(this.router.createUrlTree([], { relativeTo: this.route, queryParams: { ...this.params(), at: keyOf(r), n: this.rows().length > FinanceApprovalsComponent.TAKE ? this.rows().length : null } }));
    this.router.navigate([page.path], { queryParams: { ...(waits ? { approval: r.id } : { open: r.voucherId }), edit: edit ? 1 : null, back, backName: 'Approvals' } });
  }

  // ── words ──

  /** The last column: since when it waits, or who decided. */
  stateSince(r: ApprovalRow): string {
    return r.state === APPROVAL_STATE.waiting ? (this.state() === 0 ? 'Waiting · ' : '') + this.since(r.madeAt) : [this.state() === 0 ? stateText(r) : '', r.decidedByName, this.since(r.decidedAt)].filter(Boolean).join(' · ');
  }
  owed(n: number): string { return n < 0 ? money(-n) : n > 0 ? `${money(n)} Dr` : money(0); }

  // ── print and Excel: every voucher of the filters, not only the ones loaded ──

  private async all(): Promise<ApprovalRow[]> {
    const rows = [...this.rows()];
    let more = this.hasMore();
    while (more && rows.length < FinanceApprovalsComponent.MOST) {
      const r = await firstValueFrom(this.api.approvals(this.query(rows.length, FinanceApprovalsComponent.PAGE)));
      if (!r.success || !r.data) throw new Error(r.message || 'Could not load all the vouchers.');
      rows.push(...r.data.rows);
      more = r.data.hasMore && r.data.rows.length > 0;
    }
    return rows;
  }
  private subtitle(rows: ApprovalRow[]): string {
    const p = this.page(), name = (l: { id: number; name: string }[] | undefined, id: number) => l?.find(x => x.id === id)?.name ?? '';
    return [['All', 'Waiting', 'Sent back', 'Approved'][this.state()], name(this.types, this.type()), name(p?.branches, this.branch()), this.madeBy() ? `Entered by ${name(p?.people, this.madeBy())}` : '',
      this.search().trim() ? `"${this.search().trim()}"` : '', `${rows.length} ${rows.length === 1 ? 'voucher' : 'vouchers'}`].filter(Boolean).join(' · ');
  }
  private async withAll(run: (rows: ApprovalRow[]) => void | Promise<void>): Promise<void> {
    if (!this.rows().length || this.busy()) return;
    this.busy.set(true);
    try { await run(await this.all()); }
    catch (e) { this.toasts.flash((e as Error)?.message || 'Could not load all the vouchers.', 'error'); }
    finally { this.busy.set(false); }
  }
  private decision(r: ApprovalRow): string { return [stateText(r), r.decidedByName ? `${r.decidedByName}, ${whenText(r.decidedAt)}` : '', r.reason ?? ''].filter(Boolean).join(' · '); }
  onPrint(): void { void this.withAll(rows => this.printer.print(this.printDoc(rows))); }
  printDoc(rows: ApprovalRow[]): FinancePrintDoc {
    return {
      title: 'Approvals', subtitle: this.subtitle(rows), landscape: true,
      blocks: [{
        kind: 'table', columns: [{ title: 'Type', keep: 'words' }, { title: 'Voucher', keep: 'words' }, { title: 'Party / ledger', keep: 'words' }, { title: 'Branch', keep: 'words' }, { title: 'Date', keep: 'line' }, { title: 'Amount', right: true }, { title: 'Entered by', keep: 'words' }, { title: 'Entered at', keep: 'line' }, { title: 'State' }],
        rows: [...rows.map(r => ({ cells: [r.typeName ?? '', voucherText(r), r.partyName ?? '', r.branchName ?? '', dmy(r.voucherDate), money(r.amount), r.madeByName ?? '', whenText(r.madeAt), this.decision(r)] })),
          { cls: 'total' as const, cells: ['Total', '', '', '', '', money(rows.reduce((s, r) => s + +r.amount, 0)), '', '', ''] }],
      }],
    };
  }
  onExcel(): void {
    void this.withAll(async rows => {
      await exportExcel({
        key: 'approvals', title: 'Approvals', filters: this.subtitle(rows), companyName: '', fileName: `Approvals-${isoDate(new Date())}.xlsx`,
        columns: [
          { key: 'type', title: 'Type' }, { key: 'no', title: 'Voucher' }, { key: 'party', title: 'Party / ledger' }, { key: 'branch', title: 'Branch' }, { key: 'date', title: 'Date' }, { key: 'old', title: 'Amount before', kind: 'money' }, { key: 'amount', title: 'Amount', kind: 'money' },
          { key: 'by', title: 'Entered by' }, { key: 'at', title: 'Entered at' }, { key: 'state', title: 'State' }, { key: 'decidedBy', title: 'Decided by' }, { key: 'decidedAt', title: 'Decided at' }, { key: 'reason', title: 'Reason' }, { key: 'narration', title: 'Narration' },
        ],
        rows: rows.map(r => ({ type: r.typeName ?? '', no: voucherText(r), party: r.partyName ?? '', branch: r.branchName ?? '', date: dmy(r.voucherDate), old: r.oldAmount ?? '', amount: +r.amount, by: r.madeByName ?? '', at: whenText(r.madeAt),
          state: stateText(r), decidedBy: r.decidedByName ?? '', decidedAt: whenText(r.decidedAt), reason: r.reason ?? '', narration: r.narration ?? '' })),
      });
    });
  }

  // ── keys ──

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    const t = e.target as HTMLElement | null, inFind = !!t?.classList?.contains('find-box'), alt = e.altKey && !e.ctrlKey && !e.metaKey ? e.key.toLowerCase() : '';
    if (alt === 'e') { e.preventDefault(); this.onExcel(); return; }      // before defaultPrevented: the toolbar takes Alt+E
    if (e.defaultPrevented) return;
    if (this.asking()) { if (e.key === 'Escape') { e.preventDefault(); this.closeReason(); } return; }
    if (alt === 'o' || alt === 'b') {
      e.preventDefault();
      // a tablet shows the list alone: the first press opens the voucher, so that nothing is approved unread
      if (this.sideHidden()) { if (this.selected()) this.phoneOpen.set(true); return; }
      if (alt === 'o') this.approve(); else this.askReason();
      return;
    }
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || (/^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? '') && !inFind)) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); this.onNext(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); this.onPrevious(); }
    else if (e.key === 'Enter' && this.selected() && !inFind && !t?.closest?.('button, a')) { e.preventDefault(); this.openVoucher(this.selected()); }
    else if (e.key === 'Escape' && this.phoneOpen()) { e.preventDefault(); this.back(); }
  }
  private scrollSel(): void { setTimeout(() => (this.host.nativeElement.querySelector('.r.sel') as HTMLElement | null)?.scrollIntoView?.({ block: 'nearest' })); }
}
