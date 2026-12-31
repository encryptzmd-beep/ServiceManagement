import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { FinanceMe } from '../../Models/FinanceModels';
import { Gstr1Query } from '../../Models/Gstr1Models';
import { Gstr3b, Gstr3bCheck, Gstr3bDocs } from '../../Models/Gstr3bModels';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { exportExcel } from '../crm-reports-component/crm-export';
import { FinancePrintDoc, FinancePrintService } from '../finance-shell-component/finance-print';
import { dmy } from '../finance-vouchers-component/voucher-rules';
import { TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { GstFiledStripComponent } from './gst-filed-strip-component';
import { smoney } from './gst-register-rules';
import { checkText, docTarget, gstOf, monthOf, monthValue, periodName, stepMonth } from './gstr1-rules';
import { AMOUNTS, AmountForm, FIX3B_TEXT, GSTR3B_TABS, Gstr3bTab, TAXES, TYPED_LINES, TaxKey, amountForm, boxName, cards, groups, readAmounts, sum, taxOf } from './gstr3b-rules';
import { VOUCHER_PATH, VOUCHER_RIGHT } from './ledger-report-rules';
import { qty } from './stock-summary-rules';

type Level = Gstr3bTab | 'docs';
type Cell = string | number | null;

/**
 * Finance › GST & TDS › GSTR-3B (page 52, approved mock docs/mockups/finance-gstr3b.html): tax on sales, input tax credit and what is
 * to be paid, of a GSTIN with all its branches. Enter goes to the documents of a line and then to the document; Esc comes back.
 * What the books do not hold is typed under Other amounts (Alt+O) and kept with the period.
 */
@Component({
  selector: 'app-finance-gstr3b',
  standalone: true,
  imports: [TransactionToolbarComponent, GstFiledStripComponent],
  templateUrl: './finance-gstr3b-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-ledger-report-component.scss', '../finance-vouchers-component/finance-voucher-register-component.scss', './finance-stock-summary-component.scss', './finance-batch-expiry-component.scss', './finance-stock-analysis-component.scss', './finance-gross-profit-component.scss', './finance-gstr1-component.scss', './finance-gstr3b-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceGstr3bComponent {
  private api = inject(FinanceService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);
  private toasts = inject(ToastService);

  readonly tabs = GSTR3B_TABS;
  readonly fixText = FIX3B_TEXT;
  readonly kinds = AMOUNTS;
  readonly taxes = TAXES;
  readonly box = boxName;
  readonly taxOf = taxOf;
  readonly sum = sum;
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
  readonly tab = signal<Gstr3bTab>('return');
  readonly gstin = signal<string | null>(null);
  readonly ym = signal(0);
  readonly quarter = signal(false);
  readonly section = signal<string | null>(null);
  readonly find = signal('');
  readonly data = signal<Gstr3b | null>(null);
  readonly docs = signal<Gstr3bDocs | null>(null);
  /** The Other amounts dialog, as typed. */
  readonly form = signal<AmountForm | null>(null);
  readonly formError = signal('');
  readonly saving = signal(false);
  private readonly chosen = signal<Partial<Record<Level, string>>>({});
  private asked = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  readonly level = computed<Level>(() => this.section() ? 'docs' : this.tab());
  readonly canType = computed(() => !!this.me()?.gstr3b?.edit);
  readonly top = computed(() => { const d = this.data(); return d ? cards(d) : null; });
  readonly parts = computed(() => groups(this.data()?.lines ?? []));
  readonly extra = computed(() => sum(this.data()?.pay ?? [], p => +p.interest + +p.lateFee));
  readonly must = computed(() => this.data()?.checks.filter(c => c.mustCorrect) ?? []);
  readonly checks = computed(() => checkText(this.data()?.checks ?? []));
  readonly period = computed(() => periodName(this.data()?.ym ?? this.ym(), this.data()?.quarter ?? this.quarter()));
  readonly branches = computed(() => this.data()?.gstins.find(g => g.gstin === this.data()!.gstin)?.branches.join(', ') ?? '');
  readonly line = computed(() => this.docs()?.line ?? this.data()?.lines.find(l => l.id === this.section()) ?? null);
  readonly sectionName = computed(() => { const l = this.line(); return l ? `${l.table} · ${l.name}` : ''; });
  readonly inward = computed(() => !!this.docs()?.rows.some(r => r.voucherTypeId === 2 || r.voucherTypeId === 8 || r.voucherTypeId === 16 && this.section() === 'oth'));
  readonly canPrint = computed(() => !this.busy() && !!this.data() && (this.level() !== 'docs' || !!this.docs()));
  readonly keys = computed<string[]>(() => {
    switch (this.level()) {
      case 'return': return this.data()?.lines.map(l => l.id) ?? [];
      case 'checks': return this.data()?.checks.map((_, i) => `${i}`) ?? [];
      case 'docs': return this.docs()?.rows.map(d => `${d.voucherId}`) ?? [];
      default: return [];
    }
  });
  readonly cur = computed(() => { const k = this.chosen()[this.level()] ?? '', all = this.keys(); return all.includes(k) ? k : all[0] ?? ''; });

  constructor() {
    const q = this.route.snapshot.queryParamMap, v = q.get('v') as Gstr3bTab | null;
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
    if (!me?.success || !me.data?.gstr3b?.view) {
      this.error.set('You do not have View on Finance › GSTR-3B. Ask the owner to tick it in Users & Roles.');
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
    this.api.gstr3b(this.query()).subscribe({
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
    this.api.gstr3bDocuments({ ...this.query(), section, search: this.find().trim(), skip: old.length }).subscribe({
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

  setTab(t: Gstr3bTab): void {
    this.tab.set(t); this.section.set(null); this.docs.set(null); this.form.set(null); this.find.set('');
    this.syncUrl(); this.scrollCursor();
  }
  private other(): void { this.docs.set(null); this.form.set(null); this.load(); }
  setGstin(v: string): void { this.gstin.set(v); this.other(); }
  setQuarter(on: boolean): void { if (on !== this.quarter()) { this.quarter.set(on); this.other(); } }
  setMonth(v: string): void { const m = monthOf(v); if (m && m !== this.ym()) { this.ym.set(m); this.other(); } }
  step(by: number): void { if (this.ym()) { this.ym.set(stepMonth(this.ym(), by, this.quarter())); this.other(); } }
  pick(key: string): void { this.chosen.set({ ...this.chosen(), [this.level()]: key }); }
  openSection(id: string): void {
    this.pick(id);
    const l = this.data()?.lines.find(x => x.id === id);
    if (!l || l.isTotal) return;
    if (!l.documents && TYPED_LINES[id]) return this.openAmounts(TYPED_LINES[id]);
    this.section.set(id); this.docs.set(null); this.find.set('');
    this.chosen.set({ ...this.chosen(), docs: '' });
    this.syncUrl(); this.loadDocs();
  }
  up(): void {
    if (!this.section()) return;
    this.section.set(null); this.docs.set(null); this.form.set(null); this.find.set('');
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
    this.router.navigate([t.path], { queryParams: { [t.param]: t.id, back: this.router.serializeUrl(back), backName: 'GSTR-3B' } });
  }
  /** A journal, or a note without items, on its own page. */
  private openJournal(c: Gstr3bCheck): void {
    const path = VOUCHER_PATH[c.voucherTypeId], right = VOUCHER_RIGHT[c.voucherTypeId];
    if (!path || !this.may(right, c.voucherTypeId === 5 ? 'Journal' : 'Notes')) return;
    if (c.locationId !== this.data()?.locationId) { this.toasts.flash(`${c.voucherNo} is of ${c.branchName}: change to that branch at the top, then open it.`, 'error'); return; }
    const back = this.router.createUrlTree([], { relativeTo: this.route, queryParams: this.params() });
    this.router.navigate([path], { queryParams: { open: c.voucherId, back: this.router.serializeUrl(back), backName: 'GSTR-3B' } });
  }
  fix(c: Gstr3bCheck): void {
    if (c.fix === 'ledger' && c.partyLedgerId) { if (this.may('ledgers', 'Ledgers')) this.router.navigate(['/finance/masters/ledgers'], { queryParams: { open: c.partyLedgerId } }); }
    else if (c.fix === 'gstr1') { if (this.may('gstr1', 'GSTR-1')) this.router.navigate(['/finance/gst/gstr1'], { queryParams: { g: this.gstin(), m: this.ym() || null, q: this.quarter() ? 1 : null, v: 'checks' } }); }
    else if (c.fix === 'gstr2b') { if (this.may('gstr2b', 'GSTR-2B Reconciliation')) this.router.navigate(['/finance/gst/gstr2b'], { queryParams: { g: this.gstin(), m: this.ym() || null } }); }
    else if (c.fix === 'journal') this.openJournal(c);
    else if (c.voucherId) this.openDoc(c);
  }
  canFix(c: Gstr3bCheck): boolean { return !!c.fix; }

  // ── the amounts the books do not hold ──

  openAmounts(kind = 1): void {
    const d = this.data();
    if (!d) return;
    if (!this.canType()) { this.toasts.flash('You need Edit on Finance › GSTR-3B to type other amounts.', 'error'); return; }
    this.formError.set('');
    this.form.set(amountForm(d.amounts));
    const first = AMOUNTS.find(a => a.kind === kind) ?? AMOUNTS[0];
    setTimeout(() => (this.host.nativeElement.querySelector(`input[name="${boxName(first.kind, first.taxes[0])}"]`) as HTMLInputElement | null)?.focus());
  }
  setAmount(kind: number, tax: TaxKey, v: string): void { const f = this.form(); if (f) this.form.set({ ...f, [boxName(kind, tax)]: v }); }
  /** The credit the period before left, by this page. */
  takeLeft(): void {
    this.saving.set(true);
    this.api.gstr3bLeft(this.query()).subscribe({
      next: r => {
        this.saving.set(false);
        const f = this.form();
        if (!r.success || !r.data) { this.formError.set(r.message || 'Could not read the month before.'); return; }
        if (f) this.form.set({ ...f, ...Object.fromEntries(TAXES.map(t => [boxName(6, t.key), +r.data![t.key] ? `${+r.data![t.key]}` : ''])) });
        if (!taxOf(r.data)) this.formError.set('Nothing was left by the period before.');
      },
      error: () => { this.saving.set(false); this.formError.set('Could not read the month before.'); },
    });
  }
  saveAmounts(): void {
    const f = this.form(), d = this.data();
    if (!f || !d || this.saving()) return;
    const { amounts, problem } = readAmounts(f);
    this.formError.set(problem);
    if (problem) return;
    this.saving.set(true);
    this.api.saveGstr3bAmounts({ gstin: d.gstin, ym: d.ym, quarter: d.quarter, amounts }).subscribe({
      next: r => {
        this.saving.set(false);
        if (!r.success) { this.formError.set(r.message || 'Could not save.'); return; }
        this.toasts.flash(`The other amounts of ${this.period()} are saved.`, 'success');
        this.form.set(null);
        this.load();
      },
      error: () => { this.saving.set(false); this.formError.set('Could not save. Please try again.'); },
    });
  }

  enter(key = this.cur()): void {
    if (!key) return;
    this.pick(key);
    if (this.level() === 'return') return this.openSection(key);
    if (this.level() === 'checks') { const c = this.data()?.checks[+key]; if (c && this.canFix(c)) this.fix(c); return; }
    const d = this.docs()?.rows.find(x => `${x.voucherId}` === key);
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
    if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'o') return fire(() => { if (!this.form()) this.openAmounts(); });
    if (!e.altKey && !e.ctrlKey && e.key === 'F2') return fire(() => (this.host.nativeElement.querySelector('input[name=month]') as HTMLInputElement | null)?.focus());
    if (this.form()) { if (e.key === 'Escape') fire(() => this.form.set(null)); else if (e.key === 'Enter' && typing) fire(() => this.saveAmounts()); return; }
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

  title(): string { return this.section() ? `GSTR-3B: ${this.sectionName()}` : this.tab() === 'return' ? 'GSTR-3B' : `GSTR-3B: ${this.tabs.find(t => t.id === this.tab())!.name}`; }

  /** What is on the page as a table; the documents of a table all of them, not only the ones loaded. */
  private async table(): Promise<{ heads: { title: string; money?: boolean; number?: boolean }[]; rows: { cells: Cell[]; cls?: string }[] }> {
    const d = this.data()!, T = (title: string) => ({ title }), M = (title: string) => ({ title, money: true });
    const tax = [M('Taxable'), M('IGST'), M('CGST'), M('SGST'), M('Cess')], fig = (f: { taxable: number; igst: number; cgst: number; sgst: number; cess: number }) => [+f.taxable, +f.igst, +f.cgst, +f.sgst, +f.cess];
    switch (this.level()) {
      case 'return': return { heads: [T('Table'), T('What it holds'), ...tax], rows: this.parts().flatMap(p => [{ cls: 'group', cells: [p.name, '', '', '', '', '', ''] as Cell[] },
        ...p.lines.map(l => ({ cls: l.isTotal ? 'bold' : undefined, cells: [l.table, l.name, l.hasValue ? +l.taxable : ' ', ...(l.hasTax ? fig(l).slice(1) : [' ', ' ', ' ', ' '])] as Cell[] }))]) };
      case 'pay': {
        const x = this.extra() > 0, P = d.pay, S = (of: (p: typeof P[0]) => number) => sum(P, of);
        return { heads: [T('Tax'), M('Tax on sales'), M('Reverse charge'), ...(x ? [M('Interest and late fee')] : []), M('Paid by IGST credit'), M('by CGST credit'), M('by SGST credit'), M('by cess credit'), M('To pay in cash'), M('Credit from before'), M('Credit of the period'), M('Credit used'), M('Credit left')],
          rows: [...P.map(p => ({ cells: [p.tax, +p.onSales, +p.reverseCharge, ...(x ? [+p.interest + +p.lateFee] : []), +p.byIgst, +p.byCgst, +p.bySgst, +p.byCess, +p.cash, +p.before, +p.ofMonth, +p.used, +p.left] as Cell[] })),
            { cls: 'total', cells: ['Total', S(p => p.onSales), S(p => p.reverseCharge), ...(x ? [this.extra()] : []), S(p => p.byIgst), S(p => p.byCgst), S(p => p.bySgst), S(p => p.byCess), S(p => p.cash), S(p => p.before), S(p => p.ofMonth), S(p => p.used), S(p => p.left)] }] };
      }
      case 'checks': return { heads: [T(''), T('Document'), T('Branch'), T('Party'), T('What is wrong')], rows: d.checks.map(c => ({ cells: [c.mustCorrect ? 'Correct' : 'Look at', c.voucherNo ?? '', c.branchName ?? '', c.partyName ?? '', c.text] })) };
      default: {
        const r = await firstValueFrom(this.api.gstr3bDocuments({ ...this.query(), section: this.section()!, search: this.find().trim(), all: true }));
        if (!r.success || !r.data) throw new Error(r.message || 'Could not load the documents.');
        return { heads: [T('Date'), T('Number'), T('Branch'), T('Party'), T('GSTIN'), T('Supplier bill'), ...tax],
          rows: [...r.data.rows.map(x => ({ cells: [dmy(x.voucherDate), x.voucherNo, x.branchName, x.partyName ?? '', x.gstin ?? '', x.partyRefNo ?? '', ...fig(x)] })), { cls: 'total', cells: ['Total', '', '', '', '', '', ...fig(r.data.total)] }] };
      }
    }
  }
  onPrint(): void { if (this.canPrint()) this.printer.print(() => this.printDoc()); }
  async printDoc(): Promise<FinancePrintDoc> {
    const t = await this.table(), d = this.data()!;
    const cell = (v: Cell, i: number) => v === ' ' ? ' ' : t.heads[i].money && typeof v !== 'string' ? this.amt(+(v ?? 0)) : typeof v === 'number' ? qty(v) : v ?? '';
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
        key: `gstr3b-${this.level()}`, title: this.title(), filters: [d.gstin, this.branches(), `${dmy(d.from)} to ${dmy(d.to)}`, this.find() ? `"${this.find()}"` : ''].filter(Boolean).join(' · '), companyName: '',
        columns: t.heads.map((h, i) => ({ key: `c${i}`, title: h.title, ...(h.money ? { kind: 'money' as const } : h.number ? { kind: 'number' as const } : {}) })),
        rows: t.rows.map(r => Object.fromEntries(r.cells.map((v, i) => [`c${i}`, v === ' ' || (v === '' && t.heads[i].money) ? null : v]))), fileName: `GSTR3B-${d.gstin}-${d.ym}${d.quarter ? '-quarter' : ''}-${this.section() ?? this.tab()}.xlsx`,
      });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }
}
