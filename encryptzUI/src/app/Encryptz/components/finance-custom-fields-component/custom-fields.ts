import { AccountGroupDto, CustomFieldDto, CustomValueDto } from '../../Models/FinanceModels';

/** The types of a custom field (fin.CustomField.Kind). */
export const CUSTOM_KINDS: { id: number; name: string }[] = [
  { id: 1, name: 'Text' }, { id: 2, name: 'Number' }, { id: 3, name: 'Date' }, { id: 4, name: 'List' }, { id: 5, name: 'Yes / No' },
];
export const MAX_ACTIVE_FIELDS = 20;

export function kindName(kind: number): string { return CUSTOM_KINDS.find(k => k.id === kind)?.name ?? ''; }

/** The options of a list: trimmed, no empty lines, each once. */
export function optionsOf(options: string | null | undefined): string[] {
  const seen = new Set<string>();
  return (options ?? '').replace(/\r/g, '').split('\n').map(o => o.trim())
    .filter(o => o && !seen.has(o.toLowerCase()) && !!seen.add(o.toLowerCase()));
}

/** The group and every group under it. */
export function groupAndBelow(groupId: number, groups: AccountGroupDto[]): Set<number> {
  const set = new Set([groupId]);
  let added = true;
  while (added) {
    added = false;
    for (const g of groups) if (g.parentGroupId != null && set.has(g.parentGroupId) && !set.has(g.groupId)) { set.add(g.groupId); added = true; }
  }
  return set;
}

/** The active fields a ledger of the group has, in their order (the API decides the same). */
export function fieldsFor(groupId: number, fields: CustomFieldDto[], groups: AccountGroupDto[]): CustomFieldDto[] {
  return fields
    .filter(f => f.isActive && (f.groupId == null || groupAndBelow(f.groupId, groups).has(groupId)))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.customFieldId - b.customFieldId);
}

/** The check the API makes on a value, so the form says what is wrong before saving. */
export function valueProblem(f: CustomFieldDto, value: string | null | undefined): string | null {
  const v = (value ?? '').trim();
  if (!v) return f.isRequired ? `Enter ${f.label}.` : null;
  if (v.length > 200) return `${f.label} is at most 200 characters.`;
  if (f.kind === 2 && !/^-?[0-9,]*\.?[0-9]+$/.test(v)) return `${f.label} must be a number.`;
  if (f.kind === 3 && !/^\d{4}-\d{2}-\d{2}/.test(v)) return `${f.label} must be a date.`;
  if (f.kind === 4 && !optionsOf(f.options).some(o => o.toLowerCase() === v.toLowerCase())) return `Choose ${f.label} from its list.`;
  return null;
}

/** A value as shown: Yes / No for a switch, dd-MM-yyyy for a date. */
export function valueText(f: CustomFieldDto, value: string | null | undefined): string {
  if (value == null || value === '') return '';
  if (f.kind === 5) return value === '1' ? 'Yes' : 'No';
  if (f.kind === 3) { const [y, m, d] = value.slice(0, 10).split('-'); return d && m && y ? `${d}-${m}-${y}` : value; }
  return value;
}

export function valueOf(values: CustomValueDto[] | null | undefined, id: number): string {
  return values?.find(v => v.customFieldId === id)?.value ?? '';
}
