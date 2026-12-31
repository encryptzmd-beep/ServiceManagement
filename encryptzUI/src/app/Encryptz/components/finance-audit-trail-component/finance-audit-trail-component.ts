import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AuditTrailQuery, AuditTrailRowDto, AuditTrailUserDto } from '../../Models/FinanceModels';
import { FinanceService } from '../../Services/finance-service';
import { exportExcel } from '../crm-reports-component/crm-export';
import { FinancePrintService, PrintRow } from '../finance-shell-component/finance-print';
import { TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';

export type AuditRange = 'today' | '7' | '30' | 'fy' | 'custom';

/** The masters whose changes are audited, as the API names them, with the words shown on screen. */
export const AUDIT_MASTERS: { key: string; label: string }[] = [
  { key: 'Setting', label: 'Setting' }, { key: 'Branch', label: 'Branch' }, { key: 'CostCentre', label: 'Cost centre' },
  { key: 'Project', label: 'Project' }, { key: 'VoucherSeries', label: 'Voucher series' }, { key: 'ApprovalRule', label: 'Approval rule' },
  { key: 'FinancialYear', label: 'Financial year' }, { key: 'Group', label: 'Group' }, { key: 'Ledger', label: 'Ledger' },
  { key: 'Unit', label: 'Unit' }, { key: 'Godown', label: 'Godown' }, { key: 'Salesman', label: 'Salesman' },
  { key: 'Item', label: 'Item' }, { key: 'ItemGroup', label: 'Item group' }, { key: 'PriceList', label: 'Price list' }, { key: 'Bom', label: 'BOM' },
  { key: 'ClosingStock', label: 'Closing stock' }, { key: 'CustomField', label: 'Custom field' }, { key: 'GstReturn', label: 'Filed GST return' }, { key: 'Gstr2b', label: 'GSTR-2B' }, { key: 'BankRec', label: 'Bank reconciliation' }, { key: 'BankTemplate', label: 'Bank statement template' },
];

export const AUDIT_ACTIONS: Record<string, string> = { C: 'Created', U: 'Changed', D: 'Deactivated' };

export interface AuditChange { field: string; old: string; new: string; }

const pad = (n: number) => String(n).padStart(2, '0');
/** yyyy-MM-dd of a local date. */
export function isoDate(d: Date): string { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }

/** The dates of a quick range. The financial year starts on 1 April. */
export function rangeDates(range: Exclude<AuditRange, 'custom'>, today: Date): { from: string; to: string } {
  const to = isoDate(today);
  if (range === 'today') return { from: to, to };
  if (range === 'fy') return { from: `${today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1}-04-01`, to };
  const from = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (+range - 1));
  return { from: isoDate(from), to };
}

/** "Stock.MultipleGodowns" → "Stock multiple godowns". */
export function settingLabel(key: string): string {
  const [head, rest] = key.includes('.') ? [key.slice(0, key.indexOf('.')), key.slice(key.indexOf('.') + 1)] : ['', key];
  const words = rest.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  return head ? `${head} ${words}` : words.charAt(0).toUpperCase() + words.slice(1);
}

/** The JSON of a change as rows; yes / no for switches, a dash for empty. */
export function auditChanges(json: string): AuditChange[] {
  const text = (field: string, v: unknown) => {
    if (v === '' || v == null) return '—';
    if (/^(Active|Default|Bill-wise)$/.test(field) || /^Stock\.|^Approval\.Enabled$/.test(field)) {
      if (String(v) === '1') return 'Yes';
      if (String(v) === '0') return 'No';
    }
    if (field === 'Mobile' && /^[0-9]{10}$/.test(String(v))) return `${String(v).slice(0, 5)} ${String(v).slice(5)}`;
    return String(v);
  };
  try {
    return (JSON.parse(json || '[]') as { field: string; old: unknown; new: unknown }[])
      .map(c => ({ field: c.field, old: text(c.field, c.old), new: text(c.field, c.new) }));
  } catch { return []; }
}

/** The short line of the list: the first changed field, "+ n more". */
export function auditSummary(json: string): string {
  const c = auditChanges(json);
  if (!c.length) return '—';
  return c.length === 1 ? c[0].field : `${c[0].field}${c.length > 1 ? `, ${c[1].field}` : ''}${c.length > 2 ? ` + ${c.length - 2} more` : ''}`;
}

