import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { forkJoin } from 'rxjs';
import { AccountGroupDto, CustomFieldDto, FinanceAuditDto } from '../../Models/FinanceModels';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { FinanceHistoryComponent } from '../finance-shell-component/finance-history';
import { groupTree } from '../finance-ledgers-component/finance-masters';
import { TransactionMode } from '../shared/transaction-toolbar/transaction-toolbar';
import { CUSTOM_KINDS, MAX_ACTIVE_FIELDS, kindName, optionsOf } from './custom-fields';
import { DialogService } from '../../Services/dialog-service';

export interface CustomFieldForm {
  customFieldId: number; label: string; kind: number; options: string; groupId: number | null; isRequired: boolean; isActive: boolean;
  version?: number | null; usedBy: number;
}

/** The same checks the API makes, so the form says what is wrong before saving. */
export function customFieldProblem(f: CustomFieldForm, fields: CustomFieldDto[]): string | null {
  const label = f.label.trim();
  if (!label) return 'Enter the label.';
  if (label.length > 40) return 'The label is at most 40 characters.';
  if (fields.some(x => x.customFieldId !== f.customFieldId && x.label.toLowerCase() === label.toLowerCase())) return `"${label}" is already a custom field.`;
  if (f.kind === 4 && !optionsOf(f.options).length) return 'Type the options of the list, one per line.';
  if (f.customFieldId === 0 && fields.filter(x => x.isActive).length >= MAX_ACTIVE_FIELDS) return 'Up to 20 custom fields can be active. Deactivate one first.';
  return null;
}

/**
 * Finance Settings › Custom fields: the tenant's own fields on ledgers (the ledger form's More details).
 * Shown inside Finance Settings, whose toolbar calls the actions below. Only the owner changes them;
 * the API checks it again and audits every change (entity CustomField).
 */
