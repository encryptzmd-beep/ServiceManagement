/** A voucher line as far as its item's defaults go. */
export interface PickedLine { itemId: number; rate: number; unitId: number | null; }

/**
 * What each line held when its item was picked. The item's purchase unit and rate arrive later from the
 * server; they fill only what the user has not changed in between, and only while the line still has that item.
 * A typed 0 looks like a blank rate, so the rate box says when it is typed (rateTyped).
 */
export class PickedLines {
  private readonly at = new WeakMap<object, { itemId: number; rate: number; unitId: number | null; rateTyped: boolean }>();

  /** Call when an item is picked on the line, before its defaults are asked for. */
  mark(l: PickedLine): void {
    this.at.set(l, { itemId: l.itemId, rate: +l.rate || 0, unitId: l.unitId, rateTyped: false });
  }

  /** The rate box of the line was typed in. */
  rateTyped(l: PickedLine): void {
    const m = this.at.get(l);
    if (m) m.rateTyped = true;
  }

  /** Which defaults the line may still take for this item: once asked, the mark is used up. */
  take(l: PickedLine | null | undefined, itemId: number): { unit: boolean; rate: boolean } {
    const m = l ? this.at.get(l) : undefined;
    if (!l || !m || m.itemId !== itemId || l.itemId !== itemId) return { unit: false, rate: false };
    this.at.delete(l);
    return { unit: l.unitId === m.unitId, rate: !m.rateTyped && (+l.rate || 0) === m.rate && !+l.rate };
  }
}
