import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { forkJoin } from 'rxjs';
import { AccountGroupDto, FinanceAuditDto } from '../../Models/FinanceModels';
import { FinanceService } from '../../Services/finance-service';
import { FinanceHistoryComponent } from '../finance-shell-component/finance-history';
import { FinancePrintService, PrintRow } from '../finance-shell-component/finance-print';
import { ToastService } from '../../Services/toast-service';
import { TransactionMode, TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { GroupNode, NATURES, groupAndBelow, groupTree } from '../finance-ledgers-component/finance-masters';
import { DialogService } from '../../Services/dialog-service';

/** The ledger form each kind of group gives. */
export const KIND_NAMES: Record<number, string> = {
  0: 'Others', 1: 'Party', 2: 'Bank', 3: 'Cash', 4: 'Tax', 5: 'Sales', 6: 'Purchase', 7: 'Stock',
};

/** The four parts of the list: Balance Sheet (liabilities, assets), then Profit & Loss (income, expenses). */
export const NATURE_SECTIONS = [
  { nature: 2, name: 'Liabilities', sheet: 'Balance Sheet', cls: 'l' }, { nature: 1, name: 'Assets', sheet: 'Balance Sheet', cls: 'a' },
  { nature: 3, name: 'Income', sheet: 'Profit & Loss', cls: 'i' }, { nature: 4, name: 'Expenses', sheet: 'Profit & Loss', cls: 'e' },
];

export interface GroupSection {
  nature: number; name: string; sheet: string; cls: string; firstOfSheet: boolean;
  groups: number; ledgers: number; rows: GroupNode[];
}

interface GroupForm { groupId: number; parentGroupId: number | null; name: string; isActive: boolean; }

/**
 * Finance › Masters › Groups: Tally's 28 groups (locked) and the tenant's own sub-groups. A sub-group takes the
 * nature and ledger form of the group it is under, and moves only under a group of the same nature.
 * Keys: Alt+N new sub-group (under the selected group), Alt+E edit, Ctrl+A save, Esc discard, Alt+D deactivate,
 * PgUp/PgDn or ↑ ↓ move, Ctrl+F find.
 */
@Component({
  selector: 'app-finance-groups',
  standalone: true,
  imports: [FormsModule, TransactionToolbarComponent, FinanceHistoryComponent],
  templateUrl: './finance-groups-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-groups-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceGroupsComponent {
  private ask = inject(DialogService);
  private api = inject(FinanceService);
  private toasts = inject(ToastService);
  private router = inject(Router);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);

  readonly natures = NATURES;
  readonly kinds = KIND_NAMES;

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  /** From Users & Roles (Finance › Groups); the API checks every save again. */
  readonly canAdd = signal(false);
  readonly canChange = signal(false);
  readonly readOnly = computed(() => !this.canAdd() && !this.canChange());
  readonly canSave = computed(() => this.editing() && (this.mode() === 'new' ? this.canAdd() : this.canChange()));
  readonly groups = signal<AccountGroupDto[]>([]);
  readonly search = signal('');
  readonly selectedId = signal<number | null>(null);
  readonly mode = signal<TransactionMode>('view');
  readonly form = signal<GroupForm | null>(null);
  readonly history = signal<FinanceAuditDto[] | null>(null);

  readonly sections = NATURE_SECTIONS;
  /** 0 = all natures. */
  readonly natureFilter = signal(0);
  /** Groups folded (their sub-groups hidden). */
  readonly collapsed = signal<ReadonlySet<number>>(new Set());

  readonly tree = computed(() => groupTree(this.groups()));
  /** Groups that have sub-groups (they get ▸ / ▾). */
  readonly parentIds = computed(() => new Set(this.groups().map(g => g.parentGroupId).filter((x): x is number => x != null)));
  /** The list in four parts; a search shows every match, folded or not. */
  readonly parts = computed<GroupSection[]>(() => {
    const q = this.search().trim().toLowerCase();
    const folded = this.collapsed();
    const only = this.natureFilter();
    const byId = new Map(this.groups().map(g => [g.groupId, g]));
    const hidden = (g: AccountGroupDto) => {
      for (let p = g.parentGroupId, i = 0; p != null && i < 20; p = byId.get(p)?.parentGroupId ?? null, i++) if (folded.has(p)) return true;
      return false;
    };
    let lastSheet = '';
    return NATURE_SECTIONS.filter(s => !only || s.nature === only).map(s => {
      const all = this.tree().filter(n => n.group.nature === s.nature);
      const rows = q ? all.filter(n => n.path.toLowerCase().includes(q)) : all.filter(n => !hidden(n.group));
      const first = s.sheet !== lastSheet;
      lastSheet = s.sheet;
      return { ...s, firstOfSheet: first, groups: all.length, ledgers: all.reduce((t, n) => t + (n.group.ledgerCount || 0), 0), rows };
    }).filter(s => s.rows.length || !q);
  });
  readonly shown = computed<GroupNode[]>(() => this.parts().flatMap(s => s.rows));
  readonly natureCounts = computed(() => {
    const c: Record<number, number> = { 0: this.groups().length };
    for (const g of this.groups()) c[g.nature] = (c[g.nature] ?? 0) + 1;
    return c;
  });
  readonly anyOpen = computed(() => [...this.parentIds()].some(id => !this.collapsed().has(id)));
  readonly subGroups = computed(() => this.groups().filter(g => g.parentGroupId === this.selectedId()).length);
  /** Lines down the left of a sub-group, one per level above it. */
  guides(level: number): number[] { return Array.from({ length: level }, (_, i) => 18 + i * 24); }
  readonly selected = computed(() => this.groups().find(g => g.groupId === this.selectedId()) ?? null);
  readonly selectedPath = computed(() => this.tree().find(n => n.group.groupId === this.selectedId())?.path ?? '');
  readonly counts = computed(() => ({ system: this.groups().filter(g => g.isSystem).length, own: this.groups().filter(g => !g.isSystem).length }));
  readonly editing = computed(() => this.mode() !== 'view');

  /** The group the form puts it under, and what the new or moved group takes from it. */
  readonly parent = computed(() => this.groups().find(g => g.groupId === this.form()?.parentGroupId) ?? null);
  /** Where it may go: an active group; when moving, of the same nature and not under itself. */
  readonly parents = computed(() => {
    const f = this.form();
    if (!f) return [];
    const blocked = f.groupId ? groupAndBelow(this.groups(), f.groupId) : new Set<number>();
    const nature = f.groupId ? this.groups().find(g => g.groupId === f.groupId)?.nature : null;
    return this.tree().filter(n => n.group.isActive && !blocked.has(n.group.groupId) && (nature == null || n.group.nature === nature));
  });

  // ── toolbar ──
  readonly toolbarMode = computed<TransactionMode>(() => this.mode() === 'new' ? 'edit' : this.mode());
  readonly label = computed(() => this.mode() === 'new' ? 'New sub-group' : this.selected()?.name ?? 'Groups');
  readonly canEdit = computed(() => this.canChange() && this.mode() === 'view' && !!this.selected() && !this.selected()!.isSystem);
  readonly canCancel = computed(() => this.canChange() && !!this.selected() && !this.selected()!.isSystem);
  readonly cancelLabel = computed(() => this.selected()?.isActive === false ? 'Activate' : 'Deactivate');
  readonly position = computed(() => {
    const list = this.shown();
    const at = list.findIndex(n => n.group.groupId === this.selectedId());
    return { prev: at > 0 ? list[at - 1].group.groupId : null, next: at >= 0 && at < list.length - 1 ? list[at + 1].group.groupId : null };
  });

  constructor() { this.load(); }

  load(selectId?: number): void {
    this.loading.set(this.groups().length === 0);
    forkJoin({ me: this.api.me(), groups: this.api.getGroups() }).subscribe({
      next: r => {
        this.loading.set(false);
        if (!r.groups.success) { this.error.set(r.groups.message || 'Could not load the groups.'); return; }
        this.canAdd.set(!!r.me.data?.groups?.create);
        this.canChange.set(!!r.me.data?.groups?.edit);
        const first = this.groups().length === 0;
        this.groups.set(r.groups.data ?? []);
        // the tree opens folded: the first level only; a group opens on its arrow, → or Expand all
        if (first) this.collapseAll();
        const id = selectId ?? this.selectedId() ?? this.tree()[0]?.group.groupId ?? null;
        this.reveal(id);
        this.select(id);
      },
      error: () => { this.loading.set(false); this.error.set('Could not load the groups. Please try again.'); },
    });
  }

  select(id: number | null): void {
    if (this.editing()) return;
    this.selectedId.set(id);
    this.history.set(null);
    const g = this.selected();
    if (g && !g.isSystem) this.api.getAudit('Group', g.groupId).subscribe(r => this.history.set(r.success && r.data ? r.data : []));
  }

  natureCls(n: number): string { return NATURE_SECTIONS.find(s => s.nature === n)?.cls ?? 'a'; }
  setNature(n: number): void { this.natureFilter.set(n); }
  toggle(id: number, e?: Event): void {
    e?.stopPropagation();
    const s = new Set(this.collapsed());
    if (s.has(id)) s.delete(id); else s.add(id);
    this.collapsed.set(s);
  }
  /** Collapse all: only the first level shows. Expand all: every sub-group shows. */
  collapseAll(): void { this.collapsed.set(new Set(this.parentIds())); }
  expandAll(): void { this.collapsed.set(new Set()); }
  /** Opens the groups above one, so it can be seen (after a save, or Alt+N under a folded group). */
  private reveal(id: number | null): void {
    if (id == null) return;
    const byId = new Map(this.groups().map(g => [g.groupId, g]));
    const s = new Set(this.collapsed());
    for (let p = byId.get(id)?.parentGroupId ?? null, i = 0; p != null && i < 20; p = byId.get(p)?.parentGroupId ?? null, i++) s.delete(p);
    this.collapsed.set(s);
  }

  ledgersOf(id: number): void { this.router.navigate(['/finance/masters/ledgers'], { queryParams: { group: id } }); }

  // ── toolbar actions ──

  onNew(): void {
    if (!this.canAdd() || this.editing()) return;
    const under = this.selected()?.isActive ? this.selected()!.groupId : this.tree().find(n => n.group.isActive)?.group.groupId ?? null;
    this.form.set({ groupId: 0, parentGroupId: under, name: '', isActive: true });
    this.mode.set('new');
    this.focusName();
  }

  onEdit(): void {
    const g = this.selected();
    if (!this.canEdit() || !g) return;
    this.form.set({ groupId: g.groupId, parentGroupId: g.parentGroupId ?? null, name: g.name, isActive: g.isActive });
    this.mode.set('edit');
    this.focusName();
  }

  onDiscard(): void { this.form.set(null); this.mode.set('view'); }

  onSave(): void {
    const f = this.form();
    if (!f || !this.canSave() || this.busy()) return;
    if (!f.name.trim()) { this.toasts.flash('Enter the group name.', 'error'); this.focusName(); return; }
    if (!f.parentGroupId) { this.toasts.flash('Choose the group it comes under.', 'error'); return; }
    this.saveGroup({ ...f, name: f.name.trim() });
  }

  async onCancelDoc(): Promise<void> {
    const g = this.selected();
    if (!g || !this.canCancel()) return;
    const on = !g.isActive;
    if (!(await this.ask.confirm(`${on ? 'Activate' : 'Deactivate'} ${g.name}?`))) return;
    this.saveGroup({ groupId: g.groupId, parentGroupId: g.parentGroupId ?? null, name: g.name, isActive: on });
  }

  private saveGroup(body: GroupForm): void {
    this.busy.set(true);
    this.api.saveGroup(body).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { this.toasts.flash(r.message || 'Not saved.', 'error'); return; }
        this.toasts.flash(r.message || 'Group saved.');
        this.form.set(null);
        this.mode.set('view');
        this.load(r.data ?? undefined);
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not saved.', 'error'); },
    });
  }

  onPrevious(): void { const id = this.position().prev; if (id) { this.select(id); this.scrollSel(); } }
  onNext(): void { const id = this.position().next; if (id) { this.select(id); this.scrollSel(); } }
  /** Print (Alt+P): the groups as filtered, by nature, inside the tenant's letterhead. Never the screen. */
  onPrint(): void {
    const q = this.search().trim();
    const byId = new Map(this.groups().map(g => [g.groupId, g.name]));
    const rows: PrintRow[] = [];
    for (const s of this.parts()) {
      rows.push({ cls: 'group', cells: [`${s.name} · ${s.groups} groups · ${s.ledgers} ledgers`] });
      for (const n of s.rows) {
        const g = n.group;
        rows.push({ cls: n.level ? 'l' + Math.min(n.level, 4) : 'bold', cells: [
          g.name + (g.isSystem ? '' : ' (own)') + (g.isActive ? '' : ' (inactive)'),
          g.parentGroupId != null ? byId.get(g.parentGroupId) ?? '' : '', this.kinds[g.ledgerKind] ?? '', String(g.ledgerCount ?? 0),
        ] });
      }
    }
    const nature = this.sections.find(s => s.nature === this.natureFilter())?.name;
    this.printer.print({
      title: 'Account groups',
      subtitle: [nature ?? 'All natures', q ? 'Find: ' + q : '', `${this.shown().length} groups`].filter(Boolean).join(' · '),
      blocks: [{ kind: 'table', columns: [{ title: 'Group' }, { title: 'Under' }, { title: 'Ledger form' }, { title: 'Ledgers', right: true }], rows }],
    });
  }
  onFind(): void { setTimeout(() => (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus()); }

  setName(v: string): void { const f = this.form(); if (f) this.form.set({ ...f, name: v }); }
  setParent(v: number): void { const f = this.form(); if (f) this.form.set({ ...f, parentGroupId: +v || null }); }

  /** Esc = Discard; ↑ ↓ move in the tree. */
  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented) return;
    if (e.key === 'Escape' && this.editing()) { e.preventDefault(); this.onDiscard(); return; }
    const t = e.target as HTMLElement | null;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? '') && !t?.classList?.contains('find-box');
    if (typing || this.editing()) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); this.onNext(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); this.onPrevious(); }
    else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && this.selectedId() != null) {
      const id = this.selectedId()!;
      const g = this.selected();
      e.preventDefault();
      if (e.key === 'ArrowRight') { if (this.collapsed().has(id)) this.toggle(id); return; }
      if (this.parentIds().has(id) && !this.collapsed().has(id)) this.toggle(id);
      else if (g?.parentGroupId != null) { this.select(g.parentGroupId); this.scrollSel(); }
    }
  }

  /** For the History timeline (keeps `this`). */
  readonly historyOf = (a: FinanceAuditDto) => this.changesOf(a);

  changesOf(a: FinanceAuditDto): { field: string; old: string; new: string }[] {
    const name = (v: unknown) => {
      if (v === '' || v == null) return '—';
      const g = this.groups().find(x => String(x.groupId) === String(v));
      return g ? g.name : String(v);
    };
    const text = (field: string, v: unknown) => {
      if (v === '' || v == null) return '—';
      if (field === 'Active') return String(v) === '1' ? 'Yes' : String(v) === '0' ? 'No' : String(v);
      return String(v);
    };
    try {
      return (JSON.parse(a.changes || '[]') as { field: string; old: unknown; new: unknown }[])
        .map(c => c.field === 'Under' ? { field: c.field, old: name(c.old), new: name(c.new) }
          : { field: c.field, old: text(c.field, c.old), new: text(c.field, c.new) });
    } catch { return []; }
  }

  private focusName(): void { setTimeout(() => (this.host.nativeElement.querySelector('[name="groupName"]') as HTMLElement | null)?.focus()); }
  private scrollSel(): void { setTimeout(() => (this.host.nativeElement.querySelector('.n.sel') as HTMLElement | null)?.scrollIntoView({ block: 'nearest' })); }
}
