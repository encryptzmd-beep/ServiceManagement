import { ChangeDetectionStrategy, Component, ElementRef, HostListener, OnInit, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { ProjectMaterialPage, ProjectMaterialReport, ProjectMaterialReportRow, ProjectMaterialRow } from '../../Models/ProjectMaterialModels';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { exportExcel } from '../crm-reports-component/crm-export';
import { money } from '../finance-ledgers-component/finance-masters';
import { qtyText } from '../finance-orders-component/order-rules';
import { FinancePrintDoc, FinancePrintService } from '../finance-shell-component/finance-print';
import { dmy } from '../finance-vouchers-component/voucher-rules';
import { BACK, ProjectUse, byProject, rowQty, sumUse, usedQty, usedValue } from './project-material-rules';

/** What was open: the page keeps it while a voucher is looked at. */
export interface ReportState { open: Set<number>; cursor: string; item: ProjectMaterialReportRow | null; }
interface Row { key: string; project: ProjectUse; item?: ProjectMaterialReportRow; }

/** Project Material › By project: what each project used, at the cost of the stock. Space or a click shows the items, Enter on an item its issues and returns. */
@Component({
  selector: 'app-project-material-report',
  standalone: true,
  templateUrl: './project-material-report.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', '../finance-vouchers-component/finance-voucher-component.scss', '../finance-orders-component/finance-order-component.scss',
    '../finance-stock-count-component/finance-stock-count-component.scss', './finance-project-material-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProjectMaterialReportComponent implements OnInit {
  private api = inject(FinanceService);
  private toasts = inject(ToastService);
  private printer = inject(FinancePrintService);
  private host = inject(ElementRef<HTMLElement>);

  readonly from = input.required<string>();
  readonly to = input.required<string>();
  readonly projectId = input(0);
  readonly find = input('');
  readonly branch = input('');
  readonly state = input.required<ReportState>();
  readonly openVoucher = output<number>();

  readonly money = money;
  readonly dmy = dmy;
  readonly qtyText = qtyText;
  readonly rowQty = rowQty;
  readonly usedQty = usedQty;
  readonly usedValue = usedValue;
  readonly BACK = BACK;

  readonly busy = signal(true);
  readonly data = signal<ProjectMaterialReport | null>(null);
  readonly open = signal<ReadonlySet<number>>(new Set());
  readonly cursor = signal('');
  /** The issues and returns of one item of a project. */
  readonly item = signal<ProjectMaterialReportRow | null>(null);
  readonly moves = signal<ProjectMaterialPage | null>(null);
  private asked = 0;

  readonly projects = computed(() => byProject(this.data()?.rows ?? [], this.find()));
  readonly sum = computed(() => sumUse(this.projects()));
  readonly all = computed(() => sumUse(byProject(this.data()?.rows ?? [], '')));
  readonly projectCount = computed(() => new Set((this.data()?.rows ?? []).map(r => r.finProjectId)).size);
  readonly noCost = computed(() => [...new Set((this.data()?.rows ?? []).filter(r => r.noCost).map(r => r.itemName ?? ''))]);
  /** A find that names an item shows it without a click. */
  readonly shown = (p: ProjectUse): boolean => this.open().has(p.id) || (!!this.find().trim() && !`${p.name} ${p.customer} ${p.costCentre}`.toLowerCase().includes(this.find().trim().toLowerCase()));
  readonly rows = computed<Row[]>(() => this.projects().flatMap(p => [{ key: `${p.id}`, project: p }, ...(this.shown(p) ? p.items.map(i => ({ key: `${p.id}-${i.itemId}`, project: p, item: i })) : [])]));

  constructor() {
    effect(() => { this.from(); this.to(); this.projectId(); untracked(() => this.load()); });
  }
  ngOnInit(): void {
    const s = this.state();
    this.open.set(new Set(s.open));
    this.cursor.set(s.cursor);
    if (s.item) this.showMoves(s.item);
  }

  load(): void {
    const ask = ++this.asked;
    if (!this.from() || !this.to()) return;
    this.busy.set(true);
    this.api.projectMaterialReport(this.from(), this.to(), this.projectId() || null).subscribe({
      next: r => {
        if (ask !== this.asked) return;                      // an older answer
        this.busy.set(false);
        if (!r.success || !r.data) { this.data.set(null); this.toasts.flash(r.message || 'Could not load the report.', 'error'); return; }
        this.data.set(r.data);
        if (!this.rows().some(x => x.key === this.cursor())) this.move(0);
      },
      error: () => { if (ask !== this.asked) return; this.busy.set(false); this.data.set(null); this.toasts.flash('Could not load the report.', 'error'); },
    });
  }
  pick(key: string): void { this.cursor.set(key); this.state().cursor = key; }
  toggle(p: ProjectUse): void {
    const s = new Set(this.open());
    if (!s.delete(p.id)) s.add(p.id);
    this.open.set(s);
    this.state().open = s;
    this.pick(`${p.id}`);
  }
  private move(at: number): void {
    const r = this.rows()[Math.max(0, Math.min(this.rows().length - 1, at))];
    if (!r) return;
    this.pick(r.key);
    setTimeout(() => this.host.nativeElement.querySelector('.sel')?.scrollIntoView?.({ block: 'nearest' }));
  }

  showMoves(i: ProjectMaterialReportRow): void {
    this.item.set(i); this.state().item = i;
    this.moves.set(null);
    this.api.listProjectMaterial({ kind: 0, projectId: i.finProjectId, itemId: i.itemId, from: this.from(), to: this.to(), take: 500 }).subscribe({
      next: r => { if (this.item() !== i) return; if (r.success && r.data) this.moves.set(r.data); else { this.closeMoves(); this.toasts.flash(r.message || 'Could not load the vouchers.', 'error'); } },
      error: () => { this.closeMoves(); this.toasts.flash('Could not load the vouchers.', 'error'); },
    });
  }
  closeMoves(): void { this.item.set(null); this.state().item = null; }
  signed(r: ProjectMaterialRow): string { return r.kind === BACK ? `−${rowQty(r)}` : rowQty(r); }

  countOf(n: number, one: string): string { return `${n} ${one}${n === 1 ? '' : 's'}`; }

  // ── print and Excel: every item of the projects shown ──

  private title(): string { return 'Material used by projects'; }
  private filters(): string { return [this.branch(), `${dmy(this.from())} to ${dmy(this.to())}`, this.projectId() ? this.projects()[0]?.name ?? '' : '', this.find().trim() ? `"${this.find().trim()}"` : ''].filter(Boolean).join(' · '); }
  onPrint(): void { if (this.data()) this.printer.print(this.printDoc()); }
  printDoc(): FinancePrintDoc {
    const v = !!this.data()?.showValue, q = (n: number, i: ProjectMaterialReportRow) => n ? `${qtyText(n)} ${i.unitSymbol ?? ''}` : '';
    return {
      title: this.title(), subtitle: this.filters(),
      blocks: [{ kind: 'table', columns: [{ title: 'Project / item' }, { title: 'Issued', right: true }, { title: 'Taken back', right: true }, { title: 'Used', right: true }, ...(v ? [{ title: 'Cost used', right: true }] : [])],
        rows: [...this.projects().flatMap(p => [{ cls: 'group' as const, cells: [[p.name, p.customer].filter(Boolean).join(' · '), ...(v ? [money(p.used)] : [])] },
            ...p.items.map(i => ({ cells: [(i.itemName ?? '') + (i.itemCode ? ` (${i.itemCode})` : ''), q(+i.issued, i), q(+i.back, i), q(usedQty(i), i), ...(v ? [money(usedValue(i))] : [])] }))]),
          ...(v ? [{ cls: 'total' as const, cells: [`Total of ${this.countOf(this.projects().length, 'project')}`, '', '', '', money(this.sum().used)] }] : [])] }],
    };
  }
  async onExcel(): Promise<void> {
    if (!this.data()) return;
    try {
      const v = !!this.data()!.showValue;
      const rows = this.projects().flatMap(p => p.items.map(i => ({ project: p.name, cc: p.costCentre, customer: p.customer, item: i.itemName ?? '', code: i.itemCode ?? '', unit: i.unitSymbol ?? '', issued: +i.issued, back: +i.back, used: usedQty(i),
        issuedValue: +(i.issuedValue ?? 0), backValue: +(i.backValue ?? 0), value: usedValue(i), note: i.noCost ? 'Cost not known yet' : '' })));
      const n = (key: string, title: string) => ({ key, title, kind: 'number' as const }), m = (key: string, title: string) => ({ key, title, kind: 'money' as const });
      await exportExcel<Record<string, string | number | null>>({
        key: 'project-material', title: this.title(), filters: this.filters(), companyName: '', rows, fileName: `Project-Material-${this.from()}-${this.to()}.xlsx`,
        columns: [{ key: 'project', title: 'Project' }, { key: 'cc', title: 'Cost centre' }, { key: 'customer', title: 'Customer' }, { key: 'item', title: 'Item' }, { key: 'code', title: 'Code' }, { key: 'unit', title: 'Unit' },
          n('issued', 'Issued'), n('back', 'Taken back'), n('used', 'Used'), ...(v ? [m('issuedValue', 'Cost issued'), m('backValue', 'Cost taken back'), m('value', 'Cost used'), { key: 'note', title: 'Note' }] : [])],
      });
    } catch (e) { this.toasts.flash((e as Error)?.message || 'Could not make the Excel.', 'error'); }
  }

  // ── keys ──

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    const fire = (run: () => void) => { e.preventDefault(); run(); };
    // the toolbar takes Alt+E for Edit, which is off here: so it is looked at first
    if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'e' && !this.item()) return fire(() => this.onExcel());
    if (e.defaultPrevented) return;
    if (this.item()) { if (e.key === 'Escape') fire(() => this.closeMoves()); return; }
    const t = e.target as HTMLElement | null, inFind = !!t?.classList?.contains('find-box');
    if (e.ctrlKey || e.altKey || e.metaKey || (/^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? '') && !inFind)) return;
    const rows = this.rows(), at = rows.findIndex(r => r.key === this.cursor()), r = rows[at];
    if (e.key === 'ArrowDown' && rows.length) return fire(() => this.move(at + 1));
    if (e.key === 'ArrowUp' && rows.length) return fire(() => this.move(at - 1));
    if (!r || t?.closest?.('button, a')) return;
    if (e.key === ' ' && !inFind) return fire(() => this.toggle(r.project));
    if (e.key === 'Enter') return fire(() => r.item ? this.showMoves(r.item) : this.toggle(r.project));
  }
}
