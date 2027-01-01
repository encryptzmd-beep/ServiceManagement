import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Observable, firstValueFrom } from 'rxjs';
import { Cheque, ChequeBounce, ChequePlan, ChequeRegister } from '../../Models/ChequeModels';
import { FinanceMe } from '../../Models/FinanceModels';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { exportExcel } from '../crm-reports-component/crm-export';
import { FinancePrintDoc, FinancePrintService } from '../finance-shell-component/finance-print';
import { dmy, ymd } from '../finance-vouchers-component/voucher-rules';
import { TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { BOUNCE_REASONS, BOXES, CHEQUE_PERIODS, ChequeBox, ChequePeriod, STATUS_NAME, STATUS_PILL, boxesOf, chequeKey, chequeRange, chequesText, findCheques, inBox, partyText, statusText, totalOfCheques } from './cheque-rules';
import { smoney } from './gst-register-rules';
import { VOUCHER_PATH, VOUCHER_RIGHT } from './ledger-report-rules';

const PAGE = 200;
const TYPE_NAME: Record<number, string> = { 3: 'Receipt', 4: 'Payment', 5: 'Journal', 6: 'Contra' };

/**
 * Finance › Banking › Cheque Register (page 57, approved mock docs/mockups/finance-cheque-register.html): every cheque received and issued,
 * and what became of it. A bounce enters the opposite voucher; the voucher of the cheque is never changed.
 */
@Component({
  selector: 'app-finance-cheque-register',
  standalone: true,
  imports: [TransactionToolbarComponent],
  templateUrl: './finance-cheque-register-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-ledger-report-component.scss', '../finance-vouchers-component/finance-voucher-register-component.scss', './finance-stock-summary-component.scss', './finance-batch-expiry-component.scss', './finance-stock-analysis-component.scss', './finance-gross-profit-component.scss', './finance-gstr1-component.scss', './finance-gstr2b-component.scss', './finance-cheque-register-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceChequeRegisterComponent {
  private api = inject(FinanceService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);
  private toasts = inject(ToastService);
  private dialogs = inject(DialogService);

  readonly periods = CHEQUE_PERIODS;
  readonly reasons = BOUNCE_REASONS;
  readonly dmy = dmy;
  readonly money = smoney;
  readonly keyOf = chequeKey;
  readonly partyText = partyText;
  readonly chequesText = chequesText;
  readonly names = STATUS_NAME;
  readonly pills = STATUS_PILL;
  readonly typeName = TYPE_NAME;
  readonly today = ymd(new Date());

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly refused = signal('');
  readonly me = signal<FinanceMe | null>(null);
  readonly issued = signal(false);
  readonly period = signal<ChequePeriod>('fy');
  readonly from = signal('');
  readonly to = signal('');
  readonly bank = signal(0);
  readonly branch = signal(0);
  readonly box = signal<ChequeBox>('all');
  readonly find = signal('');
  readonly most = signal(PAGE);
  readonly data = signal<ChequeRegister | null>(null);
  private readonly chosen = signal('');
  private asked = 0;

  readonly canBounce = computed(() => !!this.me()?.cheques?.create);
  readonly canUndo = computed(() => !!this.me()?.cheques?.delete);
  readonly found = computed(() => findCheques(this.data()?.rows ?? [], this.find()));
  readonly boxes = computed(() => boxesOf(this.found()));
  readonly rows = computed(() => this.found().filter(c => inBox(c, this.box())));
  readonly shown = computed(() => this.rows().slice(0, this.most()));
  readonly total = computed(() => totalOfCheques(this.rows()));
  readonly canPrint = computed(() => !this.busy() && !!this.data());
  readonly cur = computed(() => { const k = this.chosen(), all = this.shown(); return all.some(c => chequeKey(c) === k) ? k : all.length ? chequeKey(all[0]) : ''; });
  readonly current = computed(() => this.shown().find(c => chequeKey(c) === this.cur()) ?? null);
  readonly under = (c: Cheque): string => statusText(c, this.data()?.today ?? this.today);

  // boxes: null = closed
  readonly bouncing = signal<{ cheque: Cheque; plan: ChequePlan; form: ChequeBounce } | null>(null);
  readonly undoing = signal<{ cheque: Cheque; reason: string } | null>(null);
  readonly formError = signal('');
  readonly open = computed(() => !!(this.bouncing() || this.undoing()));
  /** What the cheque settled, and how it comes back. */
  readonly owed = computed(() => this.bouncing()?.plan.bills ?? []);

  constructor() {
    const q = this.route.snapshot.queryParamMap, p = q.get('p') as ChequePeriod | null, b = q.get('s') as ChequeBox | null, day = (v: string | null) => /^2\d{3}-\d{2}-\d{2}$/.test(v ?? '') ? v! : '';
    this.issued.set(q.get('v') === 'issued');
    if (p && CHEQUE_PERIODS.some(x => x.id === p)) this.period.set(p);
    this.from.set(day(q.get('f'))); this.to.set(day(q.get('t')));
    if (this.period() === 'range' && !(this.from() && this.to())) this.period.set('fy');
    this.bank.set(Number(q.get('b')) || 0);
    this.branch.set(Number(q.get('l')) || 0);
    if (b && BOXES.some(x => x.id === b)) this.box.set(b);
    this.find.set(q.get('q') ?? '');
    this.chosen.set(q.get('at') ?? '');
    this.init();
  }
  private async init(): Promise<void> {
    const me = await firstValueFrom(this.api.me()).catch(() => null);
    this.me.set(me?.data ?? null);
    this.loading.set(false);
    if (!me?.success || !me.data?.cheques?.view) { this.error.set('You do not have View on Finance › Cheque Register. Ask the owner to tick it in Users & Roles.'); return; }
    this.load();
  }

  // ── load ──

  range(): { from: string; to: string } { return chequeRange(this.period(), new Date(), { from: this.from(), to: this.to() }); }
  load(): void {
    const ask = ++this.asked;
    this.syncUrl();
    this.busy.set(true);
    this.api.cheques({ issued: this.issued(), ...this.range(), ledgerId: this.bank() || null, locationId: this.branch() || null }).subscribe({
      next: r => {
        if (ask !== this.asked) return;      // an older answer
        this.busy.set(false);
        if (!r.success || !r.data) { this.data.set(null); this.refused.set(r.message || 'Could not load the register.'); return; }
        this.refused.set('');
        this.data.set(r.data);
        // a branch that may no longer be opened
        if (this.branch() && !r.data.branches.some(b => b.id === this.branch())) { this.branch.set(0); return this.load(); }
        this.scrollCursor();
      },
      error: () => { if (ask === this.asked) { this.busy.set(false); this.data.set(null); this.refused.set('Could not load the register.'); } },
    });
  }
  private params(): Record<string, string | number | null> {
    const range = this.period() === 'range';
    return { v: this.issued() ? 'issued' : null, p: this.period() === 'fy' ? null : this.period(), f: range ? this.from() : null, t: range ? this.to() : null, b: this.bank() || null, l: this.branch() || null, s: this.box() === 'all' ? null : this.box(), q: this.find().trim() || null, at: null };
  }
  private syncUrl(): void { this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: this.params() }); }

  setTab(issued: boolean): void { if (issued === this.issued()) return; this.issued.set(issued); this.data.set(null); this.most.set(PAGE); this.load(); }
  setPeriod(p: ChequePeriod): void {
    if (p === 'range') { const r = this.range(); this.from.set(r.from); this.to.set(r.to); }
    this.period.set(p); this.most.set(PAGE); this.load();
  }
  setDate(which: 'from' | 'to', v: string): void {
    if (!/^2\d{3}-\d{2}-\d{2}$/.test(v)) return;
    this[which].set(v);
    if (this.from() <= this.to()) this.load(); else this.toasts.flash('The first day is after the last day.', 'error');
  }
  setBank(v: string): void { this.bank.set(+v); this.most.set(PAGE); this.load(); }
  setBranch(v: string): void { this.branch.set(+v); this.most.set(PAGE); this.load(); }
  setBox(b: ChequeBox): void { this.box.set(b); this.most.set(PAGE); this.syncUrl(); }
  setFind(v: string): void { this.find.set(v); this.most.set(PAGE); }
  onFind(): void { this.focus('.find-box'); }
  pick(c: Cheque): void { this.chosen.set(chequeKey(c)); }
  private focus(sel: string): void { setTimeout(() => (this.host.nativeElement.querySelector(sel) as HTMLElement | null)?.focus()); }
  private scrollCursor(): void { setTimeout(() => this.host.nativeElement.querySelector('tr.sel')?.scrollIntoView?.({ block: 'nearest' })); }

  // ── a bounce ──

  async openBounce(c: Cheque): Promise<void> {
    if (this.busy() || !this.canBounce()) return;
    this.pick(c);
    this.busy.set(true);
    const r = await firstValueFrom(this.api.chequePlan(c.voucherId, c.lineNum)).catch(() => null);
    this.busy.set(false);
    if (!r?.success || !r.data) { this.toasts.flash(r?.message || 'Could not open the cheque.', 'error'); return; }
    this.formError.set('');
    this.bouncing.set({ cheque: c, plan: r.data, form: { voucherId: c.voucherId, lineNum: c.lineNum, version: r.data.version, date: this.today, reason: 0, note: '', manualNo: '' } });
    this.focus('[name=bounceDate]');
  }
  set(change: Partial<ChequeBounce>): void { const b = this.bouncing(); if (b) this.bouncing.set({ ...b, form: { ...b.form, ...change } }); }
  async saveBounce(): Promise<void> {
    const b = this.bouncing();
    if (!b || this.busy()) return;
    const f = b.form, day = b.plan.voucherDate.slice(0, 10);
    const why = !f.date ? 'Enter the date the cheque came back.' : f.date < day ? `The cheque cannot come back before ${dmy(day)}, the date of ${b.plan.voucherNo}.` : f.date > this.today ? 'The date is after today.'
      : !f.reason ? 'Choose the reason.' : f.reason === 9 && !f.note.trim() ? 'Type the reason in the note.' : b.plan.numberByHand && !f.manualNo.trim() ? 'Type the number of the new voucher.' : '';
    if (why) { this.formError.set(why); return; }
    await this.send(this.api.chequeBounce(f));
  }
  openUndo(c: Cheque): void { if (this.busy() || !this.canUndo()) return; this.pick(c); this.formError.set(''); this.undoing.set({ cheque: c, reason: '' }); this.focus('[name=undoReason]'); }
  setUndo(reason: string): void { const u = this.undoing(); if (u) this.undoing.set({ ...u, reason }); }
  async saveUndo(): Promise<void> {
    const u = this.undoing();
    if (!u || this.busy()) return;
    if (!u.reason.trim()) { this.formError.set('Type why the bounce is undone.'); return; }
    await this.send(this.api.chequeUndo(u.cheque.voucherId, u.reason.trim()));
  }
  private async send(call: Observable<{ success: boolean; message: string }>): Promise<void> {
    this.busy.set(true); this.formError.set('');
    const r = await firstValueFrom(call).catch(() => null);
    this.busy.set(false);
    if (!r?.success) { this.formError.set(r?.message || 'Could not save. Please try again.'); return; }
    this.toasts.flash(r.message || 'Saved.', 'success');
    this.bouncing.set(null); this.undoing.set(null);
    this.load();
  }
  closeBox(): void { if (this.busy()) return; this.bouncing.set(null); this.undoing.set(null); }

  // ── to the vouchers ──

  openVoucher(c: Cheque, bounce = false): void {
    const id = bounce ? c.bounceVoucherId : c.voucherId, type = bounce ? c.bounceVoucherTypeId : c.voucherTypeId, no = bounce ? c.bounceVoucherNo : c.voucherNo;
    if (!id || !type || !VOUCHER_PATH[type]) return;
    this.pick(c);
    if (!(this.me() as unknown as Record<string, { view?: boolean } | undefined>)?.[VOUCHER_RIGHT[type]]?.view) { this.toasts.flash(`You do not have View on the page of ${no}.`, 'error'); return; }
    // a voucher opens in its own branch only
    if (c.locationId !== this.data()?.locationId) { this.toasts.flash(`${no} is of ${c.branchName}: change to that branch at the top, then open it.`, 'error'); return; }
    const back = this.router.serializeUrl(this.router.createUrlTree([], { relativeTo: this.route, queryParams: { ...this.params(), at: chequeKey(c) } }));
    this.router.navigate([VOUCHER_PATH[type]], { queryParams: { open: id, back, backName: 'Cheque Register' } });
  }

  // ── keys ──

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (this.loading() || this.error() || this.dialogs.state()) return;
    const t = e.target as HTMLElement | null, typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? ''), inFind = !!t?.classList?.contains('find-box');
    const fire = (run: () => void) => { e.preventDefault(); run(); };
    if (this.open()) {
      if (e.key === 'Escape') return fire(() => this.closeBox());
      if (e.ctrlKey && e.key.toLowerCase() === 'a') return fire(() => void (this.bouncing() ? this.saveBounce() : this.saveUndo()));
      if (e.altKey || /^F\d+$/.test(e.key)) e.preventDefault();      // the page behind waits
      return;
    }
    if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'e') return fire(() => void this.onExcel());      // before defaultPrevented: the toolbar takes Alt+E
    if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || (typing && !inFind)) return;
    const all = this.shown(), n = all.length, i = all.findIndex(c => chequeKey(c) === this.cur()), move = (to: number) => fire(() => { this.pick(all[Math.max(0, Math.min(n - 1, to))]); this.scrollCursor(); });
    if (e.key === 'ArrowDown' && n) return move(i + 1);
    if (e.key === 'ArrowUp' && n) return move(i - 1);
    if (e.key === 'PageDown' && n) return move(i + 15);
    if (e.key === 'PageUp' && n) return move(i - 15);
    if (e.key === 'Home' && n && !inFind) return move(0);
    if (e.key === 'End' && n && !inFind) return move(n - 1);
    if (e.key === 'Escape' && this.find()) return fire(() => this.setFind(''));
    const c = this.current();
    if (!c || t?.closest?.('button, a')) return;
    if (e.key === ' ' && !inFind) return fire(() => c.status === 'bounced' ? this.openUndo(c) : void this.openBounce(c));
    if (e.key === 'Enter') return fire(() => this.openVoucher(c));
  }

  // ── print and Excel ──

  private heads(): { title: string; money?: boolean }[] {
    return [{ title: 'Cheque date' }, { title: 'Cheque no' }, { title: this.issued() ? 'Paid to' : 'Received from' }, ...(this.issued() ? [] : [{ title: 'Drawn on' }]), { title: 'Our bank' }, { title: 'Voucher' }, { title: 'Voucher date' }, { title: 'Branch' }, { title: 'Status' }, { title: 'Amount', money: true }];
  }
  private cells(c: Cheque): (string | number)[] {
    return [dmy(c.chequeDate), c.chequeNo ?? '', partyText(c), ...(this.issued() ? [] : [c.drawnOn ?? '']), c.bankName ?? '', c.voucherNo, dmy(c.voucherDate), c.branchName ?? '', `${STATUS_NAME[c.status]}: ${this.under(c)}`, +c.amount];
  }
  readonly title = computed(() => `Cheque Register: ${this.issued() ? 'issued' : 'received'}`);
  readonly filterText = computed(() => {
    const d = this.data(), name = (l: { id: number; name: string }[] | undefined, id: number, all: string) => l?.find(x => x.id === id)?.name ?? (l?.length === 1 ? l[0].name : all);
    return !d ? '' : [`${dmy(d.from)} to ${dmy(d.to)}`, name(d.banks, this.bank(), 'all banks'), name(d.branches, this.branch(), 'all branches'), this.box() === 'all' ? '' : BOXES.find(b => b.id === this.box())!.name, this.find().trim() ? `"${this.find().trim()}"` : ''].filter(Boolean).join(' · ');
  });
  onPrint(): void { if (this.canPrint()) this.printer.print(this.printDoc()); }
  printDoc(): FinancePrintDoc {
    const heads = this.heads(), rows = this.rows();
    return {
      title: this.title(), subtitle: this.filterText(), landscape: true,
      blocks: [{ kind: 'table', columns: heads.map(h => ({ title: h.title, right: !!h.money })), rows: [...rows.map(c => ({ cells: this.cells(c).map(v => typeof v === 'number' ? smoney(v) : v) })), { cls: 'total', cells: [chequesText(rows.length), ...heads.slice(2).map(() => ''), smoney(this.total())] }] }],
    };
  }
  async onExcel(): Promise<void> {
    if (!this.canPrint()) return;
    try {
      await exportExcel({
        key: 'cheques', title: this.title(), filters: this.filterText(), companyName: '',
        columns: this.heads().map((h, i) => ({ key: `c${i}`, title: h.title, ...(h.money ? { kind: 'money' as const } : {}) })), rows: this.rows().map(c => Object.fromEntries(this.cells(c).map((v, i) => [`c${i}`, v]))),
        fileName: `Cheques-${this.issued() ? 'issued' : 'received'}-${ymd(this.data()!.to)}.xlsx`,
      });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }
}
