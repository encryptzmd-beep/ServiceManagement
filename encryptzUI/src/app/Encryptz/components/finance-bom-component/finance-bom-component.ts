import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { Subject, debounceTime, firstValueFrom } from 'rxjs';
import { Bom, BomItem, BomPage, BomRow } from '../../Models/BomModels';
import { FinanceAuditDto, FinanceRights } from '../../Models/FinanceModels';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { money } from '../finance-ledgers-component/finance-masters';
import { parseQty } from '../finance-godown-transfer-component/godown-transfer-rules';
import { qtyText } from '../finance-orders-component/order-rules';
import { FinanceBackTo, financeBackTo } from '../finance-shell-component/finance-back';
import { FinanceHistoryComponent } from '../finance-shell-component/finance-history';
import { FinancePrintDoc, FinancePrintService } from '../finance-shell-component/finance-print';
import { FloatListDirective } from '../finance-shell-component/float-list.directive';
import { ExtraLine, blankExtra, savedExtra, setExtra, withBlank } from '../finance-stock-journal-component/stock-journal-rules';
import { dmy } from '../finance-vouchers-component/voucher-rules';
import { TransactionMode, TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { BomForm, BomTyped, bomHistory, bomProblem, bomSum, byValue, compValue, forText, itemLine, matchesItem, refuse, savedLine, setCost, setLoss, setQty, toSave, withLoss } from './bom-rules';

const PAGE = 100;
type Box = 'made' | 'comp' | 'by';

/**
 * Finance › Masters › BOM (page 42, approved mock docs/mockups/finance-bom.html, ProjectDB 107).
 * What an item is made of: components with a loss, by-products and scrap, extra costs, for a quantity made. One BOM for an item, for all
 * branches. It changes no stock: Stock Journal is filled from it (Make this item). ?open=new | <bom id>; &back= returns to where it came from.
 * Keys: Alt+N new, Alt+E edit, Ctrl+A save, Esc discard, Alt+X deactivate / activate, Alt+M make this item, Alt+P print, Ctrl+F find; Enter next box.
 */
@Component({
  selector: 'app-finance-bom',
  standalone: true,
  imports: [FormsModule, NgTemplateOutlet, TransactionToolbarComponent, FinanceHistoryComponent, FloatListDirective],
  templateUrl: './finance-bom-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', '../finance-vouchers-component/finance-voucher-component.scss',
    '../finance-orders-component/finance-order-component.scss', '../finance-stock-count-component/finance-stock-count-component.scss',
    '../finance-godown-transfer-component/finance-godown-transfer-component.scss', '../finance-stock-journal-component/finance-stock-journal-component.scss', './finance-bom-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceBomComponent {
  private ask = inject(DialogService);
  private api = inject(FinanceService);
  private toasts = inject(ToastService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private host = inject(ElementRef<HTMLElement>);
  private destroyRef = inject(DestroyRef);
  private printer = inject(FinancePrintService);

  readonly money = money;
  readonly dmy = dmy;
  readonly qtyText = qtyText;
  readonly forText = forText;
  readonly withLoss = withLoss;
  readonly compValue = compValue;
  readonly byValue = byValue;
  readonly historyOf = bomHistory;

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly rights = signal<FinanceRights>({ view: false, create: false, edit: false, delete: false });
  private readonly mayMake = signal(false);
  readonly showValue = signal(false);

  // ── list ──
  readonly page = signal<BomPage | null>(null);
  readonly rows = signal<BomRow[]>([]);
  readonly listBusy = signal(false);
  readonly showInactive = signal(false);
  readonly search = signal('');
  readonly cursor = signal(0);
  private searchTyped = new Subject<string>();
  readonly selectedRow = computed(() => this.rows()[this.cursor()] ?? null);

  // ── one BOM ──
  readonly view = signal<'list' | 'form'>('list');
  readonly mode = signal<TransactionMode>('view');
  readonly form = signal<Bom | null>(null);
  readonly forQty = signal('1');
  readonly forBad = signal(false);
  private readonly allComps = signal<BomTyped[]>([]);
  private readonly allBys = signal<BomTyped[]>([]);
  private readonly allExtras = signal<ExtraLine[]>([]);
  private readonly rev = signal(0);
  private original = '';
  private openKey: string | null | undefined = undefined;
  private editNext = false;
  readonly history = signal<FinanceAuditDto[] | null>(null);
  readonly conflict = signal('');

  readonly editing = computed(() => this.mode() !== 'view');
  readonly isNew = computed(() => { this.rev(); return !this.form()?.bomId; });
  readonly active = computed(() => { this.rev(); return this.form()?.isActive !== false; });
  readonly comps = computed(() => { this.rev(); return [...this.allComps()]; });
  readonly bys = computed(() => { this.rev(); return [...this.allBys()]; });
  readonly extras = computed(() => { this.rev(); return this.editing() ? withBlank(this.allExtras()) : [...this.allExtras()]; });
  readonly sum = computed(() => { this.rev(); return bomSum(this.comps(), this.bys(), this.extras(), this.form()?.qty ?? 0); });
  readonly made = computed(() => { this.rev(); return this.form() ? forText(this.form()!) : ''; });
  readonly dirty = computed(() => { this.rev(); return !!this.form() && this.editing() && this.snapshot() !== this.original; });
  readonly canMake = computed(() => { this.rev(); const f = this.form(); return this.mayMake() && this.view() === 'form' && !this.editing() && !!f?.bomId && f.isActive && f.itemUsable !== false; });

  // ── choosing an item: one box is typed in at a time ──
  readonly items = signal<BomItem[]>([]);
  private readonly itemsBusy = signal(false);
  readonly pick = signal<{ box: Box; text: string; open: boolean; at: number }>({ box: 'made', text: '', open: false, at: 0 });
  readonly offered = computed(() => {
    const p = this.pick();
    if (!p.open) return [];
    const on = this.used();
    return this.items().filter(i => !i.refuse && !on.has(i.itemId) && matchesItem(i, p.text)).slice(0, 50);
  });
  private used(): Set<number> { this.rev(); return new Set([this.form()?.itemId ?? 0, ...this.allComps().map(l => l.itemId), ...this.allBys().map(l => l.itemId)]); }

  // ── toolbar ──
  readonly toolbarMode = computed<TransactionMode>(() => this.view() === 'list' ? 'view' : this.mode() === 'new' ? 'edit' : this.mode());
  readonly label = computed(() => { this.rev(); return this.view() === 'list' ? 'BOM' : this.isNew() ? 'New BOM' : this.form()?.itemName ?? 'BOM'; });
  readonly caption = computed(() => this.view() === 'list' ? 'Finance › Masters' : 'Finance › Masters › BOM');
  readonly canAdd = computed(() => !!this.rights().create);
  private readonly current = computed(() => { this.rev(); return this.view() === 'list' ? this.selectedRow() : this.mode() === 'view' && this.form()?.bomId ? this.form() : null; });
  readonly canEdit = computed(() => !!this.rights().edit && !!this.current());
  readonly canSwitch = computed(() => !!this.rights().delete && !!this.current());
  readonly switchLabel = computed(() => this.current()?.isActive === false ? 'Activate' : 'Deactivate');
  readonly canSave = computed(() => this.view() === 'form' && this.editing() && !!(this.isNew() ? this.rights().create : this.rights().edit));
  readonly position = computed(() => { this.rev(); return this.view() === 'list' || this.editing() ? { prev: null, next: null } : { prev: this.form()?.previousId ?? null, next: this.form()?.nextId ?? null }; });

  constructor() {
    this.searchTyped.pipe(debounceTime(250), takeUntilDestroyed(this.destroyRef)).subscribe(() => this.loadList());
    const no = 'You do not have View on Finance › BOM. Ask the owner to tick it in Users & Roles.';
    this.api.me().subscribe({
      next: r => {
        this.loading.set(false);
        const rt = r.data?.bom;
        this.rights.set({ view: !!rt?.view, create: !!rt?.create, edit: !!rt?.edit, delete: !!rt?.delete });
        this.mayMake.set(!!r.data?.stockJournal?.view && !!r.data?.stockJournal?.create);
        this.showValue.set(!!r.data?.stockValue?.view);
        if (!this.rights().view) { this.error.set(no); return; }
        this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(p => this.onRoute(p));
      },
      error: e => { this.loading.set(false); this.error.set(e?.status === 403 ? no : 'Could not load BOM. Please try again.'); },
    });
  }

  private onRoute(p: ParamMap): void {
    const back = financeBackTo(p.get('back'), p.get('backName'));
    if (back) this.backTo.set(back);
    const key = p.get('open');
    if (key === this.openKey) return;
    this.openKey = key;
    this.conflict.set('');
    if (!key) { this.view.set('list'); this.form.set(null); this.mode.set('view'); this.loadList(); return; }
    this.view.set('form');
    if (key === 'new') { this.startNew(); return; }
    const edit = this.editNext;
    this.editNext = false;
    this.load(Number(key), edit);
  }

  // ── list ──

  private query(skip: number, take: number) { return { showInactive: this.showInactive(), search: this.search().trim() || null, skip, take }; }
  loadList(more = false): void {
    this.listBusy.set(true);
    this.api.listBoms(this.query(more ? this.rows().length : 0, PAGE)).subscribe({
      next: r => {
        this.listBusy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the BOMs.', 'error'); return; }
        this.page.set(r.data);
        this.rows.set(more ? [...this.rows(), ...r.data.rows] : r.data.rows);
        if (!more) this.cursor.set(Math.max(0, Math.min(this.cursor(), r.data.rows.length - 1)));
      },
      error: () => { this.listBusy.set(false); this.toasts.flash('Could not load the BOMs.', 'error'); },
    });
  }
  onSearch(v: string): void { this.search.set(v); this.searchTyped.next(v); }
  toggleInactive(): void { this.showInactive.set(!this.showInactive()); this.loadList(); }
  byText(r: BomRow): string { return (r.byProduct ?? '') + (r.byProducts > 1 ? ` + ${r.byProducts - 1} more` : ''); }
  open(id: number | 'new' | null, replaceUrl = false): Promise<boolean> {
    return this.router.navigate([], { relativeTo: this.route, queryParams: { open: id }, queryParamsHandling: 'merge', replaceUrl });
  }

  // ── opening a BOM ──

  private startNew(): void {
    if (!this.canAdd()) { this.toasts.flash('You do not have Create on Finance › BOM.', 'error'); this.open(null, true); return; }
    this.history.set(null);
    this.show({ bomId: 0, itemId: 0, qty: 1, note: '', isActive: true, components: [], byProducts: [], extras: [] }, 'new');
    this.loadItems(true);
    this.focus('made');
  }
  private load(id: number, edit = false): void {
    this.busy.set(true);
    this.api.getBom(id).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'BOM not found.', 'error'); this.open(null, true); return; }
        this.showValue.set(!!r.data.showValue);
        this.show(r.data, 'view');
        this.history.set(null);
        this.api.bomHistory(id).subscribe(h => { if (this.form()?.bomId === id) this.history.set(h.success && h.data ? h.data : []); });
        if (edit && this.canEdit()) this.startEdit();
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not load the BOM.', 'error'); this.open(null, true); },
    });
  }
  private show(b: Bom, mode: TransactionMode): void {
    b.qty = +b.qty;
    this.form.set(b);
    this.forQty.set(String(b.qty));
    this.forBad.set(false);
    this.allComps.set(b.components.map(savedLine));
    this.allBys.set(b.byProducts.map(savedLine));
    this.allExtras.set(b.extras.map(savedExtra));
    this.pick.set({ box: 'made', text: '', open: false, at: 0 });
    this.mode.set(mode);
    this.original = this.snapshot();
    this.touch();
  }
  private startEdit(): void { this.mode.set('edit'); this.loadItems(true); this.focus('forQty'); }
  private doc(): BomForm { return { bom: this.form()!, qtyText: this.forQty(), qtyBad: this.forBad(), comps: this.allComps(), bys: this.allBys(), extras: this.allExtras(), showValue: this.showValue() }; }
  private snapshot(): string { return JSON.stringify([toSave(this.doc()), this.forQty(), [...this.allComps(), ...this.allBys()].map(l => [l.text, l.lossText, l.rateText]), this.allExtras().filter(e => !blankExtra(e)).map(e => [e.name, e.text])]); }
  touch(): void { this.rev.update(v => v + 1); }
  patch(change: Partial<Bom>): void { const f = this.form(); if (f) { Object.assign(f, change); this.touch(); } }
  typeFor(text: string): void {
    const n = parseQty(text.replace('=', ''), this.form()?.decimals ?? 4, 0);
    this.forQty.set(text);
    this.forBad.set(n === undefined);
    this.patch({ qty: n ?? 0 });
  }

  /** Read again for each new or changed BOM: an item may have been added meanwhile. */
  private loadItems(again = false): void {
    if (this.items().length && !again) return;
    this.itemsBusy.set(true);
    this.api.bomItems().subscribe({
      next: r => { this.itemsBusy.set(false); if (r.success && r.data) this.items.set(r.data); else this.toasts.flash(r.message || 'Could not read the items.', 'error'); },
      error: () => { this.itemsBusy.set(false); this.toasts.flash('Could not read the items.', 'error'); },
    });
  }

  // ── choosing an item ──

  textOf(box: Box): string {
    const p = this.pick(), f = this.form();
    if (p.box === box && (p.open || p.text)) return p.text;
    return box === 'made' && f?.itemId ? f.itemName + (f.itemCode ? ` · ${f.itemCode}` : '') : '';
  }
  openPick(box: Box): void { const p = this.pick(); this.pick.set({ box, text: p.box === box ? p.text : '', open: true, at: 0 }); }
  onPickText(box: Box, text: string): void { this.pick.set({ box, text, open: true, at: 0 }); }
  /** Not at once: a click on the list comes after the box loses the focus. */
  closePick(box: Box): void { setTimeout(() => { if (this.pick().box === box && this.pick().open) this.pick.set({ ...this.pick(), open: false }); }, 150); }
  onPickKey(box: Box, e: KeyboardEvent): void {
    const p = this.pick(), mine = p.box === box, n = mine ? this.offered().length : 0;
    if (e.key === 'ArrowDown') { e.preventDefault(); if (!mine || !p.open) this.openPick(box); else this.pick.set({ ...p, at: Math.min(Math.max(0, n - 1), p.at + 1) }); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (mine) this.pick.set({ ...p, at: Math.max(0, p.at - 1) }); }
    else if (e.key === 'Enter') { e.preventDefault(); if (mine && (p.open || p.text.trim())) this.choose(box, this.offered()[p.at]); else if (box === 'made') this.focus('forQty'); }
    else if (e.key === 'Escape' && mine && p.open) { e.preventDefault(); this.pick.set({ ...p, open: false, text: '' }); }
  }
  choose(box: Box, i: BomItem | undefined): void {
    const text = this.pick().text.trim();
    if (!i) { if (text) this.toasts.flash(this.whyNot(box, text), 'error'); return; }
    if (box === 'made') {
      if (i.bomId) { this.toasts.flash(`${i.itemName} already has a BOM. Open it and change it.`, 'error'); return; }
      this.pick.set({ box, text: '', open: false, at: 0 });
      this.patch({ itemId: i.itemId, itemName: i.itemName, itemCode: i.itemCode, unitSymbol: i.unitSymbol, decimals: i.decimals });
      this.typeFor(this.forQty());
      this.focus('forQty', true);
      return;
    }
    this.pick.set({ box, text: '', open: false, at: 0 });
    const l = itemLine(i), list = box === 'comp' ? this.allComps : this.allBys;
    list.set([...list(), l]);
    this.touch();
    this.focus(box + (list().length - 1));
    if (box === 'comp' && this.showValue()) this.api.bomCost(i.itemId).subscribe(r => { if (r.success && r.data) { l.unitCost = r.data.unitCost == null ? null : +r.data.unitCost; this.touch(); } });
  }
  /** Nothing in the list is like what was typed: say why, when the item is known. */
  private whyNot(box: Box, text: string): string {
    if (this.itemsBusy()) return 'Reading the items. Try again in a moment.';
    const like = this.items().filter(i => matchesItem(i, text)), i = like.find(x => (x.itemName ?? '').toLowerCase() === text.toLowerCase() || (x.itemCode ?? '').toLowerCase() === text.toLowerCase()) ?? like[0];
    if (!i) return `No item like ${text}. Add it in Masters › Items first.`;
    const why = refuse(i);
    if (why) return why;
    if (i.itemId === this.form()?.itemId) return box === 'by' ? `${i.itemName} is the item made. It cannot be a by-product too.` : `${i.itemName} cannot be a component of itself.`;
    return `${i.itemName} is already on this BOM.`;
  }

  // ── lines ──

  typeQty(l: BomTyped, text: string): void { setQty(l, text); this.touch(); }
  typeLoss(l: BomTyped, text: string): void { setLoss(l, text); this.touch(); }
  typeCost(l: BomTyped, text: string): void { setCost(l, text); this.touch(); }
  remove(l: BomTyped): void { this.allComps.set(this.allComps().filter(x => x !== l)); this.allBys.set(this.allBys().filter(x => x !== l)); this.touch(); }
  typeExtra(e: ExtraLine, change: { name?: string; text?: string }): void {
    if (change.name !== undefined) e.name = change.name;
    if (change.text !== undefined) setExtra(e, change.text);
    if (!this.allExtras().includes(e)) this.allExtras.set([...this.allExtras(), e]);     // the empty row at the end is typed in
    this.touch();
  }
  removeExtra(e: ExtraLine): void { this.allExtras.set(this.allExtras().filter(x => x !== e)); this.touch(); }
  /** Enter: the next box, after the last one the empty line. */
  nextBox(e: Event, card: 'comp' | 'by'): void {
    e.preventDefault();
    const all = [...this.host.nativeElement.querySelectorAll(`.${card} .cb`)] as HTMLInputElement[], to = all[all.indexOf(e.target as HTMLInputElement) + 1];
    if (to) { to.focus(); to.select(); } else this.focus(card);
  }

  /** Enter in "Quantities below are for": the first box of the lines, or the empty line. */
  focusLine(): void { this.focus(this.allComps().length ? 'comp0' : 'comp', true); }

  // ── toolbar actions ──

  onNew(): void { if (this.canAdd() && !this.editing()) this.open('new'); }
  onEdit(): void {
    if (!this.canEdit()) return;
    if (this.view() === 'list') { const r = this.selectedRow(); if (r) { this.editNext = true; this.open(r.bomId); } return; }
    this.startEdit();
  }
  async onDiscard(): Promise<void> {
    if (!(await this.confirmLeave())) return;
    this.conflict.set('');
    const id = this.form()?.bomId;
    if (id) this.load(id); else this.open(null);
  }
  onSave(): void {
    const f = this.form();
    if (!f || !this.canSave() || this.busy()) return;
    const p = bomProblem(this.doc());
    if (p) { this.toasts.flash(p, 'error'); return; }
    this.busy.set(true);
    this.conflict.set('');
    this.api.saveBom(toSave(this.doc())).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.refused(r.message); return; }
        this.toasts.flash(r.message || 'BOM saved.');
        this.mode.set('view');
        if (!f.bomId) { this.openKey = String(r.data); this.open(r.data, true); }
        this.load(r.data);
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not saved.', 'error'); },
    });
  }
  private refused(message?: string): void {
    const m = message || 'Not saved.';
    if (/Reload to see the latest/.test(m)) this.conflict.set(m);
    this.toasts.flash(m, 'error');
  }
  reload(): void { const id = this.form()?.bomId; this.conflict.set(''); if (id) this.load(id); }

  /** Deactivate, or activate again (Alt+X). The lines stay. */
  async onSwitch(): Promise<void> {
    const c = this.current();
    if (!c || !this.canSwitch() || this.busy()) return;
    const on = !c.isActive;
    if (!(await this.ask.confirm(on ? `Activate the BOM of ${c.itemName}?` : `Deactivate the BOM of ${c.itemName}? Stock Journal no longer offers it. Saved journals stay as they are.`))) return;
    this.busy.set(true);
    let version = this.view() === 'form' ? this.form()?.version : null;
    if (version == null) version = (await firstValueFrom(this.api.getBom(c.bomId))).data?.version ?? null;
    this.api.setBomActive(c.bomId, on, version).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { this.refused(r.message); return; }
        this.toasts.flash(r.message || 'Saved.');
        if (this.view() === 'list') this.loadList(); else this.load(c.bomId);
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not saved.', 'error'); },
    });
  }
  /** Opens a new stock journal filled from this BOM; Back comes here again. */
  makeItem(): void {
    const f = this.form();
    if (!f || !this.canMake()) return;
    this.router.navigate(['/finance/inventory/stock-journal'], { queryParams: { open: 'new', bom: f.itemId, back: `/finance/masters/bom?open=${f.bomId}`, backName: 'BOM' } });
  }

  onPrevious(): void { const id = this.position().prev; if (id) this.open(id); }
  onNext(): void { const id = this.position().next; if (id) this.open(id); }
  onFind(): void { setTimeout(() => (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus()); }
  readonly backTo = signal<FinanceBackTo | null>(null);
  async goBack(): Promise<void> {
    if (!(await this.confirmLeave())) return;
    const b = this.backTo();
    if (b && this.view() === 'form') this.router.navigateByUrl(b.url); else this.open(null);
  }
  private async confirmLeave(): Promise<boolean> { return !this.dirty() || (await this.ask.confirm('Leave without saving the changes?')); }

  // ── print (Alt+P): framed by the tenant's letterhead, without cost ──

  onPrint(): void {
    if (this.view() === 'list') this.printer.print(() => this.listPrint());
    else if (this.form()) this.printer.print(this.sheet());
  }
  private name(l: { itemName?: string | null; itemCode?: string | null }): string { return (l.itemName ?? '') + (l.itemCode ? ` (${l.itemCode})` : ''); }
  private sheet(): FinancePrintDoc {
    const f = this.form()!, bys = this.bys();
    return {
      title: `Bill of Materials · ${this.name(f)}`, subtitle: `For ${forText(f)}${f.isActive ? '' : ' · Inactive'}`,
      blocks: [
        ...(f.note ? [{ kind: 'note' as const, text: f.note }] : []),
        { kind: 'table', columns: [{ title: '#' }, { title: 'Component' }, { title: 'Quantity', right: true }, { title: 'Loss %', right: true }, { title: 'With loss', right: true }],
          rows: this.comps().map((l, n) => ({ cells: [String(n + 1), this.name(l), forText(l), l.lossPct ? String(l.lossPct) : '', `${qtyText(withLoss(l))} ${l.unitSymbol ?? ''}`.trim()] })) },
        ...(bys.length ? [{ kind: 'note' as const, text: `Also made: ${bys.map(l => `${l.itemName} ${forText(l)}`).join(', ')}` }] : []),
      ],
    };
  }
  private async listPrint(): Promise<FinancePrintDoc> {
    let rows: BomRow[] = [];
    for (let i = 0; i < 50; i++) {
      const r = await firstValueFrom(this.api.listBoms(this.query(rows.length, 1000)));
      if (!r.success || !r.data) throw new Error(r.message || 'Could not load the BOMs.');
      rows = rows.concat(r.data.rows);
      if (!r.data.hasMore) break;
    }
    return {
      title: 'Bills of Materials', subtitle: [this.showInactive() ? 'With inactive' : 'Active', this.search().trim() ? `Find: ${this.search().trim()}` : ''].filter(Boolean).join(' · '),
      blocks: [{ kind: 'table', columns: [{ title: 'Item made' }, { title: 'For' }, { title: 'Components', right: true }, { title: 'By-products' }, { title: 'Note' }, { title: 'Status' }],
        rows: rows.map(r => ({ cells: [this.name(r), forText(r), String(r.components), this.byText(r), r.note ?? '', r.isActive ? 'Active' : 'Inactive'] })) }],
    };
  }

  // ── keys ──

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented) return;
    if (this.view() === 'form') {
      if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'm') { e.preventDefault(); this.makeItem(); return; }
      if (e.key !== 'Escape') return;
      e.preventDefault();
      if (this.editing()) this.onDiscard(); else this.goBack();
      return;
    }
    const t = e.target as HTMLElement | null;
    if (/^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(t?.tagName ?? '') && !t?.classList?.contains('find-box')) return;
    const n = this.rows().length;
    if (e.key === 'ArrowDown' && n) { e.preventDefault(); this.cursor.set(Math.min(n - 1, this.cursor() + 1)); }
    else if (e.key === 'ArrowUp' && n) { e.preventDefault(); this.cursor.set(Math.max(0, this.cursor() - 1)); }
    else if (e.key === 'Enter' && this.selectedRow()) { e.preventDefault(); this.open(this.selectedRow()!.bomId); }
  }
  private focus(name: string, select = false): void { setTimeout(() => { const b = this.host.nativeElement.querySelector(`[name="${name}"]`) as HTMLInputElement | null; b?.focus(); if (select) b?.select?.(); }, 30); }
}
