import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { BankCleared, BankEntry, BankLine, BankPreview, BankRec, BankStatement, BankTemplate } from '../../Models/BankRecModels';
import { FinanceMe, VOUCHER_TYPE } from '../../Models/FinanceModels';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { exportExcel } from '../crm-reports-component/crm-export';
import { FinancePrintDoc, FinancePrintService } from '../finance-shell-component/finance-print';
import { dmy, ymd } from '../finance-vouchers-component/voucher-rules';
import { TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { BankTab, NOT_EXPLAINED, bankText, bookText, entriesText, findEntries, findLines, howText, lineGroups, refText, signed, voucherText, whyText } from './bank-rec-rules';
import { ReadStatement, Sheet, instrumentIn, otherAccount, readFile, readStatement } from './bank-statement-rules';
import { BankTemplateFormComponent } from './bank-template-form';
import { smoney } from './gst-register-rules';
import { docTarget } from './gstr1-rules';
import { VOUCHER_PATH, VOUCHER_RIGHT, mayMake } from './ledger-report-rules';

type Cell = string | number | null;
const PAGE = 200;
interface ImportBox { name: string; sheet: Sheet | null; templateId: number; read: ReadStatement | null; preview: BankPreview | null; problem: string; over: boolean; form: 'new' | 'edit' | null; }

/**
 * Finance › Banking › Bank Reconciliation (page 56, approved mock docs/mockups/finance-bank-reconciliation.html): what is not cleared at the
 * bank yet, the lines of the statement that are not in the books, and what is cleared. No voucher is changed here.
 */
@Component({
  selector: 'app-finance-bank-rec',
  standalone: true,
  imports: [TransactionToolbarComponent, BankTemplateFormComponent],
  templateUrl: './finance-bank-rec-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-ledger-report-component.scss', '../finance-vouchers-component/finance-voucher-register-component.scss', './finance-stock-summary-component.scss', './finance-batch-expiry-component.scss', './finance-stock-analysis-component.scss', './finance-gross-profit-component.scss', './finance-gstr1-component.scss', './finance-gstr2b-component.scss', './finance-bank-rec-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceBankRecComponent {
  private api = inject(FinanceService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);
  private toasts = inject(ToastService);
  private dialogs = inject(DialogService);

  readonly dmy = dmy;
  readonly ymd = ymd;
  readonly money = smoney;
  readonly refText = refText;
  readonly voucherText = voucherText;
  readonly howText = howText;
  readonly bookText = bookText;
  readonly bankText = bankText;
  readonly entriesText = entriesText;
  readonly notExplained = NOT_EXPLAINED;
  readonly today = ymd(new Date());
  /** Nothing for nothing: Paid and Received are two columns. */
  readonly amt = (n: number | null | undefined): string => n && +n ? smoney(+n) : '';

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly refused = signal('');
  readonly me = signal<FinanceMe | null>(null);
  readonly tab = signal<BankTab>('open');
  readonly ledgerId = signal(0);
  readonly to = signal('');
  readonly find = signal('');
  readonly most = signal(PAGE);
  readonly data = signal<BankRec | null>(null);
  readonly cleared = signal<{ total: number; rows: BankCleared[] } | null>(null);
  private readonly chosen = signal('');
  private asked = 0;
  private askedCleared = 0;
  private findTimer: ReturnType<typeof setTimeout> | null = null;
  /** The clear date Space gives: the one typed last. */
  private lastDate = '';
  /** Back from a voucher that was entered for a line of the statement. */
  private enteredFor: { lineId: number; voucherId: number } | null = null;

  readonly canImport = computed(() => !!this.me()?.bankRec?.create);
  readonly canEdit = computed(() => !!this.me()?.bankRec?.edit);
  readonly account = computed(() => { const d = this.data(); return d?.banks.find(b => b.ledgerId === d.ledgerId) ?? null; });
  readonly why = computed(() => { const d = this.data(); return d ? whyText(d, smoney) : ''; });
  readonly foundEntries = computed(() => findEntries(this.data()?.entries ?? [], this.find()));
  readonly ahead = computed(() => findEntries(this.data()?.aheadEntries ?? [], this.find()));
  readonly shownEntries = computed(() => this.foundEntries().slice(0, this.most()));
  readonly foundLines = computed(() => findLines(this.data()?.lines ?? [], this.find()));
  readonly groups = computed(() => lineGroups(this.foundLines(), this.most()));
  readonly openTotal = computed(() => { const all = this.foundEntries(); return this.find().trim() ? { paid: all.reduce((n, e) => n + +e.paid, 0), received: all.reduce((n, e) => n + +e.received, 0) } : { paid: +(this.data()?.paid ?? 0), received: +(this.data()?.received ?? 0) }; });
  readonly canPrint = computed(() => !this.busy() && !!this.data());
  readonly keys = computed(() => this.tab() === 'open' ? this.shownEntries().map(e => e.key) : this.tab() === 'lines' ? this.groups().flatMap(g => g.rows.map(l => `l${l.lineId}`)) : (this.cleared()?.rows ?? []).map(r => `m${r.matchId}|${r.key}`));
  readonly cur = computed(() => { const k = this.chosen(), all = this.keys(); return all.includes(k) ? k : all[0] ?? ''; });

  // boxes: null = closed
  readonly importing = signal<ImportBox | null>(null);
  readonly templates = signal<BankTemplate[]>([]);
  readonly files = signal<BankStatement[] | null>(null);
  readonly editing = computed(() => { const i = this.importing(); return i?.form === 'edit' ? this.templates().find(t => t.templateId === i.templateId) ?? null : null; });
  readonly warning = computed(() => { const i = this.importing(); return i?.sheet && i.read && !i.read.problem ? otherAccount(i.sheet, i.read.titleRow, this.account()?.accountNo ?? null) : ''; });
  readonly choosing = signal<BankLine | null>(null);
  readonly choices = signal<BankEntry[] | null>(null);
  readonly picked = signal<string[]>([]);
  readonly choiceFind = signal('');
  readonly shownChoices = computed(() => { const p = this.picked(); return [...(this.choices() ?? []).filter(e => p.includes(e.key)), ...findEntries(this.choices() ?? [], this.choiceFind()).filter(e => !p.includes(e.key)).slice(0, 100)]; });
  readonly pickedSum = computed(() => Math.round((this.choices() ?? []).filter(e => this.picked().includes(e.key)).reduce((n, e) => n + signed(e), 0) * 100) / 100);
  readonly pickedLeft = computed(() => { const l = this.choosing(); return l ? Math.round((signed(l) - this.pickedSum()) * 100) / 100 : 0; });
  readonly old = signal<{ date: string; received: boolean; party: string; refNo: string; amount: string } | null>(null);
  readonly older = signal<{ upTo: string; count: number | null } | null>(null);
  readonly formError = signal('');

  constructor() {
    const q = this.route.snapshot.queryParamMap, v = q.get('v');
    if (v === 'lines' || v === 'cleared') this.tab.set(v);
    this.ledgerId.set(Number(q.get('b')) || 0);
    this.to.set(/^\d{4}-\d{2}-\d{2}$/.test(q.get('d') ?? '') ? q.get('d')! : this.today);
    this.find.set(q.get('f') ?? '');
    this.chosen.set(q.get('at') ?? '');
    const line = Number(q.get('line')), mark = Number(q.get('mark'));
    if (line && mark) this.enteredFor = { lineId: line, voucherId: mark };
    this.init();
  }
  private async init(): Promise<void> {
    const me = await firstValueFrom(this.api.me()).catch(() => null);
    this.me.set(me?.data ?? null);
    this.loading.set(false);
    if (!me?.success || !me.data?.bankRec?.view) { this.error.set('You do not have View on Finance › Bank Reconciliation. Ask the owner to tick it in Users & Roles.'); return; }
    this.load();
  }

  // ── load ──

  load(): void {
    const ask = ++this.asked;
    this.busy.set(true);
    this.api.bankRec(this.ledgerId(), this.to()).subscribe({
      next: r => {
        if (ask !== this.asked) return;      // an older answer
        this.busy.set(false);
        if (!r.success || !r.data) { this.data.set(null); this.refused.set(r.message || 'Could not load the account.'); return; }
        this.refused.set('');
        this.data.set(r.data);
        this.ledgerId.set(r.data.ledgerId);
        this.syncUrl();
        this.scrollCursor();
        if (this.tab() === 'cleared') this.loadCleared();
        void this.afterLoad(r.data);
      },
      error: () => { if (ask === this.asked) { this.busy.set(false); this.data.set(null); this.refused.set('Could not load the account.'); } },
    });
  }
  /** What needs no person: the voucher just entered for a line, and lines with the same number and amount as an entry. */
  private async afterLoad(d: BankRec): Promise<void> {
    if (!this.canEdit()) return;
    const w = this.enteredFor;
    this.enteredFor = null;
    if (w) {
      const list = await firstValueFrom(this.api.bankRecChoices(d.ledgerId, w.lineId)).catch(() => null);
      const line = d.lines.find(l => l.lineId === w.lineId), mine = (list?.data ?? []).filter(e => e.voucherId === w.voucherId);
      if (line && mine.length && Math.round(mine.reduce((n, e) => n + signed(e), 0) * 100) === Math.round(signed(line) * 100)) {
        const a = await firstValueFrom(this.api.bankRecSame(d.ledgerId, w.lineId, mine.map(e => e.key))).catch(() => null);
        if (a?.success) { this.toasts.flash(`${mine[0].voucherNo} is matched with the line of the bank.`, 'success'); this.load(); return; }
      } else if (line) this.toasts.flash('The voucher has another amount than the line of the bank: choose it by hand.', 'error');
    }
    if (d.sure) {
      const a = await firstValueFrom(this.api.bankRecMatch(d.ledgerId)).catch(() => null);
      if (a?.success && a.data) { this.toasts.flash(`${a.data === 1 ? 'One line' : a.data + ' lines'} matched by number and amount.`, 'success'); this.load(); }
    }
  }
  loadCleared(more = false): void {
    const ask = ++this.askedCleared, d = this.data();
    if (!d) return;
    this.api.bankRecCleared(d.ledgerId, this.to(), this.find().trim() || null, more ? this.cleared()?.rows.length ?? 0 : 0).subscribe({
      next: r => { if (ask !== this.askedCleared) return; if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load what is cleared.', 'error'); return; } this.cleared.set({ total: r.data.total, rows: more ? [...(this.cleared()?.rows ?? []), ...r.data.rows] : r.data.rows }); this.scrollCursor(); },
      error: () => { if (ask === this.askedCleared) this.toasts.flash('Could not load what is cleared.', 'error'); },
    });
  }
  private params(): Record<string, string | number | null> {
    return { b: this.ledgerId() || null, d: this.to() === this.today ? null : this.to(), v: this.tab() === 'open' ? null : this.tab(), f: this.find().trim() || null, at: null, line: null, mark: null, row: null };
  }
  private syncUrl(): void { this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: this.params() }); }

  setTab(t: BankTab): void { this.tab.set(t); this.most.set(PAGE); this.syncUrl(); if (t === 'cleared') this.loadCleared(); }
  setBank(v: string): void { this.ledgerId.set(+v); this.data.set(null); this.cleared.set(null); this.most.set(PAGE); this.load(); }
  setTo(v: string): void { if (/^2\d{3}-\d{2}-\d{2}$/.test(v) && v !== this.to()) { this.to.set(v); this.most.set(PAGE); this.load(); } }
  setFind(v: string): void {
    this.find.set(v); this.most.set(PAGE);
    if (this.tab() === 'cleared') { if (this.findTimer) clearTimeout(this.findTimer); this.findTimer = setTimeout(() => this.loadCleared(), 300); }
  }
  onFind(): void { this.focus('.find-box'); }
  pick(key: string): void { this.chosen.set(key); }
  private focus(sel: string): void { setTimeout(() => (this.host.nativeElement.querySelector(sel) as HTMLElement | null)?.focus()); }
  private scrollCursor(): void { setTimeout(() => this.host.nativeElement.querySelector('tr.sel')?.scrollIntoView?.({ block: 'nearest' })); }
  /** The row after this one stays chosen when this one goes. */
  private stepFrom(key: string): void { const all = this.keys(), i = all.indexOf(key); this.chosen.set(all[i + 1] ?? all[i - 1] ?? ''); }

  // ── clear dates ──

  /** A date typed in the row. While the year is typed the browser gives years like 0202: those wait. */
  async setClear(e: BankEntry, v: string, box?: HTMLInputElement): Promise<void> {
    if (!/^2\d{3}-\d{2}-\d{2}$/.test(v) || !this.canEdit() || this.busy()) return;
    this.busy.set(true);
    const inBox = !!box && document.activeElement === box, r = await firstValueFrom(this.api.bankRecClear(this.ledgerId(), e.key, v)).catch(() => null);
    this.busy.set(false);
    if (!r?.success) { this.toasts.flash(r?.message || 'Could not save the date.', 'error'); if (box) box.value = ''; return; }
    this.lastDate = v;
    this.stepFrom(e.key);
    const next = this.chosen();
    this.toasts.flash(`${voucherText(e)} is cleared on ${dmy(v)}.`, 'success');
    this.load();
    if (inBox) setTimeout(() => { if (this.chosen() === next) this.focus('tr.sel .cd'); }, 400);
  }
  openOlder(): void { this.formError.set(''); this.older.set({ upTo: '', count: null }); this.focus('[name=upTo]'); }
  async setUpTo(v: string): Promise<void> {
    this.formError.set('');
    this.older.set({ upTo: v, count: null });
    if (!/^2\d{3}-\d{2}-\d{2}$/.test(v)) return;
    const r = await firstValueFrom(this.api.bankRecClearOlder(this.ledgerId(), v, null)).catch(() => null);
    if (this.older()?.upTo !== v) return;
    if (r?.success) this.older.set({ upTo: v, count: r.data ?? 0 }); else this.formError.set(r?.message || 'Could not count the entries.');
  }
  async saveOlder(): Promise<void> {
    const o = this.older();
    if (!o?.count || this.busy()) return;
    this.busy.set(true);
    const r = await firstValueFrom(this.api.bankRecClearOlder(this.ledgerId(), o.upTo, o.count)).catch(() => null);
    this.busy.set(false);
    if (!r?.success) { this.formError.set(r?.message || 'Could not clear them.'); return; }
    this.older.set(null);
    this.toasts.flash(`${entriesText(r.data ?? 0)} cleared on their own date.`, 'success');
    this.load();
  }

  // ── entry from before the books ──

  openOld(): void { this.formError.set(''); this.old.set({ date: '', received: false, party: '', refNo: '', amount: '' }); this.focus('[name=oldDate]'); }
  setOld(x: Partial<{ date: string; received: boolean; party: string; refNo: string; amount: string }>): void { const o = this.old(); if (o) { this.old.set({ ...o, ...x }); this.formError.set(''); } }
  async saveOld(): Promise<void> {
    const o = this.old();
    if (!o || this.busy()) return;
    const amount = Number(o.amount.replace(/,/g, ''));
    if (!o.date) return this.formError.set('Enter the date.');
    if (!o.party.trim()) return this.formError.set('Enter the party.');
    if (!(amount > 0)) return this.formError.set('Enter the amount.');
    this.busy.set(true);
    const r = await firstValueFrom(this.api.bankRecOldSave({ ledgerId: this.ledgerId(), date: o.date, received: o.received, party: o.party.trim(), refNo: o.refNo.trim() || null, amount })).catch(() => null);
    this.busy.set(false);
    if (!r?.success) return this.formError.set(r?.message || 'Could not save it.');
    this.old.set(null);
    this.chosen.set(`o:${r.data}`);
    this.toasts.flash('The entry is added. No voucher is made.', 'success');
    this.load();
  }
  async removeOld(e: BankEntry): Promise<void> {
    if (!this.canEdit() || this.busy() || !(await this.dialogs.confirm({ title: 'Remove this entry?', message: `${e.party}, ${smoney(+e.paid || +e.received)}: it goes out of Not cleared. The opening balance does not change.`, okText: 'Remove', cancelText: 'Cancel' }))) return;
    await this.after(this.api.bankRecOldRemove(this.ledgerId(), e.oldEntryId), 'Removed.');
  }
  private async after(call: ReturnType<FinanceService['bankRecUndo']>, said: string): Promise<boolean> {
    this.busy.set(true);
    const r = await firstValueFrom(call).catch(() => null);
    this.busy.set(false);
    if (!r?.success) { this.toasts.flash(r?.message || 'Could not do it.', 'error'); this.load(); return false; }
    this.toasts.flash(said, 'success');
    this.load();
    return true;
  }

  // ── the lines of the statement ──

  async same(l: BankLine): Promise<void> { if (l.perhaps && this.canEdit() && !this.busy()) { this.stepFrom(`l${l.lineId}`); await this.after(this.api.bankRecSame(this.ledgerId(), l.lineId, [l.perhaps.key]), `Matched with ${voucherText(l.perhaps)}.`); } }
  openChoose(l: BankLine): void {
    this.pick(`l${l.lineId}`);
    this.formError.set(''); this.choices.set(null); this.picked.set([]); this.choiceFind.set('');
    this.choosing.set(l);
    if (!this.canEdit()) { this.choices.set([]); return; }
    this.api.bankRecChoices(this.ledgerId(), l.lineId).subscribe({
      next: r => { if (this.choosing()?.lineId !== l.lineId) return; if (!r.success) this.formError.set(r.message); this.choices.set(r.data ?? []); if (l.perhaps && r.data?.some(e => e.key === l.perhaps!.key)) this.picked.set([l.perhaps.key]); },
      error: () => { this.choices.set([]); this.formError.set('Could not load the entries.'); },
    });
    this.focus('[name=choiceFind]');
  }
  togglePick(key: string): void { const p = this.picked(); this.formError.set(''); this.picked.set(p.includes(key) ? p.filter(x => x !== key) : [...p, key]); }
  async saveChoose(): Promise<void> {
    const l = this.choosing();
    if (!l || this.busy() || !this.canEdit()) return;
    if (!this.picked().length) return this.formError.set('Choose an entry of the books first.');
    if (this.pickedLeft()) return this.formError.set('The chosen entries are not the amount of the line.');
    this.busy.set(true);
    const r = await firstValueFrom(this.api.bankRecSame(this.ledgerId(), l.lineId, this.picked())).catch(() => null);
    this.busy.set(false);
    if (!r?.success) return this.formError.set(r?.message || 'Could not save it.');
    this.stepFrom(`l${l.lineId}`);
    this.choosing.set(null);
    this.toasts.flash('Matched.', 'success');
    this.load();
  }
  async undo(r: BankCleared): Promise<void> { if (this.canEdit() && !this.busy()) await this.after(this.api.bankRecUndo(this.ledgerId(), r.matchId), `${voucherText(r)} is open again.`); }

  // ── import ──

  async openImport(): Promise<void> {
    if (!this.canImport() || !this.data()) return;
    this.importing.set({ name: '', sheet: null, templateId: this.account()?.templateId ?? 0, read: null, preview: null, problem: '', over: false, form: null });
    this.files.set(null);
    this.focus('.fdrop');
    this.api.bankStatements(this.ledgerId()).subscribe({ next: r => this.files.set(r.data ?? []), error: () => this.files.set([]) });
    await this.loadTemplates();
  }
  private async loadTemplates(): Promise<void> { const r = await firstValueFrom(this.api.bankTemplates()).catch(() => null); this.templates.set(r?.data?.templates ?? []); }
  closeImport(): void { if (!this.busy()) this.importing.set(null); }
  private show(x: Partial<ImportBox>): void { const i = this.importing(); if (i) this.importing.set({ ...i, ...x }); }
  dragOver(e: DragEvent, over: boolean): void { e.preventDefault(); if (this.importing()?.over !== over) this.show({ over }); }
  drop(e: DragEvent): void { e.preventDefault(); void this.choose(e.dataTransfer?.files ?? null); }
  async choose(list: ArrayLike<File> | null, box?: HTMLInputElement): Promise<void> {
    const f = Array.from(list ?? [])[0];
    if (box) setTimeout(() => box.value = '');      // the same file can be chosen again
    if (!f || !this.importing() || this.busy()) return;
    this.busy.set(true);
    const r = await readFile(f);
    this.busy.set(false);
    this.show({ name: f.name, sheet: r.problem ? null : r.sheet, read: null, preview: null, problem: r.problem, over: false });
    if (!r.problem) await this.check();
  }
  async setTemplate(id: number): Promise<void> { this.show({ templateId: id }); await this.check(); }
  /** Reads the file with the template and asks the server which lines are new. */
  private async check(): Promise<void> {
    const i = this.importing();
    if (!i?.sheet) return;
    const t = this.templates().find(x => x.templateId === i.templateId);
    if (!t) { this.show({ templateId: 0, read: null, preview: null, problem: '' }); return; }
    const read = readStatement(i.sheet, t);
    this.show({ read, preview: null, problem: read.problem });
    if (read.problem) return;
    this.busy.set(true);
    const r = await firstValueFrom(this.api.bankImportPreview({ ledgerId: this.ledgerId(), templateId: t.templateId, fileName: i.name, lines: read.lines })).catch(() => null);
    this.busy.set(false);
    this.show(r?.success && r.data ? { preview: r.data } : { problem: r?.message || 'Could not check the file.' });
  }
  async templateSaved(id: number): Promise<void> { await this.loadTemplates(); this.show({ form: null, templateId: id }); await this.check(); }
  async saveImport(): Promise<void> {
    const i = this.importing();
    if (!i?.preview?.lines || !i.read || this.busy()) return;
    this.busy.set(true);
    const r = await firstValueFrom(this.api.bankImport({ ledgerId: this.ledgerId(), templateId: i.templateId, fileName: i.name, lines: i.read.lines })).catch(() => null);
    this.busy.set(false);
    if (!r?.success || !r.data) { this.show({ problem: r?.message || 'Could not import the file.' }); return; }
    this.importing.set(null);
    this.toasts.flash(`${r.data.lines} line${r.data.lines === 1 ? '' : 's'} imported, ${r.data.matched} matched by number.`, 'success');
    const last = ymd(r.data.to);
    if (last > this.to()) this.to.set(last);
    this.find.set(''); this.tab.set('lines'); this.most.set(PAGE);
    this.load();
  }
  async takeBack(s: BankStatement): Promise<void> {
    if (this.busy() || !(await this.dialogs.confirm({ title: `Take back ${s.fileName}?`, message: `Its ${s.lines} lines go out of the page${s.matched ? `, and what ${s.matched} of them had cleared is open again` : ''}. No voucher is changed.`, okText: 'Take back', cancelText: 'Cancel' }))) return;
    if (await this.after(this.api.bankImportTakeBack(this.ledgerId(), s.statementId), 'The import is taken back.')) this.importing.set(null);
  }
  toTemplates(): void { this.router.navigate(['/finance/banking/templates'], { queryParams: { b: this.ledgerId() || null } }); }

  // ── to the vouchers ──

  private back(at: string, line?: number): Record<string, string> {
    return { back: this.router.serializeUrl(this.router.createUrlTree([], { relativeTo: this.route, queryParams: { ...this.params(), at, line: line ?? null } })), backName: 'Bank Reconciliation' };
  }
  openEntry(e: BankEntry, at: string): void {
    if (!e.voucherId || !e.voucherTypeId) return;
    const right = VOUCHER_RIGHT[e.voucherTypeId], t = right ? { path: VOUCHER_PATH[e.voucherTypeId], right: right as string, param: 'open', id: e.voucherId } : docTarget({ voucherId: e.voucherId, voucherTypeId: e.voucherTypeId, transferId: null });
    if (!t) return;
    if (!(this.me() as unknown as Record<string, { view?: boolean } | undefined>)?.[t.right]?.view) { this.toasts.flash(`You do not have View on the page of ${e.voucherNo}.`, 'error'); return; }
    // a voucher opens in its own branch only
    if (e.locationId !== this.data()?.locationId) { this.toasts.flash(`${e.voucherNo} is of ${e.branchName}: change to that branch at the top, then open it.`, 'error'); return; }
    this.router.navigate([t.path], { queryParams: { [t.param]: t.id, ...this.back(at) } });
  }
  /** A new voucher with the account, day, amount and number of the line. It is matched with the line when it is saved. */
  enter(l: BankLine, contra = false): void {
    const type = contra ? VOUCHER_TYPE.contra : +l.deposited ? VOUCHER_TYPE.receipt : VOUCHER_TYPE.payment;
    if (!mayMake(this.me(), type)) { this.toasts.flash(`You do not have Create on Finance › ${contra ? 'Contra' : +l.deposited ? 'Receipt' : 'Payment'}.`, 'error'); return; }
    const i = instrumentIn(l.text, l.refNo);
    this.router.navigate([VOUCHER_PATH[type]], { queryParams: { open: 'new', ledger: this.ledgerId(), date: ymd(l.date), amount: (+l.deposited || +l.withdrawn).toFixed(2), side: +l.deposited ? 'D' : 'C', ins: i.type, insNo: i.no, narr: l.text.slice(0, 200), ...this.back(`l${l.lineId}`, l.lineId) } });
  }

  // ── keys ──

  /** A box is open: the page behind it waits. */
  readonly open = computed(() => !!(this.importing() || this.choosing() || this.old() || this.older()));
  closeBox(): void { if (this.busy()) return; this.choosing.set(null); this.old.set(null); this.older.set(null); this.importing.set(null); }
  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (this.loading() || this.error() || this.dialogs.state() || this.importing()?.form) return;
    const t = e.target as HTMLElement | null, typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? ''), inFind = !!t?.classList?.contains('find-box'), inDate = !!t?.classList?.contains('cd');
    const fire = (run: () => void) => { e.preventDefault(); run(); };
    if (this.open()) {
      if (e.key === 'Escape') return fire(() => this.closeBox());
      if (e.altKey || /^F\d+$/.test(e.key)) e.preventDefault();      // the page behind waits
      return;
    }
    if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'e') return fire(() => this.onExcel());      // before defaultPrevented: the toolbar takes Alt+E
    if (e.defaultPrevented) return;
    if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'i') return fire(() => void this.openImport());
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    if (e.key === 'F2') return fire(() => this.focus('[name=to]'));
    const line = this.tab() === 'lines' ? this.foundLines().find(l => `l${l.lineId}` === this.cur()) : undefined;
    if (line && (e.key === 'F4' || e.key === 'F5' || e.key === 'F6')) return fire(() => {
      if (e.key === 'F4') this.enter(line, true);
      else if ((e.key === 'F6') === !!+line.deposited) this.enter(line);
      else this.toasts.flash(+line.deposited ? 'The bank received this: F6 enters the receipt.' : 'The bank paid this: F5 enters the payment.', 'error');
    });
    if (typing && !inFind && !(inDate && e.key === 'Escape')) return;
    if (inDate) return fire(() => t!.blur());
    const all = this.keys(), n = all.length, i = all.indexOf(this.cur()), move = (to: number) => fire(() => { this.pick(all[Math.max(0, Math.min(n - 1, to))]); this.scrollCursor(); });
    if (e.key === 'ArrowDown' && n) return move(i + 1);
    if (e.key === 'ArrowUp' && n) return move(i - 1);
    if (e.key === 'PageDown' && n) return move(i + 15);
    if (e.key === 'PageUp' && n) return move(i - 15);
    if (e.key === 'Home' && n && !inFind) return move(0);
    if (e.key === 'End' && n && !inFind) return move(n - 1);
    if (e.key === 'Escape' && this.find()) return fire(() => this.setFind(''));
    if (t?.closest?.('button, a') || !n) return;
    if (e.key === ' ' && !inFind && this.tab() === 'open' && this.canEdit()) return fire(() => { const x = this.foundEntries().find(r => r.key === this.cur()); if (x) void this.setClear(x, this.lastDate || (this.to() < this.today ? this.to() : this.today)); });
    if (e.key === 'Enter') return fire(() => {
      const k = this.cur();
      if (line) this.openChoose(line);
      else if (this.tab() === 'open') { const x = this.foundEntries().find(r => r.key === k); if (x) this.openEntry(x, k); }
      else { const x = this.cleared()?.rows.find(r => `m${r.matchId}|${r.key}` === k); if (x) this.openEntry(x, k); }
    });
  }

  // ── print and Excel ──

  private entryCells(e: BankEntry): Cell[] { return [dmy(e.date), voucherText(e), e.party ?? '', refText(e), e.branchName ?? '', +e.paid || null, +e.received || null]; }
  private readonly entryHeads = [{ title: 'Date' }, { title: 'Voucher' }, { title: 'Party' }, { title: 'Cheque / reference' }, { title: 'Branch' }, { title: 'Paid', money: true }, { title: 'Received', money: true }];
  /** The rows of the statement: from the books to the bank. */
  steps(): [string, string][] {
    const d = this.data()!, net = +d.linesNet;
    return [['Balance in the books', bookText(+d.bookBalance, smoney)], [`Add: paid, not yet at the bank (${d.paidCount})`, smoney(+d.paid)], [`Less: received, not yet at the bank (${d.receivedCount})`, smoney(+d.received)],
      ...(+d.ahead ? [[`At the bank already, voucher dated later (${d.aheadEntries.length})`, `${+d.ahead < 0 ? '- ' : ''}${smoney(Math.abs(+d.ahead))}`] as [string, string]] : []), ['The bank should have', bankText(+d.shouldBe, smoney)],
      ...(d.bankBalance === null ? [] : [[`In the statement, not in the books or not matched (${d.lineCount})`, `${net < 0 ? '- ' : ''}${smoney(Math.abs(net))}`], ...(+(d.notExplained ?? 0) ? [['Not explained', `${+d.notExplained! < 0 ? '- ' : ''}${smoney(Math.abs(+d.notExplained!))}`]] : []),
        [`Balance in the bank statement${d.bankDate ? ', ' + dmy(d.bankDate) : ''}`, bankText(+d.bankBalance, smoney)]] as [string, string][])];
  }
  private lineRows(lines: BankLine[]): Cell[][] { return lines.map(l => [dmy(l.date), l.text, l.refNo ?? '', +l.withdrawn || null, +l.deposited || null, l.perhaps ? `Perhaps ${voucherText(l.perhaps)}, ${dmy(l.perhaps.date)}` : '']); }
  private readonly lineHeads = [{ title: 'Date' }, { title: 'In the bank statement' }, { title: 'Reference' }, { title: 'Withdrawn', money: true }, { title: 'Deposited', money: true }, { title: 'In the books' }];
  private clearedRows(): Cell[][] { return (this.cleared()?.rows ?? []).map(r => [r.clearDate ? dmy(r.clearDate) : '', ...this.entryCells(r), howText(r)]); }
  private readonly clearedHeads = [{ title: 'Cleared on' }, ...this.entryHeads, { title: 'How' }];

  /** The list Cleared comes in parts: print and Excel take all of it (at most 5,000). */
  private async allCleared(): Promise<void> {
    for (let c = this.cleared(); c && c.rows.length < Math.min(c.total, 5000); c = this.cleared()) {
      const r = await firstValueFrom(this.api.bankRecCleared(this.ledgerId(), this.to(), this.find().trim() || null, c.rows.length)).catch(() => null);
      if (!r?.data?.rows.length) return;
      this.cleared.set({ total: r.data.total, rows: [...c.rows, ...r.data.rows] });
    }
  }
  onPrint(): void { if (this.canPrint()) this.printer.print(() => this.printDoc()); }
  /** Cleared prints its list; the other tabs print the reconciliation statement of the day. */
  async printDoc(): Promise<FinancePrintDoc> {
    const d = this.data()!, name = this.account()?.name ?? '', text = (rows: Cell[][]) => rows.map(r => ({ cells: r.map(v => v === null ? '' : typeof v === 'number' ? smoney(v) : v) }));
    const cols = (h: { title: string; money?: boolean }[]) => h.map(x => ({ title: x.title, right: !!x.money }));
    if (this.tab() === 'cleared') await this.allCleared();
    if (this.tab() === 'cleared') return { title: 'Bank Reconciliation: Cleared', subtitle: `${name} · up to ${dmy(d.to)}`, landscape: true, blocks: [{ kind: 'table', columns: cols(this.clearedHeads), rows: text(this.clearedRows()) }] };
    const strong = (l: string) => /^(Balance|The bank)/.test(l), total = (n: string, paid: number, received: number) => ({ cls: 'total', cells: [n, '', '', '', '', this.amt(paid), this.amt(received)] });
    return {
      title: 'Bank Reconciliation Statement', subtitle: `${name} · as on ${dmy(d.to)}`,
      blocks: [{ kind: 'table', columns: [{ title: '' }, { title: 'Amount', right: true }], rows: this.steps().map(([a, b]) => ({ cls: strong(a) ? 'total' : undefined, cells: [a, b] })) },
        ...(d.entries.length ? [{ kind: 'table' as const, heading: `Not cleared (${d.entryCount})`, columns: cols(this.entryHeads), rows: [...text(d.entries.map(e => this.entryCells(e))), total('Not cleared', +d.paid, +d.received)] }] : []),
        ...(d.aheadEntries.length ? [{ kind: 'table' as const, heading: 'At the bank already, voucher dated later', columns: cols(this.entryHeads), rows: text(d.aheadEntries.map(e => this.entryCells(e))) }] : []),
        ...(d.lines.length ? [{ kind: 'table' as const, heading: `In the statement, not in the books or not matched (${d.lineCount})`, columns: cols(this.lineHeads), rows: text(this.lineRows(d.lines)) }] : [])],
    };
  }
  async onExcel(): Promise<void> {
    if (!this.canPrint()) return;
    const d = this.data()!, tab = this.tab(), heads: { title: string; money?: boolean }[] = tab === 'open' ? this.entryHeads : tab === 'lines' ? this.lineHeads : this.clearedHeads;
    if (tab === 'cleared') await this.allCleared();
    const rows = tab === 'open' ? this.foundEntries().map(e => this.entryCells(e)) : tab === 'lines' ? this.lineRows(this.foundLines()) : this.clearedRows();
    try {
      await exportExcel({
        key: 'bankrec', title: `Bank Reconciliation: ${{ open: 'Not cleared', lines: 'Bank statement', cleared: 'Cleared' }[tab]}`, filters: [this.account()?.name, `as on ${dmy(d.to)}`, this.find().trim() ? `"${this.find().trim()}"` : ''].filter(Boolean).join(' · '), companyName: '',
        columns: heads.map((h, i) => ({ key: `c${i}`, title: h.title, ...(h.money ? { kind: 'money' as const } : {}) })), rows: rows.map(r => Object.fromEntries(r.map((v, i) => [`c${i}`, v]))),
        fileName: `Bank-reconciliation-${tab === 'open' ? 'not-cleared' : tab === 'lines' ? 'statement' : 'cleared'}-${ymd(d.to)}.xlsx`,
      });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }
}
