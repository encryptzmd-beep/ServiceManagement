import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ApiResponse } from '../../Models/ApiModels';
import { DaybookDto, DaybookRowDto, FinanceMe } from '../../Models/FinanceModels';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { exportExcel } from '../crm-reports-component/crm-export';
import { money } from '../finance-ledgers-component/finance-masters';
import { FinancePrintDoc, FinancePrintService, PrintRow } from '../finance-shell-component/finance-print';
import { TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { dmy, ymd } from '../finance-vouchers-component/voucher-rules';
import { DAY_PERIODS, DAY_TYPES, DayPeriod, dayAmount, dayLines, dayMatches, dayName, dayParticulars, dayRange, enteredText, typesText } from './daybook-rules';
import { NEW_KEYS, mayMake, newPath, VOUCHER_PATH, VOUCHER_RIGHT, newVoucherDate } from './ledger-report-rules';
import { goodsPage } from './stock-summary-rules';

const PAGE = 500;

/** A row of the list: a day line (more than one day in the period) or a voucher. */
type DayItem = { kind: 'day'; date: string; vouchers: number; amount: number } | { kind: 'v'; row: DaybookRowDto; at: number };

/**
 * Finance › Reports › Daybook (page 14): every voucher of the branch chosen at the top in a period, oldest first,
 * Today by default (Tally's Day Book). Detailed (Alt+F5) shows each voucher's double entry; Show cancelled lists the
 * cancelled ones greyed out. Same keys as the Ledger report: Enter changes the voucher, F4–F9 make a new one, Alt+I one
 * on the row's date, Alt+2 a copy, Alt+D cancels, F2 another day, Alt+F2 the period. Esc or Save on the voucher comes back here.
 */
@Component({
  selector: 'app-finance-daybook',
  standalone: true,
  imports: [TransactionToolbarComponent],
  templateUrl: './finance-daybook-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-ledger-report-component.scss', './finance-daybook-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceDaybookComponent {
  private api = inject(FinanceService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);
  private toasts = inject(ToastService);

  readonly periods = DAY_PERIODS;
  readonly types = DAY_TYPES;
  readonly newKeys = NEW_KEYS;
  readonly money = money;
  readonly dmy = dmy;
  readonly dayName = dayName;
  readonly typesText = typesText;

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly me = signal<FinanceMe | null>(null);
  readonly period = signal<DayPeriod>('today');
  readonly range = signal<{ from: string; to: string }>({ from: '', to: '' });
  readonly picked = signal<number[]>([]);
  readonly cancelled = signal(false);
  readonly detailed = signal(false);
  readonly report = signal<DaybookDto | null>(null);
  readonly cursor = signal(-1);
  readonly find = signal('');
  readonly marked = signal(0);
  readonly keysOpen = signal(false);
  private backRow = 0;
  private readonly today = ymd(new Date());

  readonly dates = computed(() => dayRange(this.period(), new Date(), this.range()));
  readonly oneDay = computed(() => { const r = this.report(); return !r || r.from.slice(0, 10) === r.to.slice(0, 10); });
  /** The vouchers that match the find box (the cursor moves over these). */
  readonly rows = computed(() => (this.report()?.items ?? []).filter(x => dayMatches(x, this.find())));
  readonly selected = computed(() => this.rows()[this.cursor()] ?? null);
  /** The list with a day line above each day's first voucher when the period has more than one day. */
  readonly items = computed<DayItem[]>(() => {
    const r = this.report();
    const out: DayItem[] = [];
    let day = '';
    this.rows().forEach((row, at) => {
      const d = row.voucherDate.slice(0, 10);
      if (!this.oneDay() && d !== day) {
        const s = r?.days.find(x => x.voucherDate.slice(0, 10) === d);
        out.push({ kind: 'day', date: d, vouchers: s?.vouchers ?? 0, amount: +(s?.amount ?? 0) });
        day = d;
      }
      out.push({ kind: 'v', row, at });
    });
    return out;
  });
  readonly unbalanced = computed(() => { const r = this.report(); return !!r && Math.abs(+r.debit - +r.credit) >= 0.005; });
  readonly canCancelSel = computed(() => { const r = this.selected(); return !!r && r.status !== 3 && !goodsPage(r) && !!this.me()?.[VOUCHER_RIGHT[r.voucherTypeId]]?.delete; });

  canNew(type: number | null): boolean { return mayMake(this.me(), type); }
  private rightOf(type: number) { return this.me()?.[VOUCHER_RIGHT[type]]; }
  part(r: DaybookRowDto) { return dayParticulars(r); }
  lines(r: DaybookRowDto) { return dayLines(r); }
  amt(r: DaybookRowDto) { return dayAmount(r); }
  entered(r: DaybookRowDto) { return enteredText(r.enteredAt, this.today); }

  constructor() {
    const q = this.route.snapshot.queryParamMap;
    const p = q.get('p') as DayPeriod | null;
    if (p && this.periods.some(x => x.id === p)) this.period.set(p);
    if (q.get('from') && q.get('to')) this.range.set({ from: q.get('from')!, to: q.get('to')! });
    this.picked.set((q.get('t') ?? '').split(',').map(Number).filter(n => this.types.some(t => t.id === n)));
    this.cancelled.set(q.get('c') === '1');
    this.detailed.set(q.get('d') === '1');
    this.marked.set(Number(q.get('mark')) || 0);
    this.backRow = Number(q.get('row')) || 0;
    this.init();
  }

  private async init(): Promise<void> {
    const me = await firstValueFrom(this.api.me()).catch(() => null);
    this.me.set(me?.data ?? null);
    if (!me?.success || !me.data?.daybook?.view) {
      this.error.set('You do not have View on Finance › Daybook. Ask the owner to tick it in Users & Roles.');
      this.loading.set(false);
      return;
    }
    this.loading.set(false);
    this.load();
  }

  // ── the report ──

  load(more = false): void {
    const { from, to } = this.dates();
    if (!from || !to) return;
    this.busy.set(true);
    const have = more ? this.report()?.items ?? [] : [];
    this.api.daybook({ from, to, types: this.picked(), cancelled: this.cancelled(), skip: have.length, take: PAGE }).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the Daybook.', 'error'); return; }
        this.report.set({ ...r.data, items: [...have, ...r.data.items] });
        if (!more) this.afterLoad();
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not load the Daybook.', 'error'); },
    });
    if (!more) this.syncUrl();
  }

  private afterLoad(): void {
    const want = this.marked() || this.backRow;
    this.backRow = 0;
    const rows = this.rows();
    const at = want ? rows.findIndex(x => x.voucherId === want) : -1;
    this.cursor.set(at >= 0 ? at : rows.length ? Math.min(Math.max(this.cursor(), 0), rows.length - 1) : -1);
    if (at >= 0) { this.scrollCursor(); setTimeout(() => this.marked.set(0), 2500); }
    else this.marked.set(0);
  }

  private syncUrl(): void {
    const p = this.period();
    this.router.navigate([], {
      relativeTo: this.route, replaceUrl: true,
      queryParams: { p: p === 'today' ? null : p, from: p === 'range' ? this.range().from || null : null, to: p === 'range' ? this.range().to || null : null,
                     t: this.picked().length ? this.picked().join(',') : null, c: this.cancelled() ? 1 : null, d: this.detailed() ? 1 : null, mark: null, row: null },
    });
  }

  setPeriod(p: DayPeriod): void {
    if (p === 'range' && !this.range().from) this.range.set({ ...this.dates() });
    this.period.set(p);
    this.cursor.set(0);
    this.load();
  }
  setRange(part: 'from' | 'to', v: string): void {
    this.range.set({ ...this.range(), [part]: v });
    if (this.range().from && this.range().to) { this.cursor.set(0); this.load(); }
  }
  /** F2: one other day (the From – To boxes on the same date). */
  anotherDay(): void {
    const d = this.selected()?.voucherDate?.slice(0, 10) ?? this.dates().to;
    this.range.set({ from: d, to: d });
    this.period.set('range');
    this.load();
    setTimeout(() => (this.host.nativeElement.querySelector('.dates input') as HTMLInputElement | null)?.focus());
  }
  /** All, or a set of types (a click on a type adds or removes it). */
  toggleType(id: number | null): void {
    if (id === null) this.picked.set([]);
    else {
      const now = this.picked();
      const next = now.includes(id) ? now.filter(x => x !== id) : [...now, id];
      this.picked.set(next.length === this.types.length ? [] : next);
    }
    this.cursor.set(0);
    this.load();
  }
  toggleCancelled(): void { this.cancelled.set(!this.cancelled()); this.load(); }
  toggleDetailed(): void { this.detailed.set(!this.detailed()); this.syncUrl(); }
  pick(i: number): void { this.cursor.set(i); }

  // ── open, change and add (Tally's keys) ──

  private backUrl(): string {
    const t = this.router.parseUrl(this.router.url);
    delete t.queryParams['mark'];
    delete t.queryParams['row'];
    return this.router.serializeUrl(t);
  }
  private backName(): string {
    const r = this.report();
    if (!r) return 'Daybook';
    const p = this.periods.find(x => x.id === this.period());
    return this.oneDay() ? `Daybook: ${p && this.period() !== 'range' ? p.name + ', ' : ''}${dmy(r.from)}` : `Daybook: ${dmy(r.from)} – ${dmy(r.to)}`;
  }
  private goVoucher(type: number, params: Record<string, string | number | null>): void {
    const path = params['open'] === 'new' ? newPath(type) : VOUCHER_PATH[type];
    if (!path) { this.toasts.flash('That voucher type has no page yet.', 'error'); return; }
    this.router.navigate([path], { queryParams: { ...params, back: this.backUrl(), backName: this.backName() } });
  }

  alter(r: DaybookRowDto | null = this.selected()): void {
    if (!r) return;
    const goods = goodsPage(r);   // sales, purchase and stock vouchers have their own pages
    if (goods) {
      if (!(this.me()?.[goods.right] as { view?: boolean } | undefined)?.view) { this.toasts.flash(`You do not have View on Finance › ${goods.name}.`, 'error'); return; }
      this.router.navigate([goods.path], { queryParams: { [goods.param ?? 'open']: r.voucherId, back: this.backUrl(), backName: this.backName() } });
      return;
    }
    const rt = this.rightOf(r.voucherTypeId);
    if (!rt?.view) { this.toasts.flash(`You do not have View on Finance › ${r.voucherTypeName ?? 'this voucher'}.`, 'error'); return; }
    this.goVoucher(r.voucherTypeId, { open: r.voucherId, edit: rt.edit && r.status !== 3 ? 1 : null });
  }

  /** F4–F9: a new voucher on the period's last day (today when the period runs to today); Alt+I on the row's date. */
  newVoucher(type: number | null, onRow = false): void {
    const name = NEW_KEYS.find(k => k.type === type)?.name ?? '';
    if (!type) return;
    if (!this.canNew(type)) { this.toasts.flash(`You do not have Create on Finance › ${name}.`, 'error'); return; }
    const date = newVoucherDate(this.dates(), this.today, onRow ? this.selected()?.voucherDate : null);
    this.goVoucher(type, { open: 'new', date });
  }
  /** Alt+I: a voucher of the selected row's type, on its date. The other goods vouchers are made on their own pages. */
  insert(): void {
    const r = this.selected();
    if (!r) return;
    if (r.voucherTypeId <= 2 || !goodsPage(r)) { this.newVoucher(r.voucherTypeId, true); return; }
    this.ownPage(r.voucherTypeName);
  }
  private ownPage(name: string | null | undefined): void { this.toasts.flash(`Open the ${name ?? 'voucher'} (Enter) and do this on its own page.`, 'error'); }
  duplicate(): void {
    const r = this.selected();
    if (!r) return;
    if (goodsPage(r)) { this.ownPage(r.voucherTypeName); return; }
    if (!this.rightOf(r.voucherTypeId)?.create) { this.toasts.flash(`You do not have Create on Finance › ${r.voucherTypeName ?? ''}.`, 'error'); return; }
    this.goVoucher(r.voucherTypeId, { open: 'new', copy: r.voucherId, date: this.today });
  }
  cancelSelected(): void {
    const r = this.selected();
    if (!r) return;
    if (r.status === 3) { this.toasts.flash(`${r.voucherNo} is already cancelled.`, 'error'); return; }
    if (goodsPage(r)) { this.ownPage(r.voucherTypeName); return; }
    if (!this.rightOf(r.voucherTypeId)?.delete) { this.toasts.flash(`You do not have the right to cancel on Finance › ${r.voucherTypeName ?? ''}.`, 'error'); return; }
    this.goVoucher(r.voucherTypeId, { open: r.voucherId, cancel: 1 });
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
    const nk = NEW_KEYS.find(k => k.key === e.key);
    if (plain && nk) return fire(() => this.newVoucher(nk.type));
    if (plain && e.key === 'F2') return fire(() => this.anotherDay());
    if (e.altKey && !e.ctrlKey) {
      if (e.key === 'F5') return fire(() => this.toggleDetailed());
      if (e.key === 'F2') return fire(() => this.setPeriod('range'));
      const k = e.key.toLowerCase();
      if (k === 'i') return fire(() => this.insert());
      if (k === '2') return fire(() => this.duplicate());
    }
    if (typing && !inFind) return;
    const n = this.rows().length;
    if (e.key === 'ArrowDown' && n) return fire(() => { this.cursor.set(Math.min(n - 1, this.cursor() + 1)); this.scrollCursor(); });
    if (e.key === 'ArrowUp' && n) return fire(() => { this.cursor.set(Math.max(0, this.cursor() - 1)); this.scrollCursor(); });
    if (e.key === 'PageDown' && n) return fire(() => { this.cursor.set(Math.min(n - 1, this.cursor() + 15)); this.scrollCursor(); });
    if (e.key === 'PageUp' && n) return fire(() => { this.cursor.set(Math.max(0, this.cursor() - 15)); this.scrollCursor(); });
    if (e.key === 'Home' && n && !inFind) return fire(() => { this.cursor.set(0); this.scrollCursor(); });
    if (e.key === 'End' && n && !inFind) return fire(() => { this.cursor.set(n - 1); this.scrollCursor(); });
    if (e.key === 'Enter' && plain && this.selected()) return fire(() => this.alter());
    if (e.key === 'Escape' && inFind && this.find()) return fire(() => this.find.set(''));
  }

  // ── print and Excel: every voucher of the period ──

  private async allRows(): Promise<DaybookDto | null> {
    const r = this.report();
    if (!r) return null;
    const { from, to } = this.dates();
    let items = r.items;
    for (let i = 0; i < 50 && items.length < r.rows; i++) {
      const x: ApiResponse<DaybookDto> = await firstValueFrom(this.api.daybook({ from, to, types: this.picked(), cancelled: this.cancelled(), skip: items.length, take: 1000 }));
      if (!x.success || !x.data) throw new Error(x.message || 'Could not load the Daybook.');
      items = items.concat(x.data.items);
      if (!x.data.items.length) break;
    }
    return { ...r, items };
  }

  private filtersText(r: DaybookDto): string {
    const t = this.picked().length ? this.types.filter(x => this.picked().includes(x.id)).map(x => x.name).join(', ') : 'All voucher types';
    return [r.branchName ?? '', `${dmy(r.from)} to ${dmy(r.to)}`, t, this.cancelled() ? 'with cancelled' : ''].filter(Boolean).join(' · ');
  }

  private printRows(r: DaybookDto): PrintRow[] {
    const rows: PrintRow[] = [];
    let day = '';
    const many = r.from.slice(0, 10) !== r.to.slice(0, 10);
    for (const x of r.items) {
      const d = x.voucherDate.slice(0, 10);
      if (many && d !== day) {
        const s = r.days.find(y => y.voucherDate.slice(0, 10) === d);
        const b = '\u00a0';   // blank, so the print does not fill it with a dash
        rows.push({ cls: 'bold', cells: [`${dmy(d)} · ${dayName(d)}`, b, b, `${s?.vouchers ?? 0} voucher(s)`, s ? money(+s.amount) : b, b] });
        day = d;
      }
      const p = dayParticulars(x);
      const a = dayAmount(x);
      const text = x.status === 3 ? `${p.name} · Cancelled${x.cancelReason ? ': ' + x.cancelReason : ''}`
        : [p.name + (p.more ? ` + ${p.more} more` : ''), p.info,
           this.detailed() ? dayLines(x).map(l => `${l.side} ${l.name} ${money(l.amount)}${l.bills ? ' (' + l.bills + ')' : ''}`).join('; ') : '',
           this.detailed() && x.narration ? x.narration : ''].filter(Boolean).join(' · ');
      rows.push({ cells: [dmy(x.voucherDate), x.voucherNo ?? '', x.voucherTypeName ?? '', text, a.debit ? money(a.debit) : '', a.credit ? money(a.credit) : ''] });
    }
    rows.push({ cls: 'total', cells: ['', '', '', `Total · ${r.vouchers} voucher(s)`, money(+r.debit), money(+r.credit)] });
    return rows;
  }

  onPrint(): void {
    if (!this.report()) return;
    this.printer.print(async (): Promise<FinancePrintDoc> => {
      const r = (await this.allRows())!;
      return {
        title: 'Day Book', subtitle: `${dmy(r.from)} – ${dmy(r.to)}`, landscape: true,
        blocks: [
          { kind: 'fields', fields: [['Branch', r.branchName ?? ''], ['Period', `${dmy(r.from)} to ${dmy(r.to)}`], ['Vouchers', `${r.vouchers}${typesText(r) ? ' (' + typesText(r) + ')' : ''}`]] },
          { kind: 'table', columns: [{ title: 'Date' }, { title: 'Number', mono: true }, { title: 'Type' }, { title: 'Particulars' },
            { title: 'Debit', right: true }, { title: 'Credit', right: true }], rows: this.printRows(r) },
        ],
      };
    });
  }

  async onExcel(): Promise<void> {
    try {
      const r = await this.allRows();
      if (!r) return;
      const rows: Record<string, string | number | null>[] = [];
      for (const x of r.items) {
        const p = dayParticulars(x);
        const a = dayAmount(x);
        rows.push({ date: dmy(x.voucherDate), number: x.voucherNo ?? '', type: x.voucherTypeName ?? '', status: x.status === 3 ? 'Cancelled' : 'Saved',
                    particulars: [p.name + (p.more ? ` + ${p.more} more` : ''), p.info].filter(Boolean).join(' · '),
                    debit: a.debit, credit: a.credit, narration: x.narration ?? '', by: x.enteredBy ?? '' });
        if (this.detailed()) for (const l of dayLines(x)) rows.push({ date: '', number: '', type: '', status: '', particulars: `${l.side} ${l.name}${l.bills ? ' · ' + l.bills : ''}`,
                                                                        debit: l.side === 'Dr' ? l.amount : null, credit: l.side === 'Cr' ? l.amount : null, narration: l.note, by: '' });
      }
      rows.push({ date: '', number: '', type: '', status: '', particulars: `Total · ${r.vouchers} voucher(s)`, debit: +r.debit, credit: +r.credit, narration: '', by: '' });
      await exportExcel({
        key: 'daybook', title: 'Day Book', filters: this.filtersText(r), companyName: '', rows,
        fileName: `Daybook-${r.from.slice(0, 10)}-${r.to.slice(0, 10)}.xlsx`,
        columns: [
          { key: 'date', title: 'Date' }, { key: 'number', title: 'Number' }, { key: 'type', title: 'Type' }, { key: 'status', title: 'Status' },
          { key: 'particulars', title: 'Particulars' }, { key: 'debit', title: 'Debit', kind: 'money' }, { key: 'credit', title: 'Credit', kind: 'money' },
          { key: 'narration', title: 'Narration' }, { key: 'by', title: 'Entered by' },
        ],
      });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }
}
