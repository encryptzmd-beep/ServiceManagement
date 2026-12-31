import { ChangeDetectionStrategy, Component, ElementRef, HostListener, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { BankAccount, BankTemplate } from '../../Models/BankRecModels';
import { FinanceService } from '../../Services/finance-service';
import { dmy } from '../finance-vouchers-component/voucher-rules';
import { AMOUNT_KINDS, Column, DATE_ORDERS, Sheet, columnsOf, guessColumns, guessTitleRow, newTemplate, readFile, readStatement, titlesOf } from './bank-statement-rules';
import { smoney } from './gst-register-rules';

/** A Statement template: made from a sample file of the bank, which is only read here (mock docs/mockups/finance-bank-reconciliation.html, 3a). */
@Component({
  selector: 'app-bank-template-form',
  standalone: true,
  templateUrl: './bank-template-form.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-gstr1-component.scss', './finance-gstr2b-component.scss', './bank-template-form.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BankTemplateFormComponent implements OnInit {
  private api = inject(FinanceService);
  private host = inject(ElementRef<HTMLElement>);
  /** null = a new one. */
  readonly template = input<BankTemplate | null>(null);
  readonly banks = input<BankAccount[]>([]);
  /** The file that is being imported, when the form is opened from there. */
  readonly sample = input<{ name: string; sheet: Sheet } | null>(null);
  /** The account that is imported: a new template is for it. */
  readonly account = input(0);
  readonly saved = output<number>();
  readonly closed = output<void>();

  readonly orders = DATE_ORDERS;
  readonly kinds = AMOUNT_KINDS;
  readonly dmy = dmy;
  readonly amt = (n: number | null): string => n ? smoney(n) : '';
  readonly bal = (n: number | null): string => n === null ? '' : n < 0 ? `${smoney(-n)} Dr` : smoney(n);
  readonly form = signal<BankTemplate>(newTemplate());
  readonly file = signal<{ name: string; sheet: Sheet } | null>(null);
  /** The row of the titles, from 0; -1 = not found. */
  readonly row = signal(-1);
  readonly busy = signal(false);
  readonly problem = signal('');
  readonly fileProblem = signal('');

  readonly columns = computed(() => columnsOf(this.form().amountKind));
  readonly titles = computed(() => { const f = this.file(); return f && this.row() >= 0 ? titlesOf(f.sheet[this.row()]).filter(Boolean) : []; });
  readonly read = computed(() => {
    const f = this.file(), t = this.form();
    return !f || this.row() < 0 || this.columns().some(c => c.must && !t[c.key]) ? null : readStatement(f.sheet, t, this.row());
  });

  ngOnInit(): void {
    const t = this.template();
    this.form.set(t ? { ...t, accounts: [...t.accounts] } : { ...newTemplate(), accounts: this.account() ? [this.account()] : [] });
    const s = this.sample();
    if (s) this.take(s);
    setTimeout(() => (this.host.nativeElement.querySelector('[name=name]') as HTMLElement | null)?.focus());
  }
  /** The titles of the template in the file; when they are not there, the row that looks like titles, and the columns by their names. */
  private take(s: { name: string; sheet: Sheet }): void {
    this.file.set(s);
    const f = this.form(), known = f.colDate ? readStatement(s.sheet, f).titleRow : -1, row = known >= 0 ? known : guessTitleRow(s.sheet);
    this.row.set(row);
    this.fileProblem.set(row < 0 ? 'The row with the titles was not found. Type its number.' : '');
    if (row >= 0) this.fit(row);
  }
  /** Keeps what is a title of this row, and guesses the rest. */
  private fit(row: number): void {
    const titles = titlesOf(this.file()!.sheet[row]).filter(Boolean), f = this.form(), g = guessColumns(titles), has = (x: string | null) => !!x && titles.some(t => t.toLowerCase() === x.toLowerCase());
    const amounts = has(f.colOut) || has(f.colAmount) ? f.amountKind : g.amountKind;
    const next: BankTemplate = { ...f, amountKind: amounts };
    for (const c of ['colDate', 'colText', 'colRef', 'colOut', 'colIn', 'colAmount', 'colSide', 'colBalance'] as Column[]) next[c] = has(f[c]) ? f[c] : g[c];
    this.form.set(next);
  }
  async choose(list: ArrayLike<File> | null, box: HTMLInputElement): Promise<void> {
    const f = Array.from(list ?? [])[0];
    setTimeout(() => box.value = '');
    if (!f || this.busy()) return;
    this.busy.set(true);
    const r = await readFile(f);
    this.busy.set(false);
    if (r.problem) { this.fileProblem.set(r.problem); return; }
    this.take({ name: f.name, sheet: r.sheet });
  }
  setRow(v: string): void {
    const n = Math.floor(+v) - 1, s = this.file()?.sheet;
    if (!s || n < 0 || n >= s.length) return;
    this.row.set(n);
    this.fileProblem.set('');
    this.fit(n);
  }
  set(x: Partial<BankTemplate>): void { this.form.set({ ...this.form(), ...x }); this.problem.set(''); }
  setColumn(k: Column, v: string): void { this.set({ [k]: v || null }); }
  setKind(k: number): void { this.set({ amountKind: k }); if (this.file() && this.row() >= 0) { const g = guessColumns(this.titles()), f = this.form(); if (k === 1) this.set({ colOut: f.colOut ?? g.colOut, colIn: f.colIn ?? g.colIn }); else this.set({ colAmount: f.colAmount ?? g.colAmount, colSide: f.colSide ?? g.colSide }); } }
  toggle(id: number): void { const a = this.form().accounts; this.set({ accounts: a.includes(id) ? a.filter(x => x !== id) : [...a, id] }); }
  /** A column of the template that the sample does not have stays in the list, so it can be seen. */
  missing(v: string | null): boolean { return !!v && !this.titles().some(t => t.toLowerCase() === v.toLowerCase()); }
  same(a: string, b: string | null): boolean { return !!b && a.toLowerCase() === b.toLowerCase(); }

  async save(): Promise<void> {
    if (this.busy()) return;
    const f = this.form(), must = this.columns().find(c => c.must && !f[c.key]?.trim());
    if (!f.name.trim()) { this.problem.set('Enter a name for the template.'); return; }
    if (must) { this.problem.set(`Choose the column of ${must.name}.`); return; }
    if (this.read()?.problem) { this.problem.set('The sample cannot be read with this template yet: ' + this.read()!.problem); return; }
    this.busy.set(true);
    const r = await firstValueFrom(this.api.bankTemplateSave(f)).catch(() => null);
    this.busy.set(false);
    if (!r?.success) { this.problem.set(r?.message || 'Could not save the template.'); return; }
    this.saved.emit(r.data!);
  }
  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); if (!this.busy()) this.closed.emit(); }
    else if (e.ctrlKey && e.key.toLowerCase() === 'a' && !/^(INPUT|TEXTAREA)$/.test((e.target as HTMLElement)?.tagName ?? '')) { e.preventDefault(); void this.save(); }
  }
}
