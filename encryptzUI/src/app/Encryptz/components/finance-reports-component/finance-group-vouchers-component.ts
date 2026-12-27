import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AccountGroupDto, FinanceMe, GroupVoucherRowDto, GroupVouchersDto } from '../../Models/FinanceModels';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { exportExcel } from '../crm-reports-component/crm-export';
import { money } from '../finance-ledgers-component/finance-masters';
import { FinancePrintDoc, FinancePrintService, PrintRow } from '../finance-shell-component/finance-print';
import { TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { PERIODS, Period, dmy, periodRange, ymd } from '../finance-vouchers-component/voucher-rules';
import { NEW_KEYS, VOUCHER_PATH, VOUCHER_RIGHT, balText, newVoucherDate } from './ledger-report-rules';
import { movePage } from './stock-summary-rules';

/** Every group in tree order, each with its depth (the picker). */
export function groupTree(groups: AccountGroupDto[]): { id: number; name: string; depth: number }[] {
  const out: { id: number; name: string; depth: number }[] = [];
  const ids = new Set(groups.map(g => g.groupId));
  const kids = (id: number | null) => groups.filter(g => (id === null ? !g.parentGroupId || !ids.has(g.parentGroupId) : g.parentGroupId === id) && g.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  const walk = (g: AccountGroupDto, depth: number) => { out.push({ id: g.groupId, name: g.name, depth }); for (const k of kids(g.groupId)) walk(k, depth + 1); };
  for (const g of kids(null)) walk(g, 0);
  return out;
}

/**
 * Finance › Reports › Accounts › Group Vouchers (page 20): every entry of the ledgers of a group and its sub-groups in a period,
 * oldest first, with the group's running balance (Tally's Group Vouchers). Enter opens the voucher (Esc there comes back);
 * F4–F7 make a new voucher.
 */
@Component({
  selector: 'app-finance-group-vouchers',
  standalone: true,
  imports: [TransactionToolbarComponent],
  templateUrl: './finance-group-vouchers-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-ledger-report-component.scss', './finance-group-vouchers-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceGroupVouchersComponent {
  private api = inject(FinanceService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);
  private toasts = inject(ToastService);

  readonly periods = PERIODS;
  readonly newKeys = NEW_KEYS;
  readonly money = money;
  readonly dmy = dmy;
  readonly bal = balText;

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly me = signal<FinanceMe | null>(null);
  readonly groups = signal<{ id: number; name: string; depth: number }[]>([]);
  readonly groupId = signal<number | null>(null);
  readonly period = signal<Period>('month');
  readonly range = signal<{ from: string; to: string }>({ from: '', to: '' });
  readonly report = signal<GroupVouchersDto | null>(null);
  readonly cursor = signal(-1);
  readonly marked = signal(0);
  readonly keysOpen = signal(false);
  readonly backTo = signal<{ url: string; name: string } | null>(null);
  private want = 0;
  private readonly today = ymd(new Date());

  readonly dates = computed(() => periodRange(this.period(), new Date(), this.range()));
  readonly rows = computed<GroupVoucherRowDto[]>(() => this.report()?.items ?? []);
  readonly selected = computed(() => this.rows()[this.cursor()] ?? null);

  canNew(type: number | null): boolean { return !!type && !!this.me()?.[VOUCHER_RIGHT[type]]?.create; }

  constructor() {
    const q = this.route.snapshot.queryParamMap;
    const p = q.get('p') as Period | null;
    if (p && this.periods.some(x => x.id === p)) this.period.set(p);
    if (q.get('from') && q.get('to')) this.range.set({ from: q.get('from')!, to: q.get('to')! });
    this.groupId.set(Number(q.get('g')) || null);
    this.want = Number(q.get('row')) || 0;
    this.marked.set(Number(q.get('mark')) || 0);
    const back = q.get('back');
    this.backTo.set(back && /^\/finance\//.test(back) ? { url: back, name: q.get('backName') || 'Report' } : null);
    this.init();
  }

  private async init(): Promise<void> {
    const me = await firstValueFrom(this.api.me()).catch(() => null);
    this.me.set(me?.data ?? null);
    if (!me?.success || !me.data?.accounts?.view) {
      this.error.set('You do not have View on Finance › Accounts. Ask the owner to tick it in Users & Roles.');
      this.loading.set(false);
      return;
    }
    const g = await firstValueFrom(this.api.getGroups()).catch(() => null);
    this.groups.set(g?.success && g.data ? groupTree(g.data) : []);
    this.loading.set(false);
    this.load();
  }

  load(skip = 0): void {
    const { from, to } = this.dates();
    const id = this.groupId();
    this.syncUrl();
    if (!id) { this.report.set(null); return; }
    if (!from || !to) return;
    this.busy.set(true);
    this.api.groupVouchers({ groupId: id, from, to, skip }).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the Group Vouchers.', 'error'); return; }
        const old = skip ? this.report()?.items ?? [] : [];
        this.report.set({ ...r.data, items: [...old, ...r.data.items] });
        if (!skip) this.afterLoad();
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not load the Group Vouchers.', 'error'); },
    });
  }
  more(): void { this.load(this.rows().length); }

  private afterLoad(): void {
    const want = this.marked() || this.want;
    this.want = 0;
    const at = want ? this.rows().findIndex(r => r.voucherId === want) : -1;
    this.cursor.set(at >= 0 ? at : this.rows().length ? 0 : -1);
    this.scrollCursor();
  }

  private syncUrl(): void {
    const p = this.period();
    this.router.navigate([], {
      relativeTo: this.route, replaceUrl: true,
      queryParams: { g: this.groupId(), p: p === 'month' ? null : p, from: p === 'range' ? this.range().from || null : null, to: p === 'range' ? this.range().to || null : null, row: null },
      queryParamsHandling: 'merge',
    });
  }

  setGroup(v: string): void { this.groupId.set(Number(v) || null); this.marked.set(0); this.load(); }
  setPeriod(p: Period): void {
    if (p === 'range' && !this.range().from) this.range.set({ ...this.dates() });
    this.period.set(p);
    this.load();
  }
  setRange(part: 'from' | 'to', v: string): void {
    this.range.set({ ...this.range(), [part]: v });
    if (this.range().from && this.range().to) this.load();
  }
  pick(i: number): void { this.cursor.set(i); }

  open(r: GroupVoucherRowDto | null = this.selected()): void {
    if (!r) return;
    const goods = movePage(r.voucherTypeId);   // sales, purchase and stock vouchers have their own pages
    if (goods) {
      if (!(this.me()?.[goods.right] as { view?: boolean } | undefined)?.view) { this.toasts.flash(`You do not have View on Finance › ${goods.name}.`, 'error'); return; }
      this.router.navigate([goods.path], { queryParams: { [goods.param ?? 'open']: r.voucherId, back: this.backUrl(), backName: this.backName() } });
      return;
    }
    const path = VOUCHER_PATH[r.voucherTypeId];
    const rt = VOUCHER_RIGHT[r.voucherTypeId];
    if (!path || !rt) { this.toasts.flash('That voucher type has no page yet.', 'error'); return; }
    if (!this.me()?.[rt]?.view) { this.toasts.flash(`You do not have View on Finance › ${r.voucherTypeName ?? 'this voucher'}.`, 'error'); return; }
    this.router.navigate([path], { queryParams: { open: r.voucherId, back: this.backUrl(), backName: this.backName() } });
  }

  newVoucher(type: number | null): void {
    const name = NEW_KEYS.find(k => k.type === type)?.name ?? '';
    if (!type) { this.toasts.flash('Sales and Purchase come with their own pages (not built yet).', 'error'); return; }
    if (!this.canNew(type)) { this.toasts.flash(`You do not have Create on Finance › ${name}.`, 'error'); return; }
    const date = newVoucherDate(this.dates(), this.today, null);
    this.router.navigate([VOUCHER_PATH[type]], { queryParams: { open: 'new', date, back: this.backUrl(), backName: this.backName() } });
  }

  goBack(): void { const b = this.backTo(); if (b) this.router.navigateByUrl(b.url); }

  private backUrl(): string {
    const t = this.router.parseUrl(this.router.url);
    delete t.queryParams['row'];
    delete t.queryParams['mark'];
    return this.router.serializeUrl(t);
  }
  private backName(): string {
    const r = this.report();
    return `Group Vouchers${r ? ' · ' + (r.groupName ?? '') + ': ' + dmy(r.from) + ' – ' + dmy(r.to) : ''}`;
  }

  private scrollCursor(): void { setTimeout(() => this.host.nativeElement.querySelector('.r.sel')?.scrollIntoView?.({ block: 'nearest' })); }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented || this.loading() || this.error()) return;
    const t = e.target as HTMLElement | null;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? '');
    const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
    const fire = (run: () => void) => { e.preventDefault(); run(); };
    const nk = NEW_KEYS.find(k => k.key === e.key);
    if (plain && nk) return fire(() => this.newVoucher(nk.type));
    if (e.altKey && !e.ctrlKey && e.key === 'F2') return fire(() => this.setPeriod('range'));
    if (typing) return;
    const n = this.rows().length;
    const move = (to: number) => fire(() => { this.cursor.set(Math.max(0, Math.min(n - 1, to))); this.scrollCursor(); });
    if (e.key === 'ArrowDown' && n) return move(this.cursor() + 1);
    if (e.key === 'ArrowUp' && n) return move(this.cursor() - 1);
    if (e.key === 'PageDown' && n) return move(this.cursor() + 15);
    if (e.key === 'PageUp' && n) return move(this.cursor() - 15);
    if (e.key === 'Home' && n) return move(0);
    if (e.key === 'End' && n) return move(n - 1);
    if (e.key === 'Enter' && plain && this.selected()) return fire(() => this.open());
    if (e.key === 'Escape' && plain && this.backTo()) return fire(() => this.goBack());
  }

  onPrint(): void {
    const r = this.report();
    if (!r) return;
    const b = '\u00a0';
    const rows: PrintRow[] = [{ cls: 'bold', cells: [`Opening balance (${dmy(r.from)})`, b, b, b, b, b, b, balText(r.opening)] }];
    for (const x of this.rows()) rows.push({ cells: [dmy(x.postDate), x.voucherNo ?? '', x.voucherTypeName ?? '', x.ledgerName ?? '', x.against ?? b, x.debit ? money(x.debit) : b, x.credit ? money(x.credit) : b, balText(x.balance)] });
    rows.push({ cls: 'total', cells: [`Total · ${r.rows} entries`, '', '', '', '', money(r.debit), money(r.credit), balText(r.closing)] });
    this.printer.print(async (): Promise<FinancePrintDoc> => ({
      title: `Group Vouchers: ${r.groupName ?? ''}`, subtitle: `${dmy(r.from)} to ${dmy(r.to)}`, landscape: true,
      blocks: [
        { kind: 'fields', fields: [['Branch', r.branchName ?? ''], ['Group', r.groupName ?? ''], ['Period', `${dmy(r.from)} to ${dmy(r.to)}`]] },
        { kind: 'table', columns: [{ title: 'Date' }, { title: 'Number', mono: true }, { title: 'Type' }, { title: 'Ledger' }, { title: 'Against' }, { title: 'Debit', right: true }, { title: 'Credit', right: true }, { title: 'Balance', right: true }], rows },
        ...(r.hasMore ? [{ kind: 'note' as const, text: `The first ${this.rows().length} of ${r.rows} entries. Load the rest on screen to print them all.` }] : []),
      ],
    }));
  }

  async onExcel(): Promise<void> {
    const r = this.report();
    if (!r) return;
    try {
      const rows = this.rows().map(x => ({ date: dmy(x.postDate), no: x.voucherNo, type: x.voucherTypeName, ledger: x.ledgerName, against: x.against, debit: +x.debit || null, credit: +x.credit || null,
        balance: Math.abs(+x.balance), side: +x.balance > 0 ? 'Dr' : +x.balance < 0 ? 'Cr' : '', narration: x.narration }));
      await exportExcel({
        key: 'group-vouchers', title: `Group Vouchers: ${r.groupName ?? ''}`, filters: [r.branchName ?? '', `${dmy(r.from)} to ${dmy(r.to)}`, `Opening ${balText(r.opening)}`].filter(Boolean).join(' · '),
        companyName: '', rows, fileName: `GroupVouchers-${(r.groupName ?? 'group').replace(/[^A-Za-z0-9]+/g, '')}-${r.from.slice(0, 10)}.xlsx`,
        columns: [{ key: 'date', title: 'Date' }, { key: 'no', title: 'Number' }, { key: 'type', title: 'Type' }, { key: 'ledger', title: 'Ledger' }, { key: 'against', title: 'Against' },
                  { key: 'debit', title: 'Debit', kind: 'money' }, { key: 'credit', title: 'Credit', kind: 'money' }, { key: 'balance', title: 'Balance', kind: 'money' }, { key: 'side', title: 'Dr / Cr' }, { key: 'narration', title: 'Narration' }],
      });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }
}
