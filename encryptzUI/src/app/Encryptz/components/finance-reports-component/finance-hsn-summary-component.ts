import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { FinanceMe } from '../../Models/FinanceModels';
import { HsnSummary, HsnSummaryDoc, HsnSummaryDocs, HsnSummaryQuery, HsnSummaryRow } from '../../Models/HsnSummaryModels';
import { Gstr1Figures } from '../../Models/Gstr1Models';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { exportExcel } from '../crm-reports-component/crm-export';
import { FinancePrintDoc, FinancePrintService } from '../finance-shell-component/finance-print';
import { dmy } from '../finance-vouchers-component/voucher-rules';
import { TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { smoney } from './gst-register-rules';
import { docTarget, gstOf, monthOf, monthValue } from './gstr1-rules';
import { HSN_DIGITS, HSN_PERIODS, HsnPeriod, codesOf, datesOf, findRows, firstMonth, nameOf, periodChoices, rowKey, stepPeriod, totalOf, withGst } from './hsn-summary-rules';
import { qty } from './stock-summary-rules';

type Cell = string | number | null;

/**
 * Finance › GST & TDS › HSN Summary (page 54, approved mock docs/mockups/finance-hsn-summary.html): what was sold and bought by
 * HSN / SAC code and GST rate, for any period. Enter goes to the documents of a code and then to the document; Esc comes back.
 */
@Component({
  selector: 'app-finance-hsn-summary',
  standalone: true,
  imports: [TransactionToolbarComponent],
  templateUrl: './finance-hsn-summary-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-ledger-report-component.scss', '../finance-vouchers-component/finance-voucher-register-component.scss', './finance-stock-summary-component.scss', './finance-batch-expiry-component.scss', './finance-stock-analysis-component.scss', './finance-gross-profit-component.scss', './finance-gstr1-component.scss', './finance-hsn-summary-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceHsnSummaryComponent {
  private api = inject(FinanceService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);
  private toasts = inject(ToastService);

  readonly periods = HSN_PERIODS;
  readonly digitChoices = HSN_DIGITS;
  readonly dmy = dmy;
  readonly qty = qty;
  readonly gst = gstOf;
  readonly all = withGst;
  readonly money = smoney;
  readonly monthValue = monthValue;
  readonly keyOf = rowKey;
  readonly docKey = (d: HsnSummaryDoc): string => `${d.voucherId}-${d.itemId}`;
  /** A dash for nothing. */
  readonly amt = (n: number): string => +n ? smoney(n) : '—';

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  /** Why there is no summary (no GSTIN, a wrong period …). */
  readonly refused = signal('');
  readonly me = signal<FinanceMe | null>(null);
  readonly purchases = signal(false);
  readonly gstin = signal<string | null>(null);
  readonly branch = signal(0);
  readonly mode = signal<HsnPeriod>('month');
  readonly ym = signal(0);
  readonly from = signal('');
  readonly to = signal('');
  readonly digits = signal(0);
  readonly split = signal(false);
  /** The other choices, on a phone. */
  readonly more = signal(false);
  readonly find = signal('');
  readonly data = signal<HsnSummary | null>(null);
  /** The row whose documents are shown. */
  readonly open = signal<string | null>(null);
  readonly docs = signal<HsnSummaryDocs | null>(null);
  readonly docFind = signal('');
  private readonly chosen = signal({ row: '', doc: '' });
  private asked = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  readonly rows = computed(() => findRows(this.data()?.rows ?? [], this.find()));
  readonly total = computed(() => totalOf(this.rows()));
  readonly parts = computed(() => !this.data()?.rows.some(r => r.registered !== null) ? [{ title: '', short: '', rows: this.rows(), total: this.total() }]
    : [{ title: 'B2B: registered customers', short: 'B2B', b2b: true }, { title: 'B2C: unregistered customers and exports', short: 'B2C', b2b: false }]
      .map(p => { const rows = this.rows().filter(r => r.registered === p.b2b); return { title: p.title, short: p.short, rows, total: totalOf(rows) }; }).filter(p => p.rows.length));
  readonly codes = computed(() => codesOf(this.data()?.rows ?? []));
  readonly cess = computed(() => !!(this.open() ? this.docs()?.rows : this.data()?.rows)?.some(r => +r.cess));
  readonly row = computed(() => { const k = this.open(); return k === null ? null : this.data()?.rows.find(r => rowKey(r) === k) ?? null; });
  readonly rowName = computed(() => { const r = this.row(); return r ? `${r.hsnCode || 'Without a code'} · ${+r.rate}%` : ''; });
  readonly period = computed(() => { const p = this.mode(), d = this.data(); return p !== 'range' ? nameOf(this.ym(), p) : d ? `${dmy(d.from)} to ${dmy(d.to)}` : ''; });
  readonly choices = computed(() => { const p = this.mode(), now = new Date(); return p === 'quarter' || p === 'year' ? periodChoices(this.ym(), p, now.getFullYear() * 100 + now.getMonth() + 1) : []; });
  readonly shownPeriod = computed(() => firstMonth(this.ym(), this.mode()));
  readonly branchName = computed(() => { const d = this.data(); return !d ? '' : d.shownLocationId ? d.branches.find(b => b.locationId === d.shownLocationId)?.name ?? '' : d.branches.length === 1 ? d.branches[0].name : 'all branches'; });
  /** Table 12 of GSTR-1 has the same figures: all branches, a month or a quarter, every item with a code. */
  readonly asGstr1 = computed(() => { const d = this.data(); return !!d && d.mayAll && !this.purchases() && (d.shownLocationId === 0 || d.branches.length === 1) && !d.leftOut.length && !d.itemsWithoutCode && (this.mode() === 'month' || this.mode() === 'quarter'); });
  readonly canPrint = computed(() => !this.busy() && !!this.data() && (!this.open() || !!this.docs()));
  readonly keys = computed<string[]>(() => this.open() !== null ? this.docs()?.rows.map(d => this.docKey(d)) ?? [] : this.parts().flatMap(p => p.rows.map(rowKey)));
  readonly cur = computed(() => { const c = this.chosen(), k = this.open() !== null ? c.doc : c.row, all = this.keys(); return all.includes(k) ? k : all[0] ?? ''; });

  constructor() {
    const q = this.route.snapshot.queryParamMap, p = q.get('p') as HsnPeriod | null, d = Number(q.get('d'));
    this.purchases.set(q.get('v') === 'purchases');
    this.gstin.set(q.get('g'));
    this.branch.set(Number(q.get('b')) || 0);
    if (p && this.periods.some(x => x.id === p)) this.mode.set(p);
    this.ym.set(Number(q.get('m')) || 0);
    this.from.set(q.get('f') ?? ''); this.to.set(q.get('t') ?? '');
    if (this.mode() === 'range' && !(this.from() && this.to())) this.mode.set('month');
    if (d === 4 || d === 6) this.digits.set(d);
    this.split.set(q.get('s') === '1');
    this.open.set(q.get('k'));
    this.chosen.set({ row: q.get('k') ?? '', doc: q.get('row') ?? '' });
    this.init();
  }

  private async init(): Promise<void> {
    const me = await firstValueFrom(this.api.me()).catch(() => null);
    this.me.set(me?.data ?? null);
    this.loading.set(false);
    if (!me?.success || !me.data?.hsnSummary?.view) {
      this.error.set('You do not have View on Finance › HSN Summary. Ask the owner to tick it in Users & Roles.');
      return;
    }
    this.load();
  }

  // ── load ──

  private query(): HsnSummaryQuery {
    const p = this.mode(), d = p === 'range' ? { from: this.from(), to: this.to() } : this.ym() ? datesOf(this.ym(), p) : { from: null, to: null };
    return { gstin: this.gstin(), locationId: this.branch(), ...d, purchases: this.purchases(), digits: this.digits(), split: this.split() && !this.purchases() };
  }
  private docQuery(r: HsnSummaryRow): HsnSummaryQuery { return { ...this.query(), code: r.hsnCode, rate: +r.rate, uqc: r.uqc, reverseCharge: r.reverseCharge, registered: r.registered, search: this.docFind().trim() }; }

  load(): void {
    const ask = ++this.asked;
    this.syncUrl();
    this.busy.set(true);
    this.api.hsnSummary(this.query()).subscribe({
      next: r => {
        if (ask !== this.asked) return;      // an older answer
        this.busy.set(false);
        if (!r.success && this.branch()) { this.toasts.flash(r.message || 'Could not load the summary.', 'error'); this.branch.set(0); this.open.set(null); return this.load(); }      // a branch the person may no longer open
        if (!r.success || !r.data) { this.data.set(null); this.refused.set(r.message || 'Could not load the summary.'); return; }
        this.refused.set('');
        this.data.set(r.data);
        this.gstin.set(r.data.gstin);
        if (!this.ym()) this.ym.set(monthOf(r.data.from.slice(0, 7)));
        if (this.branch()) this.branch.set(r.data.shownLocationId);
        if (this.open() !== null && !this.row()) this.open.set(null);      // the code is no longer in the period
        this.syncUrl();
        if (this.open() !== null) this.loadDocs(); else this.scrollCursor();
      },
      error: () => { if (ask === this.asked) { this.busy.set(false); this.data.set(null); this.refused.set('Could not load the summary.'); } },
    });
  }
  loadDocs(more = false): void {
    const row = this.row();
    if (!row) return;
    const ask = ++this.asked, old = more ? this.docs()?.rows ?? [] : [];
    this.busy.set(true);
    this.api.hsnSummaryDocuments({ ...this.docQuery(row), skip: old.length }).subscribe({
      next: r => {
        if (ask !== this.asked) return;
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the documents.', 'error'); return; }
        this.docs.set({ ...r.data, rows: [...old, ...r.data.rows] });
        this.scrollCursor();
      },
      error: () => { if (ask === this.asked) { this.busy.set(false); this.toasts.flash('Could not load the documents.', 'error'); } },
    });
  }
  private params(): Record<string, string | number | null> {
    const p = this.mode(), range = p === 'range';
    return { v: this.purchases() ? 'purchases' : null, g: this.gstin(), b: this.branch() || null, p: p === 'month' ? null : p, m: range ? null : this.ym() || null, f: range ? this.from() : null, t: range ? this.to() : null,
      d: this.digits() || null, s: this.split() ? 1 : null, k: this.open(), row: null };
  }
  private syncUrl(): void { this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: this.params() }); }

  // ── what is shown ──

  private other(): void { this.open.set(null); this.docs.set(null); this.docFind.set(''); this.load(); }
  setTab(purchases: boolean): void {
    if (purchases !== this.purchases()) { this.purchases.set(purchases); this.data.set(null); this.find.set(''); this.other(); }
    else if (this.open() !== null) this.up();
  }
  setGstin(v: string): void { this.gstin.set(v); this.branch.set(0); this.other(); }
  setBranch(v: string): void { this.branch.set(Number(v) || 0); this.other(); }
  setMode(p: HsnPeriod): void {
    if (p === this.mode()) return;
    const d = this.data();
    if (p === 'range' && d) { this.from.set(d.from.slice(0, 10)); this.to.set(d.to.slice(0, 10)); }
    else if (this.mode() === 'range' && this.to()) this.ym.set(monthOf(this.to().slice(0, 7)));
    this.mode.set(p);
    this.other();
  }
  setMonth(v: string): void { const m = monthOf(v); if (m && m !== this.ym()) { this.ym.set(m); this.other(); } }
  setPeriod(v: string): void { this.ym.set(Number(v)); this.other(); }
  step(by: number): void { if (this.ym() && this.mode() !== 'range') { this.ym.set(stepPeriod(this.ym(), by, this.mode())); this.other(); } }
  setDate(which: 'from' | 'to', v: string): void { if (!v || v === this[which]()) return; this[which].set(v); if (this.from() <= this.to()) this.other(); else this.toasts.flash('The last date is before the first.', 'error'); }
  setDigits(n: number): void { if (n !== this.digits()) { this.digits.set(n); this.other(); } }
  setSplit(on: boolean): void { if (on !== this.split()) { this.split.set(on); this.other(); } }

  pick(key: string): void { this.chosen.set(this.open() !== null ? { ...this.chosen(), doc: key } : { ...this.chosen(), row: key }); }
  openRow(key: string): void {
    this.chosen.set({ row: key, doc: '' });
    this.open.set(key); this.docs.set(null); this.docFind.set('');
    this.syncUrl(); this.loadDocs();
  }
  /** The bills without GST of a code that was also bought with it. */
  showWithoutTax(code: string): void { const r = this.data()?.rows.find(x => x.hsnCode === code && !+x.rate && !x.reverseCharge); if (r) this.openRow(rowKey(r)); }
  up(): void {
    if (this.open() === null) return;
    this.asked++; this.busy.set(false);
    clearTimeout(this.timer);
    this.open.set(null); this.docs.set(null); this.docFind.set('');
    this.syncUrl(); this.scrollCursor();
  }
  setDocFind(v: string): void {
    this.docFind.set(v);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.loadDocs(), 300);
  }
  onFind(): void { this.more.set(true); setTimeout(() => (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus()); }

  openDoc(d: HsnSummaryDoc): void {
    const t = docTarget(d);
    if (!t) return;
    if (!(this.me() as unknown as Record<string, { view?: boolean } | undefined>)?.[t.right]?.view) { this.toasts.flash(`You do not have View on Finance › ${t.name}.`, 'error'); return; }
    // a voucher opens in its own branch only
    if (d.locationId !== this.data()?.locationId) { this.toasts.flash(`${d.voucherNo} is of ${d.branchName}: change to that branch at the top, then open it.`, 'error'); return; }
    const back = this.router.createUrlTree([], { relativeTo: this.route, queryParams: { ...this.params(), row: this.docKey(d) } });
    this.router.navigate([t.path], { queryParams: { [t.param]: t.id, back: this.router.serializeUrl(back), backName: 'HSN Summary' } });
  }
  enter(key = this.cur()): void {
    if (!key) return;
    if (this.open() === null) return this.openRow(key);
    this.pick(key);
    const d = this.docs()?.rows.find(x => this.docKey(x) === key);
    if (d) this.openDoc(d);
  }
  private scrollCursor(): void { setTimeout(() => this.host.nativeElement.querySelector('tr.sel')?.scrollIntoView?.({ block: 'nearest' })); }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (this.loading() || this.error()) return;
    const t = e.target as HTMLElement | null, typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? ''), inFind = !!t?.classList?.contains('find-box');
    const fire = (run: () => void) => { e.preventDefault(); run(); };
    // before defaultPrevented: the toolbar takes Alt+E even when there is nothing to edit
    if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'e') return fire(() => this.onExcel());
    if (e.defaultPrevented) return;
    if (!e.altKey && !e.ctrlKey && e.key === 'F2') return fire(() => (this.host.nativeElement.querySelector('[name=period]') as HTMLElement | null)?.focus());
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || (typing && !inFind)) return;
    const all = this.keys(), n = all.length, i = all.indexOf(this.cur()), move = (to: number) => fire(() => { this.pick(all[Math.max(0, Math.min(n - 1, to))]); this.scrollCursor(); });
    if (e.key === 'ArrowDown' && n) return move(i + 1);
    if (e.key === 'ArrowUp' && n) return move(i - 1);
    if (e.key === 'PageDown' && n) return move(i + 15);
    if (e.key === 'PageUp' && n) return move(i - 15);
    if (e.key === 'Home' && n && !inFind) return move(0);
    if (e.key === 'End' && n && !inFind) return move(n - 1);
    if (e.key === 'Enter' && n && !t?.closest?.('button, a')) return fire(() => this.enter());
    if (e.key === 'Escape' && this.open() !== null) return fire(() => this.docFind() ? this.setDocFind('') : this.up());
    if (e.key === 'Escape' && this.find()) return fire(() => this.find.set(''));
  }

  // ── print and Excel ──

  title(): string { return this.open() !== null ? `HSN ${this.rowName()}` : `HSN Summary: ${this.purchases() ? 'Purchases' : 'Sales'}`; }
  private shown(): string { const f = this.open() !== null ? this.docFind() : this.find(); return f.trim() ? `"${f.trim()}"` : ''; }

  /** What is on the page as a table; the documents of a code all of them, not only the ones loaded. */
  private async table(): Promise<{ heads: { title: string; money?: boolean; number?: boolean }[]; rows: { cells: Cell[]; cls?: string }[] }> {
    const cess = this.cess(), T = (title: string) => ({ title }), M = (title: string) => ({ title, money: true }), N = (title: string) => ({ title, number: true });
    const tax = [M('Taxable'), M('IGST'), M('CGST'), M('SGST'), ...(cess ? [M('Cess')] : [])], fig = (f: Gstr1Figures) => [+f.taxable, +f.igst, +f.cgst, +f.sgst, ...(cess ? [+f.cess] : [])];
    const row = this.row();
    if (row) {
      const r = await firstValueFrom(this.api.hsnSummaryDocuments({ ...this.docQuery(row), all: true }));
      if (!r.success || !r.data) throw new Error(r.message || 'Could not load the documents.');
      return { heads: [T('Date'), T('Number'), ...(this.purchases() ? [T('Supplier bill')] : []), T('Branch'), T('Party'), T('GSTIN'), T('Item'), N('Quantity'), ...tax],
        rows: [...r.data.rows.map(x => ({ cells: [dmy(x.voucherDate), x.voucherNo, ...(this.purchases() ? [x.refNo ?? ''] : []), x.branchName, x.partyName ?? '', x.gstin ?? '', x.itemName, row.uqc === 'NA' ? null : +x.qty, ...fig(x)] })),
          { cls: 'total', cells: ['Total', '', ...(this.purchases() ? [''] : []), '', '', '', '', row.uqc === 'NA' ? null : +r.data.total.qty, ...fig(r.data.total)] }] };
    }
    const sum = (name: string, f: Gstr1Figures) => ({ cls: 'total', cells: [name, '', '', null, null, ...fig(f), withGst(f)] as Cell[] });
    return { heads: [T('HSN / SAC'), T('Description'), T('Unit'), N('Quantity'), N('GST %'), ...tax, M('Total')],
      rows: [...this.parts().flatMap(p => [...(p.title ? [{ cls: 'group', cells: [p.title, '', '', null, null, ...tax.map(() => null), null] as Cell[] }] : []),
        ...p.rows.map(r => ({ cells: [r.hsnCode || 'No code', (r.description.length > 80 ? r.description.slice(0, 79).trimEnd() + '…' : r.description) + (r.reverseCharge ? ' (reverse charge)' : ''), r.uqc === 'NA' ? '' : r.uqc, r.uqc === 'NA' ? null : +r.qty, +r.rate, ...fig(r), withGst(r)] as Cell[] })),
        ...(p.title ? [sum(p.short, p.total)] : [])]), sum('Total', this.total())] };
  }
  private branchList(): string { const d = this.data()!; return d.shownLocationId ? this.branchName() : d.branches.map(b => b.name).join(', '); }
  onPrint(): void { if (this.canPrint()) this.printer.print(() => this.printDoc()); }
  async printDoc(): Promise<FinancePrintDoc> {
    const t = await this.table(), d = this.data()!, row = this.row();
    const cell = (v: Cell, i: number) => v === null ? '' : t.heads[i].money ? this.amt(+v) : typeof v === 'number' ? qty(v) : v;
    return {
      title: this.title(), subtitle: `${this.period()} · ${d.gstin}`, landscape: true,
      blocks: [{ kind: 'fields', fields: [['GSTIN', d.gstin], ['Branches', this.branchList()], ['Period', `${dmy(d.from)} to ${dmy(d.to)}`], ...(row ? [['Of', row.description] as [string, string]] : []), ...(this.shown() ? [['Shown', this.shown()] as [string, string]] : [])] },
        { kind: 'table', columns: t.heads.map(h => ({ title: h.title, right: !!(h.money || h.number) })), rows: t.rows.map(r => ({ cls: r.cls, cells: r.cells.map(cell) })) }],
    };
  }
  async onExcel(): Promise<void> {
    if (!this.canPrint()) return;
    try {
      const t = await this.table(), d = this.data()!;
      await exportExcel({
        key: `hsn-summary-${this.open() !== null ? 'docs' : 'codes'}`, title: this.title(), filters: [d.gstin, this.branchList(), `${dmy(d.from)} to ${dmy(d.to)}`, this.shown()].filter(Boolean).join(' · '), companyName: '',
        columns: t.heads.map((h, i) => ({ key: `c${i}`, title: h.title, ...(h.money ? { kind: 'money' as const } : h.number ? { kind: 'number' as const } : {}) })),
        rows: t.rows.map(r => Object.fromEntries(r.cells.map((v, i) => [`c${i}`, v]))), fileName: `HSN-${this.purchases() ? 'purchases' : 'sales'}-${d.gstin}-${d.from.slice(0, 10)}-to-${d.to.slice(0, 10)}${this.open() !== null ? '-' + (this.row()?.hsnCode || 'no-code') : ''}.xlsx`,
      });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }
}
