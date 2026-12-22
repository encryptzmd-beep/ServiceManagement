import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { DialogService } from '../../Services/dialog-service';
import { ItemGroupTreeRow } from '../../Models/PriceListModels';
import { SpareStock, StockGodown, StockOpeningItem, StockOpeningRow } from '../../Models/StockOpeningModels';
import { FinancePrintDoc } from '../finance-shell-component/finance-print';
import { exportExcel } from '../crm-reports-component/crm-export';
import { money } from '../finance-ledgers-component/finance-masters';
import { descendants } from '../finance-price-lists-component/price-list-rules';
import { dmy, isoDate } from './openings-rules';
import {
  STOCK_CHIPS, needsPanel, nextBatchNo, panelLabel, parseQty, qtyText, rateText, rowsProblem, serialsFrom, spareSummary, trackTag, valueOf,
} from './stock-opening-rules';

/** A typed row of an item without a panel. */
interface Draft { qty: string; rate: string; godownId: number | null; }
/** A row of the panel (godown × batch, with serial numbers as text). */
interface Line { godownId: number | null; batchNo: string; mfgDate: string; expiryDate: string; qty: string; rate: string; serialText: string; }
interface Band { name: string; rows: StockOpeningItem[]; }

/**
 * Opening Balances › Stock (Alt+3; approved mock docs/mockups/finance-stock-openings.html). The goods on hand on the books
 * start per branch and godown. A plain item is typed in the grid (Qty, Tab, Rate, Enter next; Ctrl+A saves all changed rows);
 * an item with batches, serial numbers or more than one godown opens the panel (Enter) and is saved from there. The value
 * becomes the branch's Opening Stock ledger, so the page reloads its totals after every save (`saved`).
 */