/** Where a record opens: Ledgers open the record itself; Settings their tab; the other masters their list. */
export function recordLink(r: Pick<AuditTrailRowDto, 'entityName' | 'entityId' | 'recordName'>): { path: string; query?: Record<string, number>; label: string } | null {
  const settingTab = (key: string) => /^Stock\./.test(key) ? 'inventory' : /^Party\./.test(key) ? 'parties'
    : /^(Approval|Print)\./.test(key) ? 'approvals' : 'general';
  switch (r.entityName) {
    case 'Setting': return { path: `/finance/settings/${settingTab(r.recordName)}`, label: 'Finance Settings' };
    case 'Branch': return { path: '/finance/settings/branches', label: 'Finance Settings › Branches' };
    case 'CostCentre': case 'Project': return { path: '/finance/settings/costs', label: 'Cost Centres & Projects' };
    case 'VoucherSeries': return { path: '/finance/settings/numbering', label: 'Finance Settings › Numbering' };
    case 'ApprovalRule': return { path: '/finance/settings/approvals', label: 'Finance Settings › Approvals' };
    case 'FinancialYear': return { path: '/finance/settings/general', label: 'Finance Settings' };
    case 'Group': return { path: '/finance/masters/groups', label: 'Masters › Groups' };
    case 'Ledger': return { path: '/finance/masters/ledgers', query: { open: r.entityId }, label: 'Masters › Ledgers' };
    case 'Unit': return { path: '/finance/masters/units', label: 'Masters › Units' };
    case 'Item': return { path: '/finance/masters/items', query: { id: r.entityId }, label: 'Masters › Items' };
    case 'ItemGroup': return { path: '/finance/masters/item-groups', label: 'Masters › Item Groups' };
    case 'PriceList': return { path: '/finance/masters/price-lists', label: 'Masters › Price Lists' };
    case 'Bom': return { path: '/finance/masters/bom', query: { open: r.entityId }, label: 'Masters › BOM' };
    case 'Godown': return { path: '/finance/masters/godowns', label: 'Masters › Godowns' };
    case 'Salesman': return { path: '/finance/masters/salesman', label: 'Masters › Salesman' };
    case 'ClosingStock': return { path: '/finance/inventory/closing-stock', label: 'Inventory › Closing Stock' };
    case 'GstReturn': return { path: '/finance/gst/filed', label: 'GST & TDS › Filed Returns' };
    case 'BankRec': return { path: '/finance/banking/reconciliation', label: 'Banking › Bank Reconciliation' };
    case 'BankTemplate': return { path: '/finance/banking/templates', label: 'Banking › Statement templates' };
    case 'Gstr2b': return { path: '/finance/gst/gstr2b', label: 'GST & TDS › GSTR-2B Reconciliation' };
    case 'CustomField': return { path: '/finance/settings/custom', label: 'Finance Settings › Custom fields' };
    default: return null;
  }
}

/**
 * Finance › Audit › Audit Trail: every change to a Finance master, newest first. Read only.
 * The owner always sees it; anyone else needs View on "Finance Audit Trail" (the API checks it too).
 * Keys: ↑ ↓ / PgUp PgDn move, Enter opens the change (phone), Ctrl+F find, Alt+P print.
 */
