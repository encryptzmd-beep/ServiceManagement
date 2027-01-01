import { SerialCounts, SerialMove, SerialRow } from '../../Models/SerialTrackingModels';

/** Serial Tracking (page 46, approved mock docs/mockups/finance-serial-tracking.html). */
export const CARDS: { id: number; name: string; note: string; count: (c: SerialCounts) => number }[] = [
  { id: 1, name: 'In stock', note: 'pieces', count: c => c.inStock }, { id: 2, name: 'With customers', note: 'pieces', count: c => c.withCustomers },
  { id: 3, name: 'Warranty ends in 30 days', note: 'pieces', count: c => c.ending }, { id: 4, name: 'Warranty over', note: 'pieces', count: c => c.ended },
  { id: 5, name: 'Other', note: 'job worker, supplier, branch, used', count: c => c.other },
];
/** How many pieces the card (0 = all) has. */
export function cardCount(c: SerialCounts, card: number): number { return card ? CARDS.find(x => x.id === card)!.count(c) : c.pieces; }

const STATES = ['', 'In stock', 'With customer', 'At job worker', 'Back to supplier', 'To another branch', 'Used', 'Not found', 'Lost at job worker'];
export function stateText(state: number): string { return STATES[state] ?? ''; }
export const piecesText = (n: number): string => `${n.toLocaleString('en-IN')} serial ${n === 1 ? 'number' : 'numbers'}`;

/** What is left of the warranty; the last day still counts. */
export function warrantyLeft(days: number | null): string {
  if (days === null) return '';
  if (days === 0) return 'ends today';
  const n = Math.abs(days), t = `${n} ${n === 1 ? 'day' : 'days'}`;
  return days < 0 ? `ended ${t} ago` : `${t} left`;
}
export function warrantyClass(days: number | null): string { return days === null ? '' : days < 0 ? 'expired' : days <= 30 ? 'soon' : ''; }

export function serialKey(r: { itemId: number; serialNo: string }): string { return `${r.itemId}|${r.serialNo}`; }
/** What Enter in the find box opens: the piece with exactly that number, or the only one found. */
export function scanned(rows: SerialRow[], total: number, find: string): SerialRow | null {
  const f = find.trim().toLowerCase();
  if (!f) return null;
  const same = rows.filter(r => r.serialNo.toLowerCase() === f);
  return same.length === 1 ? same[0] : !same.length && total === 1 ? rows[0] ?? null : null;
}
export function moveText(m: SerialMove): 'In' | 'Out' | 'Moved' { return m.direction > 0 ? 'In' : m.direction < 0 ? 'Out' : 'Moved'; }
/** "Now with ABC Hospital", "In stock, Back store". */
export function nowText(r: SerialRow): string {
  switch (r.state) {
    case 1: return `In stock, ${r.whereName ?? ''}`;
    case 2: return `Now with ${r.whereName ?? 'a customer'}`;
    default: return stateText(r.state) + (r.whereName ? `: ${r.whereName}` : '');
  }
}
