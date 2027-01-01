import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ApiResponse } from '../../Models/ApiModels';
import { FinanceMe, LedgerBillDto, LedgerPageDto, LedgerReportDto, LedgerReportRowDto, LedgerRowDto } from '../../Models/FinanceModels';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { exportExcel } from '../crm-reports-component/crm-export';
import { money } from '../finance-ledgers-component/finance-masters';
import { FinancePrintDoc, FinancePrintService, PrintRow } from '../finance-shell-component/finance-print';
import { TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { ALLOC_NAMES, PERIODS, Period, dmy, periodRange, ymd } from '../finance-vouchers-component/voucher-rules';
import { NEW_KEYS, mayMake, newPath, VOUCHER_PATH, VOUCHER_RIGHT, balText, detailLines, newVoucherDate, particulars, rowMatches, typeTakes } from './ledger-report-rules';
import { goodsPage } from './stock-summary-rules';

const PAGE = 500;

/**
 * Finance › Reports › Ledger (page 13): every voucher of one ledger in a period at the branch chosen at the top,
 * with the opening, a running balance, totals and the closing; a bill-wise party also has a Bills tab.
 * Like Tally: Enter changes the voucher, Ctrl+Enter the ledger, F4–F9 make a new voucher for this ledger,
 * Alt+I one on the row's date, Alt+2 a copy, Alt+D cancels, Alt+F5 Detailed, Alt+F2 the period, PgUp / PgDn the ledger.
 * The voucher opens on its own page; Esc or Save there comes back here, to the same row.
 */
@Component({
  selector: 'app-finance-ledger-report',
  standalone: true,
  imports: [FormsModule, TransactionToolbarComponent],
  templateUrl: './finance-ledger-report-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-ledger-report-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceLedgerReportComponent {
  private api = inject(FinanceService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);
  private toasts = inject(ToastService);
  private destroyRef = inject(DestroyRef);

  readonly periods = PERIODS;
  readonly newKeys = NEW_KEYS;
  readonly balText = balText;
  readonly money = money;
  readonly dmy = dmy;
  readonly allocNames = ALLOC_NAMES;

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly me = signal<FinanceMe | null>(null);
  readonly ledgers = signal<LedgerRowDto[]>([]);
  readonly ledgerId = signal(0);
  readonly pickText = signal('');
  readonly pickOpen = signal(false);
  readonly pickAt = signal(0);
  readonly period = signal<Period>('fy');
  readonly range = signal<{ from: string; to: string }>({ from: '', to: '' });
  readonly detailed = signal(false);
  readonly tab = signal<'entries' | 'bills'>('entries');
  readonly showSettled = signal(false);
  readonly report = signal<LedgerReportDto | null>(null);
  readonly bills = signal<LedgerBillDto[] | null>(null);
  readonly cursor = signal(-1);
  readonly find = signal('');
  readonly marked = signal(0);
  /** The phone shows the key bar on demand. */
  readonly keysOpen = signal(false);
  /** Back from a voucher: its row is selected again. */
  private backRow = 0;
  /** Opened from another report (the Trial Balance): &back=<its URL>&backName=<its name>; Esc goes back there. */
  readonly backTo = signal<{ url: string; name: string } | null>(null);

  readonly dates = computed(() => periodRange(this.period(), new Date(), this.range()));
  readonly ledger = computed(() => this.ledgers().find(l => l.ledgerId === this.ledgerId()) ?? null);
  readonly head = computed(() => this.report()?.ledger ?? null);
  readonly rows = computed(() => {
    const r = this.report();
    if (!r) return [];
    return r.rows.filter(x => rowMatches(x, r.ledger.ledgerId, this.find()));
  });
  readonly selected = computed(() => this.rows()[this.cursor()] ?? null);
  readonly billWise = computed(() => !!this.head()?.isBillWise);
  /** The Bills tab total: what is pending, Dr less Cr. */
  readonly netPending = computed(() => (this.bills() ?? []).reduce((n, b) => n + (b.drCr === 'D' ? 1 : -1) * (+b.pending || 0), 0));
  readonly picks = computed(() => {
    const q = this.pickText().trim().toLowerCase();
    const all = this.ledgers();
    return (q ? all.filter(l => l.name.toLowerCase().includes(q) || (l.alias ?? '').toLowerCase().includes(q) || (l.groupName ?? '').toLowerCase().includes(q)) : all).slice(0, 12);
  });
  readonly position = computed(() => {
    const all = this.ledgers();
    const at = all.findIndex(l => l.ledgerId === this.ledgerId());
    return { prev: at > 0 ? all[at - 1].ledgerId : null, next: at >= 0 && at < all.length - 1 ? all[at + 1].ledgerId : null };
  });
  readonly kind = computed(() => this.head()?.ledgerKind ?? this.ledger()?.ledgerKind ?? 0);

  /** May the caller make a voucher of this type for the ledger on screen? */
  canNew(type: number | null): boolean {
    if (!type || !this.ledgerId()) return false;
    return mayMake(this.me(), type) && typeTakes(type, this.kind());
  }
  private rightOf(type: number) { return this.me()?.[VOUCHER_RIGHT[type]]; }

  constructor() {
    const q = this.route.snapshot.queryParamMap;
    const p = q.get('p') as Period | null;
    if (p && this.periods.some(x => x.id === p)) this.period.set(p);
    if (q.get('from') && q.get('to')) this.range.set({ from: q.get('from')!, to: q.get('to')! });
    this.detailed.set(q.get('d') === '1');
    if (q.get('tab') === 'bills') this.tab.set('bills');
    this.ledgerId.set(Number(q.get('ledger')) || 0);
    this.marked.set(Number(q.get('mark')) || 0);
    this.backRow = Number(q.get('row')) || 0;
    const back = q.get('back');
    // only a page of this app (a path, never another site)
    this.backTo.set(back && /^\/finance\//.test(back) ? { url: back, name: q.get('backName') || 'Report' } : null);
    this.init();
  }

  private async init(): Promise<void> {
    const me = await firstValueFrom(this.api.me()).catch(() => null);
    this.me.set(me?.data ?? null);
    if (!me?.success || !me.data?.ledgerReport?.view) {
      this.error.set('You do not have View on Finance › Ledger Report. Ask the owner to tick it in Users & Roles.');
      this.loading.set(false);
      return;
    }
    await this.loadLedgers();
    this.loading.set(false);
    const l = this.ledger();
    if (l) { this.pickText.set(l.name); this.load(); }
    else setTimeout(() => this.focusPicker());
  }

  private async loadLedgers(): Promise<void> {
    let all: LedgerRowDto[] = [];
    let after: string | null = null;
    for (let i = 0; i < 20; i++) {
      const r: ApiResponse<LedgerPageDto> | null = await firstValueFrom(this.api.listLedgers({ take: 1000, afterName: after, inactive: true })).catch(() => null);
      if (!r?.success || !r.data) break;
      all = all.concat(r.data.rows);
      if (!r.data.hasMore || !r.data.rows.length) break;
      after = r.data.rows[r.data.rows.length - 1].name;
    }
    this.ledgers.set(all);
  }

  // ── the report ──

  load(more = false): void {
    const id = this.ledgerId();
    const { from, to } = this.dates();
    if (!id) { this.report.set(null); return; }
    if (!from || !to) return;
    this.busy.set(true);
    const have = more ? this.report()?.rows ?? [] : [];
    this.api.ledgerReport({ ledgerId: id, from, to, skip: have.length, take: PAGE }).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the ledger.', 'error'); return; }
        this.report.set({ ...r.data, rows: [...have, ...r.data.rows] });
        if (!more) this.afterLoad();
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not load the ledger.', 'error'); },
    });
    if (!more && this.tab() === 'bills') this.loadBills();
    if (!more) this.syncUrl();
  }

  /** Back from a voucher: its row is selected and marked for a moment. */
  private afterLoad(): void {
    const mark = this.marked();
    const rows = this.rows();
    const want = mark || this.backRow;
    this.backRow = 0;
    const at = want ? rows.findIndex(x => x.voucherId === want) : -1;
    this.cursor.set(at >= 0 ? at : rows.length ? Math.min(Math.max(this.cursor(), 0), rows.length - 1) : -1);
    if (at >= 0) { this.scrollCursor(); setTimeout(() => this.marked.set(0), 2500); }
    else this.marked.set(0);
    if (!this.billWise() && this.tab() === 'bills') this.tab.set('entries');
  }

  loadBills(): void {
    const id = this.ledgerId();
    if (!id) return;
    this.api.ledgerBills(id, this.showSettled()).subscribe({
      next: r => this.bills.set(r.success && r.data ? r.data : []),
      error: () => this.bills.set([]),
    });
  }

  /** The URL keeps the report's state, so coming back from a voucher shows the same report. */
  private syncUrl(): void {
    const p = this.period();
    this.router.navigate([], {
      relativeTo: this.route, replaceUrl: true,
      queryParams: { ledger: this.ledgerId() || null, p, row: null, from: p === 'range' ? this.range().from || null : null, to: p === 'range' ? this.range().to || null : null,
                     d: this.detailed() ? 1 : null, tab: this.tab() === 'bills' ? 'bills' : null, mark: null,
                     back: this.backTo()?.url ?? null, backName: this.backTo()?.name ?? null },
    });
  }

  setPeriod(p: Period): void {
    this.period.set(p);
    if (p === 'range' && !this.range().from) this.range.set({ ...periodRange('fy', new Date(), this.range()) });
    this.load();
  }
  setRange(part: 'from' | 'to', v: string): void {
    this.range.set({ ...this.range(), [part]: v });
    if (this.range().from && this.range().to) this.load();
  }
  toggleDetailed(): void { this.detailed.set(!this.detailed()); this.syncUrl(); }
  setTab(t: 'entries' | 'bills'): void {
    if (t === 'bills' && !this.billWise()) return;
    this.tab.set(t);
    if (t === 'bills') this.loadBills();
    this.syncUrl();
  }
  toggleSettled(): void { this.showSettled.set(!this.showSettled()); this.loadBills(); }

  // ── the ledger picker ──

  onPickInput(v: string): void { this.pickText.set(v); this.pickOpen.set(true); this.pickAt.set(0); }
  onPickFocus(e: FocusEvent): void { (e.target as HTMLInputElement).select(); this.pickOpen.set(true); this.pickAt.set(0); }
  onPickBlur(): void { setTimeout(() => { this.pickOpen.set(false); const l = this.ledger(); this.pickText.set(l?.name ?? ''); }, 150); }
  onPickKey(e: KeyboardEvent): void {
    const n = this.picks().length;
    if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); this.pickOpen.set(true); this.pickAt.set(Math.min(n - 1, this.pickAt() + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); this.pickAt.set(Math.max(0, this.pickAt() - 1)); }
    else if (e.key === 'Enter' && !e.ctrlKey) { e.preventDefault(); e.stopPropagation(); const r = this.picks()[this.pickAt()]; if (r) this.choose(r.ledgerId); }
    else if (e.key === 'Escape' && this.pickOpen()) { e.preventDefault(); e.stopPropagation(); this.pickOpen.set(false); this.pickText.set(this.ledger()?.name ?? ''); }
  }
  choose(id: number): void {
    this.ledgerId.set(id);
    this.pickText.set(this.ledger()?.name ?? '');
    this.pickOpen.set(false);
    this.cursor.set(0);
    this.find.set('');
    this.bills.set(null);
    this.report.set(null);
    this.load();
    (this.host.nativeElement.querySelector('.lpick input') as HTMLInputElement | null)?.blur();
  }
  onPrevious(): void { const id = this.position().prev; if (id) this.choose(id); }
  onNext(): void { const id = this.position().next; if (id) this.choose(id); }

  // ── rows ──

  part(r: LedgerReportRowDto) { return particulars(r, this.ledgerId()); }
  detail(r: LedgerReportRowDto) { return detailLines(r, this.ledgerId()); }
  pick(i: number): void { this.cursor.set(i); }

  /** The report's own URL, to come back to. */
  private backUrl(): string {
    const t = this.router.parseUrl(this.router.url);
    delete t.queryParams['mark'];
    delete t.queryParams['row'];
    return this.router.serializeUrl(t);
  }
  private goVoucher(type: number, params: Record<string, string | number | null>): void {
    const path = params['open'] === 'new' ? newPath(type) : VOUCHER_PATH[type];
    if (!path) { this.toasts.flash('That voucher type has no page yet.', 'error'); return; }
    this.router.navigate([path], { queryParams: { ...params, back: this.backUrl(), backName: `Ledger: ${this.head()?.name ?? this.ledger()?.name ?? ''}` } });
  }

  /** Enter: the voucher opens to change (Tally Alter); to view only without the Edit right. */
  alter(r: LedgerReportRowDto | null = this.selected()): void {
    if (!r) return;
    const goods = goodsPage(r);   // sales, purchase and stock vouchers have their own pages
    if (goods) {
      if (!(this.me()?.[goods.right] as { view?: boolean } | undefined)?.view) { this.toasts.flash(`You do not have View on Finance › ${goods.name}.`, 'error'); return; }
      this.router.navigate([goods.path], { queryParams: { [goods.param ?? 'open']: r.voucherId, back: this.backUrl(), backName: `Ledger: ${this.head()?.name ?? this.ledger()?.name ?? ''}` } });
      return;
    }
    const rt = this.rightOf(r.voucherTypeId);
    if (!rt?.view) { this.toasts.flash(`You do not have View on Finance › ${r.voucherTypeName ?? 'this voucher'}.`, 'error'); return; }
    this.goVoucher(r.voucherTypeId, { open: r.voucherId, edit: rt.edit ? 1 : null });
  }

  /** F4–F9: a new voucher with this ledger; Alt+I on the selected row's date. */
  newVoucher(type: number | null, onRow = false): void {
    const name = NEW_KEYS.find(k => k.type === type)?.name ?? '';
    if (!type) return;
    if (!this.ledgerId()) { this.toasts.flash('Choose a ledger first.', 'error'); return; }
    if (!mayMake(this.me(), type)) { this.toasts.flash(`You do not have Create on Finance › ${name}.`, 'error'); return; }
    if (!typeTakes(type, this.kind())) { this.toasts.flash(type <= 2 ? `A ${name} takes only a customer or supplier.` : 'A Contra takes only cash and bank ledgers.', 'error'); return; }
    const date = newVoucherDate(this.dates(), ymd(new Date()), onRow ? this.selected()?.voucherDate : null);
    this.goVoucher(type, { open: 'new', [type <= 2 ? 'party' : 'ledger']: this.ledgerId(), date });
  }
  /** Alt+I: a voucher of the selected row's type, on its date. The other goods vouchers are made on their own pages. */
  insert(): void {
    const r = this.selected();
    if (!r) return;
    if (r.voucherTypeId <= 2 || !goodsPage(r)) { this.newVoucher(r.voucherTypeId, true); return; }
    this.ownPage(r.voucherTypeName);
  }
  private ownPage(name: string | null | undefined): void { this.toasts.flash(`Open the ${name ?? 'voucher'} (Enter) and do this on its own page.`, 'error'); }
  /** Alt+2: a copy of the selected voucher. */
  duplicate(): void {
    const r = this.selected();
    if (!r) return;
    if (goodsPage(r)) { this.ownPage(r.voucherTypeName); return; }
    if (!this.rightOf(r.voucherTypeId)?.create) { this.toasts.flash(`You do not have Create on Finance › ${r.voucherTypeName ?? ''}.`, 'error'); return; }
    this.goVoucher(r.voucherTypeId, { open: 'new', copy: r.voucherId, date: ymd(new Date()) });
  }
  /** Alt+D: the voucher opens and asks the reason; back here after. */
  cancelSelected(): void {
    const r = this.selected();
    if (!r) return;
    if (goodsPage(r)) { this.ownPage(r.voucherTypeName); return; }
    if (!this.rightOf(r.voucherTypeId)?.delete) { this.toasts.flash(`You do not have the right to cancel on Finance › ${r.voucherTypeName ?? ''}.`, 'error'); return; }
    this.goVoucher(r.voucherTypeId, { open: r.voucherId, cancel: 1 });
  }
  readonly canCancelSel = computed(() => { const r = this.selected(); return !!r && !goodsPage(r) && !!this.me()?.[VOUCHER_RIGHT[r.voucherTypeId]]?.delete; });

  /** Ctrl+Enter: the ledger itself, in Masters › Ledgers. */
  alterLedger(): void {
    if (!this.ledgerId()) return;
    this.router.navigate(['/finance/masters/ledgers'], { queryParams: { open: this.ledgerId() } });
  }

  onFind(): void { setTimeout(() => (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus()); }
  private focusPicker(): void { (this.host.nativeElement.querySelector('.lpick input') as HTMLInputElement | null)?.focus(); }
  private scrollCursor(): void { setTimeout(() => this.host.nativeElement.querySelector('.r.sel')?.scrollIntoView?.({ block: 'nearest' })); }

  // ── keys (Tally's) ──

  /** Back to the report this one was opened from, on the row of this ledger. */
  goBack(): void {
    const b = this.backTo();
    if (!b) return;
    const url = this.router.parseUrl(b.url);
    url.queryParams = { ...url.queryParams, row: this.ledgerId() || null };
    if (!this.ledgerId()) delete url.queryParams['row'];
    this.router.navigateByUrl(url);
  }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented || this.loading() || this.error()) return;
    const t = e.target as HTMLElement | null;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? '');
    const inFind = !!t?.classList?.contains('find-box');
    const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
    const fire = (run: () => void) => { e.preventDefault(); run(); };
    const nk = NEW_KEYS.find(k => k.key === e.key);
    if (plain && nk) return fire(() => this.newVoucher(nk.type));
    if (e.altKey && !e.ctrlKey) {
      if (e.key === 'F5') return fire(() => this.toggleDetailed());
      if (e.key === 'F2') return fire(() => this.setPeriod('range'));
      const k = e.key.toLowerCase();
      if (k === 'i') return fire(() => this.insert());
      if (k === '2') return fire(() => this.duplicate());
    }
    if (e.key === 'Escape' && plain && !typing && this.backTo()) return fire(() => this.goBack());
    if (this.tab() !== 'entries' || (typing && !inFind)) return;
    if (e.ctrlKey && e.key === 'Enter') return fire(() => this.alterLedger());
    const n = this.rows().length;
    if (e.key === 'ArrowDown' && n) return fire(() => { this.cursor.set(Math.min(n - 1, this.cursor() + 1)); this.scrollCursor(); });
    if (e.key === 'ArrowUp' && n) return fire(() => { this.cursor.set(Math.max(0, this.cursor() - 1)); this.scrollCursor(); });
    if (e.key === 'Home' && n && !inFind) return fire(() => { this.cursor.set(0); this.scrollCursor(); });
    if (e.key === 'End' && n && !inFind) return fire(() => { this.cursor.set(n - 1); this.scrollCursor(); });
    if (e.key === 'Enter' && plain && this.selected()) return fire(() => this.alter());
    if (e.key === 'Escape' && inFind && this.find()) return fire(() => this.find.set(''));
  }

  // ── print and Excel: every row of the period ──

  private async allRows(): Promise<LedgerReportDto | null> {
    let r = this.report();
    if (!r) return null;
    const { from, to } = this.dates();
    let rows = r.rows;
    for (let i = 0; i < 50 && rows.length < r.entries; i++) {
      const x: ApiResponse<LedgerReportDto> = await firstValueFrom(this.api.ledgerReport({ ledgerId: r.ledger.ledgerId, from, to, skip: rows.length, take: 1000 }));
      if (!x.success || !x.data) throw new Error(x.message || 'Could not load the ledger.');
      rows = rows.concat(x.data.rows);
      if (!x.data.rows.length) break;
    }
    return { ...r, rows };
  }

  private statementRows(r: LedgerReportDto): PrintRow[] {
    const id = r.ledger.ledgerId;
    const rows: PrintRow[] = [{ cls: 'bold', cells: [dmy(r.from), '', '', 'Opening balance', '', '', balText(r.opening)] }];
    for (const x of r.rows) {
      const p = particulars(x, id);
      const text = [p.name + (p.more ? ` + ${p.more} more` : ''), p.info, this.detailed() ? detailLines(x, id).map(d => `${d.side} ${d.name} ${money(d.amount)}`).join('; ') : '',
                    this.detailed() && x.narration ? x.narration : ''].filter(Boolean).join(' · ');
      rows.push({ cells: [dmy(x.voucherDate), x.voucherNo ?? '', x.voucherTypeName ?? '', text, +x.debit ? money(+x.debit) : '', +x.credit ? money(+x.credit) : '', balText(x.balance)] });
    }
    rows.push({ cls: 'total', cells: ['', '', '', 'Total for the period', money(r.debit), money(r.credit), ''] });
    rows.push({ cls: 'bold', cells: [dmy(r.to), '', '', 'Closing balance', '', '', balText(r.closing)] });
    return rows;
  }

  onPrint(): void {
    if (!this.report()) return;
    this.printer.print(async (): Promise<FinancePrintDoc> => {
      const r = (await this.allRows())!;
      const h = r.ledger;
      const fields: [string, string][] = [['Ledger', h.name], ['Group', h.groupName ?? ''], ['Branch', r.branchName ?? ''], ['Period', `${dmy(r.from)} to ${dmy(r.to)}`]];
      if (h.address) fields.push(['Address', [h.address, h.pin].filter(Boolean).join(' - ')]);
      if (h.gstin) fields.push(['GSTIN', h.gstin]);
      return {
        title: h.ledgerKind === 1 ? `Statement of account · ${h.name}` : `Ledger · ${h.name}`,
        subtitle: `${dmy(r.from)} – ${dmy(r.to)}`, landscape: true,
        blocks: [
          { kind: 'fields', fields },
          { kind: 'table', columns: [{ title: 'Date' }, { title: 'Number', mono: true }, { title: 'Type' }, { title: 'Particulars' },
            { title: 'Debit', right: true }, { title: 'Credit', right: true }, { title: 'Balance', right: true }], rows: this.statementRows(r) },
        ],
      };
    });
  }

  async onExcel(): Promise<void> {
    try {
      const r = await this.allRows();
      if (!r) return;
      const id = r.ledger.ledgerId;
      const rows = [
        { date: dmy(r.from), number: '', type: '', particulars: 'Opening balance', debit: null, credit: null, balance: balText(r.opening) },
        ...r.rows.map(x => { const p = particulars(x, id); return {
          date: dmy(x.voucherDate), number: x.voucherNo ?? '', type: x.voucherTypeName ?? '',
          particulars: [p.name + (p.more ? ` + ${p.more} more` : ''), p.info].filter(Boolean).join(' · '),
          debit: +x.debit || null, credit: +x.credit || null, balance: balText(x.balance) }; }),
        { date: '', number: '', type: '', particulars: 'Total for the period', debit: r.debit, credit: r.credit, balance: '' },
        { date: dmy(r.to), number: '', type: '', particulars: 'Closing balance', debit: null, credit: null, balance: balText(r.closing) },
      ];
      await exportExcel({
        key: 'ledger-report', title: `Ledger · ${r.ledger.name}`, filters: `${r.branchName ?? ''} · ${dmy(r.from)} to ${dmy(r.to)}`, companyName: '', rows,
        fileName: `Ledger-${r.ledger.name.replace(/[^A-Za-z0-9]+/g, '-')}-${r.from.slice(0, 10)}-${r.to.slice(0, 10)}.xlsx`,
        columns: [
          { key: 'date', title: 'Date' }, { key: 'number', title: 'Number' }, { key: 'type', title: 'Type' }, { key: 'particulars', title: 'Particulars' },
          { key: 'debit', title: 'Debit', kind: 'money' }, { key: 'credit', title: 'Credit', kind: 'money' }, { key: 'balance', title: 'Balance' },
        ],
      });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }
}
