import { ChangeDetectionStrategy, Component, ElementRef, HostListener, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { GstFiledStatus } from '../../Models/GstFiledModels';
import { FinanceService } from '../../Services/finance-service';
import { ToastService } from '../../Services/toast-service';
import { isoDate } from '../finance-audit-trail-component/finance-audit-trail-component';
import { figuresText, markProblem, returnName } from './gst-filed-rules';
import { periodName } from './gstr1-rules';

/** The box that marks a GSTR-1 or GSTR-3B as filed (page 53): on Filed Returns, GSTR-1 and GSTR-3B. It shows what the return holds now. */
@Component({
  selector: 'app-gst-mark-filed',
  standalone: true,
  template: `
    <div class="ov" (click)="closed.emit()"><div class="card mf" role="dialog" aria-modal="true" [attr.aria-label]="title()" (click)="$event.stopPropagation()">
      <h3>{{ title() }}</h3>
      @if (status(); as s) { <p>{{ gstin() }}{{ branches() ? ' · ' + branches() : '' }}. {{ figures() }}</p> } @else { <p>{{ error() || 'Reading the return…' }}</p> }
      <div class="f2"><label>Filed on<input class="inp" type="date" name="filedOn" [value]="filedOn()" [max]="today" (input)="filedOn.set($any($event.target).value)" /></label>
        <label>ARN (optional)<input class="inp" type="text" name="arn" maxlength="15" autocomplete="off" [value]="arn()" (input)="arn.set($any($event.target).value)" /></label></div>
      <label class="nt">Note (optional)<input class="inp" type="text" name="filedNote" maxlength="200" [value]="note()" (input)="note.set($any($event.target).value)" /></label>
      @if (status()?.now?.musts; as n) { <div class="note">Checks still has {{ n }} thing{{ n === 1 ? '' : 's' }} to correct. It can be marked all the same, if this is what you filed.</div> }
      <p>The figures of today are kept as filed. A document of the period that is added, changed or cancelled later is listed under Changes after filing, and the person is asked before saving. Nothing is sent to the portal.</p>
      @if (status() && error()) { <div class="hint e" role="alert">{{ error() }}</div> }
      <div class="act"><button type="button" class="btn navy" [disabled]="busy() || !status()" (click)="save()">Mark filed</button><button type="button" class="btn" (click)="closed.emit()">Cancel</button></div>
    </div></div>`,
  styleUrls: ['../finance-shell-component/finance-page.scss', './gst-filed-shared.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GstMarkFiledComponent implements OnInit {
  private api = inject(FinanceService);
  private toasts = inject(ToastService);
  private host = inject(ElementRef<HTMLElement>);

  readonly gstin = input.required<string>();
  readonly ym = input.required<number>();
  readonly quarter = input(false);
  readonly type = input.required<number>();
  readonly branches = input('');
  readonly done = output<void>();
  readonly closed = output<void>();

  readonly today = isoDate(new Date());
  readonly status = signal<GstFiledStatus | null>(null);
  readonly filedOn = signal(this.today);
  readonly arn = signal('');
  readonly note = signal('');
  readonly error = signal('');
  readonly busy = signal(false);
  readonly title = computed(() => `${returnName(this.type())} of ${periodName(this.ym(), this.quarter())} is filed`);
  readonly figures = computed(() => { const n = this.status()?.now, t = n ? figuresText(this.type(), n) : ''; return t ? `${t[0].toUpperCase()}${t.slice(1)}.` : ''; });

  ngOnInit(): void {
    setTimeout(() => (this.host.nativeElement.querySelector('input[name=filedOn]') as HTMLInputElement | null)?.focus());
    this.api.gstFiledStatus({ gstin: this.gstin(), ym: this.ym(), quarter: this.quarter(), type: this.type(), figures: true }).subscribe({
      next: r => { if (r.success && r.data) this.status.set(r.data); else this.error.set(r.message || 'Could not read the return.'); },
      error: () => this.error.set('Could not read the return.'),
    });
  }

  save(): void {
    const s = this.status();
    if (!s || this.busy()) return;
    const wrong = markProblem(this.filedOn(), this.arn(), s.to, this.today);
    this.error.set(wrong);
    if (wrong) return;
    this.busy.set(true);
    this.api.markGstFiled({ gstin: this.gstin(), returnType: this.type(), ym: this.ym(), quarter: this.quarter(), filedOn: this.filedOn(), arn: this.arn().trim(), note: this.note().trim() }).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { this.error.set(r.message || 'Could not save.'); return; }
        this.toasts.flash(r.message || 'Marked as filed.', 'success');
        this.done.emit();
      },
      error: () => { this.busy.set(false); this.error.set('Could not save. Please try again.'); },
    });
  }

  @HostListener('keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.closed.emit(); }
    else if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') { e.preventDefault(); e.stopPropagation(); this.save(); }
  }
}
