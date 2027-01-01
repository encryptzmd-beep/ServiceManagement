import { signal } from '@angular/core';

/** A text box with a list under it (floatList): type to find, ↑ ↓ and Enter to choose, Esc to close. */
export class PickBox<T> {
  readonly text = signal('');
  readonly open = signal(false);
  readonly at = signal(0);
  /** none: Enter without a match. typed: each time the text changes (a list that comes from the server). */
  constructor(private list: () => T[], readonly choose: (t: T) => void, private none: (text: string) => void = () => {}, private typed: (text: string) => void = () => {}) {}
  show(): void { if (!this.open()) { this.open.set(true); this.at.set(0); this.typed(this.text()); } }
  type(v: string): void { this.text.set(v); this.open.set(true); this.at.set(0); this.typed(v); }
  reset(): void { this.text.set(''); this.open.set(false); this.at.set(0); }
  /** Not at once: a click on the list comes after the box loses the focus. */
  hide(): void { setTimeout(() => this.open.set(false), 150); }
  pick(t: T | undefined): void { if (t) { this.reset(); this.choose(t); } else if (this.text().trim()) this.none(this.text().trim()); }
  key(e: KeyboardEvent): void {
    const n = this.list().length;
    if (e.key === 'ArrowDown') { e.preventDefault(); if (this.open()) this.at.set(Math.min(Math.max(0, n - 1), this.at() + 1)); else this.show(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); this.at.set(Math.max(0, this.at() - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (this.open()) this.pick(this.list()[this.at()]); }
    else if (e.key === 'Escape' && this.open()) { e.preventDefault(); this.text.set(''); this.open.set(false); }
  }
}
