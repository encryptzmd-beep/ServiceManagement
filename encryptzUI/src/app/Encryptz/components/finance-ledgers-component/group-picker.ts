import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, output, signal } from '@angular/core';
import { GroupNode } from './finance-masters';

/**
 * A group box you type in: any part of the group's path finds it (e.g. "credi" → Sundry Creditors and its
 * sub-groups); ↑ ↓ move, Enter picks, Esc closes. With allLabel it also offers "all groups" (value null).
 * The same look as the group search of the ledger form (mock docs/mockups/finance-groups-ledgers.html, step 2b).
 */
@Component({
  selector: 'app-group-picker',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="gp">
      <span class="material-icons ic" aria-hidden="true">filter_list</span>
      <input class="inp" autocomplete="off" role="combobox" aria-autocomplete="list" [attr.aria-label]="label()" [attr.aria-expanded]="open()"
             [placeholder]="placeholder()" [title]="path()" [value]="open() ? text() : current()"
             (focus)="onFocus($event)" (input)="typed($any($event.target).value)" (keydown)="key($event)" (blur)="close()" />
      @if (value() != null && allLabel() && !open()) {
        <button type="button" class="clr" aria-label="All groups" (mousedown)="$event.preventDefault(); choose(null)">×</button>
      }
      @if (open()) {
        <div class="gp-list" role="listbox">
          @for (o of options(); track o.id; let i = $index) {
            <div class="gp-opt" role="option" [class.on]="i === cursor()" [class.all]="o.id == null" [attr.aria-selected]="i === cursor()"
                 (mousedown)="$event.preventDefault(); choose(o.id)">
              @if (o.node; as n) {
                <span class="muted">{{ n.path.slice(0, n.path.length - n.group.name.length) }}</span><b>{{ n.group.name }}</b>
              } @else { <b>{{ allLabel() }}</b> }
            </div>
          } @empty { <div class="gp-none">No group matches.</div> }
          <div class="gp-help"><kbd>↑</kbd> <kbd>↓</kbd> move · <kbd>Enter</kbd> choose · <kbd>Esc</kbd> close</div>
        </div>
      }
    </div>
  `,
  styles: [`
    :host { display: inline-block; }
    .gp { position: relative; }
    .ic { position: absolute; left: 9px; top: 50%; transform: translateY(-50%); font-size: 17px; color: var(--fin-subtle); pointer-events: none; }
    .inp { border: 1px solid var(--fin-line); border-radius: 8px; padding: 7px 26px 7px 32px; width: 100%; background: var(--fin-surface); color: var(--fin-ink); min-height: 38px; font: inherit; font-size: 13px; box-sizing: border-box; }
    .inp:focus { border-color: var(--fin-pri); box-shadow: 0 0 0 2px var(--fin-tint-2); outline: none; }
    .inp::placeholder { color: var(--fin-subtle); }
    .clr { position: absolute; right: 6px; top: 50%; transform: translateY(-50%); border: 0; background: none; color: var(--fin-subtle); font-size: 16px; cursor: pointer; line-height: 1; }
    .clr:hover { color: var(--fin-danger-ink); }
    .gp-list { position: absolute; left: 0; min-width: 100%; width: max-content; max-width: min(460px, 92vw); top: calc(100% + 4px); z-index: 40; max-height: 320px; overflow: auto;
      background: var(--fin-surface); border: 1px solid var(--fin-line); border-radius: 8px; box-shadow: 0 6px 16px rgba(15, 45, 74, .12); }
    .gp-opt { display: flex; align-items: center; gap: 4px; padding: 8px 12px; cursor: pointer; font-size: 13px; white-space: nowrap; }
    .gp-opt .muted { color: var(--fin-subtle); overflow: hidden; text-overflow: ellipsis; min-width: 0; }
    .gp-opt:hover, .gp-opt.on { background: var(--fin-tint); }
    .gp-opt.all { border-bottom: 1px solid var(--fin-line-2); }
    .gp-none { padding: 10px 12px; color: var(--fin-subtle); font-size: 12.5px; }
    .gp-help { padding: 6px 12px; font-size: 11.5px; color: var(--fin-muted); border-top: 1px solid var(--fin-line-2); position: sticky; bottom: 0; background: var(--fin-surface); }
    kbd { font: 500 10.5px Consolas, monospace; border: 1px solid var(--fin-line-strong); border-bottom-width: 2px; border-radius: 4px; padding: 0 4px; color: var(--fin-muted); background: var(--fin-surface); }
  `],
})
export class GroupPickerComponent {
  private host = inject(ElementRef<HTMLElement>);

  readonly nodes = input.required<GroupNode[]>();
  readonly value = input<number | null>(null);
  /** When set, the first option is this (value null), e.g. "All groups". */
  readonly allLabel = input('');
  readonly placeholder = input('Type to search groups');
  readonly label = input('Group');
  readonly picked = output<number | null>();

  readonly open = signal(false);
  readonly text = signal('');
  readonly cursor = signal(0);

  readonly current = computed(() => {
    const id = this.value();
    if (id == null) return this.allLabel();
    return this.nodes().find(n => n.group.groupId === id)?.group.name ?? '';
  });
  readonly path = computed(() => this.nodes().find(n => n.group.groupId === this.value())?.path ?? '');
  readonly options = computed(() => {
    const words = this.text().trim().toLowerCase().split(/\s+/).filter(Boolean);
    const found = words.length
      ? this.nodes().filter(n => { const p = n.path.toLowerCase(); return words.every(w => p.includes(w)); })
      : this.nodes();
    const list: { id: number | null; node: GroupNode | null }[] = found.map(n => ({ id: n.group.groupId, node: n }));
    return this.allLabel() && !words.length ? [{ id: null, node: null }, ...list] : list;
  });

  onFocus(e: FocusEvent): void {
    this.text.set('');
    this.open.set(true);
    this.cursor.set(Math.max(0, this.options().findIndex(o => o.id === this.value())));
    (e.target as HTMLInputElement).select();
  }
  typed(v: string): void { this.text.set(v); this.cursor.set(0); this.open.set(true); }
  close(): void { this.open.set(false); this.text.set(''); }
  choose(id: number | null): void {
    this.close();
    if (id !== this.value()) this.picked.emit(id);
    (this.host.nativeElement.querySelector('input') as HTMLInputElement | null)?.blur();
  }
  key(e: KeyboardEvent): void {
    const list = this.options();
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!this.open()) { this.open.set(true); return; }
      const n = list.length;
      if (n) this.cursor.set((this.cursor() + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
      setTimeout(() => (this.host.nativeElement.querySelector('.gp-opt.on') as HTMLElement | null)?.scrollIntoView({ block: 'nearest' }));
    } else if (e.key === 'Enter' && this.open()) {
      e.preventDefault();
      const o = list[this.cursor()];
      if (o) this.choose(o.id);
    } else if (e.key === 'Escape' && this.open()) {
      e.preventDefault();
      e.stopPropagation();
      this.close();
    }
  }
}
