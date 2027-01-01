import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Subject, debounceTime, firstValueFrom, forkJoin } from 'rxjs';
import {
  AccountGroupDto, CustomFieldDto, FinanceAuditDto, FinanceBranchDto, LEDGER_KIND, LedgerDto, LedgerPageDto, LedgerRowDto, PartyAddressDto,
} from '../../Models/FinanceModels';
import { PriceList } from '../../Models/PriceListModels';
import { FinanceService } from '../../Services/finance-service';
import { ApiResponse } from '../../Models/ApiModels';
import { FinanceHistoryComponent } from '../finance-shell-component/finance-history';
import { ToastService } from '../../Services/toast-service';
import { TransactionMode, TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { STATES, gstinProblem } from '../finance-settings-component/finance-rules';
import { exportExcel } from '../crm-reports-component/crm-export';
import {
  GST_REG_PICK, GST_REG_TYPES, GST_SUPPLY_TYPES, OUTSIDE_INDIA, fitSupplyType, supplyTypesFor, GroupNode, LEDGER_FILTERS, NATURES, PARTY_ROLES, SortKey, TAX_SIDES, TAX_TYPES, balanceText, groupTree, isGstRegistered,
  initials, ledgerTone, ledgerType, mobileText, money, panOfGstin, sortRows,
} from './finance-masters';
import { GroupPickerComponent } from './group-picker';
import { TRACK_BY } from '../finance-openings-component/openings-rules';
import { FinancePrintDoc, FinancePrintService, PrintBlock } from '../finance-shell-component/finance-print';
import { fieldsFor, optionsOf, valueOf, valueProblem, valueText } from '../finance-custom-fields-component/custom-fields';
import { DialogService } from '../../Services/dialog-service';

const PAGE = 200;

/**
 * Alt+C from a ledger picker: the Ledger form opens in a popup over the page (ledger-popup.ts).
 * name: what was typed in the picker; party: the picker wants a party (1 customer → Sundry Debtors, 2 supplier → Sundry Creditors).
 */
export interface LedgerPopupRequest { name?: string | null; party?: 1 | 2 | null; from?: string | null; /** Contra: a new bank account. */ bank?: boolean; }
/** Indirect Expenses, Sundry Creditors, Sundry Debtors (seeded groups). */
const SYS_INDIRECT_EXPENSES = 8, SYS_BANK_ACCOUNTS = 16, SYS_CREDITORS = 26, SYS_DEBTORS = 27;

/** A new ledger: the fields every form has. */
function blankLedger(groupId: number): LedgerDto {
  return {
    ledgerId: 0, groupId, ledgerKind: 0, nature: 0, name: '', alias: null, partyRole: null, gstin: null, gstRegType: null, stateCode: null, pan: null,
    creditDays: null, creditLimit: null, creditLimitMode: null, priceListId: null, taxType: null, taxSide: null, taxRate: null, notes: null,
    isBillWise: false, isSystem: false, isActive: true, trackBy: 0,
    openings: [], addresses: [],
  };
}

/**
 * Finance › Masters › Ledgers: the list (search, type chips, group filter, sort, Excel) and one form for every
 * ledger whose fields follow its group (party, bank, tax, others). Keys: Alt+N new, Alt+E edit, Ctrl+A save,
 * Esc discard, Alt+D deactivate, PgUp/PgDn previous/next, Ctrl+F find, Alt+G group, ↑ ↓ Enter in the list.
 * Only the owner changes ledgers for now; the API checks it again and audits every save.
 */
@Component({
  selector: 'app-finance-ledgers',
  standalone: true,
  imports: [FormsModule, DatePipe, RouterLink, TransactionToolbarComponent, FinanceHistoryComponent, GroupPickerComponent],
  templateUrl: './finance-ledgers-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-ledgers-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceLedgersComponent implements OnInit {
  private ask = inject(DialogService);
  private api = inject(FinanceService);
  private toasts = inject(ToastService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private host = inject(ElementRef<HTMLElement>);
  private destroyRef = inject(DestroyRef);
  private printer = inject(FinancePrintService);

  /** Set: the page runs as the Alt+C popup (no list, no address change); Save and use emits created. */
  readonly popup = input<LedgerPopupRequest | null>(null);
  /** The saved ledger, as a picker row. */
  readonly created = output<LedgerRowDto>();
  /** Closed without saving. */
  readonly closed = output<void>();

  readonly K = LEDGER_KIND;
  readonly filters = LEDGER_FILTERS;
  readonly roles = PARTY_ROLES;
  readonly regTypes = GST_REG_PICK;
  readonly taxTypes = TAX_TYPES;
  readonly taxSides = TAX_SIDES;
  readonly natures = NATURES;
  readonly trackByOpts = TRACK_BY;
  readonly states = Object.entries(STATES).map(([code, name]) => ({ code, name }));
  /** The state of an unregistered party can also be outside India (96): an overseas party. */
  readonly partyStates = [...this.states, { code: OUTSIDE_INDIA, name: 'Outside India' }];
  readonly balanceText = balanceText;
  readonly ledgerType = ledgerType;
  readonly ledgerTone = ledgerTone;
  readonly initials = initials;
  readonly mobileText = mobileText;
  readonly money = money;

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  /** From Users & Roles (Finance › Ledgers); the API checks every save again. */
  readonly canAdd = signal(false);
  readonly canChange = signal(false);
  readonly readOnly = computed(() => !this.canAdd() && !this.canChange());
  readonly groups = signal<AccountGroupDto[]>([]);
  readonly branches = signal<FinanceBranchDto[]>([]);
  readonly settings = signal<Record<string, string>>({});
  /** The tenant's custom fields (Finance Settings › Custom fields): the form's More details. */
  readonly customFields = signal<CustomFieldDto[]>([]);
  readonly priceLists = signal<PriceList[]>([]);
  readonly defaultPriceList = computed(() => this.priceLists().find(p => p.isDefault)?.name ?? null);
  readonly optionsOf = optionsOf;
  readonly valueText = valueText;

  // ── list ──
  readonly rows = signal<LedgerRowDto[]>([]);
  readonly hasMore = signal(false);
  readonly listBusy = signal(false);
  readonly search = signal('');
  readonly filter = signal('');
  readonly groupFilter = signal<number | null>(null);
  readonly showInactive = signal(false);
  readonly sortKey = signal<SortKey>('name');
  readonly sortDir = signal<1 | -1>(1);
  readonly cursor = signal(0);
  private searchTyped = new Subject<string>();

  // ── form ──
  readonly view = signal<'list' | 'form'>('list');
  readonly mode = signal<TransactionMode>('view');
  readonly form = signal<LedgerDto | null>(null);
  private original = signal('');
  private rev = signal(0);
  /** Edit was pressed on a row of the list: the ledger opens for editing. */
  private editNext = false;
  /** The ledger the address asks for (?open=12 or ?open=new). */
  private openKey: string | null | undefined = undefined;
  readonly history = signal<FinanceAuditDto[] | null>(null);

  readonly tree = computed(() => groupTree(this.groups()));
  readonly pickable = computed(() => this.tree().filter(n => n.group.isActive));
  readonly shown = computed(() => {
    const rows = sortRows(this.rows(), this.sortKey(), this.sortDir());
    return rows;
  });
  readonly selectedRow = computed(() => this.shown()[this.cursor()] ?? null);

  readonly group = computed(() => {
    const f = this.form();
    this.rev();
    return f ? this.groups().find(g => g.groupId === f.groupId) ?? null : null;
  });
  readonly kind = computed(() => this.group()?.ledgerKind ?? LEDGER_KIND.other);
  /** The custom fields of the ledger's group (or of all ledgers), in their order. */
  readonly moreFields = computed(() => { this.rev(); const f = this.form(); return f ? fieldsFor(f.groupId, this.customFields(), this.groups()) : []; });
  /** A customer's ledger (F1.7): mobile, e-mail, address, PIN, GSTIN, state and PAN come from the customer. */
  readonly linked = computed(() => !!this.form()?.customerId);
  readonly groupPath = computed(() => { this.rev(); return this.tree().find(n => n.group.groupId === this.form()?.groupId)?.path ?? ''; });
  readonly editing = computed(() => this.mode() !== 'view');
  readonly dirty = computed(() => {
    this.rev();
    const f = this.form();
    return !!f && this.editing() && JSON.stringify(f) !== this.original();
  });
  /** An unregistered party whose state is 96: outside India (registration Overseas). */
  readonly overseas = computed(() => { this.rev(); const f = this.form(); return !!f && !this.registered() && (f.stateCode === OUTSIDE_INDIA || f.gstRegType === 7); });
  /** The supply types that fit the party's registration. */
  readonly supplyOptions = computed(() => { this.rev(); const f = this.form(); return supplyTypesFor(this.overseas() ? 7 : f?.gstRegType); });
  readonly gstinCheck = computed(() => {
    this.rev();
    const g = (this.form()?.gstin ?? '').trim().toUpperCase();
    if (!g) return null;
    if (this.form()?.gstRegType === 6) return /^[0-9A-Z]{15}$/.test(g) ? { ok: true, text: 'UIN' } : { ok: false, text: 'A UIN has 15 letters and digits.' };
    const problem = gstinProblem(g);
    return problem ? { ok: false, text: problem } : { ok: true, text: `Valid · ${STATES[g.slice(0, 2)] ?? ''}` };
  });
  readonly openingTotal = computed(() => {
    this.rev();
    return (this.form()?.openings ?? []).reduce((s, o) => s + (o.drCr === 'C' ? -1 : 1) * (+o.amount || 0), 0);
  });
  /** Openings plus saved vouchers, all branches (from the API; Dr is plus). */
  readonly balanceTotal = computed(() => { this.rev(); return (this.form()?.balances ?? []).reduce((s, b) => s + (+b.balance || 0), 0); });
  /** The page of a voucher type (Journal so far). */
  voucherLink(type: number): string { return type === 5 ? '/finance/vouchers/journal' : '/finance'; }
  /** A bill-wise party or a split ledger: its openings come from Opening Balances (bills / split rows), not this form. */
  readonly openingComputed = computed(() => { this.rev(); const f = this.form(); return !!f && (f.isBillWise || (f.trackBy ?? 0) > 0); });
  readonly defaultLimitMode = computed(() => this.settings()['Party.CreditLimitMode'] || 'Warn');
  /** The "GST registered" tick: Regular, Composition or SEZ. Off = unregistered; the GST card is hidden. */
  readonly registered = computed(() => {
    this.rev();
    const f = this.form();
    return !!f && isGstRegistered(f.gstRegType, f.gstin);
  });

  // ── group search (type any part of the path; ↑ ↓ Enter picks; Esc closes) ──
  readonly groupText = signal('');
  readonly groupOpen = signal(false);
  readonly groupCursor = signal(0);
  readonly groupMatches = computed<GroupNode[]>(() => {
    const words = this.groupText().trim().toLowerCase().split(/\s+/).filter(Boolean);
    const all = this.pickable();
    return words.length ? all.filter(n => { const p = n.path.toLowerCase(); return words.every(w => p.includes(w)); }) : all;
  });

  // ── toolbar ──
  readonly toolbarMode = computed<TransactionMode>(() => this.view() === 'list' ? 'view' : this.mode() === 'new' ? 'edit' : this.mode());
  readonly label = computed(() => this.view() === 'list' ? 'Ledgers' : (this.form()?.ledgerId ? this.form()!.name : 'New ledger') || 'New ledger');
  readonly caption = computed(() => this.view() === 'list' ? 'Finance › Masters' : 'Finance › Masters › Ledgers');
  readonly canEdit = computed(() => this.canChange() && (this.view() === 'list' ? !!this.selectedRow() : this.mode() === 'view' && !!this.form()));
  readonly canSave = computed(() => this.view() === 'form' && this.editing() && ((this.form()?.ledgerId ?? 0) > 0 ? this.canChange() : this.canAdd()));
  readonly current = computed(() => this.view() === 'list' ? this.selectedRow() : this.rows().find(r => r.ledgerId === this.form()?.ledgerId) ?? null);
  readonly canCancel = computed(() => {
    if (!this.canChange()) return false;
    if (this.view() === 'list') { const r = this.selectedRow(); return !!r && !r.isSystem; }
    const f = this.form();
    return !!f && f.ledgerId > 0 && !f.isSystem;
  });
  readonly cancelLabel = computed(() => (this.view() === 'list' ? this.selectedRow()?.isActive : this.form()?.isActive) === false ? 'Activate' : 'Deactivate');
  readonly position = computed(() => {
    if (this.view() === 'list') return { prev: null, next: null };
    const list = this.shown();
    const at = list.findIndex(r => r.ledgerId === this.form()?.ledgerId);
    return { prev: at > 0 ? list[at - 1].ledgerId : null, next: at >= 0 && at < list.length - 1 ? list[at + 1].ledgerId : null };
  });

  constructor() {
    this.searchTyped.pipe(debounceTime(250), takeUntilDestroyed(this.destroyRef)).subscribe(() => this.loadList());
    this.api.getCustomFields().subscribe({ next: r => this.customFields.set(r.success ? r.data ?? [] : []), error: () => this.customFields.set([]) });
    // the price lists a party can carry (page 24); none while Finance price lists are not set up
    this.api.priceListPage().subscribe({ next: r => this.priceLists.set(r.success ? r.data?.lists ?? [] : []), error: () => this.priceLists.set([]) });
  }

  ngOnInit(): void {
    forkJoin({ me: this.api.me(), groups: this.api.getGroups(), structure: this.api.getStructure(), settings: this.api.getSettings() })
      .subscribe({
        next: r => {
          if (!r.groups.success) { this.error.set(r.groups.message || 'Could not load the groups.'); this.loading.set(false); return; }
          this.canAdd.set(!!r.me.data?.ledgers?.create);
          this.canChange.set(!!r.me.data?.ledgers?.edit);
          this.groups.set(r.groups.data ?? []);
          this.branches.set((r.structure.data?.branches ?? []).filter(b => b.isActive));
          this.settings.set(r.settings.data?.values ?? {});
          this.loading.set(false);
          if (this.popup()) { this.startPopup(); return; }
          const g = Number(this.route.snapshot.queryParamMap.get('group'));
          if (g > 0) this.groupFilter.set(g);
          this.loadList();
          this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(p => { if (p.get('open') !== this.openKey) { this.openKey = p.get('open'); this.openFromRoute(this.openKey); } });
        },
        error: () => { this.error.set('Could not load Finance. Please try again.'); this.loading.set(false); },
      });
  }

  // ── list ──

  loadList(more = false): void {
    this.listBusy.set(true);
    const after = more ? this.rows()[this.rows().length - 1]?.name : null;
    this.api.listLedgers({
      search: this.search().trim(), filter: this.filter() || null, groupId: this.groupFilter(), inactive: this.showInactive(),
      afterName: after, take: PAGE,
    }).subscribe({
      next: r => {
        this.listBusy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Could not load the ledgers.', 'error'); return; }
        this.rows.set(more ? [...this.rows(), ...r.data.rows] : r.data.rows);
        this.hasMore.set(r.data.hasMore);
        if (!more) this.cursor.set(0);
      },
      error: () => { this.listBusy.set(false); this.toasts.flash('Could not load the ledgers.', 'error'); },
    });
  }

  onSearch(v: string): void { this.search.set(v); this.searchTyped.next(v); }
  setFilter(id: string): void { this.filter.set(id); this.loadList(); }
  setGroupFilter(id: number | null): void {
    this.groupFilter.set(id || null);
    this.router.navigate([], { relativeTo: this.route, queryParams: { group: id || null }, queryParamsHandling: 'merge', replaceUrl: true });
    this.loadList();
  }
  toggleInactive(): void { this.showInactive.set(!this.showInactive()); this.loadList(); }
  sortBy(key: SortKey): void {
    if (this.sortKey() === key) this.sortDir.set(this.sortDir() === 1 ? -1 : 1);
    else { this.sortKey.set(key); this.sortDir.set(key === 'balance' ? -1 : 1); }
  }
  sortMark(key: SortKey): string { return this.sortKey() !== key ? '' : this.sortDir() === 1 ? '▲' : '▼'; }
  pick(i: number): void { this.cursor.set(i); }
  open(id: number | 'new' | null, replaceUrl = false): Promise<boolean> {
    return this.router.navigate([], { relativeTo: this.route, queryParams: { open: id }, queryParamsHandling: 'merge', replaceUrl });
  }

  async exportList(): Promise<void> {
    // one column per active custom field, filled from every ledger's values
    const fields = this.customFields().filter(c => c.isActive).sort((a, b) => a.sortOrder - b.sortOrder);
    const values = new Map<string, string>();
    if (fields.length) {
      const r = await firstValueFrom(this.api.getCustomValues()).catch(() => null);
      for (const v of r?.data ?? []) values.set(`${v.recordId}:${v.customFieldId}`, v.value ?? '');
    }
    const extra = (id: number) => Object.fromEntries(fields.map(c => ['cf' + c.customFieldId, valueText(c, values.get(`${id}:${c.customFieldId}`))]));
    const rows: Record<string, string | number>[] = this.shown().map(r => ({
      ...extra(r.ledgerId),
      name: r.name, alias: r.alias ?? '', group: r.groupName, type: ledgerType(r), gstin: r.gstin ?? '', mobile: r.mobile ?? '',
      debit: r.balance > 0 ? r.balance : 0, credit: r.balance < 0 ? -r.balance : 0, status: r.isActive ? 'Active' : 'Inactive',
    }));
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, '0');
    await exportExcel({
      key: 'ledgers', title: 'Ledgers', filters: '', companyName: '', rows,
      fileName: `Ledgers-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.xlsx`,
      columns: [
        { key: 'name', title: 'Ledger' }, { key: 'alias', title: 'Alias' }, { key: 'group', title: 'Group' }, { key: 'type', title: 'Type' },
        { key: 'gstin', title: 'GSTIN' }, { key: 'mobile', title: 'Mobile' }, { key: 'debit', title: 'Balance Dr', kind: 'money' },
        { key: 'credit', title: 'Balance Cr', kind: 'money' }, { key: 'status', title: 'Status' },
        ...fields.map(c => ({ key: 'cf' + c.customFieldId, title: c.label })),
      ],
    });
  }

  // ── form ──

  private openFromRoute(id: string | null): void {
    this.history.set(null);
    if (!id) { this.view.set('list'); this.form.set(null); this.mode.set('view'); return; }
    this.view.set('form');
    if (id === 'new') { this.startNew(); return; }
    this.loadLedger(Number(id), this.editNext);
    this.editNext = false;
  }

  private loadLedger(id: number, edit = false): void {
    this.busy.set(true);
    this.api.getLedger(id).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Ledger not found.', 'error'); this.open(null); return; }
        this.setForm(r.data, edit ? 'edit' : 'view');
        const at = this.shown().findIndex(x => x.ledgerId === id);
        if (at >= 0) this.cursor.set(at);
        this.loadHistory();
      },
      error: () => { this.busy.set(false); this.toasts.flash('Could not open the ledger.', 'error'); },
    });
  }

  private setForm(l: LedgerDto, mode: TransactionMode): void {
    l.openings = l.openings ?? [];
    l.addresses = l.addresses ?? [];
    l.customValues = l.customValues ?? [];
    l.gstRegType ??= null; l.stateCode ??= null; l.creditLimitMode ??= null; l.priceListId ??= null; l.taxType ??= null; l.taxSide ??= null;
    if (l.gstRegType == null && l.gstin) l.gstRegType = 1;
    this.form.set(l);
    this.original.set(JSON.stringify(l));
    this.mode.set(mode);
    this.rev.update(v => v + 1);
    if (mode !== 'view') this.focusFirst();
  }

  private startNew(): void {
    const first = this.groupFilter() ?? this.pickable().find(n => n.group.systemNo === 27)?.group.groupId ?? this.pickable()[0]?.group.groupId ?? 0;
    const l = blankLedger(first);
    l.openings = this.branches().map(b => ({ locationId: b.locationId, locationName: b.locationName, amount: 0, drCr: 'D' }));
    this.applyGroupDefaults(l);
    this.setForm(l, 'new');
    this.history.set(null);
  }

  /** The popup: a new ledger with the typed name, in the group the picker needs. */
  private startPopup(): void {
    const req = this.popup()!;
    this.view.set('form');
    if (!this.canAdd()) { this.error.set('You cannot create ledgers. Ask the owner to tick Create on Finance Ledgers in Users & Roles.'); return; }
    const sys = req.party === 2 ? SYS_CREDITORS : req.party === 1 ? SYS_DEBTORS : req.bank ? SYS_BANK_ACCOUNTS : SYS_INDIRECT_EXPENSES;
    const g = this.pickable().find(n => n.group.systemNo === sys)?.group.groupId;
    if (g) this.groupFilter.set(g);
    this.startNew();
    this.groupFilter.set(null);
    const f = this.form();
    if (f) {
      f.name = (req.name ?? '').trim();
      if (req.party) f.partyRole = req.party;
      this.original.set(JSON.stringify(f));
      this.touch();
    }
  }

  /** A party starts with its role (debtors: customer, creditors: supplier), bill-wise on and the default credit days. */
  private applyGroupDefaults(l: LedgerDto): void {
    const g = this.groups().find(x => x.groupId === l.groupId);
    if (!g) return;
    if (g.ledgerKind === LEDGER_KIND.party) {
      // a new ledger follows the group it is put in; an existing one keeps the role it was given
      if (!l.partyRole || !l.ledgerId) l.partyRole = this.isUnder(g, 26) ? 2 : 1;
      if (!l.ledgerId) { l.isBillWise = true; l.creditDays ??= Number(this.settings()['Party.DefaultCreditDays'] ?? 30) || null; }
      l.openings.forEach(o => { if (!o.amount) o.drCr = this.isUnder(g, 26) ? 'C' : 'D'; });
    } else if (!l.ledgerId) {
      l.isBillWise = false;
      l.openings.forEach(o => { if (!o.amount) o.drCr = g.nature === 2 || g.nature === 3 ? 'C' : 'D'; });
    }
    if (g.ledgerKind === LEDGER_KIND.tax) { l.taxType ??= 1; l.taxSide ??= 3; }
  }

  /** The group is the seeded group (systemNo) or one of its sub-groups. */
  private isUnder(g: AccountGroupDto, systemNo: number): boolean {
    let at: AccountGroupDto | undefined = g;
    for (let i = 0; at && i < 20; i++) {
      if (at.systemNo === systemNo) return true;
      at = this.groups().find(x => x.groupId === at!.parentGroupId);
    }
    return false;
  }

  touch(): void { this.rev.update(v => v + 1); }

  changeGroup(id: number): void {
    const f = this.form();
    if (!f) return;
    f.groupId = Number(id);
    this.applyGroupDefaults(f);
    this.touch();
  }

  groupFocus(e: FocusEvent): void {
    this.groupText.set('');
    this.groupCursor.set(Math.max(0, this.pickable().findIndex(n => n.group.groupId === this.form()?.groupId)));
    this.groupOpen.set(true);
    (e.target as HTMLInputElement).select();
  }
  groupTyped(v: string): void { this.groupText.set(v); this.groupCursor.set(0); this.groupOpen.set(true); }
  groupBlur(): void { this.groupOpen.set(false); this.groupText.set(''); }
  pickGroup(n: GroupNode): void {
    this.groupOpen.set(false);
    this.groupText.set('');
    if (n.group.groupId !== this.form()?.groupId) this.changeGroup(n.group.groupId);
  }
  groupKey(e: KeyboardEvent): void {
    const list = this.groupMatches();
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!this.groupOpen()) { this.groupOpen.set(true); return; }
      const n = list.length;
      if (n) this.groupCursor.set((this.groupCursor() + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
      setTimeout(() => (this.host.nativeElement.querySelector('.gs-list .on') as HTMLElement | null)?.scrollIntoView({ block: 'nearest' }));
    } else if (e.key === 'Enter' && this.groupOpen()) {
      e.preventDefault();
      const n = list[this.groupCursor()];
      if (n) this.pickGroup(n);
    } else if (e.key === 'Escape' && this.groupOpen()) {
      e.preventDefault();
      e.stopPropagation();
      this.groupBlur();
    }
  }

  /** The tick on: Regular (choose Composition or SEZ below). Off: unregistered, no GSTIN or PAN. */
  setRegistered(on: boolean): void {
    const f = this.form();
    if (!f || !this.editing()) return;
    if (on) { if (!isGstRegistered(f.gstRegType, null)) f.gstRegType = 1; }
    else { f.gstRegType = 3; f.gstin = null; f.pan = null; f.gstTds = false; }
    f.gstSupplyType = fitSupplyType(f.gstRegType, f.gstSupplyType);
    this.touch();
    if (on) this.focusField('gstin');
  }

  /** A new registration keeps the supply type only when it still fits (an export type needs an overseas party …). */
  regChanged(): void {
    const f = this.form();
    if (!f) return;
    f.gstSupplyType = fitSupplyType(f.gstRegType, f.gstSupplyType);
    if (f.gstRegType !== 1) f.gstTds = false;
    this.touch();
  }
  /** Outside India (96) makes an unregistered party Overseas, an export by default; back to a state of India, unregistered. */
  partyStateChanged(code: string | null): void {
    const f = this.form();
    if (!f) return;
    f.stateCode = code;
    if (code === OUTSIDE_INDIA) f.gstRegType = 7;
    else if (f.gstRegType === 7) { f.gstRegType = 3; f.country = null; }
    f.gstSupplyType = fitSupplyType(f.gstRegType, f.gstSupplyType);
    this.touch();
  }
  /** The supply type shown: the party's, else the default of its registration. */
  shownSupply(): number { const f = this.form(); return fitSupplyType(this.overseas() ? 7 : f?.gstRegType, f?.gstSupplyType); }
  supplyName(id: number | null | undefined): string { return GST_SUPPLY_TYPES.find(t => t.id === (id || 1))?.name ?? ''; }

  setRole(id: number): void { const f = this.form(); if (f && this.editing()) { f.partyRole = id; this.touch(); } }
  setBillWise(on: boolean): void { const f = this.form(); if (f && this.editing()) { f.isBillWise = on; this.touch(); } }
  setTrackBy(t: number): void { const f = this.form(); if (f && this.editing()) { f.trackBy = t; this.touch(); } }
  setLimitMode(m: number | null): void { const f = this.form(); if (f && this.editing()) { f.creditLimitMode = m; this.touch(); } }
  setTaxType(id: number): void { const f = this.form(); if (f && this.editing()) { f.taxType = id; this.touch(); } }
  setTaxSide(id: number): void { const f = this.form(); if (f && this.editing()) { f.taxSide = id; this.touch(); } }
  /** More details: the value of a custom field on the form. */
  customValue(id: number): string { this.rev(); return valueOf(this.form()?.customValues, id); }
  setCustomValue(id: number, v: unknown): void {
    const f = this.form();
    if (!f || !this.editing()) return;
    const value = v == null ? '' : typeof v === 'boolean' ? (v ? '1' : '0') : String(v);
    const list = (f.customValues ?? []).filter(x => x.customFieldId !== id);
    f.customValues = [...list, { customFieldId: id, recordId: f.ledgerId, value }];
    this.touch();
  }

  setDrCr(i: number, v: 'D' | 'C'): void { const f = this.form(); if (f && this.editing()) { f.openings[i].drCr = v; this.touch(); } }

  /** The GSTIN fills the state and the PAN, and sets the registration to Regular. */
  gstinTyped(v: string): void {
    const f = this.form();
    if (!f) return;
    f.gstin = (v ?? '').toUpperCase().replace(/\s/g, '');
    if (f.gstin.length === 15 && !gstinProblem(f.gstin) && f.gstRegType !== 6) {
      f.stateCode = f.gstin.slice(0, 2);
      f.pan = panOfGstin(f.gstin);
      if (!f.gstRegType || f.gstRegType === 3 || f.gstRegType === 4) f.gstRegType = 1;
    }
    this.touch();
  }

  addAddress(): void {
    const f = this.form();
    if (!f || !this.editing()) return;
    f.addresses = [...f.addresses, { addressId: 0, label: '', address: '', isDefault: f.addresses.length === 0 } as PartyAddressDto];
    this.touch();
    setTimeout(() => (this.host.nativeElement.querySelector('.addr-row:last-child input') as HTMLElement | null)?.focus());
  }
  removeAddress(i: number): void { const f = this.form(); if (f && this.editing()) { f.addresses = f.addresses.filter((_, x) => x !== i); this.touch(); } }
  setDefaultAddress(i: number): void { const f = this.form(); if (f && this.editing()) { f.addresses.forEach((a, x) => a.isDefault = x === i); this.touch(); } }

  // ── toolbar actions ──

  async onNew(): Promise<void> {
    if (!this.canAdd() || !(await this.confirmLeave())) return;
    this.open('new');
  }

  onEdit(): void {
    if (!this.canChange()) return;
    if (this.view() === 'list') {
      const r = this.selectedRow();
      if (r) { this.editNext = true; this.open(r.ledgerId); }
      return;
    }
    if (this.form()) { this.mode.set('edit'); this.original.set(JSON.stringify(this.form())); this.focusFirst(); }
  }

  async onDiscard(): Promise<void> {
    if (this.popup()) { if ((await this.confirmLeave())) this.closed.emit(); return; }
    if (!(await this.confirmLeave())) return;
    if (this.mode() === 'new') { this.open(null); return; }
    const o = this.original();
    if (o) this.setForm(JSON.parse(o), 'view');
  }

  onSave(): void {
    const f = this.form();
    if (!f || !this.canSave() || this.busy()) return;
    if (!f.name.trim()) { this.toasts.flash('Enter the ledger name.', 'error'); this.focusField('name'); return; }
    const gp = this.gstinCheck();
    if (this.kind() === LEDGER_KIND.party && gp && !gp.ok) { this.toasts.flash(gp.text, 'error'); this.focusField('gstin'); return; }
    if (this.kind() === LEDGER_KIND.party && this.registered() && !f.gstin?.trim()) {
      this.toasts.flash('Enter the GSTIN, or untick "GST registered".', 'error'); this.focusField('gstin'); return;
    }
    for (const c of this.moreFields()) {
      const problem = valueProblem(c, this.customValue(c.customFieldId));
      if (problem) { this.toasts.flash(problem, 'error'); this.focusField('cf' + c.customFieldId); return; }
    }
    this.busy.set(true);
    // only the fields the group has are sent; the API checks them again and keeps the others as they are
    const customValues = this.moreFields().map(c => ({ customFieldId: c.customFieldId, recordId: f.ledgerId, value: this.customValue(c.customFieldId).trim() || null }));
    const body: LedgerDto = { ...f, customValues, openings: f.openings.map(o => ({ ...o, amount: +o.amount || 0 })) };
    this.api.saveLedger(body).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { this.toasts.flash(r.message || 'Not saved.', 'error'); return; }
        this.toasts.flash(r.message || 'Ledger saved.');
        const id = r.data!;
        if (this.popup()) {
          const g = this.group();
          this.created.emit({
            ledgerId: id, name: body.name.trim(), alias: body.alias ?? null, groupId: body.groupId, groupName: g?.name ?? '', ledgerKind: g?.ledgerKind ?? 0,
            nature: g?.nature ?? 0, partyRole: body.partyRole ?? null, gstin: body.gstin ?? null, mobile: body.mobile ?? null, isSystem: false, isActive: body.isActive,
            balance: (body.openings ?? []).reduce((t, o) => t + (o.drCr === 'C' ? -1 : 1) * (+o.amount || 0), 0), trackBy: body.trackBy ?? 0,
          });
          return;
        }
        this.loadList();
        if (f.ledgerId === id) this.loadLedger(id);
        else this.open(id, true);
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not saved.', 'error'); },
    });
  }

  /** Deactivate (or activate again): a ledger with vouchers is never deleted. */
  async onCancelDoc(): Promise<void> {
    const id = this.view() === 'list' ? this.selectedRow()?.ledgerId : this.form()?.ledgerId;
    if (!id || !this.canCancel()) return;
    this.api.getLedger(id).subscribe(async r => {
      if (!r.success || !r.data) { this.toasts.flash(r.message || 'Ledger not found.', 'error'); return; }
      const l = r.data;
      const on = !l.isActive;
      const left = on ? '' : (await firstValueFrom(this.api.ledgerInUse(id)).catch(() => null))?.data;
      if (!(await this.ask.confirm(`${on ? 'Activate' : 'Deactivate'} ${l.name}?${on ? '' : ' It is hidden from pickers; its history stays.'}${left ? ' ' + left : ''}`))) return;
      this.busy.set(true);
      // customValues null: the More details stay as they are (a required field added later does not block this)
      this.api.saveLedger({ ...l, isActive: on, customValues: null }).subscribe({
        next: s => {
          this.busy.set(false);
          if (!s.success) { this.toasts.flash(s.message || 'Not saved.', 'error'); return; }
          this.toasts.flash(on ? 'Ledger activated.' : 'Ledger deactivated.');
          this.loadList();
          if (this.view() === 'form') this.loadLedger(id);
        },
        error: () => { this.busy.set(false); this.toasts.flash('Not saved.', 'error'); },
      });
    });
  }

  async onPrevious(): Promise<void> { const id = this.position().prev; if (id && (await this.confirmLeave())) this.open(id); }
  async onNext(): Promise<void> { const id = this.position().next; if (id && (await this.confirmLeave())) this.open(id); }
  /** Print (Alt+P): the list with its filters, or the open ledger, inside the tenant's letterhead. Never the screen. */
  onPrint(): void {
    if (this.view() === 'form' && this.form()) this.printer.print(this.ledgerPrint());
    else this.printer.print(() => this.listPrint());
  }

  /** Every ledger that matches the filters (not only the loaded page), in the order on screen. */
  private async listPrint(): Promise<FinancePrintDoc> {
    let rows: LedgerRowDto[] = [];
    let after: string | null = null;
    for (let i = 0; i < 50; i++) {
      const r: ApiResponse<LedgerPageDto> = await firstValueFrom(this.api.listLedgers({
        search: this.search().trim(), filter: this.filter() || null, groupId: this.groupFilter(), inactive: this.showInactive(), afterName: after, take: 1000,
      }));
      if (!r.success || !r.data) throw new Error(r.message || 'Could not load the ledgers.');
      rows = rows.concat(r.data.rows);
      if (!r.data.hasMore || !r.data.rows.length) break;
      after = r.data.rows[r.data.rows.length - 1].name;
    }
    rows = sortRows(rows, this.sortKey(), this.sortDir());
    const total = rows.reduce((t, r) => t + (r.balance || 0), 0);
    const group = this.groupFilter() ? this.groups().find(g => g.groupId === this.groupFilter())?.name : null;
    const subtitle = [
      'Type: ' + (LEDGER_FILTERS.find(x => x.id === this.filter())?.name ?? 'All'),
      'Group: ' + (group ?? 'All groups'),
      this.search().trim() ? 'Find: ' + this.search().trim() : '',
      this.showInactive() ? 'With inactive' : '',
    ].filter(Boolean).join(' · ');
    return {
      title: 'Ledgers', subtitle, blocks: [{
        kind: 'table',
        columns: [{ title: 'Ledger' }, { title: 'Group' }, { title: 'Type' }, { title: 'GSTIN', mono: true }, { title: 'Mobile' }, { title: 'Balance', right: true }],
        rows: [
          ...rows.map(r => ({ cells: [r.name + (r.isActive ? '' : ' (inactive)'), r.groupName, ledgerType(r), r.gstin ?? '', mobileText(r.mobile), balanceText(r.balance)] })),
          { cls: 'total', cells: [`${rows.length} ${rows.length === 1 ? 'ledger' : 'ledgers'} · Total`, '', '', '', '', balanceText(total)] },
        ],
      }],
    };
  }

  /** The open ledger: its sections as on the form, and the opening per branch. */
  private ledgerPrint(): FinancePrintDoc {
    const f = this.form()!;
    const k = this.kind();
    const name = (list: { id: number; name: string }[], id: number | null | undefined) => list.find(x => x.id === id)?.name ?? '';
    const blocks: PrintBlock[] = [{ kind: 'fields', heading: 'Ledger', fields: [
      ['Name', f.name], ['Alias', f.alias ?? ''], ['Group', this.groupPath()], ...(k === LEDGER_KIND.party ? [['Role', name(PARTY_ROLES, f.partyRole)] as [string, string]] : []),
    ] }];
    if (k === LEDGER_KIND.party) {
      blocks.push({ kind: 'fields', heading: 'GST & tax', fields: this.registered()
        ? [['GSTIN', f.gstin ?? ''], ['Registration', name(GST_REG_TYPES, f.gstRegType)], ['State', f.stateCode ? `${f.stateCode} ${STATES[f.stateCode] ?? ''}` : ''], ['PAN', f.pan ?? ''],
           ['Sales to this party', this.supplyName(f.gstSupplyType)], ['GST TDS', f.gstTds ? 'Deducts GST TDS' : 'No']]
        : this.overseas()
          ? [['GST', 'Overseas (outside India)'], ['Country', f.country ?? ''], ['Sales to this party', this.supplyName(f.gstSupplyType)]]
          : [['GST', 'Not registered'], ['State', f.stateCode ? `${f.stateCode} ${STATES[f.stateCode] ?? ''}` : '']] });
      blocks.push({ kind: 'fields', heading: 'Contact & credit', fields: [
        ['Contact person', f.contactPerson ?? ''], ['Mobile', f.mobile ?? ''], ['E-mail', f.email ?? ''], ['PIN', f.pin ?? ''],
        ['Billing address', f.address ?? ''], ['Bill-wise', f.isBillWise ? 'Yes' : 'No'], ['Credit days', f.creditDays != null ? String(f.creditDays) : ''],
        ['Credit limit', f.creditLimit ? money(+f.creditLimit) : ''],
      ] });
      if (f.addresses.length) blocks.push({ kind: 'table', heading: 'Ship-to addresses', columns: [{ title: 'Name' }, { title: 'Address' }, { title: 'PIN' }, { title: 'Default' }],
        rows: f.addresses.map(a => ({ cells: [a.label, a.address, a.pin ?? '', a.isDefault ? 'Yes' : ''] })) });
    } else if (k === LEDGER_KIND.bank) {
      blocks.push({ kind: 'fields', heading: 'Bank', fields: [['Bank name', f.bankName ?? ''], ['Account number', f.accountNo ?? ''], ['IFSC', f.ifsc ?? ''], ['Branch', f.bankBranch ?? '']] });
    } else if (k === LEDGER_KIND.tax) {
      blocks.push({ kind: 'fields', heading: 'Tax', fields: [['Tax type', name(TAX_TYPES, f.taxType)], ['Side', name(TAX_SIDES, f.taxSide)]] });
    }
    blocks.push({ kind: 'table', heading: 'Opening balance', columns: [{ title: 'Branch' }, { title: 'Amount', right: true }, { title: 'Dr / Cr' }],
      rows: [...f.openings.map(o => ({ cells: [o.locationName ?? '', money(+o.amount || 0), +o.amount ? (o.drCr === 'C' ? 'Cr' : 'Dr') : ''] })),
        { cls: 'total', cells: ['Total', money(Math.abs(this.openingTotal())), this.openingTotal() < 0 ? 'Cr' : this.openingTotal() > 0 ? 'Dr' : ''] }] });
    const more = this.moreFields();
    if (more.length) blocks.push({ kind: 'fields', heading: 'More details', fields: more.map(c => [c.label, valueText(c, this.customValue(c.customFieldId))] as [string, string]) });
    if (f.notes) blocks.push({ kind: 'fields', heading: 'Notes', fields: [['Notes', f.notes]] });
    return { title: 'Ledger · ' + f.name, subtitle: [this.group()?.name, f.isActive ? 'Active' : 'Inactive'].filter(Boolean).join(' · '), blocks };
  }

  async onFind(): Promise<void> {
    if (this.view() === 'form') {
      if (!(await this.confirmLeave())) return;
      this.open(null).then(() => this.focusFind());
      return;
    }
    this.focusFind();
  }

  async backToList(): Promise<void> { if ((await this.confirmLeave())) this.open(null); }

  private async confirmLeave(): Promise<boolean> {
    return !this.dirty() || (await this.ask.confirm('Leave without saving the changes?'));
  }

  /** Esc = Discard; Alt+G = group; ↑ ↓ Enter move and open in the list. */
  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented || this.popup()) return;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement | null)?.tagName ?? '');
    if (e.key === 'Escape' && this.view() === 'form' && this.editing()) { e.preventDefault(); this.onDiscard(); return; }
    if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'g' && this.view() === 'form' && this.editing()) { e.preventDefault(); this.focusField('group'); return; }
    if (this.view() !== 'list') return;
    const inSearch = (e.target as HTMLElement | null)?.classList?.contains('find-box');
    if (typing && !inSearch) return;
    const n = this.shown().length;
    if (e.key === 'ArrowDown' && n) { e.preventDefault(); this.cursor.set(Math.min(n - 1, this.cursor() + 1)); this.scrollCursor(); }
    else if (e.key === 'ArrowUp' && n) { e.preventDefault(); this.cursor.set(Math.max(0, this.cursor() - 1)); this.scrollCursor(); }
    else if (e.key === 'Enter' && this.selectedRow()) { e.preventDefault(); this.open(this.selectedRow()!.ledgerId); }
  }

  /** The popup's keys (its host stops them from reaching the page behind): Ctrl+A save, Esc close, Alt+G group. */
  popupKey(e: KeyboardEvent): void {
    const k = e.key.toLowerCase();
    if (e.ctrlKey && !e.altKey && k === 'a') { e.preventDefault(); this.onSave(); }
    else if (e.key === 'Escape') { e.preventDefault(); this.onDiscard(); }
    else if (e.altKey && !e.ctrlKey && k === 'g') { e.preventDefault(); this.focusField('group'); }
  }

  // ── history ──

  loadHistory(): void {
    const id = this.form()?.ledgerId;
    if (!id) { this.history.set(null); return; }
    this.api.getAudit('Ledger', id).subscribe(r => this.history.set(r.success && r.data ? r.data : []));
  }

  /** For the History timeline (keeps `this`). */
  readonly historyOf = (a: FinanceAuditDto) => this.changesOf(a);

  changesOf(a: FinanceAuditDto): { field: string; old: string; new: string }[] {
    try {
      return (JSON.parse(a.changes || '[]') as { field: string; old: unknown; new: unknown }[])
        .map(c => ({ field: c.field, old: this.auditValue(c.field, c.old), new: this.auditValue(c.field, c.new) }));
    } catch { return []; }
  }

  /** The audit keeps ids and codes; History shows names (Group 26 → Sundry Creditors, Role 3 → Both). */
  auditValue(field: string, v: unknown): string {
    if (v === '' || v == null) return '—';
    const s = String(v);
    const from = (list: { id: number; name: string }[]) => list.find(x => String(x.id) === s)?.name ?? s;
    switch (field) {
      case 'Group': return this.groups().find(g => String(g.groupId) === s)?.name ?? s;
      case 'Role': return from(PARTY_ROLES);
      case 'Registration': return from(GST_REG_TYPES);
      case 'Tax type': return from(TAX_TYPES);
      case 'Tax side': return s === '1' ? 'Output' : s === '2' ? 'Input' : s;
      case 'Credit limit check': return s === '1' ? 'Warn' : s === '2' ? 'Block' : s;
      case 'State': return STATES[s] ? `${s} ${STATES[s]}` : s;
      case 'Bill-wise': case 'Active': return s === '1' ? 'Yes' : s === '0' ? 'No' : s;
      case 'Opening': {
        const names = new Map(this.form()?.openings.map(o => [String(o.locationId), o.locationName]) ?? []);
        return s.replace(/(^|; )(\d+): /g, (_m, sep: string, id: string) => `${sep}${names.get(id) ?? 'Branch ' + id}: `);
      }
      default: return s;
    }
  }

  // ── helpers ──

  private focusFind(): void { setTimeout(() => (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus()); }
  private focusFirst(): void { setTimeout(() => { const el = this.host.nativeElement.querySelector('[name="name"]') as HTMLInputElement | null; el?.focus(); if (this.popup()) el?.setSelectionRange?.(el.value.length, el.value.length); }); }
  private focusField(name: string): void { setTimeout(() => (this.host.nativeElement.querySelector(`[name="${name}"]`) as HTMLElement | null)?.focus()); }
  private scrollCursor(): void {
    setTimeout(() => (this.host.nativeElement.querySelector('tr.sel') as HTMLElement | null)?.scrollIntoView({ block: 'nearest' }));
  }
}
