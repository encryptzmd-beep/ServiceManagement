import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { FinanceMe } from '../../Models/FinanceModels';
import { GstFiledChange, GstFiledPeriod, GstFiledYear } from '../../Models/GstFiledModels';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { exportExcel } from '../crm-reports-component/crm-export';
import { isoDate } from '../finance-audit-trail-component/finance-audit-trail-component';
import { FinancePrintDoc, FinancePrintService } from '../finance-shell-component/finance-print';
import { dmy } from '../finance-vouchers-component/voucher-rules';
import { monthName } from '../finance-vouchers-component/voucher-register-rules';
import { TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { Cell, ChangeFilter, FILTERS, FiledTab, cellOf, firstOpen, fyName, markPeriod, reportMonths, returnName, returnsOf, rowKey, shown, totals, whatName } from './gst-filed-rules';
import { GstMarkFiledComponent } from './gst-mark-filed-component';
import { smoney } from './gst-register-rules';
import { docTarget, periodName } from './gstr1-rules';

/**
 * Finance › GST & TDS › Filed Returns (page 53, approved mock docs/mockups/finance-gst-filed.html): which GSTR-1 and GSTR-3B were filed,
 * and what was changed in the books after that, to be reported in a later return. Nothing is sent to the portal.
 */
@Component({
  selector: 'app-finance-gst-filed',
  standalone: true,
  imports: [TransactionToolbarComponent, GstMarkFiledComponent],
  templateUrl: './finance-gst-filed-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-ledger-report-component.scss', '../finance-vouchers-component/finance-voucher-register-component.scss', './finance-stock-summary-component.scss', './finance-batch-expiry-component.scss', './finance-stock-analysis-component.scss', './finance-gross-profit-component.scss', './finance-gstr1-component.scss', './finance-gst-filed-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceGstFiledComponent {
  private api = inject(FinanceService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);
  private toasts = inject(ToastService);
  private dialogs = inject(DialogService);

  readonly filters = FILTERS;
  readonly dmy = dmy;
  readonly money = smoney;
  readonly fyName = fyName;
  readonly whatName = whatName;
  readonly returnsOf = returnsOf;
  readonly rowKey = rowKey;
  readonly markPeriod = markPeriod;
  readonly monthName = monthName;
  readonly periodOf = (p: GstFiledPeriod): string => periodName(p.ym, this.data()?.quarter ?? false);
  readonly today = isoDate(new Date());

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly refused = signal('');
  readonly me = signal<FinanceMe | null>(null);
  readonly tab = signal<FiledTab>('returns');
  readonly filter = signal<ChangeFilter>('open');
  readonly gstin = signal<string | null>(null);
  readonly fy = signal(0);
  /** null = as the last filed return was: by month or by quarter. */
  readonly quarter = signal<boolean | null>(null);
  readonly find = signal('');
  readonly data = signal<GstFiledYear | null>(null);
  readonly marking = signal<{ ym: number; type: number } | null>(null);
  readonly reporting = signal<{ change: GstFiledChange; ym: number; note: string } | null>(null);
  readonly formError = signal('');
  private readonly chosen = signal<Partial<Record<FiledTab, string>>>({});
  /** The document the page was left with, to stand on it again. */
  private back = 0;
  private asked = 0;

  readonly canEdit = computed(() => !!this.me()?.gstFiled?.edit);
  readonly branches = computed(() => this.data()?.gstins.find(g => g.gstin === this.data()!.gstin)?.branches.join(', ') ?? '');
  readonly rows = computed(() => (this.data()?.periods ?? []).map(p => ({ p, cells: [cellOf(p, 1, this.today), cellOf(p, 3, this.today)] })));
  readonly list = computed(() => {
    const f = this.find().trim().toLowerCase(), all = shown(this.data(), this.filter());
    return f ? all.filter(c => [c.voucherNo, c.partyName, c.branchName, c.text].some(x => (x ?? '').toLowerCase().includes(f))) : all;
  });
  readonly sums = computed(() => totals(this.list()));
  readonly keys = computed<string[]>(() => this.tab() === 'returns' ? this.rows().flatMap(r => r.cells.map(c => `${r.p.ym}-${c.type}`)) : this.list().map(rowKey));
  readonly cur = computed(() => { const k = this.chosen()[this.tab()] ?? '', all = this.keys(); return all.includes(k) ? k : all[0] ?? ''; });
  readonly canPrint = computed(() => !this.busy() && !!this.data());
  readonly months = computed(() => { const r = this.reporting(); return r ? reportMonths(r.change, this.today) : []; });

  constructor() {
    const q = this.route.snapshot.queryParamMap, s = q.get('s') as ChangeFilter | null;
    if (q.get('v') === 'changes') this.tab.set('changes');
    if (s && FILTERS.some(f => f.id === s)) this.filter.set(s);
    this.gstin.set(q.get('g'));
    this.fy.set(Number(q.get('fy')) || 0);
    if (q.get('q')) this.quarter.set(q.get('q') === '1');
    this.back = Number(q.get('row')) || 0;
    this.chosen.set({ returns: q.get('c') ?? '' });
    this.init();
  }

  private async init(): Promise<void> {
    const me = await firstValueFrom(this.api.me()).catch(() => null);
    this.me.set(me?.data ?? null);
    this.loading.set(false);
    if (!me?.success || !me.data?.gstFiled?.view) {
      this.error.set('You do not have View on Finance › Filed Returns. Ask the owner to tick it in Users & Roles.');
      return;
    }
    this.load();
  }

  load(): void {
    const ask = ++this.asked;
    this.syncUrl();
    this.busy.set(true);
    this.api.gstFiled({ gstin: this.gstin(), fy: this.fy() || null, quarter: this.quarter() }).subscribe({
      next: r => {
        if (ask !== this.asked) return;      // an older answer
        this.busy.set(false);
        if (!r.success || !r.data) { this.data.set(null); this.refused.set(r.message || 'Could not load the returns.'); return; }
        this.refused.set('');
        this.data.set(r.data);
        this.gstin.set(r.data.gstin); this.fy.set(r.data.fy); this.quarter.set(r.data.quarter);
        const left = this.back ? this.list().find(c => c.voucherId === this.back) : null;
        this.back = 0;
        if (left) this.chosen.set({ ...this.chosen(), changes: rowKey(left) });
        this.syncUrl();
        this.scrollCursor();
      },
      error: () => { if (ask === this.asked) { this.busy.set(false); this.data.set(null); this.refused.set('Could not load the returns.'); } },
    });
  }
  private params(): Record<string, string | number | null> {
    const ch = this.tab() === 'changes';
    return { g: this.gstin(), fy: this.fy() || null, q: this.quarter() === null ? null : this.quarter() ? 1 : 0, v: ch ? 'changes' : null, s: ch && this.filter() !== 'open' ? this.filter() : null, c: ch ? null : this.chosen().returns || null, row: null };
  }
  private syncUrl(): void { this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: this.params() }); }

  setTab(t: FiledTab): void { this.tab.set(t); this.find.set(''); this.closeForms(); this.syncUrl(); this.scrollCursor(); }
  setFilter(f: ChangeFilter): void { this.filter.set(f); this.syncUrl(); }
  setGstin(v: string): void { this.gstin.set(v); this.quarter.set(null); this.load(); }
  setQuarter(on: boolean): void { if (on !== this.quarter()) { this.quarter.set(on); this.load(); } }
  stepFy(by: number): void { if (this.fy()) { this.fy.set(this.fy() + by); this.load(); } }
  readonly lastFy = computed(() => { const [y, m] = this.today.split('-').map(Number); return m >= 4 ? y : y - 1; });
  pick(key: string): void { this.chosen.set({ ...this.chosen(), [this.tab()]: key }); }
  onFind(): void { if (this.tab() !== 'changes') this.setTab('changes'); setTimeout(() => (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus()); }
  private closeForms(): void { this.marking.set(null); this.reporting.set(null); }

  // ── a return ──

  private may(right: string, name: string): boolean {
    if ((this.me() as unknown as Record<string, { view?: boolean } | undefined>)?.[right]?.view) return true;
    this.toasts.flash(`You do not have View on Finance › ${name}.`, 'error');
    return false;
  }
  private mayEdit(): boolean {
    if (this.canEdit()) return true;
    this.toasts.flash('You need Edit on Finance › Filed Returns for this.', 'error');
    return false;
  }
  openReturn(ym: number, type: number): void {
    this.pick(`${ym}-${type}`);
    if (!this.may(type === 1 ? 'gstr1' : 'gstr3b', returnName(type))) return;
    this.syncUrl();
    this.router.navigate([type === 1 ? '/finance/gst/gstr1' : '/finance/gst/gstr3b'], { queryParams: { g: this.gstin(), m: ym, q: this.data()?.quarter ? 1 : null } });
  }
  mark(ym: number, type: number): void {
    this.pick(`${ym}-${type}`);
    if (this.mayEdit()) this.marking.set({ ym, type });
  }
  marked(): void { this.closeForms(); this.load(); }
  async undo(c: Cell): Promise<void> {
    if (!c.mark || !this.mayEdit()) return;
    const n = c.mark.changes, reason = await this.dialogs.prompt({ title: `Undo: ${returnName(c.type)} of ${markPeriod(c.mark)}`, kind: 'warning', okText: 'Undo', label: 'Reason', required: true, maxLength: 300,
      message: `The return will not be marked as filed any more, and the figures kept with it are not used.${n ? ` The ${n} change${n === 1 ? '' : 's'} since will not be listed.` : ''} The Audit Trail keeps the reason.` });
    if (!reason) return;
    this.busy.set(true);
    this.api.undoGstFiled({ gstin: this.gstin()!, filedId: c.mark.filedId, reason }).subscribe(this.after('Could not undo.'));
  }
  private after(problem: string) {
    return {
      next: (r: { success: boolean; message?: string }) => {
        this.busy.set(false);
        if (!r.success) { this.toasts.flash(r.message || problem, 'error'); return; }
        this.toasts.flash(r.message || 'Saved.', 'success');
        this.closeForms();
        this.load();
      },
      error: () => { this.busy.set(false); this.toasts.flash(problem, 'error'); },
    };
  }

  // ── a change ──

  openDoc(c: GstFiledChange): void {
    this.pick(rowKey(c));
    const t = docTarget(c);
    if (!t || !this.may(t.right, t.name)) return;
    // a voucher opens in its own branch only
    if (c.locationId !== this.data()?.locationId) { this.toasts.flash(`${c.voucherNo} is of ${c.branchName}: change to that branch at the top, then open it.`, 'error'); return; }
    const back = this.router.createUrlTree([], { relativeTo: this.route, queryParams: { ...this.params(), row: c.voucherId } });
    this.router.navigate([t.path], { queryParams: { [t.param]: t.id, back: this.router.serializeUrl(back), backName: 'Filed Returns' } });
  }
  report(c: GstFiledChange): void {
    this.pick(rowKey(c));
    if (!this.mayEdit()) return;
    this.formError.set('');
    this.reporting.set({ change: c, ym: firstOpen(c, this.data()!.periods, this.today), note: '' });
    setTimeout(() => (this.host.nativeElement.querySelector('select[name=reportedYm]') as HTMLSelectElement | null)?.focus());
  }
  setReport(x: Partial<{ ym: number; note: string }>): void { const r = this.reporting(); if (r) this.reporting.set({ ...r, ...x }); }
  saveReport(): void {
    const r = this.reporting();
    if (!r || this.busy()) return;
    this.busy.set(true);
    const a = this.after('Could not save.');
    this.api.reportGstChange({ gstin: this.gstin()!, key: r.change.key, reportedYm: r.ym, note: r.note.trim() }).subscribe({ ...a, next: x => { if (x.success) a.next(x); else { this.busy.set(false); this.formError.set(x.message || 'Could not save.'); } } });
  }
  async undoReport(c: GstFiledChange): Promise<void> {
    if (!this.mayEdit() || !(await this.dialogs.confirm({ title: `${c.voucherNo}: to report again`, message: `It was reported in ${monthName(c.reportedYm!)}. List it under To report again?`, okText: 'Undo', cancelText: 'Cancel' }))) return;
    this.busy.set(true);
    this.api.undoGstChange({ gstin: this.gstin()!, key: c.key }).subscribe(this.after('Could not undo.'));
  }

  enter(key = this.cur()): void {
    if (!key) return;
    if (this.tab() === 'returns') { const [ym, type] = key.split('-').map(Number); this.openReturn(ym, type); return; }
    const c = this.list().find(x => rowKey(x) === key);
    if (c) this.openDoc(c);
  }
  private scrollCursor(): void { setTimeout(() => this.host.nativeElement.querySelector('.cs, tr.sel')?.scrollIntoView?.({ block: 'nearest' })); }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (this.loading() || this.error() || this.dialogs.state()) return;
    const t = e.target as HTMLElement | null, typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? ''), inFind = !!t?.classList?.contains('find-box');
    const fire = (run: () => void) => { e.preventDefault(); run(); };
    // before defaultPrevented: the toolbar takes Alt+E even when there is nothing to edit
    if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'e') return fire(() => this.onExcel());
    if (e.defaultPrevented) return;
    if (this.reporting()) { if (e.key === 'Escape') fire(() => this.reporting.set(null)); else if (e.key === 'Enter' && typing) fire(() => this.saveReport()); return; }
    if (this.marking()) { if (e.key === 'Escape') fire(() => this.marking.set(null)); return; }
    if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'm') return fire(() => this.markCurrent());
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || (typing && !inFind)) return;
    const all = this.keys(), n = all.length, i = all.indexOf(this.cur()), returns = this.tab() === 'returns', by = returns ? 2 : 1;
    const move = (to: number) => fire(() => { if (to >= 0 && to < n) this.pick(all[to]); this.scrollCursor(); });
    if (e.key === 'ArrowDown' && n) return move(i + by);
    if (e.key === 'ArrowUp' && n) return move(i - by);
    if (returns && e.key === 'ArrowRight' && n) return move(i % 2 ? i : i + 1);
    if (returns && e.key === 'ArrowLeft' && n) return move(i % 2 ? i - 1 : i);
    if (e.key === 'Home' && n && !inFind) return move(0);
    if (e.key === 'End' && n && !inFind) return move(n - 1);
    if (e.key === 'Enter' && n && !t?.closest?.('button, a')) return fire(() => this.enter());
    if (e.key === 'Escape' && this.find()) return fire(() => this.find.set(''));
  }
  private markCurrent(): void {
    if (this.tab() !== 'returns') return;
    const [ym, type] = this.cur().split('-').map(Number), c = this.rows().find(r => r.p.ym === ym)?.cells.find(x => x.type === type);
    if (c?.state === 'open') this.mark(ym, type);
    else if (c) this.toasts.flash(c.state === 'soon' ? 'The period is not over yet.' : `${returnName(type)} is marked as filed already.`, 'error');
  }

  // ── files and print ──

  title(): string { return this.tab() === 'returns' ? 'Filed GST Returns' : 'Changes after filing'; }
  private table(): { heads: { title: string; money?: boolean }[]; rows: { cells: (string | number)[]; cls?: string }[] } {
    const T = (title: string) => ({ title }), M = (title: string) => ({ title, money: true });
    if (this.tab() === 'returns') return {
      heads: [T('Period'), T('Return'), T('Filed'), T('ARN'), T('By'), M('Taxable'), M('Tax on sales'), M('Credit'), M('Paid in cash'), T('Changes since')],
      rows: this.rows().flatMap(r => r.cells.map(c => { const m = c.state === 'filed' ? c.mark : null; return { cells: [this.periodOf(r.p), returnName(c.type), c.state === 'open' ? `Not filed, ${c.under}` : c.text, m?.arn ?? '', m?.markedByName ?? '', m ? +m.taxable : '', m ? +m.tax : '', m?.credit != null ? +m.credit : '', m?.cash != null ? +m.cash : '', m?.changes || ''] }; })),
    };
    return {
      heads: [T('Document'), T('Date'), T('Branch'), T('Return'), T('Party'), T('What changed'), M('Taxable'), M('GST'), T('By'), T('Where it goes')],
      rows: [...this.list().map(c => ({ cells: [c.voucherNo, dmy(c.voucherDate), c.branchName ?? '', `${returnsOf(c)}, ${markPeriod(c)}`, c.partyName ?? '', `${whatName(c)}. ${c.text}`, +c.taxable, +c.tax, c.byName ?? '', c.reportedYm ? `Reported in ${monthName(c.reportedYm)}${c.note ? ': ' + c.note : ''}` : c.goes] })),
        ...this.sums().map(s => ({ cls: 'total', cells: [`Total ${s.name.toLowerCase()}`, '', '', '', '', '', s.taxable, s.tax, '', ''] }))],
    };
  }
  onPrint(): void { if (this.canPrint()) this.printer.print(() => this.printDoc()); }
  async printDoc(): Promise<FinancePrintDoc> {
    const t = this.table(), d = this.data()!;
    return {
      title: this.title(), subtitle: `${fyName(d.fy)} · ${d.gstin}`, landscape: true,
      blocks: [{ kind: 'fields', fields: [['GSTIN', d.gstin], ['Branches', this.branches()], ...(this.tab() === 'changes' ? [['Shown', `${FILTERS.find(f => f.id === this.filter())!.name}${this.find() ? `, "${this.find()}"` : ''}`] as [string, string], ['Usual last day to report', dmy(d.lastDay)] as [string, string]] : [])] },
        { kind: 'table', columns: t.heads.map(h => ({ title: h.title, right: !!h.money })), rows: t.rows.map(r => ({ cls: r.cls, cells: r.cells.map((v, i) => t.heads[i].money && typeof v === 'number' ? smoney(v) : v === '' ? ' ' : `${v}`) })) }],
    };
  }
  async onExcel(): Promise<void> {
    if (!this.canPrint()) return;
    try {
      const t = this.table(), d = this.data()!;
      await exportExcel({
        key: `gst-filed-${this.tab()}`, title: this.title(), filters: [d.gstin, this.branches(), fyName(d.fy), this.tab() === 'changes' ? FILTERS.find(f => f.id === this.filter())!.name : '', this.find() ? `"${this.find()}"` : ''].filter(Boolean).join(' · '), companyName: '',
        columns: t.heads.map((h, i) => ({ key: `c${i}`, title: h.title, ...(h.money ? { kind: 'money' as const } : {}) })),
        rows: t.rows.map(r => Object.fromEntries(r.cells.map((v, i) => [`c${i}`, v === '' && t.heads[i].money ? null : v]))), fileName: `GST-${this.tab() === 'returns' ? 'filed' : 'changes'}-${d.gstin}-${fyName(d.fy).replace(' ', '')}.xlsx`,
      });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }
}
