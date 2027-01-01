import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal, viewChild } from '@angular/core';
import { DatePipe, KeyValuePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Observable, forkJoin } from 'rxjs';
import { ApiResponse } from '../../Models/ApiModels';
import {
  ApprovalRuleDto, CostCentreDto, CustomerLedgerClashDto, CustomerLedgerSummaryDto, FinanceAuditDto, FinanceBranchDto, FinanceStructureDto, FinancialYearDto, FinProjectDto,
  LedgerRowDto, VoucherSeriesDto, VoucherSeriesListDto,
} from '../../Models/FinanceModels';
import { FinanceService } from '../../Services/finance-service';
import { LedgerPopupComponent, isCreateKey } from '../finance-ledgers-component/ledger-popup';
import { LedgerPopupRequest } from '../finance-ledgers-component/finance-ledgers-component';
import { FinanceHistoryComponent } from '../finance-shell-component/finance-history';
import { FinanceCustomFieldsComponent } from '../finance-custom-fields-component/finance-custom-fields-component';
import { FinancePrintService, screenToBlocks } from '../finance-shell-component/finance-print';
import { ToastService } from '../../Services/toast-service';
import { TransactionMode, TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import {
  GST_NUMBER_MAX, PART_NAMES, PartCode, STATES, formatNumber, inPeriod, lutStatus, gstinProblem, longestNumberLength, nextRestart, nextSeq, partOrderOf, partValues, seriesProblem,
} from './finance-rules';
import { DialogService } from '../../Services/dialog-service';
import { HsnMode } from '../../Models/HsnModels';
import { ItemErpSummary } from '../../Models/ItemModels';

import { APPROVAL_TYPES } from '../finance-approvals-component/approval-rules';

export type FinanceTab = 'general' | 'branches' | 'costs' | 'inventory' | 'parties' | 'numbering' | 'approvals' | 'custom';

export const FINANCE_TABS: { id: FinanceTab; label: string; icon: string; hint: string }[] = [
  { id: 'general', label: 'General', icon: 'tune', hint: 'Books, years, decimals' },
  { id: 'branches', label: 'Branches & GST', icon: 'store', hint: 'GSTIN, codes, addresses' },
  { id: 'costs', label: 'Cost centres & projects', icon: 'account_tree', hint: 'Branch › centre › project' },
  { id: 'inventory', label: 'Inventory', icon: 'inventory_2', hint: 'Stock rules, costing' },
  { id: 'parties', label: 'Parties & credit', icon: 'groups', hint: 'Credit limit, days' },
  { id: 'numbering', label: 'Numbering', icon: 'pin', hint: 'Number series' },
  { id: 'approvals', label: 'Approvals & printing', icon: 'verified', hint: 'Approvals, UPI QR' },
  { id: 'custom', label: 'Custom fields', icon: 'extension', hint: 'Your own fields on ledgers' },
];

/** The setting keys each settings tab saves. */
const TAB_KEYS: Partial<Record<FinanceTab, string[]>> = {
  general: ['Books.StartDate', 'Qty.Decimals', 'Rate.Decimals', 'Invoice.Rounding', 'Voucher.DateDefault'],
  inventory: ['Stock.ReduceOn', 'Stock.Negative', 'Stock.Costing', 'Stock.TrackingAllowed', 'Stock.MultipleGodowns'],
  parties: ['Party.CreditLimitMode', 'Party.DefaultCreditDays', 'Party.OverdueWarning'],
  approvals: ['Approval.Enabled', 'Print.UpiId', 'Print.UpiName'],
};

/** A node of the cost-centre tree. */
export interface TreeNode { kind: 'branch' | 'cc' | 'project'; id: number; level: number; label: string; note: string; isDefault: boolean; isActive: boolean; }

const EMPTY_STRUCTURE: FinanceStructureDto = { branches: [], costCentres: [], projects: [] };
const EMPTY_SERIES: VoucherSeriesListDto = { series: [], userDefaults: [], types: [], users: [], roles: [] };

/**
 * Finance › Settings › Finance Settings: eight tabs, each saved on its own (Ctrl+A), every change audited by the API.
 * Only the owner (company admin) changes anything; everyone else sees the page read only.
 */
@Component({
  selector: 'app-finance-settings',
  standalone: true,
  imports: [FormsModule, DatePipe, KeyValuePipe, TransactionToolbarComponent, FinanceHistoryComponent, FinanceCustomFieldsComponent, LedgerPopupComponent],
  templateUrl: './finance-settings-component.html',
  styleUrl: './finance-settings-component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceSettingsComponent {
  private ask = inject(DialogService);
  private api = inject(FinanceService);
  private toasts = inject(ToastService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);

  readonly tabs = FINANCE_TABS;
  readonly states = STATES;
  readonly partNames = PART_NAMES;
  readonly gstMax = GST_NUMBER_MAX;
  readonly gstinProblem = gstinProblem;

  readonly tab = signal<FinanceTab>('general');
  /** The Custom fields tab keeps its own list and form; the toolbar below hands its actions to it. */
  readonly cf = viewChild(FinanceCustomFieldsComponent);
  readonly customTab = computed(() => this.tab() === 'custom');
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly isOwner = signal(false);
  readonly error = signal('');

  // ── settings tabs ──
  readonly saved = signal<Record<string, string>>({});
  readonly draft = signal<Record<string, string>>({});
  readonly years = signal<FinancialYearDto[]>([]);
  readonly lastChanged = signal<{ by?: string | null; at?: string | null }>({});

  // ── records ──
  readonly structure = signal<FinanceStructureDto>(EMPTY_STRUCTURE);
  readonly showClosed = signal(false);
  readonly seriesList = signal<VoucherSeriesListDto>(EMPTY_SERIES);
  readonly rules = signal<ApprovalRuleDto[]>([]);
  readonly rulesDirty = signal(false);

  /** View or edit of the record tabs (branches, costs, numbering). */
  readonly mode = signal<TransactionMode>('view');
  readonly search = signal('');

  readonly branchId = signal<number | null>(null);
  readonly branchForm = signal<FinanceBranchDto | null>(null);

  readonly node = signal<{ kind: TreeNode['kind']; id: number } | null>(null);
  readonly ccForm = signal<CostCentreDto | null>(null);
  readonly projectForm = signal<FinProjectDto | null>(null);

  readonly typeFilter = signal<number>(0);
  readonly branchFilter = signal<number>(0);
  readonly seriesId = signal<number | null>(null);
  readonly seriesForm = signal<VoucherSeriesDto | null>(null);
  readonly defaultUserId = signal<number>(0);
  readonly dragPart = signal<PartCode | null>(null);

  readonly history = signal<FinanceAuditDto[] | null>(null);

  readonly tabLabel = computed(() => this.tabs.find(t => t.id === this.tab())?.label ?? '');
  readonly financeOn = computed(() => this.saved()['Finance.Enabled'] === '1');
  readonly settingsTab = computed(() => !!TAB_KEYS[this.tab()]);
  readonly recordTab = computed(() => ['branches', 'costs', 'numbering'].includes(this.tab()));

  readonly dirty = computed(() => {
    const keys = TAB_KEYS[this.tab()] ?? [];
    const changed = keys.some(k => (this.draft()[k] ?? '') !== (this.saved()[k] ?? ''));
    return changed || (this.tab() === 'approvals' && this.rulesDirty());
  });

  // ── toolbar ──
  readonly toolbarMode = computed<TransactionMode>(() => {
    if (this.customTab()) return this.cf()?.toolbarMode() ?? 'view';
    // a settings tab is shown as Editing only once something is changed
    if (this.settingsTab()) return this.isOwner() && this.dirty() ? 'edit' : 'view';
    // a new record is edited like an existing one (the toolbar then offers Discard)
    return this.mode() === 'new' ? 'edit' : this.mode();
  });
  readonly selectedLabel = computed(() => {
    if (this.customTab()) return this.cf()?.label() ?? 'Custom fields';
    switch (this.tab()) {
      case 'branches': return this.branches().find(b => b.locationId === this.branchId())?.locationName ?? '';
      case 'costs': return this.nodes().find(n => n.kind === this.node()?.kind && n.id === this.node()?.id)?.label ?? '';
      case 'numbering': { const s = this.selectedSeries(); return s ? `${s.voucherTypeName} › ${s.name}` : ''; }
      default: return this.tabs.find(t => t.id === this.tab())?.label ?? '';
    }
  });
  readonly canNew = computed(() => this.customTab() ? !!this.cf()?.canNew() : this.isOwner() && (this.tab() === 'costs' || this.tab() === 'numbering' || this.tab() === 'approvals'));
  readonly canEdit = computed(() => this.customTab() ? !!this.cf()?.canEdit() : this.isOwner() && this.recordTab() && this.hasSelection());
  readonly canSave = computed(() => {
    if (this.customTab()) return !!this.cf()?.canSave();
    if (!this.isOwner()) return false;
    if (this.settingsTab()) return this.dirty();
    return this.mode() !== 'view';
  });
  readonly canCancel = computed(() => {
    if (this.customTab()) return !!this.cf()?.canCancel();
    if (!this.isOwner()) return false;
    if (this.tab() === 'costs') {
      const n = this.selectedNode();
      return !!n && n.kind !== 'branch' && n.isActive && !n.isDefault;
    }
    if (this.tab() === 'numbering') { const s = this.selectedSeries(); return !!s && s.isActive && !s.isDefault; }
    return false;
  });
  readonly cancelLabel = computed(() => this.customTab() ? this.cf()?.cancelLabel() ?? 'Deactivate' : 'Deactivate');
  readonly canPrint = computed(() => this.recordTab() || this.customTab());
  /** Discard on the toolbar: a settings tab once changed, a record tab or Custom fields while editing. */
  readonly canDiscard = computed(() => this.customTab() ? !!this.cf()?.editing() : !this.settingsTab() || this.dirty());
  readonly position = computed(() => {
    if (this.customTab()) return this.cf()?.position() ?? { prev: null, next: null };
    const ids = this.recordIds();
    const at = ids.indexOf(this.currentRecordId() ?? -1);
    return { prev: at > 0 ? ids[at - 1] : null, next: at >= 0 && at < ids.length - 1 ? ids[at + 1] : null };
  });

  // ── branches ──
  readonly branches = computed(() => {
    const q = this.search().trim().toLowerCase();
    return this.structure().branches.filter(b => !q || `${b.locationName} ${b.locationCode ?? ''} ${b.gstin ?? ''}`.toLowerCase().includes(q));
  });

  // ── tree ──
  readonly nodes = computed<TreeNode[]>(() => {
    const s = this.structure();
    const q = this.search().trim().toLowerCase();
    const closed = this.showClosed();
    const out: TreeNode[] = [];
    for (const b of s.branches) {
      const ccs = s.costCentres.filter(c => c.locationId === b.locationId && (closed || c.isActive));
      const branchNode: TreeNode = { kind: 'branch', id: b.locationId, level: 0, label: b.locationName, note: `${ccs.length} cost centre${ccs.length === 1 ? '' : 's'}`, isDefault: false, isActive: b.isActive };
      const children: TreeNode[] = [];
      for (const c of ccs) {
        const ps = s.projects.filter(p => p.costCentreId === c.costCentreId && (closed || (p.isActive && p.status === 1)));
        const ccNode: TreeNode = { kind: 'cc', id: c.costCentreId, level: 1, label: c.name, note: c.isActive ? `${ps.length} project${ps.length === 1 ? '' : 's'}` : 'Inactive', isDefault: c.isDefault, isActive: c.isActive };
        const pNodes = ps.map<TreeNode>(p => ({ kind: 'project', id: p.finProjectId, level: 2, label: p.name, note: !p.isActive ? 'Inactive' : p.status === 2 ? 'Closed' : 'Active', isDefault: p.isDefault, isActive: p.isActive }));
        const keep = (n: TreeNode) => !q || n.label.toLowerCase().includes(q);
        const visibleP = pNodes.filter(keep);
        if (keep(ccNode) || visibleP.length) children.push(ccNode, ...(keep(ccNode) && !q ? pNodes : visibleP));
      }
      if (!q || branchNode.label.toLowerCase().includes(q) || children.length) out.push(branchNode, ...children);
    }
    return out;
  });
  readonly counts = computed(() => {
    const s = this.structure();
    return { branches: s.branches.length, ccs: s.costCentres.filter(c => c.isActive).length, projects: s.projects.filter(p => p.isActive).length };
  });
  readonly selectedNode = computed(() => this.nodes().find(n => n.kind === this.node()?.kind && n.id === this.node()?.id) ?? null);
  readonly activeCostCentres = computed(() => this.structure().costCentres.filter(c => c.isActive));

  // ── numbering ──
  readonly series = computed(() => {
    const q = this.search().trim().toLowerCase();
    return this.seriesList().series.filter(s =>
      (!this.typeFilter() || s.voucherTypeId === this.typeFilter()) &&
      (!this.branchFilter() || s.locationId === this.branchFilter()) &&
      (!q || `${s.voucherTypeName} ${s.name} ${s.nextNumber}`.toLowerCase().includes(q)));
  });
  readonly selectedSeries = computed(() => this.seriesList().series.find(s => s.seriesId === this.seriesId()) ?? null);
  /** The series shown in the panel: the form while editing, else the selected one. */
  readonly panelSeries = computed(() => this.seriesForm() ?? this.selectedSeries());
  readonly parts = computed(() => {
    const s = this.panelSeries();
    if (!s) return [];
    const now = new Date();
    const values = partValues(inPeriod(this.formatOf(s), s.restartOn, s.plainOn, now), this.nextOf(s), now);
    return partOrderOf(s.partOrder).map(code => ({ code, name: PART_NAMES[code], value: values[code], on: this.partOn(s, code) || (/[YM]/.test(code) && !!values[code]) }));
  });
  readonly preview = computed(() => {
    const s = this.panelSeries();
    if (!s) return null;
    const now = new Date();
    const f = this.formatOf(s);
    const shown = inPeriod(f, s.restartOn, s.plainOn, now);
    const next = formatNumber(shown, this.nextOf(s), now);
    const longest = longestNumberLength(shown);
    let problem = seriesProblem(f);
    if (!problem && s.includeBranch && !(s.locationCode ?? '').trim()) problem = `Give ${s.locationName} a branch code first (Branches & GST).`;
    return { next, length: next.length, longest, problem };
  });
  /** What a changed start number does to a series that has numbers already. */
  readonly startNote = computed(() => {
    const s = this.panelSeries();
    if (!s || s.method === 3 || !s.lastNo || !s.startNo || s.startNo === this.savedStart(s)) return '';
    const now = new Date(), f = inPeriod(this.formatOf(s), s.restartOn, s.plainOn, now), no = (n: number) => formatNumber(f, n, now);
    const span = s.restartOn === 2 ? 'month' : 'year';
    if (s.startNo > s.lastNo + 1) {
      const left = s.startNo - 1 === s.lastNo + 1 ? `${no(s.lastNo + 1)} is` : `${no(s.lastNo + 1)} to ${no(s.startNo - 1)} are`;
      return `${left} left out. Voucher Number Gaps shows this with the reason.`;
    }
    if (s.startNo === s.lastNo + 1) return '';
    return `The numbering has reached ${no(s.lastNo)} already, so ` + (s.restartOn ? `the start number counts from the next ${span}.` : 'the numbering goes on from there.');
  });
  /** How the numbers look when the series starts again; the year is added by itself when the owner left it out. */
  readonly restart = computed(() => {
    const s = this.panelSeries();
    const on = s && s.method !== 3 ? nextRestart(s.restartOn, new Date()) : null;
    if (!s || !on) return null;
    const own = this.formatOf(s);
    const f = inPeriod(own, s.restartOn, s.plainOn ?? new Date().toLocaleDateString('en-CA'), on);
    const longest = longestNumberLength(f);
    return {
      on, next: formatNumber(f, s.startNo, on), longest: longest > GST_NUMBER_MAX && !seriesProblem(own) ? longest : 0,
      added: f === own ? '' : own.fyFormat > 0 ? 'month' : own.includeMonth || s.restartOn !== 2 ? 'year' : 'year and the month',
    };
  });
  readonly seriesUsers = computed(() => {
    const s = this.panelSeries();
    if (!s) return [];
    const list = this.seriesList();
    return list.userDefaults
      .filter(d => d.voucherTypeId === s.voucherTypeId && d.locationId === s.locationId && d.seriesId === s.seriesId)
      .map(d => d.fullName || list.users.find(u => u.userId === d.userId)?.fullName || `User ${d.userId}`);
  });
  readonly branchesForSeries = computed(() => this.structure().branches.filter(b => b.isActive));

  constructor() {
    this.route.paramMap.subscribe(p => {
      const t = p.get('tab') as FinanceTab | null;
      this.tab.set(this.tabs.some(x => x.id === t) ? t! : 'general');
      this.resetRecordState();
    });
    this.load();
  }

  // ── loading ──

  load(): void {
    this.loading.set(true);
    this.error.set('');
    forkJoin({
      me: this.api.me(),
      settings: this.api.getSettings(),
      structure: this.api.getStructure(true),
      series: this.api.getSeries(),
      rules: this.api.getApprovalRules(),
    }).subscribe({
      next: r => {
        this.loading.set(false);
        if (!r.settings.success || !r.settings.data) { this.error.set(r.settings.message || 'Finance Settings could not be opened.'); return; }
        this.isOwner.set(!!r.me.data?.isOwner);
        this.canNewLedger.set(!!r.me.data?.ledgers?.create);
        this.applySettings(r.settings.data.values, r.settings.data.years, r.settings.data.lastChangedBy, r.settings.data.lastChangedAt);
        if (r.structure.success && r.structure.data) this.structure.set(r.structure.data);
        if (r.series.success && r.series.data) this.seriesList.set({ ...EMPTY_SERIES, ...r.series.data });
        if (r.rules.success && r.rules.data) this.rules.set(r.rules.data);
        this.selectFirst();
        this.loadCustomerLedgers();
        this.loadHsnMode();
        this.loadItemErp();
      },
      error: e => { this.loading.set(false); this.error.set(e?.error?.message || 'Finance Settings could not be opened.'); },
    });
  }

  private applySettings(values: Record<string, string>, years?: FinancialYearDto[], by?: string | null, at?: string | null): void {
    this.saved.set({ ...values });
    this.draft.set({ ...values });
    if (years) this.years.set(years);
    this.lastChanged.set({ by, at });
  }

  // ── Branches & GST › HSN / SAC list (page 22): the Encryptz standard list or the tenant's own ──

  readonly hsnMode = signal<HsnMode | null>(null);
  readonly hsnBusy = signal(false);

  loadHsnMode(): void {
    this.api.hsnMode().subscribe({ next: r => this.hsnMode.set(r.success ? r.data ?? null : null), error: () => this.hsnMode.set(null) });
  }

  async setHsnList(mode: 'Standard' | 'Own'): Promise<void> {
    const now = this.hsnMode();
    if (!this.isOwner() || !now || now.mode === mode || this.hsnBusy()) return;
    const ok = await this.ask.confirm(mode === 'Own'
      ? { message: now.ownCount > 0
          ? 'Use your own HSN / SAC list again? Encryptz updates will not change it; you will see them under "Standard changes".'
          : 'Start your own HSN / SAC list? It begins as a copy of the Encryptz standard list today. Encryptz updates will not change it; you will see them under "Standard changes".',
          okText: 'Use my own list' }
      : { message: 'Go back to the Encryptz standard list? Every Encryptz update will reach you automatically. Your own list is kept, unused.', okText: 'Use the standard list' });
    if (!ok) { this.redrawHsn(now); return; }
    this.hsnBusy.set(true);
    this.api.setHsnMode(mode).subscribe({
      next: r => {
        this.hsnBusy.set(false);
        if (!r.success) { this.toasts.flash(r.message || 'Not saved.', 'error'); this.redrawHsn(now); return; }
        this.hsnMode.set(r.data ?? null);
        this.toasts.flash(r.message || 'Saved.');
      },
      error: e => { this.hsnBusy.set(false); this.toasts.flash(e?.error?.message || 'Not saved.', 'error'); this.redrawHsn(now); },
    });
  }

  /** The browser already moved the radio: draw the card again so it shows the list really in use. */
  private redrawHsn(m: HsnMode): void { this.hsnMode.set(null); setTimeout(() => this.hsnMode.set(m)); }

  // ── Inventory › Items from products and spare parts (page 23) ──

  readonly itemErp = signal<ItemErpSummary | null>(null);
  readonly itemErpBusy = signal(false);

  loadItemErp(): void {
    this.api.itemErpSummary().subscribe({ next: r => this.itemErp.set(r.success ? r.data ?? null : null), error: () => this.itemErp.set(null) });
  }

  async createErpItems(): Promise<void> {
    const now = this.itemErp();
    if (!this.isOwner() || !now || now.waiting === 0 || this.itemErpBusy()) return;
    const ok = await this.ask.confirm({
      message: `Create ${now.waiting} Finance item${now.waiting === 1 ? '' : 's'} from your products and spare parts? Name, code, HSN, MRP, sales rate, group and status stay the same on both sides from now on, and new products and spare parts get their item by themselves.`,
      okText: 'Create items',
    });
    if (!ok) return;
    this.itemErpBusy.set(true);
    this.api.itemFromErp().subscribe({
      next: r => {
        this.itemErpBusy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Items were not created.', 'error'); return; }
        this.itemErp.set(r.data.summary);
        this.toasts.flash(r.message || `${r.data.made} items created.`);
      },
      error: e => { this.itemErpBusy.set(false); this.toasts.flash(e?.error?.message || 'Items were not created.', 'error'); },
    });
  }

  // ── Parties & credit › Customer ledgers (F1.7) ──

  readonly custSummary = signal<CustomerLedgerSummaryDto | null>(null);
  readonly custNames = signal<Record<number, string>>({});
  readonly custErrors = signal<Record<number, string>>({});
  readonly syncing = signal(false);

  loadCustomerLedgers(): void {
    this.api.getCustomerLedgerSummary().subscribe({
      next: r => {
        if (!r.success || !r.data) { this.custSummary.set(null); return; }
        this.custSummary.set(r.data);
        // the box starts with the customer's name, so the user only adds what tells them apart
        const names = { ...this.custNames() };
        for (const c of r.data.clashes) names[c.customerId] ??= c.customerName;
        this.custNames.set(names);
      },
      error: () => this.custSummary.set(null),
    });
  }

  syncCustomerLedgers(): void {
    if (!this.isOwner() || this.syncing()) return;
    this.syncing.set(true);
    this.api.syncCustomerLedgers().subscribe({
      next: r => {
        this.syncing.set(false);
        this.toasts.flash(r.message, r.success ? 'success' : 'error');
        this.loadCustomerLedgers();
      },
      error: e => { this.syncing.set(false); this.toasts.flash(e?.error?.message || 'The ledgers could not be created.', 'error'); },
    });
  }

  setCustName(customerId: number, name: string): void {
    this.custNames.update(n => ({ ...n, [customerId]: name }));
    this.custErrors.update(e => { const c = { ...e }; delete c[customerId]; return c; });
  }

  saveCustName(c: CustomerLedgerClashDto): void {
    if (!this.isOwner()) return;
    const name = (this.custNames()[c.customerId] ?? '').trim();
    if (!name) { this.custErrors.update(e => ({ ...e, [c.customerId]: 'Type the ledger name.' })); return; }
    this.api.createCustomerLedger(c.customerId, name).subscribe({
      next: r => {
        if (!r.success) { this.custErrors.update(e => ({ ...e, [c.customerId]: r.data?.nameTaken ? 'This name is used by another ledger.' : r.message })); return; }
        this.toasts.flash(`Ledger "${name}" created.`);
        this.loadCustomerLedgers();
      },
      error: e => this.custErrors.update(x => ({ ...x, [c.customerId]: e?.error?.message || 'Could not save.' })),
    });
  }

  takenByText(c: CustomerLedgerClashDto): string {
    if (c.takenByKind === 'customer') return c.takenByCity ? `customer, ${c.takenByCity}` : 'another customer';
    return c.takenByKind === 'supplier' ? 'supplier' : 'ledger made in Finance';
  }

  private reloadSettings(): void {
    this.api.getSettings().subscribe(r => {
      if (r.success && r.data) this.applySettings(r.data.values, r.data.years, r.data.lastChangedBy, r.data.lastChangedAt);
    });
  }

  private reloadStructure(): void {
    this.api.getStructure(true).subscribe(r => { if (r.success && r.data) this.structure.set(r.data); });
  }

  private reloadSeries(): void {
    this.api.getSeries().subscribe(r => { if (r.success && r.data) this.seriesList.set({ ...EMPTY_SERIES, ...r.data }); });
  }

  // ── tabs ──

  async goTab(id: FinanceTab): Promise<void> {
    if (id === this.tab()) return;
    if (!(await this.confirmLeave())) { const keep = this.tab(); this.tab.set(id); setTimeout(() => this.tab.set(keep)); return; }
    this.router.navigate(['/finance/settings', id]);
  }

  private async confirmLeave(): Promise<boolean> {
    const unsaved = (this.settingsTab() && this.dirty()) || (this.recordTab() && this.mode() !== 'view') || (this.customTab() && !!this.cf()?.editing());
    if (unsaved && !(await this.ask.confirm('Leave without saving the changes?'))) return false;
    if (this.settingsTab()) this.draft.set({ ...this.saved() });
    if (this.tab() === 'approvals') this.reloadRules();
    return true;
  }

  private resetRecordState(): void {
    this.mode.set('view');
    this.search.set('');
    this.branchForm.set(null);
    this.ccForm.set(null);
    this.projectForm.set(null);
    this.seriesForm.set(null);
    this.history.set(null);
    this.selectFirst();
  }

  private selectFirst(): void {
    if (this.branchId() == null) this.branchId.set(this.structure().branches[0]?.locationId ?? null);
    if (this.node() == null && this.structure().branches.length) this.node.set({ kind: 'branch', id: this.structure().branches[0].locationId });
    if (this.seriesId() == null) this.seriesId.set(this.seriesList().series[0]?.seriesId ?? null);
  }

  // ── settings tabs ──

  val(key: string): string { return this.draft()[key] ?? ''; }
  set(key: string, value: string | number | boolean): void {
    if (!this.isOwner()) return;
    const v = typeof value === 'boolean' ? (value ? '1' : '0') : String(value);
    this.draft.update(d => ({ ...d, [key]: v }));
  }
  on(key: string): boolean { return this.val(key) === '1'; }

  private saveSettingsTab(): void {
    const keys = TAB_KEYS[this.tab()] ?? [];
    const changed: Record<string, string> = {};
    for (const k of keys) if ((this.draft()[k] ?? '') !== (this.saved()[k] ?? '')) changed[k] = this.draft()[k] ?? '';
    const rules = this.tab() === 'approvals' && this.rulesDirty() ? this.rules() : [];
    const calls: Observable<ApiResponse<number>>[] = [];
    if (Object.keys(changed).length) calls.push(this.api.saveSettings(changed));
    for (const r of rules) calls.push(this.api.saveApprovalRule(r));
    if (!calls.length) return;
    this.run(forkJoin(calls), () => {
      this.toasts.flash('Saved');
      this.reloadSettings();
      if (rules.length) this.reloadRules();
    });
  }

  /** Switching Finance off (switching on is done in the switch-on wizard). */
  async switchOff(): Promise<void> {
    if (!this.isOwner() || !this.financeOn()) return;
    if (!(await this.ask.confirm('Switch Finance off? Users can no longer open Finance until it is switched on again.'))) return;
    this.run(this.api.saveSettings({ 'Finance.Enabled': '0' }), () => { this.toasts.flash('Finance switched off'); this.reloadSettings(); });
  }

  // ── approvals ──

  private reloadRules(): void {
    this.rulesDirty.set(false);
    this.api.getApprovalRules().subscribe(r => { if (r.success && r.data) this.rules.set(r.data); });
  }

  /** The types a rule can be for; an old rule of another type keeps its name until it is taken away. */
  ruleTypes(r: ApprovalRuleDto): { voucherTypeId: number; name: string }[] {
    const own = this.seriesList().types.find(t => t.voucherTypeId === r.voucherTypeId);
    return [...APPROVAL_TYPES.map(t => ({ voucherTypeId: t.id, name: t.name })), ...(own && !APPROVAL_TYPES.some(t => t.id === own.voucherTypeId) ? [own] : [])];
  }

  addRule(): void {
    if (!this.isOwner()) return;
    const type = APPROVAL_TYPES[0].id;
    const role = this.seriesList().roles[0]?.roleId ?? 0;
    this.rules.update(list => [...list, { approvalRuleId: 0, voucherTypeId: type, locationId: 0, minAmount: 0, approverRoleId: role, isActive: true }]);
    this.rulesDirty.set(true);
  }

  editRule(i: number, patch: Partial<ApprovalRuleDto>): void {
    this.rules.update(list => list.map((r, j) => (j === i ? { ...r, ...patch } : r)));
    this.rulesDirty.set(true);
  }

  removeRule(i: number): void {
    const r = this.rules()[i];
    if (r.approvalRuleId === 0) this.rules.update(list => list.filter((_, j) => j !== i));
    else this.editRule(i, { isActive: false });
    this.rulesDirty.set(true);
  }

  // ── record tabs: selection ──

  private hasSelection(): boolean {
    switch (this.tab()) {
      case 'branches': return this.branchId() != null;
      case 'costs': { const n = this.selectedNode(); return !!n && n.kind !== 'branch'; }
      case 'numbering': return this.selectedSeries() != null;
      default: return false;
    }
  }

  private recordIds(): number[] {
    switch (this.tab()) {
      case 'branches': return this.branches().map(b => b.locationId);
      case 'numbering': return this.series().map(s => s.seriesId);
      case 'costs': return this.nodes().map((_, i) => i);
      default: return [];
    }
  }

  private currentRecordId(): number | null {
    switch (this.tab()) {
      case 'branches': return this.branchId();
      case 'numbering': return this.seriesId();
      case 'costs': { const i = this.nodes().findIndex(n => n.kind === this.node()?.kind && n.id === this.node()?.id); return i < 0 ? null : i; }
      default: return null;
    }
  }

  private moveTo(id: number | null): void {
    if (id == null || this.mode() !== 'view') return;
    this.history.set(null);
    if (this.tab() === 'branches') this.branchId.set(id);
    if (this.tab() === 'numbering') this.seriesId.set(id);
    if (this.tab() === 'costs') { const n = this.nodes()[id]; if (n) this.node.set({ kind: n.kind, id: n.id }); }
    setTimeout(() => this.host.nativeElement.querySelector('.sel')?.scrollIntoView({ block: 'nearest' }));
  }

  selectBranch(id: number): void { if (this.mode() === 'view') { this.branchId.set(id); this.history.set(null); } }
  selectNode(n: TreeNode): void { if (this.mode() === 'view') { this.node.set({ kind: n.kind, id: n.id }); this.history.set(null); } }
  selectSeries(id: number): void { if (this.mode() === 'view') { this.seriesId.set(id); this.history.set(null); } }

  // ── toolbar actions ──

  onNew(): void {
    if (!this.canNew()) return;
    if (this.customTab()) { this.cf()?.onNew(); return; }
    if (this.tab() === 'approvals') { this.addRule(); return; }
    if (this.mode() !== 'view') return;
    if (this.tab() === 'costs') {
      const n = this.selectedNode();
      if (!n || n.kind === 'branch') this.newCostCentre(); else this.newProject();
    }
    if (this.tab() === 'numbering') this.newSeries();
  }

  onEdit(): void {
    if (this.customTab()) { this.cf()?.onEdit(); return; }
    if (!this.canEdit() || this.mode() !== 'view') return;
    if (this.tab() === 'branches') {
      const b = this.structure().branches.find(x => x.locationId === this.branchId());
      if (!b) return;
      this.branchForm.set({ ...b, gstRegType: b.gstRegType ?? 1 });
    }
    if (this.tab() === 'costs') {
      const n = this.selectedNode();
      if (n?.kind === 'cc') this.ccForm.set({ ...this.structure().costCentres.find(c => c.costCentreId === n.id)! });
      if (n?.kind === 'project') {
        const p = this.structure().projects.find(x => x.finProjectId === n.id)!;
        this.projectForm.set({ ...p, startDate: p.startDate?.slice(0, 10) ?? null, endDate: p.endDate?.slice(0, 10) ?? null });
      }
    }
    if (this.tab() === 'numbering') { const s = this.selectedSeries(); if (s) this.seriesForm.set({ ...s }); }
    this.mode.set('edit');
    this.focusFirst();
  }

  onDiscard(): void {
    if (this.customTab()) { this.cf()?.onDiscard(); return; }
    if (this.settingsTab()) { this.draft.set({ ...this.saved() }); if (this.tab() === 'approvals') this.reloadRules(); return; }
    this.mode.set('view');
    this.branchForm.set(null);
    this.ccForm.set(null);
    this.projectForm.set(null);
    this.seriesForm.set(null);
  }

  onSave(): void {
    if (this.customTab()) { this.cf()?.onSave(); return; }
    if (!this.canSave() || this.busy()) return;
    if (this.settingsTab()) { this.saveSettingsTab(); return; }
    if (this.tab() === 'branches') this.saveBranch();
    if (this.tab() === 'costs') this.saveNode();
    if (this.tab() === 'numbering') this.saveSeries();
  }

  async onCancelDoc(): Promise<void> {
    if (this.customTab()) { this.cf()?.onCancelDoc(); return; }
    if (!this.canCancel()) return;
    if (this.tab() === 'costs') {
      const n = this.selectedNode()!;
      if (!(await this.ask.confirm(`Deactivate ${n.label}?${n.kind === 'cc' ? ' Its projects are closed too.' : ''}`))) return;
      if (n.kind === 'cc') {
        const cc = this.structure().costCentres.find(c => c.costCentreId === n.id)!;
        this.run(this.api.saveCostCentre({ ...cc, isActive: false }), () => { this.toasts.flash('Deactivated'); this.reloadStructure(); });
      } else {
        const p = this.structure().projects.find(x => x.finProjectId === n.id)!;
        this.run(this.api.saveProject({ ...p, isActive: false }), () => { this.toasts.flash('Deactivated'); this.reloadStructure(); });
      }
    }
    if (this.tab() === 'numbering') {
      const s = this.selectedSeries()!;
      if (!(await this.ask.confirm(`Deactivate the series ${s.name}? Vouchers already numbered in it stay as they are.`))) return;
      this.run(this.api.saveSeries({ ...s, isActive: false }), () => { this.toasts.flash('Deactivated'); this.reloadSeries(); });
    }
  }

  /** Print (Alt+P): the open tab, as label and value and its tables, inside the tenant's letterhead. Never the screen. */
  onPrint(): void {
    const tab = this.tabs.find(t => t.id === this.tab());
    const root = this.host.nativeElement.querySelector('section.content') as Element | null;
    this.printer.print({ title: 'Finance Settings · ' + (tab?.label ?? ''), subtitle: tab?.hint, blocks: root ? screenToBlocks(root) : [] });
  }
  onPrevious(): void { if (this.customTab()) this.cf()?.onPrevious(); else this.moveTo(this.position().prev); }
  onNext(): void { if (this.customTab()) this.cf()?.onNext(); else this.moveTo(this.position().next); }
  onFind(): void { (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus(); }

  /** Alt+1 … Alt+8 jump to a tab; Esc leaves editing. */
  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.altKey && !e.ctrlKey && /^[1-8]$/.test(e.key)) {
      e.preventDefault();
      this.goTab(this.tabs[Number(e.key) - 1].id);
      return;
    }
    if (e.key !== 'Escape' || !this.isOwner()) return;
    // Esc = Discard (shown on the button): leaves editing, or undoes the unsaved changes of a settings tab
    if (this.customTab() && this.cf()?.editing()) { e.preventDefault(); this.onDiscard(); }
    else if (this.recordTab() && this.mode() !== 'view') { e.preventDefault(); this.onDiscard(); }
    else if (this.settingsTab() && this.dirty()) { e.preventDefault(); this.onDiscard(); }
  }

  // ── branches ──

  private saveBranch(): void {
    const b = this.branchForm();
    if (!b) return;
    const problem = gstinProblem(b.gstin);
    if (problem) { this.toasts.flash(problem, 'error'); return; }
    this.run(this.api.saveBranch({ ...b, gstin: (b.gstin ?? '').trim().toUpperCase() || null }), () => {
      this.toasts.flash('Branch saved');
      this.onDiscard();
      this.reloadStructure();
      this.reloadSeries();
    });
  }

  /** The LUT pill of a branch (Branches & GST). */
  lutPill(b: FinanceBranchDto): { text: string; tone: 'ok' | 'warn' | 'off' } {
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return lutStatus(b.lutArn, b.lutFrom, b.lutTo, today);
  }

  patchBranch(patch: Partial<FinanceBranchDto>): void {
    this.branchForm.update(b => {
      if (!b) return b;
      const next = { ...b, ...patch };
      if (patch.gstin !== undefined) {
        const g = (patch.gstin ?? '').trim().toUpperCase();
        if (g.length >= 2 && STATES[g.slice(0, 2)]) next.stateCode = g.slice(0, 2);
      }
      return next;
    });
  }

  stateName(code?: string | null): string { return code ? `${code} ${STATES[code] ?? ''}`.trim() : '—'; }
  regName(t?: number | null): string { return t === 2 ? 'Composition' : t === 3 ? 'Unregistered' : t === 1 ? 'Regular' : '—'; }

  // ── cost centres and projects ──

  newCostCentre(): void {
    if (!this.isOwner() || this.mode() !== 'view') return;
    const n = this.selectedNode();
    const locationId = n?.kind === 'branch' ? n.id
      : n?.kind === 'cc' ? this.structure().costCentres.find(c => c.costCentreId === n.id)?.locationId
      : n?.kind === 'project' ? this.structure().projects.find(p => p.finProjectId === n.id)?.locationId
      : this.structure().branches[0]?.locationId;
    if (!locationId) return;
    this.ccForm.set({ costCentreId: 0, locationId, code: '', name: '', isDefault: false, isActive: true });
    this.mode.set('new');
    this.focusFirst();
  }

  newProject(): void {
    if (!this.isOwner() || this.mode() !== 'view') return;
    const n = this.selectedNode();
    let ccId = n?.kind === 'cc' ? n.id : n?.kind === 'project' ? this.structure().projects.find(p => p.finProjectId === n.id)?.costCentreId : undefined;
    if (!ccId && n?.kind === 'branch') ccId = this.activeCostCentres().find(c => c.locationId === n.id && c.isDefault)?.costCentreId;
    ccId ??= this.activeCostCentres()[0]?.costCentreId;
    if (!ccId) return;
    const cc = this.structure().costCentres.find(c => c.costCentreId === ccId)!;
    this.projectForm.set({ finProjectId: 0, costCentreId: ccId, locationId: cc.locationId, code: '', name: '', status: 1, isDefault: false, isActive: true, startDate: null, endDate: null });
    this.mode.set('new');
    this.focusFirst();
  }

  private saveNode(): void {
    const cc = this.ccForm();
    const p = this.projectForm();
    if (cc) {
      this.run(this.api.saveCostCentre(cc), r => {
        this.toasts.flash('Cost centre saved');
        this.onDiscard();
        this.node.set({ kind: 'cc', id: r.data ?? cc.costCentreId });
        this.reloadStructure();
      });
    } else if (p) {
      if (p.startDate && p.endDate && p.endDate < p.startDate) { this.toasts.flash('The end date is before the start date.', 'error'); return; }
      this.run(this.api.saveProject(p), r => {
        this.toasts.flash('Project saved');
        this.onDiscard();
        this.node.set({ kind: 'project', id: r.data ?? p.finProjectId });
        this.reloadStructure();
      });
    }
  }

  ccPath(ccId: number): string {
    const cc = this.structure().costCentres.find(c => c.costCentreId === ccId);
    const b = this.structure().branches.find(x => x.locationId === cc?.locationId);
    return cc ? `${b?.locationName ?? ''} › ${cc.name}` : '';
  }

  branchName(id: number): string { return this.structure().branches.find(b => b.locationId === id)?.locationName ?? ''; }
  nodeCostCentre = (id: number) => this.structure().costCentres.find(c => c.costCentreId === id) ?? null;
  nodeProject = (id: number) => this.structure().projects.find(p => p.finProjectId === id) ?? null;
  nodeBranch = (id: number) => this.structure().branches.find(b => b.locationId === id) ?? null;

  patchCc(patch: Partial<CostCentreDto>): void { this.ccForm.update(c => (c ? { ...c, ...patch } : c)); }
  patchProject(patch: Partial<FinProjectDto>): void {
    this.projectForm.update(p => {
      if (!p) return p;
      const next = { ...p, ...patch };
      if (patch.costCentreId) next.locationId = this.structure().costCentres.find(c => c.costCentreId === patch.costCentreId)?.locationId ?? p.locationId;
      return next;
    });
  }

  // ── the customer of a project: any active party ledger, searched on the server ──

  readonly custText = signal('');
  readonly custOpen = signal(false);
  readonly custCursor = signal(0);
  readonly custMatches = signal<LedgerRowDto[]>([]);
  readonly custLoading = signal(false);
  private custTimer?: ReturnType<typeof setTimeout>;
  private custSeq = 0;

  custFocus(e: FocusEvent): void {
    this.custText.set('');
    this.custCursor.set(0);
    this.custOpen.set(true);
    (e.target as HTMLInputElement).select();
    this.searchCustomers('');
  }
  custTyped(v: string): void {
    this.custText.set(v);
    this.custCursor.set(0);
    this.custOpen.set(true);
    clearTimeout(this.custTimer);
    this.custTimer = setTimeout(() => this.searchCustomers(v), 200);
  }
  custBlur(): void { this.custOpen.set(false); this.custText.set(''); clearTimeout(this.custTimer); }
  /** Alt+C in the customer box: the Ledger form in a popup (Create on Finance Ledgers); the project stays as typed. */
  readonly canNewLedger = signal(false);
  readonly ledgerAsk = signal<LedgerPopupRequest | null>(null);
  openCreate(): void {
    if (!this.canNewLedger()) { this.toasts.flash('You cannot create ledgers. Ask the owner to tick Create on Finance Ledgers in Users & Roles.', 'error'); return; }
    const name = this.custText().trim();
    this.custBlur();
    this.ledgerAsk.set({ name, party: 1, from: 'Projects · customer' });
  }
  onLedgerCreated(l: LedgerRowDto): void { this.ledgerAsk.set(null); this.pickCustomer(l); }
  onLedgerClosed(): void { this.ledgerAsk.set(null); setTimeout(() => (document.getElementById('pCust') as HTMLElement | null)?.focus()); }

  custKey(e: KeyboardEvent): void {
    const list = this.custMatches();
    if (isCreateKey(e)) { e.preventDefault(); e.stopPropagation(); this.openCreate(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!this.custOpen()) { this.custOpen.set(true); this.searchCustomers(this.custText()); return; }
      const n = list.length;
      if (n) this.custCursor.set((this.custCursor() + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
    } else if (e.key === 'Enter' && this.custOpen()) {
      e.preventDefault();
      const l = list[this.custCursor()];
      if (l) this.pickCustomer(l);
      else if (this.custText().trim() && this.canNewLedger()) this.openCreate();
    } else if (e.key === 'Escape' && this.custOpen()) {
      // closes the list only; the next Esc discards the form
      e.preventDefault();
      e.stopPropagation();
      this.custBlur();
    }
  }
  pickCustomer(l: LedgerRowDto | null): void {
    this.patchProject({ customerLedgerId: l?.ledgerId ?? null, customerName: l?.name ?? null });
    this.custOpen.set(false);
    this.custText.set('');
  }
  private searchCustomers(q: string): void {
    const seq = ++this.custSeq;
    this.custLoading.set(true);
    this.api.listLedgers({ search: q.trim() || undefined, filter: 'party', take: 20 }).subscribe({
      next: r => { if (seq === this.custSeq) { this.custMatches.set(r.data?.rows ?? []); this.custLoading.set(false); } },
      error: () => { if (seq === this.custSeq) { this.custMatches.set([]); this.custLoading.set(false); } },
    });
  }

  // ── numbering ──

  formatOf(s: VoucherSeriesDto) {
    return {
      prefixText: s.prefixText, suffixText: s.suffixText, separator: s.separator, includeBranch: s.includeBranch, branchCode: s.locationCode,
      fyFormat: s.fyFormat, includeMonth: s.includeMonth, partOrder: s.partOrder, digits: s.digits,
    };
  }

  private savedStart = (s: VoucherSeriesDto): number => this.seriesList().series.find(x => x.seriesId === s.seriesId)?.startNo ?? s.startNo;
  private nextOf = (s: VoucherSeriesDto): number => nextSeq(s.lastNo, s.startNo, this.savedStart(s));

  private partOn(s: VoucherSeriesDto, code: PartCode): boolean {
    switch (code) {
      case 'P': return !!(s.prefixText ?? '').trim();
      case 'B': return s.includeBranch;
      case 'Y': return s.fyFormat > 0;
      case 'M': return s.includeMonth;
      case 'N': return true;
      case 'S': return !!(s.suffixText ?? '').trim();
    }
  }

  newSeries(): void {
    if (!this.isOwner() || this.mode() !== 'view') return;
    const base = this.selectedSeries();
    const typeId = this.typeFilter() || base?.voucherTypeId || this.seriesList().types[0]?.voucherTypeId || 1;
    const locationId = this.branchFilter() || base?.locationId || this.branchesForSeries()[0]?.locationId || 0;
    const branch = this.structure().branches.find(b => b.locationId === locationId);
    const type = this.seriesList().types.find(t => t.voucherTypeId === typeId);
    this.seriesForm.set({
      seriesId: 0, voucherTypeId: typeId, voucherTypeName: type?.name ?? '', locationId, locationName: branch?.locationName ?? '',
      locationCode: branch?.locationCode ?? null, name: '', prefixText: '', suffixText: '', separator: '/', includeBranch: false,
      fyFormat: 0, includeMonth: false, partOrder: 'P,B,Y,M,N,S', digits: 4, startNo: 1, restartOn: 1, method: 1, renumberOn: true,
      preventDuplicate: true, allowedRoleIds: null, isDefault: false, isActive: true, lastNo: 0, nextNumber: '',
    });
    this.mode.set('new');
    this.focusFirst();
  }

  patchSeries(patch: Partial<VoucherSeriesDto>): void {
    this.seriesForm.update(s => {
      if (!s) return s;
      const next = { ...s, ...patch };
      if (patch.locationId !== undefined) {
        const b = this.structure().branches.find(x => x.locationId === patch.locationId);
        next.locationName = b?.locationName ?? ''; next.locationCode = b?.locationCode ?? null;
      }
      if (patch.voucherTypeId !== undefined) next.voucherTypeName = this.seriesList().types.find(t => t.voucherTypeId === patch.voucherTypeId)?.name ?? '';
      return next;
    });
  }

  /** Click on a part switches it on/off (the number is always on; prefix and suffix are switched on by typing). */
  togglePart(code: PartCode): void {
    const s = this.seriesForm();
    if (!s) return;
    if (code === 'B') this.patchSeries({ includeBranch: !s.includeBranch });
    if (code === 'Y') this.patchSeries({ fyFormat: s.fyFormat > 0 ? 0 : 3 });
    if (code === 'M') this.patchSeries({ includeMonth: !s.includeMonth });
    if (code === 'P' || code === 'S') this.focusField(code === 'P' ? 'prefix' : 'suffix');
  }

  /** Drag and drop of the parts, or Ctrl+← / Ctrl+→ on a focused part. */
  dropPart(target: PartCode): void {
    const from = this.dragPart();
    this.dragPart.set(null);
    if (!from || from === target) return;
    const order = partOrderOf(this.seriesForm()?.partOrder).filter(p => p !== from);
    order.splice(order.indexOf(target), 0, from);
    this.patchSeries({ partOrder: order.join(',') });
  }

  movePart(code: PartCode, step: number, e?: Event): void {
    e?.preventDefault();
    const order = partOrderOf(this.seriesForm()?.partOrder);
    const at = order.indexOf(code);
    const to = at + step;
    if (!this.seriesForm() || to < 0 || to >= order.length) return;
    [order[at], order[to]] = [order[to], order[at]];
    this.patchSeries({ partOrder: order.join(',') });
    setTimeout(() => (this.host.nativeElement.querySelector(`[data-part="${code}"]`) as HTMLElement | null)?.focus());
  }

  roleAllowed(roleId: number): boolean {
    const ids = (this.panelSeries()?.allowedRoleIds ?? '').split(',').filter(Boolean);
    return ids.includes(String(roleId));
  }

  toggleRole(roleId: number, on: boolean): void {
    const ids = new Set((this.seriesForm()?.allowedRoleIds ?? '').split(',').filter(Boolean));
    if (on) ids.add(String(roleId)); else ids.delete(String(roleId));
    this.patchSeries({ allowedRoleIds: ids.size ? [...ids].sort((a, b) => +a - +b).join(',') : null });
  }

  roleNames(ids?: string | null): string {
    const list = (ids ?? '').split(',').filter(Boolean);
    if (!list.length) return 'All roles';
    return list.map(id => this.seriesList().roles.find(r => r.roleId === +id)?.roleName ?? `Role ${id}`).join(', ');
  }

  private saveSeries(): void {
    const s = this.seriesForm();
    if (!s) return;
    const p = this.preview();
    if (p?.problem) { this.toasts.flash(p.problem, 'error'); return; }
    this.run(this.api.saveSeries(s), r => {
      this.toasts.flash('Series saved');
      this.onDiscard();
      this.seriesId.set(r.data ?? s.seriesId);
      this.reloadSeries();
    });
  }

  /** Makes the shown series the default of a person for its type and branch (saved at once). */
  setUserDefault(): void {
    const s = this.selectedSeries();
    const userId = this.defaultUserId();
    if (!s || !userId || !this.isOwner()) return;
    this.run(this.api.saveUserSeriesDefault({ userId, voucherTypeId: s.voucherTypeId, locationId: s.locationId, seriesId: s.seriesId }), () => {
      this.toasts.flash('Default series set');
      this.defaultUserId.set(0);
      this.reloadSeries();
    });
  }

  restartName(v: number): string { return v === 2 ? 'Monthly' : v === 1 ? 'Yearly' : 'Never'; }
  methodName(v: number): string { return v === 2 ? 'Automatic + override' : v === 3 ? 'Manual' : 'Automatic'; }

  // ── history ──

  showHistory(entity: string, id?: number): void {
    this.api.getAudit(entity, id).subscribe(r => this.history.set(r.success && r.data ? r.data : []));
  }

  /** For the History timeline (keeps `this`). */
  readonly historyOf = (a: FinanceAuditDto) => this.changesOf(a);

  changesOf(a: FinanceAuditDto): { field: string; old: string; new: string }[] {
    try {
      return (JSON.parse(a.changes || '[]') as { field: string; old: unknown; new: unknown }[])
        .map(c => ({ field: c.field, old: c.old == null ? '—' : String(c.old), new: c.new == null ? '—' : String(c.new) }));
    } catch { return []; }
  }

  // ── helpers ──

  private run<T>(call: Observable<ApiResponse<T> | ApiResponse<T>[]>, done: (r: ApiResponse<T>) => void): void {
    this.busy.set(true);
    call.subscribe({
      next: res => {
        this.busy.set(false);
        const list = Array.isArray(res) ? res : [res];
        const failed = list.find(x => !x.success);
        if (failed) { this.toasts.flash(failed.message || 'Not saved.', 'error'); return; }
        done(list[list.length - 1]);
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not saved.', 'error'); },
    });
  }

  private focusFirst(): void {
    setTimeout(() => (this.host.nativeElement.querySelector('.edit-panel input:not([disabled]), .edit-panel select:not([disabled])') as HTMLElement | null)?.focus());
  }

  private focusField(name: string): void {
    setTimeout(() => (this.host.nativeElement.querySelector(`[name="${name}"]`) as HTMLElement | null)?.focus());
  }

}
