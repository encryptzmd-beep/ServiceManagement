import { ChangeDetectionStrategy, Component, ElementRef, HostListener, OnDestroy, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { FinanceMe } from '../../Models/FinanceModels';
import { SerialDetail, SerialList, SerialMove, SerialQuery, SerialRow } from '../../Models/SerialTrackingModels';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { exportExcel } from '../crm-reports-component/crm-export';
import { FinancePrintDoc, FinancePrintService, PrintRow } from '../finance-shell-component/finance-print';
import { dmy } from '../finance-vouchers-component/voucher-rules';
import { TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { CARDS, cardCount, moveText, nowText, piecesText, scanned, serialKey, stateText, warrantyClass, warrantyLeft } from './serial-tracking-rules';
import { movePage } from './stock-summary-rules';

const PAGE = 100;
/** The most a print or an Excel holds. */
const ALL = 5000;

/**
 * Finance › Reports › Serial Tracking (page 46, approved mock docs/mockups/finance-serial-tracking.html). Where every piece is
 * now and until when its warranty runs; a scanned number and Enter opens the piece with its whole life; Enter on a movement
 * opens the voucher, whose Back comes back to that row. The list is searched and cut into parts by the server.
 */
@Component({
  selector: 'app-finance-serial-tracking',
  standalone: true,
  imports: [TransactionToolbarComponent],
  templateUrl: './finance-serial-tracking-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-ledger-report-component.scss', '../finance-vouchers-component/finance-voucher-register-component.scss', './finance-stock-summary-component.scss', './finance-batch-expiry-component.scss', './finance-serial-tracking-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceSerialTrackingComponent implements OnDestroy {
  private api = inject(FinanceService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);
  private toasts = inject(ToastService);

  readonly cards = CARDS;
  readonly dmy = dmy;
  readonly stateText = stateText;
  readonly nowText = nowText;
  readonly moveText = moveText;
  readonly warrantyLeft = warrantyLeft;
  readonly warrantyClass = warrantyClass;
  readonly piecesText = piecesText;

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly me = signal<FinanceMe | null>(null);
  /** The card pressed; 0 = every piece. */
  readonly card = signal(0);
  readonly itemId = signal<number | null>(null);
  readonly godownId = signal<number | null>(null);
  readonly find = signal('');
  readonly filters = signal(false);
  /** Counts, items and godowns of the last answer; its rows are in rows(), with what Show more added. */
  readonly data = signal<SerialList | null>(null);
  readonly rows = signal<SerialRow[]>([]);
  /** The piece that is open; null = the list. */
  readonly open = signal<{ itemId: number; serialNo: string } | null>(null);
  readonly detail = signal<SerialDetail | null>(null);
  readonly cursor = signal(0);
  readonly total = computed(() => { const d = this.data(); return d ? cardCount(d.counts, this.card()) : 0; });
  readonly chosen = computed(() => [this.itemId(), this.godownId()].filter(Boolean).length);
  private backRow = 0;
  private asked = 0;
  private lastKey = '';
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Enter was pressed in the find box before its answer came. */
  private openScanned = false;
  private firstFocus = true;
  /** The find the rows on the screen are for. */
  private foundFor = '';

  constructor() {
    const q = this.route.snapshot.queryParamMap, card = Number(q.get('c'));
    if (CARDS.some(c => c.id === card)) this.card.set(card);
    this.itemId.set(Number(q.get('it')) || null);
    this.godownId.set(Number(q.get('gd')) || null);
    if (Number(q.get('item')) && q.get('serial')) this.open.set({ itemId: Number(q.get('item')), serialNo: q.get('serial')! });
    this.backRow = Number(q.get('row')) || 0;
    this.init();
  }
  ngOnDestroy(): void { clearTimeout(this.timer); }

  private async init(): Promise<void> {
    const me = await firstValueFrom(this.api.me()).catch(() => null);
    this.me.set(me?.data ?? null);
    this.loading.set(false);
    if (!me?.success || !me.data?.serialTracking?.view) {
      this.error.set('You do not have View on Finance › Serial Tracking. Ask the owner to tick it in Users & Roles.');
      return;
    }
    this.load();
    if (this.open()) this.loadPiece();
  }

  private query(skip: number, take: number): SerialQuery { return { card: this.card(), itemId: this.itemId(), godownId: this.godownId(), find: this.find().trim(), skip, take }; }

  load(more = false): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    const ask = ++this.asked, q = this.query(more ? this.rows().length : 0, PAGE);
    this.busy.set(true);
    const failed = (m: string) => { this.busy.set(false); this.openScanned = false; this.toasts.flash(m, 'error'); };
    this.api.serials(q).subscribe({
      next: r => {
        if (ask !== this.asked) return;      // an older answer
        if (!r.success || !r.data) return failed(r.message || 'Could not load the serial numbers.');
        this.busy.set(false);
        this.data.set(r.data);
        this.foundFor = q.find;
        if (more) {     // a voucher saved meanwhile may push a row to the next part
          const have = new Set(this.rows().map(serialKey));
          this.rows.set([...this.rows(), ...r.data.rows.filter(x => !have.has(serialKey(x)))]);
          return;
        }
        this.rows.set(r.data.rows);
        if (!this.open()) { this.cursor.set(0); if (this.firstFocus) this.toFind(); }
        this.firstFocus = false;
        if (this.openScanned) { this.openScanned = false; this.openRow(scanned(r.data.rows, this.total(), q.find) ?? undefined); }
      },
      error: () => { if (ask === this.asked) failed('Could not load the serial numbers.'); },
    });
    this.syncUrl();
  }

  loadPiece(): void {
    const p = this.open();
    if (!p) return;
    this.busy.set(true);
    const failed = (m: string) => { this.busy.set(false); if (this.open() !== p) return; this.toasts.flash(m, 'error'); this.closePiece(); };
    this.api.serial(p.itemId, p.serialNo).subscribe({
      next: r => {
        if (!r.success || !r.data) return failed(r.message || 'Could not load the serial number.');
        this.busy.set(false);
        if (this.open() !== p) return;
        this.detail.set(r.data);
        const at = this.backRow ? r.data.lines.findIndex(x => x.voucherId === this.backRow) : -1;
        this.backRow = 0;
        this.cursor.set(Math.max(0, at));
        if (at >= 0) this.scrollCursor();
      },
      error: () => failed('Could not load the serial number.'),
    });
    this.syncUrl();
  }

  private syncUrl(): void {
    const p = this.open();
    this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: { c: this.card() || null, it: this.itemId(), gd: this.godownId(), item: p?.itemId ?? null, serial: p?.serialNo ?? null, row: null } });
  }

  setCard(id: number): void { this.card.set(this.card() === id ? 0 : id); this.load(); }
  setItem(v: string): void { this.itemId.set(Number(v) || null); this.load(); }
  setGodown(v: string): void { this.godownId.set(Number(v) || null); this.load(); }
  setFind(v: string): void {
    this.find.set(v);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.load(), 300);
  }
  /** Enter in the find box: the scanned piece opens at once, also when its answer is still coming; else the row of the cursor. */
  private enterFind(): void {
    if (this.find().trim() !== this.foundFor) { this.openScanned = true; if (this.timer || !this.busy()) this.load(); return; }
    this.openRow(this.rows()[this.cursor()]);
  }

  pick(i: number): void { this.cursor.set(i); }
  openRow(r: SerialRow | undefined): void {
    if (!r) return;
    this.lastKey = serialKey(r);
    this.open.set({ itemId: r.itemId, serialNo: r.serialNo });
    this.detail.set(null);
    this.cursor.set(0);
    this.loadPiece();
  }
  closePiece(): void {
    const p = this.open();
    this.open.set(null);
    this.detail.set(null);
    const key = this.lastKey || (p ? serialKey(p) : '');
    this.cursor.set(Math.max(0, this.rows().findIndex(r => serialKey(r) === key)));
    this.syncUrl();
    this.scrollCursor();
    this.toFind();
  }

  typeName(r: SerialMove): string { return r.voucherId ? movePage(r.voucherTypeId)?.name ?? '' : 'Opening stock'; }
  /** Enter on a movement: its voucher on its own page; Back there comes to this row. */
  openDoc(r: { voucherId: number | null; voucherTypeId: number | null } | undefined): void {
    const page = r?.voucherId ? movePage(r.voucherTypeId ?? 0) : null;
    if (!r || !page) return;
    if (!(this.me()?.[page.right] as { view?: boolean } | undefined)?.view) { this.toasts.flash(`You do not have View on Finance › ${page.name}.`, 'error'); return; }
    const t = this.router.parseUrl(this.router.url);
    t.queryParams['row'] = String(r.voucherId);
    this.router.navigate([page.path], { queryParams: { [page.param ?? 'open']: r.voucherId, back: this.router.serializeUrl(t), backName: `Serial number ${this.open()?.serialNo ?? ''}` } });
  }

  onFind(): void { if (this.open()) this.closePiece(); else this.toFind(true); }
  /** The cursor in the find box, ready for the next scan; not on a phone, where the keyboard would cover the page. */
  private toFind(always = false): void {
    if (!always && typeof matchMedia === 'function' && matchMedia('(max-width: 600px)').matches) return;
    setTimeout(() => { const box = this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null; box?.focus({ preventScroll: true }); box?.select(); });
  }
  private scrollCursor(): void { setTimeout(() => this.host.nativeElement.querySelector('.sel')?.scrollIntoView?.({ block: 'nearest' })); }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented || this.loading() || this.error()) return;
    const t = e.target as HTMLElement | null;
    const inFind = !!t?.classList?.contains('find-box');
    const fire = (run: () => void) => { e.preventDefault(); run(); };
    if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'e') return fire(() => this.onExcel());
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? '') && !inFind) return;
    const one = this.open(), n = one ? this.detail()?.lines.length ?? 0 : this.rows().length;
    const move = (to: number) => fire(() => { this.cursor.set(Math.max(0, Math.min(n - 1, to))); this.scrollCursor(); });
    if (e.key === 'ArrowDown' && n) return move(this.cursor() + 1);
    if (e.key === 'ArrowUp' && n) return move(this.cursor() - 1);
    if (e.key === 'PageDown' && n) return move(this.cursor() + 15);
    if (e.key === 'PageUp' && n) return move(this.cursor() - 15);
    if (e.key === 'Home' && n && !inFind) return move(0);
    if (e.key === 'End' && n && !inFind) return move(n - 1);
    if (e.key === 'Enter' && (!t || inFind || !t.closest?.('button, a')))
      return fire(() => {
        const m = this.detail()?.lines[this.cursor()];
        if (one) this.openDoc(m); else if (inFind) this.enterFind(); else this.openRow(this.rows()[this.cursor()]);
      });
    if (e.key === 'Escape') {
      if (one) return fire(() => this.closePiece());
      if (this.find()) return fire(() => { this.find.set(''); this.load(); });
    }
  }

  // ── print and Excel: every piece of the filters, not only the part on the screen ──

  filtersText(): string {
    const d = this.data();
    return [CARDS.find(c => c.id === this.card())?.name ?? 'All', d?.items.find(i => i.itemId === this.itemId())?.name ?? 'All items', d?.godowns.find(g => g.godownId === this.godownId())?.name ?? 'All godowns',
            this.find().trim() ? `"${this.find().trim()}"` : ''].filter(Boolean).join(' · ');
  }
  private async every(): Promise<{ on: string; total: number; rows: SerialRow[] }> {
    const card = this.card(), r = await firstValueFrom(this.api.serials(this.query(0, ALL)));
    if (!r.success || !r.data) throw new Error(r.message || 'Could not load the serial numbers.');
    return { on: r.data.on, total: cardCount(r.data.counts, card), rows: r.data.rows };
  }
  private shownText(total: number, rows: number): string { return this.filtersText() + (rows < total ? ` · the first ${rows} of ${total}` : ''); }

  onPrint(): void {
    if (this.open()) { if (this.detail()) this.printer.print(() => Promise.resolve(this.piecePrint())); return; }
    if (this.data()) this.printer.print(() => this.listPrint());
  }

  async listPrint(): Promise<FinancePrintDoc> {
    const a = await this.every();
    return {
      title: 'Serial Tracking', subtitle: `As at ${dmy(a.on)}`, landscape: true,
      blocks: [
        { kind: 'fields', fields: [['As at', dmy(a.on)], ['Shown', this.shownText(a.total, a.rows.length)]] },
        { kind: 'table', columns: [{ title: 'Serial number', mono: true }, { title: 'Item' }, { title: 'Now' }, { title: 'Where' }, { title: 'Went out' }, { title: 'Warranty till' }, { title: 'Came in' }],
          rows: [...a.rows.map((r): PrintRow => ({ cells: [r.serialNo, r.itemName + (r.code ? ` (${r.code})` : ''), stateText(r.state), r.whereName ?? '', [r.outDate ? dmy(r.outDate) : '', r.outVoucherNo ?? ''].filter(Boolean).join(' · '),
            r.warrantyTill ? `${dmy(r.warrantyTill)} (${warrantyLeft(r.daysLeft)})` : '', [r.inDate ? dmy(r.inDate) : '', r.inFrom ?? ''].filter(Boolean).join(' · ')] })),
            { cls: 'total', cells: [piecesText(a.rows.length), '', '', '', '', '', ''] }] },
      ],
    };
  }

  /** The facts of the side card: name and value. */
  readonly facts = computed((): { now: [string, string][]; bought: [string, string][]; supplier: boolean } => {
    const d = this.detail();
    if (!d) return { now: [], bought: [], supplier: false };
    const p = d.piece, x = d.papers, now: [string, string][] = [], bought: [string, string][] = [];
    if (p.state === 2) {
      if (x.phone) now.push(['Phone', x.phone]);
      now.push(['Sold on', dmy(p.outDate!)], [movePage(p.outTypeId ?? 0)?.name ?? 'Voucher', p.outVoucherNo ?? '']);
      if (x.invoiceNo) now.push(['Sales Invoice', x.invoiceNo]);
      now.push(['Warranty', p.warrantyMonths ? `${p.warrantyMonths} ${p.warrantyMonths === 1 ? 'month' : 'months'}` : 'none']);
      if (p.warrantyTill) now.push(['Warranty till', dmy(p.warrantyTill)], p.daysLeft! < 0 ? ['Ended', warrantyLeft(p.daysLeft).replace('ended ', '')] : ['Left', warrantyLeft(p.daysLeft).replace(' left', '')]);
    } else if (p.state > 1) now.push(['Went out', p.outDate ? dmy(p.outDate) : ''], [movePage(p.outTypeId ?? 0)?.name ?? 'Voucher', p.outVoucherNo ?? '']);
    else now.push(['Godown', p.whereName ?? '']);
    bought.push([p.inTypeId === 2 || p.inTypeId === 12 ? 'Supplier' : 'Came from', p.inFrom ?? '—'], ['Came in', p.inDate ? dmy(p.inDate) : '—']);
    if (p.inVoucherNo) bought.push([p.inTypeId === 2 ? 'Bill' : movePage(p.inTypeId ?? 0)?.name ?? 'Voucher', p.inVoucherNo]);
    if (x.billNo) bought.push(['Bill', x.billNo]);
    return { now, bought, supplier: p.inTypeId === 2 || p.inTypeId === 12 };
  });

  piecePrint(): FinancePrintDoc {
    const d = this.detail()!, p = d.piece, f = this.facts();
    return {
      title: 'Serial number', subtitle: `${p.itemName} · ${p.serialNo}`, landscape: false,
      blocks: [
        { kind: 'fields', fields: [['Item', p.itemName + (p.code ? ` (${p.code})` : '')], ['Serial number', p.serialNo], ['Now', nowText(p)], ...f.now, ...f.bought, ['As at', dmy(d.on)]] },
        { kind: 'table', heading: 'History', columns: [{ title: 'Date' }, { title: 'Number', mono: true }, { title: 'Type' }, { title: 'Party' }, { title: 'Godown' }, { title: '' }],
          rows: d.lines.map((r): PrintRow => ({ cells: [dmy(r.moveDate), r.voucherNo ?? '', this.typeName(r), r.partyName ?? '', r.godownName ?? '', moveText(r)] })) },
      ],
    };
  }

  async onExcel(): Promise<void> {
    try {
      type Cells = Record<string, string | number | null>;
      if (this.open()) {
        const d = this.detail();
        if (!d) return;
        await exportExcel({
          key: 'serial', title: `${d.piece.serialNo}: ${d.piece.itemName}`, filters: [nowText(d.piece), ...[...this.facts().now, ...this.facts().bought].map(([k, v]) => `${k} ${v}`)].join(' · '), companyName: '',
          fileName: `Serial-${d.piece.serialNo.replace(/[^\w-]+/g, '-')}.xlsx`,
          rows: d.lines.map((r): Cells => ({ date: dmy(r.moveDate), number: r.voucherNo ?? '', type: this.typeName(r), party: r.partyName ?? '', godown: r.godownName ?? '', move: moveText(r) })),
          columns: [{ key: 'date', title: 'Date' }, { key: 'number', title: 'Number' }, { key: 'type', title: 'Type' }, { key: 'party', title: 'Party' }, { key: 'godown', title: 'Godown' }, { key: 'move', title: 'In / out' }],
        });
        return;
      }
      if (!this.data()) return;
      const a = await this.every();
      await exportExcel({
        key: 'serial-tracking', title: 'Serial Tracking', filters: `As at ${dmy(a.on)} · ${this.shownText(a.total, a.rows.length)}`, companyName: '', fileName: `Serial-Tracking-${a.on.slice(0, 10)}.xlsx`,
        rows: a.rows.map((r): Cells => ({ serial: r.serialNo, name: r.itemName, code: r.code ?? '', now: stateText(r.state), where: r.whereName ?? '', outDate: r.outDate ? dmy(r.outDate) : '', outNo: r.outVoucherNo ?? '',
          till: r.warrantyTill ? dmy(r.warrantyTill) : '', days: r.daysLeft, inDate: r.inDate ? dmy(r.inDate) : '', from: r.inFrom ?? '', inNo: r.inVoucherNo ?? '' })),
        columns: [{ key: 'serial', title: 'Serial number' }, { key: 'name', title: 'Item' }, { key: 'code', title: 'Code' }, { key: 'now', title: 'Now' }, { key: 'where', title: 'Where' }, { key: 'outDate', title: 'Went out' }, { key: 'outNo', title: 'Went out on' },
          { key: 'till', title: 'Warranty till' }, { key: 'days', title: 'Days left', kind: 'number' as const }, { key: 'inDate', title: 'Came in' }, { key: 'from', title: 'Came from' }, { key: 'inNo', title: 'Came in on' }],
      });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }
}
