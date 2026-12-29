import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom, forkJoin } from 'rxjs';
import { FinanceAuditDto } from '../../Models/FinanceModels';
import { HsnListRow } from '../../Models/HsnModels';
import { Item, ItemCounts, ItemDetail, ItemGroup, ItemGstOption, ItemListRow, ItemPage, ItemUnit } from '../../Models/ItemModels';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { FinanceHistoryComponent } from '../finance-shell-component/finance-history';
import { FinancePrintService, PrintRow } from '../finance-shell-component/finance-print';
import { downloadSheet } from '../shared/hsn/hsn-rules';
import { TransactionMode, TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { GOODS, ITC_TYPES, SERVICE, TAXABILITY, blankItem, cleanItem, groupTree, hsnTyped, itemProblem, money, notInHsnList, pct, sourceOf, taxabilityName } from './item-rules';

const PAGE = 100;
const EMPTY_COUNTS: ItemCounts = { allCount: 0, goods: 0, services: 0, fromProducts: 0, fromSpareParts: 0, financeOnly: 0 };

/**
 * Finance › Masters › Items (page 23): stock items and services. A product or spare part of the ERP has one item,
 * linked to it, with the same name, code, HSN, MRP, sales rate, group and status everywhere. GST is read from the
 * HSN list for the date, never typed on the item. Keys: Alt+N new, Alt+E edit, Ctrl+A save, Esc discard,
 * Alt+D deactivate, ↑ ↓ / PgUp PgDn move, Ctrl+F find, Alt+G new group (while editing).
 */
@Component({
  selector: 'app-finance-items',
  standalone: true,
  imports: [FormsModule, RouterLink, TransactionToolbarComponent, FinanceHistoryComponent],
  templateUrl: './finance-items-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-items-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceItemsComponent {
  private api = inject(FinanceService);
  private ask = inject(DialogService);
  private toasts = inject(ToastService);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);
  private route = inject(ActivatedRoute);

  readonly taxabilities = TAXABILITY;
  readonly itcTypes = ITC_TYPES;
  readonly money = money;
  readonly sourceOf = sourceOf;
  readonly GOODS = GOODS;
  readonly SERVICE = SERVICE;

  readonly loading = signal(true);
  readonly listBusy = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly canAdd = signal(false);
  readonly canChange = signal(false);
  readonly readOnly = computed(() => !this.canAdd() && !this.canChange());
  readonly page = signal<ItemPage | null>(null);
  readonly rows = signal<ItemListRow[]>([]);
  readonly counts = signal<ItemCounts>(EMPTY_COUNTS);
  readonly total = signal(0);

  // the list asked for
  readonly kind = signal<number | null>(null);
  readonly source = signal<string | null>(null);
  readonly groupId = signal<number | null>(null);
  readonly find = signal('');
  readonly showInactive = signal(false);
  private findTimer: ReturnType<typeof setTimeout> | null = null;
  private listSeq = 0;

  readonly selectedId = signal<number | null>(null);
  readonly detail = signal<ItemDetail | null>(null);
  readonly history = signal<FinanceAuditDto[] | null>(null);
  readonly mode = signal<TransactionMode>('view');
  readonly form = signal<Item | null>(null);
  readonly formError = signal('');
  /** GST today for the code in the form (from the HSN list). */
  readonly formGst = signal('');
  readonly formHsnText = signal('');
  /** The rates of the form's HSN today when it has more than one (the item chooses one). */
  readonly formGstOptions = signal<ItemGstOption[]>([]);

  // HSN picker
  readonly hsnText = signal('');
  readonly hsnOpen = signal(false);
  readonly hsnMatches = signal<HsnListRow[]>([]);
  readonly hsnCursor = signal(0);
  private hsnSeq = 0;

  // "+ New group"
  readonly groupAsk = signal<{ name: string; parentId: number | null } | null>(null);
  readonly groupError = signal('');

  readonly groups = computed(() => this.page()?.groups ?? []);
  readonly tree = computed(() => groupTree(this.groups()));
  readonly units = computed(() => (this.page()?.units ?? []).filter(u => u.isActive || this.form()?.baseUnitId === u.unitId || this.form()?.units.some(x => x.unitId === u.unitId)));
  readonly editing = computed(() => this.mode() !== 'view');
  readonly canSave = computed(() => this.editing() && (this.mode() === 'new' ? this.canAdd() : this.canChange()));
  /** The selected item as the list has it (its stock now). */
  readonly listed = computed(() => this.rows().find(r => r.itemId === this.selectedId()) ?? null);
  readonly selected = computed(() => this.detail()?.item.itemId === this.selectedId() ? this.detail()!.item : null);
  readonly linked = computed(() => !!(this.form()?.productMasterId || this.form()?.sparePartId));
  readonly costingDefault = computed(() => this.page()?.costing ?? 'Average');
  readonly negativeDefault = computed(() => this.page()?.negative ?? 'Warn');
  readonly trackingAllowed = computed(() => this.page()?.trackingAllowed !== false);
  readonly more = computed(() => this.rows().length < this.total());

  // ── toolbar ──
  readonly toolbarMode = computed<TransactionMode>(() => this.mode() === 'new' ? 'edit' : this.mode());
  readonly label = computed(() => this.mode() === 'new' ? 'New item' : this.selected()?.name ?? 'Items');
  readonly canNew = computed(() => this.canAdd() && !this.editing());
  readonly canEdit = computed(() => this.canChange() && this.mode() === 'view' && !!this.selected());
  readonly canCancel = computed(() => this.canChange() && this.mode() === 'view' && !!this.selected());
  readonly cancelLabel = computed(() => this.selected()?.isActive === false ? 'Activate' : 'Deactivate');
  readonly position = computed(() => {
    const list = this.rows();
    const at = list.findIndex(r => r.itemId === this.selectedId());
    return { prev: at > 0 ? list[at - 1].itemId : null, next: at >= 0 && at < list.length - 1 ? list[at + 1].itemId : null };
  });

  constructor() { this.load(); }

  load(): void {
    forkJoin({ me: this.api.me(), page: this.api.itemPage() }).subscribe({
      next: r => {
        if (!r.page.success || !r.page.data) { this.loading.set(false); this.error.set(r.page.message || 'Could not load the items.'); return; }
        this.canAdd.set(!!r.me.data?.items?.create);
        this.canChange.set(!!r.me.data?.items?.edit);
        this.page.set(r.page.data);
        // "Open items" on Item Groups comes with ?group= (0 = Primary)
        const group = this.route.snapshot.queryParamMap.get('group');
        if (group !== null && group !== '' && isFinite(+group)) this.groupId.set(+group);
        // "Open in Finance" on the Product and Spare parts screens comes with ?id=
        this.loadList(false, +(this.route.snapshot.queryParamMap.get('id') ?? 0) || undefined);
      },
      error: () => { this.loading.set(false); this.error.set('Could not load the items. Please try again.'); },
    });
  }

  /** The list from the first row (more: the next 100 added). */
  loadList(more = false, selectId?: number): void {
    const seq = ++this.listSeq;
    this.listBusy.set(true);
    this.api.itemList({
      kind: this.kind(), source: this.source(), groupId: this.groupId(), find: this.find().trim() || undefined,
      showInactive: this.showInactive(), skip: more ? this.rows().length : 0, take: PAGE,
    }).subscribe({
      next: r => {
        if (seq !== this.listSeq) return;
        this.loading.set(false);
        this.listBusy.set(false);
        if (!r.success || !r.data) { this.error.set(r.message || 'Could not load the items.'); return; }
        this.counts.set(r.data.counts ?? EMPTY_COUNTS);
        this.total.set(r.data.total);
        this.rows.set(more ? [...this.rows(), ...r.data.rows] : r.data.rows);
        if (!more && !this.editing()) {
          const keep = selectId ?? this.selectedId();
          this.select(keep && (keep === selectId || this.rows().some(x => x.itemId === keep)) ? keep : this.rows()[0]?.itemId ?? null);
        }
      },
      error: () => { if (seq === this.listSeq) { this.loading.set(false); this.listBusy.set(false); this.error.set('Could not load the items. Please try again.'); } },
    });
  }

  setKind(k: number | null): void { this.kind.set(k); this.loadList(); }
  setSource(s: string | null): void { this.source.set(s); this.loadList(); }
  setGroup(g: number | string | null): void { this.groupId.set(g === null || g === '' ? null : +g); this.loadList(); }
  setInactive(v: boolean): void { this.showInactive.set(v); this.loadList(); }
  setFind(v: string): void {
    this.find.set(v);
    if (this.findTimer) clearTimeout(this.findTimer);
    this.findTimer = setTimeout(() => this.loadList(), 250);
  }

  select(id: number | null): void {
    if (this.editing()) return;
    this.selectedId.set(id);
    this.history.set(null);
    if (!id) { this.detail.set(null); return; }
    this.api.itemGet(id).subscribe(r => { if (this.selectedId() === id && r.success && r.data) this.detail.set(r.data); });
    this.api.getAudit('Item', id).subscribe(r => { if (this.selectedId() === id) this.history.set(r.success && r.data ? r.data : []); });
  }

  // ── toolbar actions ──

  onNew(): void {
    if (!this.canNew()) return;
    const nos = this.page()?.units.find(u => u.symbol === 'NOS')?.unitId ?? this.page()?.units[0]?.unitId ?? 0;
    const f = blankItem(nos);
    if (this.kind() === SERVICE) this.applyKind(f, SERVICE);
    if (this.groupId()) f.itemGroupId = this.groupId();
    this.openForm(f, '', '', []);
    this.mode.set('new');
  }

  onEdit(): void {
    const d = this.detail();
    if (!this.canEdit() || !d) return;
    this.openForm(structuredClone(d.item), d.gstText, d.hsnDescription ?? '', d.gstOptions ?? []);
    this.mode.set('edit');
  }

  private openForm(f: Item, gst: string, hsnText: string, options: ItemGstOption[]): void {
    this.form.set(f);
    this.formGst.set(gst);
    this.formGstOptions.set(options);
    this.formHsnText.set(hsnText);
    this.formError.set('');
    this.hsnText.set('');
    this.hsnOpen.set(false);
    this.groupAsk.set(null);
    this.focus('itemName');
  }

  onDiscard(): void { this.form.set(null); this.formError.set(''); this.hsnOpen.set(false); this.groupAsk.set(null); this.mode.set('view'); }

  async onSave(): Promise<void> {
    if (!this.form() || !this.canSave() || this.busy()) return;
    // an HSN typed and not picked from the list
    if (this.hsnText().trim() && !(await this.takeTypedHsn())) { this.formError.set(notInHsnList(this.hsnText())); return; }
    const f = this.form();
    if (!f || !this.canSave() || this.busy()) return;
    const problem = itemProblem(f);
    if (problem) { this.formError.set(problem); return; }
    this.save(cleanItem(f), false);
  }

  async onCancelDoc(): Promise<void> {
    const it = this.selected();
    if (!it || !this.canCancel()) return;
    const on = !it.isActive;
    const where = it.productMasterId ? ' The product is deactivated too.' : it.sparePartId ? ' The spare part is deactivated too.' : '';
    const left = on ? '' : (await firstValueFrom(this.api.itemInUse(it.itemId)).catch(() => null))?.data;
    if (!(await this.ask.confirm(`${on ? 'Activate' : 'Deactivate'} ${it.name}?${on ? '' : where}${left ? ' ' + left : ''}`))) return;
    this.save({ ...structuredClone(it), isActive: on }, true);
  }

  private save(body: Item, quiet: boolean): void {
    this.busy.set(true);
    this.api.itemSave(body).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { if (this.editing()) this.formError.set(r.message || 'Not saved.'); else this.toasts.flash(r.message || 'Not saved.', 'error'); return; }
        this.toasts.flash(r.message || 'Item saved.');
        if (quiet && !body.isActive) this.showInactive.set(true);
        this.form.set(null);
        this.formError.set('');
        this.mode.set('view');
        this.detail.set(null);
        this.loadList(false, r.data ?? undefined);
        if (r.data === this.selectedId()) this.select(r.data);
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not saved.', 'error'); },
    });
  }

  onPrevious(): void { const id = this.position().prev; if (id) { this.select(id); this.scrollSel(); } }
  onNext(): void { const id = this.position().next; if (id) { this.select(id); this.scrollSel(); } }
  onFind(): void { setTimeout(() => (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus()); }

  /** Print (Alt+P): the items as listed, inside the tenant's letterhead. Never the screen. */
  onPrint(): void {
    const rows: PrintRow[] = this.rows().map(r => ({ cells: [
      r.code ?? '', r.name + (r.isActive ? '' : ' (inactive)'), r.groupName ?? 'Primary', r.unitSymbol, r.hsnCode ?? '', r.gstText, money(r.salesRate), money(r.mrp),
    ] }));
    this.printer.print({
      title: 'Items',
      subtitle: `${rows.length} of ${this.total()} items`,
      blocks: [{ kind: 'table', columns: [{ title: 'Code', mono: true }, { title: 'Name' }, { title: 'Group' }, { title: 'Unit' }, { title: 'HSN/SAC' }, { title: 'GST today' },
        { title: 'Sales rate', right: true }, { title: 'MRP', right: true }], rows }],
    });
  }

  /** Excel: every item of the list as filtered (all pages). */
  async onExcel(): Promise<void> {
    const all: ItemListRow[] = [];
    for (let skip = 0; ; skip += 500) {
      const r = await new Promise<ItemListRow[]>(done => this.api.itemList({
        kind: this.kind(), source: this.source(), groupId: this.groupId(), find: this.find().trim() || undefined, showInactive: this.showInactive(), skip, take: 500,
      }).subscribe({ next: x => done(x.data?.rows ?? []), error: () => done([]) }));
      all.push(...r);
      if (r.length < 500) break;
    }
    await downloadSheet('Items', ['Code', 'Name', 'Type', 'Group', 'Unit', 'HSN/SAC', 'GST today', 'Sales rate', 'MRP', 'Source', 'Status'],
      all.map(r => [r.code ?? '', r.name, r.kind === SERVICE ? 'Service' : 'Goods', r.groupName ?? 'Primary', r.unitSymbol, r.hsnCode ?? '', r.gstText,
        r.salesRate == null ? '' : String(r.salesRate), r.mrp == null ? '' : String(r.mrp), sourceOf(r), r.isActive ? 'Active' : 'Inactive']), 'items.xlsx');
  }

  // ── the form ──

  patch(change: Partial<Item>): void {
    const f = this.form();
    if (!f) return;
    this.form.set({ ...f, ...change });
    this.formError.set('');
  }
  private applyKind(f: Item, kind: number): void {
    f.kind = kind;
    if (kind === SERVICE) {
      Object.assign(f, { maintainStock: false, trackBatch: false, trackExpiry: false, trackSerial: false, costing: null, negativeStock: null, reorderLevel: null, minOrderQty: null });
      const job = this.page()?.units.find(u => u.symbol === 'JOB');
      if (job && f.itemId === 0) f.baseUnitId = job.unitId;
    } else f.maintainStock = true;
  }
  setFormKind(kind: number): void {
    const f = this.form();
    if (!f || f.kind === kind) return;
    const next = structuredClone(f);
    this.applyKind(next, kind);
    this.form.set(next);
    this.formError.set('');
  }
  setNum(field: 'warrantyMonths' | 'reorderLevel' | 'minOrderQty' | 'purchaseRate' | 'salesRate' | 'mrp', v: unknown): void {
    this.patch({ [field]: v === '' || v == null ? null : +v } as Partial<Item>);
  }
  setTrack(field: 'trackBatch' | 'trackExpiry' | 'trackSerial' | 'maintainStock', on: boolean): void {
    const c: Partial<Item> = { [field]: on };
    if (field === 'trackExpiry' && on) c.trackBatch = true;
    if (field === 'trackBatch' && !on) c.trackExpiry = false;
    if (field === 'maintainStock' && !on) Object.assign(c, { trackBatch: false, trackExpiry: false, trackSerial: false });
    if ((field === 'trackBatch' || field === 'trackSerial') && on) c.maintainStock = true;
    this.patch(c);
  }

  // other units
  addUnit(): void {
    const f = this.form();
    if (!f) return;
    const free = this.units().find(u => u.unitId !== f.baseUnitId && !f.units.some(x => x.unitId === u.unitId));
    this.patch({ units: [...f.units, { unitId: free?.unitId ?? 0, unitSymbol: free?.symbol, factor: 1, isPurchaseDefault: false, isSalesDefault: false }] });
  }
  setUnit(i: number, change: Partial<ItemUnit>): void {
    const f = this.form();
    if (!f) return;
    let units = f.units.map((u, n) => n === i ? { ...u, ...change } : u);
    if (change.unitId != null) units[i].unitSymbol = this.page()?.units.find(u => u.unitId === +change.unitId!)?.symbol;
    if (change.isPurchaseDefault) units = units.map((u, n) => ({ ...u, isPurchaseDefault: n === i }));
    if (change.isSalesDefault) units = units.map((u, n) => ({ ...u, isSalesDefault: n === i }));
    this.patch({ units });
  }
  removeUnit(i: number): void {
    const f = this.form();
    if (!f) return;
    const gone = f.units[i];
    this.patch({ units: f.units.filter((_, n) => n !== i), reportUnitId: f.reportUnitId === gone?.unitId ? null : f.reportUnitId });
  }
  unitSymbol(id: number | null | undefined): string { return this.page()?.units.find(u => u.unitId === id)?.symbol ?? ''; }
  reportUnits(): { unitId: number; symbol: string }[] {
    const f = this.form();
    if (!f) return [];
    return [{ unitId: f.baseUnitId, symbol: this.unitSymbol(f.baseUnitId) }, ...f.units.filter(u => u.unitId).map(u => ({ unitId: u.unitId, symbol: this.unitSymbol(u.unitId) }))];
  }

  // HSN picker: the tenant's list, found as you type
  hsnInput(v: string): void { this.hsnText.set(v); this.hsnOpen.set(true); this.hsnCursor.set(0); this.searchHsn(v); }
  hsnFocus(): void { this.hsnOpen.set(true); this.searchHsn(this.hsnText()); }
  hsnBlur(): void { setTimeout(() => { this.hsnOpen.set(false); if (this.hsnText().trim()) this.takeTypedHsn(); }, 150); }
  /** The code typed in full counts as picked; false when it is not in the tenant's list. */
  private async takeTypedHsn(): Promise<boolean> {
    const typed = this.hsnText(), code = hsnTyped(typed), f = this.form();
    if (!f || !code) return false;
    const r = await firstValueFrom(this.api.hsnList({ search: code, kind: f.kind === SERVICE ? 'S' : 'G', take: 20 })).catch(() => null);
    if (this.form()?.itemId !== f.itemId || this.hsnText() !== typed) return !this.hsnText().trim();   // picked or changed meanwhile
    const h = r?.data?.rows.find(x => hsnTyped(x.code) === code);
    if (h) this.pickHsn(h);
    return !!h;
  }
  hsnKey(e: KeyboardEvent): void {
    const list = this.hsnMatches();
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = list.length;
      if (n) this.hsnCursor.set((this.hsnCursor() + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
    } else if (e.key === 'Enter' && this.hsnOpen()) {
      e.preventDefault();
      const h = list[this.hsnCursor()];
      if (h) this.pickHsn(h);
    } else if (e.key === 'Escape' && this.hsnOpen()) { e.preventDefault(); e.stopPropagation(); this.hsnOpen.set(false); }
  }
  pickHsn(h: HsnListRow | null): void {
    this.patch({ hsnCode: h?.code ?? null, gstRateChoice: null });
    this.formGstOptions.set([]);
    if (h && h.minRate != null && h.maxRate != null && h.minRate !== h.maxRate) {
      const code = h.code;
      this.api.itemGstOptions(code).subscribe(r => { if (this.form()?.hsnCode === code) this.formGstOptions.set(r.data ?? []); });
    }
    this.formGst.set(h ? (h.minRate == null ? '' : h.rateText) : '');
    this.formHsnText.set(h?.description ?? '');
    this.hsnText.set('');
    this.hsnOpen.set(false);
  }
  private searchHsn(q: string): void {
    const seq = ++this.hsnSeq;
    const kind = this.form()?.kind === SERVICE ? 'S' : 'G';
    this.api.hsnList({ search: q.trim() || undefined, kind, take: 20 }).subscribe({
      next: r => { if (seq === this.hsnSeq) this.hsnMatches.set(r.data?.rows ?? []); },
      error: () => { if (seq === this.hsnSeq) this.hsnMatches.set([]); },
    });
  }
  gstNow(): string {
    const f = this.form();
    if (!f) return '';
    if (f.taxability !== 1) return taxabilityName(f.taxability);
    if (this.formGstOptions().length > 1 && f.gstRateChoice != null) return pct(f.gstRateChoice);
    return this.formGst();
  }
  /** "18% · as described in …" for the rate choice. */
  optionText(o: ItemGstOption): string { return pct(o.rate) + (o.text ? ' · ' + o.text : '') + (o.isVerified ? '' : ' (not verified)'); }
  readonly pct = pct;
  splitText(gst: string): string {
    const m = /^(\d+(?:\.\d+)?)%$/.exec(gst);
    if (!m) return '';
    const half = +m[1] / 2;
    return ` (CGST ${half} + SGST ${half})`;
  }

  // "+ New group" (Alt+G)
  openGroup(): void {
    if (!this.canAdd()) { this.toasts.flash('You cannot add groups. Ask the owner to tick Create on Finance Items in Users & Roles.', 'error'); return; }
    this.groupAsk.set({ name: '', parentId: this.form()?.itemGroupId ?? null });
    this.groupError.set('');
    setTimeout(() => (this.host.nativeElement.querySelector('[name="groupName"]') as HTMLElement | null)?.focus());
  }
  saveGroup(): void {
    const g = this.groupAsk();
    if (!g) return;
    const name = g.name.trim();
    if (!name) { this.groupError.set('Enter the group name.'); return; }
    if (this.groups().some(x => x.name.toLowerCase() === name.toLowerCase())) { this.groupError.set(`"${name}" is already an item group.`); return; }
    this.api.itemGroupSave({ itemGroupId: 0, name, parentId: g.parentId, isActive: true }).subscribe({
      next: r => {
        if (!r.success || !r.data) { this.groupError.set(r.message || 'Not saved.'); return; }
        const id = r.data;
        const parent = this.groups().find(x => x.itemGroupId === g.parentId);
        const added: ItemGroup = { itemGroupId: id, parentId: g.parentId, parentName: parent?.name ?? null, name, isActive: true, itemCount: 0 };
        this.page.update(p => p ? { ...p, groups: [...p.groups, added] } : p);
        this.patch({ itemGroupId: id });
        this.groupAsk.set(null);
      },
      error: e => this.groupError.set(e?.error?.message || 'Not saved.'),
    });
  }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented) return;
    if (e.altKey && (e.key === 'g' || e.key === 'G') && this.editing()) { e.preventDefault(); this.openGroup(); return; }
    if (e.key === 'Escape' && this.groupAsk()) { e.preventDefault(); this.groupAsk.set(null); return; }
    if (e.key === 'Escape' && this.editing()) { e.preventDefault(); this.onDiscard(); return; }
    const t = e.target as HTMLElement | null;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? '') && !t?.classList?.contains('find-box');
    if (typing || this.editing()) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); this.onNext(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); this.onPrevious(); }
    else if (e.key === 'Enter' && this.selected() && t?.classList?.contains('find-box') !== true) { e.preventDefault(); this.onEdit(); }
  }

  /** Non-breaking spaces to show the group tree in a select. */
  indent(depth: number): string { return '\u00a0\u00a0\u00a0'.repeat(depth); }

  trackingText(it: Item): string {
    return [it.maintainStock ? 'Stock' : 'No stock', it.trackBatch ? 'Batch' : '', it.trackExpiry ? 'Expiry' : '', it.trackSerial ? 'Serial no.' : ''].filter(x => x).join(' · ');
  }

  /** Opening stock (page 25) of all branches in the list: "12", "8.5"; "—" when none. */
  stockText(qty: number | null | undefined): string {
    return qty ? qty.toLocaleString('en-IN', { maximumFractionDigits: 3 }) : '—';
  }

  /** The branches where the open item has opening stock: its stock flags and base unit stay as they are. */
  readonly stockAt = computed(() => {
    const d = this.detail();
    const f = this.form();
    if (!d || !f || f.itemId !== d.item.itemId) return '';
    return (d.stock ?? []).map(s => s.locationName).join(', ');
  });

  readonly historyOf = (a: FinanceAuditDto) => this.changesOf(a);
  changesOf(a: FinanceAuditDto): { field: string; old: string; new: string }[] {
    const yesNo = new Set(['Active', 'Maintain stock', 'Track batch', 'Track expiry', 'Track serial', 'Rates include GST']);
    const text = (field: string, v: unknown) => {
      if (v === '' || v == null) return '—';
      if (yesNo.has(field)) return String(v) === '1' ? 'Yes' : String(v) === '0' ? 'No' : String(v);
      return String(v);
    };
    try {
      return (JSON.parse(a.changes || '[]') as { field: string; old: unknown; new: unknown }[])
        .map(c => ({ field: c.field, old: text(c.field, c.old), new: text(c.field, c.new) }));
    } catch { return []; }
  }

  private focus(name: string): void { setTimeout(() => (this.host.nativeElement.querySelector(`[name="${name}"]`) as HTMLElement | null)?.focus()); }
  private scrollSel(): void { setTimeout(() => (this.host.nativeElement.querySelector('.r.sel') as HTMLElement | null)?.scrollIntoView({ block: 'nearest' })); }
}
