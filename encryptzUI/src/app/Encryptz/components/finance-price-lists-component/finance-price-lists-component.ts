import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { forkJoin } from 'rxjs';
import { FinanceAuditDto } from '../../Models/FinanceModels';
import { PriceImportRow, PriceList, PriceListPage, PriceRateRow } from '../../Models/PriceListModels';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { FinanceHistoryComponent } from '../finance-shell-component/finance-history';
import { FinancePrintService, PrintRow } from '../finance-shell-component/finance-print';
import { groupTree, money } from '../finance-items-component/item-rules';
import { dmy, downloadSheet, readSheet, todayIso } from '../shared/hsn/hsn-rules';
import { TransactionMode, TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import {
  MAX_PRICE_ROWS, PRICE_IMPORT_COLUMNS, ROUND_OPTIONS, RateChange, changeKey, changesProblem, differs, listLabel, listProblem, netRate, parseRate,
  priceImportRows, toSaveRows, vsSales,
} from './price-list-rules';

const PAGE = 200;

/**
 * Finance › Masters › Price Lists (page 24; layout docs/mockups/finance-price-lists-v2.html): the lists as cards on top,
 * the grid of one list below at full width. The grid shows the rates of one list as on a
 * date; rates typed are saved from the "New rates count from" date, so older vouchers keep their rate. Quantity slabs,
 * Fill rates (Alt+F), Excel export and import. Keys: Alt+N new list, Alt+E edit list, Ctrl+A save, Esc discard,
 * Alt+F fill rates, Ctrl+F find, Alt+P print, Enter next rate.
 */
@Component({
  selector: 'app-finance-price-lists',
  standalone: true,
  imports: [FormsModule, TransactionToolbarComponent, FinanceHistoryComponent],
  templateUrl: './finance-price-lists-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-price-lists-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinancePriceListsComponent {
  private api = inject(FinanceService);
  private ask = inject(DialogService);
  private toasts = inject(ToastService);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);

  readonly money = money;
  readonly dmy = dmy;
  readonly listLabel = listLabel;
  readonly netRate = netRate;
  readonly roundOptions = ROUND_OPTIONS;

  readonly loading = signal(true);
  readonly gridBusy = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly canAdd = signal(false);
  readonly canChange = signal(false);
  readonly readOnly = computed(() => !this.canAdd() && !this.canChange());
  readonly page = signal<PriceListPage | null>(null);
  readonly listId = signal<number | null>(null);
  readonly asOn = signal(todayIso());
  readonly fromDate = signal(todayIso());
  readonly groupId = signal<number | null>(null);
  readonly find = signal('');
  /** Only the items with a list rate or a slab on the date. */
  readonly withRate = signal(false);
  readonly historyOpen = signal(false);
  /** Items whose slab rows are open. */
  readonly openSlabs = signal<ReadonlySet<number>>(new Set());
  readonly rows = signal<PriceRateRow[]>([]);
  readonly total = signal(0);
  readonly history = signal<FinanceAuditDto[] | null>(null);
  private findTimer: ReturnType<typeof setTimeout> | null = null;
  private gridSeq = 0;

  /** Rates typed, not saved yet: "itemId:fromQty" → change. */
  readonly changes = signal<Record<string, RateChange>>({});
  readonly changeCount = computed(() => Object.keys(this.changes()).length);
  readonly dirty = computed(() => this.changeCount() > 0);
  readonly saveError = signal('');

  // the list form (new / edit)
  readonly listForm = signal<PriceList | null>(null);
  readonly listError = signal('');
  readonly oneBranch = signal(false);

  // quantity slab being added
  readonly slabFor = signal<{ itemId: number; fromQty: string; rate: string; discountPct: string } | null>(null);
  readonly slabError = signal('');

  // Fill rates (Alt+F)
  readonly fillOpen = signal(false);
  readonly fill = signal({ sourceListId: null as number | null, sign: -1, percent: 0, round: 0, onlyEmpty: false });
  readonly fillError = signal('');

  // Excel import
  readonly importOpen = signal(false);
  readonly importRowsList = signal<PriceImportRow[]>([]);
  readonly importError = signal('');
  readonly importReady = computed(() => this.importRowsList().filter(r => r.ready).length);

  readonly lists = computed(() => this.page()?.lists ?? []);
  readonly branches = computed(() => this.page()?.branches ?? []);
  readonly tree = computed(() => groupTree((this.page()?.groups ?? []).filter(g => g.isActive)));
  readonly list = computed(() => this.lists().find(l => l.priceListId === this.listId()) ?? null);
  readonly defaultList = computed(() => this.lists().find(l => l.isDefault) ?? null);
  readonly otherLists = computed(() => this.lists().filter(l => l.priceListId !== this.listId() && l.isActive));
  readonly more = computed(() => this.rows().length < this.total());
  readonly editingList = computed(() => this.listForm() !== null);

  // ── toolbar ──
  readonly toolbarMode = computed<TransactionMode>(() => this.editingList() || this.dirty() ? 'edit' : 'view');
  readonly label = computed(() => this.listForm()?.priceListId === 0 ? 'New price list' : this.list()?.name ?? 'Price Lists');
  readonly canNew = computed(() => this.canAdd() && !this.editingList() && !this.dirty());
  readonly canEdit = computed(() => this.canChange() && !this.editingList() && !this.dirty() && !!this.list());
  readonly canSave = computed(() => this.editingList() ? (this.listForm()!.priceListId === 0 ? this.canAdd() : this.canChange()) : this.dirty() && this.canChange());
  readonly canFill = computed(() => this.canChange() && !this.editingList() && !!this.list());

  constructor() { this.load(); }

  load(selectId?: number): void {
    forkJoin({ me: this.api.me(), page: this.api.priceListPage() }).subscribe({
      next: r => {
        this.loading.set(false);
        if (!r.page.success || !r.page.data) { this.error.set(r.page.message || 'Could not load the price lists.'); return; }
        this.error.set('');
        this.canAdd.set(!!r.me.data?.priceLists?.create);
        this.canChange.set(!!r.me.data?.priceLists?.edit);
        this.page.set(r.page.data);
        const keep = selectId ?? this.listId();
        const pick = this.lists().find(l => l.priceListId === keep) ?? this.lists().find(l => l.isActive) ?? this.lists()[0] ?? null;
        this.listId.set(pick?.priceListId ?? null);
        this.loadGrid();
        this.loadHistory();
      },
      error: () => { this.loading.set(false); this.error.set('Could not load the price lists. Please try again.'); },
    });
  }

  private loadHistory(): void {
    const id = this.listId();
    this.history.set(null);
    if (id) this.api.getAudit('PriceList', id).subscribe(r => { if (this.listId() === id) this.history.set(r.success && r.data ? r.data : []); });
  }

  loadGrid(more = false): void {
    const id = this.listId();
    if (!id) { this.rows.set([]); this.total.set(0); return; }
    const seq = ++this.gridSeq;
    this.gridBusy.set(true);
    this.api.priceRates(id, { asOn: this.asOn(), groupId: this.groupId(), find: this.find().trim() || undefined, withRate: this.withRate() || undefined, skip: more ? this.rows().length : 0, take: PAGE }).subscribe({
      next: r => {
        if (seq !== this.gridSeq) return;
        this.gridBusy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the rates.', 'error'); return; }
        this.total.set(r.data.total);
        this.rows.set(more ? [...this.rows(), ...r.data.rows] : r.data.rows);
      },
      error: () => { if (seq === this.gridSeq) { this.gridBusy.set(false); this.toasts.flash('Could not load the rates. Please try again.', 'error'); } },
    });
  }

  /** Asks before dropping rates that are not saved. */
  private async leaveChanges(): Promise<boolean> {
    if (!this.dirty()) return true;
    const ok = await this.ask.confirm({ message: `${this.changeCount()} changed ${this.changeCount() === 1 ? 'rate is' : 'rates are'} not saved. Drop the changes?`, okText: 'Drop changes', kind: 'danger' });
    if (ok) { this.changes.set({}); this.saveError.set(''); }
    return ok;
  }

  async pickList(id: number): Promise<void> {
    if (id === this.listId() || this.editingList()) return;
    if (!(await this.leaveChanges())) return;
    this.listId.set(id);
    this.slabFor.set(null);
    this.openSlabs.set(new Set());
    this.loadGrid();
    this.loadHistory();
  }
  async setAsOn(v: string): Promise<void> {
    if (!v || v === this.asOn()) return;
    if (!(await this.leaveChanges())) { this.asOn.set(this.asOn()); return; }
    this.asOn.set(v);
    // rates typed while looking at a later date count from that date, else a later rate would hide them
    this.fromDate.set(v > todayIso() ? v : todayIso());
    this.loadGrid();
  }
  setWithRate(on: boolean): void { this.withRate.set(!!on); this.loadGrid(); }
  setGroup(g: number | string | null): void { this.groupId.set(g === null || g === '' ? null : +g); this.loadGrid(); }
  setFind(v: string): void {
    this.find.set(v);
    if (this.findTimer) clearTimeout(this.findTimer);
    this.findTimer = setTimeout(() => this.loadGrid(), 250);
  }

  // ── the grid ──

  /** The rate shown in the box: the change typed, else the list rate. */
  rateOf(r: PriceRateRow): number | null {
    const c = this.changes()[changeKey(r.itemId)];
    return c ? c.rate : r.rate;
  }
  discOf(r: PriceRateRow): number | null {
    const c = this.changes()[changeKey(r.itemId)];
    return c ? c.discountPct : r.discountPct;
  }
  isChanged(r: PriceRateRow): boolean { return Object.values(this.changes()).some(c => c.itemId === r.itemId); }
  /** The rate for any quantity (not a slab) was changed. */
  isRateChanged(r: PriceRateRow): boolean { return !!this.changes()[changeKey(r.itemId)]; }
  /** Net rate against the item's sales rate, in %; null without a list rate or a sales rate. */
  vsSales(r: PriceRateRow): number | null { return this.rateOf(r) == null ? null : this.vsOf(r, this.netOf(r)); }
  vsOf(r: PriceRateRow, net: number | null): number | null { return vsSales(net, r.salesRate); }
  pctText(v: number | null): string { return v == null ? '' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1) + '%'; }
  netOf(r: PriceRateRow): number | null { const rate = this.rateOf(r); return rate == null ? r.salesRate : netRate(rate, this.discOf(r)); }

  private put(row: PriceRateRow | undefined, c: RateChange): void {
    const key = changeKey(c.itemId, c.fromQty);
    const next = { ...this.changes() };
    if (row && !differs(row, c)) delete next[key]; else next[key] = c;
    this.changes.set(next);
    this.saveError.set('');
  }
  setRate(r: PriceRateRow, v: string | number | null): void {
    this.put(r, { itemId: r.itemId, fromQty: 0, rate: parseRate(v), discountPct: this.discOf(r) });
  }
  setDisc(r: PriceRateRow, v: string | number | null): void {
    const d = parseRate(v);
    this.put(r, { itemId: r.itemId, fromQty: 0, rate: this.rateOf(r), discountPct: d });
  }
  clearRate(r: PriceRateRow): void { this.put(r, { itemId: r.itemId, fromQty: 0, rate: null, discountPct: null }); }

  /** Slabs as they will be after Save: the saved ones with the changes on top. */
  slabsOf(r: PriceRateRow): { fromQty: number; rate: number | null; discountPct: number | null; changed: boolean }[] {
    const out = new Map<number, { fromQty: number; rate: number | null; discountPct: number | null; changed: boolean }>();
    for (const s of r.slabList) out.set(s.fromQty, { ...s, changed: false });
    for (const c of Object.values(this.changes())) if (c.itemId === r.itemId && c.fromQty > 0) out.set(c.fromQty, { fromQty: c.fromQty, rate: c.rate, discountPct: c.discountPct, changed: true });
    return [...out.values()].filter(s => s.rate != null).sort((a, b) => a.fromQty - b.fromQty);
  }
  isOpen(r: PriceRateRow): boolean { return this.openSlabs().has(r.itemId); }
  toggleSlabs(r: PriceRateRow): void {
    const next = new Set(this.openSlabs());
    if (next.has(r.itemId)) { next.delete(r.itemId); if (this.slabFor()?.itemId === r.itemId) this.slabFor.set(null); } else next.add(r.itemId);
    this.openSlabs.set(next);
  }
  openSlab(r: PriceRateRow): void {
    this.openSlabs.set(new Set([...this.openSlabs(), r.itemId]));
    this.slabFor.set({ itemId: r.itemId, fromQty: '', rate: '', discountPct: '' }); this.slabError.set(''); this.focus('slabQty');
  }
  patchSlab(change: Partial<{ fromQty: string; rate: string; discountPct: string }>): void {
    const s = this.slabFor();
    if (!s) return;
    this.slabFor.set({ ...s, ...change });
    this.slabError.set('');
  }
  /** A slab's rate or discount typed in its row. A rate left empty keeps the slab (use ✕ to remove it). */
  setSlab(r: PriceRateRow, fromQty: number, rate: string | number | null, disc: string | number | null): void {
    const v = parseRate(rate);
    const d = parseRate(disc);
    if (v == null || isNaN(v) || v < 0) { this.saveError.set('Enter the rate of the slab, or remove it with ✕.'); return; }
    if (d != null && (isNaN(d) || d < 0 || d > 100)) { this.saveError.set('The discount is 0 to 100 %.'); return; }
    const saved = r.slabList.find(x => x.fromQty === fromQty);
    const key = changeKey(r.itemId, fromQty);
    const next = { ...this.changes() };
    if (saved && saved.rate === v && (saved.discountPct ?? null) === d) delete next[key]; else next[key] = { itemId: r.itemId, fromQty, rate: v, discountPct: d };
    this.changes.set(next);
    this.saveError.set('');
  }
  addSlab(r: PriceRateRow): void {
    const s = this.slabFor();
    if (!s) return;
    const qty = parseRate(s.fromQty);
    const rate = parseRate(s.rate);
    const disc = parseRate(s.discountPct);
    if (qty == null || isNaN(qty) || qty <= 0) { this.slabError.set('The slab starts at a quantity above 0.'); return; }
    if (rate == null || isNaN(rate) || rate < 0) { this.slabError.set('Enter the rate of the slab.'); return; }
    if (disc != null && (isNaN(disc) || disc < 0 || disc > 100)) { this.slabError.set('The discount is 0 to 100 %.'); return; }
    this.put(r, { itemId: r.itemId, fromQty: qty, rate, discountPct: disc });
    this.slabFor.set(null);
  }
  removeSlab(r: PriceRateRow, fromQty: number): void { this.put(r, { itemId: r.itemId, fromQty, rate: null, discountPct: null }); }

  /** Enter in a rate box goes to the next row's rate. */
  nextRate(e: Event, i: number): void {
    e.preventDefault();
    const boxes = this.host.nativeElement.querySelectorAll('input.rin') as NodeListOf<HTMLInputElement>;
    boxes[i + 1]?.focus();
    boxes[i + 1]?.select();
  }

  // ── toolbar actions ──

  onNew(): void {
    if (!this.canNew()) return;
    this.historyOpen.set(false);
    this.listForm.set({ priceListId: 0, name: '', locationId: null, ratesIncludeGst: false, isDefault: this.lists().length === 0, isActive: true });
    this.oneBranch.set(false);
    this.listError.set('');
    this.focus('listName');
  }
  onEdit(): void {
    const l = this.list();
    if (!this.canEdit() || !l) return;
    this.listForm.set({ ...l });
    this.oneBranch.set(l.locationId != null);
    this.listError.set('');
    this.focus('listName');
  }
  patchList(change: Partial<PriceList>): void {
    const f = this.listForm();
    if (!f) return;
    this.listForm.set({ ...f, ...change });
    this.listError.set('');
  }
  setOneBranch(on: boolean): void {
    this.oneBranch.set(on);
    this.patchList({ locationId: on ? (this.listForm()?.locationId ?? this.branches()[0]?.locationId ?? null) : null, isDefault: on ? false : this.listForm()?.isDefault ?? false });
  }

  async onDiscard(): Promise<void> {
    if (this.editingList()) { this.listForm.set(null); this.listError.set(''); return; }
    await this.leaveChanges();
  }

  onSave(): void {
    if (!this.canSave() || this.busy()) return;
    if (this.editingList()) this.saveList(); else this.saveRates();
  }

  private saveList(): void {
    const f = this.listForm()!;
    const body: PriceList = { ...f, name: f.name.trim(), locationId: this.oneBranch() ? f.locationId : null };
    const problem = listProblem(body, this.lists()) ?? (this.oneBranch() && !body.locationId ? 'Choose the branch.' : null);
    if (problem) { this.listError.set(problem); return; }
    this.busy.set(true);
    this.api.priceListSave(body).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { this.listError.set(r.message || 'Not saved.'); return; }
        this.toasts.flash(r.message || 'Price list saved.');
        this.listForm.set(null);
        this.load(r.data ?? undefined);
      },
      error: e => { this.busy.set(false); this.listError.set(e?.error?.message || 'Not saved.'); },
    });
  }

  private saveRates(): void {
    const id = this.listId();
    const changes = Object.values(this.changes());
    const problem = changesProblem(changes, this.fromDate());
    if (!id || problem) { this.saveError.set(problem ?? 'Choose a price list.'); return; }
    this.busy.set(true);
    this.api.priceRatesSave(id, this.fromDate(), toSaveRows(changes)).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { this.saveError.set(r.message || 'Not saved.'); return; }
        this.toasts.flash(`${r.message || 'Rates saved.'} They count from ${dmy(this.fromDate())}.`);
        this.changes.set({});
        this.saveError.set('');
        // show the rates as they are from the date saved
        if (this.fromDate() > this.asOn()) this.asOn.set(this.fromDate());
        this.loadGrid();
        this.loadHistory();
        this.api.priceListPage().subscribe(p => { if (p.success && p.data) this.page.set(p.data); });
      },
      error: e => { this.busy.set(false); this.saveError.set(e?.error?.message || 'Not saved.'); },
    });
  }

  onFind(): void { setTimeout(() => (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus()); }

  /** Print (Alt+P): the rates as shown, inside the tenant's letterhead. Never the screen. */
  onPrint(): void {
    const l = this.list();
    if (!l) return;
    const rows: PrintRow[] = this.rows().map(r => ({ cells: [
      r.code ?? '', r.name + this.slabsOf(r).map(s => `\nfrom ${s.fromQty} ${r.unitSymbol ?? ''}: ${money(s.rate)}`).join(''), r.unitSymbol ?? '',
      money(r.salesRate), r.rate == null ? 'item rate' : money(r.rate), r.discountPct == null ? '' : String(r.discountPct), money(this.netOf(r)), r.fromDate ? dmy(r.fromDate) : '',
    ] }));
    this.printer.print({
      title: `Price list: ${listLabel(l)}`,
      subtitle: `Rates as on ${dmy(this.asOn())}${l.ratesIncludeGst ? ' · rates include GST' : ''} · ${rows.length} of ${this.total()} items`,
      blocks: [{ kind: 'table', columns: [{ title: 'Code', mono: true }, { title: 'Item' }, { title: 'Unit' }, { title: 'Item rate', right: true },
        { title: 'List rate', right: true }, { title: 'Disc %', right: true }, { title: 'Net', right: true }, { title: 'From' }], rows }],
    });
  }

  /** Excel: every item of the grid (all pages). The first four columns are the import columns. */
  async onExcel(): Promise<void> {
    const id = this.listId();
    const l = this.list();
    if (!id || !l) return;
    const all: PriceRateRow[] = [];
    for (let skip = 0; skip < 100000; skip += 2000) {
      const r = await new Promise<PriceRateRow[]>(done => this.api.priceRates(id, { asOn: this.asOn(), groupId: this.groupId(), find: this.find().trim() || undefined, withRate: this.withRate() || undefined, skip, take: 2000 })
        .subscribe({ next: x => done(x.data?.rows ?? []), error: () => done([]) }));
      all.push(...r);
      if (r.length < 2000) break;
    }
    const out: string[][] = [];
    const n = (v: number | null | undefined) => v == null ? '' : String(v);
    for (const r of all) {
      out.push([r.code ?? '', n(r.rate), n(r.discountPct), '', r.name, r.unitSymbol ?? '', n(r.salesRate), r.fromDate ? dmy(r.fromDate) : '']);
      for (const s of r.slabList) out.push([r.code ?? '', n(s.rate), n(s.discountPct), n(s.fromQty), r.name, r.unitSymbol ?? '', n(r.salesRate), '']);
    }
    await downloadSheet(l.name.slice(0, 30), [...PRICE_IMPORT_COLUMNS, 'Item', 'Unit', 'Item rate', 'From date'], out, `price-list-${l.name.replace(/[^\w-]+/g, '-')}.xlsx`);
  }

  // ── Fill rates ──
  openFill(): void {
    if (!this.canFill()) return;
    this.fillOpen.set(true);
    this.fillError.set('');
  }
  patchFill(change: Partial<{ sourceListId: number | null; sign: number; percent: number; round: number; onlyEmpty: boolean }>): void {
    this.fill.set({ ...this.fill(), ...change });
    this.fillError.set('');
  }
  runFill(): void {
    const id = this.listId();
    const f = this.fill();
    if (!id) return;
    const pct = +f.percent;
    if (!isFinite(pct) || pct < 0 || pct > 1000) { this.fillError.set('The percent is 0 to 1000.'); return; }
    this.busy.set(true);
    this.api.priceFill(id, { asOn: this.asOn(), sourceListId: f.sourceListId, percent: f.sign * pct, round: +f.round, groupId: this.groupId(), find: this.find().trim() || undefined, onlyEmpty: f.onlyEmpty })
      .subscribe({
        next: r => {
          this.busy.set(false);
          if (!r.success || !r.data) { this.fillError.set(r.message || 'Not filled.'); return; }
          if (r.data.length === 0) { this.fillError.set('No rate changes: every rate already matches.'); return; }
          const next = { ...this.changes() };
          for (const x of r.data) {
            const row = this.rows().find(y => y.itemId === x.itemId);
            next[changeKey(x.itemId)] = { itemId: x.itemId, fromQty: 0, rate: x.newRate, discountPct: row?.discountPct ?? null };
          }
          this.changes.set(next);
          this.fillOpen.set(false);
          this.toasts.flash(`${r.data.length} ${r.data.length === 1 ? 'rate is' : 'rates are'} marked changed. Check them and press Save.`);
        },
        error: e => { this.busy.set(false); this.fillError.set(e?.error?.message || 'Not filled.'); },
      });
  }

  // ── Excel import ──
  openImport(): void { if (!this.canFill()) return; this.importOpen.set(true); this.importRowsList.set([]); this.importError.set(''); }
  template(): void { void downloadSheet('Rates', PRICE_IMPORT_COLUMNS, [['CR-220', '215', '2', ''], ['CR-220', '205', '', '10']], 'price-list-template.xlsx'); }
  async onFile(e: Event): Promise<void> {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.importError.set('');
    try {
      const rows = priceImportRows(await readSheet(file));
      if (rows.length === 0) { this.importError.set('The sheet has no rows.'); return; }
      if (rows.length > MAX_PRICE_ROWS) { this.importError.set(`At most ${MAX_PRICE_ROWS} rows at a time.`); return; }
      const id = this.listId()!;
      this.busy.set(true);
      this.api.priceImport(id, this.asOn(), rows).subscribe({
        next: r => {
          this.busy.set(false);
          if (!r.success || !r.data) { this.importError.set(r.message || 'Not checked.'); return; }
          this.importRowsList.set(r.data);
        },
        error: x => { this.busy.set(false); this.importError.set(x?.error?.message || 'Not checked.'); },
      });
    } catch { this.importError.set('This file cannot be read. Save it as an Excel workbook (.xlsx) and try again.'); }
  }
  applyImport(): void {
    const ready = this.importRowsList().filter(r => r.ready && r.itemId);
    if (ready.length === 0) return;
    const next = { ...this.changes() };
    for (const r of ready) next[changeKey(r.itemId!, r.fromQty ?? 0)] = { itemId: r.itemId!, fromQty: r.fromQty ?? 0, rate: r.rate, discountPct: r.discountPct };
    this.changes.set(next);
    this.importOpen.set(false);
    this.toasts.flash(`${ready.length} ${ready.length === 1 ? 'rate is' : 'rates are'} marked changed. Check them and press Save.`);
  }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented) return;
    if (e.altKey && !e.ctrlKey && (e.key === 'f' || e.key === 'F')) { e.preventDefault(); this.openFill(); return; }
    if (e.key === 'Escape') {
      if (this.fillOpen()) { e.preventDefault(); this.fillOpen.set(false); return; }
      if (this.importOpen()) { e.preventDefault(); this.importOpen.set(false); return; }
      if (this.historyOpen()) { e.preventDefault(); this.historyOpen.set(false); return; }
      if (this.slabFor()) { e.preventDefault(); this.slabFor.set(null); return; }
      if (this.editingList()) { e.preventDefault(); void this.onDiscard(); }
    }
  }

  readonly historyOf = (a: FinanceAuditDto) => {
    const yesNo = new Set(['Active', 'Default', 'Rates include GST']);
    try {
      return (JSON.parse(a.changes || '[]') as { field: string; old: unknown; new: unknown }[]).map(c => {
        const text = (v: unknown) => v === '' || v == null ? '—' : yesNo.has(c.field) ? (String(v) === '1' || v === true ? 'Yes' : String(v) === '0' || v === false ? 'No' : String(v)) : String(v);
        return { field: c.field, old: text(c.old), new: text(c.new) };
      });
    } catch { return []; }
  };

  indent(depth: number): string { return '\u00a0\u00a0\u00a0'.repeat(depth); }
  private focus(name: string): void { setTimeout(() => (this.host.nativeElement.querySelector(`[name="${name}"]`) as HTMLElement | null)?.focus()); }
}
