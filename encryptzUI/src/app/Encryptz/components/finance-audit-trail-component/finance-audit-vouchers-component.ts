import { ChangeDetectionStrategy, Component, ElementRef, HostListener, OnDestroy, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { FinanceMe } from '../../Models/FinanceModels';
import { TrailKind, VoucherTrailChange, VoucherTrailFilters, VoucherTrailQuery, VoucherTrailRow, VoucherTrailSummary } from '../../Models/VoucherTrailModels';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { exportExcel } from '../crm-reports-component/crm-export';
import { money } from '../finance-ledgers-component/finance-masters';
import { VOUCHER_PATH, VOUCHER_RIGHT } from '../finance-reports-component/ledger-report-rules';
import { goodsPage } from '../finance-reports-component/stock-summary-rules';
import { FinancePrintDoc, FinancePrintService } from '../finance-shell-component/finance-print';
import { dmy } from '../finance-vouchers-component/voucher-rules';
import { TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { AuditRange, isoDate, rangeDates } from './finance-audit-trail-component';

export const TRAIL_KINDS: { id: TrailKind; name: string }[] = [
  { id: 'M', name: 'Changed and cancelled' }, { id: 'U', name: 'Changed' }, { id: 'X', name: 'Cancelled' }, { id: 'E', name: 'Approved, sent back, closed' }, { id: 'C', name: 'Entered' }, { id: 'A', name: 'All actions' },
];

/** The page a voucher opens on; null when it has none. Goods received from a branch open their transfer's page. */
export function trailPage(r: Pick<VoucherTrailRow, 'voucherTypeId' | 'withItems'>): { path: string; right: string; param: string } | null {
  const goods = goodsPage(r), path = goods?.path ?? VOUCHER_PATH[r.voucherTypeId], right = goods?.right ?? VOUCHER_RIGHT[r.voucherTypeId];
  return path && right ? { path, right: right as string, param: goods?.param ?? 'open' } : null;
}

/** "7 days after it was entered", of a change or a cancel; '' on the same day. An approval always comes later: it says nothing. */
export function laterText(r: Pick<VoucherTrailRow, 'daysLater' | 'action'>): string {
  return (r.action !== 'U' && r.action !== 'X') || !r.daysLater ? '' : `${r.daysLater} ${r.daysLater === 1 ? 'day' : 'days'} after it was entered`;
}

/** One change on one line, for the print and the Excel: "Item 1 (Relay): 10 NOS × 264.00, GST 18% → 8 NOS × 270.00". */
export function changeLine(c: VoucherTrailChange): string {
  const flat = (v: string) => v.replace(/\n/g, ', ');
  return `${c.field}${c.sub ? ` (${c.sub})` : ''}: ${c.old ? `${flat(c.old)} → ` : ''}${flat(c.new)}`;
}

/**
 * Finance › Audit › Audit Trail, the vouchers (approved mock docs/mockups/finance-audit-vouchers.html): every voucher entered, changed,
 * approved or cancelled, newest first, of the branches the person may open. Read only. The masters are the page's other list.
 * Keys: ↑ ↓ / PgUp PgDn move, Enter opens the voucher, Ctrl+F find, Alt+P print, Alt+E Excel.
 */
@Component({
  selector: 'app-finance-audit-vouchers',
  standalone: true,
  imports: [FormsModule, RouterLink, TransactionToolbarComponent],
  templateUrl: './finance-audit-vouchers-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-audit-trail-component.scss', './finance-audit-vouchers-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceAuditVouchersComponent implements OnDestroy {
  static readonly TAKE = 100;
  static readonly PAGE = 500;
  /** The most changes on a print or in an Excel. */
  static readonly MOST = 5000;

  private api = inject(FinanceService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);
  private toasts = inject(ToastService);

  readonly kinds = TRAIL_KINDS;
  readonly dmy = dmy;
  readonly money = money;
  readonly later = laterText;
  readonly me = signal<FinanceMe | null>(null);
  readonly loading = signal(true);
  readonly more = signal(false);
  readonly working = signal(false);
  readonly error = signal('');
  readonly denied = signal(false);

  readonly range = signal<AuditRange>('30');
  readonly from = signal(rangeDates('30', new Date()).from);
  readonly to = signal(rangeDates('30', new Date()).to);
  readonly type = signal(0);
  readonly branch = signal(0);
  readonly user = signal(0);
  readonly kind = signal<TrailKind>('M');
  readonly search = signal('');

  readonly choices = signal<VoucherTrailFilters | null>(null);
  readonly rows = signal<VoucherTrailRow[]>([]);
  readonly hasMore = signal(false);
  readonly summary = signal<VoucherTrailSummary | null>(null);
  readonly selectedId = signal<number | null>(null);
  /** Every version of the voucher of the chosen row, newest first. */
  readonly versions = signal<VoucherTrailRow[]>([]);
  /** A version chosen on the right that is not the row's own. */
  readonly versionId = signal<number | null>(null);
  /** Phone and tablet: the change opens in place of the list. */
  readonly phoneOpen = signal(false);

  readonly selected = computed(() => this.rows().find(r => r.auditId === this.selectedId()) ?? null);
  readonly shown = computed(() => this.versions().find(v => v.auditId === this.versionId()) ?? this.selected());
  readonly rangeText = computed(() => ({ today: 'Today', '7': 'Last 7 days', '30': 'Last 30 days', fy: 'This FY', custom: `${dmy(this.from())} – ${dmy(this.to())}` })[this.range()]);
  readonly countText = computed(() => { const n = this.rows().length; return `${n}${this.hasMore() ? '+' : ''} ${n === 1 && !this.hasMore() ? 'change' : 'changes'}`; });
  readonly position = computed(() => {
    const list = this.rows(), at = list.findIndex(r => r.auditId === this.selectedId());
    return { prev: at > 0 ? list[at - 1].auditId : null, next: at >= 0 && at < list.length - 1 ? list[at + 1].auditId : null };
  });
  readonly boxes = computed(() => {
    const s = this.summary();
    const of = (n: number | undefined) => s ? `in ${n} ${n === 1 ? 'voucher' : 'vouchers'}` : '';
    return [
      { name: 'Changed', figure: s?.changed, text: of(s?.changedVouchers) }, { name: 'Amount changed', figure: s?.amountChanged, text: of(s?.amountVouchers) },
      { name: 'Cancelled', figure: s?.cancelled, text: s ? (s.cancelled === 1 ? 'voucher' : 'vouchers') : '' }, { name: 'On a later day', figure: s?.laterDay, text: s ? 'than the voucher was entered' : '' },
    ];
  });

  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private asked = 0;

  constructor() {
    const q = this.route.snapshot.queryParamMap, r = q.get('r') as AuditRange | null, k = q.get('k') as TrailKind | null, day = /^\d{4}-\d{2}-\d{2}$/;
    if (r === 'today' || r === '7' || r === '30' || r === 'fy') { const d = rangeDates(r, new Date()); this.range.set(r); this.from.set(d.from); this.to.set(d.to); }
    else if (day.test(q.get('from') ?? '') && day.test(q.get('to') ?? '')) { this.range.set('custom'); this.from.set(q.get('from')!); this.to.set(q.get('to')!); }
    if (k && TRAIL_KINDS.some(x => x.id === k)) this.kind.set(k);
    this.type.set(Number(q.get('v')) || 0); this.branch.set(Number(q.get('l')) || 0); this.user.set(Number(q.get('u')) || 0);
    this.search.set(q.get('q') ?? '');
    this.init(Number(q.get('at')) || null, Number(q.get('n')) || 0);
  }
  ngOnDestroy(): void { if (this.searchTimer) clearTimeout(this.searchTimer); this.asked++; }

  private async init(at: number | null, n: number): Promise<void> {
    const me = await firstValueFrom(this.api.me()).catch(() => null);
    if (!me) { this.loading.set(false); this.error.set('Could not load the audit trail. Please try again.'); return; }
    this.me.set(me.data ?? null);
    if (!me.data?.auditTrail?.view) { this.denied.set(true); this.loading.set(false); return; }
    this.api.voucherTrailFilters().subscribe({ next: r => this.choices.set(r.success && r.data ? r.data : null), error: () => undefined });
    // back from a voucher: as many rows as there were, on the same one
    this.load(Math.min(FinanceAuditVouchersComponent.PAGE, Math.max(FinanceAuditVouchersComponent.TAKE, n)), at);
  }

  private query(beforeId?: number, take = FinanceAuditVouchersComponent.TAKE): VoucherTrailQuery {
    return { from: this.from(), to: this.to(), type: this.type() || null, branch: this.branch() || null, userId: this.user() || null, kind: this.kind(), search: this.search().trim() || null, beforeId: beforeId ?? null, take };
  }

  /** The filters as the address keeps them, so that Back from a voucher comes to the same list. */
  private params(): Record<string, string | number | null> {
    const own = this.range() === 'custom';
    return { r: own || this.range() === '30' ? null : this.range(), from: own ? this.from() : null, to: own ? this.to() : null, v: this.type() || null, l: this.branch() || null, u: this.user() || null,
      k: this.kind() === 'M' ? null : this.kind(), q: this.search().trim() || null, at: null, n: null };
  }

  /** The first page for the filters, and the counts on top. */
  load(take = FinanceAuditVouchersComponent.TAKE, at: number | null = null): void {
    const ask = ++this.asked;
    this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: this.params() });
    this.loading.set(true);
    this.error.set('');
    const q = this.query(undefined, take);
    this.api.voucherTrail(q).subscribe({
      next: r => {
        if (ask !== this.asked) return;      // an older answer
        this.loading.set(false);
        if (!r.success || !r.data) { this.rows.set([]); this.hasMore.set(false); this.select(null, false); this.error.set(r.message || 'Could not load the audit trail.'); return; }
        this.rows.set(r.data.rows);
        this.hasMore.set(r.data.hasMore);
        this.select(r.data.rows.find(x => x.auditId === at)?.auditId ?? r.data.rows[0]?.auditId ?? null, false);
        if (at) this.scrollSel();
      },
      error: e => this.failed(ask, e),
    });
    this.summary.set(null);
    this.api.voucherTrailSummary(q).subscribe({ next: r => { if (ask === this.asked) this.summary.set(r.success && r.data ? r.data : null); }, error: () => undefined });
  }
  private failed(ask: number, e: { status?: number; error?: { message?: string } } | null): void {
    if (ask !== this.asked) return;
    this.loading.set(false);
    this.more.set(false);
    if (e?.status === 403) { this.denied.set(true); return; }
    this.error.set(e?.error?.message || 'Could not load the audit trail. Please try again.');
  }

  loadMore(): void {
    const last = this.rows().at(-1), ask = this.asked;
    if (!last || this.more()) return;
    this.more.set(true);
    this.api.voucherTrail(this.query(last.auditId)).subscribe({
      next: r => {
        this.more.set(false);
        if (ask !== this.asked) return;
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load more.', 'error'); return; }
        this.rows.set([...this.rows(), ...r.data.rows]);
        this.hasMore.set(r.data.hasMore);
      },
      error: () => { this.more.set(false); this.toasts.flash('Could not load more. Please try again.', 'error'); },
    });
  }

  // ── filters ──

  setRange(range: Exclude<AuditRange, 'custom'>): void {
    const d = rangeDates(range, new Date());
    this.range.set(range); this.from.set(d.from); this.to.set(d.to);
    this.load();
  }
  setDates(from: string, to: string): void {
    if (!from || !to) return;
    this.range.set('custom'); this.from.set(from); this.to.set(to);
    if (from <= to) { this.load(); return; }
    this.asked++;
    this.loading.set(false);
    this.error.set('The From date is after the To date.');
  }
  setType(v: number): void { this.type.set(+v); this.load(); }
  setBranch(v: number): void { this.branch.set(+v); this.load(); }
  setUser(v: number): void { this.user.set(+v); this.load(); }
  setKind(v: TrailKind): void { this.kind.set(v); this.load(); }
  setSearch(v: string): void {
    this.search.set(v);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.load(), 350);
  }
  readonly filtered = computed(() => !!(this.type() || this.branch() || this.user() || this.search().trim()));

  // ── a change ──

  select(id: number | null, open = true): void {
    const before = this.selected()?.voucherId;
    this.selectedId.set(id);
    this.versionId.set(null);
    if (open && id) this.phoneOpen.set(true);
    const s = this.selected();
    if (!s) { this.versions.set([]); this.phoneOpen.set(false); return; }
    if (before !== s.voucherId) this.versions.set([]);
    this.api.voucherVersions(s.voucherId).subscribe({ next: r => { if (this.selectedId() === id) this.versions.set(r.success && r.data ? r.data.rows : []); }, error: () => undefined });
  }
  showVersion(v: VoucherTrailRow): void { this.versionId.set(v.auditId); }
  back(): void { this.phoneOpen.set(false); this.scrollSel(); }
  onPrevious(): void { this.step(this.position().prev); }
  onNext(): void { this.step(this.position().next); }
  private step(id: number | null): void { if (id) { this.select(id, false); this.scrollSel(); } }
  onFind(): void { this.phoneOpen.set(false); setTimeout(() => (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus()); }

  openVoucher(r: VoucherTrailRow | null): void {
    const page = r && trailPage(r);
    if (!r || !page) return;
    if (!(this.me() as unknown as Record<string, { view?: boolean } | undefined>)?.[page.right]?.view) { this.toasts.flash(`You do not have View on the page of ${r.voucherNo}.`, 'error'); return; }
    // a voucher opens in its own branch only
    if (this.choices() && r.locationId !== this.choices()!.locationId) { this.toasts.flash(`${r.voucherNo} is of ${r.branchName}: change to that branch at the top, then open it.`, 'error'); return; }
    const back = this.router.serializeUrl(this.router.createUrlTree([], { relativeTo: this.route, queryParams: { ...this.params(), at: this.selectedId(), n: this.rows().length > FinanceAuditVouchersComponent.TAKE ? this.rows().length : null } }));
    this.router.navigate([page.path], { queryParams: { [page.param]: r.voucherId, back, backName: 'Audit Trail' } });
  }

  // ── words ──

  /** "2026-12-19T17:31:54" → "19-12-2026 17:31". */
  when(at: string): string { return `${dmy(at)} ${at.slice(11, 16)}`; }
  short(at: string): string { return this.when(at).replace(/^(\d\d-\d\d)-\d{4}/, '$1'); }
  amount(n: number | null | undefined): string { return n == null ? '—' : money(n); }
  private name(list: { id: number; name: string }[] | undefined, id: number): string { return list?.find(x => x.id === id)?.name ?? ''; }

  // ── print and Excel: every change of the filters, not only the ones loaded ──

  private filterText(): string {
    const c = this.choices();
    return [this.rangeText(), this.name(c?.types, this.type()), this.name(c?.branches, this.branch()), this.name(c?.users, this.user()), TRAIL_KINDS.find(k => k.id === this.kind())!.name,
      this.search().trim() ? `"${this.search().trim()}"` : ''].filter(Boolean).join(' · ');
  }
  /** The rest of the list, for the print and the Excel. */
  private async all(): Promise<{ rows: VoucherTrailRow[]; cut: boolean }> {
    const rows = [...this.rows()];
    let more = this.hasMore();
    while (more && rows.length < FinanceAuditVouchersComponent.MOST) {
      const r = await firstValueFrom(this.api.voucherTrail(this.query(rows.at(-1)!.auditId, FinanceAuditVouchersComponent.PAGE)));
      if (!r.success || !r.data) throw new Error(r.message || 'Could not load all the changes.');
      rows.push(...r.data.rows);
      more = r.data.hasMore && r.data.rows.length > 0;
    }
    return { rows, cut: more };
  }
  private subtitle(rows: VoucherTrailRow[], cut: boolean): string {
    return [this.filterText(), cut ? `the newest ${rows.length.toLocaleString('en-IN')} changes: choose a shorter period for the rest` : `${rows.length.toLocaleString('en-IN')} ${rows.length === 1 ? 'change' : 'changes'}`].join(' · ');
  }
  private async withAll(run: (rows: VoucherTrailRow[], cut: boolean) => void | Promise<void>): Promise<void> {
    if (!this.rows().length || this.working()) return;
    this.working.set(true);
    try { const a = await this.all(); await run(a.rows, a.cut); }
    catch (e) { this.toasts.flash((e as Error)?.message || 'Could not load all the changes.', 'error'); }
    finally { this.working.set(false); }
  }
  onPrint(): void { void this.withAll((rows, cut) => this.printer.print(this.printDoc(rows, cut))); }
  printDoc(rows: VoucherTrailRow[], cut = false): FinancePrintDoc {
    return {
      title: 'Audit Trail: vouchers', subtitle: this.subtitle(rows, cut), landscape: true,
      blocks: [{
        kind: 'table', columns: [{ title: 'When', keep: 'line' }, { title: 'User', keep: 'words' }, { title: 'Voucher', keep: 'line' }, { title: 'Type', keep: 'words' }, { title: 'Party', keep: 'words' }, { title: 'Branch', keep: 'words' }, { title: 'Voucher date' }, { title: 'Action', keep: 'line' }, { title: 'Old amount', right: true }, { title: 'Amount', right: true }, { title: 'What changed' }],
        rows: rows.map(r => ({ cells: [this.when(r.at), r.userName ?? '', r.voucherNo, r.typeName, r.party ?? '', r.branchName ?? '', dmy(r.voucherDate), r.actionText, r.oldAmount == null ? '' : money(r.oldAmount), r.amount == null ? '' : money(r.amount), this.what(r)] })),
      }],
    };
  }
  /** An entered voucher names itself: its fields would fill the page. */
  private what(r: VoucherTrailRow): string { return r.action === 'U' ? r.changes.map(changeLine).join('; ') || r.summary : r.summary; }
  onExcel(): void {
    void this.withAll(async (rows, cut) => {
      await exportExcel({
        key: 'audit-trail-vouchers', title: 'Audit Trail: vouchers', filters: this.subtitle(rows, cut), companyName: '', fileName: `Audit-Trail-Vouchers-${isoDate(new Date())}.xlsx`,
        columns: [
          { key: 'when', title: 'When' }, { key: 'user', title: 'User' }, { key: 'no', title: 'Voucher' }, { key: 'type', title: 'Type' }, { key: 'party', title: 'Party' }, { key: 'branch', title: 'Branch' }, { key: 'date', title: 'Voucher date' },
          { key: 'action', title: 'Action' }, { key: 'old', title: 'Old amount' }, { key: 'amount', title: 'Amount' }, { key: 'days', title: 'Days after entry' }, { key: 'what', title: 'What changed' }, { key: 'ip', title: 'From' },
        ],
        rows: rows.map(r => ({ when: this.when(r.at), user: r.userName ?? '', no: r.voucherNo, type: r.typeName, party: r.party ?? '', branch: r.branchName ?? '', date: dmy(r.voucherDate), action: r.actionText,
          old: r.oldAmount ?? '', amount: r.amount ?? '', days: r.action === 'C' ? '' : r.daysLater, what: this.what(r), ip: r.ip ?? '' })),
      });
    });
  }

  // ── keys ──

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (this.denied()) return;
    const t = e.target as HTMLElement | null, inFind = !!t?.classList?.contains('find-box');
    if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'e') { e.preventDefault(); this.onExcel(); return; }      // before defaultPrevented: the toolbar takes Alt+E
    if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || (/^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? '') && !inFind)) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); this.onNext(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); this.onPrevious(); }
    else if (e.key === 'Enter' && this.shown() && !inFind && !t?.closest?.('button, a')) { e.preventDefault(); this.openVoucher(this.shown()); }
    else if (e.key === 'Escape' && this.phoneOpen()) { e.preventDefault(); this.back(); }
  }
  private scrollSel(): void { setTimeout(() => (this.host.nativeElement.querySelector('.r.sel') as HTMLElement | null)?.scrollIntoView?.({ block: 'nearest' })); }
}
