import { ChangeDetectionStrategy, Component, HostListener, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { BankTemplate, BankTemplates } from '../../Models/BankRecModels';
import { FinanceMe } from '../../Models/FinanceModels';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { AMOUNT_KINDS, DATE_ORDERS } from './bank-statement-rules';
import { BankTemplateFormComponent } from './bank-template-form';

/** Finance › Banking › Bank Reconciliation › Statement templates (page 56): how the statement file of each bank is read. */
@Component({
  selector: 'app-finance-bank-templates',
  standalone: true,
  imports: [TransactionToolbarComponent, BankTemplateFormComponent],
  templateUrl: './finance-bank-templates-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-ledger-report-component.scss', '../finance-vouchers-component/finance-voucher-register-component.scss', './finance-stock-summary-component.scss', './finance-batch-expiry-component.scss', './finance-stock-analysis-component.scss', './finance-gross-profit-component.scss', './finance-gstr1-component.scss', './finance-gstr2b-component.scss', './finance-bank-rec-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceBankTemplatesComponent {
  private api = inject(FinanceService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private toasts = inject(ToastService);
  private dialogs = inject(DialogService);

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly refused = signal('');
  readonly me = signal<FinanceMe | null>(null);
  readonly data = signal<BankTemplates | null>(null);
  readonly at = signal(0);
  /** null = closed; template null = a new one. */
  readonly form = signal<{ template: BankTemplate | null } | null>(null);
  readonly canEdit = computed(() => !!this.me()?.bankRec?.edit);
  readonly rows = computed(() => this.data()?.templates ?? []);
  readonly cur = computed(() => this.rows()[Math.min(this.at(), this.rows().length - 1)] ?? null);

  constructor() { this.init(); }
  private async init(): Promise<void> {
    const me = await firstValueFrom(this.api.me()).catch(() => null);
    this.me.set(me?.data ?? null);
    this.loading.set(false);
    if (!me?.success || !me.data?.bankRec?.view) { this.error.set('You do not have View on Finance › Bank Reconciliation. Ask the owner to tick it in Users & Roles.'); return; }
    await this.load();
  }
  async load(select = 0): Promise<void> {
    const r = await firstValueFrom(this.api.bankTemplates()).catch(() => null);
    this.refused.set(r?.success ? '' : r?.message || 'Could not load the templates.');
    this.data.set(r?.data ?? null);
    if (select) this.at.set(Math.max(0, this.rows().findIndex(t => t.templateId === select)));
  }
  amounts(t: BankTemplate): string { return AMOUNT_KINDS.find(k => k.id === t.amountKind)?.name ?? ''; }
  dates(t: BankTemplate): string { return DATE_ORDERS.find(k => k.id === t.dateOrder)?.name ?? ''; }
  accounts(t: BankTemplate): string { return (this.data()?.banks ?? []).filter(b => t.accounts.includes(b.ledgerId)).map(b => b.name).join(', ') || '—'; }

  add(): void { if (this.canEdit() && this.data()) this.form.set({ template: null }); }
  edit(t: BankTemplate | null): void { if (t && this.canEdit()) this.form.set({ template: t }); }
  /** The same columns under another name; no account uses it yet. */
  copy(t: BankTemplate): void { if (this.canEdit()) this.form.set({ template: { ...t, templateId: 0, name: `${t.name} (copy)`.slice(0, 60), accounts: [] } }); }
  async saved(id: number): Promise<void> { this.form.set(null); this.toasts.flash('The template is saved.', 'success'); await this.load(id); }
  async remove(t: BankTemplate): Promise<void> {
    if (!this.canEdit() || this.busy() || !(await this.dialogs.confirm({ title: `Delete the template ${t.name}?`, message: t.accounts.length ? `${this.accounts(t)} will have no template. Imported statements stay.` : 'Imported statements stay.', okText: 'Delete', cancelText: 'Cancel' }))) return;
    this.busy.set(true);
    const r = await firstValueFrom(this.api.bankTemplateRemove(t.templateId)).catch(() => null);
    this.busy.set(false);
    this.toasts.flash(r?.success ? 'The template is deleted.' : r?.message || 'Could not delete it.', r?.success ? 'success' : 'error');
    await this.load();
  }
  back(): void { this.router.navigate(['/finance/banking/reconciliation'], { queryParams: { b: this.route.snapshot.queryParamMap.get('b') } }); }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (this.loading() || this.dialogs.state() || this.form() || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === 'Escape') { e.preventDefault(); this.back(); return; }
    if (/^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName ?? '')) return;
    const n = this.rows().length;
    if (e.key === 'ArrowDown' && n) { e.preventDefault(); this.at.set(Math.min(n - 1, this.at() + 1)); }
    else if (e.key === 'ArrowUp' && n) { e.preventDefault(); this.at.set(Math.max(0, this.at() - 1)); }
    else if (e.key === 'Enter' && !(e.target as HTMLElement)?.closest?.('button, a')) { e.preventDefault(); this.edit(this.cur()); }
  }
}