@Component({
  selector: 'app-finance-stock-openings',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './stock-openings.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-openings-component.scss', './stock-openings.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceStockOpeningsComponent {
  private api = inject(FinanceService);
  private toasts = inject(ToastService);
  private ask = inject(DialogService);
  private host = inject(ElementRef<HTMLElement>);

  /** 0 = all branches (read only). */
  readonly branchId = input.required<number>();
  readonly branchName = input<string>('');
  readonly editable = input<boolean>(false);
  readonly booksStart = input<string | null>(null);
  /** After a save: the page reloads its totals (the Opening Stock ledger). */
  readonly saved = output<void>();

  readonly chips = STOCK_CHIPS;
  readonly money = money;
  readonly qtyText = qtyText;
  readonly rateText = rateText;
  readonly trackTag = trackTag;
  readonly panelLabel = panelLabel;
  readonly needsPanel = needsPanel;
  readonly dmy = dmy;

  readonly busy = signal(false);
  readonly loading = signal(true);
  readonly rows = signal<StockOpeningItem[]>([]);
  readonly godowns = signal<StockGodown[]>([]);
  readonly multipleGodowns = signal(false);
  readonly groups = signal<ItemGroupTreeRow[]>([]);

  readonly find = signal('');
  readonly chip = signal(0);
  readonly groupId = signal<number | null>(null);
  readonly drafts = signal<Record<number, Draft>>({});

  // panel
  readonly panelFor = signal<StockOpeningItem | null>(null);
  readonly lines = signal<Line[]>([]);
  readonly linesRev = signal(0);
  private linesOriginal = '';

  // phone sheet (plain items)
  readonly sheet = signal<StockOpeningItem | null>(null);
  readonly sheetDraft = signal<Draft>({ qty: '', rate: '', godownId: null });

  // take from spare parts
  readonly spare = signal<{ ready: SpareStock[]; noRate: SpareStock[]; tracked: SpareStock[] } | null>(null);

  readonly allBranches = computed(() => this.branchId() === 0);
  readonly canEdit = computed(() => this.editable() && !this.allBranches());
  readonly defaultGodown = computed(() => this.godowns().find(g => g.isDefault)?.godownId ?? this.godowns()[0]?.godownId ?? null);

  readonly groupOptions = computed(() => {
    const all = this.groups().filter(g => g.isActive);
    const out: { id: number; name: string }[] = [];
    const walk = (parent: number | null, depth: number) => {
      for (const g of all.filter(x => x.parentId === parent).sort((a, b) => a.name.localeCompare(b.name))) {
        out.push({ id: g.itemGroupId, name: '\u00a0\u00a0'.repeat(depth) + g.name });
        walk(g.itemGroupId, depth + 1);
      }
    };
    walk(null, 0);
    return out;
  });

  /** The values of a plain item on screen (a typed change wins). */
  private current(r: StockOpeningItem, drafts: Record<number, Draft>): { qty: number; rate: number | null; godownId: number | null } {
    const d = drafts[r.itemId];
    if (!d) return { qty: r.qty, rate: r.rowsCount ? r.rate : null, godownId: r.godownId };
    return { qty: parseQty(d.qty) ?? 0, rate: d.rate.trim() ? parseQty(d.rate) : null, godownId: d.godownId };
  }

  readonly changed = computed(() => {
    const drafts = this.drafts();
    return this.rows().filter(r => {
      const d = drafts[r.itemId];
      if (!d || needsPanel(r)) return false;
      const q = parseQty(d.qty);
      const rate = d.rate.trim() ? parseQty(d.rate) : null;
      if (q == null || (d.rate.trim() && rate == null)) return true;
      if (q !== r.qty) return true;
      return q > 0 && ((rate ?? r.purchaseRate ?? 0) !== (r.rate ?? null) || (d.godownId ?? this.defaultGodown()) !== (r.godownId ?? this.defaultGodown()));
    });
  });

  readonly panelDirty = computed(() => { this.linesRev(); return !!this.panelFor() && JSON.stringify(this.lines()) !== this.linesOriginal; });
  readonly dirty = computed(() => this.changed().length > 0 || this.panelDirty());

  readonly shown = computed<StockOpeningItem[]>(() => {
    const words = this.find().trim().toLowerCase().split(/\s+/).filter(Boolean);
    const chip = this.chip();
    const g = this.groupId();
    const inGroup = g == null ? null : g === 0 ? null : descendants(this.groups(), g);
    const drafts = this.drafts();
    return this.rows().filter(r => {
      if (g === 0 && r.itemGroupId != null) return false;
      if (inGroup && (r.itemGroupId == null || !inGroup.has(r.itemGroupId))) return false;
      if (words.length && !words.every(w => (r.name + ' ' + (r.code ?? '')).toLowerCase().includes(w))) return false;
      const qty = this.current(r, drafts).qty;
      switch (chip) {
        case 1: return qty > 0;
        case 2: return !qty;
        case 3: return r.trackBatch || r.trackSerial;
        default: return true;
      }
    });
  });

  readonly bands = computed<Band[]>(() => {
    const out: Band[] = [];
    for (const r of this.shown()) {
      const name = r.groupPath ?? 'Primary';
      let b = out[out.length - 1];
      if (!b || b.name !== name) { b = { name, rows: [] }; out.push(b); }
      b.rows.push(r);
    }
    return out;
  });

  readonly totals = computed(() => {
    const d = this.drafts();
    let value = 0, withStock = 0;
    for (const r of this.rows()) {
      if (needsPanel(r)) { value += r.amount; if (r.qty > 0) withStock++; continue; }
      const c = this.current(r, d);
      if (c.qty > 0) { withStock++; value += valueOf(c.qty, c.rate ?? r.purchaseRate ?? 0); }
    }
    return { value: Math.round(value * 100) / 100, withStock };
  });

  readonly panelTotal = computed(() => {
    this.linesRev();
    let qty = 0, value = 0;
    for (const l of this.lines()) { const q = parseQty(l.qty) ?? 0; qty += q; value += valueOf(q, parseQty(l.rate) ?? 0); }
    return { qty, value: Math.round(value * 100) / 100 };
  });

  constructor() {
    this.api.itemGroupTree().subscribe(r => { if (r.success && r.data) this.groups.set(r.data.groups); });
    effect(() => {
      const id = this.branchId();
      untracked(() => { this.drafts.set({}); this.panelFor.set(null); this.load(id); });
    });
  }

  load(id = this.branchId(), then?: () => void): void {
    this.loading.set(true);
    this.api.stockOpenings({ locationId: id || null, take: 5000 }).subscribe({
      next: r => {
        this.loading.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the stock openings.', 'error'); return; }
        this.rows.set(r.data.rows);
        this.godowns.set(r.data.godowns ?? []);
        this.multipleGodowns.set(r.data.multipleGodowns);
        then?.();
      },
      error: () => { this.loading.set(false); this.toasts.flash('Could not load the stock openings.', 'error'); },
    });
  }

  // ── grid typing ──

  draftOf(r: StockOpeningItem): Draft {
    return this.drafts()[r.itemId] ?? { qty: qtyText(r.qty, r.decimals), rate: r.rowsCount === 1 ? rateText(r.rate) : '', godownId: r.godownId };
  }
  isChanged(r: StockOpeningItem): boolean { return this.changed().some(c => c.itemId === r.itemId); }
  godownOf(r: StockOpeningItem): number | null { return this.draftOf(r).godownId ?? this.defaultGodown(); }
  godownName(id: number | null): string { return this.godowns().find(g => g.godownId === id)?.name ?? ''; }

  setDraft(r: StockOpeningItem, patch: Partial<Draft>): void {
    const d = this.draftOf(r);
    this.drafts.update(m => ({ ...m, [r.itemId]: { ...d, ...patch } }));
  }

  /** The value shown for a row: typed qty × typed rate (or the purchase rate hint). */
  rowValue(r: StockOpeningItem): number | null {
    if (needsPanel(r)) return r.qty > 0 ? r.amount : null;
    const c = this.current(r, this.drafts());
    return c.qty > 0 ? valueOf(c.qty, c.rate ?? r.purchaseRate ?? 0) : null;
  }

  /** Qty: Enter / Tab to the rate; rate: Enter to the next qty; ↑ ↓ move between rows. */
  key(e: KeyboardEvent, r: StockOpeningItem, field: 'qty' | 'rate' | 'open'): void {
    const all = Array.from(this.host.nativeElement.querySelectorAll('[data-srow]')) as HTMLElement[];
    const at = all.indexOf(e.target as HTMLElement);
    let next: HTMLElement | undefined;
    if (e.key === 'Enter' && field === 'open') { e.preventDefault(); this.openPanel(r); return; }
    if (e.key === 'Enter' && e.ctrlKey && this.multipleGodowns()) { e.preventDefault(); this.openGodowns(r); return; }
    if (e.key === 'Enter' && field === 'qty') { e.preventDefault(); next = this.host.nativeElement.querySelector(`[data-srate="${r.itemId}"]`) as HTMLElement | undefined; }
    else if (e.key === 'Enter' || e.key === 'ArrowDown') {
      e.preventDefault();
      // from the rate box, the next row is the one after this item's qty box
      const from = field === 'rate' ? all.findIndex(x => x.getAttribute('data-sqty') === String(r.itemId)) : at;
      next = all[from + 1];
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const from = field === 'rate' ? all.findIndex(x => x.getAttribute('data-sqty') === String(r.itemId)) : at;
      next = all[from - 1];
    }
    if (next) { next.focus(); if (next instanceof HTMLInputElement) next.select(); next.scrollIntoView?.({ block: 'nearest' }); }
  }
  selectAll(e: FocusEvent): void { (e.target as HTMLInputElement).select(); }

  // ── phone ──

  tap(r: StockOpeningItem): void {
    if (needsPanel(r)) { this.openPanel(r); return; }
    if (!this.canEdit()) return;
    this.sheet.set(r);
    this.sheetDraft.set({ ...this.draftOf(r) });
    setTimeout(() => (this.host.nativeElement.querySelector('.sheet input') as HTMLInputElement | null)?.focus());
  }
  sheetSet(patch: Partial<Draft>): void { this.sheetDraft.update(d => ({ ...d, ...patch })); }
  closeSheet(): void { this.sheet.set(null); }
  sheetSave(): void {
    const r = this.sheet();
    if (!r) return;
    this.drafts.update(m => ({ ...m, [r.itemId]: { ...this.sheetDraft() } }));
    this.sheet.set(null);
    this.save();
  }

  // ── panel ──

  /** A plain item into the panel, to spread its stock over more than one godown. */
  openGodowns(r: StockOpeningItem): void {
    if (this.isChanged(r)) { this.toasts.flash('Save or discard the change of ' + r.name + ' first.', 'error'); return; }
    this.openPanel(r);
  }

  async openPanel(r: StockOpeningItem): Promise<void> {
    if (this.allBranches()) { this.toasts.flash('Choose a branch to see its batches and godowns.', 'error'); return; }
    if (this.panelDirty() && !(await this.ask.confirm('Leave without saving the rows of ' + this.panelFor()!.name + '?'))) return;
    this.panelFor.set(r);
    this.lines.set([]);
    this.linesOriginal = '[]';
    this.api.stockOpeningRows(r.itemId, this.branchId()).subscribe(res => {
      if (!res.success) { this.toasts.flash(res.message || 'Could not load the rows.', 'error'); return; }
      const lines: Line[] = (res.data ?? []).map(x => ({
        godownId: x.godownId, batchNo: x.batchNo ?? '', mfgDate: isoDate(x.mfgDate), expiryDate: isoDate(x.expiryDate),
        qty: qtyText(x.qty, r.decimals), rate: rateText(x.rate), serialText: (x.serials ?? []).join('\n'),
      }));
      this.linesOriginal = JSON.stringify(lines);
      if (!lines.length && this.canEdit()) lines.push(this.blankLine(r));
      this.lines.set(lines);
      this.linesRev.update(v => v + 1);
      setTimeout(() => (this.host.nativeElement.querySelector('.spanel [data-line]') as HTMLElement | null)?.focus());
    });
  }

  private blankLine(r: StockOpeningItem): Line {
    return { godownId: this.defaultGodown(), batchNo: '', mfgDate: '', expiryDate: '', qty: '', rate: rateText(r.purchaseRate), serialText: '' };
  }

  async closePanel(force = false): Promise<void> {
    if (!force && this.panelDirty() && !(await this.ask.confirm('Leave without saving these rows?'))) return;
    const id = this.panelFor()?.itemId;
    this.panelFor.set(null);
    this.lines.set([]);
    this.linesOriginal = '';
    if (id) setTimeout(() => (this.host.nativeElement.querySelector(`[data-open="${id}"]`) as HTMLElement | null)?.focus());
  }

  touch(): void { this.linesRev.update(v => v + 1); }
  serialCount(l: Line): number { return serialsFrom(l.serialText).length; }
  /** A serial item: the qty is the count of the serial numbers. */
  serialsTyped(l: Line, text: string): void { l.serialText = text; l.qty = String(serialsFrom(text).length || ''); this.touch(); }

  addLine(copy = false): void {
    const r = this.panelFor();
    if (!r || !this.canEdit()) return;
    const last = this.lines()[this.lines().length - 1];
    const line = copy && last ? { ...last, batchNo: nextBatchNo(last.batchNo), serialText: '', qty: r.trackSerial ? '' : last.qty } : this.blankLine(r);
    this.lines.update(l => [...l, line]);
    this.touch();
    setTimeout(() => { const all = this.host.nativeElement.querySelectorAll('.spanel [data-line]'); (all[all.length - 1] as HTMLElement | undefined)?.focus(); });
  }
  removeLine(i: number): void { this.lines.update(l => l.filter((_, x) => x !== i)); this.touch(); }
  lineValue(l: Line): number { return valueOf(parseQty(l.qty) ?? 0, parseQty(l.rate) ?? 0); }

  savePanel(): void {
    const r = this.panelFor();
    if (!r || this.busy()) return;
    const rows: StockOpeningRow[] = [];
    for (const l of this.lines()) {
      const qty = parseQty(l.qty);
      const rate = parseQty(l.rate);
      if (qty == null || rate == null) { this.toasts.flash(`${r.name}: a quantity or rate is not a number.`, 'error'); return; }
      if (!qty && !l.batchNo.trim() && !l.serialText.trim()) continue;      // an empty row
      rows.push({
        godownId: (this.multipleGodowns() ? l.godownId : null) ?? this.defaultGodown() ?? 0, batchNo: l.batchNo.trim() || null,
        mfgDate: l.mfgDate || null, expiryDate: l.expiryDate || null, qty, rate, serials: r.trackSerial ? serialsFrom(l.serialText) : [],
      });
    }
    const problem = rowsProblem(r, rows, this.multipleGodowns());
    if (problem) { this.toasts.flash(problem, 'error'); return; }
    this.send([{ itemId: r.itemId, version: r.version, rows }], () => this.closePanel(true));
  }

  // ── save all typed rows ──

  save(): void {
    if (this.panelFor()) { this.savePanel(); return; }
    const changed = this.changed();
    if (!changed.length || this.busy()) return;
    const items = [];
    for (const r of changed) {
      const d = this.drafts()[r.itemId];
      const qty = parseQty(d.qty);
      const rate = d.rate.trim() ? parseQty(d.rate) : r.purchaseRate;
      if (qty == null || (d.rate.trim() && rate == null)) { this.toasts.flash(`The quantity or rate of ${r.name} is not a number.`, 'error'); this.focusQty(r.itemId); return; }
      if (qty > 0 && rate == null) { this.toasts.flash(`Type the rate of ${r.name}.`, 'error'); this.focusRate(r.itemId); return; }
      const rows: StockOpeningRow[] = qty > 0
        ? [{ godownId: d.godownId ?? this.defaultGodown() ?? 0, batchNo: null, mfgDate: null, expiryDate: null, qty, rate: rate ?? 0, serials: [] }] : [];
      const problem = rowsProblem(r, rows, false);
      if (problem) { this.toasts.flash(problem, 'error'); this.focusQty(r.itemId); return; }
      items.push({ itemId: r.itemId, version: r.version, rows });
    }
    this.send(items, () => this.drafts.set({}));
  }

  private send(items: { itemId: number; version: number; rows: StockOpeningRow[] }[], done: () => void): void {
    this.busy.set(true);
    this.api.saveStockOpenings(this.branchId(), items).subscribe({
      next: res => {
        this.busy.set(false);
        if (!res.success) { this.toasts.flash(res.message || 'Not saved.', 'error'); return; }
        this.toasts.flash(res.message || 'Opening stock saved.');
        this.linesOriginal = JSON.stringify(this.lines());
        this.touch();
        done();
        this.load();
        this.saved.emit();
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not saved.', 'error'); },
    });
  }

  /** Esc: the sheet, the panel, then the typed changes. True when something was closed or dropped. */
  async discard(): Promise<boolean> {
    if (this.spare()) { this.spare.set(null); return true; }
    if (this.sheet()) { this.closeSheet(); return true; }
    if (this.panelFor()) { await this.closePanel(); return true; }
    if (this.changed().length && (await this.ask.confirm('Drop the changes not saved?'))) { this.drafts.set({}); return true; }
    return false;
  }

  newRow(): void { if (this.panelFor()) this.addLine(); }
  copyRow(): void { if (this.panelFor()) this.addLine(true); }
  focusFind(): void { (this.host.nativeElement.querySelector('.sfind') as HTMLElement | null)?.focus(); }
  private focusQty(id: number): void { setTimeout(() => (this.host.nativeElement.querySelector(`[data-sqty="${id}"]`) as HTMLInputElement | null)?.focus()); }
  private focusRate(id: number): void { setTimeout(() => (this.host.nativeElement.querySelector(`[data-srate="${id}"]`) as HTMLInputElement | null)?.focus()); }

  // ── take from spare parts stock ──

  takeFromSpares(): void {
    if (!this.canEdit()) return;
    this.api.spareStock(this.branchId()).subscribe(r => {
      if (!r.success) { this.toasts.flash(r.message || 'Could not read the spare parts stock.', 'error'); return; }
      const list = r.data ?? [];
      if (!list.length) { this.toasts.flash('No spare part has stock at this branch without an opening.'); return; }
      this.spare.set(spareSummary(list));
    });
  }

  fillFromSpares(): void {
    const s = this.spare();
    if (!s) return;
    const known = new Set(this.rows().map(r => r.itemId));
    const patch: Record<number, Draft> = {};
    for (const x of [...s.ready, ...s.noRate]) {
      if (!known.has(x.itemId)) continue;
      patch[x.itemId] = { qty: String(x.qty), rate: x.purchaseRate != null ? rateText(x.purchaseRate) : '', godownId: this.defaultGodown() };
    }
    this.drafts.update(m => ({ ...m, ...patch }));
    this.spare.set(null);
    const n = Object.keys(patch).length;
    this.toasts.flash(`${n} ${n === 1 ? 'row' : 'rows'} filled. Check them and press Save (Ctrl+A).`);
  }

  // ── print and Excel ──

  printDoc(): FinancePrintDoc {
    const d = this.drafts();
    const rows = this.rows().filter(r => (needsPanel(r) ? r.qty : this.current(r, d).qty) > 0);
    return {
      title: 'Opening stock',
      subtitle: `${this.allBranches() ? 'All branches' : this.branchName()} · as on ${dmy(this.booksStart()) || 'the books start'}`,
      blocks: [{
        kind: 'table',
        columns: [{ title: 'Group' }, { title: 'Item' }, { title: 'Godown' }, { title: 'Qty', right: true }, { title: 'Rate', right: true }, { title: 'Value', right: true }],
        rows: [
          ...rows.map(r => {
            const c = this.current(r, d);
            const panel = needsPanel(r);
            return { cells: [r.groupPath ?? 'Primary', r.name + (r.code ? ` (${r.code})` : ''),
              panel ? panelLabel(r).replace(' ›', '') : this.godownName(c.godownId ?? this.defaultGodown()) || (r.godownName ?? ''),
              `${qtyText(panel ? r.qty : c.qty, r.decimals)} ${r.unitSymbol}`, panel ? (r.rowsCount === 1 && r.rate != null ? rateText(r.rate) : '') : rateText(c.rate ?? r.purchaseRate), money(this.rowValue(r) ?? 0)] };
          }),
          { cls: 'total', cells: ['Total', `${rows.length} items`, '', '', '', money(this.totals().value)] },
        ],
      }],
    };
  }

  async exportExcel(): Promise<void> {
    const d = this.drafts();
    const rows = this.shown().map(r => {
      const c = this.current(r, d);
      const panel = needsPanel(r);
      return { group: r.groupPath ?? 'Primary', item: r.name, code: r.code ?? '', unit: r.unitSymbol, qty: panel ? r.qty : c.qty,
        rate: panel ? (r.rowsCount === 1 ? r.rate ?? null : null) : c.rate ?? r.purchaseRate, value: this.rowValue(r) ?? 0, tracking: trackTag(r) };
    });
    const label = this.allBranches() ? 'All branches' : this.branchName();
    await exportExcel({
      key: 'stock-openings', title: 'Opening Stock', filters: label, companyName: '', rows,
      fileName: `Opening-Stock-${label.replace(/\s+/g, '-')}-${isoDate(new Date())}.xlsx`,
      columns: [
        { key: 'group', title: 'Group' }, { key: 'item', title: 'Item' }, { key: 'code', title: 'Code' }, { key: 'unit', title: 'Unit' },
        { key: 'qty', title: 'Qty', kind: 'number' }, { key: 'rate', title: 'Rate', kind: 'money' }, { key: 'value', title: 'Value', kind: 'money' },
        { key: 'tracking', title: 'Tracking' },
      ],
    });
  }
}