@Component({
  selector: 'app-finance-custom-fields',
  standalone: true,
  imports: [FormsModule, FinanceHistoryComponent],
  templateUrl: './finance-custom-fields-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-custom-fields-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceCustomFieldsComponent {
  private ask = inject(DialogService);
  private api = inject(FinanceService);
  private toasts = inject(ToastService);
  private host = inject(ElementRef<HTMLElement>);

  readonly owner = input(false);

  readonly kinds = CUSTOM_KINDS;
  readonly kindName = kindName;
  readonly max = MAX_ACTIVE_FIELDS;
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly fields = signal<CustomFieldDto[]>([]);
  readonly groups = signal<AccountGroupDto[]>([]);
  readonly showInactive = signal(false);
  readonly selectedId = signal<number | null>(null);
  readonly mode = signal<TransactionMode>('view');
  readonly form = signal<CustomFieldForm | null>(null);
  readonly formError = signal('');
  readonly history = signal<FinanceAuditDto[] | null>(null);

  readonly groupOptions = computed(() => groupTree(this.groups()).filter(n => n.group.isActive));
  readonly activeCount = computed(() => this.fields().filter(f => f.isActive).length);
  readonly shown = computed(() => this.fields().filter(f => f.isActive || this.showInactive()));
  readonly selected = computed(() => this.fields().find(f => f.customFieldId === this.selectedId()) ?? null);
  readonly editing = computed(() => this.mode() !== 'view');

  // ── what Finance Settings' toolbar shows ──
  readonly toolbarMode = computed<TransactionMode>(() => this.mode() === 'new' ? 'edit' : this.mode());
  readonly label = computed(() => this.mode() === 'new' ? 'New custom field' : this.selected()?.label ?? 'Custom fields');
  readonly canNew = computed(() => this.owner() && !this.editing() && !this.loading());
  readonly canEdit = computed(() => this.owner() && !this.editing() && !!this.selected());
  readonly canSave = computed(() => this.owner() && this.editing());
  readonly canCancel = computed(() => this.owner() && !this.editing() && !!this.selected());
  readonly cancelLabel = computed(() => this.selected()?.isActive === false ? 'Activate' : 'Deactivate');
  readonly position = computed(() => {
    const list = this.shown();
    const at = list.findIndex(f => f.customFieldId === this.selectedId());
    return { prev: at > 0 ? list[at - 1].customFieldId : null, next: at >= 0 && at < list.length - 1 ? list[at + 1].customFieldId : null };
  });

  constructor() { this.load(); }

  load(selectId?: number): void {
    forkJoin({ fields: this.api.getCustomFields(), groups: this.api.getGroups() }).subscribe({
      next: r => {
        this.loading.set(false);
        if (!r.fields.success) { this.error.set(r.fields.message || 'Could not load the custom fields.'); return; }
        this.fields.set(r.fields.data ?? []);
        this.groups.set(r.groups.data ?? []);
        const keep = selectId ?? this.selectedId();
        this.select(this.shown().some(f => f.customFieldId === keep) ? keep! : this.shown()[0]?.customFieldId ?? null);
      },
      error: () => { this.loading.set(false); this.error.set('Could not load the custom fields. Please try again.'); },
    });
  }

  select(id: number | null): void {
    if (this.editing()) return;
    this.selectedId.set(id);
    this.history.set(null);
    if (id) this.api.getAudit('CustomField', id).subscribe(r => this.history.set(r.success && r.data ? r.data : []));
  }

  forText(f: CustomFieldDto): string { return f.groupId ? f.groupName ?? 'One group' : 'All ledgers'; }
  usedText(n: number | undefined): string { return n ? `${n} ledger${n === 1 ? '' : 's'}` : '—'; }

  // ── actions (called by Finance Settings' toolbar) ──

  onNew(): void {
    if (!this.canNew()) return;
    this.form.set({ customFieldId: 0, label: '', kind: 1, options: '', groupId: null, isRequired: false, isActive: true, usedBy: 0 });
    this.formError.set('');
    this.mode.set('new');
    this.focus('cfLabel');
  }

  onEdit(): void {
    const f = this.selected();
    if (!this.canEdit() || !f) return;
    this.form.set({ customFieldId: f.customFieldId, label: f.label, kind: f.kind, options: f.options ?? '', groupId: f.groupId ?? null,
      isRequired: f.isRequired, isActive: f.isActive, version: f.version, usedBy: f.usedBy ?? 0 });
    this.formError.set('');
    this.mode.set('edit');
    this.focus('cfLabel');
  }

  onDiscard(): void { this.form.set(null); this.formError.set(''); this.mode.set('view'); }

  onSave(): void {
    const f = this.form();
    if (!f || !this.canSave() || this.busy()) return;
    const problem = customFieldProblem(f, this.fields());
    if (problem) { this.formError.set(problem); return; }
    this.save({ ...f, label: f.label.trim(), options: f.kind === 4 ? optionsOf(f.options).join('\n') : '' });
  }

  async onCancelDoc(): Promise<void> {
    const f = this.selected();
    if (!f || !this.canCancel()) return;
    const on = !f.isActive;
    if (!(await this.ask.confirm(`${on ? 'Activate' : 'Deactivate'} ${f.label}?${on ? '' : ' It leaves the ledger form; its values are kept.'}`))) return;
    this.save({ customFieldId: f.customFieldId, label: f.label, kind: f.kind, options: f.options ?? '', groupId: f.groupId ?? null,
      isRequired: f.isRequired, isActive: on, version: f.version, usedBy: f.usedBy ?? 0 });
  }

  private save(body: CustomFieldForm): void {
    this.busy.set(true);
    this.api.saveCustomField({ ...body, options: body.options || null } as Partial<CustomFieldDto>).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { if (this.editing()) this.formError.set(r.message || 'Not saved.'); else this.toasts.flash(r.message || 'Not saved.', 'error'); return; }
        this.toasts.flash(r.message || 'Custom field saved.');
        if (!body.isActive) this.showInactive.set(true);
        this.onDiscard();
        this.load(r.data ?? undefined);
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not saved.', 'error'); },
    });
  }

  /** ↑ ↓ buttons: the order of the ledger form. */
  move(f: CustomFieldDto, direction: -1 | 1, e?: Event): void {
    e?.stopPropagation();
    if (!this.owner() || this.editing() || this.busy()) return;
    this.busy.set(true);
    this.api.moveCustomField(f.customFieldId, direction).subscribe({
      next: r => { this.busy.set(false); if (!r.success) { this.toasts.flash(r.message || 'Not moved.', 'error'); return; } this.load(f.customFieldId); },
      error: () => { this.busy.set(false); this.toasts.flash('Not moved.', 'error'); },
    });
  }

  onPrevious(): void { const id = this.position().prev; if (id) this.select(id); }
  onNext(): void { const id = this.position().next; if (id) this.select(id); }

  patch(change: Partial<CustomFieldForm>): void {
    const f = this.form();
    if (!f) return;
    this.form.set({ ...f, ...change });
    this.formError.set('');
  }

  /** For the History timeline (keeps `this`). */
  readonly historyOf = (a: FinanceAuditDto) => {
    try {
      return (JSON.parse(a.changes || '[]') as { field: string; old: unknown; new: unknown }[]).map(c => {
        const t = (v: unknown) => v === '' || v == null ? '—' : c.field === 'Required' || c.field === 'Active' ? (String(v) === '1' ? 'Yes' : 'No') : String(v);
        return { field: c.field, old: t(c.old), new: t(c.new) };
      });
    } catch { return []; }
  };

  private focus(name: string): void { setTimeout(() => (this.host.nativeElement.querySelector(`[name="${name}"]`) as HTMLElement | null)?.focus()); }
}
