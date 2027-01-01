import { ChangeDetectionStrategy, Component, ElementRef, EventEmitter, HostListener, Input, OnInit, Output, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { DuplicatePreviewDto, DuplicateRequestDto } from '../../Models/FinanceModels';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { money } from '../finance-ledgers-component/finance-masters';
import { dmy, ymd } from './voucher-rules';

/**
 * Duplicate to dates (Alt+R on a voucher, or on the Voucher Register): copies of a saved voucher on the dates
 * chosen, made in one batch (approved mock docs/mockups/finance-duplicate-recurring.html, screen 1).
 * The preview shows each date, the number it will likely get and why a date is skipped.
 */
@Component({
  selector: 'app-finance-duplicate-dialog',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div class="ask-bg" (click)="closed.emit()"></div>
    <div class="ask dup" role="dialog" aria-modal="true" aria-labelledby="dup-t">
      <div class="dh"><h3 id="dup-t">Duplicate {{ p()?.voucherNo ?? '' }}@if (p()) { <span class="muted"> · {{ p()!.voucherTypeName }} · {{ money(p()!.amount) }}</span> }</h3><span class="muted">Esc closes</span></div>
      <div class="dg">
        <div><label class="f">Dates</label>
          <div class="seg" role="group" aria-label="Dates">
            <button type="button" [class.on]="mode() === 'month'" (click)="setMode('month')">Every month</button>
            <button type="button" [class.on]="mode() === 'dates'" (click)="setMode('dates')">Pick dates</button>
          </div></div>
        @if (mode() === 'month') {
          <div><label class="f" for="dup-from">From</label><input id="dup-from" class="inp" type="date" name="dupFrom" [ngModel]="from()" (ngModelChange)="from.set($event); preview()" /></div>
          <div><label class="f" for="dup-to">To</label><input id="dup-to" class="inp" type="date" [ngModel]="to()" (ngModelChange)="to.set($event); preview()" /></div>
          <div><label class="f" for="dup-day">Day of month</label>
            <select id="dup-day" class="inp" [ngModel]="day()" (ngModelChange)="day.set(+$event); preview()">
              @for (d of days; track d) { <option [ngValue]="d">{{ d === 31 ? '31 (last day)' : d }}</option> }
            </select></div>
        } @else {
          <div class="pick"><label class="f" for="dup-add">Add a date</label>
            <div class="row"><input id="dup-add" class="inp" type="date" name="dupFrom" #addBox (keydown.enter)="addDate(addBox.value); addBox.value = ''" />
              <button type="button" class="btn sm" (click)="addDate(addBox.value); addBox.value = ''">Add</button></div>
            <div class="chips">@for (d of dates(); track d) { <span class="chip">{{ dmy(d) }} <button type="button" class="xb" (click)="removeDate(d)" [attr.aria-label]="'Remove ' + dmy(d)">✕</button></span> }</div>
          </div>
        }
        <label class="ck"><input type="checkbox" [ngModel]="addMonth()" (ngModelChange)="addMonth.set($event); preview()" /> Add the month to the narration</label>
      </div>
      @if (p(); as v) {
        <div class="ph">Preview · {{ v.count }} {{ v.count === 1 ? 'voucher' : 'vouchers' }} · {{ money(v.total) }}</div>
        <div class="pt">
          <table>
            <thead><tr><th>Date</th><th>Number</th><th>Lines</th><th class="r">Amount</th><th>Check</th></tr></thead>
            <tbody>
              @for (r of v.rows; track r.date; let i = $index) {
                <tr [class.skip]="!r.ok"><td>{{ dmy(r.date) }}</td><td class="mono">@if (r.ok) { {{ i === 0 ? 'next ' : '' }}{{ r.number }} } @else { — }</td>
                  <td>{{ v.linesText }}@if (r.narration) { <small class="muted"> · {{ r.narration }}</small> }</td><td class="r amt">{{ money(v.amount) }}</td>
                  <td>@if (r.ok) { <span class="ok">✓</span> } @else { <span class="bad">{{ r.problem }}</span> }</td></tr>
              }
            </tbody>
          </table>
        </div>
        @if (v.billWise.length) { <p class="note">{{ v.billWise.join(', ') }} {{ v.billWise.length === 1 ? 'is' : 'are' }} bill-wise: each copy goes to {{ v.billWise.length === 1 ? 'it' : 'them' }} On account (bills are not copied).</p> }
      } @else if (problem()) { <p class="bad pm">{{ problem() }}</p> }
      <div class="ask-b">
        <button type="button" class="link sm mk" (click)="makeRecurring()">Make it recurring instead ›</button>
        <button type="button" class="btn" (click)="closed.emit()">Cancel</button>
        <button type="button" class="btn navy" (click)="create()" [disabled]="busy() || !p()?.count">Create {{ p()?.count ?? 0 }} {{ p()?.count === 1 ? 'voucher' : 'vouchers' }}</button>
      </div>
    </div>`,
  styleUrls: ['../finance-shell-component/finance-page.scss'],
  styles: [`
    .ask-bg { position: fixed; inset: 0; background: rgba(15, 27, 61, .35); z-index: 60; }
    .ask { position: fixed; z-index: 61; left: 50%; top: 8vh; transform: translateX(-50%); width: min(860px, calc(100vw - 24px)); max-height: 84vh; overflow: auto;
      background: var(--fin-surface); border-radius: 12px; box-shadow: 0 12px 40px rgba(15, 27, 61, .25); padding: 16px 18px; }
    .dh { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; h3 { margin: 0; font-size: 15px; color: var(--fin-ink); } }
    .dg { display: grid; grid-template-columns: auto 1fr 1fr 150px; gap: 10px 14px; align-items: end; margin: 12px 0 8px; .ck { grid-column: 1 / -1; } }
    .seg { display: inline-flex; border: 1px solid var(--fin-line-strong); border-radius: 8px; overflow: hidden;
      button { border: 0; background: var(--fin-surface); padding: 7px 12px; font-size: 12.5px; cursor: pointer; color: var(--fin-pri-ink); }
      button.on { background: var(--fin-pri); color: var(--fin-on-pri); } }
    .pick { grid-column: span 3; .row { display: flex; gap: 6px; } .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; } }
    .chip { display: inline-flex; gap: 4px; align-items: center; border: 1px solid var(--fin-line); border-radius: 14px; padding: 2px 4px 2px 10px; font-size: 12px; }
    .xb { border: 0; background: none; color: var(--fin-subtle); cursor: pointer; }
    .ck { display: flex; gap: 6px; align-items: center; font-size: 12.5px; }
    .ph { font-weight: 600; color: var(--fin-ink); font-size: 13px; margin: 6px 0; }
    .pt { overflow-x: auto; border: 1px solid var(--fin-line); border-radius: 8px;
      table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
      th, td { padding: 6px 8px; border-bottom: 1px solid var(--fin-line-2); text-align: left; white-space: nowrap; }
      td:nth-child(3) { white-space: normal; }
      th { background: var(--fin-surface-2); color: var(--fin-muted); font-weight: 600; }
      .r { text-align: right; } tr.skip td { color: var(--fin-subtle); } }
    .ok { color: var(--fin-success-ink); font-weight: 700; } .bad { color: var(--fin-danger-ink); } .pm { margin: 10px 0; }
    .note { font-size: 12px; color: var(--fin-muted); margin: 8px 0 0; }
    .ask-b { display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px; flex-wrap: wrap; .mk { margin-right: auto; } }
    .mono { font-family: ui-monospace, Consolas, monospace; }
    @media (max-width: 600px) { .dg { grid-template-columns: 1fr 1fr; .pick { grid-column: 1 / -1; } } .ask { top: 2vh; max-height: 96vh; } }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceDuplicateDialogComponent implements OnInit {
  private api = inject(FinanceService);
  private toasts = inject(ToastService);
  private router = inject(Router);
  private host = inject(ElementRef<HTMLElement>);

  /** The voucher copied, and the date it is on (the copies start the month after it). */
  @Input({ required: true }) voucherId = 0;
  @Input() voucherDate: string | null = null;
  @Output() closed = new EventEmitter<void>();
  /** The batch was made: its voucher numbers. */
  @Output() done = new EventEmitter<string[]>();

  readonly money = money;
  readonly dmy = dmy;
  readonly days = Array.from({ length: 31 }, (_, i) => i + 1);
  readonly mode = signal<'month' | 'dates'>('month');
  readonly from = signal('');
  readonly to = signal('');
  readonly day = signal(1);
  readonly dates = signal<string[]>([]);
  readonly addMonth = signal(false);
  readonly p = signal<DuplicatePreviewDto | null>(null);
  readonly problem = signal('');
  readonly busy = signal(false);
  private asked = 0;

  ngOnInit(): void {
    // the next three months on the voucher's day
    const base = this.voucherDate ? new Date(ymd(this.voucherDate) + 'T00:00:00') : new Date();
    const first = new Date(base.getFullYear(), base.getMonth() + 1, 1);
    const last = new Date(base.getFullYear(), base.getMonth() + 4, 0);   // the last day of the third month
    this.day.set(base.getDate());
    this.from.set(ymd(first));
    this.to.set(ymd(last));
    this.preview();
    setTimeout(() => (this.host.nativeElement.querySelector('[name="dupFrom"]') as HTMLElement | null)?.focus());
  }

  private request(): DuplicateRequestDto {
    return this.mode() === 'month'
      ? { voucherId: this.voucherId, mode: 'month', from: this.from() || null, to: this.to() || null, day: this.day(), addMonth: this.addMonth() }
      : { voucherId: this.voucherId, mode: 'dates', dates: this.dates(), addMonth: this.addMonth() };
  }

  setMode(m: 'month' | 'dates'): void { this.mode.set(m); this.preview(); }
  addDate(d: string): void { if (d && !this.dates().includes(d)) { this.dates.set([...this.dates(), d].sort()); this.preview(); } }
  removeDate(d: string): void { this.dates.set(this.dates().filter(x => x !== d)); this.preview(); }

  preview(): void {
    const n = ++this.asked;
    this.api.duplicatePreview(this.request()).subscribe({
      next: r => {
        if (n !== this.asked) return;
        this.p.set(r.success && r.data ? r.data : null);
        this.problem.set(r.success ? '' : r.message || 'Could not make the preview.');
      },
      error: () => { if (n === this.asked) { this.p.set(null); this.problem.set('Could not make the preview.'); } },
    });
  }

  create(): void {
    if (this.busy() || !this.p()?.count) return;
    this.busy.set(true);
    this.api.duplicate(this.request()).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success || !r.data) { this.toasts.flash(r.message || 'Not made.', 'error'); this.preview(); return; }
        this.toasts.flash(r.message || `${r.data.count} vouchers made.`);
        this.done.emit(r.data.voucherNos);
      },
      error: e => { this.busy.set(false); this.toasts.flash(e?.error?.message || 'Not made.', 'error'); },
    });
  }

  makeRecurring(): void { this.router.navigate(['/finance/vouchers/recurring'], { queryParams: { from: this.voucherId } }); }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.closed.emit(); }
    else if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'a') { e.preventDefault(); this.create(); }
  }
}
