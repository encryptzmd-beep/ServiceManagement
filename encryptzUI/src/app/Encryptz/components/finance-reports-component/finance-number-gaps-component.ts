import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { FinanceMe } from '../../Models/FinanceModels';
import { GapSeries, NumberGap, NumberGaps } from '../../Models/NumberGapModels';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { exportExcel } from '../crm-reports-component/crm-export';
import { FinancePrintDoc, FinancePrintService } from '../finance-shell-component/finance-print';
import { dmy } from '../finance-vouchers-component/voucher-rules';
import { TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { VOUCHER_PATH, VOUCHER_RIGHT } from './ledger-report-rules';
import { GAP_BOXES, GAP_PILL, GapBox, findSeries, gapBoxes, gapCount, gapKey, gapName, gapPeriod, gapStatus, gapStatusText, inGapBox, laterOf, missingOf, yearName } from './number-gap-rules';
import { goodsPage } from './stock-summary-rules';

/**
 * Finance › Audit › Voucher Number Gaps (page 58, approved mock docs/mockups/finance-number-gaps.html): the numbers of every voucher
 * series in a year: missing (with a reason a person writes), still to come, cancelled.
 */
@Component({
  selector: 'app-finance-number-gaps',
  standalone: true,
  imports: [NgTemplateOutlet, TransactionToolbarComponent],
  templateUrl: './finance-number-gaps-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-ledger-report-component.scss', '../finance-vouchers-component/finance-voucher-register-component.scss', './finance-stock-summary-component.scss', './finance-batch-expiry-component.scss', './finance-stock-analysis-component.scss', './finance-gross-profit-component.scss', './finance-gstr1-component.scss', './finance-gstr2b-component.scss', './finance-cheque-register-component.scss', './finance-number-gaps-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceNumberGapsComponent {
  private api = inject(FinanceService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);
  private toasts = inject(ToastService);
  private dialogs = inject(DialogService);

  readonly dmy = dmy;
  readonly yearName = yearName;
  readonly keyOf = gapKey;
  readonly name = gapName;
  readonly count = gapCount;
  readonly missing = missingOf;
  readonly later = laterOf;
  readonly pills = GAP_PILL;
  readonly status = gapStatus;
  readonly statusText = gapStatusText;
  /** 03-07-2026 10:42 */
  readonly when = (at: string | null): string => at ? `${dmy(at)} ${at.slice(11, 16)}` : '';

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly refused = signal('');
  readonly me = signal<FinanceMe | null>(null);
  readonly year = signal<number | null>(null);
  readonly type = signal(0);
  readonly branch = signal(0);
  readonly box = signal<GapBox>('all');
  readonly find = signal('');
  readonly opened = signal('');
  readonly data = signal<NumberGaps | null>(null);
  private readonly chosen = signal('');
  private asked = 0;

  readonly canWrite = computed(() => !!this.me()?.numberGaps?.create);
  readonly types = computed(() => [...new Map((this.data()?.rows ?? []).map(s => [s.voucherTypeId, s.typeName])).entries()].map(([id, name]) => ({ id, name })));
  readonly found = computed(() => findSeries((this.data()?.rows ?? []).filter(s => (!this.type() || s.voucherTypeId === this.type()) && (!this.branch() || s.locationId === this.branch())), this.find()));
  readonly boxes = computed(() => gapBoxes(this.found(), this.data()?.year ?? 0));
  readonly rows = computed(() => this.found().filter(s => inGapBox(s, this.box())));
  readonly canPrint = computed(() => !this.busy() && !!this.data());
  readonly cur = computed(() => { const k = this.chosen(), all = this.rows(); return all.some(s => gapKey(s) === k) ? k : all.length ? gapKey(all[0]) : ''; });
  readonly period = (s: GapSeries): string => gapPeriod(s, this.data()?.year ?? 0);
  readonly emptyText = computed(() => {
    const y = yearName(this.data()?.year ?? 0);
    return this.find().trim() ? 'No series for this find.' : !this.data()?.rows.length ? `No voucher has a number in ${y}.` : this.box() === 'missing' ? `No number is missing in ${y}.` : this.box() === 'cancelled' ? `No number was cancelled in ${y}.` : 'No series here.';
  });

  readonly writing = signal<{ series: GapSeries; gap: NumberGap; reason: string } | null>(null);
  readonly formError = signal('');

  constructor() {
    const q = this.route.snapshot.queryParamMap, y = Number(q.get('y')), b = q.get('s') as GapBox | null;
    if (Number.isInteger(y) && y >= 2000 && y <= 2098) this.year.set(y);
    this.type.set(Number(q.get('v')) || 0);
    this.branch.set(Number(q.get('l')) || 0);
    if (b && GAP_BOXES.some(x => x.id === b)) this.box.set(b);
    this.find.set(q.get('q') ?? '');
    this.chosen.set(q.get('at') ?? ''); this.opened.set(q.get('at') ?? '');
    this.init();
  }
  private async init(): Promise<void> {
    const me = await firstValueFrom(this.api.me()).catch(() => null);
    this.me.set(me?.data ?? null);
    this.loading.set(false);
    if (!me?.success || !me.data?.numberGaps?.view) { this.error.set('You do not have View on Finance › Voucher Number Gaps. Ask the owner to tick it in Users & Roles.'); return; }
    this.load();
  }

  load(): void {
    const ask = ++this.asked;
    this.syncUrl();
    this.busy.set(true);
    this.api.numberGaps(this.year()).subscribe({
      next: r => {
        if (ask !== this.asked) return;      // an older answer
        this.busy.set(false);
        if (!r.success || !r.data) { this.data.set(null); this.refused.set(r.message || 'Could not load the numbers.'); return; }
        this.refused.set('');
        this.data.set(r.data);
        // a filter that has nothing here any more
        if (this.branch() && !r.data.branches.some(b => b.locationId === this.branch())) this.branch.set(0);
        if (this.type() && !this.types().some(t => t.id === this.type())) this.type.set(0);
        this.scrollCursor();
      },
      error: () => { if (ask === this.asked) { this.busy.set(false); this.data.set(null); this.refused.set('Could not load the numbers.'); } },
    });
  }
  private params(): Record<string, string | number | null> {
    return { y: this.year(), v: this.type() || null, l: this.branch() || null, s: this.box() === 'all' ? null : this.box(), q: this.find().trim() || null, at: null };
  }
  private syncUrl(): void { this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: this.params() }); }

  setYear(v: string): void { this.year.set(+v); this.load(); }
  setType(v: string): void { this.type.set(+v); this.syncUrl(); }
  setBranch(v: string): void { this.branch.set(+v); this.syncUrl(); }
  setBox(b: GapBox): void { this.box.set(b); this.syncUrl(); }
  setFind(v: string): void { this.find.set(v); }
  onFind(): void { this.focus('.find-box'); }
  toggle(s: GapSeries): void { const k = gapKey(s); this.chosen.set(k); this.opened.set(this.opened() === k ? '' : k); }
  private focus(sel: string): void { setTimeout(() => (this.host.nativeElement.querySelector(sel) as HTMLElement | null)?.focus()); }
  private scrollCursor(): void { setTimeout(() => this.host.nativeElement.querySelector('tr.sel')?.scrollIntoView?.({ block: 'nearest' })); }

  // ── a reason ──

  between(g: NumberGap): string {
    return [g.before ? ` · after ${g.before.voucherNo} of ${dmy(g.before.date)}` : '', g.after ? ` · before ${g.after.voucherNo} of ${dmy(g.after.date)}` : ''].join('');
  }
  write(series: GapSeries, gap: NumberGap): void {
    if (this.busy() || !this.canWrite()) return;
    this.formError.set('');
    this.writing.set({ series, gap, reason: gap.reason ?? '' });
    this.focus('[name=reason]');
  }
  setReason(reason: string): void { const w = this.writing(); if (w) this.writing.set({ ...w, reason }); }
  async save(): Promise<void> {
    const w = this.writing(), d = this.data();
    if (!w || !d || this.busy()) return;
    const reason = w.reason.trim();
    if (!reason) { this.formError.set('Type the reason.'); return; }
    this.busy.set(true); this.formError.set('');
    const r = await firstValueFrom(this.api.numberGapReason({ year: d.year, seriesId: w.series.seriesId, periodKey: w.series.periodKey, stem: w.series.stem, from: w.gap.from, to: w.gap.to, reason })).catch(() => null);
    this.busy.set(false);
    if (!r?.success) { this.formError.set(r?.message || 'Could not save. Please try again.'); return; }
    this.toasts.flash(r.message || 'Reason saved.', 'success');
    this.writing.set(null);
    this.load();
  }
  closeBox(): void { if (!this.busy()) this.writing.set(null); }

  // ── to the vouchers ──

  open(s: GapSeries, v: { voucherId: number; voucherNo: string; withItems: boolean }): void {
    const t = s.voucherTypeId, goods = goodsPage({ voucherTypeId: t, withItems: v.withItems }), path = goods?.path ?? VOUCHER_PATH[t], right = goods?.right ?? VOUCHER_RIGHT[t];
    if (!path) return;
    if (!(this.me() as unknown as Record<string, { view?: boolean } | undefined>)?.[right]?.view) { this.toasts.flash(`You do not have View on the page of ${v.voucherNo}.`, 'error'); return; }
    // a voucher opens in its own branch only
    if (s.locationId !== this.data()?.locationId) { this.toasts.flash(`${v.voucherNo} is of ${s.branchName}: change to that branch at the top, then open it.`, 'error'); return; }
    const back = this.router.serializeUrl(this.router.createUrlTree([], { relativeTo: this.route, queryParams: { ...this.params(), at: gapKey(s) } }));
    this.router.navigate([path], { queryParams: { [goods?.param ?? 'open']: v.voucherId, back, backName: 'Voucher Number Gaps' } });
  }

  // ── keys ──

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (this.loading() || this.error() || this.dialogs.state()) return;
    const t = e.target as HTMLElement | null, typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? ''), inFind = !!t?.classList?.contains('find-box');
    const fire = (run: () => void) => { e.preventDefault(); run(); };
    if (this.writing()) {
      if (e.key === 'Escape') return fire(() => this.closeBox());
      if (e.ctrlKey && e.key.toLowerCase() === 'a') return fire(() => void this.save());
      if (e.altKey || /^F\d+$/.test(e.key)) e.preventDefault();      // the page behind waits
      return;
    }
    if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'e') return fire(() => void this.onExcel());      // before defaultPrevented: the toolbar takes Alt+E
    if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || (typing && !inFind)) return;
    const all = this.rows(), n = all.length, i = all.findIndex(s => gapKey(s) === this.cur()), move = (to: number) => fire(() => { this.chosen.set(gapKey(all[Math.max(0, Math.min(n - 1, to))])); this.scrollCursor(); });
    if (e.key === 'ArrowDown' && n) return move(i + 1);
    if (e.key === 'ArrowUp' && n) return move(i - 1);
    if (e.key === 'Home' && n && !inFind) return move(0);
    if (e.key === 'End' && n && !inFind) return move(n - 1);
    if (e.key === 'Escape' && this.find()) return fire(() => this.setFind(''));
    if (e.key === 'Enter' && n && !t?.closest?.('button, a')) return fire(() => this.toggle(all[i]));
  }

  // ── print and Excel ──

  private readonly heads = ['Voucher type', 'Series', 'Branch', 'First', 'Last', 'Used', 'Cancelled', 'Missing', 'Missing numbers and reason', 'Cancelled numbers'];
  private cells(s: GapSeries): (string | number)[] {
    const gaps = missingOf(s).map(g => gapName(g) + (g.reason ? `: ${g.reason} (${[g.writtenBy, g.writtenAt ? dmy(g.writtenAt) : ''].filter(Boolean).join(', ')})` : ''));
    return [s.typeName, [s.seriesName, this.period(s)].filter(Boolean).join(', '), s.branchName ?? '', s.firstNo ?? '', s.lastNo ?? '', s.used, s.cancelled, s.missing,
      [...gaps, ...laterOf(s).map(g => `${gapName(g)}: still to come`)].join('; '),
      s.cancelledNos.map(c => `${c.voucherNo} (${[c.cancelledBy, c.cancelledAt ? dmy(c.cancelledAt) : '', c.cancelReason].filter(Boolean).join(', ')})`).join('; ')];
  }
  readonly filterText = computed(() => {
    const d = this.data();
    return !d ? '' : [yearName(d.year), this.types().find(t => t.id === this.type())?.name ?? 'all voucher types', (d.branches.length === 1 ? d.branches[0] : d.branches.find(b => b.locationId === this.branch()))?.name ?? 'all branches',
      this.box() === 'all' ? '' : GAP_BOXES.find(b => b.id === this.box())!.name, this.find().trim() ? `"${this.find().trim()}"` : ''].filter(Boolean).join(' · ');
  });
  onPrint(): void { if (this.canPrint()) this.printer.print(this.printDoc()); }
  printDoc(): FinancePrintDoc {
    const rows = this.rows();
    return {
      title: 'Voucher Number Gaps', subtitle: this.filterText(), landscape: true,
      blocks: [{ kind: 'table', columns: this.heads.map((title, i) => ({ title, right: i >= 5 && i <= 7, mono: i === 3 || i === 4 })), rows: rows.length ? rows.map(s => ({ cells: this.cells(s).map(v => typeof v === 'number' ? (v ? gapCount(v) : '') : v) })) : [{ cells: [this.emptyText(), ...this.heads.slice(1).map(() => '')] }] }],
    };
  }
  async onExcel(): Promise<void> {
    if (!this.canPrint()) return;
    try {
      await exportExcel({
        key: 'number-gaps', title: 'Voucher Number Gaps', filters: this.filterText(), companyName: '',
        columns: this.heads.map((title, i) => ({ key: `c${i}`, title })), rows: this.rows().map(s => Object.fromEntries(this.cells(s).map((v, i) => [`c${i}`, v]))),
        fileName: `Number-gaps-${yearName(this.data()!.year)}.xlsx`,
      });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }
}
