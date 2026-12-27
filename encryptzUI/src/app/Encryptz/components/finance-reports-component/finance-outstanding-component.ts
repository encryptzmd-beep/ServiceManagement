import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { FinanceMe, OutstandingBillDto, OutstandingDto, OutstandingPartyDto, VOUCHER_TYPE } from '../../Models/FinanceModels';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { exportExcel } from '../crm-reports-component/crm-export';
import { money } from '../finance-ledgers-component/finance-masters';
import { FinancePrintDoc, FinancePrintService, PrintRow } from '../finance-shell-component/finance-print';
import { TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { dmy, ymd } from '../finance-vouchers-component/voucher-rules';
import { VOUCHER_PATH, VOUCHER_RIGHT } from './ledger-report-rules';
import { movePage } from './stock-summary-rules';
import { AgeCol, BillRow, ageCols, amt, balanceText, billWise, lineRef, partiesShown, partyGroups, partyNote, phoneNote, sideOf, statementRows, totalOf } from './outstanding-rules';

/**
 * Finance › Reports › Outstanding (page 20): Tally's Receivables / Payables of the branch chosen at the top, as on a date.
 * Party-wise (default): each party with its pending amount split by age; Enter opens the party's bills, Enter on a bill its voucher.
 * Alt+F5 Bill-wise: every open bill of every bill-wise party, oldest due first. F6 / F5 switch receivables / payables (in a party's
 * bills they make a new Receipt / Payment for the party). Ctrl+P prints the party's statement in the letterhead.
 */
@Component({
  selector: 'app-finance-outstanding',
  standalone: true,
  imports: [TransactionToolbarComponent],
  templateUrl: './finance-outstanding-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-ledger-report-component.scss', './finance-outstanding-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceOutstandingComponent {
  private api = inject(FinanceService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);
  private toasts = inject(ToastService);

  readonly money = money;
  readonly amt = amt;
  readonly dmy = dmy;
  readonly partyNote = partyNote;
  readonly phoneNote = phoneNote;
  readonly lineRef = lineRef;

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly me = signal<FinanceMe | null>(null);
  /** D receivables, C payables. */
  readonly side = signal<'D' | 'C'>('D');
  readonly billView = signal(false);
  readonly asOn = signal(ymd(new Date()));
  readonly basis = signal<'due' | 'bill'>('due');
  readonly groupId = signal<number | null>(null);
  readonly groups = signal<{ id: number; name: string; depth: number }[]>([]);
  readonly overdueOnly = signal(false);
  /** The party opened with Enter (its bills). */
  readonly partyId = signal<number | null>(null);
  readonly report = signal<OutstandingDto | null>(null);
  readonly cursor = signal(-1);
  readonly find = signal('');
  readonly keysOpen = signal(false);
  private want = 0;
  private wantLine = 0;

  readonly cols = computed<AgeCol[]>(() => ageCols(this.basis()));
  readonly list = computed(() => sideOf(this.report(), this.side()));
  readonly parties = computed(() => partiesShown(this.list()?.parties ?? [], this.find(), this.overdueOnly()));
  readonly total = computed(() => totalOf(this.parties()));
  readonly bills = computed<BillRow[]>(() => billWise(this.parties(), this.overdueOnly()));
  readonly party = computed(() => this.list()?.parties.find(p => p.ledgerId === this.partyId()) ?? null);
  readonly lines = computed<OutstandingBillDto[]>(() => this.party()?.lines ?? []);
  readonly mode = computed<'party' | 'bills' | 'lines'>(() => this.party() ? 'lines' : this.billView() ? 'bills' : 'party');
  readonly count = computed(() => this.mode() === 'lines' ? this.lines().length : this.mode() === 'bills' ? this.bills().length : this.parties().length);
  readonly selParty = computed<OutstandingPartyDto | null>(() => {
    if (this.party()) return this.party();
    if (this.mode() === 'bills') return this.bills()[this.cursor()]?.party ?? null;
    return this.parties()[this.cursor()] ?? null;
  });
  readonly sideName = computed(() => this.side() === 'D' ? 'Receivables' : 'Payables');
  readonly groupName = computed(() => this.groups().find(g => g.id === this.groupId())?.name ?? '');
  readonly canLedger = computed(() => !!this.me()?.ledgerReport?.view);
  readonly billsTotal = computed(() => this.bills().reduce((s, b) => s + +b.bill.pending, 0));

  constructor() {
    const q = this.route.snapshot.queryParamMap;
    if (q.get('s') === 'C') this.side.set('C');
    this.billView.set(q.get('v') === 'b');
    const on = q.get('on');
    if (on && /^\d{4}-\d{2}-\d{2}$/.test(on)) this.asOn.set(on);
    if (q.get('b') === 'bill') this.basis.set('bill');
    this.groupId.set(Number(q.get('g')) || null);
    this.overdueOnly.set(q.get('od') === '1');
    this.partyId.set(Number(q.get('pty')) || null);
    this.want = Number(q.get('row')) || 0;
    this.init();
  }

  private async init(): Promise<void> {
    const me = await firstValueFrom(this.api.me()).catch(() => null);
    this.me.set(me?.data ?? null);
    if (!me?.success || !me.data?.outstanding?.view) {
      this.error.set('You do not have View on Finance › Outstanding. Ask the owner to tick it in Users & Roles.');
      this.loading.set(false);
      return;
    }
    this.loading.set(false);
    this.api.getGroups().subscribe({ next: r => this.groups.set(r.success && r.data ? partyGroups(r.data) : []), error: () => {} });
    this.load();
  }

  load(): void {
    if (!this.asOn()) return;
    this.busy.set(true);
    this.api.outstanding({ asOn: this.asOn(), basis: this.basis(), groupId: this.groupId() }).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the Outstanding.', 'error'); return; }
        this.report.set(r.data);
        if (this.partyId() !== null && !this.party()) this.partyId.set(null);
        this.afterLoad();
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not load the Outstanding.', 'error'); },
    });
    this.syncUrl();
  }

  /** Back from a voucher or a ledger: the row looked at is selected again. */
  private afterLoad(): void {
    const want = this.want;
    this.want = 0;
    let at = -1;
    if (want) {
      if (this.mode() === 'lines') at = this.lines().findIndex(l => l.voucherId === want);
      else if (this.mode() === 'bills') at = this.bills().findIndex(b => b.bill.voucherId === want);
      else at = this.parties().findIndex(p => p.ledgerId === want);
    }
    const n = this.count();
    this.cursor.set(at >= 0 ? at : n ? Math.min(Math.max(this.cursor(), 0), n - 1) : -1);
    this.scrollCursor();
  }

  private syncUrl(): void {
    this.router.navigate([], {
      relativeTo: this.route, replaceUrl: true,
      queryParams: { s: this.side() === 'C' ? 'C' : null, v: this.billView() ? 'b' : null, on: this.asOn() === ymd(new Date()) ? null : this.asOn(),
                     b: this.basis() === 'bill' ? 'bill' : null, g: this.groupId(), od: this.overdueOnly() ? 1 : null, pty: this.partyId(), row: null, mark: null },
    });
  }

  setSide(s: 'D' | 'C'): void { if (this.side() === s) return; this.side.set(s); this.partyId.set(null); this.find.set(''); this.cursor.set(0); this.syncUrl(); this.scrollCursor(); }
  setBillView(on: boolean): void { this.billView.set(on); this.partyId.set(null); this.cursor.set(0); this.syncUrl(); }
  setBasis(b: 'due' | 'bill'): void { if (this.basis() !== b) { this.basis.set(b); this.load(); } }
  setAsOn(v: string): void { if (v && /^\d{4}-\d{2}-\d{2}$/.test(v)) { this.asOn.set(v); this.load(); } }
  setGroup(v: string): void { this.groupId.set(Number(v) || null); this.partyId.set(null); this.load(); }
  toggleOverdue(): void { this.overdueOnly.set(!this.overdueOnly()); this.cursor.set(0); this.syncUrl(); }
  pick(i: number): void { this.cursor.set(i); }
  focusAsOn(): void { setTimeout(() => (this.host.nativeElement.querySelector('input[name=asOn]') as HTMLInputElement | null)?.focus()); }

  // ── drill: party → its bills → a voucher ──

  openParty(p: OutstandingPartyDto | null = this.parties()[this.cursor()] ?? null): void {
    if (!p) return;
    this.partyId.set(p.ledgerId);
    this.find.set('');
    this.cursor.set(0);
    this.syncUrl();
    this.scrollCursor();
  }
  back(): void {
    const id = this.partyId();
    if (id === null) return;
    this.partyId.set(null);
    const at = this.billView() ? this.bills().findIndex(b => b.party.ledgerId === id) : this.parties().findIndex(p => p.ledgerId === id);
    this.cursor.set(Math.max(0, at));
    this.syncUrl();
    this.scrollCursor();
  }

  /** Enter: a party opens its bills; a bill (or an entry) opens its voucher. */
  open(): void {
    const m = this.mode();
    if (m === 'party') { this.openParty(); return; }
    const b = m === 'lines' ? this.lines()[this.cursor()] : this.bills()[this.cursor()]?.bill;
    if (b) this.openVoucher(b);
  }

  openVoucher(b: OutstandingBillDto): void {
    if (!b.voucherId || !b.voucherTypeId) {
      this.toasts.flash(b.opening ? 'An opening bill is changed in Masters › Opening Balances.' : 'This line has no voucher to open.', 'error');
      return;
    }
    const goods = movePage(b.voucherTypeId);   // sales, purchase and stock vouchers have their own pages
    if (goods) {
      if (!(this.me()?.[goods.right] as { view?: boolean } | undefined)?.view) { this.toasts.flash(`You do not have View on Finance › ${goods.name}.`, 'error'); return; }
      this.router.navigate([goods.path], { queryParams: { [goods.param ?? 'open']: b.voucherId, back: this.backUrl(), backName: this.backName() } });
      return;
    }
    const path = VOUCHER_PATH[b.voucherTypeId];
    const rt = VOUCHER_RIGHT[b.voucherTypeId];
    if (!path || !rt) { this.toasts.flash('That voucher type has no page yet.', 'error'); return; }
    if (!this.me()?.[rt]?.view) { this.toasts.flash('You do not have View on that voucher type.', 'error'); return; }
    this.router.navigate([path], { queryParams: { open: b.voucherId, back: this.backUrl(), backName: this.backName() } });
  }

  /** Ctrl+L: the party's Ledger report, this financial year to the as-on date. */
  ledgerReport(p: OutstandingPartyDto | null = this.selParty()): void {
    if (!p) return;
    if (!this.canLedger()) { this.toasts.flash('You do not have View on Finance › Ledger Report.', 'error'); return; }
    const d = new Date(this.asOn() + 'T00:00:00');
    const fy = ymd(new Date(d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1, 3, 1));
    const back = this.router.parseUrl(this.router.url);
    back.queryParams = { ...back.queryParams, row: p.ledgerId };
    delete back.queryParams['mark'];
    this.router.navigate(['/finance/reports/ledger'], {
      queryParams: { ledger: p.ledgerId, p: 'range', from: fy, to: this.asOn(), back: this.router.serializeUrl(back), backName: this.backName() },
    });
  }

  /** In a party's bills: F6 a Receipt, F5 a Payment, for the party, dated as on. */
  newFor(type: number): void {
    const p = this.party();
    if (!p) return;
    const name = type === VOUCHER_TYPE.receipt ? 'Receipt' : 'Payment';
    if (!this.me()?.[VOUCHER_RIGHT[type]]?.create) { this.toasts.flash(`You do not have Create on Finance › ${name}.`, 'error'); return; }
    this.router.navigate([VOUCHER_PATH[type]], { queryParams: { open: 'new', ledger: p.ledgerId, date: this.asOn(), back: this.backUrl(), backName: this.backName() } });
  }

  private backUrl(): string {
    const t = this.router.parseUrl(this.router.url);
    delete t.queryParams['row'];
    delete t.queryParams['mark'];
    return this.router.serializeUrl(t);
  }
  private backName(): string {
    const p = this.party();
    return `Outstanding · ${this.sideName()}${p ? ' › ' + (p.name ?? '') : ''}: as on ${dmy(this.asOn())}`;
  }

  onFind(): void { setTimeout(() => (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus()); }
  private scrollCursor(): void { setTimeout(() => this.host.nativeElement.querySelector('.r.sel')?.scrollIntoView?.({ block: 'nearest' })); }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented || this.loading() || this.error()) return;
    const t = e.target as HTMLElement | null;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? '');
    const inFind = !!t?.classList?.contains('find-box');
    const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
    const fire = (run: () => void) => { e.preventDefault(); run(); };
    const k = e.key.toLowerCase();
    if (plain && (e.key === 'F6' || e.key === 'F5')) {
      return fire(() => this.party() ? this.newFor(e.key === 'F6' ? VOUCHER_TYPE.receipt : VOUCHER_TYPE.payment) : this.setSide(e.key === 'F6' ? 'D' : 'C'));
    }
    if (e.altKey && !e.ctrlKey) {
      if (e.key === 'F5') return fire(() => this.setBillView(!this.billView()));
      if (e.key === 'F2') return fire(() => this.focusAsOn());
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      if (k === 'p') return fire(() => this.onStatement());
      if (k === 'l') return fire(() => this.ledgerReport());
      if (k === 'o') return fire(() => this.toggleOverdue());
    }
    if (e.key === 'Escape' && inFind && this.find()) return fire(() => this.find.set(''));
    if (typing && !inFind) return;
    const n = this.count();
    const move = (to: number) => fire(() => { this.cursor.set(Math.max(0, Math.min(n - 1, to))); this.scrollCursor(); });
    if (e.key === 'ArrowDown' && n) return move(this.cursor() + 1);
    if (e.key === 'ArrowUp' && n) return move(this.cursor() - 1);
    if (e.key === 'PageDown' && n) return move(this.cursor() + 15);
    if (e.key === 'PageUp' && n) return move(this.cursor() - 15);
    if (e.key === 'Home' && n && !inFind) return move(0);
    if (e.key === 'End' && n && !inFind) return move(n - 1);
    if (e.key === 'Enter' && plain && n) return fire(() => this.open());
    if ((e.key === 'Escape' || (e.key === 'Backspace' && !inFind)) && plain && this.party()) return fire(() => this.back());
  }

  // ── print, statement and Excel ──

  private filterText(o: OutstandingDto): string {
    return [this.sideName(), `as on ${dmy(o.asOn)}`, `ageing by ${this.basis() === 'bill' ? 'bill date' : 'due date'}`,
            this.groupName(), this.overdueOnly() ? 'overdue only' : ''].filter(Boolean).join(' · ');
  }

  onPrint(): void {
    const o = this.report();
    if (!o) return;
    const b = '\u00a0';
    const cols = this.cols();
    const m = this.mode();
    this.printer.print(async (): Promise<FinancePrintDoc> => {
      if (m === 'lines') return this.statementDoc(this.party()!, false);
      if (m === 'bills') {
        const rows: PrintRow[] = this.bills().map(x => ({ cells: [dmy(x.bill.refDate), lineRef(x.bill), x.party.name ?? '', dmy(x.bill.dueDate), x.bill.overdueDays ? `${x.bill.overdueDays} days` : b, money(x.bill.pending)] }));
        rows.push({ cls: 'total', cells: [`${this.bills().length} bills · bill-wise parties only`, '', '', '', '', money(this.billsTotal())] });
        return { title: `Outstanding ${this.sideName()}: bill-wise`, subtitle: this.filterText(o),
                 blocks: [{ kind: 'table', columns: [{ title: 'Bill date' }, { title: 'Ref no', mono: true }, { title: 'Party' }, { title: 'Due on' }, { title: 'Overdue', right: true }, { title: 'Pending', right: true }], rows }] };
      }
      const t = this.total();
      const rows: PrintRow[] = this.parties().map(p => ({ cells: [p.name ?? '', p.isBillWise ? String(p.bills) : '—', ...cols.map(c => amt(p[c.key]) || b), amt(p.onAccount) || b, money(p.pending), balanceText(p, this.side())] }));
      rows.push({ cls: 'total', cells: [`Total · ${this.parties().length} parties`, String(t.bills), ...cols.map(c => amt(t[c.key]) || b), amt(t.onAccount) || b, money(t.pending), `${money(t.balance)} ${this.side() === 'D' ? 'Dr' : 'Cr'}`] });
      return { title: `Outstanding ${this.sideName()}`, subtitle: this.filterText(o), landscape: true,
               blocks: [
                 { kind: 'fields', fields: [['Branch', o.branchName ?? ''], ['As on', dmy(o.asOn)], ['Overdue', money(t.overdue)]] },
                 { kind: 'table', columns: [{ title: 'Party' }, { title: 'Bills', right: true }, ...cols.map(c => ({ title: c.title, right: true })), { title: 'On account', right: true }, { title: 'Pending', right: true }, { title: 'Ledger balance', right: true }], rows },
               ] };
    });
  }

  private statementDoc(p: OutstandingPartyDto, letter: boolean): FinancePrintDoc {
    const o = this.report()!;
    const blocks: FinancePrintDoc['blocks'] = [];
    if (letter && this.side() === 'D') blocks.push({ kind: 'note', text: `Dear Sir / Madam, the following bills are pending in our books${p.overdue > 0 ? '. Kindly arrange payment of the overdue amount.' : '.'}` });
    blocks.push({ kind: 'fields', fields: [['Party', p.name ?? ''], ['As on', dmy(o.asOn)], ['Branch', o.branchName ?? '']] });
    blocks.push({ kind: 'table', columns: [{ title: 'Bill date' }, { title: 'Ref no', mono: true }, { title: 'Due on' }, { title: 'Bill amount', right: true }, { title: 'Pending', right: true }, { title: 'Overdue', right: true }], rows: statementRows(p) });
    return { title: `Statement of account · ${p.name ?? ''}`, subtitle: `as on ${dmy(o.asOn)}`, blocks };
  }

  /** Ctrl+P: the selected party's statement in the letterhead (printed; no e-mail). */
  onStatement(): void {
    const p = this.selParty();
    if (!p) { this.toasts.flash('Choose a party first.', 'error'); return; }
    this.printer.print(async () => this.statementDoc(p, true));
  }

  async onExcel(): Promise<void> {
    const o = this.report();
    if (!o) return;
    try {
      const cols = this.cols();
      if (this.mode() === 'party') {
        const rows: Record<string, string | number | null>[] = this.parties().map(p => {
          const r: Record<string, string | number | null> = { name: p.name, group: p.groupName, billWise: p.isBillWise ? 'Yes' : 'No', bills: p.isBillWise ? p.bills : null };
          for (const c of cols) r[c.key] = +p[c.key] || null;
          return { ...r, onAccount: +p.onAccount || null, pending: +p.pending, overdue: +p.overdue || null, mobile: p.mobile };
        });
        await exportExcel({
          key: 'outstanding', title: `Outstanding ${this.sideName()}`, filters: [o.branchName ?? '', this.filterText(o)].filter(Boolean).join(' · '), companyName: '', rows,
          fileName: `Outstanding-${this.sideName()}-${o.asOn.slice(0, 10)}.xlsx`,
          columns: [{ key: 'name', title: 'Party' }, { key: 'group', title: 'Group' }, { key: 'billWise', title: 'Bill-wise' }, { key: 'bills', title: 'Bills' },
                    ...cols.map(c => ({ key: c.key, title: c.title, kind: 'money' as const })), { key: 'onAccount', title: 'On account', kind: 'money' as const },
                    { key: 'pending', title: 'Pending', kind: 'money' as const }, { key: 'overdue', title: 'Overdue', kind: 'money' as const }, { key: 'mobile', title: 'Mobile' }],
        });
        return;
      }
      const src: BillRow[] = this.mode() === 'lines' ? this.lines().map(bill => ({ party: this.party()!, bill })) : this.bills();
      const rows = src.map(({ party, bill }) => ({ party: party.name, date: dmy(bill.refDate), ref: lineRef(bill), voucher: bill.voucherNo ?? (bill.opening ? 'Opening' : ''),
        due: dmy(bill.dueDate), overdue: bill.overdueDays ?? null, original: +bill.original || null, pending: +bill.pending, settledBy: bill.settledBy ?? '' }));
      await exportExcel({
        key: 'outstanding-bills', title: `Outstanding ${this.sideName()}${this.party() ? ': ' + this.party()!.name : ': bill-wise'}`, filters: this.filterText(o), companyName: '', rows,
        fileName: `Outstanding-bills-${o.asOn.slice(0, 10)}.xlsx`,
        columns: [{ key: 'party', title: 'Party' }, { key: 'date', title: 'Bill date' }, { key: 'ref', title: 'Ref no' }, { key: 'voucher', title: 'Voucher' }, { key: 'due', title: 'Due on' },
                  { key: 'overdue', title: 'Overdue days' }, { key: 'original', title: 'Bill amount', kind: 'money' }, { key: 'pending', title: 'Pending', kind: 'money' }, { key: 'settledBy', title: 'Settled by' }],
      });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }

  balanceText(p: OutstandingPartyDto): string { return balanceText(p, this.side()); }
  ageOf(p: OutstandingPartyDto, c: AgeCol): number { return +p[c.key]; }
  totalAge(c: AgeCol): number { return +this.total()[c.key]; }
}
