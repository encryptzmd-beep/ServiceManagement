import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { BatchDetail, BatchList, BatchMove } from '../../Models/BatchExpiryModels';
import { FinanceMe } from '../../Models/FinanceModels';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { exportExcel } from '../crm-reports-component/crm-export';
import { FinancePrintDoc, FinancePrintService, PrintColumn, PrintRow } from '../finance-shell-component/finance-print';
import { dmy } from '../finance-vouchers-component/voucher-rules';
import { todayInIndia } from '../shared/sales-input-rules';
import { TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { BatchView, Bucket, ListLine, SOON_DAYS, batchRows, batchTotals, batchesText, buckets, daysLeft, expiryLines, itemLines, leftText, sumBatches } from './batch-expiry-rules';
import { smoney } from './gst-register-rules';
import { movePage, qty } from './stock-summary-rules';

const LINES = 300;

/**
 * Finance › Reports › Batch / Expiry (page 45, approved mock docs/mockups/finance-batch-expiry.html). The batches in stock by
 * the days left, or by item; Enter on a batch shows where it came from and which customers have it; Enter on a movement opens
 * its voucher, whose Back comes back to that row. Cost and value show only with the Stock Value right.
 */
@Component({
  selector: 'app-finance-batch-expiry',
  standalone: true,
  imports: [TransactionToolbarComponent],
  templateUrl: './finance-batch-expiry-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-ledger-report-component.scss', '../finance-vouchers-component/finance-voucher-register-component.scss', './finance-stock-summary-component.scss', './finance-batch-expiry-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceBatchExpiryComponent {
  private api = inject(FinanceService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);
  private toasts = inject(ToastService);

  readonly soonDays = SOON_DAYS;
  readonly dmy = dmy;
  readonly qty = qty;
  readonly leftText = leftText;
  readonly batchesText = batchesText;
  readonly movePage = movePage;

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly me = signal<FinanceMe | null>(null);
  readonly on = signal(todayInIndia());
  readonly view = signal<BatchView>('expiry');
  readonly soon = signal(30);
  readonly usedUp = signal(false);
  readonly groupId = signal<number | null>(null);
  readonly godownId = signal<number | null>(null);
  /** The card pressed; null = every batch. */
  readonly card = signal<Bucket | null>(null);
  readonly find = signal('');
  readonly filters = signal(false);
  readonly closed = signal<Set<string>>(new Set());
  readonly limit = signal(LINES);
  readonly data = signal<BatchList | null>(null);
  /** The batch that is open; null = the list. */
  readonly open = signal<{ itemId: number; batchNo: string } | null>(null);
  readonly detail = signal<BatchDetail | null>(null);
  readonly cursor = signal(0);
  private backRow = 0;
  private asked = 0;
  private lastKey = '';

  private readonly every = new Set<string>();
  readonly filtered = computed(() => { const d = this.data(); return d ? batchRows(d, { soon: this.soon(), groupId: this.groupId(), godownId: this.godownId(), find: this.find() }) : []; });
  readonly cards = computed(() => buckets(this.soon()).map(b => ({ ...b, ...sumBatches(this.filtered().filter(r => r.bucket === b.id)) })));
  readonly rows = computed(() => this.card() ? this.filtered().filter(r => r.bucket === this.card()) : this.filtered());
  readonly total = computed(() => sumBatches(this.rows()));
  readonly lines = computed(() => this.linesOf(this.closed()));
  readonly shown = computed(() => this.lines().slice(0, this.limit()));
  readonly val = computed(() => !!(this.open() ? this.detail()?.showValue : this.data()?.showValue));
  readonly chosen = computed(() => [this.groupId() !== null, !!this.godownId(), this.usedUp(), this.soon() !== 30].filter(Boolean).length);
  readonly sums = computed(() => { const d = this.detail(); return d ? batchTotals(d) : null; });
  readonly days = computed(() => { const d = this.detail(); return d ? daysLeft(d.expiryDate, d.on) : null; });

  constructor() {
    const q = this.route.snapshot.queryParamMap;
    if (/^\d{4}-\d\d-\d\d$/.test(q.get('on') ?? '')) this.on.set(q.get('on')!);
    if (q.get('v') === 'item') this.view.set('item');
    if (SOON_DAYS.includes(Number(q.get('soon')))) this.soon.set(Number(q.get('soon')));
    this.usedUp.set(q.get('used') === '1');
    this.groupId.set(q.get('gr') === null ? null : Number(q.get('gr')) || 0);
    this.godownId.set(Number(q.get('gd')) || null);
    this.card.set(buckets(this.soon()).find(b => b.id === q.get('c'))?.id ?? null);
    if (Number(q.get('item'))) this.open.set({ itemId: Number(q.get('item')), batchNo: q.get('batch') ?? '' });
    this.backRow = Number(q.get('row')) || 0;
    this.init();
  }

  private async init(): Promise<void> {
    const me = await firstValueFrom(this.api.me()).catch(() => null);
    this.me.set(me?.data ?? null);
    this.loading.set(false);
    if (!me?.success || !me.data?.batchExpiry?.view) {
      this.error.set('You do not have View on Finance › Batch Expiry. Ask the owner to tick it in Users & Roles.');
      return;
    }
    this.load();
    if (this.open()) this.loadBatch();
  }

  /** An amount, a dash for nothing. */
  amt(n: number | null | undefined): string { return n === null || n === undefined || Math.abs(+n) < 0.005 ? '—' : smoney(n); }
  q0(n: number): string { return +n ? qty(n) : ''; }
  godownOf(d: BatchDetail, id: number): string { return d.godowns.find(g => g.godownId === id)?.name ?? ''; }
  private linesOf(closed: Set<string>): ListLine[] { return this.view() === 'item' ? itemLines(this.rows(), closed) : expiryLines(this.rows(), this.soon()); }

  load(): void {
    const ask = ++this.asked;
    this.busy.set(true);
    this.api.stockBatches(this.on(), this.usedUp()).subscribe({
      next: r => {
        if (ask !== this.asked) return;      // an older answer
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the batches.', 'error'); return; }
        this.data.set(r.data);
        if (!this.open()) this.home();
      },
      error: () => { if (ask !== this.asked) return; this.busy.set(false); this.toasts.flash('Could not load the batches.', 'error'); },
    });
    this.syncUrl();
  }

  loadBatch(): void {
    const b = this.open();
    if (!b) return;
    this.busy.set(true);
    this.api.stockBatch(b.itemId, b.batchNo, this.on()).subscribe({
      next: r => {
        this.busy.set(false);
        if (this.open() !== b) return;
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the batch.', 'error'); this.closeBatch(); return; }
        this.detail.set(r.data);
        const at = this.backRow ? r.data.lines.findIndex(x => x.voucherId === this.backRow) : -1;
        this.backRow = 0;
        this.cursor.set(Math.max(0, at));
        if (at >= 0) this.scrollCursor();
      },
      error: () => { this.busy.set(false); if (this.open() !== b) return; this.toasts.flash('Could not load the batch.', 'error'); this.closeBatch(); },
    });
    this.syncUrl();
  }

  private syncUrl(): void {
    const b = this.open(), today = todayInIndia();
    this.router.navigate([], {
      relativeTo: this.route, replaceUrl: true,
      queryParams: { on: this.on() === today ? null : this.on(), v: this.view() === 'item' ? 'item' : null, soon: this.soon() === 30 ? null : this.soon(), used: this.usedUp() ? 1 : null,
                     gr: this.groupId(), gd: this.godownId(), c: this.card(), item: b?.itemId ?? null, batch: b?.batchNo || null, row: null },
    });
  }

  /** The cursor on the first batch (not on its heading). */
  private home(): void { this.limit.set(LINES); const at = this.lines().findIndex(l => !l.head); this.cursor.set(Math.max(0, at)); }
  private fresh(): void { this.home(); this.syncUrl(); }
  setOn(v: string): void { if (!v || v === this.on()) return; this.on.set(v); this.load(); if (this.open()) this.loadBatch(); }
  setView(v: BatchView): void { this.view.set(v); this.fresh(); }
  setSoon(v: string): void { this.soon.set(Number(v)); if (!buckets(this.soon()).some(b => b.id === this.card())) this.card.set(null); this.fresh(); }
  setGroup(v: string): void { this.groupId.set(v === '' ? null : Number(v)); this.fresh(); }
  setGodown(v: string): void { this.godownId.set(Number(v) || null); this.fresh(); }
  setUsedUp(v: boolean): void { this.usedUp.set(v); this.load(); }
  setCard(b: Bucket): void { this.card.set(this.card() === b ? null : b); this.fresh(); }
  setFind(v: string): void { this.find.set(v); this.home(); }
  showMore(): void { this.limit.set(this.limit() + LINES); }

  pick(i: number): void { this.cursor.set(i); }
  toggle(l: ListLine, open = !l.open): void {
    if (!l.head || !l.item || l.open === open) return;
    const c = new Set(this.closed());
    if (open) c.delete(l.key); else c.add(l.key);
    this.closed.set(c);
  }
  openLine(l: ListLine | undefined): void {
    if (!l) return;
    if (!l.row) { this.toggle(l); return; }
    this.lastKey = l.key;
    this.open.set({ itemId: l.row.itemId, batchNo: l.row.batchNo });
    this.detail.set(null);
    this.cursor.set(0);
    this.loadBatch();
  }
  closeBatch(): void {
    const b = this.open();
    this.open.set(null);
    this.detail.set(null);
    const at = this.lines().findIndex(l => this.lastKey ? l.key === this.lastKey : l.row?.itemId === b?.itemId && l.row?.batchNo === b?.batchNo);
    if (at >= this.limit()) this.limit.set(at + 1);
    if (at >= 0) this.cursor.set(at); else this.home();
    this.syncUrl();
    this.scrollCursor();
  }

  typeName(r: BatchMove): string { return r.voucherId ? movePage(r.voucherTypeId)?.name ?? '' : 'Opening stock'; }
  /** Enter on a movement: its voucher on its own page; Back there comes to this row. */
  openDoc(r: BatchMove | undefined): void {
    const page = r?.voucherId ? movePage(r.voucherTypeId) : null;
    if (!r || !page) return;
    if (!(this.me()?.[page.right] as { view?: boolean } | undefined)?.view) { this.toasts.flash(`You do not have View on Finance › ${page.name}.`, 'error'); return; }
    const t = this.router.parseUrl(this.router.url);
    t.queryParams['row'] = String(r.voucherId);
    this.router.navigate([page.path], { queryParams: { [page.param ?? 'open']: r.voucherId, back: this.router.serializeUrl(t), backName: `Batch ${this.detail()?.batchNo ?? ''}` } });
  }

  onFind(): void { (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus(); }
  private scrollCursor(): void { setTimeout(() => this.host.nativeElement.querySelector('.sel')?.scrollIntoView?.({ block: 'nearest' })); }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented || this.loading() || this.error()) return;
    const t = e.target as HTMLElement | null;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? '');
    const inFind = !!t?.classList?.contains('find-box');
    const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
    const fire = (run: () => void) => { e.preventDefault(); run(); };
    if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'e') return fire(() => this.onExcel());
    if (!plain) return;
    if (e.key === 'F2') return fire(() => (this.host.nativeElement.querySelector('.on-date') as HTMLInputElement | null)?.focus());
    if (typing && !inFind) return;
    const one = this.open();
    const n = one ? this.detail()?.lines.length ?? 0 : this.shown().length;
    const line = one ? undefined : this.shown()[this.cursor()];
    const move = (to: number) => fire(() => { this.cursor.set(Math.max(0, Math.min(n - 1, to))); this.scrollCursor(); });
    if (e.key === 'ArrowDown' && n) return move(this.cursor() + 1);
    if (e.key === 'ArrowUp' && n) return move(this.cursor() - 1);
    if (e.key === 'PageDown' && n) return move(this.cursor() + 15);
    if (e.key === 'PageUp' && n) return move(this.cursor() - 15);
    if (e.key === 'Home' && n && !inFind) return move(0);
    if (e.key === 'End' && n && !inFind) return move(n - 1);
    if (e.key === 'ArrowRight' && line && !inFind) return fire(() => this.toggle(line, true));
    if (e.key === 'ArrowLeft' && line && !inFind) return fire(() => this.toggle(line, false));
    if (e.key === 'Enter' && (!t || inFind || !t.closest?.('button, a'))) return fire(() => one ? this.openDoc(this.detail()?.lines[this.cursor()]) : this.openLine(line));
    if (e.key === 'Escape') {
      if (one) return fire(() => this.closeBatch());
      if (this.find()) return fire(() => this.setFind(''));
    }
  }

  // ── print and Excel: every batch of the filters, open items or not ──

  filtersText(): string {
    const d = this.data(), g = this.groupId();
    return [this.view() === 'item' ? 'By item' : 'By expiry', g === null ? '' : g === 0 ? 'No group' : d?.groups.find(x => x.itemGroupId === g)?.name ?? '',
            d?.godowns.find(x => x.godownId === this.godownId())?.name ?? 'All godowns', this.cards().find(c => c.id === this.card())?.name ?? '',
            this.usedUp() ? 'Also used up' : '', this.find() ? `"${this.find()}"` : ''].filter(Boolean).join(' · ');
  }

  onPrint(): void {
    if (this.open()) { if (this.detail()) this.printer.print(() => Promise.resolve(this.batchPrint())); return; }
    if (this.data()) this.printer.print(() => Promise.resolve(this.listPrint()));
  }

  listPrint(): FinancePrintDoc {
    const val = this.val(), byItem = this.view() === 'item';
    const R = (title: string): PrintColumn => ({ title, right: true });
    const rows: PrintRow[] = this.linesOf(this.every).map((l): PrintRow => {
      if (l.row) {
        const r = l.row;
        return { cls: 'l1', cells: [...(byItem ? [r.batchNo || 'No batch'] : [r.item.name + (r.item.code ? ` (${r.item.code})` : ''), r.batchNo || 'No batch']), r.godown, r.expiryDate ? dmy(r.expiryDate) : '—', leftText(r.days),
          [r.inDate ? dmy(r.inDate) : '', r.inFrom ?? ''].filter(Boolean).join(' · '), `${qty(r.qty)} ${r.item.unitSymbol}`, ...(val ? [byItem ? '' : this.amt(r.item.rate), this.amt(r.value)] : [])] };
      }
      return { cls: 'bold', cells: [l.name + (l.item?.code ? ` (${l.item.code})` : ''), ...(byItem ? [] : ['']), '', '', '', '', l.item ? `${qty(l.qty)} ${l.item.unitSymbol}` : '', ...(val ? [l.item ? this.amt(l.item.rate) : '', this.amt(l.sum?.value)] : [])] };
    });
    rows.push({ cls: 'total', cells: [`Total of ${batchesText(this.total().batches)}`, ...(byItem ? [] : ['']), '', '', '', '', '', ...(val ? ['', this.amt(this.total().value)] : [])] });
    const on = dmy(this.data()!.on);
    return {
      title: 'Batch / Expiry', subtitle: `As at ${on}`, landscape: true,
      blocks: [
        { kind: 'fields', fields: [['As at', on], ['Shown', this.filtersText()]] },
        { kind: 'table', rows, columns: [...(byItem ? [{ title: 'Item / batch' }] : [{ title: 'Item' }, { title: 'Batch' }]), { title: 'Godown' }, { title: 'Expiry' }, { title: 'Left' }, { title: 'Came in' }, R('Stock'), ...(val ? [R('Cost each'), R('Value')] : [])] },
      ],
    };
  }

  batchPrint(): FinancePrintDoc {
    const d = this.detail()!, s = this.sums()!, u = d.item.unitSymbol, on = dmy(d.on);
    const R = (title: string): PrintColumn => ({ title, right: true });
    return {
      title: 'Batch', subtitle: `${d.item.name} · ${d.batchNo || 'No batch'}`, landscape: false,
      blocks: [
        { kind: 'fields', fields: [['Item', d.item.name + (d.item.code ? ` (${d.item.code})` : '')], ['Batch', d.batchNo || 'No batch'], ['Expiry', d.expiryDate ? `${dmy(d.expiryDate)} (${leftText(this.days())})` : 'No date'],
          ['Came from', d.inFrom ?? ''], ['Came in', d.inDate ? dmy(d.inDate) : ''], ['In stock', `${qty(s.stock)} ${u}`], ['With customers', `${qty(s.out)} ${u}`], ...(d.showValue ? [['Value in stock', this.amt(s.value)] as [string, string]] : []), ['As at', on]] },
        { kind: 'table', heading: 'Movements', columns: [{ title: 'Date' }, { title: 'Number', mono: true }, { title: 'Type' }, { title: 'Party' }, { title: 'Godown' }, R('In'), R('Out'), R('Balance')],
          rows: [...d.lines.map((r): PrintRow => ({ cells: [dmy(r.moveDate), r.voucherNo ?? '', this.typeName(r), r.partyName ?? '', r.godownName ?? '', this.q0(r.qtyIn), this.q0(r.qtyOut), qty(r.balQty)] })),
            { cls: 'total', cells: [`In stock on ${on}`, '', '', '', '', this.q0(d.qtyIn), this.q0(d.qtyOut), `${qty(s.stock)} ${u}`] }] },
        ...(d.customers.length ? [{ kind: 'table' as const, heading: 'Customers with this batch', columns: [{ title: 'Customer' }, { title: 'Phone' }, R('Sold'), R('Returned'), R('They have')],
          rows: d.customers.map((c): PrintRow => ({ cells: [c.name, c.phone ?? '', this.q0(c.sold), this.q0(c.returned), `${qty(+c.sold - +c.returned)} ${u}`] })) }] : []),
      ],
    };
  }

  async onExcel(): Promise<void> {
    try {
      const n = (key: string, title: string) => ({ key, title, kind: 'number' as const }), m = (key: string, title: string) => ({ key, title, kind: 'money' as const });
      if (this.open()) {
        const d = this.detail();
        if (!d) return;
        const move = (r: BatchMove): Record<string, string | number | null> => ({ what: 'Movement', date: dmy(r.moveDate), number: r.voucherNo ?? '', type: this.typeName(r), party: r.partyName ?? '', phone: '', godown: r.godownName ?? '', in: +r.qtyIn || null, out: +r.qtyOut || null, bal: +r.balQty });
        await exportExcel({
          key: 'batch', title: `Batch ${d.batchNo}: ${d.item.name}`, filters: `As at ${dmy(d.on)} · ${d.expiryDate ? 'expires ' + dmy(d.expiryDate) : 'no expiry date'} · for a customer: Out = sold, In = returned, Balance = they have`, companyName: '',
          rows: [...d.lines.map(move), ...d.customers.map((c): Record<string, string | number | null> => ({ what: 'Customer', date: '', number: '', type: '', party: c.name, phone: c.phone ?? '', godown: '', in: +c.returned || null, out: +c.sold || null, bal: +c.sold - +c.returned }))],
          fileName: `Batch-${(d.batchNo || 'none').replace(/[^\w-]+/g, '-')}-${this.on()}.xlsx`,
          columns: [{ key: 'what', title: '' }, { key: 'date', title: 'Date' }, { key: 'number', title: 'Number' }, { key: 'type', title: 'Type' }, { key: 'party', title: 'Party' }, { key: 'phone', title: 'Phone' }, { key: 'godown', title: 'Godown' }, n('in', 'In'), n('out', 'Out'), n('bal', 'Balance')],
        });
        return;
      }
      const d = this.data();
      if (!d) return;
      const names = new Map(buckets(this.soon()).map(b => [b.id, b.name]));
      await exportExcel({
        key: 'batch-expiry', title: 'Batch / Expiry', filters: `As at ${dmy(d.on)} · ${this.filtersText()}`, companyName: '', fileName: `Batch-Expiry-${this.on()}.xlsx`,
        rows: this.linesOf(this.every).flatMap(l => l.row ? [l.row] : []).map((r): Record<string, string | number | null> => ({
          group: names.get(r.bucket) ?? '', name: r.item.name, code: r.item.code ?? '', batch: r.batchNo, godown: r.godown, expiry: r.expiryDate ? dmy(r.expiryDate) : '', days: r.days, inDate: r.inDate ? dmy(r.inDate) : '', from: r.inFrom ?? '',
          qty: +r.qty, unit: r.item.unitSymbol, rate: r.item.rate, value: r.value })),
        columns: [{ key: 'group', title: 'Expires' }, { key: 'name', title: 'Item' }, { key: 'code', title: 'Code' }, { key: 'batch', title: 'Batch' }, { key: 'godown', title: 'Godown' }, { key: 'expiry', title: 'Expiry' }, n('days', 'Days left'),
          { key: 'inDate', title: 'Came in' }, { key: 'from', title: 'Came from' }, n('qty', 'Stock'), { key: 'unit', title: 'Unit' }, ...(this.val() ? [m('rate', 'Cost each'), m('value', 'Value')] : [])],
      });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }
}
