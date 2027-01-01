import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { FinanceMe } from '../../Models/FinanceModels';
import { Gstr1, Gstr1Check, Gstr1Doc, Gstr1Docs, Gstr1Query } from '../../Models/Gstr1Models';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { exportExcel } from '../crm-reports-component/crm-export';
import { FinancePrintDoc, FinancePrintService } from '../finance-shell-component/finance-print';
import { dmy } from '../finance-vouchers-component/voucher-rules';
import { TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { GstFiledStripComponent } from './gst-filed-strip-component';
import { smoney } from './gst-register-rules';
import { FIX_TEXT, GSTR1_TABS, Gstr1Tab, checkText, docTarget, gstOf, monthOf, monthValue, periodName, shippingProblem, stepMonth } from './gstr1-rules';
import { qty } from './stock-summary-rules';

type Level = Gstr1Tab | 'docs';
type Cell = string | number | null;

/**
 * Finance › GST & TDS › GSTR-1 (page 51, approved mock docs/mockups/finance-gstr1.html): the return of a GSTIN with all its
 * branches, for a month or a quarter. Enter goes to the documents of a table and then to the document; Esc comes back. The JSON
 * file for the portal waits until nothing is left to correct.
 */
@Component({
  selector: 'app-finance-gstr1',
  standalone: true,
  imports: [TransactionToolbarComponent, GstFiledStripComponent],
  templateUrl: './finance-gstr1-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-ledger-report-component.scss', '../finance-vouchers-component/finance-voucher-register-component.scss', './finance-stock-summary-component.scss', './finance-batch-expiry-component.scss', './finance-stock-analysis-component.scss', './finance-gross-profit-component.scss', './finance-gstr1-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceGstr1Component {
  private api = inject(FinanceService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);
  private toasts = inject(ToastService);

  readonly tabs = GSTR1_TABS;
  readonly fixText = FIX_TEXT;
  readonly dmy = dmy;
  readonly qty = qty;
  readonly gst = gstOf;
  readonly money = smoney;
  readonly monthValue = monthValue;
  /** A dash for nothing. */
  readonly amt = (n: number): string => +n ? smoney(n) : '—';

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  /** Why there is no return (another branch of the GSTIN is closed to the person, no GSTIN …). */
  readonly refused = signal('');
  readonly me = signal<FinanceMe | null>(null);
  readonly tab = signal<Gstr1Tab>('return');
  readonly gstin = signal<string | null>(null);
  readonly ym = signal(0);
  readonly quarter = signal(false);
  readonly section = signal<string | null>(null);
  readonly find = signal('');
  readonly data = signal<Gstr1 | null>(null);
  readonly docs = signal<Gstr1Docs | null>(null);
  readonly bill = signal<{ voucherId: number; voucherNo: string; portCode: string; billNo: string; billDate: string } | null>(null);
  readonly billError = signal('');
  readonly saving = signal(false);
  private readonly chosen = signal<Partial<Record<Level, string>>>({});
  private asked = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  readonly level = computed<Level>(() => this.section() ? 'docs' : this.tab());
  readonly canBill = computed(() => !!this.me()?.gstr1?.edit);
  readonly must = computed(() => this.data()?.checks.filter(c => c.mustCorrect) ?? []);
  readonly checks = computed(() => checkText(this.data()?.checks ?? []));
  readonly period = computed(() => periodName(this.data()?.ym ?? this.ym(), this.data()?.quarter ?? this.quarter()));
  readonly branches = computed(() => this.data()?.gstins.find(g => g.gstin === this.data()!.gstin)?.branches.join(', ') ?? '');
  readonly sectionName = computed(() => { const s = this.docs()?.section ?? this.data()?.sections.find(x => x.id === this.section()); return s ? `${s.table} · ${s.name}` : ''; });
  readonly nil = computed(() => this.section() === 'nil');
  readonly exports = computed(() => this.section() === 'exp');
  readonly hsnParts = computed(() => [{ title: 'Table 12: to registered customers (B2B)', b2b: true }, { title: 'Table 12: to others (B2C)', b2b: false }]
    .map(p => ({ title: p.title, rows: (this.data()?.hsn ?? []).filter(h => h.registered === p.b2b) })).filter(p => p.rows.length));
  readonly canPrint = computed(() => !this.busy() && !!this.data() && (this.level() !== 'docs' || !!this.docs()));
  readonly keys = computed<string[]>(() => {
    switch (this.level()) {
      case 'return': return this.data()?.sections.map(s => s.id) ?? [];
      case 'checks': return this.data()?.checks.map((_, i) => `${i}`) ?? [];
      case 'docs': return this.docs()?.rows.map(d => this.docKey(d)) ?? [];
      default: return [];
    }
  });
  readonly cur = computed(() => { const k = this.chosen()[this.level()] ?? '', all = this.keys(); return all.includes(k) ? k : all.find(x => k && x.startsWith(k + '-')) ?? all[0] ?? ''; });   // Back from a voucher gives its id only
  readonly docKey = (d: Gstr1Doc): string => `${d.voucherId}-${d.rate}-${d.note ?? ''}`;

  constructor() {
    const q = this.route.snapshot.queryParamMap, v = q.get('v') as Gstr1Tab | null;
    if (v && this.tabs.some(t => t.id === v)) this.tab.set(v);
    this.gstin.set(q.get('g'));
    this.ym.set(Number(q.get('m')) || 0);
    this.quarter.set(q.get('q') === '1');
    if (q.get('s')) this.section.set(q.get('s'));
    this.chosen.set({ return: q.get('s') ?? '', checks: q.get('c') ?? '', docs: q.get('row') ?? '' });
    this.init();
  }

  private async init(): Promise<void> {
    const me = await firstValueFrom(this.api.me()).catch(() => null);
    this.me.set(me?.data ?? null);
    this.loading.set(false);
    if (!me?.success || !me.data?.gstr1?.view) {
      this.error.set('You do not have View on Finance › GSTR-1. Ask the owner to tick it in Users & Roles.');
      return;
    }
    this.load();
  }

  // ── load ──

  private query(): Gstr1Query { return { gstin: this.gstin(), ym: this.ym() || null, quarter: this.quarter() || undefined }; }

  load(): void {
    const ask = ++this.asked;
    this.syncUrl();
    this.busy.set(true);
    this.api.gstr1(this.query()).subscribe({
      next: r => {
        if (ask !== this.asked) return;      // an older answer
        this.busy.set(false);
        if (!r.success || !r.data) { this.data.set(null); this.refused.set(r.message || 'Could not load the return.'); return; }
        this.refused.set('');
        this.data.set(r.data);
        this.gstin.set(r.data.gstin);
        this.ym.set(r.data.ym);
        this.syncUrl();
        if (this.section()) this.loadDocs(); else this.scrollCursor();
      },
      error: () => { if (ask === this.asked) { this.busy.set(false); this.data.set(null); this.refused.set('Could not load the return.'); } },
    });
  }
  loadDocs(more = false): void {
    const section = this.section();
    if (!section) return;
    const ask = ++this.asked, old = more ? this.docs()?.rows ?? [] : [];
    this.busy.set(true);
    this.api.gstr1Documents({ ...this.query(), section, search: this.find().trim(), skip: old.length }).subscribe({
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
    return { g: this.gstin(), m: this.ym() || null, q: this.quarter() ? 1 : null, v: this.tab() === 'return' ? null : this.tab(), s: this.section(), c: this.tab() === 'checks' ? this.chosen().checks || null : null, row: null };
  }
  private syncUrl(): void { this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: this.params() }); }

  // ── where the page is ──

  setTab(t: Gstr1Tab): void {
    this.tab.set(t); this.section.set(null); this.docs.set(null); this.bill.set(null); this.find.set('');
    this.syncUrl(); this.scrollCursor();
  }
  private other(): void { this.docs.set(null); this.bill.set(null); this.load(); }
  setGstin(v: string): void { this.gstin.set(v); this.other(); }
  setQuarter(on: boolean): void { if (on !== this.quarter()) { this.quarter.set(on); this.other(); } }
  setMonth(v: string): void { const m = monthOf(v); if (m && m !== this.ym()) { this.ym.set(m); this.other(); } }
  step(by: number): void { if (this.ym()) { this.ym.set(stepMonth(this.ym(), by, this.quarter())); this.other(); } }
  pick(key: string): void { this.chosen.set({ ...this.chosen(), [this.level()]: key }); }
  openSection(id: string): void {
    this.pick(id);
    this.section.set(id); this.docs.set(null); this.find.set('');
    this.chosen.set({ ...this.chosen(), docs: '' });
    this.syncUrl(); this.loadDocs();
  }
  up(): void {
    if (!this.section()) return;
    this.section.set(null); this.docs.set(null); this.bill.set(null); this.find.set('');
    this.syncUrl(); this.scrollCursor();
  }
  setFind(v: string): void {
    this.find.set(v);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.loadDocs(), 300);
  }
  onFind(): void { (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus(); }

  // ── a document, a ledger, an item ──

  private may(right: string, name: string): boolean {
    if ((this.me() as unknown as Record<string, { view?: boolean } | undefined>)?.[right]?.view) return true;
    this.toasts.flash(`You do not have View on Finance › ${name}.`, 'error');
    return false;
  }
  openDoc(d: { voucherId: number | null; voucherTypeId: number; transferId: number | null; locationId: number; branchName: string | null; voucherNo: string | null }, row = ''): void {
    const t = docTarget(d);
    if (!t || !this.may(t.right, t.name)) return;
    // a voucher opens in its own branch only
    if (d.locationId !== this.data()?.locationId) { this.toasts.flash(`${d.voucherNo} is of ${d.branchName}: change to that branch at the top, then open it.`, 'error'); return; }
    const back = this.router.createUrlTree([], { relativeTo: this.route, queryParams: { ...this.params(), row: row || null } });
    this.router.navigate([t.path], { queryParams: { [t.param]: t.id, back: this.router.serializeUrl(back), backName: 'GSTR-1' } });
  }
  fix(c: Gstr1Check): void {
    if (c.fix === 'ledger' && c.partyLedgerId) { if (this.may('ledgers', 'Ledgers')) this.router.navigate(['/finance/masters/ledgers'], { queryParams: { open: c.partyLedgerId } }); }
    else if (c.fix === 'item' && c.itemId) { if (this.may('items', 'Items')) this.router.navigate(['/finance/masters/items'], { queryParams: { id: c.itemId } }); }
    else if (c.fix === 'shipping' && c.voucherId) this.openBill(c.voucherId, c.voucherNo ?? '');
    else if (c.voucherId) this.openDoc(c);
  }
  canFix(c: Gstr1Check): boolean { return !!c.fix && (c.fix !== 'shipping' || this.canBill()); }
  billOf(voucherId: number): string { const b = this.data()?.shippingBills.find(x => x.voucherId === voucherId); return b ? `${b.portCode} · ${b.billNo} · ${dmy(b.billDate!)}` : ''; }

  openBill(voucherId: number, voucherNo: string): void {
    if (!this.canBill()) return;
    const b = this.data()?.shippingBills.find(x => x.voucherId === voucherId);
    this.billError.set('');
    this.bill.set({ voucherId, voucherNo, portCode: b?.portCode ?? '', billNo: b?.billNo ?? '', billDate: b?.billDate?.slice(0, 10) ?? '' });
    setTimeout(() => (this.host.nativeElement.querySelector('input[name=portCode]') as HTMLInputElement | null)?.focus());
  }
  setBill(part: 'portCode' | 'billNo' | 'billDate', v: string): void { const b = this.bill(); if (b) this.bill.set({ ...b, [part]: v }); }
  saveBill(): void {
    const b = this.bill();
    if (!b || this.saving()) return;
    const wrong = shippingProblem(b);
    this.billError.set(wrong);
    if (wrong) return;
    this.saving.set(true);
    this.api.saveShippingBill({ voucherId: b.voucherId, portCode: b.portCode.trim() || null, billNo: b.billNo.trim() || null, billDate: b.billDate || null }).subscribe({
      next: r => {
        this.saving.set(false);
        if (!r.success) { this.billError.set(r.message || 'Could not save.'); return; }
        this.toasts.flash(r.message || 'Saved.', 'success');
        this.bill.set(null);
        this.load();
      },
      error: () => { this.saving.set(false); this.billError.set('Could not save. Please try again.'); },
    });
  }

  enter(key = this.cur()): void {
    if (!key) return;
    this.pick(key);
    if (this.level() === 'return') return this.openSection(key);
    if (this.level() === 'checks') { const c = this.data()?.checks[+key]; if (c && this.canFix(c)) this.fix(c); return; }
    const d = this.docs()?.rows.find(x => this.docKey(x) === key);
    if (d) this.openDoc(d, key);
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
    if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'j') return fire(() => this.onJson());
    if (!e.altKey && !e.ctrlKey && e.key === 'F2') return fire(() => (this.host.nativeElement.querySelector('input[name=month]') as HTMLInputElement | null)?.focus());
    if (this.bill()) { if (e.key === 'Escape') fire(() => this.bill.set(null)); else if (e.key === 'Enter' && typing) fire(() => this.saveBill()); return; }
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || (typing && !inFind)) return;
    const all = this.keys(), n = all.length, i = all.indexOf(this.cur()), move = (to: number) => fire(() => { this.pick(all[Math.max(0, Math.min(n - 1, to))]); this.scrollCursor(); });
    if (e.key === 'ArrowDown' && n) return move(i + 1);
    if (e.key === 'ArrowUp' && n) return move(i - 1);
    if (e.key === 'PageDown' && n) return move(i + 15);
    if (e.key === 'PageUp' && n) return move(i - 15);
    if (e.key === 'Home' && n && !inFind) return move(0);
    if (e.key === 'End' && n && !inFind) return move(n - 1);
    if (e.key === 'Enter' && n && !t?.closest?.('button, a')) return fire(() => this.enter());
    if (e.key === 'Escape' && this.find()) return fire(() => this.setFind(''));
    if (e.key === 'Escape' && this.section()) return fire(() => this.up());
  }

  // ── files and print ──

  onJson(): void {
    if (!this.data() || this.busy()) return;
    if (this.must().length) { this.setTab('checks'); this.toasts.flash('Correct what is marked first: the portal would refuse the file.', 'error'); return; }
    this.busy.set(true);
    this.api.gstr1File(this.query()).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not make the file.', 'error'); return; }
        const url = URL.createObjectURL(new Blob([r.data.json], { type: 'application/json' })), a = document.createElement('a');
        a.href = url; a.download = r.data.fileName; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        this.toasts.flash(`${r.data.fileName} is saved in your downloads.`, 'success');
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not make the file.', 'error'); },
    });
  }

  title(): string { return this.section() ? `GSTR-1: ${this.sectionName()}` : this.tab() === 'return' ? 'GSTR-1' : `GSTR-1: ${this.tabs.find(t => t.id === this.tab())!.name}`; }

  /** What is on the page as a table; the documents of a table all of them, not only the ones loaded. */
  private async table(): Promise<{ heads: { title: string; money?: boolean; number?: boolean }[]; rows: { cells: Cell[]; cls?: string }[] }> {
    const d = this.data()!, T = (title: string) => ({ title }), M = (title: string) => ({ title, money: true }), N = (title: string) => ({ title, number: true });
    const tax = [M('Taxable'), M('IGST'), M('CGST'), M('SGST'), M('Cess')], fig = (f: { taxable: number; igst: number; cgst: number; sgst: number; cess: number }) => [+f.taxable, +f.igst, +f.cgst, +f.sgst, +f.cess];
    switch (this.level()) {
      case 'return': return { heads: [T('Table'), T('Section'), N('Documents'), ...tax], rows: [...d.sections.map(s => ({ cells: [s.table, s.name, s.documents, ...fig(s)] })), { cls: 'total', cells: ['', 'Total', d.total.documents, ...fig(d.total)] }] };
      case 'checks': return { heads: [T(''), T('Document'), T('Branch'), T('Party'), T('What is wrong')], rows: d.checks.map(c => ({ cells: [c.mustCorrect ? 'Correct' : 'Look at', c.voucherNo ?? '', c.branchName ?? '', c.partyName ?? '', c.text] })) };
      case 'hsn': return { heads: [T('For'), T('HSN / SAC'), T('Description'), T('Unit'), N('Quantity'), N('GST %'), ...tax], rows: d.hsn.map(h => ({ cells: [h.registered ? 'B2B' : 'B2C', h.hsnCode, h.description.length > 80 ? h.description.slice(0, 79).trimEnd() + '…' : h.description, h.uqc, +h.qty, +h.rate, ...fig(h)] })) };
      case 'issued': return { heads: [T('Table 13'), T('Branch'), T('Series'), T('From'), T('To'), N('Total'), N('Cancelled'), N('Issued')], rows: d.issued.map(i => ({ cells: [i.name, i.branchName, i.seriesName ?? '', i.fromNo, i.toNo, i.total, i.cancelled, i.issued] })) };
      default: {
        const r = await firstValueFrom(this.api.gstr1Documents({ ...this.query(), section: this.section()!, search: this.find().trim(), all: true }));
        if (!r.success || !r.data) throw new Error(r.message || 'Could not load the documents.');
        return { heads: [T('Date'), T('Number'), T('Branch'), T('Party'), T('GSTIN'), T('Place of supply'), this.nil() ? T('Kind') : N('GST %'), ...tax],
          rows: [...r.data.rows.map(x => ({ cells: [dmy(x.voucherDate), x.voucherNo, x.branchName, x.partyName ?? '', x.gstin ?? '', x.placeOfSupply ?? '', this.nil() ? x.note : +x.rate, ...fig(x)] })), { cls: 'total', cells: ['Total', '', '', '', '', '', '', ...fig(r.data.total)] }] };
      }
    }
  }
  onPrint(): void { if (this.canPrint()) this.printer.print(() => this.printDoc()); }
  async printDoc(): Promise<FinancePrintDoc> {
    const t = await this.table(), d = this.data()!;
    const cell = (v: Cell, i: number) => t.heads[i].money ? this.amt(+(v ?? 0)) : typeof v === 'number' ? qty(v) : v ?? '';
    return {
      title: this.title(), subtitle: `${this.period()} · ${d.gstin}`, landscape: true,
      blocks: [{ kind: 'fields', fields: [['GSTIN', d.gstin], ['Branches', this.branches()], ['Period', `${dmy(d.from)} to ${dmy(d.to)}`], ['Checks', this.checks()], ...(this.find() ? [['Shown', `"${this.find()}"`] as [string, string]] : [])] },
        { kind: 'table', columns: t.heads.map(h => ({ title: h.title, right: !!(h.money || h.number) })), rows: t.rows.map(r => ({ cls: r.cls, cells: r.cells.map(cell) })) }],
    };
  }
  async onExcel(): Promise<void> {
    if (!this.canPrint()) return;
    try {
      const t = await this.table(), d = this.data()!;
      await exportExcel({
        key: `gstr1-${this.level()}`, title: this.title(), filters: [d.gstin, this.branches(), `${dmy(d.from)} to ${dmy(d.to)}`, this.find() ? `"${this.find()}"` : ''].filter(Boolean).join(' · '), companyName: '',
        columns: t.heads.map((h, i) => ({ key: `c${i}`, title: h.title, ...(h.money ? { kind: 'money' as const } : h.number ? { kind: 'number' as const } : {}) })),
        rows: t.rows.map(r => Object.fromEntries(r.cells.map((v, i) => [`c${i}`, v]))), fileName: `GSTR1-${d.gstin}-${d.ym}${d.quarter ? '-quarter' : ''}-${this.section() ?? this.tab()}.xlsx`,
      });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }
}
