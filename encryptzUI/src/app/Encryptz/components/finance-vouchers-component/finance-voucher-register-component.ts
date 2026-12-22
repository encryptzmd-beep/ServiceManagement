import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ApiResponse } from '../../Models/ApiModels';
import {
  CostCentreDto, FinProjectDto, FinanceMe, LedgerPageDto, LedgerRowDto, VoucherRegisterDto, VoucherRegisterMonthsDto, VoucherRegisterQuery, VoucherRegisterRowDto,
} from '../../Models/FinanceModels';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { exportExcel } from '../crm-reports-component/crm-export';
import { money } from '../finance-ledgers-component/finance-masters';
import { FinancePrintDoc, FinancePrintService, PrintRow } from '../finance-shell-component/finance-print';
import { TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { FinanceDuplicateDialogComponent } from './finance-duplicate-dialog';
import { NEW_KEYS, VOUCHER_PATH, VOUCHER_RIGHT, newVoucherDate } from '../finance-reports-component/ledger-report-rules';
import { dmy, periodRange, ymd } from './voucher-rules';
import { voucherPrintDoc } from './voucher-print';
import {
  MonthLine, REG_PERIODS, REG_TYPES, RegPeriod, lettersText, monthLines, monthName, otherSideText, outOfOrderText, refText, regMatches, tickedTotal,
} from './voucher-register-rules';

const PAGE = 500;
const MAX_PRINT = 200;

/** The filters of the list (Ctrl+F2), kept in the URL so Esc on a voucher comes back to the same list. */
interface RegFilters { ledgerId: number | null; amountFrom: number | null; amountTo: number | null; status: number; costCentreId: number | null; finProjectId: number | null; seriesId: number | null; enteredBy: number | null; search: string; }
const NO_FILTERS: RegFilters = { ledgerId: null, amountFrom: null, amountTo: null, status: 1, costCentreId: null, finProjectId: null, seriesId: null, enteredBy: null, search: '' };
/** URL key of each filter. */
const FKEY: Record<keyof RegFilters, string> = { ledgerId: 'led', amountFrom: 'af', amountTo: 'at', status: 's', costCentreId: 'cc', finProjectId: 'pj', seriesId: 'sr', enteredBy: 'by', search: 'q' };

/**
 * Finance › Vouchers › Voucher Register (page 19, approved mock docs/mockups/finance-voucher-register.html). Every voucher of the
 * branch chosen at the top, as Tally's voucher register: the months of the period first (This FY, All types), Enter on a month lists
 * its vouchers in series and number order with filters (Ctrl+F2). A voucher dated before the one before it in its series is red.
 * Space / Ctrl+A tick vouchers; Alt+P prints the ticked ones, each on its own page in the letterhead (or the list when none is ticked).
 * Enter opens a voucher on its own page, Esc there comes back to the same row; Esc here goes back to the months.
 */
@Component({
  selector: 'app-finance-voucher-register',
  standalone: true,
  imports: [TransactionToolbarComponent, FinanceDuplicateDialogComponent],
  templateUrl: './finance-voucher-register-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', '../finance-reports-component/finance-ledger-report-component.scss', './finance-voucher-register-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceVoucherRegisterComponent {
  private api = inject(FinanceService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);
  private toasts = inject(ToastService);

  readonly periods = REG_PERIODS;
  readonly newKeys = NEW_KEYS;
  readonly money = money;
  readonly dmy = dmy;
  readonly monthName = monthName;
  readonly otherSideText = otherSideText;
  readonly outOfOrderText = outOfOrderText;
  readonly refText = refText;

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly me = signal<FinanceMe | null>(null);
  readonly period = signal<RegPeriod>('fy');
  readonly range = signal<{ from: string; to: string }>({ from: '', to: '' });
  readonly picked = signal<number[]>([]);
  /** The month listed (yyyymm), 0 = the whole period, null = the months table. */
  readonly month = signal<number | null>(null);
  readonly months = signal<VoucherRegisterMonthsDto | null>(null);
  readonly list = signal<VoucherRegisterDto | null>(null);
  readonly filters = signal<RegFilters>({ ...NO_FILTERS });
  readonly filtersOpen = signal(false);
  readonly ticked = signal<ReadonlySet<number>>(new Set());
  readonly cursor = signal(0);
  readonly find = signal('');
  readonly marked = signal(0);
  readonly keysOpen = signal(false);
  readonly ledgers = signal<LedgerRowDto[]>([]);
  readonly costCentres = signal<CostCentreDto[]>([]);
  readonly projects = signal<FinProjectDto[]>([]);
  private backRow = 0;
  private readonly today = ymd(new Date());

  readonly dates = computed(() => periodRange(this.period(), new Date(), this.range()));
  /** The types the caller may view (the chips); the API never lists another. */
  readonly types = computed(() => REG_TYPES.filter(t => !!this.me()?.[VOUCHER_RIGHT[t.id]]?.view));
  readonly shownTypes = computed(() => this.picked().length ? this.types().filter(t => this.picked().includes(t.id)) : this.types());
  readonly lines = computed<MonthLine[]>(() => monthLines(this.months()?.months ?? []));
  readonly typeTotals = computed(() => {
    const out: Record<number, number> = {};
    for (const m of this.months()?.months ?? []) for (const t of m.byType) out[t.voucherTypeId] = (out[t.voucherTypeId] ?? 0) + t.vouchers;
    return out;
  });
  readonly letters = computed(() => lettersText(this.typeTotals(), this.shownTypes().map(t => t.id)));
  /** The listed vouchers that match the find box (the cursor and the ticks work on these). */
  readonly rows = computed(() => (this.list()?.items ?? []).filter(x => regMatches(x, this.find())));
  readonly selected = computed(() => this.month() === null ? null : this.rows()[this.cursor()] ?? null);
  readonly selectedLine = computed(() => this.month() === null ? this.lines()[this.cursor()] ?? null : null);
  readonly tick = computed(() => tickedTotal(this.list()?.items ?? [], this.ticked()));
  readonly listTitle = computed(() => {
    const m = this.month(), r = this.months() ?? this.list();
    return m ? monthName(m) : r ? `${dmy(r.from)} – ${dmy(r.to)}` : '';
  });
  readonly typesName = computed(() => this.picked().length ? this.shownTypes().map(t => t.name).join(', ') : 'All types');
  readonly filterCount = computed(() => {
    const f = this.filters();
    return [f.ledgerId, f.amountFrom, f.amountTo, f.costCentreId, f.finProjectId, f.seriesId, f.enteredBy, f.search || null].filter(v => v !== null && v !== undefined).length + (f.status !== 1 ? 1 : 0);
  });
  readonly ledgerName = computed(() => this.ledgers().find(l => l.ledgerId === this.filters().ledgerId)?.name ?? '');
  readonly canCancelSel = computed(() => { const r = this.selected(); return !!r && r.status !== 3 && !!this.me()?.[VOUCHER_RIGHT[r.voucherTypeId]]?.delete; });

  canNew(type: number | null): boolean { return !!type && !!this.me()?.[VOUCHER_RIGHT[type]]?.create; }
  private rightOf(type: number) { return this.me()?.[VOUCHER_RIGHT[type]]; }
  count(l: MonthLine, type: number): number | '' { return l.byType[type] || ''; }
  entered(r: VoucherRegisterRowDto): string { return r.enteredAt ? `${r.enteredAt.slice(8, 10)}-${r.enteredAt.slice(5, 7)} · ${r.enteredAt.slice(11, 16)}` : ''; }
  monthLetters(l: MonthLine): string { return lettersText(l.byType, this.shownTypes().map(t => t.id)); }
  isTicked(r: VoucherRegisterRowDto): boolean { return this.ticked().has(r.voucherId); }

  constructor() {
    const q = this.route.snapshot.queryParamMap;
    const p = q.get('p') as RegPeriod | null;
    if (p && this.periods.some(x => x.id === p)) this.period.set(p);
    if (q.get('from') && q.get('to')) this.range.set({ from: q.get('from')!, to: q.get('to')! });
    this.picked.set((q.get('t') ?? '').split(',').map(Number).filter(n => REG_TYPES.some(t => t.id === n)));
    const m = q.get('m');
    this.month.set(m === null ? null : Number(m) || 0);
    const f: RegFilters = { ...NO_FILTERS };
    for (const k of Object.keys(FKEY) as (keyof RegFilters)[]) {
      const v = q.get(FKEY[k]);
      if (v === null || v === '') continue;
      if (k === 'search') f.search = v;
      else if (k === 'status') f.status = [0, 1, 3].includes(Number(v)) ? Number(v) : 1;
      else (f as unknown as Record<string, number | null>)[k] = Number.isFinite(Number(v)) ? Number(v) : null;
    }
    this.filters.set(f);
    this.filtersOpen.set(this.filterCount() > 0);
    this.marked.set(Number(q.get('mark')) || 0);
    this.backRow = Number(q.get('row')) || 0;
    this.init();
  }

  private async init(): Promise<void> {
    const me = await firstValueFrom(this.api.me()).catch(() => null);
    this.me.set(me?.data ?? null);
    if (!me?.success || !me.data?.voucherRegister?.view) {
      this.error.set('You do not have View on Finance › Voucher Register. Ask the owner to tick it in Users & Roles.');
      this.loading.set(false);
      return;
    }
    this.loading.set(false);
    this.loadMonths();
    if (this.month() !== null) this.loadList();
    this.loadPickLists();
  }

  /** The filter lists: ledgers, cost centres and projects (left empty when they cannot be read). */
  private async loadPickLists(): Promise<void> {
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
    const s = await firstValueFrom(this.api.getStructure()).catch(() => null);
    if (s?.success && s.data) { this.costCentres.set(s.data.costCentres ?? []); this.projects.set(s.data.projects ?? []); }
  }

  // ── the months ──

  loadMonths(): void {
    const { from, to } = this.dates();
    if (!from || !to) return;
    this.busy.set(true);
    this.api.voucherRegisterMonths({ from, to, types: this.picked() }).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the Voucher Register.', 'error'); return; }
        this.months.set(r.data);
        if (this.month() === null) {
          const lines = this.lines();
          const at = lines.findIndex(l => !l.empty && l.month && l.month.ym === Number(this.route.snapshot.queryParamMap.get('om')));
          this.cursor.set(at >= 0 ? at : Math.max(0, lines.findIndex(l => !l.empty)));
        }
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not load the Voucher Register.', 'error'); },
    });
    this.syncUrl();
  }

  /** The dates the list covers: the month (inside the period) or the whole period. */
  private listDates(): { from: string; to: string } {
    const m = this.month();
    const { from, to } = this.dates();
    if (!m) return { from, to };
    const y = Math.floor(m / 100), mo = m % 100;
    const a = ymd(new Date(y, mo - 1, 1)), b = ymd(new Date(y, mo, 0));
    return { from: a < from ? from : a, to: b > to ? to : b };
  }

  private query(skip: number, take: number): VoucherRegisterQuery {
    const f = this.filters();
    return { ...this.listDates(), types: this.picked(), ...f, search: f.search || null, skip, take };
  }

  loadList(more = false): void {
    if (this.month() === null) return;
    this.busy.set(true);
    const have = more ? this.list()?.items ?? [] : [];
    this.api.voucherRegister(this.query(have.length, PAGE)).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the vouchers.', 'error'); return; }
        this.list.set({ ...r.data, items: [...have, ...r.data.items] });
        if (!more) this.afterList();
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not load the vouchers.', 'error'); },
    });
    if (!more) this.syncUrl();
  }

  private afterList(): void {
    const want = this.marked() || this.backRow;
    this.backRow = 0;
    const rows = this.rows();
    const at = want ? rows.findIndex(x => x.voucherId === want) : -1;
    this.cursor.set(at >= 0 ? at : rows.length ? Math.min(Math.max(this.cursor(), 0), rows.length - 1) : 0);
    // ticks stay only on vouchers still listed
    const ids = new Set((this.list()?.items ?? []).map(x => x.voucherId));
    this.ticked.set(new Set([...this.ticked()].filter(id => ids.has(id))));
    if (at >= 0) { this.scrollCursor(); setTimeout(() => this.marked.set(0), 2500); }
    else this.marked.set(0);
  }

  private syncUrl(): void {
    const p = this.period();
    const f = this.filters();
    const fq: Record<string, string | number | null> = {};
    for (const k of Object.keys(FKEY) as (keyof RegFilters)[]) {
      const v = f[k];
      fq[FKEY[k]] = k === 'status' ? (v === 1 ? null : v as number) : v === null || v === '' ? null : v as string | number;
    }
    this.router.navigate([], {
      relativeTo: this.route, replaceUrl: true,
      queryParams: { p: p === 'fy' ? null : p, from: p === 'range' ? this.range().from || null : null, to: p === 'range' ? this.range().to || null : null,
                     t: this.picked().length ? this.picked().join(',') : null, m: this.month() === null ? null : this.month(), om: null, mark: null, row: null,
                     back: null, backName: null, ...(this.month() === null ? Object.fromEntries(Object.values(FKEY).map(k => [k, null])) : fq) },
    });
  }

  setPeriod(p: RegPeriod): void {
    if (p === 'range' && !this.range().from) this.range.set({ ...this.dates() });
    this.period.set(p);
    this.reload();
  }
  setRange(part: 'from' | 'to', v: string): void {
    this.range.set({ ...this.range(), [part]: v });
    if (this.range().from && this.range().to) this.reload();
  }
  toggleType(id: number | null): void {
    if (id === null) this.picked.set([]);
    else {
      const now = this.picked();
      const next = now.includes(id) ? now.filter(x => x !== id) : [...now, id];
      this.picked.set(next.length === this.types().length ? [] : next);
    }
    this.reload();
  }
  /** A new period or type: the months again; the list too when one is open (a month outside the period goes back to the months). */
  reload(): void {
    const m = this.month();
    if (m) { const { from, to } = this.dates(); const ym = (d: string) => Number(d.slice(0, 4)) * 100 + Number(d.slice(5, 7)); if (m < ym(from) || m > ym(to)) this.month.set(null); }
    this.cursor.set(0);
    this.loadMonths();
    if (this.month() !== null) this.loadList();
  }

  /** Enter on a month (or the total line: the whole period). */
  openMonth(l: MonthLine | null): void {
    if (!l) return;
    if (l.empty) { this.toasts.flash(`No voucher in ${l.name}.`, 'error'); return; }
    this.month.set(l.month ? l.month.ym : 0);
    this.ticked.set(new Set());
    this.find.set('');
    this.cursor.set(0);
    this.list.set(null);
    this.loadList();
  }
  openAll(): void { this.month.set(0); this.ticked.set(new Set()); this.cursor.set(0); this.list.set(null); this.loadList(); }
  backToMonths(): void {
    const m = this.month();
    this.month.set(null);
    this.list.set(null);
    this.ticked.set(new Set());
    this.filtersOpen.set(false);
    const at = this.lines().findIndex(l => l.month?.ym === m);
    this.cursor.set(at >= 0 ? at : 0);
    this.syncUrl();
  }

  // ── filters ──

  setFilter<K extends keyof RegFilters>(k: K, v: RegFilters[K]): void {
    this.filters.set({ ...this.filters(), [k]: v });
    this.cursor.set(0);
    this.loadList();
  }
  num(v: string): number | null { const n = Number(String(v).replace(/,/g, '')); return v.trim() && Number.isFinite(n) ? n : null; }
  id(v: string): number | null { return Number(v) > 0 ? Number(v) : null; }
  /** The ledger box: a name from the list picks that ledger; an empty box clears it. */
  setLedger(name: string): void {
    const n = name.trim().toLowerCase();
    if (!n) { if (this.filters().ledgerId) this.setFilter('ledgerId', null); return; }
    const l = this.ledgers().find(x => x.name.toLowerCase() === n);
    if (l) this.setFilter('ledgerId', l.ledgerId);
    else this.toasts.flash('Choose a ledger from the list.', 'error');
  }
  clearFilters(): void { this.filters.set({ ...NO_FILTERS }); this.cursor.set(0); this.loadList(); }
  toggleFilters(): void {
    if (this.month() === null) { this.toasts.flash('Open a month first (Enter), then filter its vouchers.', 'error'); return; }
    this.filtersOpen.set(!this.filtersOpen());
    if (this.filtersOpen()) setTimeout(() => (this.host.nativeElement.querySelector('.filters input') as HTMLInputElement | null)?.focus());
  }
  /** The months table's Show cancelled: lists cancelled ones too (status Both) when a month is opened. */
  toggleCancelled(): void { this.filters.set({ ...this.filters(), status: this.filters().status === 1 ? 0 : 1 }); if (this.month() !== null) this.loadList(); }

  // ── ticks ──

  toggleTick(r: VoucherRegisterRowDto | null = this.selected()): void {
    if (!r) return;
    const s = new Set(this.ticked());
    if (s.has(r.voucherId)) s.delete(r.voucherId); else s.add(r.voucherId);
    this.ticked.set(s);
  }
  tickAll(): void {
    const rows = this.rows();
    const all = rows.length > 0 && rows.every(r => this.ticked().has(r.voucherId));
    this.ticked.set(all ? new Set() : new Set(rows.map(r => r.voucherId)));
  }
  untickAll(): void { this.ticked.set(new Set()); }
  pick(i: number): void { this.cursor.set(i); }

  // ── open, change and add (Tally's keys) ──

  private backUrl(): string {
    const t = this.router.parseUrl(this.router.url);
    delete t.queryParams['mark'];
    delete t.queryParams['row'];
    return this.router.serializeUrl(t);
  }
  private backName(): string { return `Voucher Register: ${this.listTitle()}`; }
  private goVoucher(type: number, params: Record<string, string | number | null>): void {
    const path = VOUCHER_PATH[type];
    if (!path) { this.toasts.flash('That voucher type has no page yet.', 'error'); return; }
    this.router.navigate([path], { queryParams: { ...params, back: this.backUrl(), backName: this.backName() } });
  }
  alter(r: VoucherRegisterRowDto | null = this.selected()): void {
    if (!r) return;
    const rt = this.rightOf(r.voucherTypeId);
    if (!rt?.view) { this.toasts.flash(`You do not have View on Finance › ${r.voucherTypeName ?? 'this voucher'}.`, 'error'); return; }
    this.goVoucher(r.voucherTypeId, { open: r.voucherId, edit: rt.edit && r.status !== 3 ? 1 : null });
  }
  newVoucher(type: number | null): void {
    const name = NEW_KEYS.find(k => k.type === type)?.name ?? '';
    if (!type) { this.toasts.flash('Sales and Purchase come with their own pages (not built yet).', 'error'); return; }
    if (!this.rightOf(type)?.create) { this.toasts.flash(`You do not have Create on Finance › ${name}.`, 'error'); return; }
    this.goVoucher(type, { open: 'new', date: newVoucherDate(this.listDates(), this.today, null) });
  }
  duplicate(): void {
    const r = this.selected();
    if (!r) return;
    if (!this.rightOf(r.voucherTypeId)?.create) { this.toasts.flash(`You do not have Create on Finance › ${r.voucherTypeName ?? ''}.`, 'error'); return; }
    this.goVoucher(r.voucherTypeId, { open: 'new', copy: r.voucherId, date: this.today });
  }
  /** Alt+R: copies of the selected voucher on dates, in one batch (page 21). */
  readonly dupOf = signal<{ id: number; date: string } | null>(null);
  duplicateToDates(): void {
    const r = this.selected();
    if (!r) return;
    if (r.status === 3) { this.toasts.flash('A cancelled voucher cannot be copied.', 'error'); return; }
    if (!this.me()?.recurring?.create || !this.rightOf(r.voucherTypeId)?.create) {
      this.toasts.flash(`You need Create on Finance › Recurring and on Finance › ${r.voucherTypeName ?? ''} to copy vouchers.`, 'error'); return;
    }
    this.dupOf.set({ id: r.voucherId, date: r.voucherDate });
  }
  cancelSelected(): void {
    const r = this.selected();
    if (!r) return;
    if (r.status === 3) { this.toasts.flash(`${r.voucherNo} is already cancelled.`, 'error'); return; }
    if (!this.rightOf(r.voucherTypeId)?.delete) { this.toasts.flash(`You do not have the right to cancel on Finance › ${r.voucherTypeName ?? ''}.`, 'error'); return; }
    this.goVoucher(r.voucherTypeId, { open: r.voucherId, cancel: 1 });
  }

  onFind(): void { setTimeout(() => (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus()); }
  private scrollCursor(): void { setTimeout(() => this.host.nativeElement.querySelector('.sel')?.scrollIntoView?.({ block: 'nearest' })); }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented || this.loading() || this.error() || this.dupOf()) return;
    const t = e.target as HTMLElement | null;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? '');
    const inFind = !!t?.classList?.contains('find-box');
    const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
    const fire = (run: () => void) => { e.preventDefault(); run(); };
    const inList = this.month() !== null;
    const nk = NEW_KEYS.find(k => k.key === e.key);
    if (plain && nk) return fire(() => this.newVoucher(nk.type));
    if (e.ctrlKey && !e.altKey && e.key === 'F2') return fire(() => this.toggleFilters());
    if (e.altKey && !e.ctrlKey) {
      if (e.key === 'F2') return fire(() => this.setPeriod('range'));
      const k = e.key.toLowerCase();
      if (k === '2' && inList) return fire(() => this.duplicate());
      if (k === 'r' && inList) return fire(() => this.duplicateToDates());
      if (k === 'd' && inList) return fire(() => this.cancelSelected());
      if (k === 'v') return fire(() => undefined);   // already here
    }
    if (typing && !inFind) { if (e.key === 'Escape' && t?.closest('.filters')) fire(() => (t as HTMLElement).blur()); return; }
    if (inList && e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'a' && !inFind) return fire(() => this.tickAll());
    if (inList && plain && e.key === ' ' && !inFind) return fire(() => this.toggleTick());
    const n = inList ? this.rows().length : this.lines().length;
    const move = (to: number) => fire(() => { this.cursor.set(Math.max(0, Math.min(n - 1, to))); this.scrollCursor(); });
    if (e.key === 'ArrowDown' && n) return move(this.cursor() + 1);
    if (e.key === 'ArrowUp' && n) return move(this.cursor() - 1);
    if (e.key === 'PageDown' && n) return move(this.cursor() + 15);
    if (e.key === 'PageUp' && n) return move(this.cursor() - 15);
    if (e.key === 'Home' && n && !inFind) return move(0);
    if (e.key === 'End' && n && !inFind) return move(n - 1);
    if (e.key === 'Enter' && plain) return fire(() => inList ? this.alter() : this.openMonth(this.selectedLine()));
    if (e.key === 'Escape') {
      if (inFind && this.find()) return fire(() => this.find.set(''));
      if (inList) return fire(() => this.backToMonths());
    }
  }

  // ── print and Excel ──

  /** Every voucher of the list (all pages), for the list's print and Excel. */
  private async allRows(): Promise<VoucherRegisterRowDto[]> {
    const r = this.list();
    if (!r) return [];
    let items = r.items;
    for (let i = 0; i < 50 && items.length < r.rows; i++) {
      const x: ApiResponse<VoucherRegisterDto> = await firstValueFrom(this.api.voucherRegister(this.query(items.length, 1000)));
      if (!x.success || !x.data) throw new Error(x.message || 'Could not load the vouchers.');
      items = items.concat(x.data.items);
      if (!x.data.items.length) break;
    }
    return items.filter(x => regMatches(x, this.find()));
  }

  private filtersText(): string {
    const f = this.filters();
    const cc = this.costCentres().find(c => c.costCentreId === f.costCentreId)?.name;
    const pj = this.projects().find(p => p.finProjectId === f.finProjectId)?.name;
    const sr = this.list()?.series.find(s => s.seriesId === f.seriesId);
    const by = this.list()?.people.find(p => p.userId === f.enteredBy)?.fullName;
    return [this.months()?.branchName ?? this.list()?.branchName ?? '', this.listTitle(), this.typesName(),
            this.ledgerName() ? 'Ledger ' + this.ledgerName() : '',
            f.amountFrom !== null || f.amountTo !== null ? `Amount ${f.amountFrom !== null ? money(f.amountFrom) : '0'} – ${f.amountTo !== null ? money(f.amountTo) : 'any'}` : '',
            f.status === 3 ? 'Cancelled only' : f.status === 0 ? 'Saved and cancelled' : '', cc ? 'Cost centre ' + cc : '', pj ? 'Project ' + pj : '',
            sr ? `Series ${sr.voucherTypeName} ${sr.name}` : '', by ? 'Entered by ' + by : '', f.search ? `"${f.search}"` : ''].filter(Boolean).join(' · ');
  }

  onPrint(): void {
    if (this.month() === null) { if (this.months()) this.printer.print(() => Promise.resolve(this.monthsPrint())); return; }
    const ids = (this.list()?.items ?? []).filter(r => this.ticked().has(r.voucherId)).map(r => r.voucherId);
    if (ids.length > MAX_PRINT) { this.toasts.flash(`Print at most ${MAX_PRINT} vouchers at a time (${ids.length} ticked).`, 'error'); return; }
    if (ids.length) {
      this.printer.printMany(async (): Promise<FinancePrintDoc[]> => {
        const r = await firstValueFrom(this.api.vouchersForPrint(ids));
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the vouchers to print.', 'error'); throw new Error(r.message); }
        return r.data.map(v => voucherPrintDoc(v));
      });
      return;
    }
    if (this.list()) this.printer.print(() => this.listPrint());
  }

  private monthsPrint(): FinancePrintDoc {
    const r = this.months()!;
    const types = this.shownTypes();
    const rows: PrintRow[] = this.lines().map(l => ({ cells: [l.name, ...types.map(t => String(l.byType[t.id] || '')), String(l.vouchers), money(l.amount)] }));
    rows.push({ cls: 'total', cells: ['Total', ...types.map(t => String(this.typeTotals()[t.id] || '')), String(r.vouchers), money(+r.amount)] });
    return {
      title: 'Voucher Register', subtitle: `${dmy(r.from)} – ${dmy(r.to)}`,
      blocks: [
        { kind: 'fields', fields: [['Branch', r.branchName ?? ''], ['Period', `${dmy(r.from)} to ${dmy(r.to)}`], ['Types', this.typesName()], ['Cancelled', `${r.cancelled} (not in the total)`]] },
        { kind: 'table', columns: [{ title: 'Month' }, ...types.map(t => ({ title: t.name, right: true })), { title: 'Vouchers', right: true }, { title: 'Total', right: true }], rows },
        ...(r.outOfOrder ? [{ kind: 'note' as const, text: `${r.outOfOrder} voucher(s) dated earlier than the voucher before them in their series.` }] : []),
      ],
    };
  }

  private async listPrint(): Promise<FinancePrintDoc> {
    const items = await this.allRows();
    const r = this.list()!;
    const rows: PrintRow[] = items.map(x => ({ cells: [
      dmy(x.voucherDate) + (x.outOfOrder ? ` (${outOfOrderText(x)})` : ''), x.voucherNo ?? '', x.status === 3 ? 'Cancelled' : x.voucherTypeName ?? '',
      [x.mainLedger ?? '', otherSideText(x)].filter(Boolean).join(' · '), refText(x), money(+x.amount), x.enteredBy ?? '',
    ] }));
    rows.push({ cls: 'total', cells: ['', '', '', `${r.vouchers} voucher(s) · Total (cancelled left out)`, '', money(+r.amount), ''] });
    return {
      title: 'Voucher Register', subtitle: this.listTitle(), landscape: true,
      blocks: [
        { kind: 'fields', fields: [['Branch', r.branchName ?? ''], ['Period', `${dmy(this.listDates().from)} to ${dmy(this.listDates().to)}`], ['Filters', this.filtersText()]] },
        { kind: 'table', columns: [{ title: 'Date' }, { title: 'Number', mono: true }, { title: 'Type' }, { title: 'Particulars' }, { title: 'Reference / instrument' },
          { title: 'Amount', right: true }, { title: 'Entered by' }], rows },
      ],
    };
  }

  async onExcel(): Promise<void> {
    try {
      if (this.month() === null) {
        const r = this.months();
        if (!r) return;
        const types = this.shownTypes();
        const rows: Record<string, string | number | null>[] = this.lines().map(l => ({ month: l.name, ...Object.fromEntries(types.map(t => ['t' + t.id, l.byType[t.id] || null])), vouchers: l.vouchers, cancelled: l.cancelled, total: l.amount }));
        await exportExcel({
          key: 'voucher-register-months', title: 'Voucher Register', filters: this.filtersText(), companyName: '', rows,
          fileName: `Voucher-Register-${r.from.slice(0, 10)}-${r.to.slice(0, 10)}.xlsx`,
          columns: [{ key: 'month', title: 'Month' }, ...types.map(t => ({ key: 't' + t.id, title: t.name })), { key: 'vouchers', title: 'Vouchers' },
                    { key: 'cancelled', title: 'Cancelled' }, { key: 'total', title: 'Total', kind: 'money' as const }],
        });
        return;
      }
      const all = await this.allRows();
      const t = this.ticked();
      const items = t.size ? all.filter(x => t.has(x.voucherId)) : all;
      const rows: Record<string, string | number | null>[] = items.map(x => ({
        date: dmy(x.voucherDate), number: x.voucherNo ?? '', type: x.voucherTypeName ?? '', series: x.seriesName ?? '', status: x.status === 3 ? 'Cancelled' : 'Saved',
        party: x.mainLedger ?? '', other: otherSideText(x), ref: refText(x), amount: +x.amount, narration: x.narration ?? '', by: x.enteredBy ?? '',
        at: x.enteredAt ? `${dmy(x.enteredAt)} ${x.enteredAt.slice(11, 16)}` : '', order: x.outOfOrder ? outOfOrderText(x) : '',
      }));
      await exportExcel({
        key: 'voucher-register', title: 'Voucher Register', filters: this.filtersText(), companyName: '', rows,
        fileName: `Voucher-Register-${this.listDates().from}-${this.listDates().to}.xlsx`,
        columns: [
          { key: 'date', title: 'Date' }, { key: 'number', title: 'Number' }, { key: 'type', title: 'Type' }, { key: 'series', title: 'Series' }, { key: 'status', title: 'Status' },
          { key: 'party', title: 'Particulars' }, { key: 'other', title: 'Other side' }, { key: 'ref', title: 'Reference / instrument' }, { key: 'amount', title: 'Amount', kind: 'money' },
          { key: 'narration', title: 'Narration' }, { key: 'by', title: 'Entered by' }, { key: 'at', title: 'Entered at' }, { key: 'order', title: 'Out of order' },
        ],
      });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }
}
