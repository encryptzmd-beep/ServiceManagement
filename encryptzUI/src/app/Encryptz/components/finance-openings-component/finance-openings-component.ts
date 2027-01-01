import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, computed, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import {
  AccountGroupDto, CostCentreDto, FinProjectDto, FinanceBranchDto, LEDGER_KIND, OpeningBillDto, OpeningRowDto, OpeningSplitDto,
} from '../../Models/FinanceModels';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { LedgerRowDto } from '../../Models/FinanceModels';
import { LedgerPopupComponent, isCreateKey } from '../finance-ledgers-component/ledger-popup';
import { LedgerPopupRequest } from '../finance-ledgers-component/finance-ledgers-component';
import { GroupPickerComponent } from '../finance-ledgers-component/group-picker';
import { groupAndBelow, groupTree, money } from '../finance-ledgers-component/finance-masters';
import { FinancePrintDoc, FinancePrintService } from '../finance-shell-component/finance-print';
import { exportExcel } from '../crm-reports-component/crm-export';
import {
  BAND_NAMES, OPENING_CHIPS, OpeningSource, TRACK_BY, addDays, bandOf, billsProblem, dmy, isoDate, naturalSide, nextBillNo,
  overdueText, parseAmount, sourceOf, totals,
} from './openings-rules';
import { DialogService } from '../../Services/dialog-service';
import { FinanceStockOpeningsComponent } from './stock-openings';

type Tab = 'ledgers' | 'bills' | 'stock';
interface Draft { text: string; drCr: string; }
interface Band { id: 'liab' | 'asset' | 'pl'; name: string; rows: OpeningRowDto[]; }
/** A split row on screen: the picker value is "cc" or "cc:project". */
interface SplitLine { key: string; amount: string; drCr: string; }
interface BillLine extends Omit<OpeningBillDto, 'amount'> { amount: string; autoDue: boolean; }

/**
 * Finance › Masters › Opening Balances (approved mock docs/mockups/finance-opening-balances.html).
 * Tab 1 types the branch openings like Tally (amount, D / C, Enter next, Ctrl+A saves all changed rows, Esc discards);
 * a bill-wise party's opening is the sum of its bills (Tab 2); a ledger tracked by cost centre or project gets it from
 * its split rows (the panel). The header shows Total Dr, Total Cr and the difference. Saves need Edit on
 * Finance › Opening Balances; the API checks it again and writes every change to the ledger's History.
 */
