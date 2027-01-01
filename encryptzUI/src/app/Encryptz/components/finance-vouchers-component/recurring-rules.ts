import { RecurringScheduleDto, VoucherBatchDto } from '../../Models/FinanceModels';
import { dmy } from './voucher-rules';

/** Duplicate and Recurring (page 21): the words and small rules of the screens. */
export const FREQUENCIES: { id: number; name: string }[] = [
  { id: 1, name: 'Day' }, { id: 2, name: 'Week' }, { id: 3, name: 'Month' }, { id: 4, name: 'Quarter' }, { id: 5, name: 'Year' },
];

/** "Month, day 1", "Quarter, day 31 (last)", "Week". */
export function everyText(s: Pick<RecurringScheduleDto, 'frequency' | 'dayOfMonth'>): string {
  const f = FREQUENCIES.find(x => x.id === s.frequency)?.name ?? '';
  if (s.frequency <= 2 || !s.dayOfMonth) return f;
  return `${f}, day ${s.dayOfMonth}${s.dayOfMonth === 31 ? ' (last)' : ''}`;
}

/** "31-03-2027", "after 12", "—". */
export function endsText(s: Pick<RecurringScheduleDto, 'endDate' | 'maxRuns'>): string {
  return s.endDate ? dmy(s.endDate) : s.maxRuns ? `after ${s.maxRuns}` : '—';
}

/** Active / Paused / Finished. */
export function statusText(s: Pick<RecurringScheduleDto, 'isActive' | 'nextDate'>): string {
  return !s.nextDate ? 'Finished' : s.isActive ? 'Active' : 'Paused';
}

/** "Duplicate JV/0012", the schedule's name, "Night run". */
export function batchFrom(b: Pick<VoucherBatchDto, 'source' | 'sourceVoucherNo' | 'scheduleName'>): string {
  return b.source === 1 ? `Duplicate ${b.sourceVoucherNo ?? ''}`.trim() : b.scheduleName ?? '—';
}

/** "JV/0013, JV/0014" (the first three, then "+ n more"). */
export function batchVouchers(b: Pick<VoucherBatchDto, 'vouchers' | 'waiting'>): string {
  const nos = b.vouchers.map(v => v.voucherNo ?? '');
  const made = nos.length > 3 ? `${nos.slice(0, 3).join(', ')} + ${nos.length - 3} more` : nos.join(', ');
  return [made, b.waiting ? `${b.waiting} waiting for approval` : ''].filter(x => x).join(', ');
}

/** "{month}" in a narration, as it will read on a date. */
export function narrationOn(template: string | null | undefined, date: string | null | undefined): string {
  if (!template) return '';
  if (!date) return template;
  const d = new Date(date.slice(0, 10) + 'T00:00:00');
  const m = d.toLocaleString('en-GB', { month: 'long' }) + ' ' + d.getFullYear();
  return template.replace(/\{month\}/gi, m);
}
