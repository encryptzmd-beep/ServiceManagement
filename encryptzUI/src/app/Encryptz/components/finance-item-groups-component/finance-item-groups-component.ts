import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { forkJoin } from 'rxjs';
import { FinanceAuditDto } from '../../Models/FinanceModels';
import { ItemGroupTree, ItemGroupTreeRow } from '../../Models/PriceListModels';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { FinanceHistoryComponent } from '../finance-shell-component/finance-history';
import { FinancePrintService, PrintRow } from '../finance-shell-component/finance-print';
import { groupTree } from '../finance-items-component/item-rules';
import { categoryTag, descendants, groupProblem } from '../finance-price-lists-component/price-list-rules';
import { TransactionMode, TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';

interface GroupForm { itemGroupId: number; name: string; parentId: number | null; isActive: boolean; version: number | null; }

/**
 * Finance › Masters › Item Groups (page 24): the tree items are filed in. A group that is a product category
 * (or sub-category) keeps the same name on both sides: renaming it here renames the category and the products' text.
 * Keys: ↑ ↓ move, Enter opens the group's items, Alt+N new, Alt+E edit, Ctrl+A save, Esc discard, Alt+D deactivate, Ctrl+F find, Alt+P print.
 */
@Component({
  selector: 'app-finance-item-groups',
  standalone: true,
  imports: [FormsModule, TransactionToolbarComponent, FinanceHistoryComponent],
  templateUrl: './finance-item-groups-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-item-groups-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceItemGroupsComponent {
  private api = inject(FinanceService);
  private ask = inject(DialogService);
  private toasts = inject(ToastService);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);
  private router = inject(Router);

  readonly categoryTag = categoryTag;
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly canAdd = signal(false);
  readonly canChange = signal(false);
  readonly readOnly = computed(() => !this.canAdd() && !this.canChange());
  readonly data = signal<ItemGroupTree | null>(null);
  readonly find = signal('');
  readonly showInactive = signal(false);
  readonly selectedId = signal<number | null>(null);
  readonly history = signal<FinanceAuditDto[] | null>(null);
  readonly mode = signal<TransactionMode>('view');
  readonly form = signal<GroupForm | null>(null);
  readonly formError = signal('');

  readonly groups = computed(() => this.data()?.groups ?? []);
  readonly tree = computed(() => groupTree(this.groups()));
  /** The rows shown: the tree, without inactive groups unless asked, narrowed by find. */
  readonly rows = computed(() => {
    const q = this.find().trim().toLowerCase();
    return this.tree().filter(t => (this.showInactive() || t.group.isActive || t.group.itemGroupId === this.selectedId())
      && (!q || t.group.name.toLowerCase().includes(q)));
  });
  readonly totalItems = computed(() => (this.data()?.primaryCount ?? 0) + this.groups().filter(g => g.parentId == null).reduce((s, g) => s + g.totalCount, 0));
  readonly selected = computed(() => this.groups().find(g => g.itemGroupId === this.selectedId()) ?? null);
  readonly editing = computed(() => this.mode() !== 'view');
  readonly canSave = computed(() => this.editing() && (this.mode() === 'new' ? this.canAdd() : this.canChange()));
  /** The "Under" choices: every group but this one and its own sub-groups. */
  readonly parents = computed(() => {
    const f = this.form();
    const skip = f?.itemGroupId ? descendants(this.groups(), f.itemGroupId) : new Set<number>();
    return this.tree().filter(t => !skip.has(t.group.itemGroupId) && (t.group.isActive || t.group.itemGroupId === f?.parentId));
  });
  /** The note under the form when a category group is renamed. */
  readonly renameNote = computed(() => {
    const f = this.form();
    const old = f?.itemGroupId ? this.groups().find(g => g.itemGroupId === f.itemGroupId) : null;
    if (!f || !old || !old.categoryLevel || f.name.trim() === '' || f.name.trim() === old.name) return '';
    const what = old.categoryLevel === 1 ? 'category' : 'sub-category';
    return `Saving renames the ${what} "${old.name}" to "${f.name.trim()}" in Supply Chain › Products › Categories and on its products.`;
  });

  // ── toolbar ──
  readonly toolbarMode = computed<TransactionMode>(() => this.mode() === 'new' ? 'edit' : this.mode());
  readonly label = computed(() => this.mode() === 'new' ? 'New group' : this.selected()?.name ?? 'Item Groups');
  readonly canNew = computed(() => this.canAdd() && !this.editing());
  readonly canEdit = computed(() => this.canChange() && this.mode() === 'view' && !!this.selected());
  readonly canCancel = computed(() => this.canChange() && this.mode() === 'view' && !!this.selected());
  readonly cancelLabel = computed(() => this.selected()?.isActive === false ? 'Activate' : 'Deactivate');
  readonly position = computed(() => {
    const list = this.rows();
    const at = list.findIndex(r => r.group.itemGroupId === this.selectedId());
    return { prev: at > 0 ? list[at - 1].group.itemGroupId : null, next: at >= 0 && at < list.length - 1 ? list[at + 1].group.itemGroupId : null };
  });

  constructor() { this.load(); }

  load(selectId?: number): void {
    forkJoin({ me: this.api.me(), tree: this.api.itemGroupTree() }).subscribe({
      next: r => {
        this.loading.set(false);
        if (!r.tree.success || !r.tree.data) { this.error.set(r.tree.message || 'Could not load the item groups.'); return; }
        this.error.set('');
        this.canAdd.set(!!r.me.data?.itemGroups?.create);
        this.canChange.set(!!r.me.data?.itemGroups?.edit);
        this.data.set(r.tree.data);
        const keep = selectId ?? this.selectedId();
        this.select(keep && this.groups().some(g => g.itemGroupId === keep) ? keep : this.rows()[0]?.group.itemGroupId ?? null);
      },
      error: () => { this.loading.set(false); this.error.set('Could not load the item groups. Please try again.'); },
    });
  }

  select(id: number | null): void {
    if (this.editing()) return;
    this.selectedId.set(id);
    this.history.set(null);
    if (id) this.api.getAudit('ItemGroup', id).subscribe(r => { if (this.selectedId() === id) this.history.set(r.success && r.data ? r.data : []); });
  }

  setFind(v: string): void { this.find.set(v); }

  /** Finance › Masters › Items with the group (and its sub-groups); 0 = Primary. */
  openItems(id: number | null): void { void this.router.navigate(['/finance/masters/items'], { queryParams: { group: id ?? 0 } }); }

  // ── toolbar actions ──

  onNew(): void {
    if (!this.canNew()) return;
    this.form.set({ itemGroupId: 0, name: '', parentId: this.selected()?.isActive ? this.selected()!.itemGroupId : null, isActive: true, version: null });
    this.formError.set('');
    this.mode.set('new');
    this.focus('groupName');
  }

  onEdit(): void {
    const g = this.selected();
    if (!this.canEdit() || !g) return;
    this.form.set({ itemGroupId: g.itemGroupId, name: g.name, parentId: g.parentId, isActive: g.isActive, version: g.version });
    this.formError.set('');
    this.mode.set('edit');
    this.focus('groupName');
  }

  onDiscard(): void { this.form.set(null); this.formError.set(''); this.mode.set('view'); }

  patch(change: Partial<GroupForm>): void {
    const f = this.form();
    if (!f) return;
    this.form.set({ ...f, ...change });
    this.formError.set('');
  }

  onSave(): void {
    const f = this.form();
    if (!f || !this.canSave() || this.busy()) return;
    const problem = groupProblem(f, this.groups());
    if (problem) { this.formError.set(problem); return; }
    this.save({ ...f, name: f.name.trim() });
  }

  async onCancelDoc(): Promise<void> {
    const g = this.selected();
    if (!g || !this.canCancel()) return;
    const on = !g.isActive;
    const body: GroupForm = { itemGroupId: g.itemGroupId, name: g.name, parentId: g.parentId, isActive: on, version: g.version };
    const problem = groupProblem(body, this.groups());
    if (problem) { this.toasts.flash(problem, 'error'); return; }
    if (!(await this.ask.confirm(`${on ? 'Activate' : 'Deactivate'} ${g.name}?${on ? '' : ' It is no longer offered on the item form.'}`))) return;
    this.save(body);
  }

  private save(body: GroupForm): void {
    this.busy.set(true);
    this.api.itemGroupUpdate(body).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { if (this.editing()) this.formError.set(r.message || 'Not saved.'); else this.toasts.flash(r.message || 'Not saved.', 'error'); return; }
        this.toasts.flash(r.message || 'Group saved.');
        if (!body.isActive) this.showInactive.set(true);
        this.form.set(null);
        this.mode.set('view');
        this.load(r.data ?? undefined);
        if (r.data && r.data === this.selectedId()) this.select(r.data);
      },
      error: e => { this.busy.set(false); this.formError.set(e?.error?.message || 'Not saved.'); },
    });
  }

  onPrevious(): void { const id = this.position().prev; if (id) { this.select(id); this.scrollSel(); } }
  onNext(): void { const id = this.position().next; if (id) { this.select(id); this.scrollSel(); } }
  onFind(): void { setTimeout(() => (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus()); }

  /** Print (Alt+P): the tree as shown, inside the tenant's letterhead. Never the screen. */
  onPrint(): void {
    const rows: PrintRow[] = [
      { cells: ['Primary (no group)', String(this.data()?.primaryCount ?? 0), '', ''] },
      ...this.rows().map(t => ({ cells: ['\u00a0\u00a0\u00a0\u00a0'.repeat(t.depth) + t.group.name, String(t.group.itemCount), String(t.group.totalCount),
        [categoryTag(t.group.categoryLevel), t.group.isActive ? 'Active' : 'Inactive'].filter(x => x).join(' · ')] })),
    ];
    this.printer.print({
      title: 'Item Groups',
      subtitle: `${this.groups().length} groups · ${this.totalItems()} items`,
      blocks: [{ kind: 'table', columns: [{ title: 'Group' }, { title: 'Items', right: true }, { title: 'With sub-groups', right: true }, { title: 'Status' }], rows }],
    });
  }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented) return;
    if (e.key === 'Escape' && this.editing()) { e.preventDefault(); this.onDiscard(); return; }
    const t = e.target as HTMLElement | null;
    const inFind = !!t?.classList?.contains('find-box');
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? '') && !inFind;
    if (typing || this.editing()) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); this.onNext(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); this.onPrevious(); }
    else if (e.key === 'Enter' && this.selected() && !inFind) { e.preventDefault(); this.openItems(this.selectedId()); }
  }

  readonly historyOf = (a: FinanceAuditDto) => {
    try {
      return (JSON.parse(a.changes || '[]') as { field: string; old: unknown; new: unknown }[]).map(c => {
        const text = (v: unknown) => v === '' || v == null ? '—' : c.field === 'Active' ? (String(v) === '1' || v === true ? 'Yes' : String(v) === '0' || v === false ? 'No' : String(v)) : String(v);
        return { field: c.field, old: text(c.old), new: text(c.new) };
      });
    } catch { return []; }
  };

  indent(depth: number): string { return '\u00a0\u00a0\u00a0'.repeat(depth); }
  parentName(g: ItemGroupTreeRow): string { return g.parentName ?? 'Primary'; }

  private focus(name: string): void { setTimeout(() => (this.host.nativeElement.querySelector(`[name="${name}"]`) as HTMLElement | null)?.focus()); }
  private scrollSel(): void { setTimeout(() => (this.host.nativeElement.querySelector('.r.sel') as HTMLElement | null)?.scrollIntoView({ block: 'nearest' })); }
}
