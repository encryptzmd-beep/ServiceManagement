import { CatalogueFeature, FeatureTierValue } from '../platform-api';

/** Key of one cell of the table: a feature in a tier. */
export function cellKey(featureKey: string, tierId: number): string {
  return `${featureKey}|${tierId}`;
}

/** The stored values of one application as a map (no row = off / 0 = null). */
export function savedMap(values: FeatureTierValue[], moduleId: number): Map<string, number> {
  const m = new Map<string, number>();
  for (const v of values)
    if (v.moduleId === moduleId && v.value !== null) m.set(cellKey(v.featureKey, v.tierId), v.value);
  return m;
}

/** null for "off / 0": a Flag that is off, or a Limit of 0, keeps no row. */
export function normalise(f: Pick<CatalogueFeature, 'valueType'>, value: number | null | undefined): number | null {
  if (value === null || value === undefined || Number.isNaN(value)) return null;
  if (f.valueType === 'Flag') return value === 1 ? 1 : null;
  if (value === -1) return -1;
  const n = Math.max(0, Math.floor(value));
  return n === 0 ? null : n;
}

/** The changed cells only: drafts that differ from what is stored. */
export function pendingChanges(drafts: Map<string, number | null>, saved: Map<string, number>): FeatureTierValue[] {
  const out: FeatureTierValue[] = [];
  for (const [key, value] of drafts) {
    if ((saved.get(key) ?? null) === value) continue;
    const [featureKey, tier] = key.split('|');
    out.push({ featureKey, tierId: Number(tier), value });
  }
  return out;
}

/** "Standard: Customer portal on, Technicians 10" for the save bar. */
export function describeChanges(changes: FeatureTierValue[], features: CatalogueFeature[], tierName: (id: number) => string): string {
  return changes.slice(0, 4).map(c => {
    const f = features.find(x => x.featureKey === c.featureKey);
    const what = f?.valueType === 'Flag' ? (c.value === 1 ? 'on' : 'off') : c.value === -1 ? 'no limit' : String(c.value ?? 0);
    return `${tierName(c.tierId)}: ${f?.name ?? c.featureKey} ${what}`;
  }).join(', ') + (changes.length > 4 ? ` and ${changes.length - 4} more` : '');
}
