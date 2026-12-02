import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, input, model, signal, viewChildren } from '@angular/core';

/** Several serial numbers of one unit (e.g. an AC's indoor and outdoor unit) are kept in one field, joined with this. */
export const SERIAL_SEPARATOR = ' / ';
/** The serial number columns and parameters are NVARCHAR(100): all serials of a unit together must fit. */
export const SERIALS_MAX_LENGTH = 100;

/** The serials of a field, trimmed, empty ones left out. */
export function splitSerials(value: string | null | undefined): string[] {
  return (value ?? '').split('/').map(s => s.trim()).filter(Boolean);
}

/** The serials as the one value that is saved. */
export function joinSerials(serials: readonly string[]): string {
  return serials.map(s => s.trim()).filter(Boolean).join(SERIAL_SEPARATOR);
}

/** Why the serials cannot be saved, or null. */
export function serialsProblem(value: string | null | undefined, max = SERIALS_MAX_LENGTH): string | null {
  return joinSerials(splitSerials(value)).length > max
    ? `The serial numbers are too long together (up to ${max} characters)`
    : null;
}

/**
 * The serial number(s) of one item: a box per serial and "Add serial" for another. The value is
 * all of them joined with " / ", so it is saved, printed and searched like a single serial.
 */
@Component({
  selector: 'app-serial-numbers',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="sn" [class.compact]="compact()">
      @for (s of rows(); track $index; let i = $index) {
        <div class="sn-row">
          <input #box type="text" class="sn-input" autocomplete="off" spellcheck="false"
            [class.dup]="isDup(s)" [attr.id]="i === 0 ? inputId() : null"
            [attr.aria-label]="rows().length > 1 ? label() + ' ' + (i + 1) : label()"
            [placeholder]="i === 0 ? placeholder() : 'Another serial number'"
            [value]="s" [disabled]="disabled()"
            (input)="change(i, $any($event.target).value)" (keydown.enter)="$event.preventDefault(); add()" />
          @if (rows().length > 1 && !disabled()) {
            <button type="button" class="sn-remove" (click)="remove(i)" [attr.aria-label]="'Remove serial ' + (i + 1)">
              <span class="material-icons" aria-hidden="true">close</span>
            </button>
          }
        </div>
      }
      @if (!disabled()) {
        <button type="button" class="sn-add" (click)="add()">
          <span class="material-icons" aria-hidden="true">add</span>Add serial
        </button>
      }
      @if (problem(); as p) { <span class="sn-error" role="alert">{{ p }}</span> }
    </div>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .sn { display: flex; flex-direction: column; align-items: stretch; gap: 6px; }
    .sn-row { display: flex; align-items: center; gap: 6px; }
    .sn-input {
      flex: 1; min-width: 0; min-height: 38px; padding: 8px 10px;
      border: 1px solid #d8e0ea; border-radius: 8px; background: #fff; color: #1a2332;
      font: inherit; font-size: 13.5px;
      &:focus { outline: none; border-color: #4a7ab5; box-shadow: 0 0 0 3px rgba(74, 122, 181, 0.12); }
      &.dup { border-color: #d42b2b; background: #fdf1f1; }
      &:disabled { background: #f5f7fa; color: #64748b; }
    }
    .compact .sn-input { min-height: 34px; padding: 6px 9px; }
    .sn-remove {
      width: 32px; height: 32px; flex-shrink: 0; display: inline-flex; align-items: center; justify-content: center;
      border: none; border-radius: 6px; background: none; color: #64748b; cursor: pointer;
      .material-icons { font-size: 18px; }
      &:hover { background: #f1f5f9; color: #b42318; }
    }
    .sn-add {
      align-self: flex-start; display: inline-flex; align-items: center; gap: 2px; padding: 2px 4px;
      border: none; border-radius: 4px; background: none; color: #1B4A7A;
      font: inherit; font-size: 12px; font-weight: 600; cursor: pointer;
      .material-icons { font-size: 16px; }
      &:hover { background: #e8eef5; }
    }
    .sn-error { font-size: 12px; color: #d42b2b; }
  `],
})
export class SerialNumbersComponent {
  /** All serials joined with " / " (what is saved). */
  readonly value = model<string>('');
  readonly placeholder = input('Serial number');
  readonly label = input('Serial number');
  /** The id of the first box, for a <label for>. */
  readonly inputId = input<string | null>(null);
  /** A serial entered elsewhere too: its box is marked. */
  readonly duplicate = input<string | null>(null);
  readonly disabled = input(false);
  readonly compact = input(false);
  readonly maxLength = input(SERIALS_MAX_LENGTH);

  /** The boxes as typed (an empty one stays while it is being filled). */
  readonly rows = signal<string[]>(['']);
  readonly problem = computed(() => serialsProblem(joinSerials(this.rows()), this.maxLength()));
  private readonly boxes = viewChildren<ElementRef<HTMLInputElement>>('box');
  private focusLast = false;

  constructor() {
    // a value set from outside (a loaded record, a cleared form) replaces the boxes
    effect(() => {
      const value = this.value() ?? '';
      const current = this.rows();
      if (joinSerials(splitSerials(value)) === joinSerials(current)) return;
      const list = splitSerials(value);
      this.rows.set(list.length ? list : ['']);
    });
    effect(() => {
      const boxes = this.boxes();
      if (!this.focusLast || !boxes.length) return;
      this.focusLast = false;
      boxes[boxes.length - 1].nativeElement.focus();
    });
  }

  isDup(serial: string): boolean {
    const dup = (this.duplicate() ?? '').trim().toUpperCase();
    return !!dup && serial.trim().toUpperCase() === dup;
  }

  change(index: number, text: string): void {
    // "/" separates the serials, so it cannot be part of one
    const clean = text.replace(/\//g, '-');
    this.rows.update(list => list.map((s, i) => (i === index ? clean : s)));
    this.publish();
  }

  add(): void {
    if (this.disabled()) return;
    if (this.rows().some(s => !s.trim())) {
      // an empty box is there already: go to it
      const i = this.rows().findIndex(s => !s.trim());
      this.boxes()[i]?.nativeElement.focus();
      return;
    }
    this.focusLast = true;
    this.rows.update(list => [...list, '']);
  }

  remove(index: number): void {
    this.rows.update(list => {
      const next = list.filter((_, i) => i !== index);
      return next.length ? next : [''];
    });
    this.publish();
  }

  private publish(): void {
    this.value.set(joinSerials(this.rows()));
  }
}
