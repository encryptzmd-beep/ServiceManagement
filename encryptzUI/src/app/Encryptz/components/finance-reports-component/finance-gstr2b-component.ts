import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { FinanceMe } from '../../Models/FinanceModels';
import { Gstr2b, Gstr2bChoice, Gstr2bImport, Gstr2bPreview, Gstr2bRow } from '../../Models/Gstr2bModels';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { exportExcel } from '../crm-reports-component/crm-export';
import { FinancePrintDoc, FinancePrintService } from '../finance-shell-component/finance-print';
import { dmy } from '../finance-vouchers-component/voucher-rules';
import { TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { smoney } from './gst-register-rules';
import { docTarget, gstOf, monthOf, monthValue } from './gstr1-rules';
import { Gstr2bTab, apart, compareLines, contents, findRows, inTab, monthName, sectionsOf, stepMonth, totalsOf } from './gstr2b-rules';

type Cell = string | number | null;
const PAGE = 200, MOST_BYTES = 20_000_000;

/**
 * Finance › GST & TDS › GSTR-2B Reconciliation (page 55, approved mock docs/mockups/finance-gstr2b.html): the file of the GST portal
 * beside the purchases. Enter compares a row; same bill, accept and not ours are kept when the month is imported again.
 */
@Component({
  selector: 'app-finance-gstr2b',
  standalone: true,
  imports: [TransactionToolbarComponent],
  templateUrl: './finance-gstr2b-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-ledger-report-component.scss', '../finance-vouchers-component/finance-voucher-register-component.scss', './finance-stock-summary-component.scss', './finance-batch-expiry-component.scss', './finance-stock-analysis-component.scss', './finance-gross-profit-component.scss', './finance-gstr1-component.scss', './finance-gstr2b-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceGstr2bComponent {
  private api = inject(FinanceService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);
  private toasts = inject(ToastService);
  private dialogs = inject(DialogService);

  readonly dmy = dmy;
  readonly gst = gstOf;
  readonly money = smoney;
  readonly monthName = monthName;
  readonly monthValue = monthValue;
  readonly contents = contents;
  /** A dash for nothing. */
  readonly amt = (n: number | undefined): string => n && +n ? smoney(n) : '—';

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly refused = signal('');
  readonly me = signal<FinanceMe | null>(null);
  readonly tab = signal<Gstr2bTab>('look');
  readonly gstin = signal<string | null>(null);
  readonly ym = signal(0);
  readonly find = signal('');
  readonly most = signal(PAGE);
  readonly data = signal<Gstr2b | null>(null);
  private readonly chosen = signal('');
  private asked = 0;

  readonly canImport = computed(() => !!this.me()?.gstr2b?.create);
  readonly canEdit = computed(() => !!this.me()?.gstr2b?.edit);
  /** There is something to compare with: this month or a later one is imported. */
  readonly ready = computed(() => { const d = this.data(); return !!d && (!!d.file || d.later); });
  readonly found = computed(() => findRows(this.data()?.rows ?? [], this.find()).filter(r => inTab(r.state, this.tab())));
  readonly sections = computed(() => sectionsOf(this.found(), this.tab(), this.most()));
  readonly totals = computed(() => totalsOf(this.tab() === 'agreed' ? this.found().filter(r => r.state === 5) : this.found()));
  readonly others = computed(() => this.found().some(r => (r.doc && !r.doc.inMonth) || (r.bill && !r.bill.inMonth)));
  readonly apartText = computed(() => { const d = this.data(); return d ? apart(d.inFile, d.inBooks, smoney) : ''; });
  readonly state = computed(() => { const d = this.data(); return d?.gstins.find(g => g.gstin === d.gstin)?.state ?? ''; });
  readonly canPrint = computed(() => !this.busy() && this.ready());
  readonly keys = computed(() => this.sections().flatMap(s => s.rows.map(r => r.key)));
  readonly cur = computed(() => { const k = this.chosen(), all = this.keys(); return all.includes(k) ? k : all[0] ?? ''; });

  // import box: null = closed
  readonly importing = signal<{ preview: Gstr2bPreview | null; body: Gstr2bImport | null; problem: string; over: boolean } | null>(null);
  // compare box
  readonly comparing = signal<Gstr2bRow | null>(null);
  readonly lines = computed(() => { const r = this.comparing(); return r ? compareLines(r, smoney, dmy) : []; });
  readonly reason = signal('');
  readonly formError = signal('');
  readonly choices = signal<Gstr2bChoice[] | null>(null);
  readonly choice = signal(0);

  constructor() {
    const q = this.route.snapshot.queryParamMap, v = q.get('v');
    if (v === 'agreed' || v === 'all') this.tab.set(v);
    this.gstin.set(q.get('g'));
    this.ym.set(Number(q.get('m')) || 0);
    this.find.set(q.get('f') ?? '');
    this.chosen.set(q.get('row') ?? '');
    this.init();
  }
  private async init(): Promise<void> {
    const me = await firstValueFrom(this.api.me()).catch(() => null);
    this.me.set(me?.data ?? null);
    this.loading.set(false);
    if (!me?.success || !me.data?.gstr2b?.view) { this.error.set('You do not have View on Finance › GSTR-2B Reconciliation. Ask the owner to tick it in Users & Roles.'); return; }
    this.load();
  }

  // ── load ──

  load(): void {
    const ask = ++this.asked;
    this.busy.set(true);
    this.api.gstr2b(this.gstin(), this.ym()).subscribe({
      next: r => {
        if (ask !== this.asked) return;      // an older answer
        this.busy.set(false);
        if (!r.success || !r.data) { this.data.set(null); this.refused.set(r.message || 'Could not load the reconciliation.'); return; }
        this.refused.set('');
        this.data.set(r.data);
        this.gstin.set(r.data.gstin);
        this.ym.set(r.data.ym);
        this.syncUrl();
        this.scrollCursor();
      },
      error: () => { if (ask === this.asked) { this.busy.set(false); this.data.set(null); this.refused.set('Could not load the reconciliation.'); } },
    });
  }
  private params(): Record<string, string | number | null> { return { g: this.gstin(), m: this.ym() || null, v: this.tab() === 'look' ? null : this.tab(), f: this.find().trim() || null, row: null }; }
  private syncUrl(): void { this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: this.params() }); }

  setTab(t: Gstr2bTab): void { this.tab.set(t); this.most.set(PAGE); this.syncUrl(); }
  setGstin(v: string): void { this.gstin.set(v); this.ym.set(0); this.data.set(null); this.load(); }
  setMonth(v: string): void { const m = monthOf(v); if (m && m !== this.ym()) { this.ym.set(m); this.most.set(PAGE); this.load(); } }
  step(by: number): void { if (this.ym()) { this.ym.set(stepMonth(this.ym(), by)); this.most.set(PAGE); this.load(); } }
  setFind(v: string): void { this.find.set(v); this.most.set(PAGE); }
  onFind(): void { setTimeout(() => (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus()); }
  pick(key: string): void { this.chosen.set(key); }
  private rowOf(key: string): Gstr2bRow | undefined { return this.data()?.rows.find(r => r.key === key); }
  private scrollCursor(): void { setTimeout(() => this.host.nativeElement.querySelector('tr.sel')?.scrollIntoView?.({ block: 'nearest' })); }

  // ── import ──

  openImport(): void { if (this.canImport() && this.data()) { this.importing.set({ preview: null, body: null, problem: '', over: false }); setTimeout(() => (this.host.nativeElement.querySelector('.fdrop') as HTMLElement | null)?.focus()); } }
  closeImport(): void { if (!this.busy()) this.importing.set(null); }
  dragOver(e: DragEvent, over: boolean): void { e.preventDefault(); const i = this.importing(); if (i && i.over !== over) this.importing.set({ ...i, over }); }
  drop(e: DragEvent): void { e.preventDefault(); this.choose(e.dataTransfer?.files ?? null); }
  async choose(list: ArrayLike<File> | null, input?: HTMLInputElement): Promise<void> {
    const files = Array.from(list ?? []);
    if (input) setTimeout(() => input.value = '');      // the same file can be chosen again
    if (!files.length || !this.importing() || this.busy()) return;
    const show = (x: { preview?: Gstr2bPreview | null; body?: Gstr2bImport | null; problem?: string }) => { if (this.importing()) this.importing.set({ preview: null, body: null, problem: '', over: false, ...x }); };
    if (files.reduce((n, f) => n + f.size, 0) > MOST_BYTES) return show({ problem: 'The file is bigger than 20 MB.' });
    this.busy.set(true);
    try {
      const body: Gstr2bImport = { gstin: this.gstin() ?? '', files: await Promise.all(files.map(async f => ({ name: f.name, content: await f.text() }))) };
      const r = await firstValueFrom(this.api.gstr2bPreview(body));
      show(r.success && r.data ? { preview: r.data, body } : { problem: r.message || 'Could not read the file.' });
    } catch { show({ problem: 'Could not read the file.' }); }
    finally { this.busy.set(false); }
  }
  async saveImport(): Promise<void> {
    const i = this.importing();
    if (!i?.body || this.busy()) return;
    this.busy.set(true);
    const r = await firstValueFrom(this.api.gstr2bImport(i.body)).catch(() => null);
    this.busy.set(false);
    if (!r?.success) { this.importing.set({ ...i, problem: r?.message || 'Could not import the file.' }); return; }
    this.importing.set(null);
    this.toasts.flash(r.message, 'success');
    this.ym.set(r.data ?? this.ym());
    this.tab.set('look'); this.find.set(''); this.most.set(PAGE);
    this.load();
  }

  // ── compare and decide ──

  compare(r: Gstr2bRow): void {
    this.pick(r.key);
    this.reason.set(''); this.formError.set(''); this.choices.set(null); this.choice.set(0);
    this.comparing.set(r);
    if (r.state === 3 && this.canEdit())
      this.api.gstr2bChoices(this.gstin()!, this.ym(), r.doc!.key).subscribe({ next: x => { if (this.comparing()?.key === r.key) this.choices.set(x.data ?? []); }, error: () => this.choices.set([]) });
    setTimeout(() => (this.host.nativeElement.querySelector('.cmpbox [name=reason], .cmpbox .cancel') as HTMLElement | null)?.focus());
  }
  closeCompare(): void { this.comparing.set(null); }
  /** Accept needs a reason: the box asks for it. */
  accept(r: Gstr2bRow): void { this.compare(r); }

  private async save(r: Gstr2bRow, kind: number, said: string, extra: { voucherId?: number; reason?: string } = {}): Promise<void> {
    if (!this.canEdit() || this.busy()) return;
    this.busy.set(true);
    const all = this.keys(), next = all[all.indexOf(r.key) + 1] ?? all[all.indexOf(r.key) - 1] ?? '';
    const a = await firstValueFrom(this.api.gstr2bDecide({ gstin: this.gstin()!, ym: this.ym(), kind, docKey: r.doc?.key ?? null, voucherId: extra.voucherId ?? r.bill?.voucherId ?? null, reason: extra.reason ?? null })).catch(() => null);
    this.busy.set(false);
    if (!a?.success) { const m = a?.message || 'Could not save it.'; if (this.comparing()) this.formError.set(m); else this.toasts.flash(m, 'error'); return; }
    this.comparing.set(null);
    this.chosen.set(next);
    this.toasts.flash(said, 'success');
    this.load();
  }
  sameBill(r: Gstr2bRow): void { void this.save(r, 1, 'Matched: the same bill.'); }
  notSame(r: Gstr2bRow): void { void this.save(r, 2, 'Taken apart: not the same bill.'); }
  matchChosen(r: Gstr2bRow): void { if (this.choice()) void this.save(r, 1, 'Matched: the same bill.', { voucherId: this.choice() }); else this.formError.set('Choose the bill first.'); }
  saveAccept(r: Gstr2bRow): void {
    const why = this.reason().trim();
    if (!why) { this.formError.set('Type the reason.'); (this.host.nativeElement.querySelector('[name=reason]') as HTMLElement | null)?.focus(); return; }
    void this.save(r, 3, 'Accepted.', { reason: why });
  }
  async notOurs(r: Gstr2bRow): Promise<void> {
    if (!this.canEdit()) return;
    const inBox = !!this.comparing();
    if (!inBox && !(await this.dialogs.confirm({ title: `${r.doc!.number}: not ours`, message: `${r.supplier} filed this bill on your GSTIN by mistake? It goes out of the list; ask the supplier to correct it.`, okText: 'Not ours', cancelText: 'Cancel' }))) return;
    void this.save(r, 4, 'Marked as not ours.', { reason: (inBox && this.reason().trim()) || undefined });
  }
  async undo(r: Gstr2bRow): Promise<void> {
    if (!r.decisionId || !this.canEdit() || this.busy()) return;
    this.busy.set(true);
    const a = await firstValueFrom(this.api.gstr2bUndo(this.gstin()!, r.decisionId)).catch(() => null);
    this.busy.set(false);
    if (!a?.success) { this.toasts.flash(a?.message || 'Could not undo it.', 'error'); return; }
    this.comparing.set(null);
    this.toasts.flash('Undone.', 'success');
    this.load();
  }
  /** Who decided what, in words. */
  saidBy(r: Gstr2bRow): string {
    if (!r.decisionId) return '';
    const what = ['', 'Matched by hand', 'Marked as not the same bill', 'Accepted', 'Marked as not ours'][r.decisionKind];
    return `${what} by ${r.byName || '—'}, ${r.decidedAt ? dmy(r.decidedAt) : ''}${r.reason ? ': ' + r.reason : ''}`;
  }

  // ── to the vouchers ──

  private may(right: string, name: string): boolean {
    if ((this.me() as unknown as Record<string, { view?: boolean } | undefined>)?.[right]?.view) return true;
    this.toasts.flash(`You do not have View on Finance › ${name}.`, 'error');
    return false;
  }
  private back(row: string): Record<string, string> {
    return { back: this.router.serializeUrl(this.router.createUrlTree([], { relativeTo: this.route, queryParams: { ...this.params(), row } })), backName: 'GSTR-2B Reconciliation' };
  }
  openBill(r: Gstr2bRow): void {
    const b = r.bill, t = b && docTarget(b);
    if (!b || !t || !this.may(t.right, t.name)) return;
    // a voucher opens in its own branch only
    if (b.locationId !== this.data()?.locationId) { this.toasts.flash(`${b.voucherNo} is of ${b.branchName}: change to that branch at the top, then open it.`, 'error'); return; }
    this.router.navigate([t.path], { queryParams: { [t.param]: t.id, ...this.back(r.key) } });
  }
  /** A new purchase with the supplier, number and date of the document; a credit note is entered from its purchase. */
  enterBill(r: Gstr2bRow): void {
    if (r.doc?.kind === 2) { if (this.may('purchaseReturn', 'Purchase Return')) this.router.navigate(['/finance/vouchers/purchase-return'], { queryParams: { open: 'new', ...this.back(r.key) } }); return; }
    if (!r.doc || !this.may('purchase', 'Purchase')) return;
    if (!r.partyLedgerId) this.toasts.flash(`No supplier in Ledgers has the GSTIN ${r.gstin}: add ${r.supplier} there first.`, 'error');
    this.router.navigate(['/finance/vouchers/purchase'], { queryParams: { open: 'new', party: r.partyLedgerId, ref: r.doc.number, refDate: r.doc.date.slice(0, 10), ...this.back(r.key) } });
  }

  // ── keys ──

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (this.loading() || this.error() || this.dialogs.state()) return;
    const t = e.target as HTMLElement | null, typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? ''), inFind = !!t?.classList?.contains('find-box');
    const fire = (run: () => void) => { e.preventDefault(); run(); };
    if (this.importing() || this.comparing()) {
      if (e.key === 'Escape') return fire(() => this.importing() ? this.closeImport() : this.closeCompare());
      if (e.altKey || e.key === 'F2') e.preventDefault();      // the page behind waits
      return;
    }
    if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'e') return fire(() => this.onExcel());      // before defaultPrevented: the toolbar takes Alt+E
    if (e.defaultPrevented) return;
    if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'i') return fire(() => this.openImport());
    if (!e.altKey && !e.ctrlKey && e.key === 'F2') return fire(() => (this.host.nativeElement.querySelector('[name=period]') as HTMLElement | null)?.focus());
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || (typing && !inFind)) return;
    const all = this.keys(), n = all.length, i = all.indexOf(this.cur()), move = (to: number) => fire(() => { this.pick(all[Math.max(0, Math.min(n - 1, to))]); this.scrollCursor(); });
    if (e.key === 'ArrowDown' && n) return move(i + 1);
    if (e.key === 'ArrowUp' && n) return move(i - 1);
    if (e.key === 'PageDown' && n) return move(i + 15);
    if (e.key === 'PageUp' && n) return move(i - 15);
    if (e.key === 'Home' && n && !inFind) return move(0);
    if (e.key === 'End' && n && !inFind) return move(n - 1);
    if (e.key === 'Enter' && n && !t?.closest?.('button, a')) return fire(() => { const r = this.rowOf(this.cur()); if (r) this.compare(r); });
    if (e.key === 'Escape' && this.find()) return fire(() => this.setFind(''));
  }

  // ── print and Excel ──

  title(): string { return `GSTR-2B Reconciliation: ${{ look: 'To look at', agreed: 'Agreed', all: 'All' }[this.tab()]}`; }
  private table(): { heads: { title: string; money?: boolean }[]; rows: { cells: Cell[]; cls?: string }[] } {
    const T = (title: string) => ({ title }), M = (title: string) => ({ title, money: true }), t = this.totals(), rows: { cells: Cell[]; cls?: string }[] = [];
    for (const s of sectionsOf(this.found(), this.tab())) {
      rows.push({ cls: 'group', cells: [s.name, '', '', '', null, null, '', '', null, null, ''] });
      for (const r of s.rows) rows.push({ cells: [r.supplier, r.gstin ?? '', r.doc?.number ?? '', r.doc ? dmy(r.doc.date) : '', r.doc ? +r.doc.taxable : null, r.doc ? gstOf(r.doc) : null,
        r.bill?.number ?? '', r.bill ? `${r.bill.voucherNo} · ${dmy(r.bill.date ?? r.bill.voucherDate)}` : '', r.bill ? +r.bill.taxable : null, r.bill ? gstOf(r.bill) : null, r.text + (r.reason ? ` (${r.reason})` : '')] });
    }
    if (rows.length) rows.push({ cls: 'total', cells: [this.tab() === 'agreed' ? 'Total agreed' : 'Total', '', '', '', t.doc.taxable, gstOf(t.doc), '', '', t.bill.taxable, gstOf(t.bill), ''] });
    return { heads: [T('Supplier'), T('GSTIN'), T('GSTR-2B number'), T('Date'), M('Taxable'), M('GST'), T('Books number'), T('Voucher'), M('Books taxable'), M('Books GST'), T('What to see')], rows };
  }
  private shown(): string { return this.find().trim() ? `"${this.find().trim()}"` : ''; }
  private fileText(): string { const f = this.data()?.file; return f ? `${f.generatedOn ? dmy(f.generatedOn) + ', ' : ''}${f.documents} document${f.documents === 1 ? '' : 's'}` : 'Not imported'; }
  onPrint(): void { if (this.canPrint()) this.printer.print(() => this.printDoc()); }
  async printDoc(): Promise<FinancePrintDoc> {
    const t = this.table(), d = this.data()!;
    return {
      title: this.title(), subtitle: `${monthName(d.ym)} · ${d.gstin}`, landscape: true,
      blocks: [{ kind: 'fields', fields: [['GSTIN', d.gstin], ['Month', monthName(d.ym)], ['GSTR-2B', this.fileText()], ['GST in GSTR-2B', smoney(gstOf(d.inFile))], ['GST in the books', smoney(gstOf(d.inBooks))], ...(this.shown() ? [['Shown', this.shown()] as [string, string]] : [])] },
        { kind: 'table', columns: t.heads.map(h => ({ title: h.title, right: !!h.money })), rows: t.rows.map(r => ({ cls: r.cls, cells: r.cells.map(v => v === null ? '' : typeof v === 'number' ? this.amt(v) : v) })) }],
    };
  }
  async onExcel(): Promise<void> {
    if (!this.canPrint()) return;
    try {
      const t = this.table(), d = this.data()!;
      await exportExcel({
        key: 'gstr2b', title: this.title(), filters: [d.gstin, monthName(d.ym), this.shown()].filter(Boolean).join(' · '), companyName: '',
        columns: t.heads.map((h, i) => ({ key: `c${i}`, title: h.title, ...(h.money ? { kind: 'money' as const } : {}) })),
        rows: t.rows.map(r => Object.fromEntries(r.cells.map((v, i) => [`c${i}`, v]))), fileName: `GSTR-2B-${this.tab()}-${d.gstin}-${d.ym}.xlsx`,
      });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }
}
