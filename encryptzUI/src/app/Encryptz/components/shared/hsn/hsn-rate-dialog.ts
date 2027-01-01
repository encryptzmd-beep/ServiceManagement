import { ChangeDetectionStrategy, Component, ElementRef, HostListener, OnInit, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HsnRateAdd } from '../../../Models/HsnModels';
import { GST_RATES, rateProblem, splitText, todayIso } from './hsn-rules';

/**
 * Add a rate change (approved mock docs/mockups/hsn-sac.html, screen 3). Used by the platform console
 * (source required, "Verified" tick) and by a tenant's own list. Ctrl+A saves, Esc cancels.
 */
@Component({
  selector: 'app-hsn-rate-dialog',
  standalone: true,
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
  <div class="ov" (click)="cancel.emit()">
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="hrd-t" (click)="$event.stopPropagation()">
      <h3 id="hrd-t">Add a rate change · <span class="code">{{ code() }}</span>&nbsp;<span class="ds">{{ description() }}</span></h3>
      <p class="muted">The new rate starts on its date; the rate with the same condition before it ends the day before. A saved voucher keeps the rate of its own date.</p>
      <div class="g">
        <div><label for="hrd-from">Starts on <span class="req">*</span></label>
          <input id="hrd-from" name="fromDate" class="inp" type="date" [ngModel]="f().fromDate" (ngModelChange)="patch({ fromDate: $event })" /></div>
        <div><label for="hrd-cond">When it applies <span class="req">*</span></label>
          <select id="hrd-cond" class="inp" [ngModel]="f().condType" (ngModelChange)="patch({ condType: +$event })">
            <option [ngValue]="0">Always</option><option [ngValue]="1">Sale value up to</option>
            <option [ngValue]="2">Sale value above</option><option [ngValue]="3">Description contains</option>
          </select></div>
        @if (f().condType === 1 || f().condType === 2) {
          <div><label for="hrd-cv">Sale value (₹ per unit) <span class="req">*</span></label>
            <input id="hrd-cv" class="inp num" type="number" min="0" step="any" [ngModel]="f().condValue" (ngModelChange)="patch({ condValue: num($event) })" /></div>
        }
        @if (f().condType === 3) {
          <div class="full"><label for="hrd-ct">Description contains <span class="req">*</span></label>
            <input id="hrd-ct" class="inp" maxlength="300" [ngModel]="f().condText" (ngModelChange)="patch({ condText: $event })" /></div>
        }
        <div><label for="hrd-rate">GST rate (IGST) % <span class="req">*</span></label>
          <select id="hrd-rate" name="gstRate" class="inp" [ngModel]="f().gstRate" (ngModelChange)="patch({ gstRate: $event == null ? null : +$event })">
            <option [ngValue]="null">Choose…</option>
            @for (r of rates; track r) { <option [ngValue]="r">{{ r }}%</option> }
          </select>
          <div class="hint">@if (f().gstRate != null) { CGST + SGST {{ split(f().gstRate) }} } @else { 0, 0.1, 0.25, 1.5, 3, 5, 6, 12, 18, 28, 40 }</div></div>
        <div><label for="hrd-cess">Cess</label>
          <select id="hrd-cess" class="inp" [ngModel]="f().cessType" (ngModelChange)="patch({ cessType: +$event })">
            <option [ngValue]="0">None</option><option [ngValue]="1">% of value</option><option [ngValue]="2">₹ per unit</option><option [ngValue]="3">% + ₹ per unit</option>
          </select></div>
        @if (f().cessType === 1 || f().cessType === 3) {
          <div><label for="hrd-cp">Cess %</label><input id="hrd-cp" class="inp num" type="number" min="0" step="any" [ngModel]="f().cessPercent" (ngModelChange)="patch({ cessPercent: num($event) })" /></div>
        }
        @if (f().cessType === 2 || f().cessType === 3) {
          <div><label for="hrd-cu">Cess ₹ per unit</label><input id="hrd-cu" class="inp num" type="number" min="0" step="any" [ngModel]="f().cessPerUnit" (ngModelChange)="patch({ cessPerUnit: num($event) })" /></div>
        }
        <div class="full"><label for="hrd-src">Notification / source @if (sourceRequired()) { <span class="req">*</span> }</label>
          <input id="hrd-src" name="source" class="inp" maxlength="200" placeholder="e.g. 9/2025-CT(Rate), 17-09-2025" [ngModel]="f().source" (ngModelChange)="patch({ source: $event })" /></div>
        <div class="full"><label for="hrd-note">Note</label>
          <input id="hrd-note" class="inp" maxlength="300" [ngModel]="f().note" (ngModelChange)="patch({ note: $event })" /></div>
      </div>
      @if (allowVerified()) {
        <label class="ck"><input type="checkbox" [ngModel]="f().isVerified" (ngModelChange)="patch({ isVerified: $event })" />
          <span><b>Verified</b>: I checked this rate against the notification. Leave unticked if it still needs checking.</span></label>
      }
      @if (error() || problem()) { <div class="err" role="alert">{{ error() || problem() }}</div> }
      <div class="acts">
        <button type="button" class="btn" (click)="cancel.emit()">Cancel</button>
        <button type="button" class="btn pri" [disabled]="busy()" (click)="submit()">Save rate change <small>Ctrl+A</small></button>
      </div>
    </div>
  </div>`,
  styles: [`
    .ov { position: fixed; inset: 0; background: rgba(15,27,61,.45); z-index: 1000; display: grid; place-items: center; padding: 12px; }
    .dlg { background: #fff; border-radius: 12px; width: 620px; max-width: 100%; max-height: calc(100vh - 24px); overflow-y: auto; padding: 18px 20px; box-shadow: 0 10px 40px rgba(15,27,61,.25); }
    h3 { margin: 0 0 4px; font-size: 15px; color: #0f2d4a; } .ds { font-weight: 400; color: #33425c; }
    .code { font: 700 13px Consolas, monospace; color: #1b4a7a; }
    .muted { color: #5a6578; font-size: 12.5px; margin: 0 0 12px; }
    .g { display: grid; grid-template-columns: 1fr 1fr; gap: 12px 16px; } .full { grid-column: 1 / -1; }
    label { display: block; font-weight: 600; font-size: 12.5px; color: #33425c; margin-bottom: 5px; } .req { color: #d42b2b; }
    .inp { border: 1px solid #cfd8e3; border-radius: 8px; padding: 7px 10px; width: 100%; min-height: 38px; font: inherit; background: #fff; box-sizing: border-box; }
    .inp:focus { border-color: #1b4a7a; box-shadow: 0 0 0 2px #d3e0ee; outline: none; } .num { text-align: right; }
    .hint { font-size: 11.5px; color: #8a96a8; margin-top: 4px; }
    .ck { display: flex; gap: 8px; align-items: flex-start; margin-top: 14px; font-weight: 400; font-size: 12.5px; }
    .err { color: #d42b2b; font-size: 12.5px; margin-top: 10px; }
    .acts { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; }
    .btn { border: 1px solid #cfd8e3; background: #fff; border-radius: 8px; padding: 8px 14px; font: inherit; font-weight: 600; color: #1b4a7a; cursor: pointer; }
    .btn.pri { background: #1b4a7a; border-color: #1b4a7a; color: #fff; } .btn:disabled { opacity: .5; } .btn small { opacity: .7; font-weight: 400; }
    @media (max-width: 600px) { .g { grid-template-columns: 1fr; } }
  `],
})
export class HsnRateDialogComponent implements OnInit {
  private host = inject(ElementRef<HTMLElement>);
  readonly hsnSacId = input.required<number>();
  readonly code = input('');
  readonly description = input('');
  readonly sourceRequired = input(false);
  readonly allowVerified = input(false);
  readonly busy = input(false);
  /** The API's refusal, shown in the dialog. */
  readonly error = input('');
  readonly save = output<HsnRateAdd>();
  readonly cancel = output<void>();

  readonly rates = GST_RATES;
  readonly split = splitText;
  readonly f = signal<HsnRateAdd>({ hsnSacId: 0, fromDate: todayIso(), condType: 0, condValue: null, condText: null, gstRate: null,
    cessType: 0, cessPercent: null, cessPerUnit: null, source: null, note: null, isVerified: false });
  readonly problem = signal('');

  ngOnInit(): void {
    this.f.update(f => ({ ...f, hsnSacId: this.hsnSacId() }));
    setTimeout(() => (this.host.nativeElement.querySelector('[name="fromDate"]') as HTMLElement | null)?.focus());
  }

  num(v: unknown): number | null { const n = v === '' || v == null ? null : Number(v); return n != null && isFinite(n) ? n : null; }
  patch(c: Partial<HsnRateAdd>): void { this.f.update(f => ({ ...f, ...c })); this.problem.set(''); }

  submit(): void {
    if (this.busy()) return;
    const p = rateProblem(this.f(), this.sourceRequired());
    if (p) { this.problem.set(p); return; }
    this.save.emit(this.f());
  }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.cancel.emit(); }
    else if (e.ctrlKey && (e.key === 'a' || e.key === 'A')) { e.preventDefault(); e.stopPropagation(); this.submit(); }
  }
}