@Component({
  selector: 'app-finance-openings',
  standalone: true,
  imports: [FormsModule, RouterLink, TransactionToolbarComponent, GroupPickerComponent, LedgerPopupComponent, FinanceStockOpeningsComponent],
  templateUrl: './finance-openings-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-openings-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceOpeningsComponent {
  private ask = inject(DialogService);
  private api = inject(FinanceService);
  private toasts = inject(ToastService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private host = inject(ElementRef<HTMLElement>);
  private destroyRef = inject(DestroyRef);
  private printer = inject(FinancePrintService);

  readonly chips = OPENING_CHIPS;
  readonly trackBy = TRACK_BY;
  readonly money = money;
  readonly dmy = dmy;
  readonly sourceOf = sourceOf;

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly canWrite = signal(false);
  /** Alt+C: a ledger not in the list yet, made in the Ledger popup (Create on Finance Ledgers); typed openings stay. */
  readonly canNewLedger = signal(false);
  readonly ledgerAsk = signal<LedgerPopupRequest | null>(null);
  readonly groups = signal<AccountGroupDto[]>([]);
  readonly branches = signal<FinanceBranchDto[]>([]);
  readonly costCentres = signal<CostCentreDto[]>([]);
  readonly projects = signal<FinProjectDto[]>([]);

  /** 0 = all branches (read only). */
  readonly branchId = signal(0);
  readonly booksStart = signal<string | null>(null);
  readonly rows = signal<OpeningRowDto[]>([]);
  readonly gridBusy = signal(false);
  readonly tab = signal<Tab>('ledgers');

  // ── Tab 1 ──
  readonly search = signal('');
  readonly chip = signal('all');
  readonly groupFilter = signal<number | null>(null);
  readonly plOpen = signal(false);
  readonly drafts = signal<Record<number, Draft>>({});
  readonly tree = computed(() => groupTree(this.groups()));
  /** The phone sheet: the ledger whose amount is typed. */
  readonly sheet = signal<OpeningRowDto | null>(null);
  readonly sheetDraft = signal<Draft>({ text: '', drCr: 'D' });

  // ── split panel ──
  readonly splitFor = signal<OpeningRowDto | null>(null);
  readonly splitLines = signal<SplitLine[]>([]);
  private splitOriginal = '';
  readonly splitRev = signal(0);

  // ── Tab 2 ──
  readonly partyId = signal<number | null>(null);
  readonly partyText = signal('');
  readonly partyOpen = signal(false);
  readonly partyCursor = signal(0);
  readonly partyWithBills = signal(false);
  readonly bills = signal<BillLine[]>([]);
  private billsOriginal = '';
  readonly billsRev = signal(0);
  readonly billsBusy = signal(false);

  readonly branch = computed(() => this.branches().find(b => b.locationId === this.branchId()) ?? null);
  readonly allBranches = computed(() => this.branchId() === 0);
  readonly editable = computed(() => this.canWrite() && !this.allBranches());

  /** The amount on screen of a row (a typed change wins). */
  private valueOf(r: OpeningRowDto, drafts: Record<number, Draft>): { amount: number; drCr: string } {
    const d = drafts[r.ledgerId];
    if (!d) return { amount: r.amount, drCr: r.drCr };
    return { amount: parseAmount(d.text) ?? 0, drCr: d.drCr };
  }

  readonly sums = computed(() => {
    const drafts = this.drafts();
    return totals(this.rows().map(r => this.valueOf(r, drafts)));
  });

  readonly changed = computed(() => {
    const drafts = this.drafts();
    return this.rows().filter(r => {
      const d = drafts[r.ledgerId];
      if (!d) return false;
      const a = parseAmount(d.text);
      return a == null || a !== r.amount || (a > 0 && d.drCr !== r.drCr);
    });
  });

  readonly shown = computed<OpeningRowDto[]>(() => {
    const words = this.search().trim().toLowerCase().split(/\s+/).filter(Boolean);
    const chip = this.chip();
    const drafts = this.drafts();
    const inGroup = this.groupFilter() ? groupAndBelow(this.groups(), this.groupFilter()!) : null;
    return this.rows().filter(r => {
      if (inGroup && !inGroup.has(r.groupId)) return false;
      if (words.length) { const t = (r.name + ' ' + r.groupName).toLowerCase(); if (!words.every(w => t.includes(w))) return false; }
      const amount = this.valueOf(r, drafts).amount;
      switch (chip) {
        case 'with': return amount > 0;
        case 'without': return !amount;
        case 'party': return r.ledgerKind === LEDGER_KIND.party;
        case 'bank': return r.ledgerKind === LEDGER_KIND.bank || r.ledgerKind === LEDGER_KIND.cash;
        default: return true;
      }
    });
  });

  readonly bands = computed<Band[]>(() => {
    const out: Band[] = [];
    for (const r of this.shown()) {
      const id = bandOf(r.nature);
      let b = out.find(x => x.id === id);
      if (!b) { b = { id, name: BAND_NAMES[id], rows: [] }; out.push(b); }
      b.rows.push(r);
    }
    return out;
  });

  readonly withOpening = computed(() => { const d = this.drafts(); return this.rows().filter(r => this.valueOf(r, d).amount > 0).length; });

  // ── split panel ──
  readonly splitOptions = computed(() => {
    const at = this.branchId();
    const ccs = this.costCentres().filter(c => c.locationId === at && c.isActive).sort((a, b) => +b.isDefault - +a.isDefault || a.name.localeCompare(b.name));
    // the split panel's ledger, else the party of Tab 2: by project, or by cost centre only
    const byProject = (this.splitFor()?.trackBy ?? this.billParty()?.trackBy) === 2;
    if (!byProject) return ccs.map(c => ({ key: String(c.costCentreId), cc: c.name, name: c.name }));
    const out: { key: string; cc: string; name: string }[] = [];
    for (const c of ccs) {
      const ps = this.projects().filter(p => p.costCentreId === c.costCentreId && p.isActive)
        .sort((a, b) => +(b.isDefault ?? false) - +(a.isDefault ?? false) || a.name.localeCompare(b.name));
      for (const p of ps) out.push({ key: `${c.costCentreId}:${p.finProjectId}`, cc: c.name, name: p.name });
    }
    return out;
  });
  readonly splitTotal = computed(() => {
    this.splitRev();
    return totals(this.splitLines().map(l => ({ amount: parseAmount(l.amount) ?? 0, drCr: l.drCr })));
  });
  readonly splitDirty = computed(() => { this.splitRev(); return !!this.splitFor() && JSON.stringify(this.splitLines()) !== this.splitOriginal; });

  // ── Tab 2 ──
  readonly parties = computed(() => this.rows().filter(r => r.isBillWise && r.ledgerKind === LEDGER_KIND.party));
  readonly partyMatches = computed(() => {
    const words = this.partyText().trim().toLowerCase().split(/\s+/).filter(Boolean);
    return this.parties().filter(p => (!this.partyWithBills() || p.billCount > 0)
      && (!words.length || words.every(w => (p.name + ' ' + p.groupName).toLowerCase().includes(w))));
  });
  readonly billParty = computed(() => this.parties().find(p => p.ledgerId === this.partyId()) ?? null);
  readonly billTotal = computed(() => {
    this.billsRev();
    return totals(this.bills().map(b => ({ amount: parseAmount(b.amount) ?? 0, drCr: b.drCr })));
  });
  readonly billsDirty = computed(() => { this.billsRev(); return !!this.partyId() && this.billsJson() !== this.billsOriginal; });
  readonly partyPos = computed(() => {
    const list = this.parties();
    const at = list.findIndex(p => p.ledgerId === this.partyId());
    return { prev: at > 0 ? list[at - 1].ledgerId : null, next: at >= 0 && at < list.length - 1 ? list[at + 1].ledgerId : null };
  });

  // ── toolbar ──
  /** The Stock tab (page 25), while it is shown. */
  readonly stock = viewChild(FinanceStockOpeningsComponent);
  readonly dirty = computed(() => this.splitDirty()
    || (this.tab() === 'bills' ? this.billsDirty() : this.tab() === 'stock' ? (this.stock()?.dirty() ?? false) : this.changed().length > 0));
  readonly toolbarMode = computed(() => (this.editable() ? 'edit' : 'view') as 'edit' | 'view');
  readonly canNew = computed(() => this.editable()
    && (!!this.splitFor() || (this.tab() === 'bills' && !!this.partyId()) || (this.tab() === 'stock' && !!this.stock()?.panelFor())));
  readonly canSave = computed(() => this.editable() && this.dirty());
  readonly caption = computed(() => 'Finance › Masters');
  readonly position = computed(() => this.tab() === 'bills' && !this.splitFor() ? this.partyPos() : { prev: null, next: null });

  constructor() {
    forkJoin({ me: this.api.me(), groups: this.api.getGroups(), structure: this.api.getStructure() }).subscribe({
      next: r => {
        if (!r.groups.success) { this.error.set(r.groups.message || 'Could not load Finance.'); this.loading.set(false); return; }
        this.canWrite.set(!!r.me.data?.openings?.edit);
        this.canNewLedger.set(!!r.me.data?.ledgers?.create);
        this.groups.set(r.groups.data ?? []);
        const branches = (r.structure.data?.branches ?? []).filter(b => b.isActive);
        this.branches.set(branches);
        this.costCentres.set(r.structure.data?.costCentres ?? []);
        this.projects.set(r.structure.data?.projects ?? []);
        const q = this.route.snapshot.queryParamMap;
        const wanted = Number(q.get('branch'));
        this.branchId.set(branches.some(b => b.locationId === wanted) ? wanted : branches.find(b => b.isHeadOffice)?.locationId ?? branches[0]?.locationId ?? 0);
        this.loading.set(false);
        this.loadGrid(() => this.openFromRoute());
      },
      error: () => { this.error.set('Could not load Finance. Please try again.'); this.loading.set(false); },
    });
  }

  /** ?ledger=12: its bills (bill-wise party), its split panel, or its row. ?tab=bills opens Tab 2. */
  private openFromRoute(): void {
    const q = this.route.snapshot.queryParamMap;
    const id = Number(q.get('ledger'));
    const row = this.rows().find(r => r.ledgerId === id);
    if (q.get('tab') === 'bills') this.tab.set('bills');
    if (q.get('tab') === 'stock') this.tab.set('stock');
    if (!row) return;
    const src = sourceOf(row);
    if (src === 'bills') this.openBills(row);
    else if (src === 'split') this.openSplit(row);
    else { this.search.set(row.name); this.focusRow(row.ledgerId); }
  }

  openCreate(): void {
    if (!this.canNewLedger()) { this.toasts.flash('You cannot create ledgers. Ask the owner to tick Create on Finance Ledgers in Users & Roles.', 'error'); return; }
    this.ledgerAsk.set({ name: this.search().trim(), from: 'Opening Balances' });
  }
  /** The new ledger joins the grid (the amounts typed so far stay) and its row is found and focused. */
  onLedgerCreated(l: LedgerRowDto): void {
    this.ledgerAsk.set(null);
    this.loadGrid(() => {
      const row = this.rows().find(x => x.ledgerId === l.ledgerId);
      if (row && bandOf(row.nature) === 'pl') this.plOpen.set(true);
      this.search.set(l.name);
      this.focusRow(l.ledgerId);
    });
  }
  onLedgerClosed(): void { this.ledgerAsk.set(null); }

  loadGrid(then?: () => void): void {
    this.gridBusy.set(true);
    this.api.getOpenings(this.branchId() || null).subscribe({
      next: r => {
        this.gridBusy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the openings.', 'error'); return; }
        this.booksStart.set(r.data.booksStart ? isoDate(r.data.booksStart) : null);
        this.rows.set(r.data.rows);
        if (!this.plOpen() && r.data.rows.some(x => bandOf(x.nature) === 'pl' && x.amount > 0)) this.plOpen.set(true);
        then?.();
      },
      error: () => { this.gridBusy.set(false); this.toasts.flash('Could not load the openings.', 'error'); },
    });
  }

  /** A select already shows the new choice when the change is refused: show the kept one again. */
  private keepSelect<T>(s: { set(v: T): void }, keep: T): void { s.set(null as T); setTimeout(() => s.set(keep)); }

  async setBranch(id: number): Promise<void> {
    if (id === this.branchId()) return;
    if (!(await this.confirmLeave())) { this.keepSelect(this.branchId, this.branchId()); return; }
    this.drafts.set({});
    this.closeSplit(true);
    this.branchId.set(Number(id));
    this.router.navigate([], { relativeTo: this.route, queryParams: { branch: id || null }, queryParamsHandling: 'merge', replaceUrl: true });
    this.loadGrid(() => { if (this.partyId()) this.loadBills(); });
  }

  async setTab(t: Tab): Promise<void> {
    if (t === this.tab()) return;
    // the Stock tab keeps its typed rows only while it is shown
    if (this.tab() === 'stock' && this.stock()?.dirty() && !(await this.ask.confirm('Leave the Stock tab without saving the changes?'))) return;
    this.tab.set(t);
    if (t === 'bills' && !this.partyId()) setTimeout(() => this.focusEl('.party-box'));
  }

  // ── Tab 1: typing ──

  draftOf(r: OpeningRowDto): Draft { return this.drafts()[r.ledgerId] ?? { text: r.amount ? money(r.amount) : '', drCr: r.amount ? r.drCr : naturalSide(r.nature) }; }
  amountText(r: OpeningRowDto): string { return this.draftOf(r).text; }
  sideOf(r: OpeningRowDto): string { return this.draftOf(r).drCr; }
  isChanged(r: OpeningRowDto): boolean { return this.changed().some(c => c.ledgerId === r.ledgerId); }
  amountOf(r: OpeningRowDto): number { return this.valueOf(r, this.drafts()).amount; }

  type(r: OpeningRowDto, text: string): void {
    const d = this.draftOf(r);
    this.drafts.update(m => ({ ...m, [r.ledgerId]: { text, drCr: d.drCr } }));
  }

  setSide(r: OpeningRowDto, drCr: 'D' | 'C'): void {
    if (!this.editable() || sourceOf(r) !== 'typed') return;
    const d = this.draftOf(r);
    this.drafts.update(m => ({ ...m, [r.ledgerId]: { text: d.text, drCr } }));
  }

  /** In an amount box: D / C set the side, Enter and ↓ go to the next row, ↑ to the one above. */
  amountKey(e: KeyboardEvent, r: OpeningRowDto): void {
    const k = e.key;
    if (!e.ctrlKey && !e.altKey && (k === 'd' || k === 'D' || k === 'c' || k === 'C')) { e.preventDefault(); this.setSide(r, k.toUpperCase() as 'D' | 'C'); return; }
    this.rowKey(e);
  }

  /** ↑ ↓ Enter move between the rows of the grid (an amount box, or the link of a computed row). */
  rowKey(e: KeyboardEvent): void {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && !(e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT')) return;
    e.preventDefault();
    const all = Array.from(this.host.nativeElement.querySelectorAll('[data-row]')) as HTMLElement[];
    const at = all.indexOf(e.target as HTMLElement);
    const next = all[at + (e.key === 'ArrowUp' ? -1 : 1)];
    if (next) { next.focus(); if (next instanceof HTMLInputElement) next.select(); next.scrollIntoView?.({ block: 'nearest' }); }
  }

  focusAmount(e: FocusEvent): void { (e.target as HTMLInputElement).select(); }

  /** A row that is not typed: its bills or its split panel. */
  openRow(r: OpeningRowDto): void {
    const src = sourceOf(r);
    if (src === 'bills') this.openBills(r);
    else if (src === 'split') this.openSplit(r);
  }

  // ── phone sheet ──

  tapRow(r: OpeningRowDto): void {
    if (sourceOf(r) === 'stock') { this.setTab('stock'); return; }
    if (sourceOf(r) === 'auto') return;
    if (sourceOf(r) !== 'typed') { this.openRow(r); return; }
    if (this.allBranches()) return;
    this.sheet.set(r);
    this.sheetDraft.set({ ...this.draftOf(r) });
    setTimeout(() => this.focusEl('.sheet input'));
  }
  sheetType(text: string): void { this.sheetDraft.update(d => ({ ...d, text })); }
  sheetSide(drCr: 'D' | 'C'): void { this.sheetDraft.update(d => ({ ...d, drCr })); }
  closeSheet(): void { this.sheet.set(null); }
  sheetSave(): void {
    const r = this.sheet();
    if (!r) return;
    this.drafts.update(m => ({ ...m, [r.ledgerId]: { ...this.sheetDraft() } }));
    this.sheet.set(null);
    this.saveGrid();
  }

  // ── split panel ──

  async openSplit(r: OpeningRowDto): Promise<void> {
    if (this.allBranches()) { this.toasts.flash('Choose a branch to see its split rows.', 'error'); return; }
    if (this.splitDirty() && !(await this.ask.confirm('Leave without saving the split rows?'))) return;
    this.splitFor.set(r);
    this.splitLines.set([]);
    this.splitOriginal = '[]';
    this.api.getOpeningSplits(r.ledgerId, this.branchId()).subscribe(res => {
      if (!res.success) { this.toasts.flash(res.message || 'Could not load the split rows.', 'error'); return; }
      const lines = (res.data ?? []).map(s => this.splitLine(s));
      if (!lines.length) lines.push({ key: this.splitOptions()[0]?.key ?? '', amount: '', drCr: naturalSide(r.nature) });
      this.splitLines.set(lines);
      this.splitOriginal = JSON.stringify(lines);
      this.splitRev.update(v => v + 1);
      setTimeout(() => this.focusEl('.drawer [data-split]'));
    });
  }

  private splitLine(s: OpeningSplitDto): SplitLine {
    return { key: s.finProjectId ? `${s.costCentreId}:${s.finProjectId}` : String(s.costCentreId), amount: money(s.amount), drCr: s.drCr };
  }

  async closeSplit(force = false): Promise<void> {
    if (!force && this.splitDirty() && !(await this.ask.confirm('Leave without saving the split rows?'))) return;
    const id = this.splitFor()?.ledgerId;
    this.splitFor.set(null);
    this.splitLines.set([]);
    this.splitOriginal = '';
    if (id) this.focusRow(id);
  }

  splitTouch(): void { this.splitRev.update(v => v + 1); }
  splitSide(i: number, drCr: 'D' | 'C'): void { this.splitLines()[i].drCr = drCr; this.splitTouch(); }
  addSplit(): void {
    const used = new Set(this.splitLines().map(l => l.key));
    const free = this.splitOptions().find(o => !used.has(o.key));
    this.splitLines.update(l => [...l, { key: free?.key ?? '', amount: '', drCr: this.splitFor() ? naturalSide(this.splitFor()!.nature) : 'D' }]);
    this.splitTouch();
    setTimeout(() => { const all = this.host.nativeElement.querySelectorAll('.drawer [data-split]'); (all[all.length - 1] as HTMLElement | undefined)?.focus(); });
  }
  removeSplit(i: number): void { this.splitLines.update(l => l.filter((_, x) => x !== i)); this.splitTouch(); }
  splitKey(e: KeyboardEvent, i: number): void {
    const k = e.key;
    if (!e.ctrlKey && !e.altKey && (k === 'd' || k === 'D' || k === 'c' || k === 'C')) { e.preventDefault(); this.splitSide(i, k.toUpperCase() as 'D' | 'C'); }
    else if (k === 'Enter') { e.preventDefault(); if (i === this.splitLines().length - 1) this.addSplit(); else (this.host.nativeElement.querySelectorAll('.drawer [data-split]')[i + 1] as HTMLElement | undefined)?.focus(); }
  }

  saveSplit(): void {
    const r = this.splitFor();
    if (!r || this.busy()) return;
    const lines = this.splitLines().filter(l => (parseAmount(l.amount) ?? 0) !== 0 || l.key);
    for (const l of lines) {
      const a = parseAmount(l.amount);
      if (a == null || a < 0) { this.toasts.flash('An amount is not a number.', 'error'); return; }
      if (a > 0 && !l.key) { this.toasts.flash(r.trackBy === 2 ? 'Choose the project of every row.' : 'Choose the cost centre of every row.', 'error'); return; }
    }
    const rows: OpeningSplitDto[] = lines.filter(l => (parseAmount(l.amount) ?? 0) > 0).map(l => {
      const [cc, p] = l.key.split(':').map(Number);
      return { openingSplitId: 0, costCentreId: cc, finProjectId: p || null, amount: parseAmount(l.amount) ?? 0, drCr: l.drCr };
    });
    this.busy.set(true);
    this.api.saveOpeningSplits(r.ledgerId, this.branchId(), rows).subscribe({
      next: res => {
        this.busy.set(false);
        if (!res.success) { this.toasts.flash(res.message || 'Not saved.', 'error'); return; }
        this.toasts.flash(res.message || 'Split saved.');
        this.splitOriginal = JSON.stringify(this.splitLines());
        this.splitTouch();
        this.closeSplit(true);
        this.loadGrid();
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not saved.', 'error'); },
    });
  }

  // ── Tab 2: party bills ──

  partyFocus(e: FocusEvent): void { this.partyText.set(''); this.partyCursor.set(0); this.partyOpen.set(true); (e.target as HTMLInputElement).select(); }
  partyTyped(v: string): void { this.partyText.set(v); this.partyCursor.set(0); this.partyOpen.set(true); }
  partyBlur(): void { this.partyOpen.set(false); this.partyText.set(''); }
  partyKey(e: KeyboardEvent): void {
    const list = this.partyMatches();
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!this.partyOpen()) { this.partyOpen.set(true); return; }
      const n = list.length;
      if (n) this.partyCursor.set((this.partyCursor() + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
    } else if (e.key === 'Enter' && this.partyOpen()) {
      e.preventDefault();
      const p = list[this.partyCursor()];
      if (p) this.pickParty(p);
    } else if (e.key === 'Escape' && this.partyOpen()) { e.preventDefault(); e.stopPropagation(); this.partyBlur(); }
  }
  pickParty(p: OpeningRowDto): void {
    this.partyOpen.set(false);
    this.partyText.set('');
    (document.activeElement as HTMLElement | null)?.blur();
    if (p.ledgerId !== this.partyId()) this.openBills(p);
  }

  async openBills(p: OpeningRowDto): Promise<void> {
    if (this.allBranches()) { this.tab.set('bills'); this.partyId.set(p.ledgerId); this.bills.set([]); this.toasts.flash('Choose a branch to enter its bills.', 'error'); return; }
    if (this.billsDirty() && p.ledgerId !== this.partyId() && !(await this.ask.confirm('Leave without saving the bills?'))) return;
    this.tab.set('bills');
    this.partyId.set(p.ledgerId);
    this.loadBills();
  }

  private loadBills(): void {
    const id = this.partyId();
    if (!id || this.allBranches()) { this.bills.set([]); this.billsOriginal = this.billsJson(); return; }
    this.billsBusy.set(true);
    this.api.getOpeningBills(id, this.branchId()).subscribe({
      next: r => {
        this.billsBusy.set(false);
        if (!r.success) { this.toasts.flash(r.message || 'Could not load the bills.', 'error'); return; }
        this.bills.set((r.data ?? []).map(b => ({ ...b, billDate: isoDate(b.billDate), dueDate: isoDate(b.dueDate) || null, amount: money(b.amount), autoDue: false })));
        this.billsOriginal = this.billsJson();
        this.billsRev.update(v => v + 1);
      },
      error: () => { this.billsBusy.set(false); this.toasts.flash('Could not load the bills.', 'error'); },
    });
  }

  private billsJson(): string {
    return JSON.stringify(this.bills().map(b => [b.refType, b.billNo, b.billDate, b.dueDate, b.costCentreId, b.finProjectId, parseAmount(b.amount), b.drCr, b.notes ?? null]));
  }

  billsTouch(): void { this.billsRev.update(v => v + 1); }

  /** A new line: the side follows the party (debtors Dr, creditors Cr); dated the day before the books start. */
  addBill(copy = false): void {
    const p = this.billParty();
    if (!p || !this.editable()) return;
    const last = this.bills()[this.bills().length - 1];
    const date = copy && last?.billDate ? last.billDate : this.booksStart() ? addDays(this.booksStart()!, -1) : isoDate(new Date());
    const line: BillLine = copy && last
      ? { ...last, openingBillId: 0, billNo: last.refType === 1 ? nextBillNo(last.billNo) : last.billNo, autoDue: true,
          dueDate: last.refType === 1 && p.creditDays ? addDays(date, p.creditDays) : last.dueDate }
      : { openingBillId: 0, refType: 1, billNo: '', billDate: date, dueDate: p.creditDays ? addDays(date, p.creditDays) : null, autoDue: true,
          costCentreId: this.defaultCc(), finProjectId: p.trackBy === 2 ? this.defaultProject(this.defaultCc()) : null, amount: '', drCr: naturalSide(p.nature), notes: null };
    this.bills.update(b => [...b, line]);
    this.billsTouch();
    setTimeout(() => { const all = this.host.nativeElement.querySelectorAll('.bills [data-bill]'); (all[all.length - 1] as HTMLElement | undefined)?.focus(); });
  }

  private defaultCc(): number | null {
    if ((this.billParty()?.trackBy ?? 0) === 0) return null;
    return this.costCentres().find(c => c.locationId === this.branchId() && c.isActive && c.isDefault)?.costCentreId ?? null;
  }
  private defaultProject(cc: number | null): number | null {
    return cc ? this.projects().find(p => p.costCentreId === cc && p.isActive && p.isDefault)?.finProjectId ?? null : null;
  }

  removeBill(i: number): void { this.bills.update(b => b.filter((_, x) => x !== i)); this.billsTouch(); }

  billType(b: BillLine, t: number): void {
    b.refType = t;
    if (t === 2) { b.dueDate = null; if (!b.billNo) b.billNo = 'On account'; }
    this.billsTouch();
  }

  /** The due date follows the bill date (+ credit days) until it is changed by hand. */
  billDate(b: BillLine, v: string): void {
    b.billDate = v;
    const days = this.billParty()?.creditDays;
    if (b.refType === 1 && b.autoDue && v && days) b.dueDate = addDays(v, days);
    this.billsTouch();
  }
  dueDate(b: BillLine, v: string): void { b.dueDate = v || null; b.autoDue = false; this.billsTouch(); }
  billSide(b: BillLine, drCr: 'D' | 'C'): void { b.drCr = drCr; this.billsTouch(); }
  billPick(b: BillLine, key: string): void {
    const [cc, p] = (key || '').split(':').map(Number);
    b.costCentreId = cc || null;
    b.finProjectId = p || null;
    this.billsTouch();
  }
  billKey(b: BillLine): string { return b.finProjectId ? `${b.costCentreId}:${b.finProjectId}` : b.costCentreId ? String(b.costCentreId) : ''; }
  overdue(b: BillLine): { text: string; late: boolean } { return overdueText(b, this.booksStart()); }
  amountKeyBill(e: KeyboardEvent, b: BillLine): void {
    const k = e.key;
    if (!e.ctrlKey && !e.altKey && (k === 'd' || k === 'D' || k === 'c' || k === 'C')) { e.preventDefault(); this.billSide(b, k.toUpperCase() as 'D' | 'C'); }
  }

  saveBills(): void {
    const p = this.billParty();
    if (!p || this.busy()) return;
    const lines = this.bills().filter(b => (parseAmount(b.amount) ?? 0) !== 0 || (b.billNo ?? '').trim());
    const sendable = lines.map(b => ({ ...b, amount: b.amount }) as unknown as OpeningBillDto);
    const problem = billsProblem(sendable, p.trackBy, this.booksStart());
    if (problem) { this.toasts.flash(problem, 'error'); return; }
    const rows: OpeningBillDto[] = lines.map(b => ({
      openingBillId: b.openingBillId, refType: b.refType, billNo: (b.billNo ?? '').trim(), billDate: b.billDate, dueDate: b.dueDate || null,
      costCentreId: b.costCentreId ?? null, finProjectId: b.finProjectId ?? null, amount: parseAmount(b.amount) ?? 0, drCr: b.drCr, notes: b.notes ?? null,
    }));
    this.busy.set(true);
    this.api.saveOpeningBills(p.ledgerId, this.branchId(), rows).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { this.toasts.flash(r.message || 'Not saved.', 'error'); return; }
        this.toasts.flash(r.message || 'Bills saved.');
        this.loadBills();
        this.loadGrid();
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not saved.', 'error'); },
    });
  }

  // ── toolbar ──

  onNew(): void {
    if (this.splitFor()) this.addSplit();
    else if (this.tab() === 'bills') this.addBill();
    else if (this.tab() === 'stock') this.stock()?.newRow();
  }

  onSave(): void {
    if (!this.editable()) return;
    if (this.splitFor()) this.saveSplit();
    else if (this.tab() === 'bills') this.saveBills();
    else if (this.tab() === 'stock') this.stock()?.save();
    else this.saveGrid();
  }

  saveGrid(): void {
    const changed = this.changed();
    if (!changed.length || this.busy()) return;
    const bad = changed.find(r => parseAmount(this.drafts()[r.ledgerId].text) == null);
    if (bad) { this.toasts.flash(`The amount of ${bad.name} is not a number.`, 'error'); this.focusRow(bad.ledgerId); return; }
    const rows = changed.map(r => { const d = this.drafts()[r.ledgerId]; return { ledgerId: r.ledgerId, amount: parseAmount(d.text) ?? 0, drCr: d.drCr }; });
    this.busy.set(true);
    this.api.saveOpenings(this.branchId(), rows).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { this.toasts.flash(r.message || 'Not saved.', 'error'); return; }
        this.toasts.flash(r.message || 'Openings saved.');
        this.drafts.set({});
        this.loadGrid();
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not saved.', 'error'); },
    });
  }

  onDiscard(): void {
    if (this.sheet()) { this.closeSheet(); return; }
    if (this.splitFor()) { this.closeSplit(); return; }
    if (this.tab() === 'stock') { this.stock()?.discard(); return; }
    if (this.tab() === 'bills') {
      if (this.billsDirty()) { this.loadBills(); }
      return;
    }
    if (this.changed().length) this.drafts.set({});
  }

  onPrevious(): void { const id = this.position().prev; const p = this.parties().find(x => x.ledgerId === id); if (p) this.openBills(p); }
  onNext(): void { const id = this.position().next; const p = this.parties().find(x => x.ledgerId === id); if (p) this.openBills(p); }
  onFind(): void { if (this.tab() === 'bills') this.focusEl('.party-box'); else if (this.tab() === 'stock') this.stock()?.focusFind(); else this.focusEl('.find-box'); }

  /** Print (Alt+P): the openings of the branch, the party's bills or the opening stock, inside the tenant's letterhead. Never the screen. */
  onPrint(): void {
    const stock = this.tab() === 'stock' ? this.stock() : undefined;
    if (stock) this.printer.print(stock.printDoc());
    else if (this.tab() === 'bills' && this.billParty()) this.printer.print(this.billsPrint());
    else this.printer.print(this.gridPrint());
  }

  private branchLabel(): string { return this.allBranches() ? 'All branches' : this.branch()?.locationName ?? ''; }

  private gridPrint(): FinancePrintDoc {
    const d = this.drafts();
    const s = this.sums();
    const rows = this.rows().filter(r => this.valueOf(r, d).amount > 0);
    const cell = (r: OpeningRowDto, side: string) => { const v = this.valueOf(r, d); return v.drCr === side ? money(v.amount) : ''; };
    return {
      title: 'Opening balances',
      subtitle: `${this.branchLabel()} · as on ${dmy(this.booksStart()) || 'the books start'}`,
      blocks: [{
        kind: 'table',
        columns: [{ title: 'Ledger' }, { title: 'Group' }, { title: 'Debit', right: true }, { title: 'Credit', right: true }],
        rows: [
          ...rows.map(r => ({ cells: [r.name, r.groupName, cell(r, 'D'), cell(r, 'C')] })),
          { cls: 'total', cells: ['Total', '', money(s.dr), money(s.cr)] },
          ...(s.diff ? [{ cls: 'total', cells: ['Difference (Suspense A/c)', '', s.diff < 0 ? money(-s.diff) : '', s.diff > 0 ? money(s.diff) : ''] }] : []),
        ],
      }],
    };
  }

  private billsPrint(): FinancePrintDoc {
    const p = this.billParty()!;
    const t = this.billTotal();
    return {
      title: 'Opening bills · ' + p.name,
      subtitle: `${this.branchLabel()} · as on ${dmy(this.booksStart()) || 'the books start'}`,
      blocks: [{
        kind: 'table',
        columns: [{ title: 'Type' }, { title: 'Bill no' }, { title: 'Bill date' }, { title: 'Due date' }, { title: 'Amount', right: true }, { title: 'Dr / Cr' }, { title: 'Overdue' }],
        rows: [
          ...this.bills().map(b => ({ cells: [b.refType === 2 ? 'Advance' : 'Bill', b.billNo, dmy(b.billDate), dmy(b.dueDate), money(parseAmount(b.amount) ?? 0), b.drCr === 'C' ? 'Cr' : 'Dr', this.overdue(b).text] })),
          { cls: 'total', cells: [`${this.bills().length} lines · net`, '', '', '', money(Math.abs(t.diff)), t.diff < 0 ? 'Cr' : t.diff > 0 ? 'Dr' : '', ''] },
        ],
      }],
    };
  }

  async exportGrid(): Promise<void> {
    const d = this.drafts();
    const rows = this.shown().map(r => {
      const v = this.valueOf(r, d);
      return { name: r.name, group: r.groupName, trackBy: TRACK_BY[r.trackBy]?.name ?? '', debit: v.drCr === 'D' ? v.amount : 0, credit: v.drCr === 'C' ? v.amount : 0 };
    });
    await exportExcel({
      key: 'openings', title: 'Opening Balances', filters: this.branchLabel(), companyName: '', rows,
      fileName: `Opening-Balances-${this.branchLabel().replace(/\s+/g, '-')}-${isoDate(new Date())}.xlsx`,
      columns: [
        { key: 'name', title: 'Ledger' }, { key: 'group', title: 'Group' }, { key: 'trackBy', title: 'Track by' },
        { key: 'debit', title: 'Debit', kind: 'money' }, { key: 'credit', title: 'Credit', kind: 'money' },
      ],
    });
  }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented) return;
    if (isCreateKey(e) && this.tab() === 'ledgers') { e.preventDefault(); this.openCreate(); return; }
    if (e.key === 'Escape') { e.preventDefault(); this.onDiscard(); return; }
    if (e.altKey && !e.ctrlKey && e.key === '1') { e.preventDefault(); this.setTab('ledgers'); return; }
    if (e.altKey && !e.ctrlKey && e.key === '2') { e.preventDefault(); this.setTab('bills'); return; }
    if (e.altKey && !e.ctrlKey && e.key === '3') { e.preventDefault(); this.setTab('stock'); return; }
    if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'd' && this.tab() === 'stock' && this.stock()?.panelFor()) { e.preventDefault(); this.stock()!.copyRow(); return; }
    if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'd' && this.tab() === 'bills' && !this.splitFor()) { e.preventDefault(); this.addBill(true); }
  }

  private async confirmLeave(): Promise<boolean> { return !this.dirty() || (await this.ask.confirm('Leave without saving the changes?')); }
  private focusEl(sel: string): void { setTimeout(() => (this.host.nativeElement.querySelector(sel) as HTMLElement | null)?.focus()); }
  private focusRow(id: number): void {
    setTimeout(() => {
      const el = this.host.nativeElement.querySelector(`[data-row="${id}"]`) as HTMLElement | null;
      el?.focus();
      el?.scrollIntoView?.({ block: 'nearest' });
    });
  }
  trackTag(r: OpeningRowDto): string { return TRACK_BY[r.trackBy]?.tag ?? 'Branch'; }
  srcOf(r: OpeningRowDto): OpeningSource { return sourceOf(r); }
}