@Component({
  selector: 'app-finance-audit-trail',
  standalone: true,
  imports: [FormsModule, RouterLink, TransactionToolbarComponent],
  templateUrl: './finance-audit-trail-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-audit-trail-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceAuditTrailComponent {
  static readonly TAKE = 100;

  private api = inject(FinanceService);
  private host = inject(ElementRef<HTMLElement>);
  private printer = inject(FinancePrintService);

  readonly masters = AUDIT_MASTERS;
  readonly actions = AUDIT_ACTIONS;
  readonly loading = signal(true);
  readonly more = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly denied = signal(false);

  readonly range = signal<AuditRange>('30');
  readonly from = signal(rangeDates('30', new Date()).from);
  readonly to = signal(rangeDates('30', new Date()).to);
  readonly entity = signal('');
  readonly userId = signal<number | null>(null);
  readonly action = signal('');
  readonly search = signal('');

  readonly rows = signal<AuditTrailRowDto[]>([]);
  readonly hasMore = signal(false);
  readonly users = signal<AuditTrailUserDto[]>([]);
  readonly selectedId = signal<number | null>(null);
  /** Phone: the change opens in place of the list. */
  readonly phoneOpen = signal(false);
  readonly others = signal<AuditTrailRowDto[]>([]);

  readonly selected = computed(() => this.rows().find(r => r.auditId === this.selectedId()) ?? null);
  readonly changes = computed(() => auditChanges(this.selected()?.changes ?? '[]'));
  readonly link = computed(() => { const s = this.selected(); return s ? recordLink(s) : null; });
  readonly rangeText = computed(() => ({ today: 'Today', '7': 'Last 7 days', '30': 'Last 30 days', fy: 'This FY', custom: `${this.dateText(this.from())} – ${this.dateText(this.to())}` })[this.range()]);
  readonly countText = computed(() => `${this.rows().length}${this.hasMore() ? '+' : ''} ${this.rows().length === 1 && !this.hasMore() ? 'change' : 'changes'}`);
  readonly position = computed(() => {
    const list = this.rows();
    const at = list.findIndex(r => r.auditId === this.selectedId());
    return { prev: at > 0 ? list[at - 1].auditId : null, next: at >= 0 && at < list.length - 1 ? list[at + 1].auditId : null };
  });

  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.api.me().subscribe({
      next: r => {
        if (!r.data?.auditTrail?.view) { this.denied.set(true); this.loading.set(false); return; }
        this.load();
        this.api.getAuditTrailUsers().subscribe(u => this.users.set(u.success && u.data ? u.data : []));
      },
      error: () => { this.loading.set(false); this.error.set('Could not load the audit trail. Please try again.'); },
    });
  }

  private query(beforeId?: number): AuditTrailQuery {
    return { from: this.from(), to: this.to(), entity: this.entity() || null, userId: this.userId(), action: this.action() || null,
      search: this.search(), beforeId: beforeId ?? null, take: FinanceAuditTrailComponent.TAKE };
  }

  /** The first page for the filters; Load more adds the next older page. */
  load(more = false): void {
    const last = this.rows()[this.rows().length - 1];
    if (more && !last) return;
    (more ? this.more : this.loading).set(true);
    this.error.set('');
    this.api.getAuditTrail(this.query(more ? last.auditId : undefined)).subscribe({
      next: r => {
        this.loading.set(false);
        this.more.set(false);
        if (!r.success || !r.data) { this.error.set(r.message || 'Could not load the audit trail.'); return; }
        this.rows.set(more ? [...this.rows(), ...r.data.rows] : r.data.rows);
        this.hasMore.set(r.data.hasMore);
        if (!more) this.select(this.rows()[0]?.auditId ?? null, false);
      },
      error: e => {
        this.loading.set(false);
        this.more.set(false);
        if (e?.status === 403) { this.denied.set(true); return; }
        this.error.set(e?.error?.message || 'Could not load the audit trail. Please try again.');
      },
    });
  }

  setRange(range: Exclude<AuditRange, 'custom'>): void {
    const d = rangeDates(range, new Date());
    this.range.set(range);
    this.from.set(d.from);
    this.to.set(d.to);
    this.load();
  }

  setDates(from: string, to: string): void {
    if (!from || !to) return;
    this.range.set('custom');
    this.from.set(from);
    this.to.set(to);
    if (from <= to) this.load(); else this.error.set('The From date is after the To date.');
  }

  setEntity(v: string): void { this.entity.set(v); this.load(); }
  setUser(v: number | null): void { this.userId.set(v ? +v : null); this.load(); }
  setAction(v: string): void { this.action.set(v); this.load(); }
  setSearch(v: string): void {
    this.search.set(v);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.load(), 350);
  }

  /** Opens a change: its compare and the record's other changes. */
  select(id: number | null, openOnPhone = true): void {
    this.selectedId.set(id);
    this.others.set([]);
    if (openOnPhone && id) this.phoneOpen.set(true);
    const s = this.selected();
    if (!s) return;
    this.api.getAudit(s.entityName, s.entityId).subscribe(r => {
      if (this.selectedId() !== id || !r.success || !r.data) return;
      this.others.set(r.data.filter(o => o.auditId !== s.auditId).slice(0, 5)
        .map(o => ({ ...o, recordName: s.recordName, userId: null, ip: null })));
    });
  }

  /** Another change of the same record: shown in the list if loaded, else on its own. */
  openOther(o: AuditTrailRowDto): void {
    if (!this.rows().some(r => r.auditId === o.auditId)) this.rows.set([...this.rows(), o].sort((a, b) => b.auditId - a.auditId));
    this.select(o.auditId);
    this.scrollSel();
  }

  back(): void { this.phoneOpen.set(false); }

  onPrevious(): void { const id = this.position().prev; if (id) { this.select(id, false); this.scrollSel(); } }
  onNext(): void { const id = this.position().next; if (id) { this.select(id, false); this.scrollSel(); } }
  onFind(): void { setTimeout(() => (this.host.nativeElement.querySelector('.find-box') as HTMLInputElement | null)?.focus()); }

  masterLabel(key: string): string { return this.masters.find(m => m.key === key)?.label ?? key; }
  recordText(r: AuditTrailRowDto): string { return r.entityName === 'Setting' ? settingLabel(r.recordName) : r.recordName; }
  summary(r: AuditTrailRowDto): string { return auditSummary(r.changes); }
  /** A closing stock is deleted; every other master is only made inactive. */
  actionText(a: string, entity = ''): string { return a === 'D' && entity === 'ClosingStock' ? 'Deleted' : a === 'D' && entity === 'GstReturn' ? 'Undone' : this.actions[a] ?? a; }

  /** "2026-12-19T17:31:54" → "19-12-2026 17:31". */
  when(at: string): string {
    const d = new Date(at);
    return Number.isNaN(d.getTime()) ? at : `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  short(at: string): string { return this.when(at).replace(/^(\d\d-\d\d)-\d{4}/, '$1'); }
  dateText(iso: string): string { const [y, m, d] = iso.split('-'); return `${d}-${m}-${y}`; }

  private filterText(): string {
    return [this.rangeText(), this.entity() ? this.masterLabel(this.entity()) : '', this.users().find(u => u.userId === this.userId())?.userName ?? '',
      this.action() ? this.actionText(this.action()) : '', this.search().trim() ? `"${this.search().trim()}"` : ''].filter(Boolean).join(' · ');
  }

  private plain(r: AuditTrailRowDto) {
    return {
      when: this.when(r.at), user: r.userName ?? '', master: this.masterLabel(r.entityName), record: this.recordText(r), action: this.actionText(r.action),
      changes: auditChanges(r.changes).map(c => `${c.field}: ${c.old} → ${c.new}`).join('; '),
    };
  }

  /** Print (Alt+P): the rows as filtered, inside the tenant's letterhead. Never the screen. */
  onPrint(): void {
    const rows: PrintRow[] = this.rows().map(r => { const p = this.plain(r); return { cells: [p.when, p.user, p.master, p.record, p.action, p.changes] }; });
    this.printer.print({
      title: 'Audit Trail',
      subtitle: [this.filterText(), this.countText()].join(' · '),
      blocks: [{ kind: 'table', columns: [{ title: 'When' }, { title: 'User' }, { title: 'Master' }, { title: 'Record' }, { title: 'Action' }, { title: 'What changed' }], rows }],
    });
  }

  async exportList(): Promise<void> {
    await exportExcel({
      key: 'audit-trail', title: 'Audit Trail', filters: this.filterText(), companyName: '', rows: this.rows().map(r => this.plain(r)),
      fileName: `Audit-Trail-${isoDate(new Date())}.xlsx`,
      columns: [
        { key: 'when', title: 'When' }, { key: 'user', title: 'User' }, { key: 'master', title: 'Master' }, { key: 'record', title: 'Record' },
        { key: 'action', title: 'Action' }, { key: 'changes', title: 'What changed' },
      ],
    });
  }

  /** ↑ ↓ move in the list; Enter opens the change; Esc goes back on a phone. */
  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented) return;
    const t = e.target as HTMLElement | null;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? '') && !t?.classList?.contains('find-box')) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); this.onNext(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); this.onPrevious(); }
    else if (e.key === 'Enter' && this.selected() && !t?.classList?.contains('find-box')) { e.preventDefault(); this.phoneOpen.set(true); }
    else if (e.key === 'Escape' && this.phoneOpen()) { e.preventDefault(); this.back(); }
  }

  private scrollSel(): void { setTimeout(() => (this.host.nativeElement.querySelector('.r.sel') as HTMLElement | null)?.scrollIntoView({ block: 'nearest' })); }
}
