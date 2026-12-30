import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { FinanceMe } from '../../Models/FinanceModels';
import { ProjectFigures, ProjectStatement, ProjectStatementList, ProjectStatementQuery, ProjectStatementVoucher } from '../../Models/ProjectStatementModels';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { exportExcel } from '../crm-reports-component/crm-export';
import { FinancePrintDoc, FinancePrintService, PrintColumn, PrintRow } from '../finance-shell-component/finance-print';
import { monthName } from '../finance-vouchers-component/voucher-register-rules';
import { dmy, periodRange } from '../finance-vouchers-component/voucher-rules';
import { TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { countText, leftOutText, marginText } from './gross-profit-rules';
import { smoney } from './gst-register-rules';
import { VOUCHER_PATH, VOUCHER_RIGHT } from './ledger-report-rules';
import {
  CentreLine, MAX_COMPARE, NOT_FOR_PROJECT, ON_CENTRE, PROJECT_SHOWS, ProjectLine, ProjectShow, SECTIONS, STATEMENT_PERIODS, STATEMENT_TABS, StatementLine, StatementPeriod, StatementTab, centreLines, costOf, idsOf,
  projectLines, sectionAmount, shareText, statementLines, statementTotal, sumFigures,
} from './project-statement-rules';
import { goodsPage, qty, round2 } from './stock-summary-rules';

/** The statement that is open: a project (0 = not for a project), a cost centre, or what is on a cost centre itself (both). */
interface Subject { project: number | null; centre: number | null; }
type Level = StatementTab | 'one' | 'vouchers';

/**
 * Finance › Reports › Project Statement (page 50, approved mock docs/mockups/finance-project-statement.html): what each project
 * and cost centre earned and what it cost. Enter goes deeper (statement, vouchers of a line, the voucher), Esc comes back to the
 * same row; Space ticks projects to compare, or opens a cost centre.
 */
@Component({
  selector: 'app-finance-project-statement',
  standalone: true,
  imports: [TransactionToolbarComponent],
  templateUrl: './finance-project-statement-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-ledger-report-component.scss', '../finance-vouchers-component/finance-voucher-register-component.scss', './finance-stock-summary-component.scss', './finance-batch-expiry-component.scss', './finance-stock-analysis-component.scss', './finance-gross-profit-component.scss', './finance-project-statement-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceProjectStatementComponent {
  private api = inject(FinanceService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);
  private toasts = inject(ToastService);

  readonly tabs = STATEMENT_TABS;
  readonly periods = STATEMENT_PERIODS;
  readonly shows = PROJECT_SHOWS;
  readonly sections = SECTIONS;
  readonly maxCompare = MAX_COMPARE;
  readonly dmy = dmy;
  readonly qty = qty;
  readonly margin = marginText;
  readonly share = shareText;
  readonly month = monthName;
  readonly count = countText;
  readonly cost = costOf;
  readonly at = sectionAmount;
  readonly money = smoney;
  /** A dash for nothing. */
  readonly amt = (n: number): string => +n ? smoney(n) : '—';

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly me = signal<FinanceMe | null>(null);
  readonly tab = signal<StatementTab>('project');
  readonly one = signal<Subject | null>(null);
  readonly line = signal<{ key: string; name: string } | null>(null);
  readonly picked = signal<number[]>([]);
  /** The lists begin with the year, a statement with the whole project. */
  readonly listPeriod = signal<StatementPeriod>('fy');
  readonly onePeriod = signal<StatementPeriod>('whole');
  readonly range = signal<{ from: string; to: string }>({ from: '', to: '' });
  readonly show = signal<ProjectShow>('all');
  readonly find = signal('');
  readonly filters = signal(false);
  readonly opened = signal<ReadonlySet<number>>(new Set());
  readonly list = signal<ProjectStatementList | null>(null);
  readonly statement = signal<ProjectStatement | null>(null);
  readonly vouchers = signal<ProjectStatementVoucher[] | null>(null);
  /** The row chosen on each level, by its key: back finds it again. */
  private readonly chosen = signal<Partial<Record<Level, string>>>({});
  private asked = 0;

  readonly level = computed<Level>(() => this.line() ? 'vouchers' : this.one() ? 'one' : this.tab());
  /** A statement: of one project or cost centre, or side by side. */
  readonly inStatement = computed(() => !!this.one() || this.tab() === 'compare');
  readonly period = computed(() => this.inStatement() ? this.onePeriod() : this.listPeriod());
  readonly data = computed(() => this.inStatement() ? this.statement() : this.list());
  readonly projects = computed(() => { const d = this.list(); return d ? projectLines(d, this.show(), this.find()) : []; });
  readonly centres = computed(() => { const d = this.list(); return d ? centreLines(d, this.find()) : []; });
  readonly centreOpen = (c: CentreLine): boolean => this.opened().has(c.id) || (!!this.find().trim() && !c.name.toLowerCase().includes(this.find().trim().toLowerCase()));
  readonly lines = computed(() => { const d = this.statement(); return d ? statementLines(d.lines, this.one() ? null : this.picked(), this.find()) : []; });
  readonly linesOf = (section: number): StatementLine[] => this.lines().filter(l => l.section === section);
  readonly total = computed<ProjectFigures>(() => this.inStatement() ? statementTotal(this.statement()?.lines ?? [], null) : sumFigures(this.tab() === 'project' ? this.projects() : this.centres()));
  /** What the cards show: every row, not only the found ones. */
  readonly all = computed<ProjectFigures>(() => this.inStatement() ? this.total() : sumFigures(this.list()?.rows ?? []));
  readonly columns = computed(() => this.picked().map(id => ({ id, name: this.projectName(id), total: statementTotal(this.statement()?.lines ?? [], id) })));
  readonly toAdd = computed(() => (this.statement() ?? this.list())?.projects.filter(p => !this.picked().includes(p.finProjectId)) ?? []);
  readonly found = computed(() => { const f = this.find().trim().toLowerCase(); return (this.vouchers() ?? []).filter(v => !f || [v.voucherNo, v.typeName, v.partyName, v.narration].some(x => (x ?? '').toLowerCase().includes(f))); });
  readonly voucherSum = computed(() => ({ amount: round2(this.found().reduce((t, v) => t + +v.amount, 0)), qty: this.found().reduce((t, v) => t + +v.qty, 0) }));
  readonly lineRow = computed(() => { const k = this.line()?.key, d = this.statement(); return d && k ? d.lines.find(l => `${l.section}-${l.kind}-${l.refId}` === k) : undefined; });
  readonly subjectName = computed(() => {
    const s = this.one(), d = this.statement() ?? this.list();
    if (!s) return '';
    const cc = d?.costCentres.find(c => c.costCentreId === s.centre)?.name ?? '';
    return s.project === null ? cc : s.project ? this.projectName(s.project) : s.centre ? `${ON_CENTRE}: ${cc}` : NOT_FOR_PROJECT;
  });
  readonly project = computed(() => { const id = this.one()?.project; return id ? this.statement()?.projects.find(p => p.finProjectId === id) ?? null : null; });
  readonly projectCentre = computed(() => this.statement()?.costCentres.find(c => c.costCentreId === this.project()?.costCentreId)?.name ?? '');
  readonly bills = computed(() => this.statement()?.bills.find(b => b.finProjectId === this.one()?.project) ?? null);
  readonly note = computed(() => leftOutText(this.data()?.leftOut ?? []));

  /** The rows of the level, top to bottom, by key. */
  readonly keys = computed<string[]>(() => {
    switch (this.level()) {
      case 'project': return this.projects().map(p => `${p.id}`);
      case 'centre': return this.centres().flatMap(c => [`${c.id}`, ...(this.centreOpen(c) ? c.children.map(p => `${c.id}/${p.id}`) : [])]);
      case 'vouchers': return this.found().map(v => `${v.voucherId ?? 0}`);
      default: return this.lines().map(l => l.key);
    }
  });
  readonly cur = computed(() => { const k = this.chosen()[this.level()] ?? '', all = this.keys(); return all.includes(k) ? k : all[0] ?? ''; });

  constructor() {
    const q = this.route.snapshot.queryParamMap, num = (k: string) => q.get(k) === null ? null : Number(q.get(k)) || 0;
    const period = (k: string, sig: typeof this.listPeriod) => { const v = q.get(k) as StatementPeriod | null; if (v && this.periods.some(p => p.id === v)) sig.set(v); };
    const v = q.get('v') as StatementTab | null, s = q.get('s') as ProjectShow | null;
    if (v && this.tabs.some(t => t.id === v)) this.tab.set(v);
    if (s && this.shows.some(x => x.id === s)) this.show.set(s);
    period('p', this.listPeriod); period('sp', this.onePeriod);
    this.range.set({ from: q.get('from') ?? '', to: q.get('to') ?? '' });
    if (!(this.range().from && this.range().to)) { if (this.listPeriod() === 'range') this.listPeriod.set('fy'); if (this.onePeriod() === 'range') this.onePeriod.set('whole'); }
    this.picked.set(idsOf(q.get('with')));
    if (this.tab() !== 'compare' && (num('proj') !== null || num('cc'))) this.one.set({ project: num('proj'), centre: num('cc') || null });
    if (q.get('line') && this.inStatement()) this.line.set({ key: q.get('line')!, name: '' });
    this.opened.set(new Set((q.get('o') ?? '').split(',').map(Number).filter(Boolean)));
    this.chosen.set({ [this.tab()]: q.get('r') ?? '', one: this.line()?.key ?? q.get('l') ?? '', ...(this.tab() === 'compare' ? { compare: this.line()?.key ?? '' } : {}), vouchers: q.get('row') ?? '' });
    this.init();
  }

  private async init(): Promise<void> {
    const me = await firstValueFrom(this.api.me()).catch(() => null);
    this.me.set(me?.data ?? null);
    this.loading.set(false);
    if (!me?.success || !me.data?.projectStatement?.view) {
      this.error.set('You do not have View on Finance › Project Statement. Ask the owner to tick it in Users & Roles.');
      return;
    }
    this.load();
  }

  // ── load ──

  private dates(): ProjectStatementQuery {
    const p = this.period();
    return p === 'whole' ? { whole: true } : periodRange(p, new Date(), this.range());
  }
  private subject(): ProjectStatementQuery {
    const s = this.one();
    return s ? { ...(s.project !== null ? { projects: `${s.project}` } : {}), ...(s.centre ? { costCentreId: s.centre } : {}) } : { projects: this.picked().join(',') };
  }
  load(): void {
    const ask = ++this.asked, fail = (m?: string) => { this.busy.set(false); this.toasts.flash(m || 'Could not load the statement.', 'error'); };
    this.syncUrl();
    this.vouchers.set(null);
    if (this.inStatement() && (this.one() || this.picked().length)) {
      this.busy.set(true);
      this.api.projectStatementLines({ ...this.dates(), ...this.subject() }).subscribe({
        next: r => {
          if (ask !== this.asked) return;      // an older answer
          if (!r.success || !r.data) { this.statement.set(null); fail(r.message); return; }
          this.busy.set(false);
          this.statement.set(r.data);
          const l = this.line();
          if (l) { this.line.set({ key: l.key, name: this.lines().find(x => x.key === l.key)?.name ?? l.name }); this.loadVouchers(); }
          this.scrollCursor();
        },
        error: () => { if (ask === this.asked) { this.statement.set(null); fail(); } },
      });
      return;
    }
    // the lists; Compare with nothing chosen only needs the names of the projects
    this.busy.set(true);
    this.api.projectStatement(this.dates()).subscribe({
      next: r => {
        if (ask !== this.asked) return;
        if (!r.success || !r.data) { this.list.set(null); fail(r.message); return; }
        this.busy.set(false);
        this.list.set(r.data);
        this.scrollCursor();
      },
      error: () => { if (ask === this.asked) { this.list.set(null); fail(); } },
    });
  }
  private loadVouchers(): void {
    const l = this.line();
    if (!l) return;
    const [section, kind, refId] = l.key.split('-'), ask = this.asked;
    this.busy.set(true);
    this.api.projectStatementVouchers({ ...this.dates(), ...this.subject(), section: +section, kind, refId: +refId }).subscribe({
      next: r => {
        if (ask !== this.asked || this.line()?.key !== l.key) return;
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the vouchers.', 'error'); return; }
        this.vouchers.set(r.data);
        this.scrollCursor();
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not load the vouchers.', 'error'); },
    });
  }

  private params(): Record<string, string | number | null> {
    const s = this.one(), t = this.tab(), c = this.chosen(), ranged = this.listPeriod() === 'range' || this.onePeriod() === 'range', o = [...this.opened()];
    return {
      v: t === 'project' ? null : t, p: this.listPeriod() === 'fy' ? null : this.listPeriod(), sp: this.onePeriod() === 'whole' ? null : this.onePeriod(),
      from: ranged ? this.range().from : null, to: ranged ? this.range().to : null, s: this.show() === 'all' ? null : this.show(),
      with: this.picked().length ? this.picked().join(',') : null, proj: s?.project ?? null, cc: s?.centre ?? null, line: this.line()?.key ?? null,
      o: t === 'centre' && o.length ? o.join(',') : null, r: s && t !== 'compare' ? c[t] || null : null, l: null, row: null,
    };
  }
  private syncUrl(): void { this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: this.params() }); }

  // ── where the page is ──

  setTab(t: StatementTab): void {
    if (t === this.tab() && !this.one() && !this.line()) return;
    this.tab.set(t); this.one.set(null); this.line.set(null); this.statement.set(null); this.find.set('');
    this.load();
  }
  setPeriod(p: StatementPeriod): void {
    if (p === 'range' && !this.range().from) { const d = this.data(); this.range.set(d ? { from: d.from.slice(0, 10), to: d.to.slice(0, 10) } : periodRange('fy', new Date(), this.range())); }
    (this.inStatement() ? this.onePeriod : this.listPeriod).set(p);
    this.load();
  }
  setRange(part: 'from' | 'to', v: string): void {
    this.range.set({ ...this.range(), [part]: v });
    if (this.range().from && this.range().to) this.load();
  }
  setShow(s: ProjectShow): void { this.show.set(s); this.syncUrl(); }
  setFind(v: string): void { this.find.set(v); }
  pick(key: string): void { this.chosen.set({ ...this.chosen(), [this.level()]: key }); }

  openOne(project: number | null, centre: number | null = null): void {
    this.one.set({ project, centre }); this.statement.set(null); this.find.set('');
    this.chosen.set({ ...this.chosen(), one: '', vouchers: '' });
    this.load();
  }
  openLine(l: StatementLine | undefined): void {
    if (!l) return;
    this.pick(l.key);
    this.line.set({ key: l.key, name: l.name }); this.find.set(''); this.vouchers.set(null);
    this.chosen.set({ ...this.chosen(), vouchers: '' });
    this.syncUrl();
    this.loadVouchers();
  }
  /** One step up; the row that was open is chosen again. */
  up(): void {
    if (this.line()) { this.line.set(null); this.vouchers.set(null); this.find.set(''); this.syncUrl(); this.scrollCursor(); return; }
    if (!this.one()) return;
    this.one.set(null); this.statement.set(null); this.find.set('');
    this.load();
  }

  /** Space on a project: it goes to Compare, or leaves it. */
  tick(id: number): void {
    if (!id) return;
    const now = this.picked();
    if (now.includes(id)) this.picked.set(now.filter(x => x !== id));
    else if (now.length >= MAX_COMPARE) { this.toasts.flash(`Compare takes at most ${MAX_COMPARE} projects.`, 'error'); return; }
    else this.picked.set([...now, id]);
    if (this.tab() === 'compare') { if (!this.picked().length) this.statement.set(null); this.load(); } else this.syncUrl();
  }
  addPicked(v: string): void { if (+v) this.tick(+v); }
  toggle(id: number): void {
    const o = new Set(this.opened());
    if (!o.delete(id)) o.add(id);
    this.opened.set(o);
    this.syncUrl();
  }

  openVoucher(v: ProjectStatementVoucher | undefined): void {
    const me = this.me();
    if (!v?.voucherId || !v.voucherTypeId || !me) return;
    const goods = goodsPage(v), path = goods?.path ?? VOUCHER_PATH[v.voucherTypeId], right = goods?.right ?? VOUCHER_RIGHT[v.voucherTypeId];
    if (!path || !right) return;
    if (!(me[right] as { view?: boolean } | undefined)?.view) { this.toasts.flash(`You do not have View on Finance › ${goods?.name ?? v.typeName}.`, 'error'); return; }
    const back = this.router.createUrlTree([], { relativeTo: this.route, queryParams: { ...this.params(), row: v.voucherId } });
    this.router.navigate([path], { queryParams: { [goods?.param ?? 'open']: v.voucherId, back: this.router.serializeUrl(back), backName: 'Project Statement' } });
  }
  enter(key = this.cur()): void {
    if (!key) return;
    this.pick(key);
    const [a, b] = key.split('/').map(Number);
    switch (this.level()) {
      case 'project': return this.openOne(a);
      case 'centre': return b === undefined ? this.openOne(null, a) : this.openOne(b, b ? null : a);
      case 'vouchers': return this.openVoucher(this.found().find(v => `${v.voucherId ?? 0}` === key));
      default: return this.openLine(this.lines().find(l => l.key === key));
    }
  }

  projectName(id: number): string { return (this.statement() ?? this.list())?.projects.find(p => p.finProjectId === id)?.name ?? ''; }
  onFind(): void { (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus(); }
  private scrollCursor(): void { setTimeout(() => this.host.nativeElement.querySelector('tr.sel')?.scrollIntoView?.({ block: 'nearest' })); }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (this.loading() || this.error()) return;
    const t = e.target as HTMLElement | null, typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? '') && (t as HTMLInputElement).type !== 'checkbox', inFind = !!t?.classList?.contains('find-box');
    const fire = (run: () => void) => { e.preventDefault(); run(); };
    // before defaultPrevented: the toolbar takes Alt+E even when there is nothing to edit
    if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'e') return fire(() => this.onExcel());
    if (e.defaultPrevented) return;
    if (e.altKey && !e.ctrlKey && e.key === 'F2') return fire(() => { this.filters.set(true); this.setPeriod('range'); });
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || (typing && !inFind)) return;
    const all = this.keys(), n = all.length, i = all.indexOf(this.cur()), move = (to: number) => fire(() => { this.pick(all[Math.max(0, Math.min(n - 1, to))]); this.scrollCursor(); });
    if (e.key === 'ArrowDown' && n) return move(i + 1);
    if (e.key === 'ArrowUp' && n) return move(i - 1);
    if (e.key === 'PageDown' && n) return move(i + 15);
    if (e.key === 'PageUp' && n) return move(i - 15);
    if (e.key === 'Home' && n && !inFind) return move(0);
    if (e.key === 'End' && n && !inFind) return move(n - 1);
    const onButton = !!t?.closest?.('button, a, input[type=checkbox]');
    if (e.key === ' ' && !inFind && !onButton && n && this.level() === 'project') return fire(() => this.tick(+this.cur()));
    if (e.key === ' ' && !inFind && !onButton && n && this.level() === 'centre') return fire(() => { const id = this.cur().split('/')[0]; this.pick(id); this.toggle(+id); });
    if (e.key === 'Enter' && n && !onButton) return fire(() => this.enter());
    if (e.key === 'Escape' && this.find()) return fire(() => this.setFind(''));
    if (e.key === 'Escape' && (this.line() || this.one())) return fire(() => this.up());
  }

  // ── print and Excel: what is on the page ──

  periodText(): string { const d = this.data(); return d ? `${dmy(d.from)} to ${dmy(d.to)}` : ''; }
  title(): string {
    const who = this.one() ? this.subjectName() : this.tab() === 'compare' ? 'Compare' : '';
    return this.line() ? `${this.line()!.name}${who ? ` · ${who}` : ''}` : who ? `Project Statement: ${who}` : `Project Statement ${this.tab() === 'centre' ? 'by cost centre' : 'by project'}`;
  }
  canPrint(): boolean { return !this.busy() && (this.line() ? !!this.vouchers() : this.level() === 'compare' ? !!this.statement() : !!this.data()); }

  /** The table of the level: heads (money unless said), rows with a class. */
  private table(): { heads: { title: string; text?: boolean; percent?: boolean }[]; rows: { cells: (string | number | null)[]; cls?: string }[] } {
    const T = (title: string) => ({ title, text: true }), five = [{ title: 'Income' }, { title: 'Goods sold' }, { title: 'Material' }, { title: 'Expenses' }, { title: 'Profit' }, { title: '%', percent: true }];
    const fig = (f: ProjectFigures) => [+f.income, +f.goods, +f.material, +f.expenses, +f.profit, f.margin];
    const t = this.total();
    switch (this.level()) {
      case 'project': return { heads: [T('Project'), T('Customer'), T('Cost centre'), ...five], rows: [...this.projects().map(p => ({ cells: [p.name, p.customer, p.centre, ...fig(p)] })), { cls: 'total', cells: ['Total', '', '', ...fig(t)] }] };
      case 'centre': return { heads: [T('Cost centre / project'), ...five], rows: [...this.centres().flatMap(c => [{ cells: [c.name, ...fig(c)], cls: 'bold' }, ...c.children.map(p => ({ cls: 'l1', cells: [`   ${p.name}`, ...fig(p)] }))]), { cls: 'total', cells: ['Total', ...fig(t)] }] };
      case 'vouchers': {
        const q = this.lineRow()?.section === 3, u = this.lineRow()?.unitSymbol ?? '';
        return { heads: [T('Date'), T('Type'), T('Number'), T('Party'), T('Narration'), ...(q ? [T('Quantity')] : []), { title: 'Amount' }],
          rows: [...this.found().map(v => ({ cells: [dmy(v.voucherDate), v.typeName ?? 'Opening balance', v.voucherNo ?? '', v.partyName ?? '', v.narration ?? '', ...(q ? [`${qty(v.qty)} ${u}`] : []), +v.amount] })),
            { cls: 'total', cells: ['Total', '', '', '', '', ...(q ? [`${qty(this.voucherSum().qty)} ${u}`] : []), this.voucherSum().amount] }] };
      }
      case 'one': {
        const pct = (n: number) => t.income > 0 ? Math.round(n / t.income * 1000) / 10 : null;
        return { heads: [T('Particulars'), T(''), { title: 'Amount' }, { title: '% of income', percent: true }],
          rows: [...SECTIONS.flatMap(s => [{ cls: 'bold', cells: [s.name, ' ', sectionAmount(t, s.id), pct(sectionAmount(t, s.id))] }, ...this.linesOf(s.id).map(l => ({ cls: 'l1', cells: [`   ${l.name}`, l.note, l.amount, pct(l.amount)] }))]), { cls: 'total', cells: ['Profit', '', t.profit, t.margin] }] };
      }
      default: {
        const c = this.columns();
        return { heads: [T('Particulars'), ...c.map(x => ({ title: x.name }))],
          rows: [...SECTIONS.flatMap(s => [{ cls: 'bold', cells: [s.name, ...c.map(x => sectionAmount(x.total, s.id))] }, ...this.linesOf(s.id).map(l => ({ cls: 'l1', cells: [`   ${l.name}`, ...l.amounts] }))]),
            { cls: 'total', cells: ['Profit', ...c.map(x => x.total.profit)] }, { cells: ['% of income', ...c.map(x => marginText(x.total.margin))] }] };
      }
    }
  }
  private facts(): [string, string][] {
    const p = this.project(), b = this.bills();
    return p && !this.line() ? [['Project', `${p.name} (${p.isOpen ? 'open' : 'closed'})`], ['Customer', p.customerName ?? '—'], ['Cost centre', this.projectCentre()], ['Started', p.startDate ? dmy(p.startDate) : '—'], ['Ends', p.endDate ? dmy(p.endDate) : '—'],
      ['Invoices', String(b?.invoices ?? 0)], ...(b && b.due !== null ? [['Still to be received', smoney(b.due)] as [string, string]] : [])] : [];
  }

  onPrint(): void { if (this.canPrint()) this.printer.print(() => Promise.resolve(this.printDoc())); }
  printDoc(): FinancePrintDoc {
    const t = this.table(), st = this.level() === 'one' ? this.statement() : null;
    const columns: PrintColumn[] = t.heads.map(h => ({ title: h.title, right: !h.text }));
    const cell = (v: string | number | null, i: number) => t.heads[i].percent ? marginText(v as number | null) : typeof v === 'number' ? this.amt(v) : v ?? '';
    const rows: PrintRow[] = t.rows.map(r => ({ cls: r.cls, cells: r.cells.map(cell) }));
    const fields: [string, string][] = [['Period', this.periodText()], ...this.facts(), ...(this.find() ? [['Shown', `"${this.find()}"`] as [string, string]] : []), ...(this.note() ? [['Note', this.note()] as [string, string]] : [])];
    const blocks: FinancePrintDoc['blocks'] = [{ kind: 'fields', fields }, { kind: 'table', columns, rows }];
    if (st?.months.length) blocks.push({ kind: 'table', columns: [{ title: 'Month' }, { title: 'Income', right: true }, { title: 'Cost', right: true }, { title: 'Profit', right: true }], rows: st.months.map(m => ({ cells: [monthName(m.ym), this.amt(m.income), this.amt(m.cost), this.amt(m.profit)] })) });
    return { title: this.title(), subtitle: this.periodText(), landscape: this.level() !== 'one', blocks };
  }

  async onExcel(): Promise<void> {
    if (!this.canPrint()) return;
    try {
      const t = this.table(), d = this.data()!;
      await exportExcel({
        key: `project-statement-${this.level()}`, title: this.title(), filters: [this.periodText(), this.find() ? `"${this.find()}"` : '', this.note()].filter(Boolean).join(' · '), companyName: '',
        columns: t.heads.map((h, i) => ({ key: `c${i}`, title: h.title, ...(h.text ? {} : { kind: h.percent ? 'number' as const : 'money' as const }) })),
        rows: t.rows.map(r => Object.fromEntries(r.cells.map((v, i) => [`c${i}`, v]))), fileName: `Project-Statement-${this.level()}-${d.from.slice(0, 10)}-${d.to.slice(0, 10)}.xlsx`,
      });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }
}
